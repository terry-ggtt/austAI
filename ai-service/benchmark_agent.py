"""Offline, warmed FastAPI latency and upstream call counts with synthetic transports."""
import argparse
import json
from datetime import datetime, timezone
from math import ceil
from statistics import median
from time import perf_counter

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def benchmark(samples: int) -> dict:
    """Use a fixed Shanghai day and verify responses so errors cannot count as speedups."""
    now = datetime(2026, 11, 19, 17, tzinfo=timezone.utc)
    counts = {"java": 0, "model": 0}

    def java(request):
        assert request.method == "GET" and request.url.path == "/api/v1/academic/timetable"
        assert dict(request.url.params) == {"start": "2026-11-20", "end": "2026-11-20"}
        counts["java"] += 1
        return httpx.Response(200, json={"status": "READY", "courses": [
            {"id": 7, "course": {"courseName": "合成课程", "date": "2026-11-20",
                                 "startTime": "09:00", "endTime": "10:00", "classroom": "A301"}}]})

    def model(request):
        counts["model"] += 1
        payload = json.loads(request.content)
        if "AUST_INTENT_V1" in payload["messages"][0]["content"]:
            text = json.loads(payload["messages"][-1]["content"])["question"]
            kind = "general_chat" if text == "解释 Python 迭代器" else "schedule_query"
            message = {"content": json.dumps({"intent": kind, "confidence": 1})}
        elif payload.get("tools"):
            assert "get_today_courses" in {t["function"]["name"] for t in payload["tools"]}
            message = {"tool_calls": [{"type": "function", "function": {
                "name": "get_today_courses", "arguments": "{}"}}]}
        else:
            message = {"content": "今天有一节合成课程。" if "合成课程" in str(payload) else "迭代器逐项返回元素。"}
        return httpx.Response(200, json={"choices": [{"message": message}]})

    settings = Settings(_env_file=None, java_base_url="http://java.test", llm_provider="deepseek",
                        llm_api_key="synthetic", llm_daily_calls=10000, public_tools_enabled=False,
                        vision_provider="disabled", redis_url=None)
    app = create_app(settings, java_transport=httpx.MockTransport(java),
                     model_transport=httpx.MockTransport(model), clock=lambda: now)
    report = {}
    with TestClient(app) as client:
        for name, question in (("schedule", "我今天有什么课？"), ("chat", "解释 Python 迭代器"),
                               ("planned_schedule", "我今天到底有什么课？")):
            times = []
            for i in range(samples + 5):
                if i == 5:
                    counts.update(java=0, model=0)
                start = perf_counter()
                response = client.post("/api/v1/agent/chat", json={"question": question},
                                       headers={"Authorization": "Bearer " + "F" * 43})
                elapsed = (perf_counter() - start) * 1000
                response.raise_for_status()
                result = response.json()
                if name != "chat":
                    assert result["outcome"] == "MATCHES" and [c["id"] for c in result["campus_cards"]] == ["7"]
                else:
                    assert result["outcome"] == "CHAT" and "迭代器" in result["answer"]
                if i >= 5:
                    times.append(elapsed)
            report[name] = {"p50_ms": round(median(times), 3),
                            "p95_ms": round(sorted(times)[ceil(samples * .95) - 1], 3),
                            **{k + "_per_turn": v / samples for k, v in counts.items()}}
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=int, default=100)
    args = parser.parse_args()
    if not 1 <= args.samples <= 1200:
        parser.error("--samples must be between 1 and 1200")
    print(json.dumps({"samples_per_case": args.samples, "mock_io": True, **benchmark(args.samples)}, indent=2))
