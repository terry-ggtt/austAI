"""Exercise the V2 private LangGraph branch with synthetic school responses."""
from datetime import datetime

import httpx
import pytest

from conftest import app_client, evaluated_activities

TOKEN = "Bearer " + "x" * 43
CHAT = "/api/v1/agent/chat"


def stamp(time):
    """Encode a synthetic local event as the observed platform millisecond value."""
    return int(datetime.fromisoformat("2026-11-25T" + time + ":00+08:00").timestamp() * 1000)


def test_private_request_never_reads_java_without_an_app_token():
    """A private request supplies no data when the application session is absent."""
    with app_client(lambda r: pytest.fail("Unauthorized tool call")) as client:
        response = client.post(CHAT, json={"question": "我今天有什么课？"})
    assert response.headers["Cache-Control"] == "no-store"
    assert response.json()["tool_status"] == "AUTH_REQUIRED"
    assert "MODEL_DISABLED" in {warning["code"] for warning in response.json()["warnings"]}


@pytest.mark.parametrize(("freshness", "expected"), [("READY", ["2"]), ("SYNC_STALE", [])])
def test_combined_tool_rejects_overlapping_or_unverified_intervals(freshness, expected):
    """Only known non-overlapping activities survive a complete authorized schedule window."""
    calls = []

    def java(request):
        """Return the expected request-local timetable and one synthetic page of events."""
        assert request.headers["Authorization"] == TOKEN
        calls.append(request.url.path)
        if request.url.path.endswith("timetable"):
            assert request.url.params["start"] == "2026-11-25"
            return httpx.Response(200, json={"status": freshness, "courses": [{"id": 31, "course": {
                "courseName": "Fixture course", "date": "2026-11-25", "startTime": "10:00", "endTime": "11:00"}}]})
        events = [{"id": "1", "name": "Conflicting", "fields": {"startTime": stamp("10:30"), "endTime": stamp("12:00")}},
                  {"id": "2", "name": "After", "fields": {"startTime": stamp("11:00"), "endTime": stamp("12:00")}},
                  {"id": "3", "name": "Unknown", "fields": {"startTime": "unknown"}}]
        return httpx.Response(200, json=evaluated_activities(events))

    with app_client(java) as client:
        data = client.post(CHAT, headers={"Authorization": TOKEN}, json={"question": "周三没课的时候，有什么二课活动可以参加？"}).json()
    assert [row["id"] for row in data["campus_cards"]] == expected
    assert data["composition"] == "DATA_ONLY"
    assert len(calls) == (2 if freshness == "READY" else 1)


@pytest.mark.parametrize(("status", "code", "expected"), [(409, "SECOND_CLASSROOM_NOT_BOUND", "AUTH_REQUIRED"),
    (409, "SECOND_CLASSROOM_UNAUTHORIZED", "SESSION_EXPIRED"), (503, "NETWORK", "UPSTREAM_UNAVAILABLE"),
    (429, "RATE_LIMITED", "RATE_LIMITED")])
def test_second_classroom_errors_remain_distinct(status, code, expected):
    """A failed member read is never shown as a successful empty enrollment list."""
    with app_client(lambda r: httpx.Response(status, json={"code": code})) as client:
        data = client.post(CHAT, headers={"Authorization": TOKEN}, json={"question": "我报名了哪些活动？"}).json()
    assert data["tool_status"] == expected and data["outcome"] == "CLARIFY"
