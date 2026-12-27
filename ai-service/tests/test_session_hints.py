"""Session hints remain untrusted, bounded and private."""
import json
import pytest
from app.agent.conversation import Conversations, ChatResponse, chat_messages, model_context
from app.agent.session_hints import INDEX, cost, excerpt, retrieve, update


def save(store, key, text, public=False):
    result = ChatResponse.model_construct(answer="收到", outcome="CHAT", request_id="sample", coverage=None)
    store.save(key, result, public=public, question=text)


def render(store, key, query):
    refs = json.loads(json.dumps(store.get(key)))
    view = model_context(refs, query)
    assert INDEX not in view
    return json.dumps(chat_messages(view), ensure_ascii=False)


def test_late_value_survives_window_and_is_not_verified():
    store = Conversations()
    key = store.key("demo", "one")
    save(store, key, "背景资料"*250+"。网络实验的实验地点为明理楼A301。")
    for _ in range(20):
        save(store, key, "再举一个例子")
    assert "A301" in render(store,key,"网络实验在哪？")
    assert "A301" not in render(store,key,"数学建模的实验地点是什么？")
    assert "A301" not in render(store,key,"解释递归")
    assert "A301" not in render(store,key,"帮我报名网络实验")
    assert "COURSE" not in store.get(key)
    for _ in range(12):
        save(store,key,"好的")
    assert "A301" not in render(store,key,"网络实验在哪？")


def test_correction_and_cancel_hide_stale_turns():
    store = Conversations()
    key = store.key("demo","chat")
    save(store,key,"读书会的集合时间为12:20。")
    save(store,key,"读书会的集合时间改为13:40。")
    save(store,key,"读书会取消了吗？")
    view = render(store,key,"读书会几点？")
    assert "12:20" not in view and "13:40" in view
    save(store,key,"读书会取消了。")
    assert "13:40" not in render(store,key,"读书会几点？")


def test_same_field_different_topics():
    groups = {}
    update(groups,"读书会的集合时间为12:20。机器人竞赛的集合时间为13:40。")
    assert retrieve(groups[INDEX],"几点集合？")==[]
    assert [v["value"] for v in retrieve(groups[INDEX],"读书会几点？")]==["12:20"]


def test_secret_public_expiry_and_user_boundaries(monkeypatch):
    store = Conversations(ttl=10)
    key = store.key("demo","test")
    save(store,key,"密码：synthetic。分组编号为R123456。")
    save(store,key,"分组编号为R123456。",True)
    assert INDEX not in store.get(key)
    save(store,key,"分组编号为R123456。")
    assert INDEX in store.get(key)
    assert not store.get(store.key("demo2","test"))
    assert not store.get(store.key("demo","other"))
    monkeypatch.setattr("app.agent.conversation.time",lambda: 10**12)
    assert not store.get(key)


def test_budget_and_legacy_snapshot():
    old = {"HISTORY":[dict(user="中"*800,assistant="文"*800)]*8,
           "COMPRESSED_HISTORY":[dict(user="abc",assistant="123")]*8,"COURSE":[[7,"示例"]]}
    view = model_context(old, "课程", budget=1900)
    assert view["COURSE"]==old["COURSE"]
    assert len(old["HISTORY"])==8 and len(view["HISTORY"])==1
    assert sum(map(cost,chat_messages(view)))<=1900


def test_notice_and_summary():
    groups = {}
    update(groups,"计算机网络实验调整至周五上午8点，地点改为明理楼A301。")
    assert {v["value"] for v in groups[INDEX]["items"]}=={"周五上午8点","明理楼A301"}
    summary = excerpt("背景"*300+"报名截止时间为周五上午8点。")
    assert len(summary)<=160 and "周五上午8点" in summary


def test_index_bound_and_clearing():
    groups = {}
    for i in range(40):
        update(groups,f"活动{i}的活动编号为AC{i}。")
    assert len(groups[INDEX]["items"])==24
    assert not any(v["value"]=="AC0" for v in groups[INDEX]["items"])


@pytest.mark.parametrize("note,query,expected", [
    ("读书会的分组编号为R223344。", "读书会的分组编号是什么？", "R223344"),
    ("宣传组周末到青石桥拍照。", "宣传组周末去哪？", "青石桥"),
])
def test_http_model_stages_see_hints_only_as_unverified_history(note, query, expected):
    import httpx
    from fastapi.testclient import TestClient
    from app.main import create_app
    from conftest import API
    from test_deepseek import BEARER, USAGE, settings

    seen = []
    def model(request):
        messages = json.loads(request.content)["messages"]
        seen.append(messages)
        answer = ('{"intent":"general_chat","confidence":1}' if "AUST_INTENT_V1" in messages[0]["content"]
                  else "这是合成回答")
        return httpx.Response(200,json={"choices":[{"message":{"content":answer}}],"usage":USAGE})

    def java(request):
        assert request.method == "GET"
        assert request.url.path in {"/api/v1/auth/me", "/api/v1/memories"}
        return httpx.Response(200,json=[] if request.url.path.endswith("/memories") else {})

    app = create_app(settings(), java_transport=httpx.MockTransport(java), model_transport=httpx.MockTransport(model))
    with TestClient(app) as client:
        store = app.state.agent.conversations
        key = store.key(BEARER,"hint-http")
        save(store,key,note)
        for _ in range(17):
            save(store,key,"讲个例子")
        res = client.post(API,headers={"Authorization":BEARER},
                          json={"session_id":"hint-http","question":query})
        assert res.json()["outcome"]=="CHAT"
    assert len(seen)==2
    for messages in seen:
        payload = json.dumps(messages,ensure_ascii=False)
        assert expected in payload and INDEX not in payload
        assert all(expected not in m["content"] for m in messages if "已验证实体" in m["content"])


def test_questions_and_negation_do_not_cancel_or_replace():
    groups = {}
    update(groups, "读书会的集合时间为12:00。")
    for text in ("读书会没有取消。", "读书会的集合时间为13:00？", "如果读书会取消了。"):
        update(groups, text)
    assert retrieve(groups[INDEX],"读书会几点？")[0]["value"]=="12:00"
