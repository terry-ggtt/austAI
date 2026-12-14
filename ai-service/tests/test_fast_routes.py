"""Exercise both local and model-planned paths through real Agent HTTP handling."""
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.agent.fast_routes import schedule_call, standalone_chat
from app.agent.intent import IntentResult
from app.agent.tool_registry import Dates, advertise
from app.main import create_app
from conftest import API, NOW
from test_deepseek import BEARER, settings, tool


def client_for(java, model, **options):
    config = settings().model_copy(update={"vision_provider": "disabled", "public_tools_enabled": False, **options})
    return TestClient(create_app(config, java_transport=httpx.MockTransport(java),
                                 model_transport=httpx.MockTransport(model), clock=lambda: NOW))


def unexpected(_):
    pytest.fail("Unexpected upstream call")


@pytest.mark.parametrize("text,start,end,expected", [
    ("我今天有什么课？", "2026-11-20", "2026-11-20", ["1", "2"]),
    ("帮我查一下明天下午有哪些课", "2026-11-21", "2026-11-21", ["2"]),
    ("后天上午的课表", "2026-11-22", "2026-11-22", ["1"]),
    ("昨天有没有课", "2026-11-19", "2026-11-19", ["1", "2"]),
    ("下周一上什么课", "2026-11-23", "2026-11-23", ["1", "2"]),
    ("本周的课程安排", "2026-11-16", "2026-11-22", ["1", "2"]),
    ("下周的课表", "2026-11-23", "2026-11-29", ["1", "2"]),
    ("下一节课在哪儿", "2026-11-20", "2026-12-04", ["1"]),
])
def test_verified_read_without_model(text, start, end, expected):
    requests = []

    def java(request):
        requests.append(request)
        assert request.method == "GET" and request.url.path == "/api/v1/academic/timetable"
        assert dict(request.url.params) == {"start": start, "end": end}
        assert request.headers["Authorization"] == BEARER
        return httpx.Response(200, json={"status": "READY", "courses": [
            {"id": index, "course": {"courseName": f"合成课程{index}", "date": start,
                                     "startTime": begin, "endTime": finish, "classroom": "A301"}}
            for index, begin, finish in [(2, "13:30", "14:00"), (1, "09:00", "10:00")]]})

    with client_for(java, unexpected) as client:
        response = client.post(API, json={"question": text}, headers={"Authorization": BEARER})
    result = response.json()
    assert len(requests) == 1 and requests[0].headers["X-Request-ID"] == result["request_id"]
    assert result["outcome"] == "MATCHES" and result["composition"] == "DATA_ONLY"
    assert [c["id"] for c in result["campus_cards"]] == expected
    assert f"合成课程{expected[0]}" in result["answer"] and "A301" in result["answer"]


def test_same_question_never_reuses_private_data_or_skips_auth():
    results = iter(["READY", "SYNC_STALE", "NO_DATA"])

    def java(request):
        return httpx.Response(200, json={"status": next(results), "courses": []})

    with client_for(java, unexpected) as client:
        body = {"question": "我今天有什么课？"}
        assert client.post(API, json=body).json()["tool_status"] == "AUTH_REQUIRED"
        replies = [client.post(API, json=body, headers={"Authorization": BEARER}).json() for _ in range(3)]
    assert [r["tool_status"] for r in replies] == ["READY", "SYNC_STALE", "NO_DATA"]
    assert "今天没有课" in replies[0]["answer"] and "未完整同步" in replies[1]["answer"]
    assert "今天没有课" in replies[2]["answer"] and replies[2]["outcome"] == "NO_MATCH"


@pytest.mark.parametrize("text", ["不要查我的课表", "今天有什么课，顺便查成绩", "同步今天的课表",
                                  "下一节课帮我请假", "今天没课就找空教室", "解释 Python，再查我的课表",
                                  "今天有什么二课", "明天有高数课吗", "你好，帮我报名", "取消加课"])
def test_no_shortcut_for_actions_or_mixed_and_filtered_questions(text):
    assert not standalone_chat(text) and schedule_call(text, NOW) is None


@pytest.mark.parametrize("question", ["你好", "解释 Python 迭代器", "讲讲 Redis 的缓存"])
def test_one_generation_no_tool_authority(question):
    calls = []

    def model(request):
        calls.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": "合成回答"}}]})

    with client_for(unexpected, model, llm_turn_calls=1) as client:
        result = client.post(API, json={"question": question}).json()
    assert result["answer"] == "合成回答" and len(calls) == 1
    assert calls[0]["model"] == "deepseek-flash" and "tools" not in calls[0]


def test_planner_and_answer_share_budget_and_filter_schemas(monkeypatch):
    calls = []

    def model(request):
        body = json.loads(request.content)
        assert "_stage" not in body
        calls.append(body["model"])
        if "AUST_INTENT_V1" in body["messages"][0]["content"]:
            message = {"content": '{"intent":"schedule_query","confidence":1}'}
        elif "tools" in body:
            assert "sync_current_semester_schedule" not in {t["function"]["name"] for t in body["tools"]}
            message = {"tool_calls": [tool("get_today_courses")]}
        else:
            message = {"content": "合成结果"}
        return httpx.Response(200, json={"choices": [{"message": message}]})

    def java(request):
        return httpx.Response(200, json={"status": "READY", "courses": []})

    # Mutating a provider payload must not alter future tool contracts.
    advertised = advertise({"get_courses_by_date"})
    advertised[0]["function"]["parameters"]["properties"].clear()
    for schema in (IntentResult, Dates):
        monkeypatch.setattr(schema, "model_json_schema", unexpected)
    assert "start" in advertise({"get_courses_by_date"})[0]["function"]["parameters"]["properties"]
    for budget in (3, 2):
        calls.clear()
        with client_for(java, model, llm_model="deepseek-v4-pro", llm_routing_model="deepseek-flash",
                        llm_turn_calls=budget) as client:
            result = client.post(API, json={"question": "待会儿有安排没"}, headers={"Authorization": BEARER}).json()
        assert calls == ["deepseek-flash", "deepseek-flash", "deepseek-v4-pro"][:budget]
        assert result["composition"] == ("MODEL" if budget == 3 else "DATA_ONLY")
        if budget == 2:
            assert "COMPOSITION_UNAVAILABLE" in {warning["code"] for warning in result["warnings"]}
