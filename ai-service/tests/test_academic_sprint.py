"""Exercise routing, temporary task ownership and image upload through authenticated chat."""
import asyncio
import base64
import json
import os
from datetime import date, timedelta
from io import BytesIO
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

from app.agent.course_workflow import parse
from app.agent import conversation
from app.agent.vision import CompatibleVision, clean_image
from app.config import Settings
from app.main import create_app
from app.schemas import CourseProposal
from conftest import API, NOW
from test_deepseek import BEARER, DRAFT_ID, settings

TEXT = """计算机网络：
实验：9-12周周五下午A307。
课设：13-17周周一晚上A203。
Python实验：4、7、9、11周周三第9-12节A410。
编译原理实验：7-10周周四晚上18:00-21:00 A302。"""
OTHER = "Bearer " + "G" * 43


def test_weeks_are_explicit():
    """Preserve explicit parity, row inheritance, disjoint weeks and ambiguous day-parts."""
    rows = parse(TEXT, NOW.date())
    assert [row.course_name for row in rows] == ["计算机网络实验", "计算机网络课设", "Python实验", "编译原理实验"]
    assert [row.day_of_week for row in rows] == [5, 1, 3, 4]
    assert rows[2].weeks == [4, 7, 9, 11]
    assert sum(len(row.weeks) for row in rows) == 17
    assert rows[0].period == "下午" and rows[0].start_time is None
    assert parse("实验设计：第4-9周单周周三第3节A307。", NOW.date())[0].weeks == [5, 7, 9]


def java_mock(request):
    """Provide safe synthetic identity, semester, grade and course-preview responses."""
    path = request.url.path
    if path.endswith("/auth/me"):
        return httpx.Response(200, json={})
    if path.endswith("/schedule/sync-status"):
        return httpx.Response(200, json={"term": {"id": "fixture-term"}})
    if path.endswith("/cancel"):
        return httpx.Response(200, json={"id": path.split("/")[-2]})
    if path.endswith("/batch-drafts"):
        incoming = json.loads(request.content)
        groups = []
        for group in incoming["groups"]:
            item = group["course"]
            rule = item["recurrence"]
            dates = [str(date(2026, 8, 31) + timedelta(weeks=week - 1, days=rule["dayOfWeek"] - 1))
                     for week in rule["weeks"]] if rule else [item["date"]]
            item["startTime"] = item["startTime"] or "17:50"
            item["endTime"] = item["endTime"] or "21:55"
            groups.append({**group, "dates": dates, "conflicts": []})
        return httpx.Response(200, json={"id": DRAFT_ID, "semesterId": "fixture-term",
                                       "groups": groups, "expiresAt": NOW.isoformat()})
    if path.endswith("/grades/me/overview"):
        return httpx.Response(200, json={"totalCredits": {"value": "14.50", "status": "PARSED"},
            "totalGp": {"value": "3.25", "status": "PARSED"}, "courseCount": 8, "years": []})
    raise AssertionError(path)


def chat(client, question, *, auth=BEARER, session="suite", suffix="", **extra):
    """Send a synthetic turn and return its parsed JSON."""
    return client.post(API + suffix, headers={"Authorization": auth},
                       json={"question": question, "session_id": session, **extra}).json()


@pytest.mark.parametrize("action,scenario", [("CONFIRM", "verified"), ("CONFIRM", "unknown"), ("CANCEL", "verified")])
def test_structured_draft_action_uses_current_revision_without_model(action, scenario):
    from uuid import uuid4

    course_id = str(uuid4())
    writes = []
    draft = None

    def java(request):
        if request.url.path.endswith(("/confirm", "/cancel")):
            writes.append(request.url.path)
            if scenario == "unknown":
                raise httpx.ReadTimeout("synthetic acknowledgement lost", request=request)
            if action == "CONFIRM":
                return httpx.Response(200, json={"id": DRAFT_ID, "semesterId": "fixture-term", "courseIds": [course_id]})
        if request.url.path.endswith("/assistant"):
            group = draft["batch"]["groups"][0]
            course = group["course"]
            return httpx.Response(200, json=[{
                "id": course_id, "batchId": DRAFT_ID, "semesterId": "fixture-term",
                "name": course["name"], "location": course["location"], "startTime": course["startTime"],
                "endTime": course["endTime"], "source": group["source"], "dates": group["dates"],
            }])
        return java_mock(request)

    def no_model(_request):
        pytest.fail("A structured draft action should never call the model")

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(no_model), clock=lambda: NOW)) as client:
        draft = chat(client, "帮我添加一节实验课，下周三下午2点到5点，在明德楼A302，课程叫嵌入式系统实验。")["course_task"]
        assert draft["batch"]["id"] == DRAFT_ID
        command = {"action": action, "draft_id": DRAFT_ID, "revision": draft["revision"]}
        assert chat(client, "操作", draft_action=command, auth=OTHER)["tool_status"] == "STALE_COURSE_CARD"
        stale = dict(command, revision=str(uuid4()))
        assert chat(client, "操作", draft_action=stale)["tool_status"] == "STALE_COURSE_CARD"
        assert writes == []
        result = chat(client, "操作", draft_action=command)
        if scenario == "unknown":
            assert result["error_code"] == "DRAFT_STATUS_UNCONFIRMED"
        elif action == "CONFIRM":
            assert result["course_task"]["committed"] and result["course_task"]["changed_on"]
        else:
            assert result["course_task"]["active"] is False
        assert chat(client, "操作", draft_action=command)["tool_status"] == "STALE_COURSE_CARD"
        assert len(writes) == 1


def test_context_edit_retry_and_identity():
    """Reuse prior entities without a topic guess, preserve them on Java failure, and isolate both keys."""
    failures = 1

    def java(request):
        """Fail the first preview and allow the explicitly requested retry."""
        nonlocal failures
        if request.url.path.endswith("/batch-drafts") and failures:
            failures -= 1
            return httpx.Response(409, json={"code": "CURRENT_TERM_UNAVAILABLE"})
        return java_mock(request)

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        staged = chat(client, "计算机网络实验：9-12周周五下午A307。")
        assert staged["course_task"]["active"] is True
        assert not chat(client, "帮我加课", auth=OTHER)["course_task"]["groups"]
        assert not chat(client, "帮我加课", session="another")["course_task"]["groups"]
        draft = chat(client, "帮我加课")["course_task"]
        assert draft["groups"][0]["course_name"] == "计算机网络实验"
        assert "time" in draft["groups"][0]["missing_fields"]
        changed = chat(client, "改成周四第5-8节")
        assert changed["course_task"]["groups"][0]["day_of_week"] == 4
        assert changed["error_code"] == "CURRENT_TERM_UNAVAILABLE"
        retry = chat(client, "重新预览")["course_task"]
        assert len(retry["batch"]["groups"][0]["dates"]) == 4
        assert chat(client, "不要加课")["course_task"]["groups"] == []


def test_grade_summary_stays_out_of_the_model():
    """Use only the Java overview, including missing academic-year scope, with one navigation card."""
    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java_mock), clock=lambda: NOW)) as client:
        assert chat(client, "我的成绩")["campus_cards"][0]["id"] == "overview"
        assert "累计" in chat(client, "我的总绩点是多少")["answer"]
        assert "3.25" in chat(client, "我的总绩点是多少")["answer"]
        assert "入学年份" in chat(client, "大二下学期成绩")["answer"]



def test_course_and_grades_in_one_message():
    """Preserve a course task while presenting independently verified grade data."""
    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java_mock), clock=lambda: NOW)) as client:
        result = chat(client, "请帮我添加计算机网络实验：第9周周五第5-8节A307，顺便查我的总绩点。")
        assert result["course_task"]["batch"]["groups"][0]["course"]["location"] == "A307"
        assert result["campus_cards"][0]["kind"] == "GRADE" and "3.25" in result["answer"]


def rendered_fixture(font_path=None):
    """Create an ephemeral image in memory and optionally draw the four-row Chinese schedule."""
    pic = Image.new("RGB", (1250, 540), "#fffdf4")
    if font_path:
        draw = ImageDraw.Draw(pic)
        font = ImageFont.truetype(font_path, size=38)
        for index, line in enumerate(TEXT.splitlines()):
            draw.text((45, 35 + 90 * index), line, font=font, fill="#182034")
    memory = BytesIO()
    pic.save(memory, format="PNG")
    return base64.b64encode(memory.getvalue()).decode("ascii")


def test_vision_upload_uses_same_workflow():
    """Reject malformed input, then apply image results, user edits, and Java preview to all 17 occurrences."""
    class FixtureVision:
        async def recognize(self, image, question):
            """Verify that only sanitized image bytes are supplied and return synthetic structured rows."""
            assert image.startswith(b"\xff\xd8") and "识别" in question
            return [row.model_copy(update={"source": "AI_IMAGE"}) for row in parse(TEXT, NOW.date())]

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java_mock),
                               vision=FixtureVision(), clock=lambda: NOW)) as client:
        assert chat(client, "识别", suffix="/image", image="not an image")["error_code"] == "IMAGE_INVALID"
        staged = chat(client, "识别", suffix="/image", image=rendered_fixture())["course_task"]
        assert len(staged["groups"]) == 4 and staged["batch"] is None
        chat(client, "第1组改成第5-8节")
        final = chat(client, "第二组改成周一第9-12节")["course_task"]
        assert final["batch"]["groups"][1]["course"]["recurrence"]["dayOfWeek"] == 1
        assert all(row["source"] == "AI_IMAGE" for row in final["batch"]["groups"])
        assert sum(len(row["dates"]) for row in final["batch"]["groups"]) == 17


def test_image_name_follow_up_recovers_exact_rows(monkeypatch):
    """Drive the reported image-to-text exchange through HTTP using a controlled memory clock."""
    now = 1_000_000
    monkeypatch.setattr(conversation, "time", lambda: now)

    class FixtureVision:
        async def recognize(self, image, question):
            """Return four unnamed proposals for sanitized image bytes and the user's add request."""
            assert image and question == "加课"
            return [CourseProposal(source="AI_IMAGE", classroom=f"A{room}", day_of_week=3,
                weeks=[week], start_section=9, end_section=12, uncertain_fields=["course_name"])
                for week, room in [(9, 302), (11, 407), (4, 402), (7, 402)]]

    paths = []

    def java(request):
        """Track Java calls and serve the owned schedule fixtures for request."""
        paths.append(request.url.path)
        return java_mock(request)

    config = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(config, java_transport=httpx.MockTransport(java),
                               vision=FixtureVision(), clock=lambda: NOW)) as client:
        initial = chat(client, "加课", suffix="/image", image=rendered_fixture())
        assert len(initial["course_task"]["groups"]) == 4 and "课程名叫" in initial["answer"]
        assert not any(path.endswith("/batch-drafts") for path in paths)
        assert not chat(client, "课程名叫 Python 实验", auth=OTHER)["course_task"]["groups"]
        assert not chat(client, "继续加课草稿", session="new-chat")["course_task"]["groups"]
        now += 901
        recovered = chat(client, "继续加课草稿")["course_task"]
        assert recovered == initial["course_task"]
        scoped = chat(client, "第2组课程名叫 数据实验")["course_task"]
        assert [row["course_name"] for row in scoped["groups"]] == [None, "数据实验", None, None]
        assert "指定组号" in chat(client, "课程名叫 Python 实验")["answer"]
        completed = chat(client, "全部课程名叫 Python 实验")["course_task"]
        assert completed["batch"]
        assert all(row["course_name"] == "Python 实验" for row in completed["groups"])
        assert [row["weeks"] for row in completed["groups"]] == [[9], [11], [4], [7]]
        assert [row["classroom"] for row in completed["groups"]] == ["A302", "A407", "A402", "A402"]
        assert chat(client, "取消加课")["course_task"]["active"] is False
        assert not chat(client, "继续加课草稿")["course_task"]["groups"]
        untouched = chat(client, "加课", suffix="/image", image=rendered_fixture())
        assert untouched["course_task"]["active"]
        ordinary = chat(client, "课程名叫 Python 实验")["course_task"]
        assert all(row["course_name"] == "Python 实验" for row in ordinary["groups"])
        assert ordinary["batch"] and not any(path.endswith("/confirm") for path in paths)
        now += 86401
        assert not chat(client, "继续加课草稿")["course_task"]["groups"]


def test_resume_checks_the_batch_against_owned_course_records():
    """Keep a failed lookup ambiguous and close a draft already confirmed through the Android path."""
    lookup_failed = True

    def java(request):
        """Return a synthetic failed or confirmed batch lookup while allowing the original preview."""
        if request.url.path.endswith("/assistant"):
            assert request.method == "GET" and request.url.params["includeRevoked"] == "true"
            if lookup_failed:
                return httpx.Response(503)
            return httpx.Response(200, json=[{"id": "9c343139-51bc-4531-a2e1-6b6d0dc02122",
                "batchId": DRAFT_ID, "name": "合成实验", "semesterId": "fixture-term", "dates": ["2026-10-30"]}])
        return java_mock(request)

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        staged = chat(client, "合成实验：第9周周五第5-8节A307。")
        assert staged["course_task"]["batch"]["id"] == DRAFT_ID
        assert chat(client, "继续加课草稿")["error_code"] == "DRAFT_STATUS_UNCONFIRMED"
        lookup_failed = False
        recovered = chat(client, "继续加课草稿")["course_task"]
        assert recovered["committed"] and not recovered["active"]
        assert recovered["batch"] is None


def test_vision_checks_week_evidence_instead_of_expanding_partial_ranges():
    """Verify that only complete visible evidence contributes to previewable course weeks."""
    async def run():
        """Supply synthetic vision JSON with partial, discrete and complete week evidence."""
        def vision_response(request):
            """Return the synthetic vision response for request without contacting a model provider."""
            content = {"groups": [
                {"weeks": list(range(1, 8)), "week_evidence": {"kind": "end_only", "end_week": 7}},
                {"week_evidence": {"kind": "list", "listed_weeks": [4, 7, 11]}},
                {"week_evidence": {"kind": "range", "start_week": 2, "end_week": 8, "parity": "even"}},
                {"weeks": [6, 7, 8], "week_evidence": {"kind": "range", "start_week": 6}},
                {"weeks": [6, 7, 8]},
            ]}
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(content)}}]})

        async with httpx.AsyncClient(base_url="https://vision.test/v1/", transport=httpx.MockTransport(vision_response)) as http:
            groups = await CompatibleVision(http, "synthetic", "test-key").recognize(
                clean_image(rendered_fixture()), "加课")
        assert [group.weeks for group in groups] == [[], [4, 7, 11], [2, 4, 6, 8], [], []]
        assert ["weeks" in group.uncertain_fields for group in groups] == [True, False, False, True, True]
    asyncio.run(run())


def test_draft_follow_ups_share_field_scope_and_ambiguity_rules():
    """Exercise related field updates, partial evidence and topic switches through the chat HTTP entry point."""
    class VisionFixture:
        async def recognize(self, image, question):
            """Return synthetic drafts with mixed week certainty for image and question."""
            assert image and question == "加课"
            return [CourseProposal(source="AI_IMAGE", classroom="A101", day_of_week=3, start_section=9,
                end_section=12, weeks=[1, 2, 3, 4, 5, 6, 7], uncertain_fields=["weeks"]),
                CourseProposal(source="AI_IMAGE", classroom="A102", day_of_week=4, start_section=9,
                    end_section=12, weeks=[2, 5, 8])]

    paths = []

    def java(request):
        """Capture routes and return synthetic Java ownership and preview responses."""
        paths.append(request.url.path)
        if request.url.path.endswith("/memories"):
            return httpx.Response(200, json=[])
        return java_mock(request)

    def model(request):
        """Answer a changed topic, using a fixed intent for the request classifier."""
        messages = json.loads(request.content)["messages"]
        content = ('{"intent":"general_chat","confidence":1}' if "AUST_INTENT_V1" in messages[0]["content"]
                   else "新话题的回答")
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}],
                                        "usage": {"prompt_tokens": 20, "completion_tokens": 10}})

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(model), vision=VisionFixture(),
                               clock=lambda: NOW)) as client:
        initial = chat(client, "加课", suffix="/image", image=rendered_fixture())["course_task"]
        assert not initial["batch"]
        refused = chat(client, "周次都是单周")
        assert refused["outcome"] == "CLARIFY" and "第1组缺少已核实的周次" in refused["answer"]
        assert [row["weeks"] for row in refused["course_task"]["groups"]] == [[], [2, 5, 8]]
        assert "没有符合的周" in chat(client, "第2组周次是第3周的双周")["answer"]
        assert "指定组号" in chat(client, "地点改成实验楼")["answer"]
        filled = chat(client, "第1组周次从第1周到第7周的单周")["course_task"]
        assert [row["weeks"] for row in filled["groups"]] == [[1, 3, 5, 7], [2, 5, 8]]
        assert "weeks" not in filled["groups"][0]["uncertain_fields"]
        filtered = chat(client, "这几节课都只上单周")["course_task"]
        assert [row["weeks"] for row in filtered["groups"]] == [[1, 3, 5, 7], [5]]
        second = chat(client, "请调整一下第2组地点在工程训练楼，授课教师是李老师，时间改成周三第7–8节")["course_task"]["groups"][1]
        assert (second["classroom"], second["teacher"], second["day_of_week"],
                second["start_section"], second["end_section"]) == ("工程训练楼", "李老师", 3, 7, 8)
        assert chat(client, "解释一下如何修改 Python 函数")["answer"] == "新话题的回答"
        assert chat(client, "第一组地点不变")["course_task"]["groups"][0]["classroom"] == "A101"
        separate = chat(client, "第1组周次第9周，第2组周次第11周")["course_task"]
        assert [row["weeks"] for row in separate["groups"]] == [[9], [11]]
        done = chat(client, "全部课程名叫 合成实验")["course_task"]
        assert done["batch"] and done["groups"][1]["weeks"] == [11]
        assert not any(path.endswith("/confirm") for path in paths)


def test_ambiguous_time_options_resume_the_selected_groups():
    """Use the actual HTTP messages behind choices and preserve unrelated groups until explicit selection."""
    paths = []

    def java(request):
        """Serve synthetic previews for request, recording any attempt to confirm."""
        paths.append(request.url.path)
        return java_mock(request)

    config = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(config, java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        original = chat(client, TEXT)
        assert [choice["kind"] for choice in original["clarification_options"]] == ["EDIT"] * 4
        assert original["clarification_options"][2]["message"] == "第1、2组时间改成 "
        initial = original["course_task"]["groups"]
        clarification = chat(client, "前两组时间都是 6-9 点")
        assert clarification["outcome"] == "CLARIFY"
        assert clarification["course_task"]["groups"] == initial
        assert not any(path.endswith("/batch-drafts") for path in paths)
        choices = clarification["clarification_options"]
        assert [choice["label"] for choice in choices] == ["晚上 18:00–21:00", "上午 06:00–09:00", "自己补充"]
        assert choices[-1]["kind"] == "EDIT" and choices[-1]["message"] == "第1、2组时间改成 "
        applied = chat(client, choices[0]["message"])["course_task"]
        assert applied["batch"]
        assert [(row["start_time"], row["end_time"]) for row in applied["groups"][:2]] == [("18:00", "21:00")] * 2
        assert applied["groups"][2]["start_section"] == 9 and applied["groups"][3]["start_time"] == "18:00"
        later = chat(client, "第1组和第3组时间改成 06:30–09:30")["course_task"]
        assert [row["start_time"] for row in later["groups"]] == ["06:30", "18:00", "06:30", "18:00"]
        extra = chat(client, "后两组都 6-9 点")
        assert extra["clarification_options"][-1]["message"] == "第3、4组时间改成 "
        afternoon = chat(client, "第1组改成 2-5 点")
        assert [choice["label"] for choice in afternoon["clarification_options"]] == ["下午 14:00–17:00", "上午 02:00–05:00", "自己补充"]
        resolved_pm = chat(client, "就下午")["course_task"]
        assert (resolved_pm["groups"][0]["start_time"], resolved_pm["groups"][0]["end_time"]) == ("14:00", "17:00")
        shorthand = chat(client, "第2组节次是一晚上")["course_task"]
        assert (shorthand["groups"][1]["start_section"], shorthand["groups"][1]["end_section"]) == (9, 11)
        assert not any(path.endswith("/confirm") for path in paths)


def test_context_keeps_choices_until_resolved_or_the_topic_changes():
    """Accept ordinal, colloquial and custom replies, while leaving new questions on their own route."""
    model_payloads = []
    paths = []

    def model(request):
        """Classify synthetic requests or select one visible label, capturing only fixture inputs."""
        messages = json.loads(request.content)["messages"]
        model_payloads.append(messages)
        system = messages[0]["content"]
        if "AUST_CHOICE_V1" in system:
            assert json.loads(messages[1]["content"]) == {
                "reply": "我选下班之后那档", "options": ["晚上 18:00–21:00", "上午 06:00–09:00", "自己补充"],
            }
            content = '{"option":1}'
        elif "AUST_INTENT_V1" in system:
            content = '{"intent":"general_chat","confidence":1}'
        else:
            content = "这是一个新话题的回答。"
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}],
                                        "usage": {"prompt_tokens": 20, "completion_tokens": 10}})

    def java(request):
        """Provide fixed owned schedule routes for request and record preview/confirm behavior."""
        paths.append(request.url.path)
        if request.url.path.endswith("/memories"):
            return httpx.Response(200, json=[])
        return java_mock(request)

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(model), clock=lambda: NOW)) as client:
        for index, response in enumerate(("第一个", "就晚上的", "我选下班之后那档", "改成18:30–21:30")):
            session = f"choice-{index}"
            chat(client, TEXT, session=session)
            asked = chat(client, "前两组时间都是6-9点", session=session)
            assert asked["outcome"] == "CLARIFY"
            if response == "第一个":
                invalid = chat(client, "选第九个", session=session)
                assert invalid["clarification_options"] == asked["clarification_options"]
                own = chat(client, "自己填", session=session)
                assert "第1、2组时间改成" in own["answer"]
                last = chat(client, "那最后一个吧", session=session)
                assert last["clarification_options"] == asked["clarification_options"]
            result = chat(client, response, session=session)
            expected = "18:30" if index == 3 else "18:00"
            assert result["course_task"]["batch"]
            assert [row["start_time"] for row in result["course_task"]["groups"][:2]] == [expected, expected]
            assert result["course_task"]["groups"][2]["start_section"] == 9

        chat(client, TEXT, session="topic")
        chat(client, "前两组时间都是6-9点", session="topic")
        before = paths.count("/api/v1/academic/schedule/manual-courses/batch-drafts")
        fresh = chat(client, "用Python解释堆", session="topic")
        assert fresh["outcome"] == "CHAT" and fresh["course_task"] is None
        chat(client, "前两组时间都是6-9点", session="topic")
        shifted = chat(client, "选择一个 Python Web 框架", session="topic")
        assert shifted["outcome"] == "CHAT" and shifted["course_task"] is None
        other = chat(client, "第一个", auth=OTHER, session="topic")
        assert other["course_task"] is None
        stale = chat(client, "第一个", session="topic")
        assert stale["course_task"] is None
        assert paths.count("/api/v1/academic/schedule/manual-courses/batch-drafts") == before
        assert not any(path.endswith("/confirm") for path in paths)
        assert sum("AUST_CHOICE_V1" in messages[0]["content"] for messages in model_payloads) == 1


@pytest.mark.live_llm
def test_live_deepseek_vision_synthetic():
    """Recognize complete weeks and preserve missing start weeks in synthetic Chinese schedules."""
    if os.getenv("AUST_LIVE_SPRINT_VISION") != "1":
        pytest.skip("Opt in with AUST_LIVE_SPRINT_VISION=1")
    font = Path(os.environ.get("AUST_SPRINT_CHINESE_FONT", "C:/Windows/Fonts/msyh.ttc"))
    if not font.is_file():
        pytest.skip("Provide a local Chinese font with AUST_SPRINT_CHINESE_FONT")
    config = Settings(java_base_url="http://java.test", llm_provider="deepseek")
    endpoint = str(config.llm_base_url or "https://api.deepseek.com").rstrip("/")
    if endpoint != "https://api.deepseek.com":
        pytest.skip("The configured text key is scoped to a different endpoint")
    model_name = config.llm_model
    if model_name not in {"deepseek-flash", "deepseek-v4-flash-vision-exp"}:
        pytest.skip("The configured DeepSeek model is not an advertised visual model")

    async def verify():
        """Return proposals from complete and cropped synthetic images via the real provider."""
        cropped = Image.new("RGB", (940, 180), "white")
        draw = ImageDraw.Draw(cropped)
        glyphs = ImageFont.truetype(str(font), size=27)
        headers = ("结束周", "开始星期", "开始节次", "结束节次", "地点")
        for index, (label, value) in enumerate(zip(headers, ("7", "星期三", "9", "12", "A402"), strict=True)):
            x = 15 + 175 * index
            draw.text((x, 24), label, font=glyphs, fill="black")
            draw.text((x, 103), value, font=glyphs, fill="black")
        draw.line((0, 77, 940, 77), fill="gray")
        data = BytesIO()
        cropped.save(data, format="PNG")
        async with httpx.AsyncClient(base_url=endpoint + "/", timeout=35, follow_redirects=False) as client:
            provider = CompatibleVision(client, model_name, config.model_key())
            rows = await provider.recognize(clean_image(rendered_fixture(str(font))), "请识别图片上的课程安排。")
            partial = await provider.recognize(clean_image(base64.b64encode(data.getvalue()).decode("ascii")), "加课")
            return rows, partial

    rows, partial = asyncio.run(verify())
    assert len(rows) == 4
    assert sum(len(row.weeks) for row in rows) == 17
    assert any(row.weeks == [4, 7, 9, 11] and row.day_of_week == 3 for row in rows)
    assert all(row.source == "AI_IMAGE" for row in rows)
    assert len(partial) == 1 and partial[0].classroom == "A402"
    assert partial[0].weeks == [] and "weeks" in partial[0].uncertain_fields
