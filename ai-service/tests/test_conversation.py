"""Local conversation lifetime, isolated Redis expiry, and verified tool-reference regressions."""
import asyncio
import time
from dataclasses import replace
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from redis.exceptions import RedisError

from app.agent import conversation
from app.agent.checkpoint import RedisConversations
from app.agent.conversation import Conversations, TaskConflict
from app.config import Settings
from app.main import create_app
from app.schemas import ChatResponse, CourseProposal, CourseTask, Coverage, LeaveDraftAction
from conftest import API, NOW, evaluated_activities
from test_deepseek import BEARER


def response(answer="合成结果", outcome="ACTION", **values):
    return ChatResponse(request_id=uuid4(), answer=answer, outcome=outcome, coverage=Coverage(status="NOT_CHECKED"), **values)


def test_history_and_task_expire_independently_and_old_leave_versions_cannot_replace_new_ones(monkeypatch):
    now = 1_000_000
    monkeypatch.setattr(conversation, "time", lambda: now)
    store = Conversations(ttl=60, task_ttl=120, leave_task_ttl=1800)
    key = store.key(BEARER, "shared")
    course = response(course_task=CourseTask(active=True, groups=[CourseProposal(course_name="实验课")]))
    store.save(key, course, public=False)
    store.save(key, response(outcome="CHAT"), public=False, question="我的问题", task_revision=str(course.request_id))
    saved = store.save(key, response(leave_action=LeaveDraftAction(reason="某个身体原因")), public=False,
                       question="因为某个身体原因", task_revision=store.get(key)["TASK_REVISION"])
    assert saved and "某个身体原因" not in str(store.get(key)["HISTORY"])
    assert store.get(store.key(BEARER, "another")) == {}
    assert store.get(store.key("Bearer " + "G" * 43, "shared")) == {}
    now += 61
    assert "HISTORY" not in store.get(key) and "COURSE_TASK" in store.get(key) and "LEAVE_DRAFT" in store.get(key)
    now += 60
    assert "COURSE_TASK" not in store.get(key) and "LEAVE_DRAFT" in store.get(key)
    updated = store.save(key, response(leave_action=LeaveDraftAction(task_id=saved.task_id, created_at=saved.created_at, out=False)),
                         public=False, leave_task_revision=str(saved.task_revision))
    assert updated and updated.task_id == saved.task_id and updated.created_at == saved.created_at
    with pytest.raises(TaskConflict):
        store.save(key, response(leave_action=LeaveDraftAction(reason="旧值")), public=False,
                   leave_task_revision=str(saved.task_revision))
    with pytest.raises(TaskConflict):
        store.save(key, response(leave_action=LeaveDraftAction(active=False)), public=False,
                   leave_task_revision=str(saved.task_revision))
    now += 1801
    assert "LEAVE_DRAFT" not in store.get(key)


def test_shared_redis_task_key_keeps_longer_course_and_prunes_expired_leave(monkeypatch):
    now = 1_000_000
    monkeypatch.setattr(conversation, "time", lambda: now)
    monkeypatch.setattr(time, "time", lambda: now)

    class Redis:
        def __init__(self):
            self.data = {}
            self.commands = []

        async def mget(self, *keys):
            return [value if deadline > now else None for value, deadline in (self.data.get(key, (None, 0)) for key in keys)]

        def pipeline(self):
            return self

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_exc):
            self.commands.clear()

        async def watch(self, *_keys):
            pass

        def multi(self):
            pass

        def set(self, key, value, *, ex):
            self.commands.append((key, value, now + ex))

        def delete(self, key):
            self.commands.append((key, None, now))

        async def execute(self):
            for key, value, deadline in self.commands:
                self.data[key] = (value, deadline)

    async def verify():
        redis = Redis()
        store = RedisConversations(redis, ttl=30, task_ttl=3600, leave_task_ttl=1800)
        key = Conversations().key(BEARER, "redis-fixture")
        course = response(course_task=CourseTask(active=True, groups=[CourseProposal(course_name="实验课")]))
        await store.save(key, course, public=False)
        await store.save(key, response(leave_action=LeaveDraftAction()), public=False, task_revision=str(course.request_id))
        assert redis.data["aust:course-task:" + key.hex()][1] == now + 3600
        return store, key

    store, key = asyncio.run(verify())
    now += 1801
    assert "LEAVE_DRAFT" not in (snapshot := asyncio.run(store.get(key)))
    assert "COURSE_TASK" in snapshot and "HISTORY" not in snapshot


def test_tool_follow_ups_reuse_verified_display_order_and_new_queries_replace_only_their_domain():
    course_calls, activity_calls, java_paths = [], [], []
    schedule_status = "READY"
    courses = {21: ("合成课程一", "A201"), 22: ("合成课程二", "A202"), 23: ("合成课程三", "B301")}
    activities = {41: "合成活动一", 42: "合成活动二"}

    def course(id, day):
        name, room = courses[id]
        return {"id": id, "course": {"courseName": name, "classroom": room, "date": day,
                                     "startTime": "08:00:00" if id == 21 else "10:00:00",
                                     "endTime": "09:40:00" if id == 21 else "11:40:00"}}

    def activity(id):
        return {"id": str(id), "name": activities[id], "fields": {"address": "合成活动中心"}}

    def java(request):
        assert request.method == "GET"
        path = request.url.path
        java_paths.append(path)
        if path == "/api/v1/auth/me":
            return httpx.Response(200, json={"id": "synthetic"})
        if path == "/api/v1/academic/timetable":
            day = request.url.params["start"]
            return httpx.Response(200, json={"status": schedule_status, "courses": [course(i, day) for i in ([21, 22] if day.endswith("20") else [23])]})
        if path.startswith("/api/v1/academic/timetable/"):
            id = int(path.rsplit("/", 1)[1]); course_calls.append(id)
            return httpx.Response(200, json=course(id, "2026-11-21" if id == 23 else "2026-11-20"))
        if path.endswith("/activities/recommendations"):
            return httpx.Response(200, json=evaluated_activities([activity(41), activity(42)], mode=request.url.params.get("mode", "ELIGIBLE")))
        if path.startswith("/api/v1/second-classroom/activities/"):
            id = int(path.rsplit("/", 1)[1]); activity_calls.append(id)
            return httpx.Response(200, json=activity(id))
        raise AssertionError(f"Unexpected fixture path: {path}")

    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        def ask(question):
            return client.post(API, headers={"Authorization": BEARER}, json={"session_id": "tool-refs", "question": question}).json()

        assert [row["id"] for row in ask("查询我今天的课程")["campus_cards"]] == ["21", "22"]
        assert "A202" in ask("第二节在哪里上？")["answer"]
        recent_activities = ask("查询最近的二课活动")
        assert [row["id"] for row in recent_activities["campus_cards"]] == ["41", "42"], (recent_activities["answer"], java_paths)
        assert "合成活动中心" in ask("第一个在哪里举行？")["answer"]
        assert "A202" in ask("这节课在哪里？")["answer"]
        assert [row["id"] for row in ask("查询我明天的课程")["campus_cards"]] == ["23"]
        assert "B301" in ask("第一节在哪里上？")["answer"]
        assert "合成活动中心" in ask("这个活动在哪里？")["answer"]
        assert course_calls == [22, 22, 23] and activity_calls == [41, 41]
        agent = client.app.state.agent
        snapshot = agent.conversations.get(agent.conversations.key(BEARER, "tool-refs"))
        assert any(item["user"] == "查询我今天的课程" for item in snapshot["HISTORY"])
        assert "A202" not in str(snapshot["HISTORY"])
        schedule_status = "SYNC_STALE"
        ask("查询我今天的课程")
        assert [row[0] for row in agent.conversations.get(agent.conversations.key(BEARER, "tool-refs"))["COURSE"]] == ["23"]
        schedule_status = "READY"

        class Unavailable:
            async def get(self, _key):
                raise RedisError("offline")

        client.app.state.agent = replace(agent, redis_conversations=Unavailable())
        assert [row["id"] for row in ask("查询我今天的课程")["campus_cards"]] == ["21", "22"]
