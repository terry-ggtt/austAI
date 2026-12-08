"""Chat-entry regression with independent Java fixtures and recorded request bodies."""
import json
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.agent.course_operations import recognize_course_operation
from app.agent.course_workflow import java_group, selected_weeks
from app.main import create_app
from app.schemas import ChatResponse, CourseProposal, CourseTask, Coverage
from conftest import NOW
from test_deepseek import BEARER, USAGE, ask, provider
from test_academic_sprint import OTHER, chat, java_mock, settings

COURSE = "11111111-1111-4111-8111-111111111111"
OPERATION = "22222222-2222-4222-8222-222222222222"
ROW = {"id": COURSE, "name": "操作系统", "semesterId": "fixture", "location": "A101",
       "startTime": "08:00", "endTime": "09:00", "dates": ["2026-11-25"]}


def test_scoped_course_name_edit_is_saved_without_model_or_campus_write():
    def java(request):
        assert request.method == "GET" and request.url.path == "/api/v1/auth/me"
        return httpx.Response(200, json={"id": "synthetic"})

    def no_model(request):
        raise AssertionError("A scoped course rename must be handled by rules")

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java), model_transport=httpx.MockTransport(no_model),
                               clock=lambda: NOW)) as client:
        store = client.app.state.agent.conversations
        key = store.key(BEARER, "natural-edit")
        original = CourseTask(active=True, groups=[CourseProposal(course_name="Python", teacher="合成教师", classroom="A302",
                              semester_id="fixture", day_of_week=3, weeks=[4, 7], start_section=9, end_section=12)])
        store.save(key, ChatResponse(request_id=uuid4(), answer="合成草稿", coverage=Coverage(status="NOT_CHECKED"),
                                     outcome="ACTION", course_task=original), public=False)
        result = client.post("/api/v1/agent/chat", headers={"Authorization": BEARER},
                             json={"session_id": "natural-edit", "question": "统一命名为 Python 实验。"}).json()
        assert result["outcome"] == "ACTION" and result["course_task"]["batch"] is None
        persisted = store.get(key)["COURSE_TASK"]
        assert persisted["revision"] == result["course_task"]["revision"] != str(original.revision)
        assert persisted["groups"][0] == original.groups[0].model_dump(mode="json") | {"course_name": "Python 实验"}


def test_draft_recurrence_keeps_exact_weeks_for_lists_and_only_filters_requested_parity():
    group = CourseProposal(day_of_week=3, weeks=[4, 7, 9, 11], week_mode="LIST")
    assert java_group(group)["course"]["recurrence"]["weeks"] == [4, 7, 9, 11]
    odd = group.model_copy(update={"parity": "ODD"})
    assert group.weeks == [4, 7, 9, 11]
    assert selected_weeks(odd) == [7, 9, 11]
    rule = java_group(odd)["course"]["recurrence"]
    assert rule == {"dayOfWeek": 3, "firstWeek": 7, "lastWeek": 11, "weeks": [7, 9, 11], "parity": "EVERY"}
    even_range = group.model_copy(update={"weeks": list(range(7, 18)), "week_mode": "RANGE", "parity": "EVEN"})
    assert selected_weeks(even_range) == [8, 10, 12, 14, 16]
    assert java_group(even_range)["course"]["recurrence"] == {
        "dayOfWeek": 3, "firstWeek": 7, "lastWeek": 17, "weeks": None, "parity": "EVEN",
    }


@pytest.fixture
def campus_chat():
    """Yield a chat client and its Java request trace, including only synthetic records."""
    trace = []

    def java(request):
        """Serve request from owned fixtures and record the path, query and JSON body."""
        path = request.url.path
        params = dict(request.url.params)
        body = json.loads(request.content) if request.content else None
        trace.append((path, params, body))
        if path.endswith("/assistant"):
            row = {**ROW, "revokedAt": NOW.isoformat()} if params.get("revokedOnly") else ROW
            return httpx.Response(200, json=[row] if params.get("courseName", ROW["name"]) == ROW["name"] else [])
        if path.endswith("/academic/timetable"):
            return httpx.Response(200, json={"courses": [], "status": "READY", "semesterId": "fixture"})
        if path.endswith("/operations"):
            return httpx.Response(200, json={"id": OPERATION, "kind": body["kind"], "courses": [ROW],
                                            "expiresAt": NOW.isoformat()})
        if path.endswith("/confirm"):
            assert path.endswith("/" + OPERATION + "/confirm")
            return httpx.Response(200, json={"id": OPERATION, "kind": "RESTORE", "appliedAt": NOW.isoformat(),
                                            "changedOn": "2026-11-25"})
        return java_mock(request)

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java),
                               model_transport=provider(content="请说明想查询的内容。"), clock=lambda: NOW)) as client:
        yield client, trace


@pytest.mark.parametrize("question", ["我有哪些 AI 加课", "列出我之前添加的课程", "看看我加了什么课",
                                         "我之前让 AI 加的课程有哪些", "帮我看看我现在有多少门 AI 加的课"])
def test_course_read_never_creates(campus_chat, question):
    """Each question must reach the authenticated read and return real schedule details."""
    client, trace = campus_chat
    result = chat(client, question)
    assert result["campus_cards"][0]["when"] == "08:00–09:00"
    assert not result.get("course_task")
    assert [(p.split("/")[-1], body) for p, _, body in trace] == [("assistant", None)]


@pytest.mark.parametrize("question", ["恢复操作系统的 AI 加课", "恢复操作系统", "帮我找回操作系统",
                                      "把删掉的操作系统恢复一下", "请恢复操作系统这门课"])
def test_restore_target_reaches_java(campus_chat, question):
    """Each surface form selects only the verified revoked row and never applies its preview."""
    client, trace = campus_chat
    result = chat(client, question)
    assert result["course_operation"]["kind"] == "RESTORE"
    assert trace[0][1] == {"revokedOnly": "true", "courseName": "操作系统"}
    assert trace[-1][2] == {"kind": "RESTORE", "scope": "SELECTED", "ids": [COURSE]}


@pytest.mark.parametrize("stop", ["算了，不恢复了", "我有哪些 AI 加课", "查看加课草稿", "帮我查询一下今天的课表", "怎么登录二课"])
def test_interrupted_confirmation(campus_chat, stop):
    """A cancellation or unrelated read clears the current confirmation without a write."""
    client, trace = campus_chat
    assert chat(client, "恢复操作系统")["course_operation"]
    chat(client, stop)
    if "今天" in stop:
        assert any(p.endswith("/academic/timetable") for p, _, _ in trace)
    chat(client, "确认")
    assert not any(p.endswith("/confirm") for p, _, _ in trace)


def test_resume_and_confirm(campus_chat):
    """Resolve a missing name and confirm the server-issued ID in its original user and chat only."""
    client, trace = campus_chat
    assert "哪门" in chat(client, "恢复我的 AI 加课")["answer"]
    assert chat(client, "操作系统")["course_operation"]["id"] == OPERATION
    chat(client, "确认", auth=OTHER)
    chat(client, "确认", session="another")
    assert not any(p.endswith("/confirm") for p, _, _ in trace)
    result = chat(client, "确认")
    assert result["course_changed_on"] == "2026-11-25"
    assert trace[-1][0].endswith(f"/{OPERATION}/confirm")


@pytest.mark.parametrize("question", ["删除操作系统安全", "恢复操作系统安全", "找回编译原理"])
def test_no_partial_name_or_all_fallback(campus_chat, question):
    """Unknown full names produce no preview even when a shorter title exists."""
    client, trace = campus_chat
    assert not chat(client, question).get("course_operation")
    assert not any(body is not None for _, _, body in trace)


def test_move_location_and_undo(campus_chat):
    """A location edit carries its reviewed value, while undo preserves its business action."""
    client, trace = campus_chat
    assert chat(client, "把操作系统改到 A311")["course_operation"]["kind"] == "UPDATE"
    assert trace[-1][2]["move"]["location"] == "A311"
    assert recognize_course_operation("撤销刚才添加的操作系统").verb == "UNDO_CREATE"

def test_elliptical_followups_use_displayed_records(campus_chat):
    """Reread a displayed subject and review only displayed IDs for a subsequent bulk deletion."""
    client, trace = campus_chat
    assert chat(client, "列出我之前添加的课程")["campus_cards"]
    assert chat(client, "操作系统呢？")["campus_cards"][0]["id"] == COURSE
    assert trace[-1][1]["courseName"] == "操作系统"
    assert chat(client, "全部删除")["course_operation"]["kind"] == "REMOVE"
    assert trace[-1][2] == {"kind": "REMOVE", "scope": "SELECTED", "ids": [COURSE]}

def test_draft_interruption_and_short_time_slot(campus_chat):
    """Keep the name while filling time, then require fresh review after a separate course query."""
    client, trace = campus_chat
    first = chat(client, "帮我添加一门操作系统")
    assert first["course_task"]["groups"][0]["course_name"] == "操作系统"
    edited = chat(client, "周三晚上")
    group = edited["course_task"]["groups"][0]
    assert group["course_name"] == "操作系统" and group["day_of_week"] == 3
    assert chat(client, "我有哪些 AI 加课")["campus_cards"]
    assert chat(client, "确认")["course_action"] == "CONFIRMATION_REQUIRED"
    assert not any(path.endswith("/confirm") for path, _, _ in trace)

def test_cancel_card_uses_only_the_reviewed_operation(campus_chat):
    """An obsolete cancellation cannot discard another preview or reach the Java cancel path."""
    client, trace = campus_chat
    assert chat(client, "恢复操作系统")["course_operation"]["id"] == OPERATION
    assert chat(client, f"取消课程操作 #{COURSE}")["tool_status"] == "STALE_COURSE_CARD"
    result = chat(client, f"取消课程操作 #{OPERATION}")
    assert result["outcome"] == "ACTION"
    assert [p for p, _, _ in trace if p.endswith("/cancel")] == [
        f"/api/v1/academic/schedule/manual-courses/assistant/operations/{OPERATION}/cancel"]

@pytest.mark.parametrize("target,expect_preview", [("操作系统", True), ("编译原理", False), (None, False)])
def test_model_proposal_cannot_widen_scope(target, expect_preview):
    """A semantic proposal can name a literal subject but cannot authorize IDs or all-record scope."""
    previews = []

    def model(request):
        """Return a synthetic structured classification with intentionally overbroad filters."""
        result = {"intent": "course_restore", "target": target, "confidence": .98,
                  "filters": {"scope": "ALL", "ids": [OPERATION]}}
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(result)}}], "usage": USAGE})

    def java(request):
        """Supply only an authenticated deleted row and capture the actual preview payload."""
        if request.url.path.endswith("/assistant"):
            assert request.url.params["courseName"] == "操作系统"
            return httpx.Response(200, json=[{**ROW, "revokedAt": NOW.isoformat()}])
        if request.url.path.endswith("/operations"):
            previews.append(json.loads(request.content))
            return httpx.Response(200, json={"id": OPERATION, "kind": "RESTORE", "courses": [ROW],
                                            "expiresAt": NOW.isoformat()})
        return java_mock(request)

    result = ask("能把操作系统放回原先的位置吗", httpx.MockTransport(model), httpx.MockTransport(java)).json()
    assert bool(result.get("course_operation")) == expect_preview
    assert previews == ([{"kind": "RESTORE", "scope": "SELECTED", "ids": [COURSE]}] if expect_preview else [])
