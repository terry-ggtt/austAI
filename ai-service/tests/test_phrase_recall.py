"""Offline coverage for lexical retrieval without relying on the original ten templates."""
import json

import pytest

from app.agent.phrase_recall import MAX_PASSAGES, WIDTH
from app.agent.session_hints import INDEX, cost, model_context, update
from app.agent.conversation import Conversations, chat_messages
from context_dialogue import CASES, probe
from test_session_hints import save, render


@pytest.mark.parametrize("text,other,query,want,avoid", CASES)
def test_late_question_after_distractors(text, other, query, want, avoid):
    context, _, _ = probe(text, other, query)
    if want:
        assert want in context
    assert avoid not in context


def test_private_scope_ttl_and_round_trip(monkeypatch):
    store = Conversations(ttl=60)
    key = store.key("demo", "one")
    text = "社刊封面咱们用浅绿色吧。"
    save(store, key, text, public=True)
    assert INDEX not in store.get(key)
    save(store, key, "开会凭验证码554823进场。")
    assert INDEX not in store.get(key)
    save(store, key, text)
    for _ in range(17):
        save(store, key, "明白了")
    assert "浅绿色" in render(store, key, "社刊封面什么颜色？")
    assert "浅绿色" not in render(store, store.key("other", "one"), "社刊封面什么颜色？")
    assert "浅绿色" not in render(store, store.key("demo", "two"), "社刊封面什么颜色？")
    monkeypatch.setattr("app.agent.conversation.time", lambda: 10**12)
    assert not store.get(key)


def test_bounds_and_legacy_format():
    groups = {INDEX: {"turn": 3, "items": []}}
    for i in range(40):
        update(groups, f"第{i}组笔记放在左边隔板。" + "样本"*150)
    state = groups[INDEX]
    assert len(state["passages"]) <= MAX_PASSAGES
    assert all(len(row["text"]) <= WIDTH for row in state["passages"])
    for _ in range(32):
        update(groups, "好")
    assert INDEX not in groups


def test_budget_untrusted_data_and_duplicate_suppression():
    groups = {"COURSE": [[3, "合成课"]]}
    for _ in range(4):
        update(groups, "车队集合在水塔旁边。")
    assert len(groups[INDEX]["passages"]) == 1
    assert not chat_messages(model_context(groups, "车队集合在哪？", 12))
    view = model_context(groups, "车队集合在哪？", 160)
    assert INDEX not in view and view["COURSE"] == groups["COURSE"]
    assert sum(map(cost, chat_messages(view))) <= 160
    assert "水塔" in view["COMPRESSED_HISTORY"][0]["user"]
    assert "未核实" in view["COMPRESSED_HISTORY"][0]["user"]
    assert "水塔" not in json.dumps(view["COURSE"], ensure_ascii=False)


def test_cross_domain_fallback_and_duplicate_history():
    store = Conversations()
    key = store.key("demo","chat")
    save(store, key, "话剧社的集合地点为明德楼。")
    save(store, key, "羽毛球社在小操场练习。")
    assert render(store, key, "羽毛球社在哪？").count("小操场") == 1
    for _ in range(17):
        save(store, key, "再说一遍")
    text = render(store, key, "羽毛球社在哪？")
    assert "小操场" in text and "明德楼" not in text
    assert "明德楼" in render(store, key, "话剧社在哪？")


def test_conflicting_distinct_subjects_and_weak_overlap_abstain():
    groups = {}
    update(groups, "一队下周拉练去河边。")
    update(groups, "二队下周拉练去公园。")
    assert not chat_messages(model_context(groups, "下周拉练去哪？"))
    assert not chat_messages(model_context(groups, "几号？"))
