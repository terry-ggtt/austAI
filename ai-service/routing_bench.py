"""Frozen offline probes. Measure routing at the model boundary separately from semantic replay."""
import hashlib
import json
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

from app.agent.deepseek import recognize_intent
from app.config import Settings
from app.main import create_app
from app.schemas import ChatRequest

NOW = datetime(2026, 11, 19, 17, tzinfo=timezone.utc)
FAST = [
    "明天下午我有课吗", "我今天有什么课？", "明天有哪些课", "明天第一节在哪上？",
    "下一节课在哪儿", "明天有高数吗", "明天下午我有大学英语吗", "查一下明天的课表",
    "今天有操作系统吗", "本周的课表", "我今天有量子力学吗？", "明天有早八吗",
]
HYBRID = [
    "根据明天下午的课表，帮我规划复习时间", "结合明天下午的课表，帮我安排自习时间",
    "根据明天下午课表找一段空闲时间", "参考明天下午的课程安排，帮我规划时间",
    "看看我明天下午的课表，什么时候适合去健身？", "根据明天下午的课表，帮我找90分钟的空档",
    "结合明天下午课表，帮我找一小时的空闲时间", "根据明天下午的课表，推荐一个空闲时段",
]
IMPLICIT = [
    "明天下午我有空去剪头发吗", "明天下午我有时间复习英语吗", "明天下午我有空做实验吗",
    "明天下午我有时间学数学吗", "明天下午我有空练习物理吗", "明天下午我有时间补化学吗",
    "明天下午我有空复习数据库原理吗", "明天下午能抽出90分钟吗", "明天下午能去趟银行吗",
    "明天下午哪段可以和同学碰面", "明天下午有没有一小时能跑步", "我想明天下午去医院，课会冲突吗",
]
GUARD = [
    "不要查我的课表", "同步明天的课表", "明天下午没课就帮我找空教室", "明天下午我有课吗，顺便查成绩",
    "根据明天下午的课表帮我请假", "明天下午没课的话能报名的二课有哪些", "明天下午有空教室吗", "明天有考试吗",
]
CASES = {"fast":FAST, "hybrid":HYBRID, "implicit":IMPLICIT, "guard":GUARD}


class Boundary(Exception):
    pass


class StopAtModel:
    async def complete(self, *args, **kwargs):
        raise Boundary


async def first_step(question):
    state = {"request":ChatRequest(question=question), "request_id":uuid4(), "references":{}}
    context = SimpleNamespace(model=StopAtModel(),clock=lambda:NOW,public_enabled=False,web_enabled=False)
    try:
        result = await recognize_intent(state, SimpleNamespace(context=context))
    except Boundary:
        return "agent"
    if result.get("availability"):
        return "hybrid"
    if result.get("fast_schedule"):
        return "fast"
    return "other"


def setup(java,model,**options):
    cfg = Settings(_env_file=None,java_base_url="http://java.test",llm_provider="deepseek",
                   llm_api_key="synthetic", public_tools_enabled=False,vision_provider="disabled",
                   redis_url=None,llm_daily_calls=1000,**options)
    return TestClient(create_app(cfg, java_transport=httpx.MockTransport(java),
                      model_transport=httpx.MockTransport(model),clock=lambda:NOW))


def timetable(day="2026-11-21",status="READY",courses=(("14:00","15:40"),("16:00","17:40"))):
    return {"status":status,"courses":[{"id":i,"course":{"courseName":"合成课"+str(i),
            "date":day,"startTime":a,"endTime":b,"classroom":"A301"}} for i,(a,b) in enumerate(courses,1)]}


def send(client,question):
    return client.post("/api/v1/agent/chat",json={"question":question},
                       headers={"Authorization":"Bearer "+"F"*43}).json()


def completion(message):
    return httpx.Response(200,json={"choices":[{"message":message}]})


def simulate(request):
    body=json.loads(request.content)
    if "AUST_INTENT_V1" in body["messages"][0]["content"]:
        return completion({"content":json.dumps({"intent":"schedule_query","confidence":1,
                           "filters":{"goal":"availability"}})})
    if body.get("tools"):
        return completion({"tool_calls":[{"type":"function","function":{"name":"get_courses_by_date",
                         "arguments":json.dumps({"start":"2026-11-21","period":"afternoon"})}}]})
    return completion({"content":'{"choice":0}'})


def replay():
    reads, calls = [], []
    def java(req):
        assert req.method == "GET"
        if req.url.path == "/api/v1/memories":
            return httpx.Response(200,json=[])
        assert req.url.path == "/api/v1/academic/timetable"
        reads.append(dict(req.url.params))
        return httpx.Response(200,json=timetable())
    def model(req):
        calls.append(1)
        return simulate(req)
    with setup(java,model) as client:
        for group in ("hybrid","implicit"):
            correct = total = nreads = 0
            for q in CASES[group]:
                calls.clear()
                reads.clear()
                result = send(client,q)
                total += len(calls)
                nreads += len(reads)
                correct += (reads==[{"start":"2026-11-21","end":"2026-11-21"}]
                            and "12:00–14:00" in result["answer"] and len(result["campus_cards"])==2)
            print(group, "verified_window",correct,"calls",total,"reads",nreads)


async def check():
    for group,questions in CASES.items():
        paths=[await first_step(q) for q in questions]
        print(group,paths)


if __name__=="__main__":
    import asyncio
    print(hashlib.sha256(json.dumps(CASES).encode()).hexdigest())
    asyncio.run(check())
    replay()
