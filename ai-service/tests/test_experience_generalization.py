"""Independent synthetic constraint and state regression cases. No school or model writes."""
import asyncio
from datetime import date, datetime
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError

from app.agent.activity_intents import activity_topic
from app.agent.building_directory import resolve_buildings
from app.agent.campus_domains import Campus
from app.agent.classroom_search import FLOOR, continued_room, resolve_intent
from app.agent.course_workflow import run
from app.agent.deepseek import direct_read
from app.agent.services import SHANGHAI
from app.schemas import CourseProposal, CourseTask, DraftTimePatch
from app.tools.competition_directory import competition_action
from app.tools.public_info import plan_public
from conftest import evaluated_activities
from test_deepseek import ask


def test_second_class_status_requires_a_known_activity_reference():
    """A cancellation outcome is a Java read scoped to the selected activity."""
    today = date(2026, 11, 20)
    assert direct_read("我取消报名成功了吗", {}, today) is None
    route = direct_read("活动ID 42 的取消报名成功了吗", {}, today)
    assert route is not None and route[1] == "get_second_class_participant"
    assert route[2].activity_id == "42"
    route = direct_read("这个活动报名通过了吗", {"ACTIVITY": [("43", "合成活动")]}, today)
    assert route is not None and route[2].activity_id == "43"


@pytest.mark.parametrize("question,expected", [
    ("找点和戏曲有关的活动", "戏曲"), ("观星的二课活动", "观星"), ("最近有没有合唱活动？", "合唱"),
    ("淮南校区这周有没有我能报名的机器人活动", "机器人"), ("有没有2学时的摄影活动", "摄影"),
])
def test_unquoted_topic(question, expected):
    """The free-text topic survives independent constraints in question."""
    assert activity_topic(question) == expected


@pytest.mark.parametrize("place,ids", [
    ("大创楼呢", ["c"]), ("天工北", ["n"]), ("创新楼呢", []), ("白鹭楼", []),
    ("天工楼", ["t"]), ("天工北楼一楼", ["n"]),
])
def test_directory_constraint(place, ids):
    """Compare resolution of place with expected synthetic IDs in a sibling-rich directory."""
    site = Campus(name="测试校区", buildingsAvailable=True, buildings=[
        {"name": name, "id": identifier} for name, identifier in
        [("大创中心","c"),("天工北楼","n"),("天工楼","t")]])
    rows, specific = resolve_buildings([site], place, FLOOR)
    assert specific and [b.id for _, b in rows] == ids


@pytest.mark.parametrize("question, ids", [
    ("教学区今天明德楼东的空教室", ["east"]),
    ("教学区的明德楼和明德楼东都有空教室吗", ["main", "east"]),
    ("明德楼有空教室吗", ["main", "other"]),
    ("帮我查一下教学区今天下午天公南的空教室", ["south"]),
    ("另一个校区的明德楼有空教室吗", ["other"]),
    ("教学区的不存在楼有空教室吗", []),
])
def test_directory_preserves_complete_and_campus_qualified_mentions(question, ids):
    """Synthetic building IDs expose overlapping names and scope switches across campuses."""
    sites = [Campus(name="教学区", buildingsAvailable=True, buildings=[
        {"name": "明德楼", "id": "main"}, {"name": "明德楼东", "id": "east"}, {"name": "天工南楼", "id": "south"}]),
        Campus(name="另一个校区", buildingsAvailable=True, buildings=[{"name": "明德楼", "id": "other"}])]
    rows, specific = resolve_buildings(sites, question, FLOOR)
    assert specific and [building.id for _, building in rows] == ids


def test_personal_competition_discovery_keeps_organizer_evidence_without_claiming_eligibility():
    """A personal question includes verified organizer links alongside available campus evidence."""
    response = ask("我能参加什么比赛", None, None).json()
    assert response["outcome"] == "MATCHES"
    assert len(response["public_sources"]) == 4
    assert all("资格待核实" in source["excerpt"] for source in response["public_sources"])


@pytest.mark.parametrize("utterance,building,floor,period", [
    ("换成天工北", "天工北","1","afternoon"), ("二楼有没有", "大创中心","2","afternoon"),
    ("明天上午呢", "大创中心","1","morning"), ("创新楼呢","大创中心","1","afternoon"),
])
def test_incremental_room_filter(utterance, building, floor, period):
    """Apply one utterance and retain other verified room constraints across the turn."""
    refs = {"ROOM_FILTERS":{"date":"2026-12-04","building":"大创中心","floor":"1","period":"afternoon"}}
    args = resolve_intent(continued_room(utterance, refs), utterance,
                          datetime(2026,12,4,9,tzinfo=SHANGHAI), inherit=True)
    assert (args.building,args.floor,args.period) == (building,floor,period)
    assert continued_room("数学建模怎么准备", refs) is None


@pytest.mark.parametrize("phrase,count", [("数学建模官方网站",2),("美赛在哪里报名",1),("蓝桥杯官网",1)])
def test_site_http(phrase,count):
    """The real Agent entry returns only curated public cards for phrase."""
    response = ask(phrase,None,None).json()
    assert response["outcome"] == "MATCHES"
    assert len(response["public_sources"]) == count
    assert not response["campus_cards"] and not response["clarification_options"]


@pytest.mark.parametrize("leak", [True,False])
def test_activity_evidence(leak):
    """A transport returning irrelevant rows cannot produce unrelated cards on a topic search."""
    def java(request):
        assert request.url.params["search"] == "剪纸"
        rows = [{"id":"23", "name":"剪纸体验"}] + ([{"id":"24","name":"观星"}] if leak else [])
        return httpx.Response(200,json=evaluated_activities(rows,mode="ALL"))
    result = ask("剪纸的二课活动",None,httpx.MockTransport(java)).json()
    assert [c["title"] for c in result["campus_cards"]] == ([] if leak else ["剪纸体验"])
    assert result["outcome"] == ("ERROR" if leak else "MATCHES")


def test_versioned_clock_patch():
    """Only the selected stable ID receives exact times and an old revision cannot change the new task."""
    groups = [CourseProposal(course_name="甲"), CourseProposal(course_name="乙",start_time="15:00",end_time="16:00")]
    task = CourseTask(groups=groups,active=True)
    patch = DraftTimePatch(revision=task.revision,ids=[groups[0].draft_item_id],start_time="18:00",end_time="21:00")
    _, changed, _ = asyncio.run(run("修改草稿时间",task.model_dump(),None,date.today(),draft_time=patch))
    assert [g.start_time for g in changed.groups] == ["18:00","15:00"]
    assert changed.groups[0].draft_item_id == groups[0].draft_item_id
    _, stale, _ = asyncio.run(run("修改草稿时间",changed.model_dump(),None,date.today(),draft_time=patch))
    assert stale.groups == changed.groups
    with pytest.raises(ValidationError):
        DraftTimePatch(revision=uuid4(),ids=patch.ids,start_time="20:00",end_time="15:00")


@pytest.mark.parametrize("question,action,public_kind", [
    ("帮我找蓝桥杯官方主页", "website", "competition_website"),
    ("美赛在哪里报名", "registration", "competition_registration"),
    ("挑战杯的报名截止是哪天", "schedule", "competition_schedule"),
    ("高教社杯今年的竞赛规则", "rules", "competition_rules"),
    ("学校发布过数模组队公告吗", "campus_notice", None),
    ("数模论文怎么准备", "preparation", None),
    ("本年度有什么建模比赛", "discovery", None),
    ("数学建模竞赛是什么意思", "general", None),
])
def test_contest_action_and_source(question, action, public_kind):
    """The requested operation selects the organizer, campus, or conversational path."""
    assert competition_action(question) == action
    calls, _ = plan_public(question)
    assert [call.kind for call in calls] == ([public_kind] if public_kind else [])


def test_independent_start_times():
    """A grouped message updates both selected starts and preserves compatible ends and the other course."""
    from app.agent.course_workflow import draft_follow_up, apply_follow_up
    groups = [CourseProposal(course_name=name, start_time="16:00", end_time="22:00") for name in ("甲", "乙", "丙")]
    edit = draft_follow_up("第1组下午两点，第2组晚上六点", groups)
    changed = apply_follow_up(edit, groups, date.today())
    assert [row.start_time for row in changed] == ["14:00", "18:00", "16:00"]
    assert [row.end_time for row in changed] == ["22:00"] * 3
    assert [row.draft_item_id for row in changed] == [row.draft_item_id for row in groups]


def test_wrong_building_never_renders():
    """A date-correct batch for the target containing a room from a different building must fail closed."""
    from unittest.mock import patch
    import test_classroom_experience as scenario
    original = scenario.room
    def unrelated(*args):
        row = original(*args)
        row["room"]["buildingId"] = "other"
        return row
    with patch.object(scenario, "room", unrelated):
        result, _ = scenario.query("现在明德楼一楼有空教室吗", deterministic=True)
    assert not result["campus_cards"]
    assert result["outcome"] == "ERROR"
