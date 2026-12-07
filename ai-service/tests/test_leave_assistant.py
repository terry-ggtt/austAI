"""Leave assistant tests: quick options, <10-char completion, timetable course window, counselor choice, and report-back."""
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


def test_leave_draft_resolves_beijing_time_completes_short_reason_and_ignores_invented_reason():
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

    def java(request):
        if request.url.path == "/api/v1/cpdaily/approve-flow":
            return httpx.Response(200, json={
                "approvers": [{"id": "c1", "name": "张导员", "role": "辅导员", "counselor": True}],
                "steps": ["辅导员"],
                "defaultApproverId": "c1",
            })
        raise AssertionError(f"Unexpected campus call: {request.method} {request.url.path}")

    settings = Settings(_env_file=None, java_base_url="http://java.test", environment="production",
                        llm_provider="deepseek", llm_api_key="synthetic-key")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(java),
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
        assert len(action["reason"]) >= 10
        assert action["reason_completed"] is True
        assert action["out"] is False
        assert action["approver_id"] == "c1"
        assert action["step"] == "CONFIRM"


def test_step_by_step_leave_wizard_options_and_custom_short_reason():
    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(no_java),
                               clock=lambda: datetime(2026, 12, 7, 6, 0, tzinfo=timezone.utc))) as client:
        # 1. "我要请假" -> pops up quick reasons + last option EDIT for custom reason
        r1 = client.post(API, headers={"Authorization": BEARER}, json={
            "session_id": "wiz-1", "question": "我要请假",
        }).json()
        assert r1["outcome"] == "CLARIFY"
        assert r1["leave_action"]["step"] == "REASON"
        opts = r1["clarification_options"]
        assert len(opts) == 4
        assert opts[0]["kind"] == "REPLY"
        assert opts[-1]["kind"] == "EDIT"

        # 2. User types short custom reason (< 10 chars) -> auto-completed to >= 10 chars, moves to TIME step
        r2 = client.post(API, headers={"Authorization": BEARER}, json={
            "session_id": "wiz-1", "question": "牙疼",
        }).json()
        assert r2["leave_action"]["step"] == "TIME"
        assert len(r2["leave_action"]["reason"]) >= 10
        assert r2["leave_action"]["reason_completed"] is True
        assert any(o["kind"] == "REPLY" for o in r2["clarification_options"])


def test_sick_tomorrow_afternoon_classes_extracts_timetable_and_counselor_options():
    def java(request):
        if request.url.path == "/api/v1/academic/timetable":
            return httpx.Response(200, json={
                "status": "READY",
                "courses": [
                    {"id": 1, "course": {"courseName": "计算机网络", "date": "2026-12-08", "startTime": "14:00:00", "endTime": "15:40:00"}},
                    {"id": 2, "course": {"courseName": "操作系统", "date": "2026-12-08", "startTime": "16:00:00", "endTime": "17:40:00"}},
                ],
            })
        if request.url.path == "/api/v1/cpdaily/approve-flow":
            return httpx.Response(200, json={
                "approvers": [
                    {"id": "adm-1", "name": "院级管理员", "role": "院级管理员", "counselor": False},
                    {"id": "coun-1", "name": "王导员", "role": "辅导员", "counselor": True},
                ],
                "steps": ["辅导员"],
                "defaultApproverId": "coun-1",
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
        assert len(act["reason"]) >= 10
        assert act["step"] == "APPROVER"
        assert any("王导员" in o["label"] for o in r1["clarification_options"])

        # Selecting counselor advances to CONFIRM ready for 1-click submission
        r2 = client.post(API, headers={"Authorization": BEARER}, json={
            "session_id": "class-leave", "question": "审批人选 王导员",
        }).json()
        assert r2["leave_action"]["approver_id"] == "coun-1"
        assert r2["leave_action"]["step"] == "CONFIRM"
        assert r2["outcome"] == "ACTION"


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
