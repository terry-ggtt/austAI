"""Opt-in cross-service smoke test started by Java's disposable PostgreSQL integration fixture."""
import json
import sys
import time
from datetime import datetime

import httpx
from fastapi.testclient import TestClient

from app.agent.course_workflow import parse
from app.config import Settings
from app.main import create_app
from test_academic_sprint import rendered_fixture


def verify(port: int, token: str):
    """Send text and image through FastAPI into real Java HTTP, confirm and read the persisted rows."""
    now = datetime.fromisoformat("2026-11-16T00:30:00+08:00")
    java_url = f"http://127.0.0.1:{port}"
    settings = Settings(_env_file=None, environment="development", llm_provider="disabled",
                        java_base_url=java_url, java_timeout=4)

    class VisionFixture:
        async def recognize(self, image, question):
            """Return a typed proposal for synthetic local image bytes."""
            assert image.startswith(b"\xff\xd8")
            return [row.model_copy(update={"source": "AI_IMAGE"}) for row in
                    parse("BridgeVision：第2周周四晚上23:00-23:15 Z901。", now.date())]

    headers = {"Authorization": "Bearer " + token}
    with (TestClient(create_app(settings, vision=VisionFixture(), clock=lambda: now)) as agent,
          httpx.Client(base_url=java_url, headers=headers, timeout=5) as java):
        def send(question, route="", **extras):
            """Use the same verified app session and a stable conversation on both chat routes."""
            response = agent.post("/api/v1/agent/chat" + route,
                json={"question": question, "session_id": "bridge", **extras}, headers=headers)
            assert response.is_success, response.json().get("error_code")
            return response.json()

        grades = send("我的总绩点是多少")
        assert grades["campus_cards"][0]["id"] == "overview"
        assert "3.00" in grades["answer"]
        exam = send("本学期还有哪些考试没考？")
        assert "EXAM-A" in exam["answer"] and "未完成" in exam["answer"]
        assert "ROOM-1-test-semester" in exam["answer"] and "ROOM-0-" not in exam["answer"]
        text = send("BridgeText：第1周周三23:00-23:15 Z901。")["course_task"]["batch"]
        prompt = send("确定添加")
        assert not prompt["course_task"]["committed"]
        assert prompt["course_task"]["batch"]["id"] == text["id"]
        before = java.get("/api/v1/academic/timetable/current-semester")
        before.raise_for_status()
        assert not any(row["course"]["courseName"] == "BridgeText" for row in before.json()["courses"])
        def confirm_card(task):
            return send("确认草稿", draft_action={
                "action": "CONFIRM", "revision": task["revision"], "draft_id": task["batch"]["id"],
            })

        committed = confirm_card(prompt["course_task"])
        assert committed["course_task"]["committed"] and committed["course_task"]["changed_on"]
        image_task = send("识别课表并加课", "/image", image=rendered_fixture())["course_task"]
        edited_task = send("第一组地点换成Z902")["course_task"]
        image, edited = image_task["batch"], edited_task["batch"]
        assert image["groups"][0]["course"]["location"] == "Z901"
        assert edited["groups"][0]["course"]["location"] == "Z902"
        assert confirm_card(image_task)["tool_status"] == "STALE_COURSE_CARD"
        assert confirm_card(edited_task)["course_task"]["committed"]
        for draft, source in [(text, "AI_TEXT"), (edited, "AI_IMAGE")]:
            confirm = f"/api/v1/academic/schedule/manual-courses/batch-drafts/{draft['id']}/confirm"
            receipt = java.post(confirm, json={"allowConflict": False})
            assert receipt.is_success
            dates = draft["groups"][0]["dates"]
            timetable = java.get("/api/v1/academic/timetable", params={"start": dates[0], "end": dates[-1],
                                                                     "semesterId": draft["semesterId"]})
            assert timetable.is_success
            rows = [row for row in timetable.json()["courses"] if row["manualCourseId"] == receipt.json()["courseIds"][0]]
            assert [row["course"]["date"] for row in rows] == dates
            assert all(row["source"] == source for row in rows)

        refresh = java.post("/api/v1/academic/schedule/current/sync", json={})
        assert refresh.status_code == 202
        for _ in range(50):
            sinc = java.get("/api/v1/academic/schedule/sync-status").json()
            if sinc["status"] not in {"WAITING", "RUNNING"}:
                break
            time.sleep(.05)
        assert sinc["status"] == "SUCCESS"
        retained = java.get("/api/v1/academic/timetable/current-semester").json()
        assert {row["course"]["courseName"] for row in retained["courses"]} >= {"BridgeText", "BridgeVision"}
        revoked = send("删除我通过 AI 添加的 BridgeVision")
        assert revoked["outcome"] == "CLARIFY"
        operation = revoked["course_operation"]
        assert [row["name"] for row in operation["courses"]] == ["BridgeVision"]
        response = java.post("/api/v1/academic/schedule/manual-courses/assistant/operations/"
                             + operation["id"] + "/confirm", json={})
        response.raise_for_status()
        assert response.json()["changedOn"]

    with httpx.Client(base_url=java_url, headers=headers, timeout=5) as restarted:
        history = restarted.get("/api/v1/academic/schedule/manual-courses/assistant", params={"includeRevoked": True}).json()
        assert any(row["name"] == "BridgeVision" and row["revokedAt"] and not row["dates"] for row in history)
        remaining = restarted.get("/api/v1/academic/timetable/current-semester").json()
        names = {row["course"]["courseName"] for row in remaining["courses"]}
        assert "BridgeText" in names and "BridgeVision" not in names

    # Reopen a chat after process restart and resolve a real deleted row via the HTTP boundary.
    with TestClient(create_app(settings, clock=lambda: now)) as agent:
        before = send("我有哪些 AI 加课")
        assert {row["title"] for row in before["campus_cards"]} >= {"BridgeText", "BridgeVision"}
        assert not send("恢复不存在的课程")["course_operation"]
        missing = send("恢复我的 AI 加课")
        assert "哪门" in missing["answer"]
        target = send("BridgeVision")["course_operation"]
        assert [row["name"] for row in target["courses"]] == ["BridgeVision"]
        assert send("确认恢复")["course_changed_on"]
        check = send("检查BridgeVision有没有时间冲突")
        assert check["outcome"] == "MATCHES"
        after = send("我有哪些 AI 加课")
        assert all("已添加" in row["summary"] for row in after["campus_cards"] if row["title"] in {"BridgeText", "BridgeVision"})
        cancelled = send("删除BridgeVision")["course_operation"]["id"]
        assert send("算了")["outcome"] == "ACTION"
        with httpx.Client(base_url=java_url, headers=headers, timeout=5) as verifier:
            stale = verifier.post(f"/api/v1/academic/schedule/manual-courses/assistant/operations/{cancelled}/confirm", json={})
            assert stale.status_code == 409 and stale.json()["code"] == "COURSE_OPERATION_EXPIRED"
        removal = send("删除BridgeVision")["course_operation"]
        assert [row["name"] for row in removal["courses"]] == ["BridgeVision"]
        assert send("确认删除")["course_changed_on"]


if __name__ == "__main__":
    verify(int(sys.argv[1]), json.load(sys.stdin)["token"])
    print("Cross-service fixture passed")
