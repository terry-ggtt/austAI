"""Explicit memory authorization, literal extraction and owned API delegation."""
import asyncio
import json
import re

import httpx
import pytest
from fastapi.testclient import TestClient
from uuid import uuid4

from app.agent import conversation
from app.agent.conversation import Conversations, chat_messages
from app.agent.memory import extract_explicit, read_memories, mutate
from app.agent.services import PrivateCampus
from app.main import create_app
from app.schemas import ChatResponse, Coverage
from conftest import API
from test_deepseek import ask, BEARER, USAGE, settings
import os
from app.config import Settings


def test_memory_extraction_does_not_expand_user_preference():
    """Only literal authorized preference text may persist; related topics are not inferred."""
    slots = {'memory_type': 'activity_preference', 'memory_key': 'preferred_categories', 'memory_value': ['计算机竞赛']}
    assert extract_explicit('以后优先给我推荐计算机竞赛相关的活动', slots)['confirmed'] is True
    for question in ['我喜欢计算机竞赛', '不要记住计算机竞赛', '如何保存计算机竞赛偏好']:
        with pytest.raises(ValueError):
            extract_explicit(question, slots)
    with pytest.raises(ValueError):
        extract_explicit('以后优先给我推荐计算机竞赛相关的活动', {**slots, 'memory_value': ['人工智能']})


def test_memory_update_acknowledgement():
    """An explicit user instruction writes exactly once using app identity and returns only after Java acknowledges."""
    calls = []

    def model(request):
        """Return a fixed structured memory extraction for the synthetic test request."""
        return httpx.Response(200, json={'choices': [{'message': {'content': json.dumps({
            'intent': 'memory_update', 'confidence': .99, 'extracted_slots': {
                'memory_type': 'activity_preference', 'memory_key': 'preferred_categories',
                'memory_value': ['计算机竞赛']}})}}], 'usage': USAGE})

    def java(request):
        """Check ownership delegation and record the only allowed write; return a synthetic stored ID."""
        calls.append(request)
        assert request.headers['Authorization'] == BEARER
        body = json.loads(request.content)
        assert 'userId' not in body and body['confirmed'] is True
        return httpx.Response(200, json={'memoryId': '7d429412-c6ec-4abd-8bf7-f63f807b4549'})

    response = ask('以后优先给我推荐计算机竞赛相关的活动', httpx.MockTransport(model), httpx.MockTransport(java))
    assert response.json()['outcome'] == 'ACTION' and len(calls) == 1
    assert calls[0].url.path == '/api/v1/memories' and calls[0].method == 'POST'


def test_failed_memory_write_is_not_claimed_successful():
    """Network uncertainty never turns into a remembered preference or automatic retry."""
    async def run():
        """Execute the mutation against a synthetic rejecting Java transport; return no result."""
        async with httpx.AsyncClient(base_url='http://java', transport=httpx.MockTransport(
                lambda request: httpx.Response(503))) as client:
            with pytest.raises(Exception, match='MEMORY_WRITE_UNCONFIRMED'):
                await mutate(PrivateCampus(client, BEARER), 'POST', payload={'confirmed': True})
    asyncio.run(run())


def test_long_term_notes_are_owned_and_work_without_model():
    """Save and read an explicit note after switching conversations using only the Java memory HTTP boundary."""
    stored = {}
    calls = []

    def java(request):
        """Store or retrieve synthetic notes for the identity presented by request."""
        assert request.url.path == '/api/v1/memories'
        owner = request.headers['Authorization']
        calls.append(request.method)
        if request.method == 'POST':
            body = json.loads(request.content)
            assert body.pop('confirmed') is True
            identity = str(uuid4())
            assert body["memoryType"] == "explicit_note"
            assert re.fullmatch(r"note_[a-f0-9]{26}", body["memoryKey"])
            stored[owner] = [{**body, "memoryId": identity, "source": "explicit_user_instruction", "confidence": 1}]
            return httpx.Response(200, json={"memoryId": identity})
        return httpx.Response(200, json=stored.get(owner, []))

    config = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(config, java_transport=httpx.MockTransport(java))) as client:
        headers = {"Authorization": BEARER}
        first = client.post(API, headers=headers, json={"session_id": "first",
            "question": "保存长期备注：下周准备课程设计"}).json()
        assert first["outcome"] == "ACTION"
        second = client.post(API, headers=headers, json={"session_id": "new", "question": "查看长期备注"}).json()
        assert "下周准备课程设计" in second["answer"]
        other = client.post(API, headers={"Authorization": "Bearer " + "G" * 43},
                            json={"session_id": "new", "question": "查看长期备注"}).json()
        assert "下周准备课程设计" not in other["answer"]
        assert calls == ["POST", "GET", "GET"]


def test_short_history_compresses_and_expires(monkeypatch):
    """Keep recent roles intact and compact older text under fixed size, identity and expiry bounds."""
    now = 1_000_000
    monkeypatch.setattr(conversation, "time", lambda: now)
    store = Conversations(ttl=60)
    key = store.key(BEARER, "chat")
    reply = ChatResponse(request_id=uuid4(), answer="回复" * 250, outcome="CHAT",
                         coverage=Coverage(status="NOT_CHECKED"))
    for i in range(18):
        store.save(key, reply, public=False, question=f"{i}: " + "请求" * 250)
    store.save(key, reply, public=False, question="密码:synthetic-credential")
    snapshot = store.get(key)
    visible = chat_messages(snapshot)
    assert len(visible) == 16
    assert visible[0]["user"].startswith("2: ")
    assert len(visible[0]["user"]) == 160 and len(visible[-1]["assistant"]) == 500
    assert visible[-1]["user"].startswith("17: ")
    assert store.get(store.key("Bearer " + "G" * 43, "chat")) == {}
    now += 61
    assert store.get(key) == {}


def test_text_follow_up_receives_history_in_role_order():
    """Verify that a real chat request passes its earlier turn to both model stages for the same session."""
    seen = []

    def model(request):
        """Capture model payloads and return a synthetic intent or answer, depending on request stage."""
        messages = json.loads(request.content)["messages"]
        seen.append(messages)
        answer = ('{"intent":"general_chat","confidence":1}' if "AUST_INTENT_V1" in messages[0]["content"]
                  else "这是合成回答")
        return httpx.Response(200, json={"choices": [{"message": {"content": answer}}], "usage": USAGE})

    def java(request):
        """Allow only synthetic auth rechecks and read-only preferences for request."""
        assert request.method == "GET" and request.headers["Authorization"] == BEARER
        assert request.url.path in {"/api/v1/auth/me", "/api/v1/memories"}
        return httpx.Response(200, json=[] if request.url.path.endswith("/memories") else {})

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(model))) as client:
        for question in ("解释函数式编程", "再举个例子"):
            response = client.post(API, headers={"Authorization": BEARER},
                                   json={"session_id": "short-history", "question": question}).json()
            assert response["outcome"] == "CHAT"
    assert json.loads(seen[2][-1]["content"])["references"]["HISTORY"][0]["user"] == "解释函数式编程"
    assert seen[3][-3:] == [
        {"role": "user", "content": "解释函数式编程"},
        {"role": "assistant", "content": "这是合成回答"},
        {"role": "user", "content": "再举个例子"},
    ]


@pytest.mark.live_llm
@pytest.mark.parametrize('question,method', [
    ('以后优先给我推荐计算机竞赛相关的活动。', 'POST'),
    ('我之前告诉过你，我喜欢参加什么活动？', 'GET'),
    ('删除我之前保存的活动偏好。', 'DELETE'),
])
def test_real_memory_intent(question, method):
    """Use real DeepSeek recognition with synthetic owned memory data; never contact school services."""
    if os.getenv('AUST_LIVE_DEEPSEEK') != '1':
        pytest.skip('Opt in with AUST_LIVE_DEEPSEEK=1')
    seen = []

    def java(request):
        """Serve only the synthetic memory route and validate literal extraction and app-bound auth."""
        seen.append(request.method)
        assert request.headers['Authorization'] == BEARER
        assert request.url.path.startswith('/api/v1/memories')
        if request.method == 'POST':
            body = json.loads(request.content)
            assert body['memoryType'] == 'activity_preference'
            assert any('计算机竞赛' in value for value in body['memoryValue'])
            return httpx.Response(200, json={'memoryId': '7d429412-c6ec-4abd-8bf7-f63f807b4549'})
        if request.method == 'DELETE':
            return httpx.Response(200, json={'deleted': True})
        return httpx.Response(200, json=[{'memoryId': '7d429412-c6ec-4abd-8bf7-f63f807b4549',
            'memoryType': 'activity_preference', 'memoryKey': 'preferred_categories',
            'memoryValue': ['计算机竞赛'], 'source': 'explicit_user_instruction', 'confidence': 1}])

    config = Settings(java_base_url='http://java.test', llm_provider='deepseek', llm_timeout=16,
                      llm_max_output_tokens=1024, chat_timeout=35, redis_url=None)
    response = ask(question, None, httpx.MockTransport(java), config)
    assert response.status_code == 200 and method in seen
    assert response.json()['outcome'] == ('CHAT' if method == 'GET' else 'ACTION')
