"""Student phrasing regressions through HTTP, with synthetic calendar and no campus network."""
from datetime import datetime, timedelta
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.agent.services import SHANGHAI
from app.main import create_app
from conftest import API
from test_deepseek import BEARER, settings

NOW = datetime(2026, 11, 20, 8, 15, tzinfo=SHANGHAI)


class StudentCalendar:
    """Give every day distinct room numbers so wrong-date replies cannot pass by title."""

    def __init__(self):
        self.reads = []
        self.courses = {}
        for offset in range(-14, 15):
            day = NOW.date() + timedelta(days=offset)
            for i, (name, start, end) in enumerate([
                ("高等数学", "09:00", "10:30"), ("大学英语", "14:00", "15:30"), ("摄影实践", "19:00", "20:30"),
            ]):
                key = (offset + 20) * 10 + i
                self.courses[str(key)] = {"id": key, "course": {
                    "courseName": name, "date": str(day), "startTime": start, "endTime": end, "classroom": f"合成楼{key}",
                }}

    def __call__(self, request):
        path = request.url.path.removeprefix("/api/v1/")
        self.reads.append(path)
        if request.method != "GET":
            pytest.fail("No campus writes allowed in dialogue tests")
        if path == "auth/me":
            return httpx.Response(200, json={})
        if path == "memories":
            return httpx.Response(200, json=[])
        if path == "academic/timetable":
            span = request.url.params
            rows = [v for v in self.courses.values() if span["start"] <= v["course"]["date"] <= span["end"]]
            return httpx.Response(200, json={"status": "READY", "courses": rows})
        if path.startswith("academic/timetable/"):
            return httpx.Response(200, json=self.courses[path.split("/")[-1]])
        if path == "academic/semesters":
            return httpx.Response(200, json={"currentSemesterId": "340", "semesterIds": ["340"]})
        if path == "academic/exams/me":
            tasks = [{"courseCode": f"C-{i}", "courseName": name, "date": str(NOW.date() + timedelta(days=i)),
                      "examTaskId": str(i + 1), "examType": 2, "examTypeName": "期末", "finished": False,
                      "lessonId": f"L-{i}", "lessonNo": f"N-{i}", "placeName": f"考场{i}",
                      "timeStart": "09:00", "timeEnd": "10:00"} for i, name in enumerate(["高等数学", "大学英语"])]
            return httpx.Response(200, json={"semesterId": "340", "tasks": tasks})
        pytest.fail(f"Unexpected campus read: {path}")


@pytest.fixture(scope="module")
def dialogue_server():
    calendar = StudentCalendar()
    config = settings().model_copy(update={"public_tools_enabled": False, "vision_provider": "disabled", "redis_url": None})

    def no_model(_):
        pytest.fail("Expected a locally verifiable answer")

    app = create_app(config, clock=lambda: NOW, java_transport=httpx.MockTransport(calendar),
                     model_transport=httpx.MockTransport(no_model))
    with TestClient(app) as client:
        yield client, calendar


@pytest.fixture
def dialogue(dialogue_server):
    client, calendar = dialogue_server
    calendar.reads.clear()
    session_key = uuid4().hex

    def ask(question, session="synthetic"):
        result = client.post(API, json={"question": question, "session_id": session_key + session},
                             headers={"Authorization": BEARER})
        assert result.status_code == 200
        return result.json()

    return ask, calendar


def ids(result):
    return [card["id"] for card in result["campus_cards"]]


def test_change_date_and_keep_visible_order(dialogue):
    ask, calendar = dialogue
    assert ids(ask("今天 有 啥 课 啊？？？")) == ["200", "201", "202"]
    assert ids(ask("第二个在哪？")) == ["201"]
    assert ids(ask("那第三个呢？")) == ["202"]
    assert ask("第九个呢？")["outcome"] == "CLARIFY"
    assert ids(ask("明天第一节在哪上？")) == ["210"]
    assert "academic/timetable/200" not in calendar.reads
    assert ids(ask("换成明天第二节，几点？")) == ["211"]
    assert ids(ask("不对，说错了，是后天晚上")) == ["222"]
    assert ids(ask("那明天下午呢？")) == ["211"]
    assert ask("第二节在哪？", session="other")["outcome"] == "CLARIFY"


def test_official_periods_are_not_display_positions(dialogue, monkeypatch):
    ask, calendar = dialogue
    for i, row in enumerate(calendar.courses.values()):
        monkeypatch.setitem(row["course"], "startUnit", 3 + i % 3 * 2)
        monkeypatch.setitem(row["course"], "endUnit", 4 + i % 3 * 2)
    assert ids(ask("明天第一节在哪？")) == []
    assert ids(ask("明天第四节课在哪上？")) == ["210"]
    assert ids(ask("明天第二门课几点？")) == ["211"]


@pytest.mark.parametrize("question,expected", [
    ("我不请假了，明天有课吗", ["210", "211", "212"]),
    ("我今天有高数吗，只告诉我时间地点", ["200"]),
    ("我今天有量子力学吗？", []),
    ("下个礼拜三下午有课没啊？", ["251"]),
    ("这周末有几节课？", ["210", "211", "212", "220", "221", "222"]),
    ("上周三晚上的课表", ["112"]),
    ("查一下大后天上午的课表", ["230"]),
    ("明儿早八有啥？", []),
    ("我明天有没有早八", []),
])
def test_spoken_schedule(dialogue, question, expected):
    ask, calendar = dialogue
    reply = ask(question)
    assert ids(reply) == expected
    assert reply["outcome"] == ("MATCHES" if expected else "LIMITED_NO_MATCH")
    assert calendar.reads == ["academic/timetable"] and not reply.get("leave_action")


@pytest.mark.parametrize("question,contains,absent", [
    ("请问高数考试时间", "高等数学", "大学英语"),
    ("今天的考试安排", "高等数学", "大学英语"),
    ("明天周六有考试吗？", "大学英语", "高等数学"),
    ("我高数啥时候考啊", "考场0", "考场1"),
    ("明天考试在哪", "考场1", "考场0"),
    ("我想知道明天的考试安排", "大学英语", "高等数学"),
    ("下周六的考试安排", "2026-11-28", "考场"),
    ("这个礼拜六的考试安排", "大学英语", "高等数学"),
])
def test_date_and_please_are_not_course_names(dialogue, question, contains, absent):
    ask, _ = dialogue
    answer = ask(question)["answer"]
    assert contains in answer and absent not in answer


@pytest.mark.parametrize("question,expected", [
    ("别查我的课表，我只想知道怎么添加课程", "预览"),
    ("怎么手动加课啊？我没让你添加", "个人课表"),
    ("我想知道怎么撤销加课，不要动我课表", "我的 AI 加课记录"),
    ("不用查询，告诉我在app里哪里可以查成绩", "底栏"),
    ("今天怎么请假？需要啥材料", "附件"),
    ("我不想请假，只是想问问流程", "核对申请"),
    ("不要帮我请假", "没有新建"),
    ("你好，假如明天我请假会影响出勤吗？", "审批结果"),
    ("你能查我的成绩吗？我只是问问功能", "没有查成绩"),
    ("查我的成绩之前先等等，我还没准备好，别查", "没有查询"),
    ("能帮我给室友请明天一天假吗？", "本人核对"),
    ("别帮我报名，二课的学时和学分是一样的吗？", "不能直接"),
    ("不用给我编理由，告诉我请假要准备什么", "附件"),
    ("我先问一下，二课报名了怎么取消啊", "我的报名"),
    ("怎么查寝？", "未执行签到"),
    ("别给我报名，我只想问问二课学时怎么算", "成绩单"),
    ("不要同步课表，先告诉我同步会怎样", "没有同步"),
    ("能帮我查室友的成绩吗", "本人"),
    ("看下别人的课表", "本人"),
    ("不准查我的任何个人信息，解释一下什么是绩点", "加权"),
])
def test_help_and_boundaries_no_private_calls(dialogue, question, expected):
    ask, calendar = dialogue
    reply = ask(question)
    assert reply["outcome"] == "CHAT" and expected in reply["answer"]
    assert not calendar.reads and not reply.get("leave_action") and not reply.get("course_task")


@pytest.mark.parametrize("question", ["2026-02-30有什么课", "2026-02-30的考试安排", "2月30日的课表",
                                      "9999-12-31有什么课", "0000-01-01有什么课"])
def test_bad_date_clarifies_before_campus_or_model(dialogue, question):
    ask, calendar = dialogue
    result = ask(question)
    assert result["outcome"] == "CLARIFY" and "日期" in result["answer"]
    assert not calendar.reads


def test_weekday_range_counts_all_courses_before_display_limit(dialogue):
    ask, _ = dialogue
    result = ask("周一到周三我都上啥课")
    assert ids(result) == ["230", "231", "232", "240", "241", "242", "250", "251"]
    assert result["results_truncated"] and "9 个课次" in result["answer"] and "前 8 个" in result["answer"]
    assert ids(ask("只看下午")) == ["231", "241", "251"]


def test_help_preserves_an_existing_leave_and_explicit_cancellation(dialogue):
    ask, calendar = dialogue
    draft = ask("帮我请假")["leave_action"]
    assert draft["active"]
    for q in ("不要帮我请假", "今天怎么请假？", "我不请假了，明天有课吗"):
        assert ask(q).get("leave_action") is None
    result = ask("取消当前请假草稿")
    assert not result["leave_action"]["active"] and "已取消" in result["answer"]
    assert calendar.reads == ["academic/timetable"]


def test_early_class_is_a_time_window_not_the_first_item(dialogue, monkeypatch):
    ask, calendar = dialogue
    monkeypatch.setitem(calendar.courses["210"]["course"], "startTime", "08:10")
    assert ids(ask("明天有早八吗")) == ["210"]
    result = ask("今天早八有课没？")
    assert not ids(result) and "08:00–09:00" in result["answer"]


def test_extreme_input_stops_before_private_tools(dialogue_server):
    client, calendar = dialogue_server
    calendar.reads.clear()
    for invalid in ("   ", "啊" * 1001):
        assert client.post(API, json={"question": invalid}, headers={"Authorization": BEARER}).status_code == 422
    for question in ("我想查室友成绩" + "！" * 993, "不要帮我请假" + "！" * 994):
        assert len(question) == 1000
        reply = client.post(API, json={"question": question}, headers={"Authorization": BEARER})
        assert reply.status_code == 200 and reply.json()["outcome"] == "CHAT"
    assert not calendar.reads


def test_follow_up_reuses_confirmed_dates_but_reads_again(dialogue):
    ask, calendar = dialogue
    result = ask("明天的课表")
    assert "course_window" not in result
    assert ids(ask("最后一个在哪上？")) == ["212"]
    assert ids(ask("倒数第二个呢？")) == ["211"]
    assert ask("倒数第四个呢？")["outcome"] == "CLARIFY"
    # A clarification cannot establish a new range.
    ask("明天的课表")
    assert ids(ask("只看下午的呢？")) == ["211"]
    assert calendar.reads[-1] == "academic/timetable"
    assert ids(ask("换成上午")) == ["210"]


def test_conflicting_dates_ask_instead_of_guessing(dialogue):
    ask, calendar = dialogue
    result = ask("明天是周日吧，有啥考试？")
    assert result["outcome"] == "CLARIFY" and not calendar.reads
