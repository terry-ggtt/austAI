"""Classroom chat regressions using recorded expectations and explicit test occupancy."""
from datetime import datetime, timedelta
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.agent.services import SHANGHAI
from app.main import create_app
from conftest import API
from test_deepseek import BEARER, provider, settings, tool

TIMES_FILE = Path(__file__).resolve().parents[2] / "backend-java/backend-java/src/main/resources/classroom-times.properties"
CONFIGURED = next(line.split("=", 1)[1] for line in TIMES_FILE.read_text(encoding="utf-8").splitlines()
                  if line.startswith("aust.classroom.unit-times="))
SLOTS = [{"unit": index, "start": start, "end": end} for index, pair in enumerate(CONFIGURED.split(","), 1)
         for start, end in [pair.split("-")]]


def room(room_number, floor, fourth):
    """Build representative periods using only the explicitly supplied fixture status for period four."""
    statuses = ["AVAILABLE" if slot["unit"] in {3, 5, 6} else "OCCUPIED" for slot in SLOTS]
    statuses[3] = fourth
    slots = [slot | {"status": status} for slot, status in zip(SLOTS, statuses)]
    return {"room": {"id": room_number, "buildingId": "10", "name": "明德楼" + room_number, "floor": floor, "capacity": 40},
            "units": slots, "freeUnits": [slot for slot in slots if slot["status"] == "AVAILABLE"]}


def query(question, *, sampled="11:06", response="DATA", overrides=None, directory=None, deterministic=False):
    """Exercise the Agent graph with a Beijing clock and Java-shaped read responses."""
    now = datetime.fromisoformat("2026-11-23T" + sampled).replace(tzinfo=SHANGHAI)
    paths = []

    def java(request):
        """Serve the reviewed local read paths and capture whether occupancy was consulted."""
        path = request.url.path.rsplit("/", 1)[-1]
        paths.append(path)
        assert request.headers["Authorization"] == BEARER
        if path == "periods":
            return httpx.Response(200, json={"verified": True, "units": SLOTS})
        if path == "campuses":
            return httpx.Response(200, json=directory or [{"name": "校本部", "buildingsAvailable": True,
                                               "buildings": [{"id": "10", "name": "明德楼"}]}])
        assert path == "availability" and request.url.params["buildingId"] == "10"
        if response == "TIMEOUT":
            return httpx.Response(504)
        live = [room(key, "1", state) for key, state in {
            "102": "AVAILABLE", "103": "OCCUPIED", "104": "UNKNOWN", "105": "UNKNOWN",
            "106": "UNKNOWN", "107": "AVAILABLE", "108": "AVAILABLE", "109": "AVAILABLE",
        }.items()] + [room("201", "2", "AVAILABLE"), room("301", None, "AVAILABLE")]
        stamp = now - timedelta(minutes=5) if response == "STALE" else now
        return httpx.Response(200, json={"date": request.url.params["date"], "buildingId": "10",
            "dataStatus": "EMPTY" if response == "EMPTY" else "DATA", "semanticsVerified": True,
            "timeMappingVerified": True, "queriedAt": stamp.isoformat(), "rooms": [] if response == "EMPTY" else live})

    def reject_model(request):
        """Reject any attempted model call for the deterministic path."""
        pytest.fail("A standalone classroom query must not request a model-generated building")

    call = tool("find_available_classrooms", **(overrides or {}))
    transport = httpx.MockTransport(reject_model) if deterministic else provider(call, forced="find_available_classrooms")
    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java),
                               model_transport=transport,
                               clock=lambda: now)) as client:
        result = client.post(API, json={"question": question}, headers={"Authorization": BEARER})
    assert result.status_code == 200, result.json()
    return result.json(), paths


def test_current_room_uses_period_four_and_floor_from_the_question():
    """11:06 selects period four; absent or unknown room states cannot become recommendations."""
    result, paths = query("当前明德楼一楼的空教室", overrides={"date": "2026-11-24", "period": "afternoon"})
    assert paths == ["periods", "campuses", "availability"]
    scope = result["classroom_query"]
    assert (scope["intent"], scope["query_date"], scope["current_period"], scope["floor"]) == ("CURRENT", "2026-11-23", 4, "1")
    assert (scope["available_count"], scope["occupied_count"], scope["unknown_count"]) == (4, 1, 4)
    assert result["composition"] == "DATA_ONLY"
    assert {item["title"][-3:] for item in result["campus_cards"]} == {"102", "107", "108", "109"}
    first = result["campus_cards"][0]["classroom"]
    assert first["is_occupied_now"] is False and first["current_period"] == 4
    assert first["periods"][3]["start"] == "10:55:00" and first["next_free_period"] == 5
    assert first["continuous_free_periods"] == 1 and first["total_free_periods"] == 4


@pytest.mark.parametrize(("question", "intent", "day"), [
    ("今天明德楼一楼哪些空教室可以自习？", "DAY", "2026-11-23"),
    ("明德楼一楼第3节有哪些空教室？", "PERIOD", "2026-11-23"),
    ("明德楼一楼下午两点有哪些空教室？", "CLOCK", "2026-11-23"),
    ("明天上午明德楼一楼有哪些空教室？", "PERIOD", "2026-11-24"),
])
def test_other_time_intents(question, intent, day):
    """Use only the requested day, unit or clock concept when selecting rooms."""
    result, _ = query(question)
    assert result["classroom_query"]["intent"] == intent
    assert result["classroom_query"]["query_date"] == day
    assert result["campus_cards"]
    assert all(card["classroom"]["floor"] == "1" for card in result["campus_cards"])


def test_nonexistent_floor_is_explained():
    """Do not infer a floor from the first digit of a room's name."""
    result, _ = query("明德楼九楼当前有哪些空教室？")
    assert not result["campus_cards"] and "楼层记录" in result["answer"]


@pytest.mark.parametrize(("sampled", "word"), [("10:47", "课间"), ("22:01", "非上课时间"), ("11:40", "休息时段")])
def test_outside_teaching_periods_does_not_claim_rooms(sampled, word):
    """At slot boundaries and breaks only the verified schedule is consulted."""
    result, paths = query("现在明德楼有哪些空教室？", sampled=sampled)
    assert paths == ["periods"]
    assert word in result["answer"] and not result["campus_cards"]


@pytest.mark.parametrize(("state", "code", "word"), [
    ("EMPTY", None, "没有返回"),
    ("TIMEOUT", "UPSTREAM_TIMEOUT", "超时"),
    ("STALE", "CLASSROOM_DATA_STALE", "足够新"),
])
def test_absent_or_stale_data_is_not_availability(state, code, word):
    """Keep upstream failure, old snapshots and empty responses distinguishable."""
    result, _ = query("当前明德楼一楼的空教室", response=state)
    assert not result["campus_cards"] and result["error_code"] == code and word in result["answer"]


@pytest.mark.parametrize("location", ["天宫南一楼", "天工南一楼", "天工南楼一层", "天工南楼 1 楼", "天工南 1 层"])
def test_room_aliases_use_the_same_verified_building(location):
    """The HTTP graph sends the directory ID and preserves the requested floor independently of the model."""
    buildings = [{"name": "校本部", "buildingsAvailable": True, "buildings": [
        {"id": "10", "name": "天工南楼"}, {"id": "20", "name": "天工北楼"},
    ]}]
    result, paths = query(location + "空教室", directory=buildings, deterministic=True)
    assert paths == ["campuses", "availability"]
    assert result["classroom_query"]["building_id"] == "10"
    assert result["classroom_query"]["floor"] == "1"
    assert result["campus_cards"]
    assert all(card["classroom"]["source"] == "ACADEMIC" for card in result["campus_cards"])


def test_room_ambiguity_requests_a_choice_without_availability_io():
    """When two directory entries are near matches, preserve both and make no occupancy query."""
    buildings = [{"name": "校本部", "buildingsAvailable": True, "buildings": [
        {"id": "10", "name": "天工南楼"}, {"id": "20", "name": "天工北楼"},
    ]}]
    result, paths = query("天工东一楼空教室", directory=buildings, deterministic=True)
    assert paths == ["campuses"]
    assert result["outcome"] == "CLARIFY" and "天工南楼" in result["answer"] and "天工北楼" in result["answer"]
