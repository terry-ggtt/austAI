"""Student-facing names and registered official announcement columns."""
import re

from app.schemas import PublicSource


DEPARTMENTS = (
    (r"体育部|体育教学部|体测|体质测试|体育健康测试|校园健康跑",
     "体育部", (
         ("aust_sports_open", "https://tyb.aust.edu.cn/bwgk.htm", "部务公开"),
         ("aust_sports_events", "https://tyb.aust.edu.cn/sskb.htm", "赛事快报"),
         ("aust_sports_testing", "https://tyb.aust.edu.cn/tyjkcs.htm", "体育健康测试"),
     )),
    (r"研究生院|研究生学院|研工部|研究生培养|学位办|研究生.{0,6}答辩",
     "研究生院", (
         ("aust_grad_notices", "https://yjsc.aust.edu.cn/tzgg.htm", "通知公告"),
         ("aust_grad_training", "https://yjsc.aust.edu.cn/pygz/pygg.htm", "培养公告"),
     )),
    (r"学生工作处|学生处|学工处|学工部", "学生工作处", (
        ("aust_student_affairs", "https://xsc.aust.edu.cn/tzgg.htm", "通知公告"),
    )),
    (r"校团委|安理工青年", "校团委", (
        ("aust_youth_notices", "https://youth.aust.edu.cn/index/tzgg.htm", "通知公告"),
    )),
    (r"总务部|后勤处|后勤部", "总务部", (
        ("aust_logistics_notices", "https://zwb.aust.edu.cn/tzgg.htm", "通知公告"),
    )),
)


def department_scope(question: str) -> dict[str, PublicSource]:
    """Return the registered columns for departments explicitly named in an announcement question."""
    if not re.search(r"通知|公告|公示|最近|近期|发布了|有什么|答辩", question):
        return {}
    columns = {}
    for pattern, name, sources in DEPARTMENTS:
        if re.search(pattern, question):
            for code, url, column in sources:
                columns[code] = PublicSource(kind="OFFICIAL_WEB", title=f"{name} · {column}", url=url)
    if "aust_sports_testing" in columns and re.search(r"体测|健康跑|体质测试|体育健康测试", question):
        columns.pop("aust_sports_open")
        columns.pop("aust_sports_events")
    if "aust_grad_training" in columns and re.search(r"培养公告|培养工作", question):
        columns.pop("aust_grad_notices")
    return columns
