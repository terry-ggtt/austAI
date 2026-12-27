"""Fixed synthetic probes. Run before and after with the same corpus fingerprint."""
import hashlib
import json
from statistics import mean, median
from time import perf_counter_ns

from app.agent import conversation as conv
from benchmark_qingtu_live import cases as legacy_cases

LABELS = ("分组编号", "实验地点", "报名截止时间", "集合时间", "活动编号")
TOPICS = ("网络实验", "志愿服务", "数学建模", "读书会", "机器人竞赛")


def corpus():
    for i in range(100):
        kind = i // 20
        topic = TOPICS[i % 5]
        label = LABELS[kind]
        target = (f"G{8300+i}", f"明理楼A{301+i}", f"12月{10+i%15}日17:30",
                  f"{10+i%10}:35", f"AC{6290+i}")[kind]
        slot, offset = [(1, 20), (6, 20), (9, 240), (16, 230)][i % 4]
        turns = []
        for j in range(20):
            q = f"第{j+1}次讨论。" + "请结合实验进度和参考资料安排复习。" * (3 + (i+j)%18)
            if slot == j:
                q = q.ljust(offset, "好")
                q = q[:offset] + f"。{topic}的{label}为{target}。" + q[offset:]
            turns.append((q, "先整理课堂笔记，再检查每一项任务。" * (2 + j%13)))
        yield label, f"{topic}的{label}是什么？", target, turns


def run():
    data = list(corpus())
    print("sha256", hashlib.sha256(json.dumps(data).encode()).hexdigest())
    # Replay the frozen pre-change 8+8 text projection on the same eligible turns.
    control = []
    for _, _, target, turns in data:
        old = [(q[:160], a[:160]) for q,a in turns[-16:-8]] + [(q[:800],a[:800]) for q,a in turns[-8:]]
        control.append((any(target in q for q,a in old),sum(len(q)+len(a) for q,a in old)))
    print("control",sum(hit for hit,_ in control),mean(size for _,size in control))
    scores, sizes, times = [], [], []
    for label, query, target, turns in data:
        store = conv.Conversations()
        key = store.key("synthetic", "test")
        start = perf_counter_ns()
        for j, (q, a) in enumerate(turns):
            result = conv.ChatResponse.model_construct(answer=a, coverage=None, request_id=str(j), outcome="OK")
            store.save(key, result, public=False, question=q)
        refs = store.get(key)
        view = getattr(conv, "model_context", lambda r, q: r)(refs, query)
        rows = conv.chat_messages(view)
        times.append((perf_counter_ns()-start)/1e6)
        scores.append(any(target in row["user"] for row in rows))
        sizes.append(sum(len(row[k]) for row in rows for k in ("user", "assistant")))
    print("hits", [sum(scores[j:j+20]) for j in range(0,100,20)], sum(scores),
          "chars", mean(sizes), "median_ms", round(median(times),3), "p95_ms",round(sorted(times)[94],3))
    print("legacy20",sum(any(code in r["user"] for r in groups["layered"]) for code, groups in legacy_cases()))


if __name__ == "__main__":
    run()
