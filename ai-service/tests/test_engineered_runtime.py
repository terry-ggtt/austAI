"""Evaluate execution invariants through the Agent's HTTP boundary using synthetic upstreams."""
import json
import logging
import asyncio
from dataclasses import replace

import httpx
import pytest
from fastapi.testclient import TestClient
from redis.asyncio import Redis
from redis.exceptions import ConnectionError

from app.agent.tool_registry import Empty, validate_plan
from app.config import Settings
from app.main import create_app
from conftest import API, NOW
from test_deepseek import BEARER, USAGE, settings, tool


def test_negotiated_chat_stream_emits_real_java_progress_and_a_single_final_result():
    calls = []

    def java(request):
        calls.append(request.headers["X-Request-ID"])
        assert request.url.path == "/api/v1/academic/timetable"
        return httpx.Response(200, json={"status": "READY", "courses": [{
            "id": 12, "course": {"courseName": "合成课程", "date": "2026-11-20",
                                  "startTime": "10:00", "endTime": "11:00"},
        }]})

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        res = client.post(API, json={"question": "今天有什么课"}, headers={
            "Authorization": BEARER, "Accept": "text/event-stream, application/json",
        })
        frames = [(kind.removeprefix("event: "), json.loads(data.removeprefix("data: ")))
                  for part in res.text.strip().split("\n\n") if not part.startswith(":")
                  for kind, data in [part.splitlines()]]
        assert res.headers["x-accel-buffering"] == "no"
        assert [kind for kind, _ in frames] == ["status", "status", "delta", "card", "done"]
        assert frames[1][1] == {"stage": "campus_read"}
        assert frames[3][1]["title"] == "合成课程"
        assert frames[-1][1]["response"]["request_id"] == calls[0] == res.headers["x-request-id"]
        legacy = client.post(API, json={"question": "今天有什么课"}, headers={"Authorization": BEARER})
        assert legacy.json()["campus_cards"][0]["title"] == "合成课程" and len(calls) == 2


@pytest.mark.parametrize("question,start,end", [
    ("今天有什么课", "2026-11-20", "2026-11-20"),
    ("帮我看看明天的课表", "2026-11-21", "2026-11-21"),
    ("下周课表", "2026-11-23", "2026-11-29"),
])
def test_explicit_schedule_uses_no_model(question, start, end):
    calls = []

    def java(request):
        assert request.url.path == "/api/v1/academic/timetable"
        calls.append((request.url.params["start"], request.url.params["end"]))
        return httpx.Response(200, json={"status": "READY", "courses": []})

    def no_model(_request):
        pytest.fail("An explicit schedule request does not need a model")

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(no_model), clock=lambda: NOW)) as client:
        response = client.post(API, json={"question": question}, headers={"Authorization": BEARER}).json()
    assert response["outcome"] == "LIMITED_NO_MATCH" and response["composition"] == "DATA_ONLY"
    assert calls == [(start, end)]


def test_general_chat_can_answer_in_one_planner_call():
    payloads = []

    def model(request):
        payloads.append(json.loads(request.content))
        result = {"intent": "general_chat", "confidence": 1, "answer": "你好，今天想聊些什么？"}
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(result)}}], "usage": USAGE})

    with TestClient(create_app(settings(), model_transport=httpx.MockTransport(model), clock=lambda: NOW)) as client:
        response = client.post(API, json={"question": "今天心情不错"}).json()
    assert response["outcome"] == "CHAT" and "你好" in response["answer"]
    assert len(payloads) == 1


@pytest.mark.parametrize("forged", [False, True])
def test_combined_plan_validates_arguments_before_dispatch(forged):
    model_calls, reads = [], []

    def model(request):
        model_calls.append(request)
        if len(model_calls) > 1:
            return httpx.Response(200, json={"choices": [{"message": {"content": "已查看核验结果。"}}]})
        plan = {
            "intent": "multi_intent", "confidence": 1, "tasks": [
                {"intent": "schedule_query", "confidence": 1, "required_tools": ["get_courses_by_date"],
                 "extracted_slots": {"tool_arguments": {"start": "2026-11-21", "end": "2026-11-21"}}},
                {"intent": "campus_link_query", "confidence": 1, "required_tools": ["get_campus_services"],
                 "extracted_slots": {"tool_arguments": {"activity_id": "3"} if forged else {}}},
            ],
        }
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(plan)}}]})

    def java(request):
        path = request.url.path
        reads.append(path)
        if path.endswith("/timetable"):
            return httpx.Response(200, json={"status": "READY", "courses": []})
        assert path == "/api/v1/campus/services"
        return httpx.Response(200, json=[])

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(model), clock=lambda: NOW)) as client:
        response = client.post(API, json={"question": "查明天的课表，顺便给办事入口"},
                               headers={"Authorization": BEARER}).json()
    if forged:
        assert response["error_code"] == "MODEL_OUTPUT_REJECTED" and not reads
        assert len(model_calls) == 1
    else:
        assert response["outcome"] != "ERROR"
        assert sorted(reads) == ["/api/v1/academic/timetable", "/api/v1/campus/services"]
        assert len(model_calls) == 2


def test_model_budget_charges_retries_and_resets_per_turn(caplog):
    """Repeated intent parsing should exhaust only the current turn's budget and log safe identifiers."""
    calls = []

    def malformed(request):
        """Count malformed completion attempts for request without returning a valid intent."""
        calls.append(request.url.path)
        return httpx.Response(200, json={"choices": [{"message": {"content": "malformed"}}], "usage": USAGE})

    def closed_java(request):
        """Reject every Java request, since invalid intent must end before campus reads."""
        pytest.fail(f"Unexpected Java method {request.method}")

    config = settings().model_copy(update={"llm_turn_calls": 1})
    caplog.set_level(logging.INFO, logger="uvicorn.error.aust_agent")
    with TestClient(create_app(config, java_transport=httpx.MockTransport(closed_java),
                               model_transport=httpx.MockTransport(malformed), clock=lambda: NOW)) as client:
        ids = []
        for _ in range(2):
            response = client.post(API, json={"question": "合成问句不得记录"})
            assert response.json()["error_code"] == "MODEL_BUDGET_EXHAUSTED"
            assert response.headers["X-Request-ID"] == response.json()["request_id"]
            ids.append(response.json()["request_id"])
    assert len(set(ids)) == len(calls) == 2
    events = [json.loads(record.getMessage()) for record in caplog.records
              if record.name == "uvicorn.error.aust_agent"]
    assert {e["request_id"] for e in events if e["event"] == "agent.model_budget" and e["stage"] == "turn"} == set(ids)
    assert all(e["model_attempts"] == 1 for e in events if e["event"] == "agent.turn")
    assert "合成问句不得记录" not in caplog.text


@pytest.mark.parametrize("scenario", ["mixed", "lost_ack", "turn_deadline"])
def test_write_plan_has_no_partial_execution_or_transport_replay(scenario, caplog):
    """Reject mixed plans, or classify one dispatched sync with a missing acknowledgement."""
    calls = []
    mixed = scenario == "mixed"

    def planner(request):
        """Return either a mixed read/write plan or a single explicit campus sync."""
        payload = json.loads(request.content)
        if "AUST_INTENT_V1" in payload["messages"][0]["content"]:
            intentions = {"intent": "schedule_sync", "confidence": 1}
            if mixed:
                intentions = {"intent": "multi_intent", "confidence": 1, "tasks": [
                    {"intent": "schedule_sync", "confidence": 1},
                    {"intent": "schedule_sync_status", "confidence": 1}]}
            message = {"content": json.dumps(intentions)}
        else:
            names = ["sync_current_semester_schedule"]
            if mixed:
                names.append("get_schedule_sync_status")
            message = {"tool_calls": [tool(name) for name in names]}
        return httpx.Response(200, json={"choices": [{"message": message}], "usage": USAGE})

    async def java(request):
        """Record request's method, path and trace ID before simulating a lost acknowledgement."""
        calls.append((request.method, request.url.path, request.headers["X-Request-ID"]))
        if scenario == "turn_deadline":
            await asyncio.sleep(5)
        raise httpx.ReadTimeout("synthetic downstream response missing")

    caplog.set_level(logging.INFO, logger="uvicorn.error.aust_agent")
    config = settings().model_copy(update={"chat_timeout": 0.5}) if scenario == "turn_deadline" else settings()
    with TestClient(create_app(config, java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(planner), clock=lambda: NOW)) as client:
        response = client.post(API, json={"question": "同步课表，同时查一下进度" if mixed else "同步课表"},
                               headers={"Authorization": BEARER})
    if mixed:
        assert calls == [] and response.json()["error_code"] == "MODEL_OUTPUT_REJECTED"
    else:
        assert calls == [("POST", "/api/v1/academic/schedule/current/sync", response.json()["request_id"])]
        assert response.json()["error_code"] == "WRITE_UNCONFIRMED"
        assert response.status_code == 200 and response.json()["outcome"] == "ERROR"
        assert '"effect":"write"' in caplog.text and BEARER not in caplog.text


def test_redis_write_failure_keeps_java_acknowledgement(caplog):
    """Return a confirmed memory action when short-term persistence fails after Java acknowledges."""
    writes = []

    class FailingStore:
        async def get(self, key):
            """Return an empty snapshot for key so the action reaches Java."""
            assert key
            return {}

        async def save(self, key, result, *, public, question=None, task_revision=None):
            """Simulate Redis stopping when saving a private action with no history or draft revision."""
            assert key and result.outcome == "ACTION" and not public and question is None and task_revision is None
            raise ConnectionError("internal redis address")

    def java(request):
        """Acknowledge one explicitly authorized preference mutation."""
        assert request.method == "POST" and request.url.path == "/api/v1/memories"
        assert request.headers["Authorization"] == BEARER
        writes.append(request.method)
        return httpx.Response(200, json={"memoryId": "7d429412-c6ec-4abd-8bf7-f63f807b4549"})

    caplog.set_level(logging.INFO, logger="uvicorn.error.aust_agent")
    config = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(config, java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        client.app.state.agent = replace(client.app.state.agent, redis_conversations=FailingStore())
        response = client.post(API, json={"question": "以后回答简洁一点", "session_id": "synthetic-state"},
                               headers={"Authorization": BEARER})
    body = response.json()
    assert response.status_code == 200 and body["outcome"] == "ACTION" and writes == ["POST"]
    assert {warning["code"] for warning in body["warnings"]} == {"CONVERSATION_STORAGE_DEGRADED"}
    assert "conversation_write" in caplog.text and "internal redis address" not in caplog.text


def test_disconnected_redis_checkpoint_does_not_block_java(monkeypatch, caplog):
    """Exercise the graph with a Redis connection that succeeds at startup and then fails mid-turn."""
    attempts = []

    class DisconnectedRedis:
        async def ping(self):
            """Permit the application's startup connection check."""
            return True

        async def aclose(self):
            """Close the synthetic connection without creating external state."""

        async def get(self, key):
            """Fail the checkpoint read for key after the conversation lookup succeeds."""
            assert key.startswith("aust:checkpoint:")
            attempts.append("checkpoint")
            raise ConnectionError("synthetic checkpoint unavailable")

        async def mget(self, conversation_key, task_key):
            """Return absent conversation_key and task_key before the checkpoint connection fails."""
            assert conversation_key.startswith("aust:conversation:") and task_key.startswith("aust:course-task:")
            return [None, None]

    def java(request):
        """Return an authoritative read of the requesting user's sync status."""
        assert request.url.path == "/api/v1/academic/schedule/sync-status"
        assert request.method == "GET"
        return httpx.Response(200, json={"status": "SUCCESS"})

    monkeypatch.setattr(Redis, "from_url", lambda *_args, **_kwargs: DisconnectedRedis())
    caplog.set_level(logging.INFO, logger="uvicorn.error.aust_agent")
    config = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled",
                      redis_url="redis://redis.test/0")
    with TestClient(create_app(config, java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        response = client.post(API, json={"question": "课表同步状态", "session_id": "synthetic-state"},
                               headers={"Authorization": BEARER})
    assert response.status_code == 200 and response.json()["tool_status"] == "SUCCESS"
    assert attempts == ["checkpoint"] and "checkpoint_read" in caplog.text


def test_registry_deduplicates_equivalent_aliases():
    """Resolve aliases before execution so duplicate model names map to a single campus request."""
    from app.agent.tool_registry import Detail

    plan = validate_plan([("get_activity_detail", Detail(activity_id="7")),
                          ("get_second_class_activity_detail", Detail(activity_id="7"))])
    assert [name for name, _ in plan] == ["get_second_class_activity_detail"]
