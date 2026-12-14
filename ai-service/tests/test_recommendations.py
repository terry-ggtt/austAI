"""Competition and recommendation routes exercised via the authenticated Agent HTTP entry."""
import httpx
import pytest

from conftest import CampusFixture, evaluated_activities, notice, app_client
from test_deepseek import ask, BEARER

PATH = "/api/v1/second-classroom/activities/recommendations"
ELIGIBLE = {"id": "1", "name": "合成可报名活动", "credits": [
    {"categoryId": "fixture-a", "category": "创新实践", "hours": 2.5},
    {"categoryId": "fixture-b", "category": "志愿服务", "hours": 1},
], "creditStatus": "AVAILABLE"}
DENIED = {"id": "2", "name": "合成已排除活动", "creditStatus": "NOT_PUBLISHED"}
UNKNOWN = {"id": "3", "name": "合成待核验活动", "creditStatus": "UNAVAILABLE"}


@pytest.mark.parametrize(("question", "official", "second"), [
    ("最近有什么比赛", True, False),
    ("最近有什么计算机比赛", True, False),
    ("有什么计算机相关比赛", True, False),
    ("最近有什么二课活动", False, True),
    ("有什么活动可以赚学时", False, True),
    ("最近有什么比赛和二课活动", True, True),
    ("最近有什么二课平台上的竞赛活动", False, True),
])
def test_clear_queries_use_only_their_assigned_read_routes(question, official, second):
    """Assert the real FastAPI workflow never asks a model to choose among these clear domains."""
    rows = [notice(13, title="程序设计竞赛报名通知"), notice(14, title="桥梁大赛报名通知"),
            notice(15, title="计算机竞赛获奖名单")]
    evidence = CampusFixture(rows, body={13: "报名截止时间为2026年11月25日。", 14: "查看竞赛说明。", 15: "获奖名单。"})
    seen = []

    def java(request):
        """Assert either public official reads or the correctly authorized recommendation route."""
        seen.append(request.url.path)
        if request.url.path != PATH:
            return evidence.dispatch(request)
        assert request.headers["Authorization"] == BEARER
        assert request.url.params["competitionOnly"] == ("true" if "二课平台上" in question else "false")
        return httpx.Response(200, json=evaluated_activities([ELIGIBLE], [DENIED], [UNKNOWN]))

    def wrong_model(request):
        """Fail if clear intent is sent to a model that could propose the wrong tool."""
        pytest.fail("Explicit activity queries should not need a model call")

    result = ask(question, httpx.MockTransport(wrong_model), httpx.MockTransport(java)).json()
    assert ("/api/v1/notices" in seen) == official and (PATH in seen) == second
    assert bool(result["notices"]) == official and bool(result["campus_cards"]) == second
    if official:
        assert result["notices"][0]["registration_status"] == "BEFORE_DEADLINE"
        assert {row["id"] for row in result["notices"]} == ({13} if "计算机" in question else {13, 14})
        if "计算机" not in question:
            assert result["notices"][1]["registration_status"] == "UNKNOWN"
    if second:
        assert [row["id"] for row in result["campus_cards"]] == ["1"]
        assert result["campus_cards"][0]["credits"] == ELIGIBLE["credits"]
        stats = result["activity_queries"][0]
        assert (stats["totalCount"], stats["eligibleCount"], stats["excludedCount"], stats["unknownCount"]) == (3, 1, 1, 1)
        assert "暂未确认" in result["answer"]


def test_no_competition_keeps_public_scope_in_disabled_provider():
    """No hits in official sources can never be replaced with generic activities."""
    fixture = CampusFixture([notice(9, title="普通活动预告")])
    with app_client(fixture.dispatch) as client:
        response = client.post("/api/v1/agent/chat", json={"question": "最近有什么比赛"}).json()
    assert response["outcome"] == "LIMITED_NO_MATCH"
    assert not response["campus_cards"] and not response["notices"]
    assert all("second-classroom" not in req.url.path for req in fixture.requests)


def test_official_deadline_and_signup_range_ordering():
    """Prefer verifiable open deadlines over future, unknown and same-day expired ones."""
    fixture = CampusFixture([notice(i, title=f"竞赛报名 {i}") for i in range(1, 6)], body={
        1: "报名截止时间为2026年11月25日。",
        2: "报名时间：2026年11月23日至2026年11月27日。",
        3: "报名截止时间为2026年11月20日00:30。",
        4: "报名截止时间为11月25日。",
        5: "报名截止时间为2026年11月20日。",
    })
    with app_client(fixture.dispatch) as client:
        data = client.post("/api/v1/agent/chat", json={"question": "最近有什么比赛"}).json()
    assert [(row["id"], row["registration_status"]) for row in data["notices"]] == [
        (1, "BEFORE_DEADLINE"), (5, "DEADLINE_TODAY"), (2, "NOT_STARTED"), (4, "UNKNOWN"), (3, "CLOSED")]


def test_real_notice_patterns_keep_discipline_relevant_and_parse_registration_end():
    """Use public-format examples to reject incidental software mentions and read explicit deadlines."""
    fixture = CampusFixture([notice(i, title=title) for i, title in [
        (1, "采矿工程作品大赛"), (2, "商务分析挑战赛"), (3, "网络攻防大赛"), (4, "数字媒体科技竞赛")]],
        body={1: "应用计算机软件建立三维模型。", 2: "赛道为商务大数据分析实战赛。报名时间：即日起至2026年12月31日。",
              3: "报名时间为2026年10月10日-2026年11月16日。",
              4: "2026年11月20日00：30前，各参赛队伍必须在官网完成报名参赛。"})
    with app_client(fixture.dispatch) as client:
        data = client.post("/api/v1/agent/chat", json={"question": "最近有什么计算机比赛"}).json()
    assert [(row["id"], row["deadline"], row["registration_status"]) for row in data["notices"]] == [
        (2, "2026-12-31", "BEFORE_DEADLINE"), (4, "2026-11-20", "CLOSED"), (3, "2026-11-16", "CLOSED")]


@pytest.mark.parametrize(("question", "mode", "payload", "cards", "answer"), [
    ("最近有什么二课活动", "ELIGIBLE", evaluated_activities(excluded=[DENIED]), [], "1 项当前不可报名"),
    ("最近有什么二课活动", "ELIGIBLE", evaluated_activities(unknown=[UNKNOWN]), [], "暂未确认"),
    ("最近有什么二课活动", "ELIGIBLE", evaluated_activities(), [], "没有符合条件的二课活动"),
    ("最近有什么二课活动", "ELIGIBLE", evaluated_activities(failed=True), [], "查询失败"),
    ("查看全部二课活动", "ALL", evaluated_activities([ELIGIBLE], [DENIED], [UNKNOWN], mode="ALL"), ["1", "2", "3"], "暂未确认"),
    ("查看不能参加的二课活动", "EXCLUDED", evaluated_activities([ELIGIBLE], [DENIED], mode="EXCLUDED"), ["2"], "当前不可报名"),
])
def test_recommendation_visibility_and_counts(question, mode, payload, cards, answer):
    """Distinguish successful empty, excluded, partial and failed queries on the mobile protocol."""
    def java(request):
        """Serve only the structured Java route with the mode determined by the user's text."""
        assert request.url.path == PATH and request.url.params["mode"] == mode
        return httpx.Response(200, json=payload)
    result = ask(question, None, httpx.MockTransport(java)).json()
    assert answer in result["answer"]
    assert [card["id"] for card in result["campus_cards"]] == cards
    assert result["activity_queries"][0]["queryStatus"] == payload["queryStatus"]
    assert all(card["eligibility"]["canEnroll"] == (card["id"] == "1") for card in result["campus_cards"])
