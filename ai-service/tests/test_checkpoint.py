"""Opt-in isolated Redis roundtrip; never points at the user's existing Redis by default."""
import asyncio
import os
from typing import TypedDict
from uuid import uuid4

import pytest
from langgraph.graph import StateGraph, START, END
from app.agent.checkpoint import RedisCheckpoints, RedisConversations
from app.clients.model import ModelBudget, ModelError
from app.agent.clarification import PENDING_CHOICE
from app.schemas import ChatRequest, ChatResponse, CourseProposal, CourseTask, Coverage, EditOption, ReplyOption
from app.agent.intent import IntentResult


@pytest.mark.skipif(not os.environ.get('AUST_TEST_REDIS_URL'), reason='Dedicated disposable Redis required')
def test_redis_checkpoint_isolated_and_expiring():
    """Execute a real graph, read its checkpoint, reject another thread and observe TTL expiry."""
    class State(TypedDict):
        value: str

    async def step(state):
        """Transform state's synthetic value; return a new checkpointable state update."""
        return {'value': state['value'] + ':done'}

    async def run():
        """Connect only to the explicit test Redis and verify graph persistence; close the client afterward."""
        from redis.asyncio import Redis
        async with Redis.from_url(os.environ['AUST_TEST_REDIS_URL']) as redis:
            saver = RedisCheckpoints(redis, ttl=1)
            builder = StateGraph(State)
            builder.add_node('step', step); builder.add_edge(START, 'step'); builder.add_edge('step', END)
            graph = builder.compile(checkpointer=saver)
            config = {'configurable': {'thread_id': 'synthetic-alice'}}
            await graph.ainvoke({'value': 'test'}, config=config)
            saved = await saver.aget_tuple(config)
            assert saved.checkpoint['channel_values']['value'] == 'test:done'
            sensitive_runtime = {'secret': 'SYNTHETIC-DO-NOT-PERSIST'}
            config['configurable']['__pregel_runtime'] = sensitive_runtime
            checkpoint = saved.checkpoint
            checkpoint['channel_values']['request'] = ChatRequest(question='合成问题')
            checkpoint['channel_values']['intent_result'] = IntentResult(intent='general_chat', confidence=1)
            await saver.aput(config, checkpoint, {'source': 'update', 'step': 1, 'parents': {}}, {})
            restored = await saver.aget_tuple(config)
            assert restored.checkpoint['channel_values']['request'].question == '合成问题'
            assert '__pregel_runtime' not in restored.config['configurable']
            assert '__pregel_runtime' not in restored.parent_config['configurable']
            assert await saver.aget_tuple({'configurable': {'thread_id': 'synthetic-bob'}}) is None
            await asyncio.sleep(1.1)
            assert await saver.aget_tuple(config) is None
    asyncio.run(run())


@pytest.mark.skipif(not os.environ.get("AUST_TEST_REDIS_URL"), reason="Dedicated disposable Redis required")
def test_concurrent_conversation_turns_are_merged():
    """Two saves on the same isolated chat must retain both turns with a bounded TTL."""
    async def run():
        """Write two synthetic overlapping turns and verify both survive under a fresh key."""
        from redis.asyncio import Redis
        async with Redis.from_url(os.environ["AUST_TEST_REDIS_URL"]) as redis:
            store = RedisConversations(redis, ttl=10)
            key = uuid4().bytes
            result = ChatResponse(request_id=uuid4(), answer="测试回复", outcome="CHAT",
                                  coverage=Coverage(status="NOT_CHECKED"))
            await asyncio.gather(store.save(key, result, public=False, question="先说一个"),
                                 store.save(key, result, public=False, question="再说一个"))
            saved = await store.get(key)
            assert {turn["user"] for turn in saved["HISTORY"]} == {"先说一个", "再说一个"}
            assert 0 < await redis.ttl("aust:conversation:" + key.hex()) <= 10
    asyncio.run(run())


@pytest.mark.skipif(not os.environ.get("AUST_TEST_REDIS_URL"), reason="Dedicated disposable Redis required")
def test_task_survives_chat_expiry_and_rejects_stale_edits():
    """Keep a task across workers and base-history expiry without accepting an old write."""
    async def run():
        """Use two store instances backed by isolated Redis and check their task and history lifetimes."""
        from redis.asyncio import Redis
        async with Redis.from_url(os.environ["AUST_TEST_REDIS_URL"]) as redis:
            first = RedisConversations(redis, ttl=1, task_ttl=15)
            second = RedisConversations(redis, ttl=1, task_ttl=15)
            key = uuid4().bytes
            result = ChatResponse(request_id=uuid4(), answer="待核对", outcome="CLARIFY",
                coverage=Coverage(status="NOT_CHECKED"),
                clarification_options=[ReplyOption(label="上午", message="第1组时间改成08:00–09:00"), EditOption()],
                course_task=CourseTask(groups=[CourseProposal(classroom="A402")], active=True))
            await first.save(key, result, public=False, question="合成聊天")
            snapshot = await second.get(key)
            assert snapshot["HISTORY"] and snapshot["COURSE_TASK"]
            assert snapshot[PENDING_CHOICE]["task_revision"] == snapshot["TASK_REVISION"]
            assert snapshot[PENDING_CHOICE]["options"][0]["label"] == "上午"
            await asyncio.sleep(1.1)
            assert not await redis.exists("aust:conversation:" + key.hex())
            assert "HISTORY" not in await second.get(key)
            assert PENDING_CHOICE not in await second.get(key)
            revision = snapshot["TASK_REVISION"]
            updated = result.model_copy(update={"request_id": uuid4(), "clarification_options": [],
                "course_task": CourseTask(groups=[CourseProposal(course_name="合成课程", classroom="A402")], active=True)})
            await second.save(key, updated, public=False, task_revision=revision)
            with pytest.raises(ValueError, match="draft"):
                await first.save(key, result, public=False, task_revision=revision)
            assert (await first.get(key))["COURSE_TASK"]["groups"][0]["course_name"] == "合成课程"
    asyncio.run(run())

@pytest.mark.skipif(not os.environ.get("AUST_TEST_REDIS_URL"), reason="Dedicated disposable Redis required")
def test_course_preview_survives_worker_restart_until_interrupted():
    """A new worker sees the exact pending preview only in the same authenticated conversation."""
    async def roundtrip():
        """Save a Java-shaped preview, reopen the store, then clear it with a separate read."""
        from redis.asyncio import Redis
        from app.agent.conversation import Conversations, TaskConflict
        from datetime import datetime, timezone
        owner = Conversations().key("synthetic-owner", "course")
        other = Conversations().key("synthetic-other", "course")
        operation = uuid4()
        async with Redis.from_url(os.environ["AUST_TEST_REDIS_URL"]) as client:
            store = RedisConversations(client, 30, 60)
            preview = ChatResponse(request_id=uuid4(), coverage=Coverage(status="NOT_CHECKED"), answer="preview", outcome="CLARIFY",
                                   course_operation={"id": operation, "kind": "RESTORE", "expiresAt": datetime.now(timezone.utc),
                                    "courses": [{"id": uuid4(), "name": "fixture", "semesterId": "term", "location": "A101",
                                                 "startTime": "08:00", "endTime": "09:00", "dates": ["2026-12-02"]}]})
            await store.save(owner, preview, public=False)
            restarted = RedisConversations(client, 30, 60)
            assert (await restarted.get(owner))["PENDING_COURSE"] == {"id": str(operation), "kind": "RESTORE"}
            assert "PENDING_COURSE" not in await restarted.get(other)
            read = ChatResponse(request_id=uuid4(), coverage=Coverage(status="NOT_CHECKED"), answer="read", outcome="CHAT")
            await restarted.save(owner, read, public=False, task_revision=str(preview.request_id))
            assert "PENDING_COURSE" not in await store.get(owner)
            with pytest.raises(TaskConflict):
                await store.save(owner, preview, public=False, task_revision=str(preview.request_id))
    asyncio.run(roundtrip())
@pytest.mark.skipif(not os.environ.get("AUST_TEST_REDIS_URL"), reason="Dedicated disposable Redis required")
def test_model_budget_is_shared_by_workers():
    from redis.asyncio import Redis

    async def run():
        async with (Redis.from_url(os.environ["AUST_TEST_REDIS_URL"]) as first,
                    Redis.from_url(os.environ["AUST_TEST_REDIS_URL"]) as second):
            workers = [ModelBudget(2, first), ModelBudget(2, second)]
            await workers[0].reserve()
            await workers[1].reserve()
            with pytest.raises(ModelError, match="MODEL_BUDGET_EXHAUSTED"):
                await workers[0].reserve()

    asyncio.run(run())
