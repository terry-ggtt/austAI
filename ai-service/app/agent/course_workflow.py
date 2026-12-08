"""Turns user-supplied arrangements into editable, short-lived, Java-checked course batches."""
import asyncio
import json
import re
from dataclasses import dataclass
from datetime import date, time, timedelta
from uuid import UUID, uuid4
import unicodedata

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, RootModel, ValidationError

from app.agent.query import chinese_number
from app.agent.services import Timetable, ToolError, window
from app.clients.model import ModelError
from app.schemas import CourseBatchDraft, CourseProposal, CourseTask, Recurrence

CN_NUM = r"[一二两三四五六七八九十]{1,3}"
ADD = re.compile(r"加课|(?:添加|新增|加一节|加一门|帮我加|补录|补一节|补一门|录入|录一门|录一节|记到|记进|加进|排进|塞一门|塞一节).{0,40}(?:课表|课程|课|实验)")
CONFIRM = re.compile(r"(?:请|那就|帮我|麻烦)?(?:确定(?:添加)?|确认(?:添加(?:刚才的课程|刚才的草稿)?)?|就这样添加|加课|加到课表|添加到课表|加入课表|添加全部|加吧|保存)[吧。！! ]*")
CANCEL = re.compile(r"(?:取消(?:草稿|加课|这次加课)|(?:不要|别|先不|暂时不|不用|不必)(?:再|帮我)?加课)[。！! ]*")
INHERIT = re.compile(r"(?:请|麻烦|再|帮我|给我|把这些|把这几门|把刚才的安排|\s)*(?:加课|添加(?:课程|到课表|这些课)|加入课表|重试加课)[。！!？?\s]*")
REVOKE = re.compile(
    r"(?:确认)?(?:撤销|删除|删掉|移除|清空)(?!草稿).{0,70}(?:刚才|上一条|所有|全部|同名|指定|批次|AI|智能助手|加课|课程|课|实验)|"
    r"(?:把|将).{1,65}(?:加课|课程|课|实验).{0,16}(?:都|全部)?(?:撤销|删除|删掉|移除)",
    re.I,
)
NEGATED = re.compile(r"(?:不要|(?<!识)别|不用|不想|无需|不必|暂停|取消)(?:再|帮我|给我|把它)?(?:加课|加到|添加|加入|新增|这次加课)")
WEEK = re.compile(r"(?:第\s*)?(\d{1,2}(?:\s*(?:周\s*)?[-–—~～至到、,，和及]\s*(?:第\s*)?\d{1,2})*)\s*周(?!次)")
WEEKDAY = re.compile(r"(?:周|星期|礼拜)\s*([一二三四五六日天1-7])")
SECTION = re.compile(r"第?\s*(\d{1,2})\s*(?:节?\s*(?:[-–—~～至到]|(?:\s*[、,，]\s*第?\s*\d{1,2}\s*)*[、,，])\s*第?\s*(\d{1,2})\s*)?节")
SHORTHAND_SECTION = re.compile(r"(?<![周期拜十0-9])(?:一上午|一下午|一中午|一晚上|一整天(?:\s*[（(]?不(?:包)?含?晚上[)）]?)?)")
SHORTHAND_UNITS = {"一上午": (1, 4), "一下午": (5, 8), "一中午": (3, 6), "一晚上": (9, 11)}
CLOCK = re.compile(r"(?:(上午|下午|晚上)\s*)?(\d{1,2})(?:\s*[:：](\d\d)|\s*点(?:(\d\d?)分|(半))?)?\s*"
                   r"[-–—~～至到]\s*(?:(上午|下午|晚上)\s*)?(\d{1,2})(?:\s*[:：](\d\d)|\s*点(?:(\d\d?)分|(半))?)")
DAY = re.compile(r"\d{4}-\d{2}-\d{2}|今天|明天|后天|[本这下]周[一二三四五六日天]")
ROOM = re.compile(
    r"(?<![a-zA-Z0-9])(?:[\u4e00-\u9fff]{1,12}(?:楼|馆|中心)\s*)?[A-Za-z]{1,4}[- ]?\d{2,5}[A-Za-z]?(?![a-zA-Z0-9])|"
    r"(?<![\d\-/])[\u4e00-\u9fff]{2,12}(?:楼|馆|中心)\s*\d{3,5}[A-Za-z]?(?![a-zA-Z0-9周节年月日点])|"
    r"(?:地点|教室|场地)\s*(?:[:：]|改成|改为|换成|换到|换为|在|为|是|\s)\s*([^，,；;。\s]{1,35})|"
    r"(?:在|去|到)\s*([\u4e00-\u9fffA-Za-z0-9_-]{2,24}(?:实验室|实验楼|实训室|机房|教室|报告厅|体育馆|训练中心|活动中心|教学楼|语音室|技术室))|"
    r"(?<![空找查哪])([\u4e00-\u9fff]{2,18}(?:实验室|实训室|机房|报告厅|技术室))",
    re.I,
)
INDEX = re.compile(r"第\s*([0-9]{1,2}|[一二两三四五六七八九十]{1,3})\s*(?:门|组|条)")
GROUP_NUMBER = r"[0-9]{1,2}|[一二两三四五六七八九十]{1,3}"
GROUPS = re.compile(rf"第\s*(?P<items>(?:{GROUP_NUMBER})(?:\s*(?:组|门|条)?\s*[、,和及至到–—-]"
                    rf"\s*第?\s*(?:{GROUP_NUMBER}))*)\s*(?:组|门|条)")
EDGE_GROUPS = re.compile(rf"(?P<edge>前|后|最后)\s*(?P<count>{GROUP_NUMBER})\s*(?:组|门)")
PARITY = re.compile(r"单(?:数)?周|双(?:数)?周|奇数周|偶数周")
PREVIEW = re.compile(r"重新预览|检查冲突|重试加课")
DRAFT_FIELD = (r"课程名称|课程名|课名|名称|课程(?=\s*(?:叫|是|为|改|设为|[:：=]))"
               r"|(?:上课)?(?:地点|教室|场地|日期|时间)|授课教师|教师|老师|周次|星期|(?:上课)?节次")
DRAFT_SCOPE = re.compile(r"^(?:全部|所有)(?:组|课程(?!\s*(?:名|叫|是|为|改|设为|[:：=]))|课(?![程名]))?|"
                         r"^(?:这几组|这几门|这几节课|这几次课|这些课|这些|每组|各组|统一|都)")
DRAFT_ASSIGN = re.compile(rf"^(?P<field>{DRAFT_FIELD})(?:\s*(?P<all>全都|都|统一|全部))?\s*"
                          r"(?P<verb>改成|改为|改到|修改为|换成|换到|设为|叫做|叫|是|为|在|[:：=])?\s*(?P<value>.*)$")
DRAFT_ACTION = re.compile(r"^(?:(?:修改|调整|补充)(?:一下)?|补填|补上|填上|改成|改为|改到|换成|换到|设为|改一下|改)")
DRAFT_REFERENCE = re.compile(r"^(?:(?:这份|这个|当前|刚才的|上次的)(?:加课)?草稿|加课草稿)\s*(?:[里内的]\s*)?")
ALTERNATE_WEEK = re.compile(r"(?:每)?隔(?:一)?周(?:上课)?")
QUERY = re.compile(r"^(?:请|帮我)?(?:查|问|解释|看看|看下|看一下|能不能|是否|怎么|如何|为什么|什么是|举例)"
                   r"|(?:吗|么|什么意思|是什么|怎么样|怎样|有哪些课|有什么课|有没有课|有课吗|没有课|有课呢|几点上课)[。！？?!\s]*$")
COURSE_NAME = re.compile(
    rf"(?:(?P<target>{INDEX.pattern})\s*[的：:]?\s*|"
    r"(?P<all>全部|这几组|所有组)(?:的)?\s*)?"
    r"(?:课程名称|课程名|课名|课程)\s*(?:叫|是|为|改[成为]|设为|[:：])\s*"
    r"[“「\"]?(?P<name>[^，,；;。！？!?\r\n“”「」\"]{1,200}?)[”」\"]?[。！!]?")
RESUME = re.compile(r"(?:继续|查看|恢复)(?:上次的?|刚才的?|当前的?|我的)?加课草稿[。！!？? ]*")
FIELD_LABELS = {"course_name": "课程名", "classroom": "地点", "weeks": "周次", "day_of_week": "星期",
                "time": "开始和结束时间（或节次）", "semester_id": "当前学期", "date": "日期",
                "start_section": "起始节次", "end_section": "结束节次", "start_time": "开始时间",
                "end_time": "结束时间", "course_type": "课程类型", "teacher": "教师"}
ERRORS = {
    "AUTH_REQUIRED": "请先在「我的」登录，再预览加课。",
    "SESSION_EXPIRED": "登录已失效，请重新登录后再提交课程信息。",
    "CURRENT_TERM_UNAVAILABLE": "当前学期校历未就绪。请到课表查看同步状态。",
    "DRAFT_TERM_CHANGED": "当前学期已变化。请核对周次，再重新预览。",
    "DATE_OUTSIDE_CURRENT_TERM": "有排课日期超出当前学期。请调整周次或日期。",
    "DUPLICATE_COURSE": "已有相同课程安排。请核对草稿并删除重复组。",
    "UNIT_TIMES_UNAVAILABLE": "学校节次时间暂无法核实。可以直接填写开始和结束时间。",
    "UPSTREAM_TIMEOUT": "核对课表超时，课程信息已保留。请点击重新预览。",
    "STORAGE_UNAVAILABLE": "课表数据库暂时不可用，课程信息已保留。请点击重新预览。",
}


class ActionAck(BaseModel):
    id: UUID


class BatchReceipt(ActionAck):
    semesterId: str
    courseIds: list[UUID]


class CourseTimingConflict(BaseModel):
    title: str
    date: date
    startTime: time
    endTime: time


class AssistantCourse(BaseModel):
    id: UUID
    batchId: UUID | None = None
    semesterId: str
    name: str
    source: str | None = None
    dates: list[date]
    location: str | None = None
    startTime: time | None = None
    endTime: time | None = None
    revokedAt: AwareDatetime | None = None
    recurrence: Recurrence | None = None
    scheduledDate: date | None = None
    conflicts: list[CourseTimingConflict] | None = None


class AssistantCourses(RootModel[list[AssistantCourse]]):
    pass


PATH = "academic/schedule/manual-courses"


def week_summary(course: AssistantCourse) -> str:
    """Return the verified teaching weeks for course, or its explicit occurrence dates."""
    rule = course.recurrence
    if rule is None:
        return "、".join(map(str, course.dates)) or (str(course.scheduledDate) if course.scheduledDate else "")
    if rule.weeks:
        return "第" + "、".join(map(str, rule.weeks)) + "周"
    return f"第{rule.firstWeek}–{rule.lastWeek}周" + {"ODD": "（单周）", "EVEN": "（双周）", "EVERY": ""}[rule.parity]


def course_brief(row: AssistantCourse) -> str:
    """Format a concise distinguishing label for one persisted AI course."""
    first_day = str(row.dates[0]) if row.dates else week_summary(row) or row.semesterId
    loc = f" {row.location}" if row.location else ""
    clock = f" {row.startTime.isoformat()[:5]}" if row.startTime else ""
    return f"{row.name}（{first_day}{clock}{loc}）"


class Term(BaseModel):
    id: str


class SyncState(BaseModel):
    term: Term | None


def _replace_cn_digits(span: str) -> str:
    """Convert Chinese number tokens inside a matched week/section/clock span into digits."""
    return re.sub(CN_NUM, lambda m: str(chinese_number(m[0])), span)


def normalize_schedule_numbers(text: str) -> str:
    """Convert Chinese numerals only inside schedule week, section, and clock expressions."""
    out = re.sub(
        r"(第?\s*)([一二三四五六七八九])([二三四五六七八九十])(\s*节)",
        lambda m: f"{m[1]}{chinese_number(m[2])}-{chinese_number(m[3])}{m[4]}",
        text,
    )
    out = re.sub(r"十一十二\s*节", "11-12节", out)
    out = re.sub(
        rf"(?<![隔每])(?:第\s*({CN_NUM}|\d{{1,2}})(?:\s*(?:周\s*)?[-–—~～至到、,，和及]\s*第?\s*(?:{CN_NUM}|\d{{1,2}}))*\s*周"
        rf"|(?:{CN_NUM}|\d{{1,2}})(?:\s*(?:周\s*)?[-–—~～至到、,，和及]\s*第?\s*(?:{CN_NUM}|\d{{1,2}}))+\s*周)(?!次|[一二三四五六日天])",
        lambda m: _replace_cn_digits(m[0]),
        out,
    )
    out = re.sub(
        rf"第?\s*(?:{CN_NUM}|\d{{1,2}})(?:\s*节?\s*[-–—~～至到、,，和及]\s*第?\s*(?:{CN_NUM}|\d{{1,2}}))*\s*节(?!课|目|日|奏|点)",
        lambda m: _replace_cn_digits(m[0]),
        out,
    )
    out = re.sub(rf"(?<![上下傍])晚(?=\s*(?:{CN_NUM}|\d{{1,2}})\s*[点:：])", "晚上", out)
    out = re.sub(rf"早(?:上)?(?=\s*(?:{CN_NUM}|\d{{1,2}})\s*[点:：])", "上午", out)
    out = re.sub(
        rf"({CN_NUM}|\d{{1,2}})\s*点(?:\s*(半)|\s*({CN_NUM}|\d{{1,2}})\s*分?)?",
        lambda m: (
            f"{chinese_number(m[1]) if not m[1].isdigit() else m[1]}点"
            + ("半" if m[2] else f"{chinese_number(m[3]) if not m[3].isdigit() else m[3]}分" if m[3] else "")
        ),
        out,
    )
    return out


def schedule_statement(question: str) -> bool:
    """Recognize a recurring arrangement or a one-off date with time and room evidence."""
    normalized = normalize_schedule_numbers(question)
    return bool(WEEK.search(normalized) and WEEKDAY.search(normalized)
                or DAY.search(normalized) and (CLOCK.search(normalized) or SECTION.search(normalized) or SHORTHAND_SECTION.search(normalized)) and ROOM.search(normalized))


@dataclass(frozen=True)
class DraftFollowUp:
    """Draft-directed text and group selection, with negative indices counted from the end."""

    text: str
    selection: tuple[int, ...]
    all_groups: bool
    delete: bool = False
    course_name: str | None = None
    missing_names_only: bool = False
    excluded_group: int | None = None
    expected_group_count: int | None = None


def _group_course_name(row) -> str:
    """Extract normalized course_name from either a dict snapshot or CourseProposal."""
    raw = row.get("course_name") if isinstance(row, dict) else getattr(row, "course_name", None)
    return unicodedata.normalize("NFKC", raw).strip() if isinstance(raw, str) and raw.strip() else ""


NAME_MISSING = re.compile(r"^(?:所有|全部)(?:还)?未(?:填写|填)(?:(?:课程)?名称)?的(?:课程|组)")
NAME_ALL = re.compile(r"^(?:全部|全都|所有(?:组|课程)|每组|各组|统一)")
NAME_COUNT = re.compile(rf"^这(?P<count>{GROUP_NUMBER})组")
NAME_EXCLUSION = re.compile(r"^除(?:了)?第\s*(?P<group>[^\s组，,。；;]{1,12})\s*组\s*(?:以外|之外|外)?\s*[,，]?\s*(?:其他|其余)组?")
NAME_VALUE = re.compile(r"^(?:(?:课程名称|课程名|课名|名称|课程)\s*)?(?:全都|都|统一)?\s*"
                        r"(?P<verb>命名为|命名成|叫做|叫|改成|改为|改名为|设为)\s*(?P<value>[^，,；;。！？!?\r\n]+)$")


def scoped_name_edit(text: str) -> DraftFollowUp | None:
    """Recognize a name assignment with an explicit target, independently of schedule extraction."""
    indices = ()
    exclude = count = None
    missing_names = bool(target := NAME_MISSING.match(text))
    all_groups = missing_names
    if not target and (target := NAME_EXCLUSION.match(text)):
        exclude = chinese_number(target["group"]) if re.fullmatch(GROUP_NUMBER, target["group"]) else 0
    if not target and (target := NAME_COUNT.match(text)):
        count = chinese_number(target["count"])
        all_groups = True
    if not target and (target := GROUPS.match(text)):
        items = target["items"]
        numbers = [chinese_number(value) for value in re.findall(GROUP_NUMBER, items)]
        if re.search(r"[至到–—-]", items):
            indices = tuple(range(numbers[0], numbers[-1] + 1)) if len(numbers) == 2 and 1 <= numbers[0] <= numbers[-1] <= 20 else (0,)
        else:
            indices = tuple(dict.fromkeys(numbers))
    if not target and (target := re.match(r"^最后一组", text)):
        indices = (-1,)
    if not target and (target := re.match(r"^第[^\s组，,。；;]{1,12}组", text)):
        # A malformed ordinal is still an explicit scope and must never fall back to all groups.
        indices = (0,)
    if not target and (target := NAME_ALL.match(text)):
        all_groups = True
    if not target:
        return None
    assignment = text[target.end():].lstrip(" 的：:，,")
    match = NAME_VALUE.fullmatch(assignment)
    if not match:
        return None
    name = match["value"].strip(" \t\"“”「」")
    explicit_name = bool(re.match(r"课程名称|课程名|课名|名称|课程", assignment) or match["verb"].startswith(("叫", "命名", "改名")))
    if not explicit_name:
        probe = normalize_schedule_numbers(name)
        if DRAFT_ASSIGN.match(name) or ROOM.fullmatch(probe) or any(selector.match(probe) for selector in (
                DAY, WEEK, WEEKDAY, SECTION, CLOCK, PARITY, SHORTHAND_SECTION, ALTERNATE_WEEK)) or name in {"上午", "下午", "晚上"}:
            return None
    return DraftFollowUp("课程名称", indices, all_groups, course_name=name, missing_names_only=missing_names,
                         excluded_group=exclude, expected_group_count=count)


def draft_follow_up(question: str, prior_groups=None) -> DraftFollowUp | None:
    """Recognize draft-shaped question, retaining its scope for execution after task lookup."""
    text = unicodedata.normalize("NFKC", question).strip().rstrip("。！!?？")
    text = re.sub(r"^(?:不对|哦不对|等一下|等等|搞错了|说错了|抱歉|不好意思)[，,、\s]*", "", text)
    text = re.sub(r"^(?:请|麻烦)?(?:帮我|给我)?(?:把|将)?\s*", "", text)
    if (QUERY.search(text) and not PREVIEW.fullmatch(text)
            or re.match(r"^(?:例如|比如|试问)", text)
            or re.search(r"顺便|同时帮我查|另外查|不要|别改|不用改|如果|假如", text)):
        return None
    if name_edit := scoped_name_edit(text):
        return name_edit
    exception = re.fullmatch(rf"除了?第({GROUP_NUMBER})组(?:以外)?[，, ]*(?:其他|其余)(?:组)?(.*)", text)
    if exception and prior_groups:
        omit = chinese_number(exception[1])
        indices = tuple(i for i in range(1, len(prior_groups) + 1) if i != omit)
        return DraftFollowUp(exception[2].lstrip("都"), indices if 1 <= omit <= len(prior_groups) and indices else (0,), False)
    deletion = bool(re.match(r"^(删除|删掉|移除)", text))
    if deletion:
        text = re.sub(r"^(删除|删掉|移除)\s*", "", text)
    opening = DRAFT_ACTION.match(text)
    if opening:
        text = text[opening.end():].lstrip(" ：:")
    reference = DRAFT_REFERENCE.match(text)
    if reference:
        text = text[reference.end():]
    index = GROUPS.match(text)
    edge = EDGE_GROUPS.match(text)
    selection = ()
    if index:
        amounts = [chinese_number(value) for value in re.findall(GROUP_NUMBER, index["items"])]
        if re.search(r"[至到–—-]", index["items"]):
            selection = tuple(range(amounts[0], amounts[-1] + 1)) if len(amounts) == 2 and amounts[0] <= amounts[-1] else (0,)
        else:
            selection = tuple(dict.fromkeys(amounts))
    elif edge:
        count = chinese_number(edge["count"])
        selection = (tuple(range(1, count + 1)) if edge["edge"] == "前" else tuple(range(-count, 0))) or (0,)
    index = index or edge
    scope = DRAFT_SCOPE.match(text)
    if index or scope:
        text = text[(index or scope).end():].lstrip("的 ：:,，")
    elif prior_groups:
        named_pairs = [(idx + 1, _group_course_name(row)) for idx, row in enumerate(prior_groups)]
        for candidate_name in sorted({name for _, name in named_pairs if len(name) >= 2}, key=len, reverse=True):
            prefix_match = re.match(
                rf"^[「“\"']?{re.escape(candidate_name)}[」”\"']?(?:那门课|这门课|那节课|这节课|那组|这组|那门|这门|课程|课)?\s*(?:的)?\s*",
                text,
                re.I,
            )
            if prefix_match and prefix_match.end() < len(text):
                selection = tuple(num for num, name in named_pairs if name.casefold() == candidate_name.casefold())
                text = text[prefix_match.end():].lstrip("，,：: ")
                index = prefix_match
                break
    if scope or selection:
        text = re.sub(r"^(?:全都|都)\s*", "", text)
    text = re.sub(r"^(?:应该是|改成是|其实是)\s*", "", text)
    if deletion and (not text or index and text in {"课程", "课"}):
        return DraftFollowUp("", selection, bool(scope), delete=True)
    action = DRAFT_ACTION.match(text)
    if action:
        text = text[action.end():].lstrip(" ：:")
    action = action or opening
    normalized_probe = normalize_schedule_numbers(text)
    if not index and not scope and not action and not reference and schedule_statement(normalized_probe) and not DRAFT_ASSIGN.match(text):
        return None
    text = re.sub(r"^(?:只上|仅上|只在|仅在|只排|只保留|安排在|按|是|上(?=[单双奇偶第周星]))\s*", "", text)
    normalized_text = normalize_schedule_numbers(text)
    assignment = DRAFT_ASSIGN.match(text)
    starts_with_value = any(pattern.match(normalized_text) for pattern in (PARITY, WEEK, WEEKDAY, CLOCK, SECTION, SHORTHAND_SECTION, DAY))
    starts_with_value |= bool(index and re.match(r"(上午|下午|晚上)\s*\d{1,2}点", normalized_text))
    if not (index or scope or action or reference):
        if assignment and not (assignment["verb"] or assignment["all"] or not assignment["value"]):
            label = assignment["field"].removeprefix("上课")
            if label in {"时间", "日期", "周次", "节次", "星期"} and not (
                    re.search(r"\d|[一二三四五六七八九十日天]|[上下晚]午|晚上|整天|中午", assignment["value"])
                    or PARITY.search(assignment["value"])):
                return None
        if not assignment and starts_with_value:
            residual = normalized_text
            for selector in (DAY, CLOCK, WEEK, WEEKDAY, SECTION, SHORTHAND_SECTION, PARITY, ROOM):
                residual = selector.sub("", residual)
            if re.sub(r"上课|排课|上午|下午|晚上|的|[、,，\s]", "", residual):
                return None
    if not (assignment or starts_with_value or ROOM.fullmatch(normalized_text) or text in {"上午", "下午", "晚上"}
            or ALTERNATE_WEEK.fullmatch(text) or reference or action and (index or not text)):
        return None
    shared = bool(scope or not index and assignment and assignment["all"])
    return DraftFollowUp(text, selection, shared)


def handles(question: str, previous: dict | None) -> bool:
    """Recognize a schedule-shaped statement, an explicit add, or an edit in the active task."""
    if RESUME.fullmatch(question) or COURSE_NAME.fullmatch(question) or CANCEL.fullmatch(question) or INHERIT.fullmatch(question):
        return True
    if QUERY.search(question) or NEGATED.search(question) or re.match(r"^(?:你能|例如|比如)", question):
        return False
    if REVOKE.search(question):
        return False
    addition = ADD.search(question)
    if schedule_statement(question) or addition and (
            addition[0] != "加课" or re.match(r"^(?:请|帮我|麻烦|我想|我要|给我|再|继续|确认|重新|批量|AI|助手|\s)*加课(?:[：:\s]|$)", question, re.I)
            or previous and previous.get("active") and CONFIRM.fullmatch(question)
    ) or re.search(r"(?:添加|新增|补录|帮我加)(?:一门|一节)", question):
        return True
    prior_groups = previous.get("groups") if isinstance(previous, dict) else None
    return bool(previous and previous.get("active") and (
        CONFIRM.fullmatch(question) or PREVIEW.fullmatch(question.strip("。！! ")) or draft_follow_up(question, prior_groups)))


def fields(text: str, today: date, *, editing: bool = False) -> dict:
    """Extract explicitly written fields from one row, keeping disjoint and parity weeks exact."""
    normalized = normalize_schedule_numbers(text)
    values = {}
    weeks = WEEK.search(normalized)
    day = WEEKDAY.search(normalized)
    if weeks and not (editing and day and weeks.end() == day.start() + 1 and not WEEK.search(normalized, weeks.end())):
        selected = set()
        for part in re.split(r"[、,，和及]", weeks[1]):
            ends = [int(value) for value in re.findall(r"\d+", part)]
            if ends and 1 <= ends[0] <= ends[-1] <= 33:
                selected.update(range(ends[0], ends[-1] + 1))
        parity = PARITY.search(normalized)
        if parity:
            selected = {week for week in selected if week % 2 == (parity[0][0] in {"单", "奇"})}
        if selected:
            values["weeks"] = sorted(selected)
    if day:
        values["day_of_week"] = int(day[1]) if day[1].isdigit() else "一二三四五六日天".index(day[1]) % 7 + 1
    one_off = DAY.search(normalized)
    if one_off and not weeks:
        date_text = one_off[0]
        try:
            values["date"] = date.fromisoformat(date_text) if date_text[0].isdigit() else (
                today + timedelta(days=2) if date_text == "后天" else window(date_text, today)[0])
            values["weeks"] = []
        except (ValueError, ToolError):
            pass
    room = ROOM.search(text)
    if room:
        values["classroom"] = next((group for group in room.groups() if group), room[0])
    teacher = (
        re.search(r"(?:授课教师|任课教师|任课老师|教师|老师)\s*(?:[:：为是叫]|改成|改为|换成)\s*([^，,；;。\s]{1,25})", text)
        or re.search(r"(?:^|[，,；;\s])(?!任课|授课|辅导|哪位|哪个|什么)([\u4e00-\u9fff]{1,3}老师)(?:上课|主讲|教|带)?(?=$|[，,；;。\s])", text)
    )
    if teacher:
        values["teacher"] = teacher[1]
    clock, section = CLOCK.search(normalized), SECTION.search(normalized)
    shorthand = SHORTHAND_SECTION.search(normalized)
    period = re.search(r"上午|下午|晚上", normalized)
    if clock:
        def format_time(period, hour, minutes, points, half):
            """Convert one quoted clock endpoint into a local HH:mm value."""
            hour = int(hour)
            if period in {"下午", "晚上"} and hour < 12:
                hour += 12
            return f"{hour:02d}:{int(minutes or points or (30 if half else 0)):02d}"
        start = format_time(*clock.groups()[:5])
        end = format_time(clock[6] or clock[1], *clock.groups()[6:])
        values.update(start_time=start, end_time=end, start_section=None, end_section=None, period=None)
    elif section:
        values.update(start_section=int(section[1]), end_section=int(section[2] or section[1]),
                      start_time=None, end_time=None, period=None)
    elif shorthand:
        first_unit, last_unit = SHORTHAND_UNITS.get(shorthand[0], (1, 8))
        values.update(start_section=first_unit, end_section=last_unit,
                      start_time=None, end_time=None, period=None)
    elif period:
        values.update(period=period[0], start_time=None, end_time=None, start_section=None, end_section=None)
    return values


def _extract_inline_course_name(row: str, full_text: str) -> str:
    """Recover a course name when weekday/time/room clauses appear before the title."""
    patterns = (
        r"(?:把|将).{1,36}?的\s*[「“\"']?([\u4e00-\u9fffA-Za-z0-9（）()_+#.\-]{2,40}?)[」”\"']?\s*"
        r"(?:加到课表|加入课表|添加到课表|加进课表|记到课表|记进课表|排进课表|加一下|加上|录进去|补上)",
        r"(?:课程(?:名称|名)?\s*(?:叫|是|为|[:：])|名字叫|名叫|有一门|有一节|有门|有节|加一门|加一节|塞一门|塞一节)\s*"
        r"[「“\"']?([\u4e00-\u9fffA-Za-z0-9（）()_+#.\-]{2,40}?)[」”\"']?"
        r"(?=$|[，,。；;\s]|(?:每周|从?第?[一二两三四五六七八九十\d]+周|(?:周|星期|礼拜)[一二三四五六日天]|在))",
    )
    for source in (row, full_text):
        for pattern in patterns:
            matched = re.search(pattern, source)
            if matched:
                candidate = matched[1].strip()
                if candidate and not re.fullmatch(r"(?:实验课|课程|课)", candidate):
                    return candidate
    return ""


def parse(text: str, today: date) -> list[CourseProposal]:
    """Extract course rows, inheriting headings for their explicitly named experiment/project rows."""
    groups = []
    heading = None
    rows = re.split(r"[\r\n；;。]+", text)
    for row in rows:
        row = row.strip()
        if not row:
            continue
        cleaned = re.sub(
            r"^(?:请|麻烦)?(?:帮我|给我|我要|我想)?(?:在课表里)?(?:添加|新增|补录|录入|录一下|加课|加一门|加一节|加(?:一)?门?)(?:课程|课(?!程))?(?:到课表)?[：:，,\s]*",
            "",
            row,
        )
        cleaned = re.sub(r"^(?:一门|一节)(?:课程)?\s*", "", cleaned)
        normalized_row = normalize_schedule_numbers(cleaned)
        label, sep, tail = re.split(r"([：:])", cleaned, maxsplit=1) if re.search(r"[：:]", cleaned) else (cleaned, "", "")
        if sep and not re.search(r"\d$", label) and not fields(label, today):
            if not tail.strip():
                heading = label.strip()
                continue
            name = label.strip()
        else:
            boundary = re.search(
                r"从?\s*第?\s*\d{1,2}\s*(?:[-–—~～至到、,，]|周)|(?:今天|明天|后天|[本这下]周)|(?:周|星期|礼拜)[一二三四五六日天]|[，,]|(?:上午|下午|晚上)|\d{1,2}[:：]\d\d",
                normalized_row,
            )
            name = cleaned[:boundary.start()].strip(" ，,：:") if boundary else cleaned
        if not name or re.match(r"^(?:帮我|请|麻烦|把|将|在|每|从|这学期|下学期|有)", name):
            inline_name = _extract_inline_course_name(row, text)
            if inline_name:
                name = inline_name
            elif re.match(r"^(?:帮我把|请把|麻烦把|把|将|在|每|从)", name):
                name = ""
        named = re.search(r"课程(?:叫|是|名(?:为|称[：:]))\s*([^，,。]{1,100})", text)
        if named and (not name or name in {"实验课", "课程"}):
            name = named[1].strip()
        kind = "课设" if "课设" in name else "实验" if "实验" in name else None
        if name in {"课设", "实验"}:
            name = (heading + name) if heading else ""
        elif name == "加课" or re.fullmatch(r"(?:一门|一节)?(?:课程|课|实验课)?", name):
            name = ""
        elif name and not kind:
            heading = name
        vals = fields(cleaned, today)
        if not vals and (not name or named and name.startswith("课程叫")):
            continue
        try:
            groups.append(CourseProposal(course_name=name or None, course_type=kind, **vals))
        except ValidationError:
            groups.append(CourseProposal(course_name=name[:200] or None, course_type=kind,
                                         uncertain_fields=["time"] if any(k.startswith(("start_", "end_")) for k in vals) else ["weeks"]))
        if len(groups) == 20:
            break
    return groups


def missing(group: CourseProposal) -> list[str]:
    """Report the exact unsupported or absent fields required by the Java preview contract."""
    core = ("course_name", "classroom", "semester_id")
    result = [key for key in core if not getattr(group, key)]
    if not group.date:
        result += [key for key in ("weeks", "day_of_week") if not getattr(group, key)]
        if group.weeks and not selected_weeks(group):
            result.append("weeks")
    if not any(confirmed_time_modes(group)):
        result.append("time")
    required = {*core, *({"date"} if group.date else {"weeks", "day_of_week"})}
    return list(dict.fromkeys([*result, *(field for field in group.uncertain_fields if field in required)]))


def confirmed_time_modes(group: CourseProposal) -> tuple[bool, bool]:
    uncertain = set(group.uncertain_fields)
    if "time" in uncertain:
        return False, False
    sections = bool(group.start_section and group.end_section and group.start_section <= group.end_section
                    and not uncertain.intersection({"start_section", "end_section"}))
    clock_time = bool(group.start_time and group.end_time and group.start_time < group.end_time
                      and not uncertain.intersection({"start_time", "end_time"}))
    return sections, clock_time


def selected_weeks(group: CourseProposal) -> list[int]:
    """Apply repetition to the selected candidates without extending a week list."""
    return [week for week in group.weeks if group.parity == "EVERY" or week % 2 == (group.parity == "ODD")]


class DraftClarification(ValueError):
    """A proposed draft edit needs user input before changing any group."""

    """A draft edit needs more precise user input."""


def scope_text(indices: list[int]) -> str:
    """Format zero-based indices as a group selector understood by the draft parser."""
    return "第" + "、".join(str(index + 1) for index in indices) + "组"


def apply_follow_up(edit: DraftFollowUp, groups: list[CourseProposal], today: date) -> list[CourseProposal]:
    """Apply a scoped edit to a copy of groups using today for relative dates.

    Returns updated proposals. Raises DraftClarification for incomplete or ambiguous
    input, leaving every original proposal intact.
    """
    explicit = [value - 1 if value > 0 else len(groups) + value for value in edit.selection]
    if 0 in edit.selection or any(not 0 <= index < len(groups) for index in explicit):
        raise DraftClarification("请指定有效的组号，或说明要修改全部组。")
    if edit.course_name is not None:
        if not 1 <= len(edit.course_name) <= 200:
            raise DraftClarification("请提供有效的课程名称。")
        if edit.expected_group_count is not None and edit.expected_group_count != len(groups):
            raise DraftClarification(f"当前草稿有{len(groups)}组，请核对要改名的组号。")
        if edit.excluded_group is not None:
            if not 1 <= edit.excluded_group <= len(groups):
                raise DraftClarification("要排除的组号不存在，请核对组号。")
            indices = [index for index in range(len(groups)) if index + 1 != edit.excluded_group]
        elif edit.missing_names_only:
            indices = [index for index, group in enumerate(groups) if not group.course_name]
        else:
            indices = list(range(len(groups))) if edit.all_groups else explicit
        if not indices:
            raise DraftClarification("没有符合条件的待修改组，请核对当前草稿。")
        targets = set(indices)
        return [group.model_copy(update={"course_name": edit.course_name,
                                         "missing_fields": [field for field in group.missing_fields if field != "course_name"],
                                         "uncertain_fields": [field for field in group.uncertain_fields if field != "course_name"]})
                if index in targets else group for index, group in enumerate(groups)]
    if edit.delete:
        if not explicit and len(groups) != 1:
            raise DraftClarification("请告诉我要从草稿里删除第几组。")
        return [row for index, row in enumerate(groups) if index not in (explicit or [0])]

    literal_fields = {
        "课程名称": "course_name", "课程名": "course_name", "课程": "course_name",
        "课名": "course_name", "名称": "course_name", "授课教师": "teacher",
        "老师": "teacher", "教师": "teacher", "地点": "classroom",
        "教室": "classroom", "场地": "classroom",
    }
    changes = {}
    parity = None
    ambiguous_clock = None
    clauses = re.split(r"[，,；;]\s*(?=第[^，,；;]{1,5}组)", edit.text)
    if len(clauses) > 1 and explicit:
        staged = list(groups)
        first = DraftFollowUp(clauses[0], edit.selection, False)
        scoped = [first, *(draft_follow_up(clause, groups) for clause in clauses[1:])]
        for entry in scoped:
            if entry is None or not entry.selection or entry.delete:
                raise DraftClarification("请指明每组要修改的时间。")
            if not re.fullmatch(r"(?:上课)?(?:时间)?(?:保持)?不变", entry.text):
                staged = apply_follow_up(entry, staged, today)
        return staged
    if GROUPS.search(edit.text) or EDGE_GROUPS.search(edit.text):
        raise DraftClarification("涉及多个不同组的修改请按组发送，每次说清一组的修改内容。")
    for clause in re.split(rf"[；;\n]+|[,，](?=\s*(?:{DRAFT_FIELD}))", edit.text):
        clause = clause.strip()
        assignment = DRAFT_ASSIGN.fullmatch(clause)
        label = assignment["field"].removeprefix("上课") if assignment else ""
        if assignment and re.fullmatch(r"不变|不改|照旧|原样|保持(?:原样|不变)|不动|别动|不修改", assignment["value"]):
            continue
        if assignment and assignment["all"] and not explicit and not edit.all_groups:
            raise DraftClarification("这条消息包含不同的修改范围，请分别说明单组和全部组的修改。")
        if label in literal_fields:
            value = assignment["value"].strip(" \t「」“”\"")
            if not value or len(value) > 200:
                raise DraftClarification(f"请提供有效的{label}。")
            values = {literal_fields[label]: value}
        else:
            value = normalize_schedule_numbers(assignment["value"] if label in {"周次", "日期", "时间", "节次"} else clause)
            if label == "周次" and re.fullmatch(r"[第\d\s、,，至到和及\-–—~～]+", value):
                value += "周"
            if label == "节次" and re.fullmatch(r"[第\d\s至到、,，\-–—~～]+", value):
                value += "节"
            if label == "时间" and re.fullmatch(r"\d{1,2}\s*[-–—~～至到]\s*\d{1,2}", value):
                value += "点"
            variants = {match[0][0] in {"单", "奇"} for match in PARITY.finditer(value)}
            if len(variants) > 1 or (parity is not None and variants and parity not in variants):
                raise DraftClarification("请确认是单周还是双周。")
            if variants:
                parity = variants.pop()
            if parity is None and ALTERNATE_WEEK.fullmatch(value):
                raise DraftClarification("请提供起止周，并说明是单周还是双周。")
            if any(len(list(selector.finditer(value))) > 1 for selector in (WEEK, WEEKDAY, DAY, CLOCK, SECTION)):
                raise DraftClarification("这条消息给出了多个时间或周次，请明确要采用的值或范围。")
            clock = CLOCK.search(value)
            if (clock and not (clock[1] or clock[6])
                    and 1 <= int(clock[2]) < int(clock[7]) <= 12
                    and ("点" in clock[0] or len(clock[2]) == 1 or len(clock[7]) == 1)):
                ambiguous_clock = clock
            values = fields(value, today, editing=True)
            single = re.search(r"(上午|下午|晚上)\s*(\d{1,2})点(?:(半)|(\d{1,2})分)?$", value)
            if single and not clock:
                hour = int(single[2])
                if single[1] in {"下午","晚上"} and hour < 12:
                    hour += 12
                minute = 30 if single[3] else int(single[4] or 0)
                if hour > 23 or minute > 59:
                    raise DraftClarification("请提供合法的起始钟点。")
                values.update(start_time=f"{hour:02d}:{minute:02d}", start_section=None, end_section=None, period=None)
                values.pop("end_time", None)
            if WEEK.search(value) and not values.get("weeks"):
                raise DraftClarification("这组周次无效或在该范围内没有符合的周。请核对周次与单双周。")
            if not values and not PARITY.search(value):
                raise DraftClarification("请给出要改的字段和新值，例如「第2组教室在实验楼」或「全部第1–9周的单周」。")
        if changes.keys() & values.keys():
            raise DraftClarification("同一个字段出现了多个值，请确认要采用哪一个。")
        changes.update(values)
    if not changes and parity is None:
        raise DraftClarification("已保留当前草稿。可以继续补充需要修改的字段。")

    affected = {"time" if field in {"start_time", "end_time", "start_section", "end_section", "period"}
                else field for field in changes}
    if parity is not None:
        affected.add("weeks")
    candidates = [index for index, row in enumerate(groups) if affected <= set(missing(row))]
    if explicit:
        indices = explicit
    elif edit.all_groups or len(groups) == 1:
        indices = list(range(len(groups)))
    elif len(candidates) == 1 or affected == {"course_name"} and len(candidates) == len(groups):
        indices = candidates
    else:
        raise DraftClarification("请在课程草稿中打开要修改的组，或在消息中指定组号。")

    if ambiguous_clock:
        raise DraftClarification(f"{scope_text(indices)}需要准确的起止时分。请在课程草稿填写 24 小时制时间。")

    updated = list(groups)
    for index in indices:
        prior = groups[index]
        patch = dict(changes)
        resolved = set(patch)
        if parity is not None:
            base = patch.get("weeks") or (prior.weeks if "weeks" not in prior.uncertain_fields and not prior.date else [])
            if not base:
                raise DraftClarification(f"第{index + 1}组缺少已核实的周次。请补完整周次或起止周，例如「第1–9周的单周」。")
            if not (selected := [week for week in base if week % 2 == parity]):
                raise DraftClarification(f"第{index + 1}组的现有周次里没有符合的周。请核对该组的周次。")
            patch["weeks"] = selected
            resolved.add("weeks")
        if patch.get("date"):
            if patch.get("weeks") or patch.get("day_of_week", patch["date"].isoweekday()) != patch["date"].isoweekday():
                raise DraftClarification("上课日期和星期或周次不一致。请确认是单次日期还是按周上课。")
            patch["day_of_week"] = patch["date"].isoweekday()
            resolved.update({"weeks", "day_of_week"})
        elif patch.get("weeks"):
            patch["date"] = None
            resolved.add("date")
        elif prior.date and patch.get("day_of_week") not in {None, prior.date.isoweekday()}:
            raise DraftClarification(f"第{index + 1}组按指定日期上课。请提供新的上课日期。")
        if "time" in affected:
            resolved.add("time")
        try:
            changed = CourseProposal.model_validate(prior.model_dump() | patch | {
                "uncertain_fields": [field for field in prior.uncertain_fields if field not in resolved]})
        except ValidationError:
            raise DraftClarification("填写的课程字段无效，请检查周次、节次或钟点。") from None
        if ((changed.start_time and changed.end_time and changed.start_time >= changed.end_time)
                or (changed.start_section and changed.end_section and changed.start_section > changed.end_section)):
            raise DraftClarification("请确认开始时间和结束时间的顺序。")
        updated[index] = changed
    return updated


def known_preview(groups: list[CourseProposal], batch: CourseBatchDraft, semester: str) -> bool:
    """Check the returned groups agree with the proposed identities, fields and occurrence counts."""
    if batch.semesterId != semester or len(batch.groups) != len(groups):
        return False
    for proposed, checked in zip(groups, batch.groups, strict=True):
        item = checked.course
        if (checked.source != proposed.source or item.name != proposed.course_name or item.location != proposed.classroom
                or item.teacher != proposed.teacher or not item.startTime or not item.endTime
                or len(set(checked.dates)) != (1 if proposed.date else len(selected_weeks(proposed)))):
            return False
        if proposed.date and checked.dates != [proposed.date]:
            return False
        expected = java_group(proposed)["course"]
        if not proposed.date and item.recurrence != Recurrence.model_validate(expected["recurrence"]):
            return False
        if expected["startUnit"] and (item.startUnit, item.endUnit) != (expected["startUnit"], expected["endUnit"]):
            return False
        if expected["startTime"] and (item.startTime[:5], item.endTime[:5]) != (expected["startTime"], expected["endTime"]):
            return False
    return True


def java_group(group: CourseProposal) -> dict:
    """Map a completed proposal to the Java recurrence and time contract."""
    rule = None
    if not group.date:
        first, last = group.weeks[0], group.weeks[-1]
        weeks = selected_weeks(group)
        # The Java API takes either a range with parity or an exact list with EVERY.
        use_parity = group.parity != "EVERY" and group.week_mode != "LIST" and (
            weeks == [week for week in range(first, last + 1) if week % 2 == (group.parity == "ODD")])
        if not use_parity:
            first, last = weeks[0], weeks[-1]
        rule = {"dayOfWeek": group.day_of_week, "firstWeek": first, "lastWeek": last,
                "weeks": None if use_parity else weeks, "parity": group.parity if use_parity else "EVERY"}
    sections, clock_time = confirmed_time_modes(group)
    return {"source": group.source, "course": {
        "name": group.course_name, "teacher": group.teacher, "location": group.classroom,
        "startTime": group.start_time if clock_time else None, "endTime": group.end_time if clock_time else None,
        "startUnit": group.start_section if sections else None, "endUnit": group.end_section if sections else None,
        "date": group.date.isoformat() if group.date else None,
        "note": group.course_type, "recurrence": rule}}


class ExtractedCourses(BaseModel):
    model_config = ConfigDict(extra="forbid")
    groups: list[CourseProposal] = Field(default_factory=list, max_length=10)


def _has_explicit_time_bounds(question: str) -> bool:
    """Check whether question states an explicit clock range or section span rather than only a broad period."""
    normalized = normalize_schedule_numbers(question)
    return bool(CLOCK.search(normalized) or SECTION.search(normalized) or SHORTHAND_SECTION.search(normalized))


def _sanitize_llm_proposal(item: CourseProposal, question: str, fallback_source: str = "AI_TEXT") -> CourseProposal:
    """Enforce server-owned source/semester invariants and strip unstated time assumptions."""
    updates: dict = {"source": fallback_source, "semester_id": None, "missing_fields": []}
    if not _has_explicit_time_bounds(question):
        updates.update(start_time=None, end_time=None, start_section=None, end_section=None)
    return item.model_copy(update=updates)


async def _llm_extract_groups(model, question: str, today: date, request_id: UUID) -> list[CourseProposal]:
    """Fallback structured course slot extractor for freeform colloquial add-course sentences."""
    payload = {"response_format": {"type": "json_object"}, "messages": [
        {"role": "system", "content": (
            f"AUST_COURSE_EXTRACT_V1。今天是 {today}（星期一为1，星期日为7）。"
            "把用户的口语加课描述提取为 JSON {\"groups\": [...]}，每项严格符合 CourseProposal 字段："
            "course_name, teacher, classroom, weeks(整数列表), day_of_week(1-7), date(YYYY-MM-DD或null), "
            "start_section(1-12或null), end_section(1-12或null), start_time(HH:MM或null), end_time(HH:MM或null), "
            "period(上午/下午/晚上或null), course_type(实验/课设或null)。"
            "严禁猜测或补全用户未明确说出的时间、节次、周次、星期或地点；未说明的字段保持 null 或空数组。"
        )},
        {"role": "user", "content": json.dumps({"question": question}, ensure_ascii=False)},
    ]}
    try:
        async with asyncio.timeout(5.0):
            output = await model.complete(payload, request_id, retry=False)
        content = output.get("content")
        if not isinstance(content, str) or len(content) > 8000:
            return []
        parsed = ExtractedCourses.model_validate_json(content)
        return [_sanitize_llm_proposal(group, question) for group in parsed.groups]
    except (ModelError, ValidationError, TimeoutError, ValueError, TypeError):
        return []


async def _llm_edit_groups(model, question: str, groups: list[CourseProposal], today: date,
                           request_id: UUID) -> list[CourseProposal] | None:
    """Fallback structured editor when a user modifies an active draft using freeform wording."""
    payload = {"response_format": {"type": "json_object"}, "messages": [
        {"role": "system", "content": (
            f"AUST_COURSE_EDIT_V1。今天是 {today}。根据用户的修改指令更新现有加课草稿 groups，返回 JSON {{\"groups\": [...]}}。"
            "只修改用户明确提到的组和字段，未提及的组和字段保持原值不变；严禁凭空编造时间、节次、周次或地点。"
        )},
        {"role": "user", "content": json.dumps({
            "question": question,
            "groups": [row.model_dump(mode="json", exclude={"semester_id", "missing_fields"}) for row in groups],
        }, ensure_ascii=False)},
    ]}
    try:
        async with asyncio.timeout(5.0):
            output = await model.complete(payload, request_id, retry=False)
        content = output.get("content")
        if not isinstance(content, str) or len(content) > 8000:
            return None
        parsed = ExtractedCourses.model_validate_json(content).groups
        if not parsed or len(parsed) > 20:
            return None
        explicit_time = _has_explicit_time_bounds(question)
        cleaned = []
        for idx, candidate in enumerate(parsed):
            origin = groups[idx] if idx < len(groups) else None
            source_kind = origin.source if origin else "AI_TEXT"
            semester_id = origin.semester_id if origin else None
            updates: dict = {"source": source_kind, "semester_id": semester_id, "missing_fields": []}
            if not explicit_time and origin is not None:
                updates.update(
                    start_time=origin.start_time, end_time=origin.end_time,
                    start_section=origin.start_section, end_section=origin.end_section,
                )
            elif not explicit_time:
                updates.update(start_time=None, end_time=None, start_section=None, end_section=None)
            if origin:
                updates["draft_item_id"] = origin.draft_item_id
            cleaned.append(candidate.model_copy(update=updates))
        return cleaned
    except (ModelError, ValidationError, TimeoutError, ValueError, TypeError):
        return None


async def confirm_draft(campus, task: CourseTask, allow_conflict: bool) -> CourseTask:
    batch = task.batch
    if batch is None or task.confirmation_blocked:
        raise ToolError("DRAFT_NOT_FOUND")
    receipt = await campus.read(f"{PATH}/batch-drafts/{batch.id}/confirm", BatchReceipt,
                                payload={"allowConflict": allow_conflict})
    if (receipt.id != batch.id or receipt.semesterId != batch.semesterId
            or len(set(receipt.courseIds)) != len(batch.groups) or len(receipt.courseIds) != len(batch.groups)):
        raise ToolError("UNVERIFIED_RECEIPT")
    records = (await campus.read(f"{PATH}/assistant", AssistantCourses)).root
    by_id = {record.id: record for record in records}
    for identifier, group in zip(receipt.courseIds, batch.groups, strict=True):
        record = by_id.get(identifier)
        if (record is None or record.batchId != batch.id or record.semesterId != batch.semesterId
                or record.revokedAt is not None or record.source != group.source or record.name != group.course.name
                or record.location != group.course.location
                or record.startTime is None or record.startTime.isoformat()[:5] != (group.course.startTime or "")[:5]
                or record.endTime is None or record.endTime.isoformat()[:5] != (group.course.endTime or "")[:5]
                or sorted(record.dates) != sorted(group.dates)):
            raise ToolError("UNVERIFIED_RECEIPT")
    return task.model_copy(update={
        "committed": True, "batch": None, "error": None,
        "changed_on": min(day for group in batch.groups for day in group.dates),
    })


async def run(question: str, previous: dict | None, campus, today: date, image_groups=None, *,
              model=None, request_id: UUID | None = None, cancel: bool = False, draft_time=None) -> tuple[str, CourseTask | None, str]:
    """Apply the user's question or image_groups to a retained previous course task.

    campus is the owned Java client and today resolves relative dates. Returns the
    reply, updated task, and outcome. Complete edits request a Java preview;
    a separate explicit confirmation can commit an existing preview.
    """
    prior = CourseTask.model_validate(previous).model_copy(update={"changed_on": None}) if previous else None
    rename = COURSE_NAME.fullmatch(question) if image_groups is None else None
    follow_up = draft_follow_up(question, prior.groups if prior else None) if image_groups is None else None
    name_only = bool(follow_up and follow_up.course_name is not None)
    if prior and draft_time is None and not name_only and any(row.weeks and "weeks" in row.uncertain_fields for row in prior.groups):
        prior = prior.model_copy(update={"groups": [
            row.model_copy(update={"weeks": []}) if "weeks" in row.uncertain_fields else row for row in prior.groups]})
    if not draft_time and image_groups is None and prior and prior.active and CONFIRM.fullmatch(question):
        if prior.confirmation_blocked:
            return "请在对应操作的清单中确认。继续加课时，可先恢复加课草稿。", None, "CLARIFY"
        return ("请在草稿卡片上核对并点击「确认添加」。" if prior.batch else "请先补齐草稿中的缺项。",
                prior, "ACTION" if prior.batch else "CLARIFY")
    groups = list(prior.groups) if prior else []
    active = bool(prior and prior.active)
    if image_groups is None and RESUME.fullmatch(question):
        if active and groups and not prior.committed:
            if prior.batch:
                try:
                    owned = (await campus.read(f"{PATH}/assistant", AssistantCourses,
                                               {"includeRevoked": "true"})).root
                except ToolError:
                    return ("暂时无法核对草稿状态，请稍后再试。", prior.model_copy(
                        update={"error": "DRAFT_STATUS_UNCONFIRMED"}), "ERROR")
                if any(row.batchId == prior.batch.id for row in owned):
                    return ("这批草稿已确认。可以在 AI 加课记录中查看。",
                            prior.model_copy(update={"active": False, "committed": True, "batch": None, "error": None}), "ACTION")
            return f"已恢复 {len(groups)} 组加课草稿。", prior.model_copy(
                update={"confirmation_blocked": False, "error": None}), "ACTION"
        return "当前对话没有可继续的加课草稿。可以发送课程图片或文字安排。", CourseTask(groups=[], active=False), "CLARIFY"
    if image_groups is None and (cancel or CANCEL.fullmatch(question)):
        if not prior or not prior.active or prior.committed:
            return "当前没有未提交的加课草稿。", CourseTask(groups=[], active=False), "CLARIFY"
        if len(prior.groups) > 1 and re.search(r"这门|这节|这个实验", question):
            return "草稿有多门课程，请在草稿中移除对应组，或明确取消整份草稿。", prior, "CLARIFY"
        if prior.batch:
            try:
                acknowledgement = await campus.read(f"{PATH}/batch-drafts/{prior.batch.id}/cancel", ActionAck, payload={})
                if acknowledgement.id != prior.batch.id:
                    raise ToolError("UNVERIFIED_RECEIPT")
            except ToolError as failure:
                return ("无法核实是否取消。请刷新草稿；已添加的课程可从 AI 加课记录撤销。",
                        prior.model_copy(update={"error": str(failure)}), "ERROR")
        return "已取消这次加课。", CourseTask(groups=[], active=False), "ACTION"
    if draft_time is not None:
        if (not prior or not active or prior.committed or prior.confirmation_blocked
                or draft_time.revision != prior.revision or not set(draft_time.ids) <= {g.draft_item_id for g in groups}):
            return "这张编辑卡已失效，请打开最新草稿。", prior, "CLARIFY"
        patch = draft_time.model_dump(exclude_unset=True, exclude={"ids", "revision", "only_missing_name", "save_only"})
        if {"start_time", "end_time", "start_section", "end_section"} & patch.keys():
            patch |= {"start_time": draft_time.start_time, "end_time": draft_time.end_time,
                      "start_section": draft_time.start_section, "end_section": draft_time.end_section, "period": None}
        if draft_time.only_missing_name and any(g.course_name for g in groups if g.draft_item_id in draft_time.ids):
            return "选中的课程已有名称，请刷新草稿后重试。", prior, "CLARIFY"
        updated = []
        for group in groups:
            if group.draft_item_id in draft_time.ids:
                resolved = patch.keys() | ({"time"} if "period" in patch else set())
                group = group.model_copy(update=patch | {"uncertain_fields": [field for field in group.uncertain_fields
                                                                            if field not in resolved]})
                group = group.model_copy(update={"missing_fields": missing(group)})
            updated.append(group)
        groups = updated
    elif image_groups is not None:
        groups, active = image_groups, True
    elif (rename or follow_up) and not (ADD.search(question) and not rename and not active):
        if not active or not groups or prior.committed:
            return "当前对话没有可修改的加课草稿。请先发送课程图片或文字安排。", CourseTask(groups=[], active=False), "CLARIFY"
        if follow_up is None:
            return "请明确要填写的课程名称和组号。", prior, "CLARIFY"
        try:
            groups = apply_follow_up(follow_up, groups, today)
        except DraftClarification as error:
            if model is not None and request_id is not None and "请给出要改的字段和新值" in str(error):
                edited = await _llm_edit_groups(model, question, groups, today, request_id)
                if edited is not None:
                    groups = edited
                else:
                    return str(error), prior, "CLARIFY"
            else:
                return str(error), prior, "CLARIFY"
        active = bool(groups)
    elif prior and prior.active and not prior.committed and PREVIEW.fullmatch(question.strip("。！! ")):
        active = True
    elif CONFIRM.fullmatch(question) or INHERIT.fullmatch(question):
        active = True
    elif active and groups and not prior.committed and not ADD.search(question) and not schedule_statement(question) and model is not None and request_id is not None:
        edited = await _llm_edit_groups(model, question, groups, today, request_id)
        if edited is None:
            return "请告诉我需要修改哪一组的周次、星期、时间、地点或老师。", prior, "CLARIFY"
        groups = edited
        active = bool(groups)
    else:
        groups = parse(question, today)
        if (model is not None and request_id is not None and len(question.strip()) >= 10
                and (not groups or len(groups) == 1 and len(set(missing(groups[0])) - {"semester_id"}) >= 3)):
            extracted = await _llm_extract_groups(model, question, today, request_id)
            if extracted and (not groups or sum(len(set(missing(g)) - {"semester_id"}) for g in extracted)
                              < sum(len(set(missing(g)) - {"semester_id"}) for g in groups)):
                groups = extracted
        active = bool(ADD.search(question)) or bool(groups)
    if name_only and prior and groups == prior.groups:
        return "所选课程已经使用该名称。", prior, "ACTION"
    if prior and prior.batch:
        try:
            ack = await campus.read(f"{PATH}/batch-drafts/{prior.batch.id}/cancel", ActionAck, payload={})
            if ack.id != prior.batch.id:
                raise ToolError("UNVERIFIED_RECEIPT")
        except ToolError as failure:
            if str(failure) != "DRAFT_NOT_CANCELLABLE" or draft_time or follow_up or PREVIEW.fullmatch(question.strip("。！! ")):
                message = "原草稿可能已确认，请在 AI 加课记录核对原课程。" if str(failure) == "DRAFT_NOT_CANCELLABLE" else "旧草稿状态尚未核实，请重试预览。"
                return message, prior.model_copy(update={"error": str(failure)}), "ERROR"
    if not groups:
        return ("请发课程名称和上课安排。" if active else "当前草稿已清空。"), CourseTask(groups=[], active=active), "CLARIFY"
    if not active:
        return "已记下这组安排。要加入课表时，对我说「帮我加课」。", CourseTask(groups=groups, active=False), "ACTION"
    draft_id = None
    if prior and prior.active and not prior.committed and image_groups is None:
        draft_id = prior.draft_id or (prior.batch.id if prior.batch else prior.revision)
    if draft_time and draft_time.save_only:
        return "已保存草稿修改。", CourseTask(groups=groups, active=True, draft_id=draft_id or uuid4()), "ACTION"
    if name_only and prior:
        changed = sum(before != after for before, after in zip(prior.groups, groups, strict=True))
        return (f"已将{changed}组课程名称修改为「{follow_up.course_name}」，其他排课信息均已保留。",
                CourseTask(groups=groups, active=True, draft_id=draft_id or uuid4()), "ACTION")
    error = None
    batch = None
    # Resolve the term only once there is enough information to preview or the user requests it.
    ready = all(not set(missing(group)) - {"semester_id"} for group in groups)
    if ready:
        try:
            term = (await campus.read("academic/schedule/sync-status", SyncState)).term
            if not term:
                raise ToolError("CURRENT_TERM_UNAVAILABLE")
            if any(group.semester_id and group.semester_id != term.id for group in groups):
                groups = [group.model_copy(update={"semester_id": term.id}) for group in groups]
                raise ToolError("DRAFT_TERM_CHANGED")
            groups = [group.model_copy(update={"semester_id": term.id}) for group in groups]
            batch = await campus.read("academic/schedule/manual-courses/batch-drafts", CourseBatchDraft,
                                      payload={"semesterId": term.id, "groups": [java_group(group) for group in groups]})
            if not known_preview(groups, batch, term.id):
                batch = None
                raise ToolError("UNVERIFIED_PREVIEW")
        except ToolError as failure:
            error = str(failure)
    groups = [group.model_copy(update={"missing_fields": missing(group)}) for group in groups]
    task = CourseTask(groups=groups, active=True, batch=batch, error=error, draft_id=draft_id or (batch.id if batch else uuid4()))
    if error:
        return ERRORS.get(error, "暂时未能核对排课，课程信息已保留。请点击重新预览。"), task, "ERROR"
    if batch:
        return f"已核对 {len(groups)} 组、{sum(len(group.dates) for group in batch.groups)} 次安排。请检查日期和冲突后确认添加。", task, "ACTION"
    requirements = ["、".join(FIELD_LABELS.get(field, field) for field in row.missing_fields if field != "semester_id")
                    for row in groups]
    if requirements and all(label == "课程名" for label in requirements):
        return (f"已整理 {len(groups)} 组课程，还需要课程名称。"
                "如果同名，直接回复「课程名叫 …」。如果不同名，请逐组补充。"), task, "CLARIFY"
    time_groups = [index for index, label in enumerate(requirements) if label]
    if time_groups and all(requirements[index] == FIELD_LABELS["time"] for index in time_groups):
        return f"{scope_text(time_groups)}还差准确的上课时间。可以补充起止时间或节次。", task, "CLARIFY"
    if len(requirements) == 1:
        return f"请补充或核实{requirements[0]}。", task, "CLARIFY"
    count = sum(bool(label) for label in requirements)
    return f"已整理 {len(groups)} 组课程，其中 {count} 组需要补充或核实。请查看草稿里的标记。", task, "CLARIFY"
