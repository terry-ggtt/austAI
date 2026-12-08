"""Leave drafts, timetable prefill and report-back through the Agent HTTP contract."""
import json
from datetime import datetime, timezone

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from conftest import API
from test_deepseek import BEARER, USAGE


def no_java(request):
    raise AssertionError(f"Unexpected campus call: {request.method} {request.url.path}")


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
        assert second["leave_action"]["reason"] == "牙疼"
        assert second["leave_action"]["step"] == "TIME"
        third = ask("明天14:35至16:21")
        assert third["leave_action"]["start"] == "2026-12-08 14:35"
        assert third["leave_action"]["end"] == "2026-12-08 16:21"
        assert third["leave_action"]["reason"] == "牙疼"
        fresh = ask("重新申请校内请假")
        assert fresh["leave_action"]["reason"] is None and fresh["leave_action"]["start"] is None
        cancelled = ask("取消请假草稿")
        assert cancelled["leave_action"]["active"] is False
        assert all(r["clarification_options"] == [] for r in (first, second, third, fresh, cancelled))


def test_sick_tomorrow_afternoon_classes_prefills_timetable_without_approval_choices():
    def java(request):
        if request.url.path == "/api/v1/academic/timetable":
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
        assert act["start"] == "2026-12-08 14:00"
        assert act["end"] == "2026-12-08 17:40"
        assert len(act["matched_courses"]) == 2
        assert act["reason"] == "生病了"
        assert "approvers" not in act
        assert r1["clarification_options"] == []


def test_report_fetches_owned_leaves_and_does_not_prefill_a_position():
    def java(request):
        if request.url.path == "/api/v1/cpdaily/leaves/unreported":
            return httpx.Response(200, json={
                "items": [{
                    "leave": {"id": "lv_01", "type": "校内请假", "status": "3", "start": "12-07 14:00", "end": "12-07 16:00", "reason": "因身体不适前往医院复诊"},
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
        assert act["report_location"] is None and act["longitude"] is None and act["latitude"] is None
        assert act["ip_hint"] is None and act["preset_places"] == []
        assert "手机上读取本次定位" in reply["answer"]


def test_unauthenticated_report_and_ambiguous_time_stay_safe_without_java_writes():
    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(no_java))) as client:
        for question, kind in (("帮我销假", "REPORT"), ("看看我的请假审批状态", "RECORDS"), ("今天有查寝吗", "CHECKIN")):
            reply = client.post(API, json={"question": question}).json()
            assert reply["outcome"] == "ACTION"
            assert reply["leave_action"]["kind"] == kind
        reply = client.post(API, json={"question": "帮我明天上午申请请假"}).json()
        assert reply["leave_action"]["kind"] == "DRAFT"
        assert reply["leave_action"]["start"] is None and reply["leave_action"]["end"] is None
        assert reply["leave_action"]["reason"] is None
