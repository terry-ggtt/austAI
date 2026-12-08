"""Resolve explicit activity domains before a model can select a tool."""
import re
from dataclasses import dataclass

from app.agent.intent import Intent

COMPETITION = r"竞赛|比赛|大赛|赛事|挑战赛|锦标赛"
SECOND = r"二课|第二课堂|学时"
QUERY = r"最近|近期|最新|有什么|有哪些|有没有|有啥|看看|查|推荐|查看|列出|告诉我|想找|能参加|能报名|可以赚"
SPLIT = r"[，,、；;。！？?!]|同时|顺便|以及|另外|或者|还有|(?:和|与|跟)(?=近期|最近|二课|第二课堂|竞赛|比赛|课表|今天|明天)"
MEMORY = r"记住|记忆|清空偏好|以后优先|以后推荐"


@dataclass(frozen=True)
class ActivityIntent:
    intent: Intent
    question: str
    mode: str = "ELIGIBLE"
    competition_only: bool = False


def subject(question: str) -> str | None:
    """Return an explicit contest subject, excluding timing, school and generic modifiers."""
    text = re.split(r"二课平台(?:上|里|中)?(?:的)?|第二课堂(?:平台)?(?:上|里|中)?(?:的)?", question)[-1]
    match = re.search(r"(?:有(?:哪些|什么|没有)?|查(?:一下)?|找(?:一下)?|看看|推荐)\s*(.{1,24}?)(?:相关(?:的)?|方面(?:的)?|类|的)?(?:" + COMPETITION + ")", text)
    if not match:
        return None
    value = re.sub(r"^(?:最近|近期|学校|校内|校级|关于|关于学校|能报名的)+", "", match[1]).strip(" 的")
    return value if value and not re.search(r"公告|学院|二课|第二课堂|报名|什么|哪些|没有|活动|创新创业|学科", value) else None


def activity_topic(part: str) -> str | None:
    """Extract the remaining topic after removing request syntax and independent filters from part."""
    text = re.sub(r"(?:淮南|合肥)(?:校区)?|(?:这|本|下)周|(?:最近|近期|最新)|[0-9]+学时|(?:不要|不看|排除)线上|只看线下", "", part)
    text = re.sub(r"(?:二课|第二课堂)(?:平台)?|(?:仅|只)?(?:看)?(?:我|本人)?(?:能|可(?:以)?)报名的?", "", text)
    text = re.sub(r"^(?:(?:请|帮我|看看|查看|查一下|查询|找点|想参加|想找|找|查|有没有|有哪些|有什么|和|关于|的)\s*)+", "", text)
    text = re.sub(r"(?:有关|相关)?的?(?:活动)?[？?。 ]*$", "", text).strip(" 的")
    return text if text and len(text) <= 80 and not re.search(r"参加|报名|活动|分类|推荐|所有|全部|时间|周末|今天|明天|下午|线上|线下|哪些|什么|学时|竞赛", text) else None


def classify_activity(question: str) -> tuple[list[ActivityIntent], bool]:
    """Return explicitly assigned domains and whether they account for the whole request."""
    if re.search(MEMORY, question):
        return [], False
    if re.search(r"(?:没(?:有)?课|无课|空闲).{0,24}(?:二课|第二课堂|学时)", question):
        return [], False
    parts = [part.strip(" ？?！!") for part in re.split(SPLIT, question) if part.strip(" ？?！!")]
    known = []
    unknown = False
    for part in parts:
        if re.fullmatch(r"请帮我|帮我|谢谢|麻烦|谢谢你|分别查一下|第\s*[1-9][0-9]?\s*页", part):
            continue
        if re.search(r"(?:不用|不要|别|不想|无需|不必)(?:再|帮我)?(?:查|看|找).{0,8}(?:二课|活动|竞赛|比赛|大赛|学时)", part):
            continue
        second = bool(re.search(SECOND, part))
        competition = bool(re.search(COMPETITION, part))
        second_competition = competition and bool(re.search(
            r"(?:二课|第二课堂)(?:平台)?(?:上|里|中|内)?(?:的)?.{0,14}(?:" + COMPETITION + ")", part))
        if (re.search(r"我的(?:二课|第二课堂).{0,12}(?:报名|记录)|(?:我的|我(?:已经|之前|曾经)?(?:已)?)(?:二课|第二课堂)?(?:报名记录|参与记录|已报名|参加过|参加了)|已报名(?:的)?(?:二课|第二课堂|活动)|报名记录|已参加(?:的)?活动|我的二课$", part)
                or re.search(r"(?:取消|退掉|退出).{0,12}(?:二课|第二课堂).{0,8}(?:报名|活动)?|(?:二课|第二课堂).{0,12}(?:取消报名|退掉|退出)", part) and not re.search(r"怎么|如何|规则", part)) and not re.search(r"成绩单|成绩|学分|详情", part):
            known.append(ActivityIntent(Intent.enrollment_query, part))
        elif re.search(r"^(?:请|帮我|帮忙|我想|我要|给我|能否|可以|现在|立即|确认|一下|\s)*报名", part) and not re.search(r"怎么|如何|什么时候|哪些|什么|记录|通知|截止|竞赛|比赛|大赛", part):
            known.append(ActivityIntent(Intent.second_class_enroll, part))
        elif second and re.search(r"我的.{0,8}(?:学时|学分|成绩单)|(?:学时|学分).{0,8}(?:多少|查询|累计)|(?:查|看).{0,8}(?:学时|学分|成绩单)", part):
            known.append(ActivityIntent(Intent.activity_credit_query, part))
        elif re.search(r"有(?:什么|哪些|没有).{0,6}(?:我|本人)?(?:能|可(?:以)?).{0,3}(?:参加|报名).{0,6}活动", part):
            known.append(ActivityIntent(Intent.eligible_activity_query, part))
        elif re.search(r"怎么|如何|规则|是什么|详情|地点|在哪里|未读|成绩单|学分|活动编号|活动\s*ID", part, re.I):
            unknown |= bool(part)
        elif (not competition and re.search(r"(?:有没有|找点|最近|想参加|有关|相关).*(?:活动|训练|志愿服务)", part)
              and activity_topic(part)) or second and (not competition or second_competition) and (
                re.search(QUERY, part) or len(parts) > 1 or re.search(r"二课(?:的)?活动|第二课堂(?:的)?活动", part)):
            mode = ("EXCLUDED" if re.search(r"不能(?:参加|报名)|不可报名|不符合", part)
                    else "ALL" if re.search(r"所有|全部|不筛选|不限制", part) else "ELIGIBLE")
            known.append(ActivityIntent(Intent.second_class_query, part, mode, second_competition))
        elif competition and (re.search(QUERY, part) or len(parts) > 1) and (
                not re.search(r"公告|通知|公示", part) or re.search(r"有什么|有哪些|有没有|推荐", part)):
            known.append(ActivityIntent(Intent.competition_query, part))
        else:
            unknown = True
    return known, bool(known) and not unknown
