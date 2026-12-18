"""Conversational and card-driven Today's Campus (Cpdaily) leave, report-back, and check-in assistant."""
from __future__ import annotations

import asyncio
import json
import random
import re
from datetime import date, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

import httpx
from pydantic import BaseModel, Field

from app.agent.app_guidance import NO_LEAVE

from app.agent.services import PrivateCampus, ToolError, verified_course
from app.clients.model import ModelError
from app.schemas import (
    ClarificationOption,
    LeaveAction,
    LeaveDraftAction,
    LeaveDraftFields,
    LeaveRecordsAction,
    LeaveReportAction,
    LeaveReportItem,
)

SHANGHAI = ZoneInfo("Asia/Shanghai")

CANCEL_LEAVE = re.compile(r"^(?:取消|放弃|关闭|退出)(?:当前|这次)?请假(?:草稿|单)?[。！! ]*$|^我?不请假了[。！! ]*$")
WITHDRAW_LEAVE = re.compile(r"(?:撤回|撤销|取消|删除).{0,18}(?:请假|假条)|(?:请假|假条).{0,18}(?:撤回|撤销|取消|删除)")
FINISH_LEAVE = re.compile(r"^结束请假草稿 #([0-9a-f-]{36}) #([0-9a-f-]{36})$")
RESTART_LEAVE = re.compile(r"(?:重新|再|另|新).{0,4}(?:请假|假条)|(?:新建|新开).{0,6}(?:请假|假条)")
CHECKIN = re.compile(r"查寝|晚归签到|宿舍签到|宿管查寝")
REPORT = re.compile(r"销假|请假.{0,8}(?:返校|结束)")
RECORDS = re.compile(r"请假.{0,8}(?:记录|进度|状态|审批|通过了吗)|假条.{0,8}(?:记录|进度|状态|审批)|查.{0,8}假条")
APPLY = re.compile(r"请(?:个|一天|半天|两天|一节课|两节课)?假|申请.{0,5}假条|填.{0,6}(?:请假单|假条)|开.{0,4}假条")
APPLY_CUE = re.compile(
    r"申请|帮我|我要|我想|想要|替我|填|今天|明天|后天|大后天|周[一二三四五六日天]|星期[一二三四五六日天]|"
    r"[0-9一二三四五六七八九十两]点|第?[0-9一二三四五六七八九十]+节|生病|发烧|感冒|身体不适|不舒服|医院|就医|有事|个人事务|家庭事务|因为|由于|[:：]"
)

REASON_EXPLICIT = re.compile(r"(?:因为|由于|(?:请假)?(?:事由|原因)(?:改为|改成|是|为|[:：]))\s*([^。\n；;！!？?]+)")
DESTINATION_EXPLICIT = re.compile(r"(?:目的地|去往|前往地址)(?:改为|改成|是|为|[:：])\s*([^\s，,。；;！!？?]+)")
TIME_EXPLICIT_PREFIX = re.compile(r"^(?:请假时间|时间)(?:改为|改成|是|为|选|[:：])\s*")
TIME_RANGE = re.compile(
    r"(?<!\d)(\d{1,2})(?:[:：点时](\d{1,2})分?)?\s*(?:到|至|[-—~～])\s*(?:(上午|中午|下午|晚上|晚间)\s*)?(\d{1,2})(?:[:：点时](\d{1,2})分?)?(?!\d)"
)
FULL_RANGE = re.compile(
    r"(\d{4}[-/]\d{1,2}[-/]\d{1,2})\s+(\d{1,2}:\d{2})\s*(?:到|至|[-—~～])\s*(?:(\d{4}[-/]\d{1,2}[-/]\d{1,2})\s+)?(\d{1,2}:\d{2})"
)
DATE_ISO = re.compile(r"(?<!\d)(\d{4})[-/]([01]?\d)[-/]([0-3]?\d)(?!\d)")
DATE_CN = re.compile(r"(?<!\d)([01]?\d)月([0-3]?\d)[日号]?")
COURSE_MENTION = re.compile(r"(?:的)?课(?:程)?|上课|早八|晚自习|第?[一二三四五六七八九十\d]+(?:[-—~至到]?[一二三四五六七八九十\d]*)节")
POINTED_COURSE = re.compile(r"(?:这|那)(?:个|节|门|堂|次)?课|刚才(?:查到)?的课|刚刚的课|这节|那节")
COURSE_CHOICE = re.compile(r"(?:选|就|改成)?(?:第([一二两三四五六七八九十\d]+)(?:门|节|个|堂)|最后一(?:门|节|个|堂))课?")
SECTION_RANGE = re.compile(r"第?\s*([一二三四五六七八九十\d]{1,2})\s*(?:[-—~至到、,，]?\s*([一二三四五六七八九十\d]{1,2}))?\s*节")
COLLOQUIAL_ILLNESS = re.compile(
    r"(?:我|今天|昨晚|突然|有点|身体)?(生病了?|发烧了?|感冒了?|头疼|头痛|肚子疼|胃疼|胃痛|牙疼|牙痛|身体不适|不舒服|去(?:校)?医院[^\s，,。；;]{0,10})"
)
GENERAL_LEAVE_REASON = re.compile(r"临时有事|个人事务|个人有事|家里有事|家中有事|家庭事务|有事")
REASON_TEMPLATES = {
    "health": (
        "因身体不适，现提交本次请假申请。",
        "目前身体状况不佳，特申请请假。",
        "因个人身体原因，申请这段时间请假。",
        "身体有些不适，现申请本次请假。",
    ),
    "personal": (
        "有个人事务需要处理，现申请请假。",
        "因个人事务安排，申请这段时间请假。",
        "这段时间需处理个人事务，特此请假。",
        "个人事务需要处理，现提交本次请假申请。",
    ),
    "family": (
        "有家庭事务需要处理，现申请请假。",
        "因家中事务安排，申请这段时间请假。",
        "这段时间需处理家中事务，特此请假。",
        "家中有事务需要处理，现提交本次请假申请。",
    ),
}
OTHER_TOPIC = re.compile(r"加课|添加课程|课程草稿|天气|带伞|下雨|气温|空教室|自习室|成绩|绩点|GPA|培养方案|公告|通知|二课|第二课堂|学时|比赛|竞赛官网|课表|食堂|图书馆|长期备注")
TRAVEL = re.compile(r"校内请假|离开本市|出市|(?:不|需要|想要|要)?离校|不出校|出校门")
DATE_WORD = re.compile(r"今天|今日|明天|明日|后天|(?:下)?(?:周|星期)[一二三四五六日天]")
CLEARABLE = {"请假原因": ("reason",), "原因": ("reason",), "事由": ("reason",),
             "请假时间": ("start", "end"), "起止时间": ("start", "end"), "时间": ("start", "end"),
             "开始时间": ("start",), "结束时间": ("end",), "离校目的地": ("destination",), "目的地": ("destination",),
             "请假类型": ("leave_type",), "离校状态": ("out",)}
CLEAR_FIELD = re.compile(r"(?:^|[，,。；;])\s*(?:请|帮我|把|将)*\s*(?:(?:清空|删掉|删除|不要填)\s*(?P<after>"
                         + "|".join(CLEARABLE) + r")|(?P<before>" + "|".join(CLEARABLE)
                         + r")\s*(?:清空|删掉|不填|先不填))\s*(?=$|[，,。；;！!])")

UNIT_TIMES: dict[int, tuple[str, str]] = {
    1: ("08:00", "08:45"),
    2: ("08:55", "09:40"),
    3: ("10:00", "10:45"),
    4: ("10:55", "11:40"),
    5: ("14:00", "14:45"),
    6: ("14:55", "15:40"),
    7: ("16:00", "16:45"),
    8: ("16:55", "17:40"),
    9: ("17:50", "18:35"),
    10: ("19:20", "20:05"),
    11: ("20:15", "21:00"),
    12: ("21:10", "21:55"),
}

CN_NUMBERS = {"一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10, "十一": 11, "十二": 12}

class _JavaLeaveRow(BaseModel):
    id: str
    type: str = ""
    status: str = ""
    actStatus: str = ""
    start: str = ""
    end: str = ""
    reason: str = ""

    @property
    def phase(self) -> str:
        return self.actStatus or (self.status if self.status in {"5", "6", "7"} else "")

    @property
    def label(self) -> str:
        if self.status in {"2", "5", "6", "7", "9"}:
            return {"4": "已驳回", "5": "即将休假", "6": "正在休假中", "7": "销假逾期",
                    "8": "已完成", "10": "逾期自动驳回", "100": "已过期"}.get(self.phase, "审批通过")
        return {"1": "审批中", "3": "已驳回", "4": "已完成", "10": "逾期自动驳回"}.get(self.status, "待核实")


class _JavaLeavePage(BaseModel):
    rows: list[_JavaLeaveRow] = Field(default_factory=list)
    more: bool = False


class _JavaUnreportedItem(BaseModel):
    leave: _JavaLeaveRow
    out: bool = False
    reportPlaces: list[str] = Field(default_factory=list)


class _JavaUnreportedResponse(BaseModel):
    items: list[_JavaUnreportedItem]
    partial: bool = False


class _JavaCheckinTask(BaseModel):
    group: str
    id: str = ""
    instanceId: str = ""
    name: str = ""
    start: str = ""
    end: str = ""
    status: str = ""


class _JavaCheckinDay(BaseModel):
    channel: str
    tasks: list[_JavaCheckinTask] = Field(default_factory=list)
    available: bool = False


class _JavaCheckinDays(BaseModel):
    items: list[_JavaCheckinDay]


def route(question: str, prior_leave: dict | None = None) -> str | None:
    text = question.strip()
    if CANCEL_LEAVE.search(text) and ("草稿" in text or "假单" not in text and prior_leave and prior_leave.get("active")):
        return "CANCEL"
    if WITHDRAW_LEAVE.search(text) and "草稿" not in text:
        return "WITHDRAW"
    if CANCEL_LEAVE.search(text):
        return "CANCEL"
    if FINISH_LEAVE.fullmatch(text):
        return "COMPLETE"
    if CHECKIN.search(text) and not re.search(r"二课|第二课堂", text):
        return "CHECKIN"
    if REPORT.search(text):
        return "REPORT"
    if RECORDS.search(text):
        return "RECORDS"
    if NO_LEAVE.search(text):
        return None
    if RESTART_LEAVE.search(text):
        return "DRAFT"
    if APPLY.search(text) and (TRAVEL.search(text) or APPLY_CUE.search(text) or POINTED_COURSE.search(text) or COURSE_CHOICE.search(text) or re.fullmatch(r"(?:我要|我想|帮我)?请假[。！!？? ]*", text)):
        return "DRAFT"
    if prior_leave and prior_leave.get("active"):
        if _is_leave_follow_up(text, prior_leave):
            return "DRAFT"
    return None


def _is_leave_follow_up(text: str, prior_leave: dict) -> bool:
    if looks_like_follow_up(text):
        return True
    if OTHER_TOPIC.search(text):
        return False
    step = prior_leave.get("step")
    if step == "REASON" and re.match(r"^(?:家里|家中|家人|家庭|个人|身体|因|有(?:事|急事)|临时有事)", text) and not text.endswith(("?", "？")):
        return True
    if step == "DESTINATION" and "/" in text:
        return True
    return False


def validated_time(value: str | None) -> str | None:
    if value is not None:
        try:
            datetime.strptime(value, "%Y-%m-%d %H:%M")
            return value
        except ValueError:
            pass
    return None


def _parse_cn_int(token: str) -> int | None:
    token = token.strip()
    if token.isdigit():
        return int(token)
    if token in CN_NUMBERS:
        return CN_NUMBERS[token]
    if re.fullmatch(r"[二三四五六七八九]?十[一二三四五六七八九]?", token):
        tens, ones = token.split("十")
        return CN_NUMBERS.get(tens, 1) * 10 + CN_NUMBERS.get(ones, 0)
    return None


def clock_numbers(text: str) -> str:
    def replace(match: re.Match) -> str:
        hour = _parse_cn_int(match[1])
        minute = 30 if match[2] == "半" else _parse_cn_int((match[2] or "0").removesuffix("分"))
        return f"{hour}:{minute:02d}" if hour is not None and minute is not None else match[0]

    return re.sub(r"(?<![\d:：])([一二三四五六七八九十两]{1,3}|\d{1,2})(?:点|时)(半|[一二三四五六七八九十两\d]{1,3}分)?", replace, text)


def clock_range(text: str) -> re.Match | None:
    return next((match for match in TIME_RANGE.finditer(text)
                 if match[2] or match[5] or re.search(r"(?:上午|下午|中午|晚上|凌晨)\s*$", text[:match.start()])), None)


def looks_like_follow_up(text: str) -> bool:
    """Detect task-shaped fragments without routing general questions into a leave draft."""
    if text.rstrip().endswith(("?", "？")):
        return False
    if REASON_EXPLICIT.match(text) or CLEAR_FIELD.search(text):
        return True
    if OTHER_TOPIC.search(text):
        return False
    if (DESTINATION_EXPLICIT.search(text)
            or TIME_EXPLICIT_PREFIX.search(text) or FULL_RANGE.search(text) or clock_range(clock_numbers(text))):
        return True
    if re.fullmatch(r"(?:改成|改为|我|是)?(?:不离校|不出校|需要离校|要离校|离开本市|出市|校内请假)[。！! ]*", text):
        return True
    return bool(re.fullmatch(r"(?:(?:我的话|我|因为|因|要|需要|想|得|身体|有点)\s*)*"
                            r"(?:生病了?|发烧了?|感冒了?|[头胃牙肚子]{1,2}疼|身体不适|不舒服|去(?:校)?医院(?:看病|复诊|检查|就诊)?)(?:了)?[。！! ]*", text))


def complete_leave_reason(reason: str, previous: str | None = None) -> str:
    phrase = reason.strip(" ，,。；;！!？?")
    if not phrase:
        return ""
    if phrase in {"生病", "生病了", "身体不适", "不舒服", "身体不舒服"}:
        options = REASON_TEMPLATES["health"]
    elif phrase in {"家里有事", "家中有事", "家庭事务"}:
        options = REASON_TEMPLATES["family"]
    elif phrase in {"有事", "临时有事", "个人有事", "个人事务"}:
        options = REASON_TEMPLATES["personal"]
    else:
        # Keep specific details verbatim and only add language about the leave request.
        options = (
            f"本次请假原因是{phrase}，现提交请假申请。",
            f"因{phrase}，申请在所填时段内请假。",
            f"因{phrase}，特提出本次请假申请。",
            f"现申请在所填时段请假，事由为{phrase}。",
        )
    return random.choice([option for option in options if option != previous])


def _extract_target_date(question: str, now: datetime) -> date | None:
    if match := DATE_ISO.search(question):
        try:
            return date(int(match[1]), int(match[2]), int(match[3]))
        except ValueError:
            return None
    if match := DATE_CN.search(question):
        month, day_num = int(match[1]), int(match[2])
        year = now.year + (1 if month < now.month - 6 else 0)
        try:
            return date(year, month, day_num)
        except ValueError:
            return None
    for word, offset in (("大后天", 3), ("后天", 2), ("明天", 1), ("明日", 1), ("今天", 0), ("今日", 0)):
        if word in question:
            return now.date() + timedelta(days=offset)
    wk_match = re.search(r"(下)?(?:周|星期)([一二三四五六日天])", question)
    if wk_match:
        target_wd = "一二三四五六日".index("日" if wk_match[2] == "天" else wk_match[2])
        cur_wd = now.date().weekday()
        days_ahead = (target_wd - cur_wd) % 7
        if wk_match[1] == "下":
            days_ahead = (target_wd - cur_wd) + 7 if target_wd >= cur_wd else (target_wd - cur_wd) + 7
        elif days_ahead == 0:
            days_ahead = 7
        return now.date() + timedelta(days=days_ahead)
    return None


def fallback(question: str, now: datetime, prior_step: str | None = None, prior_start: str | None = None) -> LeaveDraftFields:
    """Deterministic extraction of explicit dates, times, sections, travel flags, and user reason."""
    clean_q = clock_numbers(TIME_EXPLICIT_PREFIX.sub("", question.strip()))
    start = end = None

    if full := FULL_RANGE.search(clean_q):
        d1 = "-".join(p.zfill(2) for p in re.split(r"[-/]", full[1]))
        d2 = "-".join(p.zfill(2) for p in re.split(r"[-/]", full[3])) if full[3] else d1
        h1, m1 = map(int, full[2].split(":"))
        h2, m2 = map(int, full[4].split(":"))
        start = validated_time(f"{d1} {h1:02d}:{m1:02d}")
        end = validated_time(f"{d2} {h2:02d}:{m2:02d}")

    day = _extract_target_date(clean_q, now)
    if not day and prior_start and not (DATE_ISO.search(clean_q) or DATE_CN.search(clean_q) or DATE_WORD.search(clean_q)):
        day = date.fromisoformat(prior_start[:10])
    if not start and day:
        if times := clock_range(clean_q):
            prefix = clean_q[:times.start()]
            period1_m = re.search(r"(上午|中午|下午|晚上|晚间|凌晨)\s*$", prefix)
            period1 = period1_m[1] if period1_m else ""
            period2 = times[3] or period1
            h1, m1 = int(times[1]), int(times[2] or 0)
            h2, m2 = int(times[4]), int(times[5] or 0)
            if period1 in {"下午", "晚上", "晚间"} and 1 <= h1 < 12:
                h1 += 12
            if period2 in {"下午", "晚上", "晚间"} and 1 <= h2 < 12:
                h2 += 12
            elif h2 < h1 and 1 <= h2 <= 11:
                h2 += 12
            start = validated_time(f"{day.isoformat()} {h1:02d}:{m1:02d}")
            end = validated_time(f"{day.isoformat()} {h2:02d}:{m2:02d}")
        elif sec_m := SECTION_RANGE.search(clean_q):
            s1 = _parse_cn_int(sec_m[1])
            s2 = _parse_cn_int(sec_m[2]) if sec_m[2] else s1
            if s1 and s2 and 1 <= s1 <= s2 <= 12:
                start = validated_time(f"{day.isoformat()} {UNIT_TIMES[s1][0]}")
                end = validated_time(f"{day.isoformat()} {UNIT_TIMES[s2][1]}")
        elif "全天" in clean_q or "一整天" in clean_q:
            start = f"{day.isoformat()} 08:00"
            end = f"{day.isoformat()} 21:55"

    raw_reason: str | None = None
    if m_reason := REASON_EXPLICIT.search(question):
        part = re.split(r"[，,]\s*(?:不离校|不出校|离校|需要离校|今天|明天|后天|目的地)", m_reason[1])[0].strip()
        raw_reason = part
    elif m_ill := COLLOQUIAL_ILLNESS.search(question):
        raw_reason = m_ill[1].strip()
    elif APPLY.search(question) and (general := GENERAL_LEAVE_REASON.search(question)):
        raw_reason = general[0]
    elif prior_step == "REASON" and re.match(r"^(?:家里|家中|家人|家庭|个人|身体|有(?:事|急事)|临时有事)", question):
        stripped = question.strip()
        if not APPLY.fullmatch(stripped) and not TIME_RANGE.search(stripped) and not FULL_RANGE.search(stripped):
            raw_reason = stripped

    destination = None
    if m_dest := DESTINATION_EXPLICIT.search(question):
        destination = m_dest[1].strip()
    elif prior_step == "DESTINATION" and "/" in question:
        destination = question.strip()

    leave_type: Literal["IN_CAMPUS", "OUT_OF_CITY"] | None = (
        "OUT_OF_CITY" if ("离开本市" in question or "出市" in question) else
        "IN_CAMPUS" if "校内请假" in question else None
    )
    out = (
        False if re.search(r"不离校|不出校", question) else
        True if ("离开本市" in question or "出市" in question or "出校门" in question or re.search(r"(?<!不)离校", question)) else
        False if leave_type == "IN_CAMPUS" else None
    )
    return LeaveDraftFields(
        leave_type=leave_type,
        start=start if end else None,
        end=end if start else None,
        reason=raw_reason[:1000] if raw_reason else None,
        out=out,
        destination=destination,
    )


async def _displayed_course(question: str, refs: list, private: PrivateCampus | None):
    """Re-read an owned occurrence. A stale card must never silently change the leave window."""
    if not refs or not private or not private.bearer:
        return None, "没有可核对的课次，请先查课表或直接告诉我日期和时间。"
    if choice := COURSE_CHOICE.search(question):
        index = _parse_cn_int(choice[1]) if choice[1] else len(refs)
        candidates = refs[index - 1:index] if index else []
    else:
        named = [ref for ref in refs if ref[1] in question]
        candidates = named or refs
    if len(candidates) != 1:
        return None, f"上次展示了 {len(refs)} 个课次，请按卡片顺序选择，例如「第1门」。"
    return await verified_course(private, candidates[0])


async def _resolve_course_window(
    question: str,
    day: date,
    private: PrivateCampus | None,
) -> tuple[str | None, str | None, list[str]]:
    """When user asks to take leave for classes (e.g. '明天下午的课'), match only verified timetable data."""
    period = next((p for p in ("上午", "下午", "晚上", "晚间", "全天", "一整天") if p in question), None)
    if not COURSE_MENTION.search(question):
        return None, None, []

    matched_courses: list[str] = []
    if private and private.bearer:
        try:
            timetable = await private.get_my_schedule(day, day)
            if timetable.status != "READY":
                return None, None, []
            day_courses = [occ.course for occ in timetable.courses if occ.course.date == day]
            if period == "上午":
                day_courses = [c for c in day_courses if c.startTime.strftime("%H:%M") < "12:30"]
            elif period == "下午":
                day_courses = [c for c in day_courses if "12:00" <= c.startTime.strftime("%H:%M") < "18:45"]
            elif period in {"晚上", "晚间"}:
                day_courses = [c for c in day_courses if c.startTime.strftime("%H:%M") >= "18:00"]
            if day_courses:
                day_courses.sort(key=lambda c: c.startTime)
                earliest = day_courses[0].startTime.strftime("%H:%M")
                latest = max(c.endTime.strftime("%H:%M") for c in day_courses)
                matched_courses = [
                    f"{c.courseName}（{c.startTime.strftime('%H:%M')}–{c.endTime.strftime('%H:%M')}）"
                    for c in day_courses[:6]
                ]
                return f"{day.isoformat()} {earliest}", f"{day.isoformat()} {latest}", matched_courses
        except ToolError:
            return None, None, []

    return None, None, []


async def action(
    kind: str,
    question: str,
    clock: datetime,
    model,
    request_id,
    *,
    private: PrivateCampus | None = None,
    prior_leave: dict | None = None,
    course_refs: list | None = None,
) -> tuple[LeaveAction | None, str, list[ClarificationOption], Literal["ACADEMIC", "SECOND_CLASSROOM", "CPDAILY"] | None, str]:
    """Execute leave/report/records/checkin orchestration without sending unconfirmed campus writes."""
    if kind in {"CANCEL", "COMPLETE"}:
        return (
            LeaveDraftAction(active=False),
            ("已结束对应的请假草稿。" if kind == "COMPLETE" else
             "已取消当前请假草稿，未向今日校园提交任何信息。" if prior_leave else "当前没有进行中的请假草稿。"),
            [],
            None,
            "CHAT",
        )

    if kind == "WITHDRAW":
        return (
            LeaveRecordsAction(kind="RECORDS", pending_withdraw=True),
            "打开待审批假条，选择要撤销的申请。请核对假条和审批状态，再点击确认撤回。",
            [],
            None,
            "ACTION",
        )

    if kind == "CHECKIN":
        if private and private.bearer:
            try:
                raw_resp = await private.http.get("/api/v1/cpdaily/checkins", headers={"Authorization": private.bearer})
                if raw_resp.status_code == 409 and raw_resp.json().get("code") == "CPDAILY_SESSION_REQUIRED":
                    return (
                        LeaveRecordsAction(kind="CHECKIN"),
                        "查看今日查寝任务需要先授权今日校园，点击下方入口即可完成授权。",
                        [],
                        "CPDAILY",
                        "ACTION",
                    )
                if raw_resp.status_code == 200:
                    days = [_JavaCheckinDay.model_validate(item) for item in raw_resp.json()]
                    unsigned = [t for d in days for t in d.tasks if t.group == "unSignedTasks"]
                    signed = [t for d in days for t in d.tasks if t.group == "signedTasks"]
                    if unsigned:
                        names = "、".join(f"「{t.name or '查寝'}」（截止 {t.end or '待定'}）" for t in unsigned[:3])
                        return (
                            LeaveRecordsAction(kind="CHECKIN"),
                            f"你今天有 {len(unsigned)} 项待签查寝任务：{names}。点击下方卡片查看签到围栏与详情。",
                            [],
                            None,
                            "ACTION",
                        )
                    return (
                        LeaveRecordsAction(kind="CHECKIN"),
                        f"今日暂无未签查寝任务（已完成签到 {len(signed)} 项）。点击下方卡片可查看各通道查寝明细与月度出勤统计。",
                        [],
                        None,
                        "ACTION",
                    )
            except Exception:
                pass
        return (
            LeaveRecordsAction(kind="CHECKIN"),
            "点下方卡片查看辅导员签到、专用查寝与宿管查寝任务及月度统计。",
            [],
            None,
            "ACTION",
        )

    if kind == "REPORT":
        if private and private.bearer:
            try:
                # Allow the bounded school scan and its final in-flight detail read to finish.
                resp = await private.http.get("/api/v1/cpdaily/leaves/unreported", headers={"Authorization": private.bearer},
                                              timeout=httpx.Timeout(10, connect=1))
                if resp.status_code == 409 and resp.json().get("code") == "CPDAILY_SESSION_REQUIRED":
                    return (
                        LeaveReportAction(),
                        "办理销假需要先连接今日校园授权，授权后可查看本人待销假假条。",
                        [],
                        "CPDAILY",
                        "ACTION",
                    )
                if resp.status_code == 200:
                    parsed = _JavaUnreportedResponse.model_validate(resp.json())
                    items = [
                        LeaveReportItem(
                            id=it.leave.id,
                            type=it.leave.type or "请假",
                            start=it.leave.start,
                            end=it.leave.end,
                            reason=it.leave.reason,
                            out=it.out,
                            act_status=it.leave.phase,
                            report_places=it.reportPlaces,
                        )
                        for it in parsed.items
                    ]
                    if not items:
                        return (
                            LeaveReportAction(partial=parsed.partial),
                            "部分假条未能核实销假资格，请打开请假记录或今日校园核对。"
                            if parsed.partial else "当前未查到学校允许办理销假的假条。你可以点击下方卡片查看请假记录。",
                            [],
                            None,
                            "ACTION",
                        )
                    first = items[0]
                    report_act = LeaveReportAction(
                        leaves=items,
                        selected_leave_id=first.id,
                        partial=parsed.partial,
                    )
                    overdue = sum(item.act_status == "7" for item in items)
                    tip = f"，其中 {overdue} 张销假逾期" if overdue else ""
                    warning = "部分假条尚未核实，请同时查看请假记录。" if parsed.partial else ""
                    return (
                        report_act,
                        f"已找到 {len(items)} 张可办理销假的假条{tip}。{warning}请核对假条，点击「确认销假」，青途会在手机上读取本次定位。",
                        [],
                        None,
                        "ACTION",
                    )
            except Exception:
                pass
        return (
            LeaveReportAction(),
            "点下面的卡片查看本人已批准的未销假假条。确认后由青途获取手机实时位置。",
            [],
            None,
            "ACTION",
        )

    if kind == "RECORDS":
        if private and private.bearer:
            try:
                resp = await private.http.get("/api/v1/cpdaily/leaves?page=1", headers={"Authorization": private.bearer})
                if resp.status_code == 409 and resp.json().get("code") == "CPDAILY_SESSION_REQUIRED":
                    return (
                        LeaveRecordsAction(kind="RECORDS"),
                        "查看请假审批进度需要先授权今日校园，点击下方按钮完成授权。",
                        [],
                        "CPDAILY",
                        "ACTION",
                    )
                if resp.status_code == 200:
                    page = _JavaLeavePage.model_validate(resp.json())
                    if page.rows:
                        latest = page.rows[0]
                        return (
                            LeaveRecordsAction(kind="RECORDS"),
                            f"你最近一条请假单（{latest.type or '请假'} · {latest.start} 至 {latest.end}）当前状态为「{latest.label}」。点击下方卡片查看完整审批记录。",
                            [],
                            None,
                            "ACTION",
                        )
            except Exception:
                pass
        return (
            LeaveRecordsAction(kind="RECORDS"),
            "点下面的卡片查看学校返回的请假记录和审批进度。",
            [],
            None,
            "ACTION",
        )

    # Draft extraction, including explicit corrections across turns
    now = clock.astimezone(SHANGHAI)
    prior = LeaveDraftAction.model_validate(prior_leave) if prior_leave and prior_leave.get("active") and not RESTART_LEAVE.search(question) else None
    clear = {field for match in CLEAR_FIELD.finditer(question) for field in CLEARABLE[match['after'] or match['before']]}
    defaults = fallback(question, now, prior.step if prior else None, prior.start if prior else None)
    patch = defaults.model_dump(exclude_none=True)
    extracted = LeaveDraftFields()
    explicit_time = bool(clock_range(clock_numbers(question)) or FULL_RANGE.search(question)
                         or TIME_EXPLICIT_PREFIX.search(question) or SECTION_RANGE.search(question))
    known_follow_up = bool(clear or looks_like_follow_up(question))
    explicit_range = bool(FULL_RANGE.search(question) or clock_range(clock_numbers(question)))
    target_day = _extract_target_date(question, now)
    referring = bool(POINTED_COURSE.search(question) or (not target_day and (
        COURSE_CHOICE.search(question) or any(ref[1] and ref[1] in question for ref in course_refs or []))))
    needs_model = not referring and not clear and (explicit_time and not explicit_range and not {"start", "end"} <= patch.keys()
                                or not known_follow_up and not prior and not patch and len(question.strip("。！!？? ")) > 8)

    if needs_model and callable(getattr(model, "complete", None)):
        payload = {
            "response_format": {"type": "json_object"},
            "messages": [
                {
                    "role": "system",
                    "content": (
                        "AUST_LEAVE_DRAFT_V1。只抽取本次用户明确提供的请假信息。"
                        "输出 JSON，字段仅有 leave_type（IN_CAMPUS、OUT_OF_CITY 或 null）、start、end、reason、out、destination。"
                        "用给定北京时间解析今天、明天及明确口语时间；日期和时分明确时输出 YYYY-MM-DD HH:mm。"
                        "仅说上午、下午、半天、全天且未提上课时保留 null。事由和目的地用用户原话子串。"
                        "不要猜人、电话、地址、事由、类型、时间或是否离校，不要输出任何提交或确认指令。"
                    ),
                },
                {
                    "role": "user",
                    "content": json.dumps(
                        {"beijing_time": now.strftime("%Y-%m-%d %H:%M"), "question": question},
                        ensure_ascii=False,
                    ),
                },
            ],
        }
        try:
            async with asyncio.timeout(5):
                result = await model.complete(payload, request_id, retry=False)
                raw = result.get("content") if isinstance(result, dict) else None
                if isinstance(raw, str) and len(raw) <= 3500:
                    extracted = LeaveDraftFields.model_validate_json(raw)
        except (ModelError, TimeoutError, ValueError):
            pass

    matched_courses: list[str] = list(prior.matched_courses) if prior else []
    if explicit_time and (target_day or prior and prior.start) and extracted.start and extracted.end:
        for field in ("start", "end"):
            if value := validated_time(getattr(extracted, field)):
                patch.setdefault(field, value)
    if extracted.reason and extracted.reason.strip() in question and not APPLY.fullmatch(extracted.reason.strip()):
        patch.setdefault("reason", extracted.reason.strip())
    if extracted.destination and extracted.destination in question and "/" in extracted.destination:
        patch.setdefault("destination", extracted.destination)
    courses = []
    course_notice = ""
    if not clear.intersection({"start", "end"}) and not (explicit_range and {"start", "end"} <= patch.keys()):
        if referring:
            course, course_notice = await _displayed_course(question, course_refs or [], private)
            if course and (not target_day or target_day == course.date):
                if explicit_range:
                    timed = fallback(question, now, prior_start=course.date.isoformat())
                    patch.update(start=timed.start, end=timed.end)
                else:
                    patch.update(start=f"{course.date} {course.startTime:%H:%M}", end=f"{course.date} {course.endTime:%H:%M}")
                    courses = [f"{course.courseName}（{course.startTime:%H:%M}–{course.endTime:%H:%M}）"]
            else:
                patch.update(start=None, end=None)
                course_notice = course_notice or "所说日期和课次不一致，请重新核对。"
        elif not {"start", "end"} <= patch.keys() and target_day and COURSE_MENTION.search(question):
            start, end, courses = await _resolve_course_window(question, target_day, private)
            patch.update(start=start, end=end)
            if not courses:
                course_notice = "未能核实该时段的课次，请核对课表或直接填写时间。"
    old = prior.model_dump(include=set(LeaveDraftFields.model_fields)) if prior else {}
    if "reason" not in clear and (reason := patch.get("reason", old.get("reason"))) and len(reason.strip()) < 10:
        patch["reason"] = complete_leave_reason(reason, old.get("reason"))
    patch.update(dict.fromkeys(clear))
    fields = LeaveDraftFields.model_validate(old | patch)
    invalid_time = bool(fields.start and fields.end and fields.start >= fields.end)
    if invalid_time:
        fields = fields.model_copy(update={"start": old.get("start"), "end": old.get("end")})
    elif {"start", "end"}.intersection(patch):
        matched_courses = courses

    missing = []
    if not fields.leave_type or fields.leave_type == "OUT_OF_CITY" and fields.out is False:
        missing.append("leave_type")
    if not fields.start:
        missing.append("start")
    if not fields.end:
        missing.append("end")
    if not fields.reason:
        missing.append("reason")
    if fields.out and (not fields.destination or len([part for part in fields.destination.split("/") if part.strip()]) < 4):
        missing.append("destination")
    if "reason" in missing:
        step = "REASON"
    elif "start" in missing or "end" in missing:
        step = "TIME"
    elif "leave_type" in missing:
        step = "TYPE"
    elif "destination" in missing:
        step = "DESTINATION"
    else:
        step = "CONFIRM"
    labels = {"leave_type": "请假类型", "start": "起止时间", "end": "起止时间", "reason": "请假原因", "destination": "离校目的地"}
    answer = ("还需补充或核对" + "、".join(dict.fromkeys(labels[field] for field in missing)) + "。") if missing else "请在正式请假表单核对已识别的信息。"
    if course_notice:
        answer = course_notice + answer
    elif courses:
        if missing == ["leave_type", "reason"]:
            answer = "还需要请假类型和原因。你想请什么假？原因是什么？"
        answer = f"已按 {fields.start[:10]} 的{'、'.join(courses)}预填请假时间。" + answer
    if invalid_time:
        answer = "结束时间须晚于开始时间。现有请假时间已保留，请重新补充。"
    draft = LeaveDraftAction(**fields.model_dump(), task_id=prior.task_id if prior else None,
                             created_at=prior.created_at if prior else None,
                             step=step, missing_fields=missing, matched_courses=matched_courses)
    return draft, answer, [], None, "CLARIFY" if missing or invalid_time else "ACTION"
