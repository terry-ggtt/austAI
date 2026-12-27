"""Contract tests for calendar decisions. Classifier stubs test dispatch, not real model accuracy."""
import asyncio
import json
from datetime import datetime, timedelta

import httpx
import pytest

from app.agent import availability
from app.agent.services import SHANGHAI, Timetable
from routing_bench import (FAST, GUARD, HYBRID, IMPLICIT, NOW, completion, first_step, send,
                           setup, simulate, timetable)


def test_frozen_routes():
    async def exercise():
        for q in FAST:
            assert await first_step(q) == "fast", q
        for q in HYBRID:
            assert await first_step(q) == "hybrid", q
        for q in IMPLICIT:
            assert await first_step(q) == "agent", q
        for q in GUARD:
            assert await first_step(q) not in {"hybrid", "fast"}, q
    asyncio.run(exercise())


def exercise(q, *, data=None, choice=0, intent=None, code=200, **options):
    reads, stages = [], []
    def java(req):
        assert req.method == "GET" and req.url.path == "/api/v1/academic/timetable"
        reads.append(dict(req.url.params))
        return httpx.Response(code,json=timetable() if data is None else data)
    def model(req):
        body = json.loads(req.content)
        if "AUST_INTENT_V1" in body["messages"][0]["content"]:
            stages.append("intent")
            return simulate(req) if intent is None else completion({"content":json.dumps(intent)})
        assert not body.get("tools")
        payload = json.loads(body["messages"][-1]["content"])
        assert set(payload)=={"windows","question"}
        assert "合成课" not in str(payload)
        stages.append("rank")
        return completion({"content":json.dumps({"choice":choice})})
    with setup(java,model,**options) as client:
        result = send(client,q)
    return result,reads,stages


@pytest.mark.parametrize("q,steps",[(HYBRID[0],["rank"]),(IMPLICIT[0],["intent","rank"]),
                                     (IMPLICIT[1],["intent","rank"])])
def test_one_verified_read(q,steps):
    res,reads,stages = exercise(q)
    assert stages == steps and reads == [{"start":"2026-11-21","end":"2026-11-21"}]
    assert "12:00–14:00" in res["answer"] and "120 分钟" in res["answer"]
    assert res["composition"]=="MODEL" and len(res["campus_cards"])==2


@pytest.mark.parametrize("status",["SYNC_STALE","NO_DATA"])
def test_unknown_is_not_free(status):
    res,reads,stages = exercise(IMPLICIT[0],data=timetable(status=status,courses=[]))
    assert res["tool_status"]==status and "空档" not in res["answer"]
    assert len(reads)==1 and stages==["intent"]


@pytest.mark.parametrize("code", [401,503])
def test_failed_read_is_not_free(code):
    res,reads,stages = exercise(HYBRID[0],code=code)
    assert res["error_code"] and not stages and "空档" not in res["answer"]


def test_missing_credentials():
    def impossible(_):
        pytest.fail("No upstream permitted")
    with setup(impossible,impossible) as client:
        res=client.post("/api/v1/agent/chat",json={"question":HYBRID[0]}).json()
    assert res["tool_status"]=="AUTH_REQUIRED"


def test_empty_but_verified_day():
    res,reads,stages = exercise(HYBRID[0],data=timetable(courses=[]))
    assert res["tool_status"]=="READY" and "12:00–18:00" in res["answer"]
    assert not res["campus_cards"] and stages==["rank"]


def test_continuous_not_sum():
    res,_,stages=exercise(HYBRID[5],data=timetable(courses=[("13:00","14:00"),("15:00","17:00")]))
    assert "没找到" in res["answer"] and "90 分钟" in res["answer"] and not stages


@pytest.mark.parametrize("choice", [None, True, -1, 8, "0", "15:00–15:30"])
def test_untrusted_advice_falls_back_without_rereading(choice):
    res,reads,stages=exercise(HYBRID[0],choice=choice)
    assert len(reads)==1 and stages==["rank"] and res["composition"]=="DATA_ONLY"
    assert "12:00–14:00" in res["answer"] and "15:00–15:30" not in res["answer"]
    assert res["warnings"][0]["code"]=="COMPOSITION_UNAVAILABLE"


def test_exhausted_budget_preserves_evidence():
    res,reads,stages=exercise(IMPLICIT[0],llm_turn_calls=1)
    assert stages==["intent"] and len(reads)==1
    assert "12:00–14:00" in res["answer"] and res["composition"]=="DATA_ONLY"


@pytest.mark.parametrize("q", ["我有时间出去一趟吗","明天和后天下午能抽空出去吗","明天上午或下午什么时候有空",
                               "明天25点到26点能出门吗","明天下午能挤出1.5小时吗"])
def test_unclear_never_guesses(q):
    res,reads,stages = exercise(q)
    assert not reads and stages==["intent"] and res["outcome"]=="CLARIFY"


def test_confidence_gate():
    res,reads,stages=exercise(IMPLICIT[0],intent={"intent":"schedule_query","confidence":0.2,
                                                 "filters":{"goal":"availability"}})
    assert res["outcome"]=="CLARIFY" and not reads and stages==["intent"]


def test_do_not_read_even_if_model_suggests():
    res,reads,stages=exercise("不要查我的课表，明天下午我有空吗")
    assert not stages
    assert not reads and res["outcome"]=="CLARIFY"


def test_ignore_model_dates_and_filter_duration():
    res,reads,_=exercise("明天下午有空练琴一个半小时吗",intent={"intent":"schedule_query","confidence":1,
                         "filters":{"goal":"availability","start":"2030-12-01","minutes":10}})
    assert reads==[{"start":"2026-11-21","end":"2026-11-21"}]
    assert "12:00–14:00" in res["answer"] and "15:40" not in res["answer"]


def test_use_all_rows_even_when_cards_truncate():
    rows=[("12:00","12:30")]*8+[("13:00","18:00")]
    res,_,stages=exercise(HYBRID[5],data=timetable(courses=rows))
    assert res["results_truncated"] and len(res["campus_cards"])==8
    assert "没找到" in res["answer"] and not stages


def test_clip_union_nested_touching_and_elapsed():
    rows=Timetable.model_validate(timetable(courses=[
        ("11:00","12:30"),("13:30","15:00"),("14:00","14:15"),("14:30","16:00"),
        ("16:00","16:20"),("17:00","19:00")])).courses
    start = datetime(2026,11,21,12,tzinfo=SHANGHAI)
    end = start+timedelta(hours=6)
    assert availability.gaps(rows,start,end,start+timedelta(minutes=40,seconds=1),None)==[
        {"window":"12:41–13:30","minutes":49},{"window":"16:20–17:00","minutes":40}]
    assert not availability.gaps(rows,start,end,end,None)


def test_clock_range_and_minimum():
    res,_,_=exercise("明天下午1点到3点能抽空吗")
    assert "13:00–14:00" in res["answer"] and "17:40" not in res["answer"]


def test_random_interval_union_against_minute_mask():
    """Independent minute-by-minute reference for 500 calendars (fixed seed)."""
    from random import Random
    rng = Random(20261227)
    midnight = datetime(2026, 11, 21, tzinfo=SHANGHAI)
    def clock(m):
        return f"{m//60:02d}:{m%60:02d}"
    for _ in range(500):
        start = rng.randrange(600, 900)
        end = rng.randrange(910, 1380)
        current = rng.randrange(480, 1380)
        minimum = rng.choice([None, 15, 45, 60, 90, 120])
        spans = [sorted(rng.sample(range(480, 1439),2)) for _ in range(rng.randrange(16))]
        rows = Timetable.model_validate(timetable(courses=[(clock(a),clock(b)) for a,b in spans])).courses
        free = [m >= current and not any(a <= m < b for a,b in spans) for m in range(start,end)]
        expected = []
        run = 0
        for m, available in enumerate(free+[False],start):
            if available:
                run += 1
            else:
                if run >= (minimum or 1):
                    expected.append({"window":clock(m-run)+"–"+clock(m), "minutes":run})
                run = 0
        expected.sort(key=lambda item:-item["minutes"])
        assert availability.gaps(rows,midnight+timedelta(minutes=start),midnight+timedelta(minutes=end),
                                 midnight+timedelta(minutes=current),minimum) == expected


def test_explicit_calendar_study_time_is_not_room_lookup():
    res,reads,stages = exercise("看看我明天下午的课表，什么时候适合去自习？")
    assert stages==["rank"] and len(reads)==1 and "12:00–14:00" in res["answer"]


def test_missing_location_stays_unknown():
    data=timetable()
    del data["courses"][0]["course"]["classroom"]
    res,reads,stages=exercise("明天第一节在哪上？",data=data)
    assert not stages and len(reads)==1 and "未提供" in res["answer"]


def test_invalid_calendar_not_a_free_day():
    data=timetable(courses=[("16:30","15:00")])
    result,reads,stages=exercise(HYBRID[0],data=data)
    assert len(reads)==1 and stages==[] and result["outcome"]=="ERROR"
    assert "空档" not in result["answer"]
