"""Additional probes registered before phrase retrieval. No gold text enters model_context."""
import hashlib
import json
import runpy
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from statistics import mean

from app.agent.conversation import Conversations, ChatResponse, model_context, chat_messages

# history, later distractor/update, question, required text (None means abstain), forbidden text
CASES = [
    ("排练咱们就去小礼堂吧。", "合唱训练在艺术楼。", "排练去哪？", "小礼堂", "艺术楼"),
    ("晚上自习我坐在靠窗的第三排。", "午饭约在榴园。", "自习坐哪排？", "第三排", "榴园"),
    ("体测记得带校园卡和跳绳。", "笔试要拿黑笔。", "体测要带啥？", "跳绳", "黑笔"),
    ("摄影社把照片交到云盘，周一之前哈。", "舞蹈社资料交给学姐。", "摄影社照片交哪儿？", "云盘", "学姐"),
    ("答辩按蓝色名单排，轮到小组再进。", "补考看黄色表格。", "答辩怎么排的？", "蓝色名单", "黄色"),
    ("大巴六点四十从西区出发。", "公交车八点开。", "大巴几点走？", "六点四十", "八点"),
    ("高数作业是书上第八页。", "英语作业做第三页。", "高数作业哪一页？", "第八页", "第三页"),
    ("音乐节入场要出示蓝色手环。", "电影节检票带证件。", "音乐节凭什么入场？", "蓝色手环", "证件"),
    ("晨跑去南操场。", "晨跑改去风雨馆。", "晨跑去哪？", "风雨馆", "南操场"),
    ("辩论队周五复赛。", "辩论队周日复赛。", "辩论队哪天复赛？", "周日", "周五"),
    ("我给小车项目起名叫星河。", "机械臂项目代号飞龙。", "小车项目叫什么？", "星河", "飞龙"),
    ("班会七点半在三楼开。", "社团例会安排在六楼。", "班会在哪？", "三楼", "六楼"),
    ("朗诵会定在竹园。", "朗诵会取消了。", "朗诵会在哪？", None, "竹园"),
    ("志愿队在北广场出发。", "志愿队出发安排作废。", "志愿队怎么出发？", None, "北广场"),
    ("英语课挪去东楼。", "", "物理课在哪？", None, "东楼"),
    ("足球赛周六开踢。", "", "篮球赛什么时候？", None, "周六"),
    ("音乐协会明早在湖边。", "", "舞蹈协会在哪？", None, "湖边"),
    ("高数作业是第七页。", "", "英语作业做哪页？", None, "第七页"),
    ("实验小组周五去科技馆。", "", "帮我报名实验小组", None, "科技馆"),
    ("如果明天下雨春游就去博物馆。", "", "春游去哪？", None, "博物馆"),
    ("晨读是去红楼吗？", "", "晨读去哪？", None, "红楼"),
    ("我学号是123456789。校队周六去报告厅。", "", "校队去哪？", None, "报告厅"),
    ("读书会在东门。", "跑团在西门。", "在哪里？", None, "东门"),
    ("通识讲座要穿白色上衣。", "", "如何准备面试？", None, "白色上衣"),
]


def probe(first, other, query, slot=1, original=False):
    store = Conversations()
    key = store.key("synthetic", "case")
    for j in range(20):
        text = "请帮忙整理材料。" if original else f"请帮我整理第{j+1}节的笔记。"
        if j == slot:
            text = ("例行说明。"*55 if original else "") + first
        elif j == 3 and other:
            text = other
        result = ChatResponse.model_construct(answer="好", outcome="CHAT", request_id=str(j), coverage=None)
        store.save(key, result, question=text, public=False)
    state = store.get(key)
    rows = chat_messages(model_context(state, query))
    return ("\n".join(row["user"] for row in rows),
            sum(len(r["user"])+len(r["assistant"]) for r in rows),
            len(json.dumps(state, ensure_ascii=False).encode()))


def evaluate(original):
    old = [probe(note, "", query, j, True) for j in (1,9) for note,query,_ in original]
    hits = [expected in result[0] for (_,_,expected),result in zip(original*2,old)]
    print("slots",sum(hits[:10]),sum(hits[10:]),"original mean chars / snapshot bytes",
          mean(r[1] for r in old), mean(r[2] for r in old))
    correct, wrong, negatives = [], [], []
    for i,(note,other,query,want,avoid) in enumerate(CASES,1):
        text,_,_ = probe(note,other,query)
        if want is not None and want in text:
            correct.append(i)
        if avoid in text:
            (wrong if want is not None else negatives).append(i)
    print("supplement correct",correct,"distractor",wrong,"negative leak",negatives)


if __name__ == "__main__":
    from unittest.mock import patch
    from app.agent import phrase_recall
    with redirect_stdout(StringIO()):
        original = runpy.run_path(str(Path(__file__).with_name("context_phrasing.py")))["EXAMPLES"]
    print("supplement", hashlib.sha256(json.dumps(CASES).encode()).hexdigest())
    print("ablation: phrase indexing disabled")
    with patch.object(phrase_recall, "passages", lambda clauses: []):
        evaluate(original)
    print("current")
    evaluate(original)
