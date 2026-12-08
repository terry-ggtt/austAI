"""Regressions for flexible out-of-preset conversation, colloquial course parsing, and natural draft edits."""
from datetime import date
import json

import httpx
from fastapi.testclient import TestClient

from app.agent import course_workflow, grades
from app.config import Settings
from app.main import create_app
from conftest import API, NOW, CampusFixture
from test_deepseek import BEARER, DRAFT_ID, USAGE


def _settings():
    """Return isolated DeepSeek test settings that never read workstation credentials."""
    return Settings(
        _env_file=None,
        java_base_url="http://java.test",
        environment="production",
        llm_provider="deepseek",
        llm_api_key="synthetic-key",
    )


def test_conceptual_grade_questions_chat_naturally_without_java_grade_lookup():
    """Do not hijack conceptual GPA/grade advice questions into personal academic grade lookups."""
    assert grades.grade_intent("绩点是怎么算的？") is None
    assert grades.grade_intent("GPA 3.5 算高吗？") is None
    assert grades.grade_intent("大学怎么提高平均绩点？") is None
    assert grades.grade_intent("我的绩点是多少？") is not None

    java_paths = []

    def java(request):
        java_paths.append(request.url.path)
        if request.url.path.endswith("/memories"):
            return httpx.Response(200, json=[])
        return CampusFixture().dispatch(request)

    def model(request):
        body = json.loads(request.content)
        system = body["messages"][0]["content"]
        if "AUST_INTENT_V1" in system:
            content = '{"intent":"general_chat","confidence":1}'
        else:
            content = "通常按课程学分加权计算平均绩点，满绩一般为 4.0 或 5.0，具体以学校培养手册为准。"
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}], "usage": USAGE})

    with TestClient(create_app(_settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(model), clock=lambda: NOW)) as client:
        res = client.post(API, json={"question": "绩点是怎么算的？", "session_id": "gpa-advice"},
                          headers={"Authorization": BEARER}).json()
        assert res["outcome"] == "CHAT" and res["composition"] == "MODEL"
        assert "加权" in res["answer"]
        assert not any("grades" in path for path in java_paths)


def test_non_general_intent_preserves_natural_model_advice_while_blocking_fake_writes():
    """Allow natural advice/clarification on domain intents without tools, while blocking fake write claims."""
    def java(request):
        if request.url.path.endswith("/memories"):
            return httpx.Response(200, json=[])
        return CampusFixture().dispatch(request)

    def helpful_model(request):
        body = json.loads(request.content)
        if "AUST_INTENT_V1" in body["messages"][0]["content"]:
            return httpx.Response(200, json={"choices": [{"message": {
                "content": '{"intent":"competition_query","confidence":0.92}'
            }}], "usage": USAGE})
        return httpx.Response(200, json={"choices": [{"message": {
            "content": "准备蓝桥杯建议先刷熟练枚举、二分、BFS/DFS、动态规划和最短路模板题。"
        }}], "usage": USAGE})

    def unsafe_write_model(request):
        body = json.loads(request.content)
        if "AUST_INTENT_V1" in body["messages"][0]["content"]:
            return httpx.Response(200, json={"choices": [{"message": {
                "content": '{"intent":"school_info_query","confidence":0.9}'
            }}], "usage": USAGE})
        return httpx.Response(200, json={"choices": [{"message": {
            "content": "好的，已经帮你添加到课表了！"
        }}], "usage": USAGE})

    with TestClient(create_app(_settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(helpful_model), clock=lambda: NOW)) as client:
        ok = client.post(API, json={"question": "蓝桥杯一般怎么备赛比较高效？"}, headers={"Authorization": BEARER}).json()
        assert ok["outcome"] == "CHAT" and ok["composition"] == "MODEL"
        assert "动态规划" in ok["answer"] and "还没查到结果" not in ok["answer"]

    with TestClient(create_app(_settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(unsafe_write_model), clock=lambda: NOW)) as client:
        blocked = client.post(API, json={"question": "缓考流程一般找哪个部门咨询"}, headers={"Authorization": BEARER}).json()
        assert blocked["outcome"] == "CLARIFY"
        assert "添加到课表" not in blocked["answer"]


def test_colloquial_chinese_numerals_reordered_names_and_course_name_draft_edits():
    """Parse Chinese numerals, flexible clause order, natural venues, and edit active drafts by course name."""
    today = date(2026, 11, 20)
    first = course_workflow.parse("帮我把周三下午五六节的Python实验加到课表，四到十一周，在云智慧实验室，鲍士老师", today)
    assert len(first) == 1
    assert (first[0].course_name, first[0].day_of_week, first[0].start_section, first[0].end_section) == ("Python实验", 3, 5, 6)
    assert first[0].weeks == list(range(4, 12))
    assert first[0].classroom == "云智慧实验室" and first[0].teacher == "鲍士老师"

    second = course_workflow.parse("周二晚六点到九点有一门操作系统，第一到十二周，数字媒体技术实验室，李洋老师", today)
    assert len(second) == 1
    assert (second[0].course_name, second[0].day_of_week, second[0].start_time, second[0].end_time) == ("操作系统", 2, "18:00", "21:00")
    assert second[0].weeks == list(range(1, 13))
    assert second[0].classroom == "数字媒体技术实验室" and second[0].teacher == "李洋老师"

    combined = [second[0], first[0]]
    edit = course_workflow.draft_follow_up("不对，把操作系统那门改到周四下午两点到五点", combined)
    assert edit is not None and edit.selection == (1,)
    updated = course_workflow.apply_follow_up(edit, combined, today)
    assert (updated[0].day_of_week, updated[0].start_time, updated[0].end_time) == (4, "14:00", "17:00")
    assert (updated[1].course_name, updated[1].day_of_week, updated[1].start_section) == ("Python实验", 3, 5)


def test_llm_course_create_fallback_strips_unquoted_times_and_previews_when_complete():
    """Route freeform course_create intents to course_workflow and sanitize unstated LLM time guesses."""
    seen_paths = []

    def java(request):
        seen_paths.append(request.url.path)
        if request.url.path.endswith("/auth/me"):
            return httpx.Response(200, json={"id": "synthetic"})
        if request.url.path.endswith("/memories"):
            return httpx.Response(200, json=[])
        if request.url.path.endswith("schedule/sync-status"):
            return httpx.Response(200, json={"term": {"id": "fixture-term"}})
        if request.url.path.endswith("manual-courses/batch-drafts"):
            group = json.loads(request.content)["groups"][0]["course"]
            return httpx.Response(200, json={
                "id": DRAFT_ID,
                "semesterId": "fixture-term",
                "groups": [{"source": "AI_TEXT", "course": dict(group, startTime="19:20", endTime="21:00"),
                            "dates": ["2026-11-26"], "conflicts": []}],
                "expiresAt": "2026-11-20T01:15:00+08:00",
            })
        return CampusFixture().dispatch(request)

    def model(request):
        system = json.loads(request.content)["messages"][0]["content"]
        if "AUST_INTENT_V1" in system:
            content = '{"intent":"course_create","confidence":0.95}'
        elif "AUST_COURSE_EXTRACT_V1" in system:
            # Deliberately include an invented time when user only said 下午; sanitizer must strip it!
            content = json.dumps({"groups": [{
                "course_name": "形势与政策",
                "classroom": "学术报告厅",
                "weeks": [12],
                "day_of_week": 4,
                "start_time": "14:00",
                "end_time": "16:00",
                "period": "下午",
            }]}, ensure_ascii=False)
        else:
            content = "ok"
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}], "usage": USAGE})

    with TestClient(create_app(_settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(model), clock=lambda: NOW)) as client:
        res = client.post(API, json={"question": "这学期形势与政策第十二周礼拜四下午在学术报告厅开讲，替我备忘进课表"},
                          headers={"Authorization": BEARER}).json()
        assert res["outcome"] == "CLARIFY"
        assert res["course_task"]["batch"] is None
        assert "time" in res["course_task"]["groups"][0]["missing_fields"]
        assert not any(path.endswith("batch-drafts") for path in seen_paths)


def test_ambiguous_course_time_takes_exact_input_and_escapes_cleanly_on_unrelated_sentences():
    """Resolve '是下午' directly and let unrelated '我要...' sentences escape instead of trapping the user."""
    def java(request):
        if request.url.path.endswith("/auth/me"):
            return httpx.Response(200, json={"id": "synthetic"})
        if request.url.path.endswith("/memories"):
            return httpx.Response(200, json=[])
        if request.url.path.endswith("schedule/sync-status"):
            return httpx.Response(200, json={"term": {"id": "fixture-term"}})
        if request.url.path.endswith("manual-courses/batch-drafts"):
            groups = json.loads(request.content)["groups"]
            return httpx.Response(200, json={
                "id": DRAFT_ID,
                "semesterId": "fixture-term",
                "groups": [{"source": "AI_TEXT", "course": dict(g["course"], startTime=g["course"]["startTime"] or "14:00",
                            endTime=g["course"]["endTime"] or "17:00"), "dates": ["2026-11-24"], "conflicts": []}
                           for g in groups],
                "expiresAt": "2026-11-20T01:15:00+08:00",
            })
        return CampusFixture().dispatch(request)

    def model(request):
        system = json.loads(request.content)["messages"][0]["content"]
        assert "AUST_CHOICE_V1" not in system
        if "AUST_INTENT_V1" in system:
            content = '{"intent":"general_chat","confidence":1}'
        else:
            content = "好的，先聊期末复习计划！"
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}], "usage": USAGE})

    with TestClient(create_app(_settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(model), clock=lambda: NOW)) as client:
        client.post(API, json={"question": "操作系统：1-4周周二下午数字媒体技术室", "session_id": "s1"},
                    headers={"Authorization": BEARER})
        asked = client.post(API, json={"question": "时间改成 2-5 点", "session_id": "s1"},
                            headers={"Authorization": BEARER}).json()
        assert asked["outcome"] == "CLARIFY" and asked["clarification_options"] == []
        resolved = client.post(API, json={"question": "第1组时间改成 14:00–17:00", "session_id": "s1"},
                               headers={"Authorization": BEARER}).json()
        assert resolved["course_task"]["groups"][0]["start_time"] == "14:00"

        client.post(API, json={"question": "操作系统：1-4周周二下午数字媒体技术室", "session_id": "s2"},
                    headers={"Authorization": BEARER})
        client.post(API, json={"question": "时间改成 2-5 点", "session_id": "s2"},
                    headers={"Authorization": BEARER})
        escaped = client.post(API, json={"question": "我要准备期末高数复习的那种方案", "session_id": "s2"},
                              headers={"Authorization": BEARER}).json()
        assert escaped["outcome"] == "CHAT" and "期末复习" in escaped["answer"]


def test_conversational_route_respects_configured_ceiling_and_accepts_truncated_prose():
    """Ensure legacy low llm_max_output_tokens (e.g. 320) does not truncate/reject open-ended chat answers."""
    seen_max_tokens = []

    def java(request):
        if request.url.path.endswith("/memories"):
            return httpx.Response(200, json=[])
        return CampusFixture().dispatch(request)

    def model(request):
        body = json.loads(request.content)
        if "AUST_INTENT_V1" in body["messages"][0]["content"]:
            return httpx.Response(200, json={"choices": [{"message": {
                "content": '{"intent":"general_chat","confidence":1}'
            }, "finish_reason": "stop"}], "usage": USAGE})
        seen_max_tokens.append(body["max_tokens"])
        return httpx.Response(200, json={"choices": [{
            "message": {"content": "这是一段详细的蓝桥杯备赛与算法刷题规划建议。"},
            "finish_reason": "length",
        }], "usage": USAGE})

    legacy_cfg = Settings(
        _env_file=None, java_base_url="http://java.test", environment="production",
        llm_provider="deepseek", llm_api_key="synthetic-key", llm_max_output_tokens=320, llm_timeout=6.0,
    )
    with TestClient(create_app(legacy_cfg, java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(model), clock=lambda: NOW)) as client:
        res = client.post(API, json={"question": "蓝桥杯省一大概需要掌握哪些算法？"}, headers={"Authorization": BEARER}).json()
        assert res["outcome"] == "CHAT" and res["composition"] == "MODEL"
        assert seen_max_tokens == [320]
        assert "蓝桥杯" in res["answer"]


def test_revoke_all_and_duplicate_course_names_return_relevant_popup_choices():
    """Offer relevant pop-up choices for '撤销所有ai加课' and duplicate-named AI courses instead of unrelated or empty options."""
    from conftest import evaluated_activities
    c1 = "11111111-b878-4194-a83e-c17ea7430965"
    c2 = "22222222-b878-4194-a83e-c17ea7430965"
    c3 = "33333333-b878-4194-a83e-c17ea7430965"
    rows = [
        {"id": c1, "batchId": DRAFT_ID, "semesterId": "fixture-term", "name": "计算机网络", "location": "A307", "dates": ["2026-10-30"]},
        {"id": c2, "batchId": DRAFT_ID, "semesterId": "fixture-term", "name": "计算机网络", "location": "A203", "dates": ["2026-11-23"]},
        {"id": c3, "batchId": DRAFT_ID, "semesterId": "fixture-term", "name": "Python", "location": "云智慧实验室", "dates": ["2026-11-24"]},
    ]
    selections: list[dict] = []

    def java(request):
        path = request.url.path
        if path.endswith("/auth/me"):
            return httpx.Response(200, json={"id": "synthetic"})
        if path.endswith("/memories"):
            return httpx.Response(200, json=[])
        if path.endswith("/assistant"):
            return httpx.Response(200, json=rows)
        if path.endswith("/operations"):
            payload = json.loads(request.content)
            selections.append(payload)
            selected = rows if payload["scope"] == "ALL" else [row for row in rows if row["id"] in payload["ids"]]
            return httpx.Response(200, json={"id": DRAFT_ID, "kind": "REMOVE", "expiresAt": NOW.isoformat(),
                "courses": [row | {"startTime": "08:00", "endTime": "08:45"} for row in selected]})
        assert not path.endswith("/revoke")
        if path.endswith("/second-classroom/activities/recommendations"):
            return httpx.Response(200, json=evaluated_activities([
                {"id": "101", "name": "光影润心", "fields": {"address": "明理南202", "isAbleEnroll": True}},
                {"id": "102", "name": "合肥高研院科创讲座", "fields": {"address": "合肥高研院B101", "isAbleEnroll": True}},
                {"id": "103", "name": "星穹铁道兴趣赛", "fields": {"address": "线上", "isAbleEnroll": True}},
            ]))
        return CampusFixture().dispatch(request)

    with TestClient(create_app(_settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        # 1. Duplicate-named course revocation offers exact pop-up options
        dup = client.post(API, json={"question": "撤销计算机网络 加课", "session_id": "rev-dup"},
                          headers={"Authorization": BEARER}).json()
        assert dup["outcome"] == "CLARIFY" and len(dup["clarification_options"]) == 2
        assert "A307" in dup["clarification_options"][0]["label"]
        assert "A203" in dup["clarification_options"][1]["label"]

        # Selecting the first option previews only c1.
        picked = client.post(API, json={"question": dup["clarification_options"][0]["message"], "session_id": "rev-dup"},
                             headers={"Authorization": BEARER}).json()
        assert picked["outcome"] == "CLARIFY"
        assert [row["id"] for row in picked["course_operation"]["courses"]] == [c1]

        # 2. "帮我撤销所有 ai 加课" offers relevant batch-revoke pop-up options (never "今天的课表")
        all_ask = client.post(API, json={"question": "帮我撤销所有 ai 加课", "session_id": "rev-all"},
                              headers={"Authorization": BEARER}).json()
        assert all_ask["outcome"] == "CLARIFY"
        assert [row["id"] for row in all_ask["course_operation"]["courses"]] == [c1, c2, c3]
        assert selections == [{"kind": "REMOVE", "scope": "SELECTED", "ids": [c1]}, {"kind": "REMOVE", "scope": "ALL"}]

        # 3. Second-classroom Huainan vs Hefei campus tagging & warning
        acts = client.post(API, json={"question": "这周有哪些二课活动？"}, headers={"Authorization": BEARER}).json()
        assert "合肥校区" in acts["answer"] and "淮南校区" in acts["answer"]
        assert any(w["code"] == "CROSS_CAMPUS_HEFEI" for w in acts["warnings"])
        locs = {card["id"]: card["location"] for card in acts["campus_cards"]}
        assert locs["101"] == "淮南校区 · 明理南202"
        assert locs["102"] == "合肥校区 · 合肥高研院B101"
        assert locs["103"] == "线上"

        huainan_only = client.post(API, json={"question": "淮南校区这周有哪些二课活动？"}, headers={"Authorization": BEARER}).json()
        assert [card["id"] for card in huainan_only["campus_cards"]] == ["101"]


def test_second_class_cancel_request_surfaces_enrolled_cards_for_in_app_confirmation():
    """Guide '帮我取消二课报名' to owned enrollment cards instead of executing a blind write or external redirect."""
    seen = []

    def java(request):
        seen.append((request.method, request.url.path))
        if request.url.path.endswith("/my-activities"):
            return httpx.Response(200, json={
                "total": 1, "pageNum": 1, "pageSize": 10,
                "list": [{"id": 501, "name": "误报的合肥讲座", "address": "合肥高研院101"}],
            })
        return CampusFixture().dispatch(request)

    with TestClient(create_app(_settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        res = client.post(API, json={"question": "帮我取消二课报名"}, headers={"Authorization": BEARER}).json()
        assert res["outcome"] == "MATCHES"
        assert res["second_class_portal"] is None
        assert [c["id"] for c in res["campus_cards"]] == ["501"]
        assert "申请取消报名" in res["answer"] and "不等于审核已完成" in res["answer"]
        assert all(method == "GET" for method, _ in seen)



