"""Smoke-test the live measurement path using offline responses, never write them to project reports."""
import json

import httpx
import pytest

from benchmark_qingtu_live import cases, memory, schedule
from live_metrics import Recorder, counts, summarize

USAGE = {"prompt_tokens":100, "completion_tokens":20,"total_tokens":120,
         "prompt_cache_hit_tokens":40, "prompt_cache_miss_tokens":60}


def test_fee():
    row = {"ms":1000, "usage":[USAGE]*3, "ok":True}
    assert summarize([row])["fee"] == pytest.approx(3*(.8+60+80)/1e6)
    assert summarize([dict(row,usage=[])])["fee"]==0
    assert summarize([dict(row,usage=[dict(prompt_tokens=100,completion_tokens=20)])])["fee"] is None


def test_corrupt_receipts():
    with pytest.raises(ValueError):
        counts(httpx.Response(200,json={"usage":dict(USAGE,prompt_tokens=110)}))


def test_schedule_and_report(tmp_path,monkeypatch):
    async def fake(self,req):
        data=json.loads(req.content)
        if "AUST_INTENT_V1" in data["messages"][0]["content"]:
            msg={"content":json.dumps({"intent":"schedule_query","confidence":1})}
        elif data.get("tools"):
            msg={"tool_calls":[{"type":"function","function":{"name":"get_today_courses","arguments":"{}"}}]}
        else:
            msg={"content":"合成回答"}
        return httpx.Response(200,json={"choices":[{"message":msg}],"usage":USAGE})
    monkeypatch.setattr(httpx.AsyncHTTPTransport,"handle_async_request",fake)
    rec=Recorder(tmp_path,2)
    schedule(True,"synthetic",rec.rows,2,rec.record)
    assert all(len(r["usage"])==3 for r in rec.rows["planned"])
    assert all(r["usage"]==[] for r in rec.rows["fast"])
    assert len(rec.raw.read_text().splitlines())==4
    def respond(req):
        return httpx.Response(200,json={"choices":[{"message":{"content":"未知"}}],"usage":USAGE})
    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        memory(client,list(cases())[:2],rec.record)
    raw=rec.raw.read_text()
    assert len(raw.splitlines())==10 and "synthetic" not in raw and "content" not in raw
    assert all(len(rows)==2 for rows in rec.rows.values())
    text=rec.path.read_text(encoding="utf-8-sig")
    assert "未完成" not in text and "输入 Token 降幅" in text


def test_no_comparison_from_partial_pairs(tmp_path):
    rec=Recorder(tmp_path,2)
    rec.record("planned",{"ms":30,"ok":True,"usage":[USAGE]})
    text=rec.path.read_text(encoding="utf-8-sig")
    assert "课表 P50 降幅" not in text and "schedule 未完成" in text
