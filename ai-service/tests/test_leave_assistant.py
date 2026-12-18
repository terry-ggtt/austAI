"""Leave drafts, timetable prefill and report-back through the Agent HTTP contract."""
import json
from dataclasses import replace
from datetime import datetime, timezone

import httpx
import pytest
from fastapi.testclient import TestClient
from redis.exceptions import RedisError

from app.config import Settings
from app.main import create_app
from conftest import API
from test_deepseek import BEARER, USAGE


def no_java(request):
    raise AssertionError(f"Unexpected campus call: {request.method} {request.url.path}")


def test_leave_task_merges_only_explicit_changes_and_finishes_matching_revision():
    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(no_java),
                               clock=lambda: datetime(2026, 12, 8, 2, tzinfo=timezone.utc))) as client:
        def ask(text, conversation="leave-v2", bearer=BEARER):
            return client.post(API, json={"question": text, "session_id": conversation}, headers={"Authorization": bearer}).json()

        first = ask("帮我请假")["leave_action"]
        second = ask("明天下午两点到四点。")["leave_action"]
        third = ask("因为身体不舒服，需要去医院复诊。")["leave_action"]
        ready = ask("校内请假，不离校。")["leave_action"]
        assert first["task_type"] == "LEAVE" and first["step"] == "REASON"
        assert first["missing_fields"] == ["leave_type", "start", "end", "reason"]
        assert len({row["task_id"] for row in (first, second, third, ready)}) == 1
        assert len({row["task_revision"] for row in (first, second, third, ready)}) == 4
        assert second["start"] == ready["start"] == "2026-12-09 14:00"
        assert second["end"] == ready["end"] == "2026-12-09 16:00"
        assert third["reason"] == ready["reason"] == "身体不舒服，需要去医院复诊"
        assert ready["leave_type"] == "IN_CAMPUS" and not ready["out"] and ready["missing_fields"] == []
        assert datetime.fromisoformat(ready["expires_at"]) > datetime.fromisoformat(ready["created_at"])
        assert ask("去医院复诊", "second")['leave_action'] is None
        assert ask("不离校", bearer="Bearer " + "G" * 43)["leave_action"] is None
        assert ask("给我解释什么是递归")["leave_action"] is None
        moved = ask("时间改成12月10日下午三点到五点")["leave_action"]
        assert moved["start"] == "2026-12-10 15:00" and moved["end"] == "2026-12-10 17:00"
        assert moved["reason"] == ready["reason"]
        invalid = ask("明天16:00到14:00")["leave_action"]
        assert (invalid["start"], invalid["end"]) == (moved["start"], moved["end"])
        leaving = ask("需要离校")["leave_action"]
        assert leaving["out"] and leaving["reason"] == ready["reason"] and leaving["start"] == moved["start"]
        cleared = ask("清空请假原因")["leave_action"]
        assert cleared["reason"] is None and cleared["start"] == moved["start"]
        assert ask(f"结束请假草稿 #{ready['task_id']} #{ready['task_revision']}")["error_code"] == "STALE_LEAVE_DRAFT"
        finished = ask(f"结束请假草稿 #{cleared['task_id']} #{cleared['task_revision']}")["leave_action"]
        assert not finished["active"] and ask("不离校")["leave_action"] is None
        assert ask("帮我请假")["leave_action"]["task_id"] != ready["task_id"]
        assert not ask("取消当前请假草稿")["leave_action"]["active"]
        assert ask("明天14:00到16:00")["leave_action"] is None


@pytest.mark.parametrize("question", ["明天下午两点到四点", "明天14:00到16:00", "12月9日下午两点到四点",
                                      "因为身体不舒服", "因为要去医院", "不离校", "需要离校", "去医院复诊", "取消请假草稿"])
def test_storage_read_failure_blocks_leave_follow_up_without_writing(question):
    class Unavailable:
        async def get(self, key):
            raise RedisError("offline")

        async def save(self, *_args, **_kwargs):
            raise AssertionError("A failed read must not write the conversation")

    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(no_java))) as client:
        client.app.state.agent = replace(client.app.state.agent, redis_conversations=Unavailable())
        result = client.post(API, headers={"Authorization": BEARER}, json={"session_id": "storage", "question": question}).json()
        assert result["error_code"] == "LEAVE_TASK_UNAVAILABLE" and result["leave_action"] is None
        assert result["answer"] == "当前请假任务暂时无法读取，请稍后重试。为避免丢失已填写的信息，本次没有修改或提交请假内容。"


def test_storage_write_failure_keeps_the_saved_leave_and_does_not_claim_cancellation():
    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(no_java))) as client:
        agent = client.app.state.agent

        class Unwritable:
            async def get(self, key):
                return agent.conversations.get(key)

            async def save(self, *_args, **_kwargs):
                raise RedisError("offline")

        def ask(question):
            return client.post(API, headers={"Authorization": BEARER}, json={"session_id": "storage", "question": question}).json()

        first = ask("帮我请假")["leave_action"]
        client.app.state.agent = replace(agent, redis_conversations=Unwritable())
        result = ask("取消请假草稿")
        assert result["error_code"] == "LEAVE_TASK_SAVE_UNCONFIRMED" and result["leave_action"] is None
        client.app.state.agent = agent
        assert ask("不离校")["leave_action"]["task_id"] == first["task_id"]


def test_leave_draft_resolves_beijing_time_and_ignores_invented_reason():
    def model(request):
        messages = json.loads(request.content)["messages"]
        if "AUST_LEAVE_DRAFT_V1" in messages[0]["content"]:
            assert json.loads(messages[1]["content"])["beijing_time"] == "2026-12-08 00:20"
            extracted = {"start": "2026-12-09 14:00", "end": "2026-12-09 16:00", "reason": "编造的诊断"}
            return httpx.Response(200, json={
                "choices": [{"message": {"content": json.dumps(extracted)}}], "usage": USAGE,
            })
        return httpx.Response(200, json={
            "choices": [{"message": {"content": json.dumps({"reason": "因身体不适需前往校医院复诊检查，特此请假"})}}],
            "usage": USAGE,
        })

    settings = Settings(_env_file=None, java_base_url="http://java.test", environment="production",
                        llm_provider="deepseek", llm_api_key="synthetic-key")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(no_java),
                               model_transport=httpx.MockTransport(model),
                               clock=lambda: datetime(2026, 12, 7, 16, 20, tzinfo=timezone.utc))) as client:
        reply = client.post(API, headers={"Authorization": BEARER}, json={
            "session_id": "leave-test", "question": "帮我明天下午2:00至4:00申请校内请假，因为我要去校医院复诊，不离校",
        })
        assert reply.headers["cache-control"] == "no-store"
        action = reply.json()["leave_action"]
        assert action["kind"] == "DRAFT"
        assert action["leave_type"] == "IN_CAMPUS"
        assert action["start"] == "2026-12-09 14:00"
        assert action["end"] == "2026-12-09 16:00"
        assert "编造的诊断" not in action["reason"]
        assert "校医院复诊" in action["reason"]
        assert "reason_completed" not in action
        assert action["out"] is False
        assert "approver_id" not in action
        assert reply.json()["clarification_options"] == []
        assert action["step"] == "CONFIRM"


def test_leave_draft_accepts_multi_turn_fields_and_starts_fresh_on_an_explicit_new_request():
    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(no_java),
                               clock=lambda: datetime(2026, 12, 7, 6, 0, tzinfo=timezone.utc))) as client:
        def ask(text):
            return client.post(API, headers={"Authorization": BEARER}, json={
                "session_id": "leave-follow-up", "question": text,
            }).json()

        first = ask("我要申请校内请假")
        assert first["leave_action"]["step"] == "REASON"
        second = ask("牙疼")
        reason = second["leave_action"]["reason"]
        assert "牙疼" in reason and len(reason) >= 10
        assert not any(word in reason for word in ("医院", "医生", "诊断"))
        assert second["leave_action"]["step"] == "TIME"
        third = ask("明天14:35至16:21")
        assert third["leave_action"]["start"] == "2026-12-08 14:35"
        assert third["leave_action"]["end"] == "2026-12-08 16:21"
        assert third["leave_action"]["reason"] == reason
        changed = ask("原因改成牙疼")
        assert "牙疼" in changed["leave_action"]["reason"]
        assert changed["leave_action"]["reason"] != reason
        fresh = ask("重新申请校内请假")
        assert fresh["leave_action"]["reason"] is None and fresh["leave_action"]["start"] is None
        cancelled = ask("取消请假草稿")
        assert cancelled["leave_action"]["active"] is False
        assert all(r["clarification_options"] == [] for r in (first, second, third, fresh, cancelled))


@pytest.mark.parametrize("schedule_available", [True, False])
def test_sick_tomorrow_afternoon_classes_prefills_timetable_without_approval_choices(schedule_available):
    def java(request):
        if request.url.path == "/api/v1/academic/timetable":
            if not schedule_available:
                return httpx.Response(503)
            return httpx.Response(200, json={
                "status": "READY",
                "courses": [
                    {"id": 1, "course": {"courseName": "计算机网络", "date": "2026-12-08", "startTime": "14:00:00", "endTime": "15:40:00"}},
                    {"id": 2, "course": {"courseName": "操作系统", "date": "2026-12-08", "startTime": "16:00:00", "endTime": "17:40:00"}},
                ],
            })
        raise AssertionError(f"Unexpected path: {request.url.path}")

    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(java),
                               clock=lambda: datetime(2026, 12, 7, 6, 0, tzinfo=timezone.utc))) as client:
        r1 = client.post(API, headers={"Authorization": BEARER}, json={
            "session_id": "class-leave", "question": "我生病了，明天下午的课帮我请假",
        }).json()
        act = r1["leave_action"]
        if schedule_available:
            assert act["start"] == "2026-12-08 14:00"
            assert act["end"] == "2026-12-08 17:40"
            assert len(act["matched_courses"]) == 2
        else:
            assert act["start"] is None and act["end"] is None and act["matched_courses"] == []
        assert len(act["reason"]) >= 10
        assert "身体" in act["reason"]
        assert "approvers" not in act
        assert r1["clarification_options"] == []


def test_report_fetches_owned_leaves_and_does_not_prefill_a_position():
    def java(request):
        if request.url.path == "/api/v1/cpdaily/leaves/unreported":
            return httpx.Response(200, json={
                "items": [{
                    "leave": {"id": "lv_01", "type": "校内请假", "status": "2", "actStatus": "7", "start": "12-07 14:00", "end": "12-07 16:00", "reason": "因身体不适前往医院复诊"},
                    "out": False,
                    "autoReport": True,
                    "reportPlaces": ["安徽理工大学"],
                    "suggestedLocation": "安徽省淮南市田家庵区泰丰大街168号（安徽理工大学淮南本部东侧）",
                    "suggestedLongitude": "117.033910",
                    "suggestedLatitude": "32.559055",
                }],
                "presetPlaces": [{
                    "id": "huainan-east",
                    "address": "安徽省淮南市田家庵区泰丰大街168号（安徽理工大学淮南本部东侧）",
                    "longitude": "117.033910",
                    "latitude": "32.559055",
                    "radius": 800,
                }],
                "ipHint": "已根据当前网络 IP（10.20.30.*）匹配校内销假围栏地址",
            })
        raise AssertionError(f"Unexpected path: {request.url.path}")

    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(java))) as client:
        reply = client.post(API, headers={"Authorization": BEARER}, json={"question": "帮我销假"}).json()
        assert reply["outcome"] == "ACTION"
        act = reply["leave_action"]
        assert act["kind"] == "REPORT"
        assert act["selected_leave_id"] == "lv_01"
        assert act["leaves"][0]["act_status"] == "7" and not act["leaves"][0]["auto_report"]
        assert "销假逾期" in reply["answer"] and "自动销假" not in reply["answer"]
        assert act["report_location"] is None and act["longitude"] is None and act["latitude"] is None
        assert act["ip_hint"] is None and act["preset_places"] == []
        assert "手机上读取本次定位" in reply["answer"]


def test_campus_approval_and_leave_phase_are_distinct_and_incomplete_scans_are_not_empty_results():
    def java(request):
        assert request.method == "GET"
        if request.url.path == "/api/v1/cpdaily/leaves/unreported":
            return httpx.Response(200, json={"items": [], "partial": True})
        assert request.url.path == "/api/v1/cpdaily/leaves"
        return httpx.Response(200, json={"rows": [{"id": "approved", "status": "2", "actStatus": "7"}]})

    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(java))) as client:
        headers = {"Authorization": BEARER}
        records = client.post(API, headers=headers, json={"question": "看看我的请假审批状态"}).json()
        assert "销假逾期" in records["answer"] and "已撤回" not in records["answer"]
        report = client.post(API, headers=headers, json={"question": "帮我销假"}).json()
        assert report["leave_action"]["partial"] is True
        assert "未能核实" in report["answer"] and "没有" not in report["answer"]


def test_unauthenticated_report_and_ambiguous_time_stay_safe_without_java_writes():
    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(no_java))) as client:
        for question, kind in (("帮我销假", "REPORT"), ("看看我的请假审批状态", "RECORDS"),
                               ("今天有查寝吗", "CHECKIN"), ("帮我撤销刚才的请假单", "RECORDS"),
                               ("取消请假单", "RECORDS")):
            reply = client.post(API, json={"question": question}).json()
            assert reply["outcome"] == "ACTION"
            assert reply["leave_action"]["kind"] == kind
            if "撤销" in question or "取消" in question:
                assert reply["leave_action"]["pending_withdraw"] is True
        reply = client.post(API, json={"question": "帮我明天上午申请请假"}).json()
        assert reply["leave_action"]["kind"] == "DRAFT"
        assert reply["leave_action"]["start"] is None and reply["leave_action"]["end"] is None
        assert reply["leave_action"]["reason"] is None
