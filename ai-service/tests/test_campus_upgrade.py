"""Regressions for verified Agent tools, conditional reads and isolated follow-ups."""
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.agent.query import declared_registration_deadline
from app.main import create_app
from conftest import API, NOW, CampusFixture, notice
from test_deepseek import BEARER, USAGE, ask, provider, settings, tool


@pytest.mark.parametrize("status", ["READY", "SYNC_STALE", "NO_DATA"])
def test_conditional_classrooms(status):
    """Confirm that classroom work needs an authoritative, free timetable window."""
    paths = []

    def send(request):
        """Provide synthetic course and occupancy evidence for the selected status."""
        path = request.url.path
        paths.append(path.rsplit("/", 1)[-1])
        assert request.headers.get("Authorization") == BEARER
        if path.endswith("/timetable"):
            courses = [{"id": 1, "course": {"courseName": "测试课程", "date": "2026-11-21",
                "startTime": "11:40", "endTime": "12:10", "classroom": "A01"}}] if status == "READY" else []
            return httpx.Response(200, json={"status": status, "courses": courses})
        if path.endswith("/campuses"):
            return httpx.Response(200, json=[{"name": "西校区", "buildingsAvailable": True,
                "buildings": [{"id": "101", "name": "测试楼"}]}])
        assert request.url.params["minCapacity"] == "40"
        return httpx.Response(200, json={"date": "2026-11-21", "buildingId": "101", "dataStatus": "DATA",
            "semanticsVerified": True, "timeMappingVerified": True, "rooms": [
            {"room": {"id": "105", "name": "105", "buildingId":"101", "capacity": 60},
             "freeUnits": [{"unit": 5, "start": "14:00", "end": "14:45"}]}]})

    result = ask("明天下午没课的话，找容纳40人的空教室",
        provider(tool("find_classrooms_if_no_courses", date="2026-11-21", period="afternoon", min_capacity=40),
                 forced="find_classrooms_if_no_courses"),
        httpx.MockTransport(send)).json()
    if status == "NO_DATA":
        assert paths == ["timetable", "campuses", "availability"]
        assert result["campus_cards"][0]["kind"] == "CLASSROOM" and result["composition"] == "DATA_ONLY"
    else:
        assert paths == ["timetable"]
        assert result["error_code"] == "SYNC_STALE" if status == "SYNC_STALE" else result["campus_cards"][0]["kind"] == "COURSE"


def test_notice_followup_and_identity_scope():
    """Retry an official detail by visible result ID and reject cross-account context."""
    source = CampusFixture([notice(13)])
    model_calls = []

    def send(request):
        """Inspect the model's context without making an external request."""
        payload = json.loads(request.content)
        if 'AUST_INTENT_V1' in payload['messages'][0]['content']:
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({
                "intent": "notice_query", "confidence": 1})}}], "usage": USAGE})
        if "tools" not in payload:
            message = {"content": "我找到了这份学校公告。"}
        else:
            model_calls.append(payload)
            content = payload["messages"][-1]["content"]
            memory = payload["messages"][1]["content"]
            message = ({"tool_calls": [tool("get_notice_detail", notice_id=13)]} if "第一条" in content and "13" in memory
                       else {"content": "请告诉我公告的标题。"} if "第一条" in content
                       else {"tool_calls": [tool("search_notices", question=content)]})
        return httpx.Response(200, json={"choices": [{"message": message}], "usage": USAGE})

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(source.dispatch),
                               model_transport=httpx.MockTransport(send), clock=lambda: NOW)) as client:
        first = {"question": "计算机学院最近有哪些通知？", "session_id": "stable"}
        second = {"question": "第一条公告具体说了什么？", "session_id": "stable"}
        headers = {"Authorization": BEARER}
        assert client.post(API, json=first, headers=headers).json()["notices"][0]["id"] == 13
        assert client.post(API, json=second, headers=headers).json()["notices"][0]["id"] == 13
        assert client.post(API, json=second, headers={"Authorization": "Bearer " + "A"*43}).json()["notices"] == []
    assert "13" in model_calls[1]["messages"][1]["content"]
    assert "13" not in model_calls[2]["messages"][1]["content"]


def test_notice_college_alias_does_not_become_a_keyword():
    """A college heading scopes the source even when the model suggests it as a keyword."""
    question = "计算机学院最近有什么通知？"
    source = CampusFixture([notice(13)])
    result = ask(question, provider(tool("search_notices", question=question, filters={"keyword": "计算机学院"})),
                 httpx.MockTransport(source.dispatch)).json()
    assert result["outcome"] == "MATCHES" and result["notices"][0]["id"] == 13


def test_plan_has_requirements_and_cannot_infer_progress():
    """Surface a recursive plan and keep unavailable progress explicit in composition evidence."""
    def send(request):
        """Serve a synthetic normalized plan for the current student."""
        assert request.url.path == "/api/v1/academic/plan/me" and request.headers["Authorization"] == BEARER
        return httpx.Response(200, json={"name": "测试培养方案", "courses": [],
            "majorCourseSubstitutions": [], "studentCourseSubstitutions": [],
            "courseTree": [{"name": "基础课", "courses": [], "groups": [
                {"name": "数学", "groups": [], "courses": [{"id": "456", "courseName": "基础数学"}]}]}]})
    result = ask("我的培养方案中数学还要修什么？", provider(tool("get_academic_plan", keyword="数学")),
                 httpx.MockTransport(send)).json()
    assert result["composition"] == "DATA_ONLY" and any(row["id"] == "456" for row in result["campus_cards"])
    assert "无法确定已修或剩余课程" in result["answer"]



@pytest.mark.parametrize(("text", "expected"), [
    ("报名截止时间：2026年11月25日 17:00。", "2026-11-25"),
    ("请于2026年11月25日17:00前完成报名。", "2026-11-25"),
    ("请于2026年11月25日出席，报名后签到。", None),
    ("报名截止 11月25日。", None),
    ("报名截止2026年11月25日。报名截止2026年11月26日。", None),
])
def test_deadline_requires_explicit_registration_evidence(text, expected):
    """Only report a single unambiguous signup date with an explicit year."""
    value = declared_registration_deadline(text)
    assert (value.isoformat() if value else None) == expected


def test_occurrences_are_filtered_by_clock_overlap():
    """A course that starts earlier still overlaps when its end is inside the requested window."""
    def send(request):
        """Return three synthetic courses spanning the clock-range boundaries."""
        day = request.url.params["start"]
        def row(identifier, start, end):
            """Build one valid timetable occurrence for its requested date."""
            return {"id": identifier, "course": {"courseName": str(identifier), "date": day,
                "startTime": start, "endTime": end}}
        return httpx.Response(200, json={"status": "READY", "courses": [
            row(1, "13:30", "14:00"), row(2, "14:00", "15:15"), row(3, "16:00", "17:00")]})

    result = ask("明天下午2点到4点有什么课？",
        provider(tool("get_courses_by_date", start="2026-11-21", from_time="14:00", to_time="16:00")),
        httpx.MockTransport(send)).json()
    assert [row["id"] for row in result["campus_cards"]] == ["2"]


def test_second_classroom_enrollments_use_requested_read_page():
    """Use the authenticated member page API and preserve pagination evidence."""
    def send(request):
        """Verify page, filter, scope, read-only method and synthetic list response."""
        assert request.method == "GET" and request.url.path == "/api/v1/second-classroom/my-activities"
        assert request.headers["Authorization"] == BEARER
        assert dict(request.url.params) == {"pageNum": "2", "pageSize": "8", "category": "pending"}
        return httpx.Response(200, json={"pageNum": 2, "pageSize": 8, "total": 20,
                                         "list": [{"id": 17, "name": "测试活动"}]})

    result = ask("看看我的二课待审核报名，第2页", provider(tool("get_my_second_class_enrollments", page=2, category="pending")),
                 httpx.MockTransport(send)).json()
    assert result["results_truncated"] and result["campus_cards"][0]["id"] == "17"


def test_upcoming_registration_uses_official_notice_bodies():
    """Route a general signup cutoff question to official notices and keep matching citations."""
    question = "最近有没有即将截止的报名事项？"
    source = CampusFixture([notice(13, title="测试报名通知"), notice(14, title="另一项测试报名通知")],
        body={13: "报名截止时间为2026年11月25日。", 14: "报名截止时间为11月25日。"})
    result = ask(question, provider(tool("search_notices", question=question), forced="search_notices"),
                 httpx.MockTransport(source.dispatch)).json()
    assert [(row["id"], row["deadline"]) for row in result["notices"]] == [(13, "2026-11-25")]
    assert [row["notice_id"] for row in result["citations"]] == [13]


def test_independent_recent_activity_keeps_available_page():
    """A date for another tool or a guessed exact day must not erase a recent activity list."""
    from test_deepseek import java_fixture
    question = "查查今天的课表和近期二课活动"
    result = ask(question, provider(tool("get_today_courses"),
                 tool("search_second_class_activities", date="2026-11-20", ongoing_only=True)), java_fixture([])).json()
    assert {row["kind"] for row in result["campus_cards"]} == {"COURSE", "ACTIVITY"}
