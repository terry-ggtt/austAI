"""Synthetic Qingtu benchmark. --live uses the configured DeepSeek Flash key and incurs fees."""
from contextlib import nullcontext
import argparse, json, logging, random
from datetime import datetime, timezone
from math import ceil
from statistics import mean, median
from time import perf_counter
from unittest.mock import patch
import httpx
from fastapi.testclient import TestClient
from app.agent.conversation import model_context, Conversations, chat_messages, ChatResponse
from app.config import Settings
from app.main import create_app
from pathlib import Path
from live_metrics import Recorder, counts

MODEL = "deepseek-flash"
URL = "https://api.deepseek.com/chat/completions"

def cases():
    rng = random.Random(1227)
    for i in range(20):
        store = Conversations()
        key = store.key("synthetic", "test")
        code = "R" + str(rng.randrange(100000, 999999))
        full = []
        for j in range(20):
            q = f"第{j+1}次研讨的安排。" + "请按时间整理实验材料和课堂笔记。" * 20
            if j == [1, 6, 9, 16][i % 4]:
                p = [20, 20, 220, 220][i % 4]
                q = q[:p] + "分组编号为" + code + "。" + q[p:]
            a = "建议提前核对实验器材，整理提纲，课后记录结论。" * 16
            full.append(dict(user=q, assistant=a))
            store.save(key, ChatResponse.model_construct(answer=a, coverage=None,
                       request_id=str(j), outcome="OK"), public=False, question=q)
        yield code, dict(full=full, window=full[-16:], layered=chat_messages(model_context(store.get(key), "之前提到的分组编号是什么？")))

def stats(rows):
    if not rows:
        return {}
    times = sorted(r["ms"] for r in rows)
    result = dict(n=len(rows), correct=sum(r["ok"] for r in rows),
                  p50=round(median(times),6), p95=round(times[ceil(.95*len(rows))-1],6))
    if all(r["usage"] is not None for r in rows):
        usage = [u for r in rows for u in r["usage"]]
        result["input_per_request"] = sum(u["prompt_tokens"] for u in usage)/len(rows)
        result["calls"] = len(usage)
        if all("prompt_cache_hit_tokens" in u and "prompt_cache_miss_tokens" in u for u in usage):
            low = sum(.02*u["prompt_cache_hit_tokens"] + u["prompt_cache_miss_tokens"] +
                      4*u["completion_tokens"] for u in usage)/1e6/len(rows)
            result["yuan_offpeak_peak"] = [low, 2*low]
    return result

def schedule(live, key, rows, n, record=None):
    usage = []
    def java(req):
        assert req.method == "GET" and req.url.path == "/api/v1/academic/timetable"
        assert dict(req.url.params)==dict(start="2026-11-20",end="2026-11-20")
        return httpx.Response(200,json=dict(status="READY",courses=[dict(id=7,course=dict(
            courseName="合成课程",date="2026-11-20",startTime="09:00",endTime="10:00",classroom="A301"))]))
    class Meter(httpx.AsyncHTTPTransport):
        async def handle_async_request(self, req):
            if not live or str(req.url) != URL or json.loads(req.content)["model"] != MODEL:
                raise RuntimeError("Unexpected endpoint or model")
            usage.append(None)
            res = await super().handle_async_request(req)
            await res.aread()
            # httpx assigns Response.request only after returning from the transport.
            if res.is_success:
                usage[-1] = counts(res)
            return res
    cfg=Settings(_env_file=None,java_base_url="http://java.test",llm_provider="deepseek",
                 llm_api_key=key,deepseek_key=key,llm_model=MODEL,llm_routing_model=None,llm_turn_calls=3,llm_base_url="https://api.deepseek.com/",
                 public_tools_enabled=False,vision_provider="disabled",redis_url=None)
    app=create_app(cfg,java_transport=httpx.MockTransport(java),model_transport=Meter(),
                   clock=lambda:datetime(2026,11,19,17,tzinfo=timezone.utc))
    with TestClient(app) as client:
        for i in range(-2,n):
            groups=["fast","planned"] if live else ["fast"]
            for group in groups[::1 if i%2 else -1]:
                usage.clear()
                patches={} if group=="fast" else dict(schedule_call=lambda *a:None,schedule_selection=lambda *a:None,direct_read=lambda *a:None)
                with patch.multiple("app.agent.deepseek",**patches) if patches else nullcontext():
                    t=perf_counter()
                    res=client.post("/api/v1/agent/chat",json={"question":"我今天有什么课？"},
                                    headers={"Authorization":"Bearer "+"F"*43})
                    ms=(perf_counter()-t)*1000
                data=res.json()
                ok=data.get("outcome")=="MATCHES" and [c["id"] for c in data["campus_cards"]]==["7"]
                if (not ok or None in usage or bool(usage)!=(group=="planned")
                        or group=="planned" and data.get("composition")!="MODEL"):
                    raise RuntimeError(f"invalid schedule result: {group}, outcome={data.get('outcome')}, composition={data.get('composition')}, error={data.get('error_code')}, calls={len(usage)}")
                if i>=0:
                    row=dict(ms=ms,ok=ok,usage=list(usage))
                    if record is not None:
                        record(group,row)
                    else:
                        rows[group].append(row)

def memory(client, samples, record):
    for i,(code,groups) in enumerate(samples):
        names = list(groups)
        for k in names[i%3:] + names[:i%3]:
            msgs = [dict(role=r,content=m) for pair in groups[k] for r,m in pair.items()]
            msgs.append(dict(role="user",content="之前提到的分组编号是什么？只输出编号，不知道输出未知。"))
            t=perf_counter()
            res=client.post(URL,json=dict(model=MODEL,messages=msgs,thinking=dict(type="disabled"),
                                          temperature=0,max_tokens=32))
            ms=(perf_counter()-t)*1000
            res.raise_for_status()
            d=res.json()
            ok=d["choices"][0]["message"]["content"].strip()==code
            record(k,dict(ms=ms,ok=ok,usage=[counts(res)]))


def run_live(samples, folder):
    cfg=Settings()
    if cfg.llm_provider!="deepseek" or not cfg.model_key():
        raise RuntimeError("Missing DeepSeek configuration")
    key=cfg.model_key()
    rec=Recorder(folder,len(samples))
    print("Report:",rec.path,flush=True)
    for block in ("schedule","memory"):
        try:
            if block=="schedule":
                # Check reachability before creating a Windows asyncio loop.
                res=httpx.get("https://api.deepseek.com/models",
                              headers={"Authorization":"Bearer "+key},timeout=10)
                res.raise_for_status()
                schedule(True,key,rec.rows,rec.n,rec.record)
            else:
                with httpx.Client(headers={"Authorization":"Bearer "+key},timeout=30) as client:
                    memory(client,samples,rec.record)
        except Exception as exc:
            status=getattr(getattr(exc,"response",None),"status_code",None)
            rec.errors[block]=type(exc).__name__+(f" HTTP {status}" if status else "")
            print("INCOMPLETE",block,rec.errors[block],flush=True)
        rec.save()
    return rec


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--live",action="store_true")
    live=parser.parse_args().live
    logging.disable(logging.CRITICAL)
    samples=list(cases())
    if live:
        try:
            rec=run_live(samples,Path(__file__).resolve().parent.parent/"docs")
        except Exception as exc:
            print("INCOMPLETE",type(exc).__name__)
            raise SystemExit(1) from None
        if rec.errors:
            raise SystemExit(1)
        return
    rows={}
    for k in ("full","window","layered"):
        texts=["".join(m for pair in groups[k] for m in pair.values()) for _,groups in samples]
        print(k,"mean chars",mean(map(len,texts)),"retained",sum(c in t for (c,_),t in zip(samples,texts)))
    from app.agent.fast_routes import schedule_call
    now=datetime(2026,11,19,17,tzinfo=timezone.utc)
    for i in range(-20,1000):
        t=perf_counter()
        call=schedule_call("我今天有什么课？",now)
        elapsed=(perf_counter()-t)*1000
        assert call[0]=="get_today_courses"
        if i>=0:
            rows.setdefault("route_only",[]).append(dict(ms=elapsed,ok=True,usage=None))
    print(json.dumps({k:stats(v) for k,v in rows.items()},indent=2))


if __name__=="__main__":
    main()
