"""Exercise the FastAPI exam tools through the normal chat endpoint with a Java fixture."""
import json

import httpx
from fastapi.testclient import TestClient

from app.agent.academic_reads import exam_query
from app.main import create_app
from app.agent.services import SHANGHAI
from conftest import NOW
from test_academic_sprint import chat
from test_deepseek import BEARER, settings


def exam(name, done, index):
    return {"courseCode": f"C-{index}", "courseName": name, "date": NOW.astimezone(SHANGHAI).date().isoformat(),
            "examTaskId": str(index), "examType": index, "examTypeName": "期末",
            "finished": done, "lessonId": f"L-{index}", "lessonNo": f"N-{index}",
            "placeName": f"测试教室{index}", "timeStart": "09:00", "timeEnd": "10:00:00"}


def test_exam_queries_select_terms_courses_and_official_completion():
    assert exam_query("我的有机化学什么时候考试？").course == "有机化学"
    calls = []
    mode = "ready"

    def java(request):
        assert request.headers["Authorization"] == BEARER
        path = request.url.path
        if path.endswith("/auth/me"):
            return httpx.Response(200, json={})
        if path.endswith("/semesters"):
            return httpx.Response(200, json={"currentSemesterId": "340", "semesterIds": ["280", "340", "300"],
                                            "previousSemesterId": "280", "nextSemesterId": None if mode == "undated" else "300"})
        if path.endswith("/semester-lessons"):
            return httpx.Response(200, json={"semesterId": request.url.params["semesterId"],
                                            "arrangeLessons": [{"course_name": "测试已排课"}],
                                            "unarrangeLessons": [{"course_name": "测试未排课"}]})
        assert path.endswith("/exams/me")
        term = request.url.params["semesterId"]
        calls.append(term)
        if mode == "rollover":
            return httpx.Response(409, json={"code": "EXAMS_CURRENT_TERM_ONLY"})
        if mode == "expired":
            return httpx.Response(409, json={"code": "SCHOOL_REAUTHENTICATION_REQUIRED"})
        if mode == "timeout":
            raise httpx.ReadTimeout("synthetic")
        rows = [exam("计算机操作系统", False, 1), exam("数据结构", True, 2)] if term == "340" else (
            [exam("高等数学", True, 3)] if term == "280" else [])
        return httpx.Response(200, json={"semesterId": term, "tasks": rows})

    with TestClient(create_app(settings(), java_transport=httpx.MockTransport(java), clock=lambda: NOW)) as client:
        recent = chat(client, "我最近有什么考试？")["answer"]
        assert "计算机操作系统" in recent and "数据结构" not in recent, recent
        by_course = chat(client, "我的计操什么时候考试？")["answer"]
        assert "测试教室1" in by_course and "数据结构" not in by_course, by_course
        done = chat(client, "我已经考完哪些课程？")["answer"]
        assert "数据结构" in done and "计算机操作系统" not in done, done
        pending = chat(client, "我还有哪些考试没考？")["answer"]
        assert "计算机操作系统" in pending and "数据结构" not in pending, pending
        for question in ("上学期有哪些考试？", "下学期有哪些考试？", "学期ID 280 有哪些考试？"):
            other = chat(client, question)
            assert other["outcome"] == "CLARIFY", other
            assert "只提供本学期" in other["answer"], other
        assert calls == ["340", "340", "340", "340"]
        assert "没有符合" in chat(client, "我的大学英语什么时候考试？")["answer"]
        assert "没有符合" in chat(client, "明天有什么考试？")["answer"]
        assert "数据结构" in chat(client, "我最近考完哪些课程？")["answer"]
        assert "数据结构" not in chat(client, "我的操作系统的考试安排")["answer"]
        unclear = chat(client, "什么时候考试？")
        assert unclear["outcome"] == "CLARIFY", unclear
        assert "当前学期 340" in chat(client, "查询学期列表")["answer"]
        lessons = chat(client, "上学期未安排课程")["answer"]
        assert "测试未排课" in lessons and "测试已排课" not in lessons, lessons
        response = chat(client, "我的考试")
        assert response["outcome"] == "MATCHES"
        assert response["campus_cards"][0]["kind"] == "ACADEMIC_INFO"
        assert response["campus_cards"][0]["id"] == "get_exam_schedule"
        assert "计算机操作系统" in response["answer"]

        stream = client.post("/api/v1/agent/chat", headers={"Authorization": BEARER, "Accept": "text/event-stream"},
                             json={"question": "我的考试", "session_id": "exam-stream"})
        final = next(frame for frame in stream.text.split("\n\n") if frame.startswith("event: done\n"))
        streamed = json.loads(final.split("data: ", 1)[1])["response"]
        assert streamed["outcome"] == "MATCHES"
        assert streamed["campus_cards"] == response["campus_cards"]

        mode = "undated"
        assert chat(client, "下学期有哪些考试？")["outcome"] == "CLARIFY"
        mode = "rollover"
        assert chat(client, "本学期有哪些考试？")["outcome"] == "CLARIFY"
        mode = "expired"
        assert chat(client, "本学期有哪些考试？")["authorization_required"] == "ACADEMIC"
        mode = "timeout"
        assert chat(client, "本学期有哪些考试？")["error_code"] == "UPSTREAM_TIMEOUT"
