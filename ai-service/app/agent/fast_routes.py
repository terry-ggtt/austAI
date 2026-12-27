"""Local plans for self-contained questions. Ambiguous requests stay on the model path."""
import re
from datetime import date, datetime, time, timedelta
from typing import TypedDict

from app.agent import academic_dates, academic_reads
from app.agent.app_guidance import NO_LEAVE
from app.agent.query import chinese_number
from app.agent.services import SHANGHAI
from app.agent.tool_registry import Dates, Empty


_PREFIX = r"(?:请问|请帮我|请|帮我|给我|我想)?(?:查查|查询|查看|看看|看下|查|看)?(?:一下)?(?:我(?:的)?)?"
_END = r"[？?。！!]*"
_DAY = rf"(?P<day>{academic_dates.SPAN.pattern})"
_PERIOD = r"(?P<period>上午|早上|下午|晚上|晚间)?"
_SCHEDULE = re.compile(
    _PREFIX + _DAY + _PERIOD + r"(?:我(?:的)?)?"
    r"(?:(?:的)?(?:课表|课程表|课程安排)|有(?:哪些|什么|啥|几节)课(?:程)?|上(?:什么|啥)课|有没有课|有课(?:吗|没|不))"
    r"(?:啊|呀|呢|嘛)?" + _END
)
# A date changes the data source. An ordinal without a date refers to the visible list.
_ORDINAL = r"第(?P<number>[1-9]\d?|十[一二三四五六七八九]?|[一二三四五六七八九两])(?P<unit>节|门|个)"
_DETAIL = r"(?:课|课程)?(?:呢|的?详情|在哪(?:里|儿)?(?:上课?|上)?|哪里上课?|几点(?:开始|上课?)?|什么时候(?:上课?)?|上什么|是啥|是什么)?"
_DATED = re.compile(r"(?:那|换成|改成|改为)?" + _PREFIX + rf"(?P<day>{academic_dates.DAY.pattern})"
                    + _PERIOD + r"的?" + _ORDINAL + r"[,，]?" + _DETAIL + _END)
_POINTED = re.compile(r"(?:那|看下|看看|帮我看下)?(?P<reverse>倒数)?" + _ORDINAL + _DETAIL + _END)
_LAST = re.compile(r"(?:那|看下|看看)?最后一(?:个|门|节)" + _DETAIL + _END)
_ONLY_PERIOD = re.compile(r"(?:那|只看|换成|改成|改为)?(上午|早上|下午|晚上|晚间)的?呢?" + _END)
_CONTINUED = re.compile(r"(?:那|换成|改成|改为|不对[,，]?说错了[,，]?是)?" + _DAY + _PERIOD + r"(?:呢|呐)?" + _END)
_NAMED = re.compile(_PREFIX + _DAY + _PERIOD + r"(?:我)?(?:有|上)(?P<name>[\w+#·]{2,30}?)"
                    r"(?:课)?(?:吗|没|不)(?:[,，]只告诉我时间地点)?" + _END)
_PERIOD_NAMES = {"上午": "morning", "早上": "morning", "下午": "afternoon", "晚上": "evening", "晚间": "evening"}
_EARLY = re.compile(_PREFIX + rf"(?P<day>{academic_dates.DAY.pattern}|明儿|今儿)(?:我)?(?:有|有没有)?早[八8](?:有啥|有什么课|上什么课|吗|没|有课吗|有课没)?" + _END)
_WEEKDAY_RANGE = re.compile(
    _PREFIX + rf"(?P<begin>{academic_dates.WEEK}[一二三四五六日天])(?:到|至|[-~～])"
    r"(?:周|星期|礼拜)(?P<last>[一二三四五六日天])(?:我)?(?:都)?(?:上啥课|上什么课|有什么课|有哪些课|的?课表)" + _END
)
_NEXT = re.compile(_PREFIX + r"下一节课(?:是什么|上什么|在哪(?:里|儿)?|几点(?:开始)?|什么时候(?:开始)?)?" + _END)
_STUDY = re.compile(
    r"(?:请|帮我)?(?:解释|讲解|介绍|讲讲|科普)(?:一下)?"
    r"(?:Python|Java(?:Script)?|TypeScript|C\+\+|Go|Rust|SQL|Redis|LangGraph|RAG|LLM|HTTP|TCP|Docker)"
    r"(?:的)?(?:[a-z0-9_+#.-]{1,32}|接口|迭代器|生成器|装饰器|语法|函数|类|继承|多态|泛型|"
    r"原理|用法|线程池|多线程|协程|异步|锁|事务|索引|缓存|垃圾回收|工作流程|架构)?" + _END, re.I
)


def _date_call(match: re.Match, now: datetime) -> tuple[str, Empty]:
    first, last = academic_dates.dates(match["day"], now.astimezone(SHANGHAI).date())
    period = _PERIOD_NAMES.get(match["period"])
    if match["day"] == "今天" and not period:
        return "get_today_courses", Empty()
    return "get_courses_by_date", Dates(start=first, end=last if last != first else None, period=period)


def schedule_call(question: str, now: datetime) -> tuple[str, Empty] | None:
    """Only unfiltered, standalone reads are eligible for this shortcut."""
    text = re.sub(r"\s+", "", question)
    if negated := NO_LEAVE.match(text):
        text = text[negated.end():].lstrip("，,。；;")
    if match := _EARLY.fullmatch(text):
        token = match["day"].replace("儿", "天")
        day, _ = academic_dates.dates(token, now.astimezone(SHANGHAI).date())
        return "get_courses_by_date", Dates(start=day, from_time=time(8), to_time=time(9))
    if match := _WEEKDAY_RANGE.fullmatch(text):
        first, _ = academic_dates.dates(match["begin"], now.astimezone(SHANGHAI).date())
        weekday = "一二三四五六日".index(match["last"].replace("天", "日"))
        last = first + timedelta(days=(weekday - first.weekday()) % 7)
        return "get_courses_by_date", Dates(start=first, end=last)
    if _NEXT.fullmatch(text):
        return "get_next_course", Empty()
    if match := _SCHEDULE.fullmatch(text):
        return _date_call(match, now)
    return None


class CourseSelector(TypedDict, total=False):
    name: str
    index: int
    by_unit: bool


def schedule_selection(question: str, now: datetime, references: dict) -> tuple[tuple[str, Empty], CourseSelector] | None:
    """Return a verified read and optional selector, never an ID guessed by the model."""
    text = re.sub(r"\s+", "", question)
    if match := _DATED.fullmatch(text):
        return _date_call(match, now), {"index": chinese_number(match["number"]), "by_unit": match["unit"] == "节"}
    if match := _NAMED.fullmatch(text):
        subject = match["name"]
        # Leave non-course questions (e.g. 有考试吗、有空教室吗) to their own domains.
        # A discipline suffix does not verify a course entity. Unknown names need planning.
        if any(subject.casefold() in aliases for aliases in academic_reads.ALIASES):
            return _date_call(match, now), {"name": subject}
    if references.get("REFERENCE_KIND") == "COURSE":
        span = references.get("COURSE_WINDOW")
        if span and (part := _ONLY_PERIOD.fullmatch(text)):
            first, last = (date.fromisoformat(day) for day in span)
            return ("get_courses_by_date", Dates(start=first, end=last, period=_PERIOD_NAMES[part[1]])), {}
        if match := _CONTINUED.fullmatch(text):
            return _date_call(match, now), {}
    return None


def course_ordinal(question: str, references: dict) -> int | None:
    text = re.sub(r"\s+", "", question)
    if references.get("REFERENCE_KIND") == "COURSE" and _LAST.fullmatch(text):
        return len(references.get("COURSE", []))
    match = _POINTED.fullmatch(text)
    if match and (match["unit"] != "个" or references.get("REFERENCE_KIND") == "COURSE"):
        position = chinese_number(match["number"])
        return len(references.get("COURSE", [])) + 1 - position if match["reverse"] else position
    return None


def standalone_chat(question: str) -> bool:
    """Only bypass classification for a complete greeting or a bounded technical explanation."""
    text = re.sub(r"\s+", "", question)
    return bool(re.fullmatch(r"(?:你好呀?|您好|嗨|哈喽|早上好|晚上好|hello|hi)" + _END, text, re.I)
                or _STUDY.fullmatch(text))
