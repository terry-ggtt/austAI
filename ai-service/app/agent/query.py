"""Deterministic interpretation of public notice queries."""
import calendar
import re
import unicodedata
from datetime import date, datetime, timedelta
from typing import Literal

from pydantic import BaseModel

from app.schemas import College, Scan

RECENT_DAYS = 14
ALIASES = {
    "计算机科学与工程学院": ("计算机学院", "计科院", "计院", "计算机系"),
    "电气与信息工程学院": ("电气学院", "电信学院", "电气信息学院"),
    "人工智能学院": ("AI学院", "人工智能院", "智院"),
    "材料科学与工程学院": ("材料学院", "材料系"),
}
TOPICS = (
    (("竞赛", "比赛", "大赛"), ("竞赛", "比赛", "大赛")),
    (("奖学金", "评奖"), ("奖学金", "评奖")),
    (("招聘", "就业"), ("招聘", "就业")),
    (("转专业",), ("转专业",)),
    (("讲座", "论坛"), ("讲座", "论坛")),
    (("答辩",), ("答辩",)),
    (("研究生",), ("研究生",)),
)
DATE_PATTERN = r"(\d{4})(?:年|[-/.])(\d{1,2})(?:月|[-/.])(\d{1,2})(?:日|号)?"
REGISTRATION_TIME = r"报名(?:起止)?时间\s*(?:为|是)?\s*[:：]?\s*"
REGISTRATION_WINDOW = re.compile(REGISTRATION_TIME + DATE_PATTERN
    + r"(?:\s*\d{1,2}(?:[:：]\d{2}|时(?:\d{1,2}分)?))?\s*(?:至|到|[-—–~～])\s*" + DATE_PATTERN)
RELATIVE = r"(?:最近|近|过去|前)([\d零一二两三四五六七八九十百]+)(?:个)?(天|日|周|星期|月|年)"
DETAIL_ID = r"(?i)(?:公告|通知)?\s*(?:ID|编号|详情\s*#?)\s*[：:#＃=]?\s*([+-]?\d+[a-z0-9.]*)(?![a-z0-9])"
ALL = r"全校|所有学院|各个学院|各学院|每个学院"


class QueryIssue(Exception):
    """A safe clarification reason originating in local parsing or college resolution."""

    def __init__(self, code: str, message: str, *, bad_request: bool = False):
        """Keep a user-facing message and whether the API should return 422."""
        super().__init__(message)
        self.code = code
        self.message = message
        self.bad_request = bad_request


class Plan(BaseModel):
    kind: Literal["SEARCH", "DETAIL"]
    notice_id: int | None = None
    start: date | None = None
    end: date | None = None
    scan: Scan = "FULL"
    keywords: tuple[str, ...] = ()
    priority: bool = False
    want_details: bool = False


def upcoming_registrations(question: str) -> bool:
    """Identify time-sensitive campus signup questions eligible for notice-body search."""
    return bool(re.search(r"即将.{0,5}截止|快.{0,4}截止|还来得及报名|仍可报名", question)
                and not re.search(r"二课|第二课堂", question))


def declared_registration_deadline(content: str | None) -> date | None:
    """Read an unambiguous, explicitly dated signup deadline from official prose.

    Args:
        content: Stored official article body, if collected.
    Returns:
        A single year-bearing signup deadline, or None for missing or conflicting evidence.
    """
    if not content:
        return None
    dates = set()
    before = r"(?:报名(?:时间)?(?:截止(?:时间|日期)?(?:为|至|到)?|截至|最迟于))\s*[:：]?\s*"
    clock = r"(?:\s*(?:\d{1,2}[:：]\d{2}|\d{1,2}时(?:\d{1,2}分)?))?\s*"
    patterns = (before + DATE_PATTERN, r"(?:请于|须于|应于)\s*" + DATE_PATTERN + clock + r"前.{0,18}报名",
                r"报名(?:时间)?(?:于|至|到)\s*" + DATE_PATTERN + clock + r"(?:截止|结束)",
                REGISTRATION_TIME + r"(?:即日起\s*)?(?:至|截至|截止(?:至|到)?)\s*" + DATE_PATTERN,
                DATE_PATTERN + clock + r"前[^。！？；]{0,55}?(?:完成报名|提交报名|报送参赛报名表|将.{0,20}?参赛报名表)")
    for sentence in re.split(r"[。！？；\n]", content):
        for match in REGISTRATION_WINDOW.finditer(sentence):
            try:
                lower, upper = date(*map(int, match.groups()[:3])), date(*map(int, match.groups()[3:]))
                if lower <= upper:
                    dates.add(upper)
            except ValueError:
                continue
        for pattern in patterns:
            for match in re.finditer(pattern, sentence):
                try:
                    dates.add(date(*map(int, match.groups())))
                except ValueError:
                    continue
    return next(iter(dates)) if len(dates) == 1 else None


def declared_registration_start(content: str) -> date | None:
    """Read a unique explicit registration start for an official date range."""
    starts = set()
    matches = [m.groups()[:3] for m in REGISTRATION_WINDOW.finditer(content)]
    matches += [m.groups() for m in re.finditer(r"报名(?:开始(?:时间)?(?:为|是)?|(?:时间)?自)\s*[:：]?\s*" + DATE_PATTERN, content)]
    for parts in matches:
        try:
            starts.add(date(*map(int, parts)))
        except ValueError:
            continue
    return next(iter(starts)) if len(starts) == 1 else None


def declared_deadline_clock(content: str | None, day: date) -> datetime | None:
    """Return an explicitly stated clock on the verified deadline, leaving day-only deadlines un-timed."""
    if not content:
        return None
    clocks = set()
    for sentence in re.split(r"[。！？；\n]", content):
        if declared_registration_deadline(sentence) != day:
            continue
        for match in re.finditer(DATE_PATTERN + r"\s*(\d{1,2})(?::|：|时)(\d{1,2})?(?:分)?", sentence):
            try:
                if date(*map(int, match.groups()[:3])) == day:
                    clocks.add(datetime(day.year, day.month, day.day, int(match[4]), int(match[5] or "0")))
            except ValueError:
                continue
    return next(iter(clocks)) if len(clocks) == 1 else None


def compact(text: str) -> str:
    """Normalize lookup text without mutating the original question or API facts."""
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", text).casefold())


def chinese_number(value: str) -> int:
    """Decode Arabic numerals or common Chinese counts up to 999."""
    if value.isascii() and value.isdigit():
        return int(value)
    digits = {key: count for count, key in enumerate("零一二三四五六七八九")}
    digits["两"] = 2
    total = current = 0
    for char in value:
        if char in digits:
            current = digits[char]
        elif char in ("十", "百"):
            total += (current or 1) * (10 if char == "十" else 100)
            current = 0
        else:
            raise ValueError("Unsupported count")
    return total + current


def months_before(day: date, months: int) -> date:
    """Shift day back by calendar months, clipping to the last valid day."""
    year, zero_month = divmod(day.year * 12 + day.month - 1 - months, 12)
    month = zero_month + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def date_range(question: str, today: date) -> tuple[date, date]:
    """Convert an inclusive date or Chinese relative interval using injected today."""
    dates = list(re.finditer(DATE_PATTERN, question))
    relative = re.findall(RELATIVE, question)
    try:
        if len(dates) > 2 or dates and relative or len(relative) > 1:
            raise ValueError("Ambiguous time range")
        if dates:
            start, end = [date(*map(int, match.groups())) for match in (dates[0], dates[-1])]
            if len(dates) == 1 and re.search(r"以后|之后|以来|起", question[dates[0].end():]):
                end = today
            if len(dates) == 1 and re.search(r"以前|之前", question[dates[0].end():]):
                raise ValueError("Missing start date")
            if start > end:
                raise ValueError("Reversed date range")
            return start, end
        if relative:
            quantity, unit = relative[0]
            count = chinese_number(quantity)
            if not 1 <= count <= 366:
                raise ValueError("Unsupported time span")
            if unit in ("月", "年"):
                return months_before(today, count * (12 if unit == "年" else 1)), today
            days = count * (7 if unit in ("周", "星期") else 1)
            return today - timedelta(days=days - 1), today
        monday = today - timedelta(days=today.weekday())
        if re.search(r"上周|上个星期|上星期", question):
            return monday - timedelta(days=7), monday - timedelta(days=1)
        if re.search(r"本周|这周|这一周|这星期|本星期", question):
            return monday, today
        month_start = today.replace(day=1)
        if "上月" in question or "上个月" in question:
            return months_before(month_start, 1), month_start - timedelta(days=1)
        if "本月" in question or "这个月" in question:
            return month_start, today
        if "去年" in question:
            return date(today.year - 1, 1, 1), date(today.year - 1, 12, 31)
        if "今年" in question or "本年" in question:
            return date(today.year, 1, 1), today
        if "昨天" in question:
            yesterday = today - timedelta(days=1)
            return yesterday, yesterday
        if "今天" in question:
            return today, today
        if re.search(r"\d{4}年|\d{4}[-/]\d|\d{1,2}月\d{1,2}[日号]", question):
            raise ValueError("Incomplete date")
        return today - timedelta(days=29), today
    except (ValueError, OverflowError) as exc:
        raise QueryIssue("INVALID_DATE_RANGE", "请提供有效的日期范围，例如 2026-11-01 到 2026-11-15，或最近两周。",
                         bad_request=True) from exc


def keywords_for(question: str) -> tuple[str, ...]:
    """Extract a literal or one approved topic expansion for Java title matching."""
    literal = re.search(r"[「“\"]([^」”\"]{1,40})[」”\"]|(?:关键词\s*[:：=]\s*)([^\s，。！？?]{1,40})",
                        question)
    if literal:
        return ((literal[1] or literal[2]).strip(),) if (literal[1] or literal[2]).strip() else ()
    focused = re.search(r"(?:关注|关心|涉及|关于)\s*([^，。！？?]{1,26}?)(?:\s*(?:的|相关的?)?(?:公告|通知)|[，。！？?]|$)",
                        question)
    if focused and focused[1].strip() not in ("的", "什么", "哪些", "内容", "要点"):
        term = focused[1].strip()
        for names, search in TOPICS:
            if term in names:
                return search
        return (term,)
    matches = [search for names, search in TOPICS if any(name in question for name in names)]
    if len(matches) > 1:
        raise QueryIssue("AMBIGUOUS_TOPIC", "检测到多个关注主题，请指定一个关键词，或用引号标出要检索的完整词组。")
    return matches[0] if matches else ()


def parse(question: str, today: date, *, competition: bool = False) -> Plan:
    """Build a bounded search/detail plan from the question and its local calendar date."""
    query = unicodedata.normalize("NFKC", question)
    detail_match = re.search(DETAIL_ID, query)
    if detail_match or re.search(r"(?i)(?:公告|通知)\s*(?:ID|编号)", query):
        if not detail_match or not detail_match[1].isascii() or not detail_match[1].isdigit() or len(detail_match[1]) > 19:
            raise QueryIssue("INVALID_NOTICE_ID", "公告 ID 必须是正整数，例如「公告 ID 123」。", bad_request=True)
        notice_id = int(detail_match[1])
        if not 1 <= notice_id <= 2**63 - 1:
            raise QueryIssue("INVALID_NOTICE_ID", "公告 ID 超出有效范围。", bad_request=True)
        return Plan(kind="DETAIL", notice_id=notice_id)
    if not competition and not re.search(r"公告|通知|公示|竞赛|比赛|大赛|招聘|选拔|讲座|论坛|答辩", query) and not upcoming_registrations(query):
        raise QueryIssue("UNSUPPORTED_QUESTION", "请说明你想查哪所学院的公告、时间范围或公告 ID。")
    start, end = date_range(query, today)
    scan: Scan = "RECENT" if 0 <= (today - end).days and start >= today - timedelta(days=RECENT_DAYS - 1) else "FULL"
    return Plan(kind="SEARCH", start=start, end=end, scan=scan, keywords=() if competition else keywords_for(query),
                priority=bool(re.search(r"重要|值得关注|优先关注|重点关注", query)),
                want_details=bool(re.search(r"正文|附件|具体内容|截止|报名事项", query)))


def resolve(question: str, colleges: list[College]) -> College | None:
    """Resolve the longest verified display-name or alias match; clarify genuine ambiguity."""
    q = compact(question)
    matches = []
    for college in colleges:
        names = [college.name, college.short_name, *college.aliases, *ALIASES.get(college.name, ())]
        for name in set(compact(n) for n in names if n):
            if name:
                matches.extend((m.start(), m.end(), college) for m in re.finditer(re.escape(name), q))
    college_by_id = {
        college.id: college for start, end, college in matches
        if not any(left <= start and right >= end and right - left > end - start for left, right, _ in matches)
    }
    if len(college_by_id) > 1 or college_by_id and re.search(ALL, q):
        choices = "、".join(c.name for c in college_by_id.values())
        raise QueryIssue("AMBIGUOUS_COLLEGE", f"请确认查询范围。识别到的学院有 {choices}。也可以单独指定全校范围。")
    if college_by_id:
        return next(iter(college_by_id.values()))
    if "学院" in q and not re.search(ALL, q):
        raise QueryIssue("UNKNOWN_COLLEGE", "未能从学校学院目录确定你指的是哪所学院，请提供学院全称。")
    return None
