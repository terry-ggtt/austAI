"""Exercise pending writes, deterministic revocation, and platform-specific authorization."""
import json

import httpx
from fastapi.testclient import TestClient

from app.main import create_app
from conftest import NOW
from test_academic_sprint import chat, java_mock, settings
from test_deepseek import DRAFT_ID

COURSE = "2837f14d-239a-4eba-b91d-aa75c2888599"


def test_text_confirmation_preserves_preview_without_writing():
    """Only the final authenticated card action may submit the validated Java batch."""
    paths = []

    def java(request):
        paths.append(request.url.path)
        return java_mock(request)

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        preview = chat(client, "网络实验：2026-11-25 14:00-17:00 A307。")
        for phrase in ("帮我添加到课表", "确认"):
            task = chat(client, phrase)["course_task"]
            assert task["batch"]["id"] == preview["course_task"]["batch"]["id"]
            assert not task["committed"]
        assert not any(path.endswith("/confirm") for path in paths)


def test_revocation_previews_owned_candidates_without_mutating():
    """An unmatched phrase never previews a different course and named deletion requires confirmation."""
    deleted = []
    rows = [
        {"id": COURSE, "batchId": DRAFT_ID, "semesterId": "fixture-term", "name": "计算机网络实验", "dates": ["2026-11-18"]},
        {"id": "1c393966-fafe-45c4-8555-17d9a72de81a", "batchId": DRAFT_ID, "semesterId": "fixture-term",
         "name": "Java 实验", "dates": ["2026-11-18"]},
    ]

    def java(request):
        """Return owner-scoped mock history and record explicit revocations."""
        path = request.url.path
        if path.endswith("/assistant"):
            return httpx.Response(200, json=[row for row in rows if row["id"] not in deleted])
        if path.endswith("/operations"):
            payload = json.loads(request.content)
            targets = rows if payload["scope"] == "LATEST_ADDITION" else [r for r in rows if r["id"] in payload["ids"]]
            return httpx.Response(200, json={"id": DRAFT_ID, "kind": "REMOVE", "expiresAt": NOW.isoformat(),
                "courses": [r | {"startTime": "08:00", "endTime": "08:45", "location": "A101"} for r in targets]})
        assert not path.endswith("/revoke")
        return java_mock(request)

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        assert chat(client, "撤销上一条AI加课记录")["outcome"] == "CLARIFY"
        assert chat(client, "把周三的 Python 实验课撤销")["outcome"] == "CLARIFY"
        assert not deleted
        answer = chat(client, "删除我通过 AI 添加的计算机网络")
        assert [row["id"] for row in answer["course_operation"]["courses"]] == [COURSE]
        assert not deleted


def test_authentication_uses_account_binding_evidence():
    """A missing app login and a missing second-classroom binding yield distinct actions."""
    def java(request):
        """Reject personalized activity reads when the second platform has no binding."""
        if request.url.path.endswith("/recommendations"):
            return httpx.Response(409, json={"code": "SECOND_CLASSROOM_NOT_BOUND"})
        return java_mock(request)
    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        assert chat(client, "有什么我能参加的活动", auth="")["authorization_required"] == "ACADEMIC"
        assert chat(client, "有什么我能参加的活动")["authorization_required"] == "SECOND_CLASSROOM"
