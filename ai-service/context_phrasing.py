"""Exploratory phrasing probes, separate from the pre-registered 100 cases."""
from app.agent.conversation import Conversations, ChatResponse, model_context, chat_messages

EXAMPLES = [
    ("晚上的读书会，咱们七点半在北门碰头。","读书会在哪集合？","北门"),
    ("读书会的集合地点改为图书馆南门。","读书会在哪？","图书馆南门"),
    ("比赛报名最晚到星期四中午。","比赛什么时候截止？","星期四中午"),
    ("数学建模报名截止时间为周六18:00。","数学建模几点截止？","周六18:00"),
    ("咱们这次抽到了B组，编号是M729。","我们是几号？","M729"),
    ("本次小组编号为Q702。","上次的分组编号是什么？","Q702"),
    ("计算机网络实验调整至周五上午8点，地点改为明理楼A301。","计算机网络实验在哪？","明理楼A301"),
    ("体育课这周挪到东操场啦。","体育课在哪？","东操场"),
    ("志愿服务的活动代码是V901。","志愿服务的活动编号是什么？","V901"),
    ("班长说十点一刻到校门口等车。","班长说几点等车？","十点一刻"),
]

for slot in (1, 9):
    hits = []
    for i,(note,query,expected) in enumerate(EXAMPLES):
        store = Conversations()
        key = store.key("synthetic","case")
        for j in range(20):
            q = "请帮忙整理材料。" if j!=slot else "例行说明。"*55+note
            res=ChatResponse.model_construct(answer="好",outcome="CHAT",request_id=str(j),coverage=None)
            store.save(key,res,question=q,public=False)
        rows=chat_messages(model_context(store.get(key),query))
        if any(expected in r["user"] for r in rows):
            hits.append(i+1)
    print(slot+1,len(hits),hits)
