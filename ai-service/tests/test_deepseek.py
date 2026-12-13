"""Offline Agent boundary checks and opt-in real DeepSeek routing with disposable campus fixtures."""
import json
import os
from datetime import datetime

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.agent.services import SHANGHAI
from conftest import API, NOW, CampusFixture, evaluated_activities, notice

BEARER = "Bearer " + "F" * 43
DRAFT_ID = "93be94e0-b878-4194-a83e-c17ea7430965"
USAGE = {"prompt_tokens": 100, "completion_tokens": 20, "total_tokens": 120}


def tool(function_name, **arguments):
    """Build the provider's native function-call envelope for a fixed test tool."""
    return {"type": "function", "function": {"name": function_name, "arguments": json.dumps(arguments, ensure_ascii=False)}}


def provider(*calls, content=None, forced=None):
    """Return a mock completion transport asserting that app authorization was not sent to the model."""
    def send(request):
        """Provide one assistant message after validating the outbound routing request shape."""
        body = json.loads(request.content)
        assert BEARER not in repr(body) and request.headers.get("Authorization") != BEARER
        assert body["thinking"] == {"type": "disabled"}
        if 'AUST_INTENT_V1' in body['messages'][0]['content']:
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({
                "intent": "school_info_query" if calls else "general_chat", "confidence": 1})}}], "usage": USAGE})
        if "tools" not in body:
            return httpx.Response(200, json={"choices": [{"message": {"content": "请看下面核实过的结果。"}}], "usage": USAGE})
        assert all(item["function"]["name"] != "confirm_manual_course" for item in body["tools"])
        if forced:
            assert body["tool_choice"] == {"type": "function", "function": {"name": forced}}
            assert [item["function"]["name"] for item in body["tools"]] == [forced]
        else:
            assert "tool_choice" not in body
        message = {"tool_calls": list(calls)} if calls else {"content": content}
        return httpx.Response(200, json={"choices": [{"message": message}], "usage": USAGE})
    return httpx.MockTransport(send)


def java_fixture(seen):
    """Collect Java route calls and return explicitly synthetic owned schedule/activity/draft data."""
    announcements = CampusFixture([notice(13)])
    def send(request):
        """Dispatch only recognized test routes, validating the scoped authorization header."""
        path = request.url.path
        seen.append(path)
        if "academic/" in path or "second-classroom/" in path:
            assert request.headers.get("Authorization") == BEARER
            assert not any(key in request.url.params for key in ("studentId", "userId", "ownerId", "semesterId"))
        if path.endswith("academic/timetable"):
            return httpx.Response(200, json={"status": "READY", "lastSyncedAt": None, "courses": [
                {"id": 77, "course": {"courseName": "[Fixture] 课程", "date": request.url.params["start"],
                 "startTime": "14:00", "endTime": "15:00", "classroom": "A302"}}
            ]})
        if path.endswith("second-classroom/activities/recommendations"):
            return httpx.Response(200, json=evaluated_activities([
                {"id": "91", "name": "[Fixture] 二课活动", "fields": {"address": "A302",
                 "startTime": int(NOW.timestamp() * 1000) + 3600000, "endTime": int(NOW.timestamp() * 1000) + 7200000,
                 "enrollStartTime": int(NOW.timestamp() * 1000) - 86400000,
                 "enrollEndTime": int(NOW.timestamp() * 1000) + 3600000, "isAbleEnroll": True}}]))
        if path.endswith("schedule/sync-status"):
            return httpx.Response(200, json={"term": {"id": "fixture-term"}})
        if path.endswith("manual-courses/batch-drafts"):
            item = json.loads(request.content)["groups"][0]["course"]
            assert item["date"] == "2026-11-25" and item["startTime"] == "14:00" and item["endTime"] == "17:00"
            return httpx.Response(200, json={"id": DRAFT_ID, "semesterId": "fixture-term", "groups": [
                {"source": "AI_TEXT", "course": item, "dates": [item["date"]], "conflicts": []}],
                "expiresAt": "2026-11-20T01:15:00+08:00"})
        return announcements.dispatch(request)
    return httpx.MockTransport(send)


def settings():
    """Build a self-contained settings object that never reads the workstation credential."""
    return Settings(_env_file=None, java_base_url="http://java.test", environment="production", llm_provider="deepseek",
                    llm_api_key="synthetic-key")


def ask(question, model, java, config=None):
    """Send one HTTP request through the real FastAPI app and request-local LangGraph."""
    with TestClient(create_app(config or settings(), java_transport=java, model_transport=model, clock=lambda: NOW)) as client:
        return client.post(API, json={"question": question}, headers={"Authorization": BEARER})


@pytest.mark.parametrize(("question", "calls", "content", "expected"), [
    ("解释 Java 接口", [], "接口约定对象支持的行为。", []),
    ("Java 如何添加依赖？", [], "可以在项目的构建配置中声明依赖。", []),
    ("我今天有哪些课", [tool("get_today_courses")], None, ["/api/v1/academic/timetable"]),
    ("有什么二课活动", [tool("search_second_class_activities")], None, ["/api/v1/second-classroom/activities/recommendations"]),
    ("查我的课和二课", [tool("get_today_courses"), tool("search_second_class_activities")], None,
     ["/api/v1/academic/timetable", "/api/v1/second-classroom/activities/recommendations"]),
])
def test_routes(question, calls, content, expected):
    """Assert ordinary chat has no Java calls and selected tools use only fixed authorized endpoints."""
    seen = []
    result = ask(question, provider(*calls, content=content), java_fixture(seen))
    assert result.status_code == 200 and sorted(seen) == sorted(expected)


@pytest.mark.parametrize("schedule_status", ["READY", "SYNC_STALE"])
def test_availability_uses_verified_schedule_before_filtering_activities(schedule_status):
    """Verify dependency order, exclusion of overlaps and unknown times, and stale-data refusal."""
    seen = []

    def stamp(hour):
        """Represent the provider's observed millisecond timestamp format."""
        return int(datetime(2026, 11, 21, hour, tzinfo=SHANGHAI).timestamp() * 1000)

    def response(request):
        """Only serve the schedule and a bounded disposable page of candidate activities."""
        path = request.url.path.rsplit("/", 1)[-1]
        seen.append(path)
        if path == "timetable":
            assert request.url.params["start"] == request.url.params["end"] == "2026-11-21"
            return httpx.Response(200, json={"status": schedule_status, "lastSyncedAt": None, "courses": [
                {"id": 77, "course": {"courseName": "[Fixture] Course", "date": "2026-11-21",
                 "startTime": "14:00", "endTime": "15:00", "classroom": "A302"}}
            ]})
        return httpx.Response(200, json=evaluated_activities([
            {"id": "91", "name": "Overlap", "fields": {"startTime": stamp(13), "endTime": stamp(15)}},
            {"id": "92", "name": "Adjacent", "fields": {"startTime": stamp(15), "endTime": stamp(17)}},
            {"id": "93", "name": "Unknown", "fields": {"startTime": stamp(16)}},
        ]))

    result = ask("明天下午如果没课，有什么二课活动？", provider(tool("suggest_activities_in_free_time",
                 date="2026-11-21", period="afternoon")), httpx.MockTransport(response)).json()
    if schedule_status == "SYNC_STALE":
        assert seen == ["timetable"] and not result["campus_cards"] and result["error_code"] == "SYNC_STALE"
    else:
        assert seen == ["timetable", "recommendations"] and [item["id"] for item in result["campus_cards"]] == ["92"]


@pytest.mark.parametrize(("question", "safe_text"), [
    ("我今天到底有什么课？", "还没取到校园数据"),
    ("帮我加一节实验课，今天在明德楼A302，课程叫实验。", "开始和结束时间"),
])
def test_unverified_model_prose_cannot_claim_private_facts(question, safe_text):
    """Discard unverified business prose and ask one minimal question when clock information is missing."""
    seen = []
    result = ask(question, provider(content="今天有一节未核实的课，已保存。"), java_fixture(seen)).json()
    assert not seen and result["outcome"] == "CLARIFY" and safe_text in result["answer"]
    assert "已保存" not in result["answer"] and not result["campus_cards"]


def test_notices_keep_citations():
    """Retain official provenance and coverage when DeepSeek routes to the original notice graph."""
    question = "计算机学院最近有什么通知？"
    result = ask(question, provider(tool("search_notices", question=question)), java_fixture([])).json()
    assert result["citations"] and result["coverage"]["college"]["id"] == 10


@pytest.mark.parametrize("call", [tool("get_today_courses", studentId="someone"), tool("confirm_manual_course")])
def test_unsafe_model_plan_is_rejected(call):
    """Reject attempted identity overrides and confirmation before any tool can reach Java."""
    seen = []
    result = ask("查询", provider(call), java_fixture(seen))
    assert not seen and result.json()["error_code"] == "MODEL_OUTPUT_REJECTED"


def test_tool_failure_is_not_an_empty_schedule():
    """Display an explicit upstream failure instead of inventing an empty or successful schedule."""
    result = ask("我今天有什么课", provider(tool("get_today_courses")),
                 httpx.MockTransport(lambda request: httpx.Response(503))).json()
    assert result["outcome"] == "ERROR" and not result["campus_cards"]


def test_planner_failure_does_not_repeat_semantic_inference(caplog):
    """A planner transport failure stops before another attempt or campus execution."""
    attempts = []
    good = provider(content="你好。").handler
    def model(request):
        """Simulate one temporary upstream failure followed by success."""
        attempts.append(request.url.path)
        return httpx.Response(503) if len(attempts) == 1 else good(request)
    with caplog.at_level("INFO", logger="uvicorn.error.aust_model"):
        result = ask("你好", httpx.MockTransport(model), java_fixture([]))
    assert len(attempts) == 1 and result.status_code == 503
    assert "total_tokens=120" not in caplog.text


ADD = "帮我添加一节实验课，下周三下午2点到5点，在明德楼A302，课程叫嵌入式系统实验。"


def test_draft_contains_runtime_date_and_no_confirmation():
    """Resolve the quote from Shanghai time and stop after Java returns its confirmation card."""
    seen = []
    call = tool("create_manual_course_draft", name="嵌入式系统实验", location="明德楼A302",
                date_text="下周三", time_text="下午2点到5点")
    result = ask(ADD, provider(call, forced="create_manual_course_draft"), java_fixture(seen)).json()
    assert seen == ["/api/v1/academic/schedule/sync-status", "/api/v1/academic/schedule/manual-courses/batch-drafts"]
    assert result["course_task"]["batch"]["id"] == DRAFT_ID


def test_draft_rejects_invented_time():
    """Keep HTML, model assumptions and missing date/time fields out of the write path."""
    seen = []
    call = tool("create_manual_course_draft", name="嵌入式系统实验", location="明德楼A302",
                date_text="下周三", time_text="下午1点到3点")
    result = ask(ADD.replace("下午2点到5点", "下午"), provider(call), java_fixture(seen)).json()
    assert not seen and result["course_task"]["batch"] is None
    assert "time" in result["course_task"]["groups"][0]["missing_fields"]


@pytest.mark.live_llm
@pytest.mark.parametrize(("question", "expected"), [
    ("你好，用一句话介绍自己。", "chat"),
    ("我今天有什么课？", "academic"),
    ("分别查一下今天我的课程和近期二课活动，这两个查询相互独立。", "mixed"),
    (ADD, "draft"),
])
def test_real_deepseek_route(question, expected):
    """Verify actual model routing while keeping all campus identity and responses synthetic."""
    if os.getenv("AUST_LIVE_DEEPSEEK") != "1":
        pytest.skip("Opt in with AUST_LIVE_DEEPSEEK=1")
    config = Settings(java_base_url="http://java.test", llm_provider="deepseek", llm_timeout=16, chat_timeout=35)
    seen = []
    response = ask(question, None, java_fixture(seen), config)
    result = response.json()
    assert response.status_code == 200, result.get("error_code")
    if expected == "chat":
        assert not seen and result["composition"] == "MODEL"
    if expected in {"academic", "mixed"}:
        actual = {card["kind"] for card in result["campus_cards"]}
        assert actual == ({"COURSE", "ACTIVITY"} if expected == "mixed" else {"COURSE"}), (seen, result.get("error_code"))
    if expected == "draft":
        assert result["course_task"]["batch"]["groups"][0]["dates"] == ["2026-11-25"], result.get("error_code")
