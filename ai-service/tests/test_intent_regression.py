"""Regression coverage for natural course operations through the actual chat endpoint."""
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.agent.classroom_search import FLOOR
from app.agent.building_directory import resolve_buildings
from app.agent.campus_domains import Campus
from app.agent.course_operations import recognize_course_operation
from app.main import create_app
from conftest import NOW
from test_academic_sprint import chat, java_mock, settings


@pytest.mark.parametrize("question", [
    "帮我取消所有 AI 加课。",
    "把之前 AI 添加的课程全部删掉。",
    "我不想要刚才添加的课程了。",
    "把操作系统这门课从课表中移除。",
    "这门实验课不要添加了。",
])
def test_operation_never_creates_draft(question):
    """Route each non-add command before any proposal extraction."""
    paths = []

    def java(request):
        """Record Java paths and return an empty owned course list."""
        paths.append(request.url.path)
        if request.url.path.endswith("/operations"):
            return httpx.Response(404, json={"code": "COURSE_OPERATION_NO_MATCH"})
        if request.url.path.endswith("/assistant"):
            return httpx.Response(200, json=[])
        return java_mock(request)

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        result = chat(client, question)
    assert not result.get("course_task") or not result["course_task"]["groups"]
    assert not any("drafts" in path for path in paths)
    assert result["outcome"] == "CLARIFY"

GOLDEN = [
    ("帮我取消所有 AI 加课。", "COURSE_DELETE", "ALL"),
    ("把之前 AI 添加的课程全部删掉。", "COURSE_DELETE", "ALL"),
    ("清空助手加课", "COURSE_DELETE", "ALL"),
    ("AI 课全都去掉", "COURSE_DELETE", "ALL"),
    ("撤消所有 AＩ 加课", "COURSE_DELETE", "ALL"),
    ("删除 AI 添加的操作系统。", "COURSE_DELETE", "SELECTED"),
    ("把操作系统这门课从课表中移除。", "COURSE_DELETE", "SELECTED"),
    ("删除所有课程", "COURSE_DELETE", "ALL"),
    ("删除本学期所有 AI 课程", "COURSE_DELETE", "ALL"),
    ("删除刚才 AI 添加的操作系统", "COURSE_DELETE", "SELECTED"),
    ("我不想要刚才添加的课程了。", "COURSE_UNDO", "LATEST_ADDITION"),
    ("撤销上次 AI 添加的课程。", "COURSE_UNDO", "LATEST_ADDITION"),
    ("上一批 AI 课程都撤销", "COURSE_UNDO", "LATEST_ADDITION"),
    ("撤消最近加课", "COURSE_UNDO", "LATEST_ADDITION"),
    ("恢复上次删除的 AI 课程", "COURSE_UNDO", "LATEST_REMOVAL"),
    ("撤销刚才的删除", "COURSE_UNDO", "LATEST_REMOVAL"),
    ("找回刚删掉的课程", "COURSE_UNDO", "LATEST_REMOVAL"),
    ("取消这份加课草稿。", "COURSE_DRAFT_CANCEL", None),
    ("这门实验课不要添加了。", "COURSE_DRAFT_CANCEL", None),
    ("这份草稿作废", "COURSE_DRAFT_CANCEL", None),
    ("加课取消吧", "COURSE_DRAFT_CANCEL", None),
    ("不录了，这份草稿取消", "COURSE_DRAFT_CANCEL", None),
    ("把操作系统改到周三第三节。", "COURSE_UPDATE", "SELECTED"),
    ("麻烦把操作系统调到星期三第3节", "COURSE_UPDATE", "SELECTED"),
    ("操作系统挪到周三第三节", "COURSE_UPDATE", "SELECTED"),
    ("操作系统换到第3节", "COURSE_UPDATE", "SELECTED"),
    ("帮我添加一门操作系统。", None, None),
    ("怎样撤销所有 AI 加课", None, None),
    ("请别删除所有 AI 课程", None, None),
    ("取消二课报名", None, None),
    ("查询 AI 加课的取消记录", None, None),
    ("删除我手动添加的操作系统", None, None),
]


@pytest.mark.parametrize(("question", "action", "scope"), GOLDEN)
def test_course_operation_golden(question, action, scope):
    """Verify target scope, write consent and negative examples at the deterministic boundary."""
    intent = recognize_course_operation(question)
    assert (intent.action if intent else None) == action
    assert (intent.filters.get("scope") if intent else None) == scope
    if action in {"COURSE_DELETE", "COURSE_UNDO", "COURSE_UPDATE"}:
        assert intent.requires_confirmation
    if question in {"删除所有课程", "删除本学期所有 AI 课程"}:
        assert intent.clarification_required and intent.missing_slots == ["ai_scope"]


@pytest.mark.parametrize("location", [
    "天宫南一楼", "天工南一楼", "天工南楼一层", "天工南楼 1 楼",
    "天工南 1 层", "天公南１Ｆ", "麻烦查一下天宫南楼一楼", "天工南楼",
])
def test_building_golden(location):
    """Spelling and floor forms resolve to the same directory-supplied ID."""
    directory = [Campus.model_validate({"name": "校本部", "buildingsAvailable": True, "buildings": [
        {"id": "s", "name": "天工南楼"}, {"id": "n", "name": "天工北楼"},
    ]})]
    rows, specific = resolve_buildings(directory, location + "空教室", FLOOR)
    assert specific and [row.id for _, row in rows] == ["s"]


def test_ambiguous_or_missing_building_has_no_guessed_id():
    """Return both close candidates or no candidates rather than widening to all buildings."""
    directory = [Campus.model_validate({"name": "校本部", "buildingsAvailable": True, "buildings": [
        {"id": "s", "name": "天工南楼"}, {"id": "n", "name": "天工北楼"},
    ]})]
    rows, specific = resolve_buildings(directory, "天工东一楼空教室", FLOOR)
    assert specific and {building.id for _, building in rows} == {"s", "n"}
    assert resolve_buildings(directory, "不存在楼一楼空教室", FLOOR) == ([], True)


def test_add_name_and_persisted_move_use_separate_http_workflows():
    """Keep the name from an add command and prepare an owned move without confirming it."""
    move_requests = []
    course = {"id": "11111111-1111-4111-8111-111111111111", "name": "操作系统",
              "location": "A101", "semesterId": "fixture", "startTime": "10:00",
              "endTime": "10:45", "dates": ["2026-11-25"]}

    def java(request):
        """Serve owned history and capture the normalized operation by HTTP path."""
        if request.url.path.endswith("/assistant"):
            return httpx.Response(200, json=[course])
        if request.url.path.endswith("/operations"):
            move_requests.append(json.loads(request.content))
            return httpx.Response(200, json={"id": course["id"], "kind": "UPDATE", "courses": [course],
                "expiresAt": NOW.isoformat()})
        return java_mock(request)

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        result = chat(client, "把操作系统改到周三第三节。")
        assert result["course_action"] == "UPDATE" and result["course_operation"]["kind"] == "UPDATE"
        draft = chat(client, "帮我添加一门操作系统。")
        assert draft["course_task"]["groups"][0]["course_name"] == "操作系统"
        draft_moved = chat(client, "把操作系统改到周三第三节。")
        assert draft_moved["course_task"]["groups"][0]["start_section"] == 3
        stopped = chat(client, "取消这份加课草稿。")
        assert not stopped["course_task"]["active"]
    assert move_requests == [{"kind": "UPDATE", "scope": "SELECTED", "ids": [course["id"]],
                              "move": {"dayOfWeek": 3, "startUnit": 3, "endUnit": 3}}]


def test_delete_preview_blocks_ambiguous_confirmation_from_an_older_draft():
    """Keep the original draft available while requiring confirmation on the new operation card."""
    course = {"id": "11111111-1111-4111-8111-111111111111", "name": "操作系统",
              "location": "A101", "semesterId": "fixture", "startTime": "10:00",
              "endTime": "10:45", "dates": ["2026-11-25"]}
    writes = []

    def java(request):
        """Allow separate previews and detect unexpected course confirmation calls."""
        if request.url.path.endswith("/operations"):
            return httpx.Response(200, json={"id": course["id"], "kind": "REMOVE", "courses": [course],
                "expiresAt": NOW.isoformat()})
        if request.url.path.endswith("/confirm"):
            writes.append(request.url.path)
        if request.url.path.endswith("/assistant"):
            return httpx.Response(200, json=[])
        return java_mock(request)

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        before = chat(client, "网络实验：2026-11-25 14:00-17:00 A307。")["course_task"]
        assert before["batch"]
        removal = chat(client, "帮我取消所有 AI 加课。")
        assert removal["course_operation"]["kind"] == "REMOVE"
        assert removal["course_task"]["batch"]["id"] == before["batch"]["id"]
        blocked = chat(client, "确认")
        assert blocked["outcome"] == "CLARIFY" and blocked["course_action"] == "CONFIRMATION_REQUIRED"
        resumed = chat(client, "继续加课草稿")
        assert resumed["course_task"]["batch"]["id"] == before["batch"]["id"]
        assert not writes
