"""Organizer sites verified 2026-12-04. Aliases identify competitions, never arbitrary URLs."""
import re

SITES = (
    ("全国大学生数学建模竞赛", ("全国大学生数学建模", "国赛", "高教社杯", "cumcm"), "https://www.mcm.edu.cn/"),
    ("美国大学生数学建模竞赛 MCM/ICM", ("美赛", "美国大学生数学建模", "mcm/icm"), "https://www.contest.comap.com/undergraduate/contests/"),
    ("挑战杯", ("挑战杯",), "https://www.tiaozhanbei.net/"),
    ("蓝桥杯大赛", ("蓝桥杯",), "https://dasai.lanqiao.cn/"),
)


def competition_sites(question):
    """Return known organizer records named by question, including ambiguous modeling candidates."""
    exact = [entry for entry in SITES if any(alias in question.lower() for alias in entry[1])]
    return exact or (list(SITES[:2]) if re.search(r"数模|数学建模", question) else [])

REGISTRATION = {"美国大学生数学建模竞赛 MCM/ICM": "https://www.contest.comap.com/undergraduate/contests/mcm/register.php"}

PROFILE_TOPICS = {
    SITES[0][0]: ("数学", "统计", "数据", "建模", "运筹"),
    SITES[1][0]: ("数学", "统计", "数据", "建模", "运筹"),
    SITES[2][0]: ("创业", "创新", "科研"),
    SITES[3][0]: ("计算机", "信息安全", "软件", "编程", "算法", "电子"),
}


def personal_competition_request(question: str) -> bool:
    """Recognize personal discovery while keeping specific rules, links and separate requests independent."""
    if (re.search(r"二课|第二课堂|顺便|同时|另外|[；;]|(?:相关|有关)的活动", question)
            or re.match(r"^(?:请|你|帮我)?(?:以后|今后|从现在起|记住|记下|保存)", question)
            or competition_sites(question)):
        return False
    return bool(re.search(r"(?:我(?:能|可以|适合|想)(?:参加|报名)|(?:给我|为我|适合我).{0,6}推荐).{0,18}(?:竞赛|比赛|大赛|赛事)"
                          r"|(?:有)?什么(?:竞赛|比赛|大赛|赛事).{0,10}(?:适合我|我能参加)", question))


def ranked_competition_sites(profile_terms: list[str]):
    """Rank known organizers by topical affinity. Ranking supplies no eligibility determination."""
    def affinity(entry):
        topics = PROFILE_TOPICS[entry[0]]
        return sum(any(topic in text for text in profile_terms) for topic in topics)

    ranked = sorted(SITES, key=affinity, reverse=True)
    return [(entry[0], entry[2], affinity(entry) > 0) for entry in ranked]


def competition_action(question):
    """Resolve the requested organizer service independently of a contest's display name."""
    if not competition_sites(question) and not re.search(r"竞赛|比赛|大赛|赛事", question):
        return None
    if re.search(r"(?:学校|校内|校级|校方).*(?:通知|公告|发文|发布)", question) and not re.search(r"不是学校|不要校内", question):
        return "campus_notice"
    if re.search(r"官网|官方网站|官方主页", question):
        return "website"
    if re.search(r"什么时候|时间|赛程|几月|几号|哪天|截止", question):
        return "schedule"
    if re.search(r"报名入口|在哪.{0,2}报名|报名方式|如何报名|怎么报名", question):
        return "registration"
    if re.search(r"章程|规则|参赛要求", question):
        return "rules"
    if re.search(r"准备|备赛|备战|练习", question):
        return "preparation"
    if re.search(r"有哪些|有什么|有没有|还有哪些|推荐", question):
        return "discovery"
    return "general" if re.search(r"是什么|什么意思|介绍", question) else None
