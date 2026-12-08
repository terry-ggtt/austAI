"""HTTP regressions for personalization, general image QA and scoped campus navigation."""
import asyncio
import base64
import json
from io import BytesIO

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.config import Settings
from app.main import create_app
from conftest import API, NOW, STAMP, CampusFixture, notice
from test_deepseek import BEARER, USAGE


def test_saved_style_is_retrieved_across_chats_with_role_ordered_history():
    """Persist a confirmed reply preference in Java and apply it with recent turns in a new conversation."""
    memory_id = "7d429412-c6ec-4abd-8bf7-f63f807b4549"
    stored = []
    prompts = []

    def java(request):
        """Validate ownership and return synthetic acknowledgement or stored memory rows."""
        assert request.headers["Authorization"] == BEARER
        if request.url.path.endswith("/auth/me"):
            return httpx.Response(200, json={})
        assert request.url.path.endswith("/memories")
        if request.method == "POST":
            body = json.loads(request.content)
            assert body["memoryKey"] == "reply_length" and body["confirmed"] is True
            stored.append(dict(body, memoryId=memory_id, source="USER_EXPLICIT", confidence=1))
            return httpx.Response(200, json={"memoryId": memory_id})
        return httpx.Response(200, json=stored)

    def model(request):
        """Return general chat and retain only synthetic generation inputs for assertions."""
        messages = json.loads(request.content)["messages"]
        if "AUST_INTENT_V1" in messages[0]["content"]:
            content = '{"intent":"general_chat","confidence":1}'
        else:
            prompts.append(messages)
            content = "可以，这样回答。"
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}], "usage": USAGE})

    settings = Settings(_env_file=None, java_base_url="http://java.test", environment="production",
                        llm_provider="deepseek", llm_api_key="synthetic-key")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(java),
                               model_transport=httpx.MockTransport(model), clock=lambda: NOW)) as client:
        for question, session, outcome in (
            ("以后回答简洁一点", "memory-write", "ACTION"),
            ("讲个例子", "chat-read", "CHAT"),
            ("再举一个", "chat-read", "CHAT"),
        ):
            response = client.post(API, json={"question": question, "session_id": session},
                                   headers={"Authorization": BEARER})
            assert response.json()["outcome"] == outcome
    assert "回答简洁一点" in prompts[0][2]["content"]
    assert [(message["role"], message["content"]) for message in prompts[1][-3:]] == [
        ("user", "讲个例子"), ("assistant", "可以，这样回答。"), ("user", "再举一个")]


def test_general_image_qa_and_portal_do_not_submit_campus_writes():
    """Use the authenticated image QA path and return a fixed website link for unsupported second-classroom actions."""
    class Vision:
        async def answer(self, image, question, history, preferences):
            """Check the sanitized JPEG and return a synthetic image description."""
            assert image.startswith(b"\xff\xd8") and "图片" in question
            assert not history and not preferences
            return "图片右上角有一枚图标。"

    def java(request):
        """Accept image identity and preference reads and reject every write."""
        assert request.method == "GET"
        if request.url.path.endswith("/auth/me"):
            return httpx.Response(200, json={})
        assert request.url.path.endswith("/memories")
        return httpx.Response(200, json=[])

    output = BytesIO()
    Image.new("RGB", (16, 16), "white").save(output, format="PNG")
    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(java), vision=Vision())) as client:
        answer = client.post(API + "/image", headers={"Authorization": BEARER}, json={
            "question": "图片上有什么？", "session_id": "vision-test",
            "image": base64.b64encode(output.getvalue()).decode("ascii"),
        }).json()
        assert answer["outcome"] == "CHAT" and answer["course_task"] is None
        link = client.post(API, json={"question": "我要二课补录学时"}).json()
        assert link["second_class_portal"] == "https://win.9xueqi.com/"
        assert link["outcome"] == "ACTION"


@pytest.mark.parametrize("kind,status,code", [
    ("bad_format", 422, "IMAGE_INVALID"),
    ("too_large", 413, "IMAGE_TOO_LARGE"),
    ("upstream", 502, "IMAGE_RECOGNITION_FAILED"),
    ("timeout", 504, "IMAGE_RECOGNITION_TIMEOUT"),
])
def test_image_http_failure_is_classified_without_a_write(kind, status, code):
    from app.agent.vision import MAX_BASE64_LENGTH, VisionFailure

    class Vision:
        async def answer(self, image, question, history, preferences):
            if kind == "timeout":
                await asyncio.sleep(1)
            raise VisionFailure("IMAGE_RECOGNITION_FAILED")

    def java(request):
        assert request.method == "GET"
        return httpx.Response(200, json=[] if request.url.path.endswith("/memories") else {})

    photo = BytesIO()
    Image.new("RGB", (16, 16)).save(photo, format="WEBP")
    encoded = base64.b64encode(photo.getvalue()).decode("ascii")
    if kind == "bad_format":
        encoded = base64.b64encode(b"unsupported format").decode("ascii")
    elif kind == "too_large":
        encoded = "A" * (MAX_BASE64_LENGTH + 4)
    config = Settings(_env_file=None, java_base_url="http://java.test", vision_timeout=0.08)
    with TestClient(create_app(config, java_transport=httpx.MockTransport(java), vision=Vision())) as client:
        response = client.post(API + "/image", headers={"Authorization": BEARER}, json={
            "question": "图片上有什么？", "image": encoded,
        })
        assert response.status_code == status
        assert response.json()["error_code"] == code


def test_department_notices_and_ordinal_follow_up_use_verified_source_and_id():
    """Use the department alias without treating it as an unknown college, then read a verified visible notice ID."""
    fixture = CampusFixture()
    source = "aust_grad_notices"
    item = dict(notice(22, published="2026-11-19"), collegeId=None, title="研究生院测试公告",
                sourceCode=source, sourceName="研究生院", sourceUrl="https://yjsc.aust.edu.cn/info/1052/22.htm")

    def java(request):
        """Serve scoped registry and result pages, identifying each Java lookup by path."""
        path = request.url.path
        if path.endswith("/notices/coverage"):
            return httpx.Response(200, json={"college": None, "configurationStatus": "CONFIGURED", "sources": [{
                "recentScan": "FRESH", "fullScan": "FRESH", "source": {
                    "code": source, "name": "研究生院", "collegeId": None, "baseUrl": "https://yjsc.aust.edu.cn/",
                    "listUrl": "https://yjsc.aust.edu.cn/tzgg.htm", "lastSuccessAt": STAMP, "lastFullSuccessAt": STAMP,
                }}]})
        if path.endswith("/notices"):
            assert request.url.params["sourceCode"] == source and "collegeId" not in request.url.params
            return httpx.Response(200, json={"items": [item], "total": 1, "page": 0, "size": 5})
        if path.endswith("/notices/22"):
            return httpx.Response(200, json=dict(item, detailUrl=item["sourceUrl"], content="测试正文", attachments=[]))
        return fixture.dispatch(request)

    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        base = {"session_id": "notice-test"}
        listed = client.post(API, json=dict(base, question="研究生学院最近有什么公告？")).json()
        assert [row["id"] for row in listed["notices"]] == [22], listed
        detailed = client.post(API, json=dict(base, question="第一条的正文")).json()
        assert detailed["notices"][0]["content"] == "测试正文"


def test_manual_removal_only_prepares_owned_exact_course():
    """Look up the precise manual course and hand off to existing app confirmation without touching Java writes."""
    course = {"courseName": "测试课程", "date": "2026-11-19", "startTime": "14:00", "endTime": "15:00"}

    def java(request):
        """Return same-name official, manual and AI courses so source selection is exercised."""
        assert request.method == "GET" and request.url.path.endswith("/academic/timetable/current-semester")
        assert request.headers["Authorization"] == BEARER
        return httpx.Response(200, json={"status": "READY", "courses": [
            {"id": 9, "source": "ACADEMIC", "course": course},
            {"id": 10, "source": "MANUAL", "manualCourseId": "manual", "course": course},
            {"id": 11, "source": "AI_TEXT", "manualCourseId": "ai", "course": course},
        ]})

    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="disabled")
    with TestClient(create_app(settings, java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        result = client.post(API, json={"question": "删除我手动添加的测试课程"}, headers={"Authorization": BEARER}).json()
        assert result["tool_status"] == "CONFIRM_IN_APP"
        assert [card["id"] for card in result["campus_cards"]] == ["10"]
