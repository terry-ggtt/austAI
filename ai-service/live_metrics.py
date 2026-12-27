"""Safe aggregate reporting for the project's live DeepSeek benchmark. No prompts or responses on disk."""
import json
from datetime import datetime, timezone
from math import ceil
from pathlib import Path
from statistics import mean, median

NAMES = {"planned":"模型规划课表", "fast":"快速路由课表", "full":"全部 20 轮",
         "window":"最近 16 轮", "layered":"分层记忆"}
GROUPS = {"schedule":("planned","fast"), "memory":("full","window","layered")}
KEYS = ("prompt_tokens","completion_tokens","prompt_cache_hit_tokens","prompt_cache_miss_tokens")


def counts(response):
    raw = response.json()["usage"]
    data = {key:raw[key] for key in KEYS if key in raw}
    if not all(type(n) is int and n >= 0 for n in data.values()) or data["prompt_tokens"] <= 0:
        raise ValueError("invalid token counters")
    if "completion_tokens" not in data:
        raise ValueError("missing output counter")
    if all(k in data for k in KEYS) and sum(data[k] for k in KEYS[2:]) != data["prompt_tokens"]:
        raise ValueError("inconsistent cache counters")
    return data


def summarize(rows):
    times = sorted(row["ms"] for row in rows)
    receipts = [u for row in rows for u in row["usage"]]
    n = len(rows)
    fee = None
    if all(all(k in u for k in KEYS) for u in receipts):
        fee = sum(.02*u[KEYS[2]] + u[KEYS[3]] + 4*u[KEYS[1]] for u in receipts)/1e6/n
    return dict(n=n, correct=sum(r["ok"] for r in rows), mean=mean(times),
                p50=median(times), p95=times[ceil(n*.95)-1], calls=len(receipts)/n,
                inputs=sum(u[KEYS[0]] for u in receipts)/n, outputs=sum(u[KEYS[1]] for u in receipts)/n, fee=fee)


def report(rows, errors, n, stamp):
    lines = ["# 青途 AI ｜ DeepSeek Flash 受控对照测试", "", f"UTC {stamp} · 每组计划 {n} 条 · 合成数据", "",
             "课表计时从 FastAPI 测试客户端发出请求到收到响应。模型规划组走官方模型，快速组不调用模型。两组均使用同一份模拟 Java 课表，不含学校网络、手机和真实 Java 耗时。",
             "记忆组单独请求模型，比较历史消息策略。正确数按目标编号完全一致计算。课表正确数按课程卡片核验。", "",
             "|组别|完成|正确|均值 ms|P50 ms|P95 ms|平均调用|平均输入 Token|平均输出 Token|每请求估算元（闲 / 峰）|",
             "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    metrics = {}
    for key,label in NAMES.items():
        if not rows[key]:
            lines.append(f"|{label}|0|—|—|—|—|—|—|—|—|")
            continue
        x = metrics[key] = summarize(rows[key])
        fee = "缺少缓存计数" if x["fee"] is None else f"{x['fee']:.8f} / {2*x['fee']:.8f}"
        lines.append(f"|{label}|{x['n']}|{x['correct']}|{x['mean']:.2f}|{x['p50']:.2f}|{x['p95']:.2f}|"
                     f"{x['calls']:.2f}|{x['inputs']:.1f}|{x['outputs']:.1f}|{fee}|")
    lines += ["", "## 完整配对结果", ""]
    for block,keys in GROUPS.items():
        if block in errors or not all(len(rows[k])==n for k in keys):
            lines.append(f"- {block} 未完成，{errors.get(block,'尚无完整配对')}。不计算降幅。")
        elif block == "schedule":
            a,b = metrics["planned"],metrics["fast"]
            if a["correct"] != n or b["correct"] != n:
                lines.append("- 课表卡片校验未全部通过，不能计算有效降幅。")
                continue
            lines.append(f"- 课表 P50 降幅 {1-b['p50']/a['p50']:.2%}，P95 降幅 {1-b['p95']/a['p95']:.2%}。")
        else:
            for key in keys[:2]:
                lines.append(f"- 相比{NAMES[key]}，分层记忆输入 Token 降幅 {1-metrics['layered']['inputs']/metrics[key]['inputs']:.2%}。")
                if metrics[key]["fee"] and metrics["layered"]["fee"] is not None:
                    lines.append(f"- 相比{NAMES[key]}，分层记忆同一费率下模型费降幅 {1-metrics['layered']['fee']/metrics[key]['fee']:.2%}。")
    lines += ["", "每组课表预热 2 次后交替执行。记忆组轮换先后顺序。只统计正式完成且有用量回执的模型调用，预热、失败请求和服务器成本未计入。",
              "采用 [DeepSeek 定价](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) 2026-12-27 核对的 Flash 单价。每百万 Token 缓存命中、未命中、输出空闲价分别为 0.02、1、4 元，高峰价翻倍。费用为估算，账单为准。不同组不能直接推断线上整体降本。"]
    return "\n".join(lines)+"\n"


class Recorder:
    def __init__(self, folder, n):
        self.rows = {k:[] for k in NAMES}
        self.n, self.errors = n, {}
        self.stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f")
        self.path = Path(folder)/("Qingtu-live-"+self.stamp+".md")
        self.raw = self.path.with_suffix(".jsonl")

    def save(self):
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(report(self.rows,self.errors,self.n,self.stamp), encoding="utf-8-sig")
        tmp.replace(self.path)

    def record(self, group, row):
        self.rows[group].append(row)
        item = {"group":group,"pair":len(self.rows[group]),"utc":datetime.now(timezone.utc).isoformat(),**row}
        with self.raw.open("a",encoding="utf8") as fp:
            fp.write(json.dumps(item)+"\n")
        self.save()
        print(group, len(self.rows[group]), "/", self.n, flush=True)
