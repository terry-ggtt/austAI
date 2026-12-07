"""Exercise public tools through the same endpoint used by Android."""
import json
from datetime import timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.config import Settings
from app.clients.model import ModelError
from app.main import create_app
from app.tools.public_info import SHANGHAI, plan_public
from conftest import API, NOW

TOKEN = "Bearer " + "a" * 43
TODAY = NOW.astimezone(SHANGHAI).date()


def client(public, java=None, *, web=False, composer=None):
    """Create a conversation server with explicit isolated public and campus test transports."""
    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled",
                        web_search_api_key=SecretStr("fixture-search-key") if web else None)
    return TestClient(create_app(settings, public_transport=httpx.MockTransport(public),
        java_transport=httpx.MockTransport(java or fail_campus), composer=composer, clock=lambda: NOW))


def fail_campus(request):
    """Fail when a public question touches the synthetic Java upstream."""
    pytest.fail(f"Unexpected campus access to {request.url.path}")


def forecast(request):
    """Return a two-day synthetic forecast and enforce the public request boundary."""
    assert request.url.host == "api.open-meteo.com"
    assert "authorization" not in request.headers
    assert "cookie" not in request.headers
    assert request.method == "GET"
    assert request.url.params["timezone"] == "Asia/Shanghai"
    return httpx.Response(200, json={"daily": {"time": [str(TODAY), str(TODAY + timedelta(days=1))],
        "temperature_2m_max": [14.5, 19], "temperature_2m_min": [6.5, 9], "precipitation_probability_max": [10, 80]}})


def test_weather_followups_keep_city_and_date_within_one_session():
    """Switch cities and retain the date only inside the same chat."""
    coords = []

    def public(request):
        """Record coordinates from each real tool invocation before returning the fixture."""
        coords.append(request.url.params["latitude"])
        return forecast(request)

    with client(public) as session:
        first = session.post(API, json={"question": "明天淮南校区要带伞吗？", "session_id": "one"}).json()
        second = session.post(API, json={"question": "那合肥呢？", "session_id": "one"}).json()
        other = session.post(API, json={"question": "那合肥呢？", "session_id": "two"}).json()
        unsupported = session.post(API, json={"question": "北京明天的天气怎么样？", "session_id": "one"}).json()
    assert first["outcome"] == second["outcome"] == "MATCHES"
    assert first["public_sources"][0]["kind"] == "WEATHER" and "80%" in first["answer"]
    assert first["weather_context"]["dates"] == second["weather_context"]["dates"] == [str(TODAY + timedelta(days=1))]
    assert coords == ["32.57", "31.82"]
    assert not other["public_sources"]
    assert unsupported["error_code"] == "WEATHER_SCOPE"


@pytest.mark.parametrize(("status", "code"), [(403, "PUBLIC_ACCESS_DENIED"), (429, "PUBLIC_RATE_LIMITED"), (503, "PUBLIC_UNAVAILABLE")])
def test_schedule_survives_weather_error(status, code):
    """Keep verified private results when a public provider refuses or fails the parallel read."""
    def java(request):
        """Present one authenticated local timetable occurrence in the requested window."""
        assert request.headers["authorization"] == TOKEN
        assert request.url.path == "/api/v1/academic/timetable"
        return httpx.Response(200, json={"status": "READY", "courses": [
            {"id": 31, "course": {"courseName": "合成课程", "date": str(TODAY), "startTime": "10:00", "endTime": "11:00"}}
        ]})

    def public(request):
        """Emulate an error at the public service and verify credentials stay with Java."""
        assert "authorization" not in request.headers
        return httpx.Response(status)

    with client(public, java) as session:
        data = session.post(API, headers={"Authorization": TOKEN},
                            json={"question": "今天有什么课，顺便看看明天天气"}).json()
    assert data["outcome"] == "MATCHES" and data["campus_cards"][0]["title"] == "合成课程"
    assert data["error_code"] == code and not data["public_sources"]


def test_official_search_keeps_origin_and_handles_partial_article_failure():
    """Return dated official results while skipping out-of-domain links and unavailable article text."""
    paths = []

    def public(request):
        """Emulate the official index and a broken article detail."""
        paths.append(request.url.path)
        assert request.url.host == "www.aust.edu.cn"
        if request.url.path == "/search.jsp":
            assert request.method == "POST"
            return httpx.Response(200, text='<ul class="wrap list cleafix">'
                '<li><span>2026-11-20</span><a href="info/123/456.htm">合成<span>通知</span></a></li>'
                '<li><a href="https://foreign.example/">不可信</a></li></ul>')
        return httpx.Response(502)

    with client(public) as session:
        data = session.post(API, json={"question": "在学校官网查通知"}).json()
    assert paths == ["/search.jsp", "/info/123/456.htm"]
    assert data["outcome"] == "MATCHES" and data["public_sources"] == [{
        "kind": "OFFICIAL_WEB", "title": "合成通知", "url": "https://www.aust.edu.cn/info/123/456.htm",
        "published_on": "2026-11-20", "excerpt": None}]


def test_weather_survives_expired_application_login():
    """Retain public results when a mixed turn cannot authorize its private context."""
    def java(request):
        """Reject application context and prevent any private read after rejection."""
        assert request.url.path == "/api/v1/auth/me"
        return httpx.Response(401)

    with client(forecast, java) as session:
        headers = {"Authorization": TOKEN}
        session.post(API, headers=headers, json={"question": "今天淮南天气", "session_id": "one"})
        response = session.post(API, headers=headers, json={
            "question": "今天有什么课？明天天气怎样？", "session_id": "one"})
    result = response.json()
    assert response.status_code == 200 and result["outcome"] == "MATCHES"
    assert result["public_sources"][0]["kind"] == "WEATHER"
    assert result["authorization_required"] == "ACADEMIC" and not result["campus_cards"]


@pytest.mark.parametrize(("body", "outcome"), [
    ("找不到和您的查询内容相符的内容。", "LIMITED_NO_MATCH"), ("<title>网关页面</title>", "ERROR")])
def test_campus_search_distinguishes_empty_index_and_unrecognized_response(body, outcome):
    """A wrong page shape or network failure never becomes an empty official search."""
    with client(lambda request: httpx.Response(200, text=body)) as session:
        result = session.post(API, json={"question": "查学校官网 合成关键词"}).json()
    assert result["outcome"] == outcome


def test_optional_web_search_uses_only_explicit_public_keywords():
    """Reject personal terms and send only the current searched topic plus provider authorization."""
    seen = []

    def public(request):
        """Return one public source after verifying the narrowed provider request."""
        assert request.url.host == "api.tavily.com" and request.headers["authorization"] == "Bearer fixture-search-key"
        seen.append(json.loads(request.content)["query"])
        return httpx.Response(200, json={"results": [
            {"title": "示例博物馆", "url": "https://museum.example/times", "content": "公开开放安排"}
        ]})

    with client(public, web=True) as session:
        personal = session.post(API, json={"question": "联网查我的成绩", "session_id": "one"}).json()
        found = session.post(API, json={"question": "全网搜索 淮南博物馆开放时间", "session_id": "one"},
                             headers={"Authorization": TOKEN}).json()
    assert personal["error_code"] == "PUBLIC_QUERY_RESTRICTED"
    assert found["public_sources"][0]["kind"] == "WEB"
    assert seen == ["淮南博物馆开放时间"]


@pytest.mark.parametrize("available", [True, False])
def test_public_digest_cannot_request_tools_and_preserves_sources(available):
    """Summarize only supplied snippets, with source cards retained if the model fails."""
    class Model:
        async def complete(self, payload, request_id):
            """Inspect payload for public-only evidence and return a synthetic digest or failure."""
            assert "tools" not in payload and request_id
            assert json.loads(payload["messages"][1]["content"])["public_sources"][0]["excerpt"] == "公开开放安排"
            if not available:
                raise ModelError()
            return {"content": "公开摘要列出了开放安排。"}

    def public(request):
        """Serve one consistent public web result through the mock provider."""
        return httpx.Response(200, json={"results": [
            {"title": "示例博物馆", "url": "https://museum.example/times", "content": "公开开放安排"}
        ]})

    with client(public, web=True, composer=Model()) as session:
        found = session.post(API, json={"question": "全网搜索 淮南博物馆开放时间"}).json()
    assert found["outcome"] == "MATCHES" and len(found["public_sources"]) == 1
    assert found["composition"] == ("MODEL" if available else "DATA_ONLY")


def test_learning_and_write_requests_are_not_split_as_public_reads():
    """Keep coding discussion and existing campus writes on their original path."""
    for question in ("怎么设计天气 API？", "同步课表，然后查明天的天气", "记住我喜欢晴天，顺便查明天天气"):
        assert plan_public(question) == ([], question)


def test_independent_campus_and_public_question_uses_two_read_clauses():
    """Recognize both tasks in natural two-sentence prompts."""
    calls, campus = plan_public("今天有什么课？明天天气怎样？")
    assert campus == "今天有什么课"
    assert [call.kind for call in calls] == ["weather"]
