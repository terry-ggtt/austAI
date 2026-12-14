"""Synthetic conversations through the same HTTP app and Java client as the phone."""
from datetime import datetime

import httpx
import pytest
from fastapi.testclient import TestClient

from app.agent.services import SHANGHAI
from app.main import create_app
from conftest import API
from test_classroom_experience import SLOTS, room
from test_deepseek import BEARER, settings


@pytest.fixture
def chat():
    now = datetime(2026, 12, 13, 10, 10, tzinfo=SHANGHAI)
    calls = []
    state = {"status": "READY"}
    rows = [
        {"id": 11, "course": {"courseName": "高等数学", "date": "2026-12-14", "startTime": "08:00", "endTime": "09:40"}},
        {"id": 12, "course": {"courseName": "操作系统", "date": "2026-12-14", "startTime": "14:00", "endTime": "15:40"}},
        {"id": 13, "course": {"courseName": "JavaEE", "date": "2026-12-15", "startTime": "10:00", "endTime": "11:40"}},
    ]

    def java(request):
        assert request.method == "GET" and request.headers["Authorization"] == BEARER
        path = request.url.path.rsplit("/", 1)[-1]
        calls.append(path)
        params = request.url.params
        if path == "me":
            return httpx.Response(200, json={})
        if path == "timetable":
            return httpx.Response(200, json={"status": state["status"], "courses": [
                row for row in rows if params["start"] <= row["course"]["date"] <= params["end"]]})
        if path.isnumeric():
            row = next(row for row in rows if str(row["id"]) == path)
            return httpx.Response(200, json=row)
        if path == "periods":
            return httpx.Response(200, json={"verified": True, "units": SLOTS})
        if path == "campuses":
            return httpx.Response(200, json=[{"name": "校本部", "buildingsAvailable": True,
                "buildings": [{"id": "10", "name": "明理南楼"}, {"id": "20", "name": "天工北楼"}]}])
        assert path == "availability"
        building = params["buildingId"]
        data = [room("101", "1", "AVAILABLE"), room("201", "2", "AVAILABLE")]
        for item in data:
            item["room"].update(buildingId=building, name=item["room"]["id"])
        return httpx.Response(200, json={"date": params["date"], "buildingId": building, "dataStatus": "DATA",
            "semanticsVerified": True, "timeMappingVerified": True, "queriedAt": now.isoformat(), "rooms": data})

    def reject_model(request):
        pytest.fail("A fully specified follow-up should not require a model call")

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(reject_model), clock=lambda: now)) as client:
        def ask(question, session="phone"):
            result = client.post(API, headers={"Authorization": BEARER}, json={"question": question, "session_id": session})
            assert result.status_code == 200, result.text
            return result.json()

        yield ask, calls, rows, state


def test_empty_day_then_course_then_leave(chat):
    ask, calls, rows, state = chat
    del rows[:2]
    state["status"] = "NO_DATA"
    assert ask("明天有什么课")["answer"] == "明天没有课。"
    state["status"] = "READY"
    assert ask("后天呢")["campus_cards"][0]["id"] == "13"
    result = ask("这个课帮我请假")
    draft = result["leave_action"]
    assert "JavaEE（10:00–11:40）" in result["answer"] and "起止时间" not in result["answer"]
    assert calls[-1] == "13" and draft["missing_fields"] == ["leave_type", "reason"]
    assert (draft["start"], draft["end"]) == ("2026-12-15 10:00", "2026-12-15 11:40")


def test_follow_up_period_preserves_empty_day(chat):
    ask, _, rows, state = chat
    del rows[:2]
    state["status"] = "NO_DATA"
    ask("明天有什么课")
    assert ask("下午呢")["answer"] == "明天下午没有课。"


def test_course_date_then_leave_and_correction(chat):
    ask, calls, *_ = chat
    assert len(ask("明天有什么课")["campus_cards"]) == 2
    assert ask("后天呢")["campus_cards"][0]["id"] == "13"
    result = ask("这个课帮我请假")
    draft = result["leave_action"]
    assert (draft["start"], draft["end"]) == ("2026-12-15 10:00", "2026-12-15 11:40")
    assert draft["matched_courses"] == ["JavaEE（10:00–11:40）"] and calls[-1] == "13"
    assert draft["missing_fields"] == ["leave_type", "reason"] and "起止时间" not in result["answer"]
    assert ask("因为身体不适")["leave_action"]["start"] == draft["start"]
    changed = ask("时间改成10点到12点")["leave_action"]
    assert changed["end"] == "2026-12-15 12:00" and not changed["matched_courses"]


def test_ambiguous_leave_selects_visible_order(chat):
    ask, calls, *_ = chat
    ask("明天有什么课")
    answer = ask("帮我给这节课请假，我生病了")
    assert "选择" in answer["answer"] and answer["leave_action"]["start"] is None
    assert ask("第3门")["leave_action"]["start"] is None
    chosen = ask("第二门")["leave_action"]
    assert chosen["reason"] and chosen["start"] == "2026-12-14 14:00" and calls[-1] == "12"


@pytest.mark.parametrize("case", ["changed", "other-session", "empty", "stale", "room"])
def test_unverified_leave_time_stays_empty(chat, case):
    ask, calls, rows, state = chat
    ask("后天有什么课")
    if case == "changed":
        rows[2]["course"]["startTime"] = "10:30"
    if case == "empty":
        ask("今天呢")
    if case == "stale":
        state["status"] = "SYNC_STALE"
        ask("后天有什么课")
    if case == "room":
        ask("明天明理南楼一楼空教室")
    draft = ask("这节课请假", "other" if case == "other-session" else "phone")["leave_action"]
    assert not draft["start"] and not draft["end"] and not draft["matched_courses"]


def test_room_follow_ups_keep_independent_filters(chat):
    ask, calls, *_ = chat
    for text, building, floor, day, first, last, capacity in [
        ("明天下午明理南楼一楼有什么空教室", "10", "1", 14, None, None, None),
        ("那二楼呢", "10", "2", 14, None, None, None),
        ("换到天工北楼", "20", "2", 14, None, None, None),
        ("后天第3到4节呢", "20", "2", 15, 3, 4, None),
        ("至少30人", "20", "2", 15, 3, 4, 30),
        ("那下午两点到三点半呢", "20", "2", 15, None, None, 30),
    ]:
        result = ask(text)
        query = result["classroom_query"]
        assert (query["building_id"], query["floor"], query["query_date"], query["start_unit"],
                query["end_unit"], query["min_capacity"]) == (building, floor, f"2026-12-{day}", first, last, capacity)
        assert [card["id"] for card in result["campus_cards"]] == [f"{building}-{floor}01"]
    assert query["from_time"].startswith("14:00") and query["to_time"].startswith("15:30")
    count = calls.count("availability")
    assert ask("换到不存在楼")["outcome"] == "CLARIFY"
    assert calls.count("availability") == count


def test_conditional_room_checks_schedule_again_on_date_change(chat):
    ask, calls, *_ = chat
    result = ask("后天下午没课的话帮我找明理南楼一楼的空教室")
    assert result["campus_cards"][0]["kind"] == "CLASSROOM"
    result = ask("明天呢")
    assert result["campus_cards"][0]["kind"] == "COURSE"
    assert calls.count("timetable") == 2 and calls.count("availability") == 1

def test_course_to_room_uses_exact_window_and_returns_only_requested_periods(chat):
    ask, calls, *_ = chat
    ask("后天有什么课")
    result = ask("这节课的时间明理南楼有空教室吗")
    query = result["classroom_query"]
    assert query["query_date"] == "2026-12-15" and query["from_time"].startswith("10:00")
    assert query["to_time"].startswith("11:40") and "13" in calls
    assert result["campus_cards"][0]["classroom"]["free_runs"][0]["periods"] == [3, 4]


def test_clock_range_does_not_claim_lunch_break_and_new_topic_ends_room_filters(chat):
    ask, calls, *_ = chat
    result = ask("明理南楼10:00到15:40有空教室吗")
    assert not result["campus_cards"] and "无法确认" in result["answer"] and "availability" not in calls
    assert ask("明天有什么课")["campus_cards"][0]["kind"] == "COURSE"
    assert ask("后天呢")["campus_cards"][0]["id"] == "13"

def test_leave_uses_focused_detail_and_explicit_clock_overrides_course_time(chat):
    ask, *_ = chat
    ask("明天有什么课")
    assert ask("第二门在哪")["campus_cards"][0]["id"] == "12"
    draft = ask("这节课帮我请假，14:10到15:30")["leave_action"]
    assert draft["start"] == "2026-12-14 14:10" and draft["end"] == "2026-12-14 15:30"
    assert not draft["matched_courses"]
