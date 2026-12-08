"""Conversational and card-driven Today's Campus (Cpdaily) leave, report-back, and check-in assistant."""
from __future__ import annotations

import asyncio
import json
import re
from datetime import date, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field

from app.agent.services import PrivateCampus, ToolError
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

CANCEL_LEAVE = re.compile(r"^(?:取消|放弃|关闭|退出)请假[草稿单]*[。！! ]*$|^不请假了[。！! ]*$")
CHECKIN = re.compile(r"查寝|晚归签到|宿舍签到|宿管查寝")
REPORT = re.compile(r"销假|请假.{0,8}(?:返校|结束)")
RECORDS = re.compile(r"请假.{0,8}(?:记录|进度|状态|审批|通过了吗)|假条.{0,8}(?:记录|进度|状态|审批)|查.{0,8}假条")
APPLY = re.compile(r"请(?:个|一天|半天|两天|一节课|两节课)?假|申请.{0,5}假条|填.{0,6}(?:请假单|假条)|开.{0,4}假条")
APPLY_CUE = re.compile(
    r"申请|帮我|我要|我想|想要|替我|填|今天|明天|后天|大后天|周[一二三四五六日天]|星期[一二三四五六日天]|"
    r"[0-9一二三四五六七八九十两]点|第?[0-9一二三四五六七八九十]+节|生病|发烧|感冒|不舒服|医院|就医|有事|因为|由于|[:：]"
)

REASON_EXPLICIT = re.compile(r"(?:因为|由于|(?:请假)?(?:事由|原因)(?:是|为|[:：]))\s*([^。\n；;！!？?]+)")
DESTINATION_EXPLICIT = re.compile(r"(?:目的地|去往|前往地址)(?:是|为|[:：])\s*([^\s，,。；;！!？?]+/[^\s，,。；;！!？?]+)")
TIME_EXPLICIT_PREFIX = re.compile(r"^(?:请假时间|时间)(?:是|为|选|[:：])\s*")
TIME_RANGE = re.compile(
    r"(?<!\d)(\d{1,2})(?:[:：点时](\d{1,2})分?)?\s*(?:到|至|[-—~～])\s*(?:(上午|中午|下午|晚上|晚间)\s*)?(\d{1,2})(?:[:：点时](\d{1,2})分?)?(?!\d)"
)
FULL_RANGE = re.compile(
    r"(\d{4}[-/]\d{1,2}[-/]\d{1,2})\s+(\d{1,2}:\d{2})\s*(?:到|至|[-—~～])\s*(?:(\d{4}[-/]\d{1,2}[-/]\d{1,2})\s+)?(\d{1,2}:\d{2})"
)
DATE_ISO = re.compile(r"(?<!\d)(\d{4})[-/]([01]?\d)[-/]([0-3]?\d)(?!\d)")
DATE_CN = re.compile(r"(?<!\d)([01]?\d)月([0-3]?\d)[日号]?")
COURSE_MENTION = re.compile(r"(?:的)?课(?:程)?|上课|早八|晚自习|第?[一二三四五六七八九十\d]+(?:[-—~至到]?[一二三四五六七八九十\d]*)节")
SECTION_RANGE = re.compile(r"第?\s*([一二三四五六七八九十\d]{1,2})\s*(?:[-—~至到、,，]?\s*([一二三四五六七八九十\d]{1,2}))?\s*节")
COLLOQUIAL_ILLNESS = re.compile(
    r"(?:我|今天|昨晚|突然|有点|身体)?(生病了?|发烧了?|感冒了?|头疼|头痛|肚子疼|胃疼|胃痛|牙疼|牙痛|身体不适|不舒服|去(?:校)?医院[^\s，,。；;]{0,10})"
)
OTHER_TOPIC = re.compile(r"加课|添加课程|课程草稿|天气|带伞|下雨|气温|空教室|自习室|成绩|绩点|GPA|培养方案|公告|通知|二课|第二课堂|学时|比赛|竞赛官网")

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

PERIOD_WINDOWS: dict[str, tuple[str, str]] = {
    "上午": ("08:00", "11:40"),
    "下午": ("14:00", "17:40"),
    "晚上": ("19:20", "21:55"),
    "晚间": ("19:20", "21:55"),
    "全天": ("08:00", "21:55"),
    "一整天": ("08:00", "21:55"),
}

CN_NUMBERS = {"一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10, "十一": 11, "十二": 12}

class _JavaLeaveRow(BaseModel):
    id: str
    type: str = ""
    status: str = ""
    start: str = ""
    end: str = ""
    reason: str = ""


class _JavaLeavePage(BaseModel):
    rows: list[_JavaLeaveRow] = Field(default_factory=list)
    more: bool = False


class _JavaUnreportedItem(BaseModel):
    leave: _JavaLeaveRow
    out: bool = False
    autoReport: bool = False
    reportPlaces: list[str] = Field(default_factory=list)


class _JavaUnreportedResponse(BaseModel):
    items: list[_JavaUnreportedItem] = Field(default_factory=list)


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
    if CANCEL_LEAVE.search(text):
        return "CANCEL"
    if CHECKIN.search(text) and not re.search(r"二课|第二课堂", text):
        return "CHECKIN"
    if REPORT.search(text):
        return "REPORT"
    if RECORDS.search(text):
        return "RECORDS"
    if APPLY.search(text) and (APPLY_CUE.search(text) or re.fullmatch(r"(?:我要|我想|帮我)?请假[。！!？? ]*", text)):
        return "DRAFT"
    if prior_leave and prior_leave.get("active") and not OTHER_TOPIC.search(text):
        if _is_leave_follow_up(text, prior_leave):
            return "DRAFT"
    return None


def _is_leave_follow_up(text: str, prior_leave: dict) -> bool:
    if REASON_EXPLICIT.search(text) or DESTINATION_EXPLICIT.search(text):
        return True
    if TIME_EXPLICIT_PREFIX.search(text) or FULL_RANGE.search(text) or TIME_RANGE.search(text):
        return True
    if any(w in text for w in ("校内请假", "离开本市", "不离校", "不出校", "需要离校", "离校")):
        return True
    if any(w in text for w in ("今天", "明天", "后天", "上午", "下午", "晚上", "全天")) and len(text) <= 40:
        return True
    step = prior_leave.get("step")
    if step == "REASON" and 1 <= len(text) <= 200 and not text.endswith(("?", "？")):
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
    return CN_NUMBERS.get(token)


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


def fallback(question: str, now: datetime, prior_step: str | None = None) -> LeaveDraftFields:
    """Deterministic extraction of explicit dates, times, sections, travel flags, and user reason."""
    clean_q = TIME_EXPLICIT_PREFIX.sub("", question.strip())
    start = end = None

    if full := FULL_RANGE.search(clean_q):
        d1 = "-".join(p.zfill(2) for p in re.split(r"[-/]", full[1]))
        d2 = "-".join(p.zfill(2) for p in re.split(r"[-/]", full[3])) if full[3] else d1
        h1, m1 = map(int, full[2].split(":"))
        h2, m2 = map(int, full[4].split(":"))
        start = validated_time(f"{d1} {h1:02d}:{m1:02d}")
        end = validated_time(f"{d2} {h2:02d}:{m2:02d}")

    day = _extract_target_date(clean_q, now)
    if not start and day:
        if times := TIME_RANGE.search(clean_q):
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
    elif prior_step == "REASON":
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
        True if ("离开本市" in question or "需要离校" in question or re.search(r"(?<!不)离校", question)) else None
    )
    return LeaveDraftFields(
        leave_type=leave_type,
        start=start,
        end=end,
        reason=raw_reason[:1000] if raw_reason else None,
        out=out,
        destination=destination,
    )


async def _resolve_course_window(
    question: str,
    day: date,
    private: PrivateCampus | None,
) -> tuple[str | None, str | None, list[str]]:
    """When user asks to take leave for classes (e.g. '明天下午的课'), match their timetable or AUST period defaults."""
    period = next((p for p in ("上午", "下午", "晚上", "晚间", "全天", "一整天") if p in question), None)
    if not COURSE_MENTION.search(question):
        return None, None, []

    matched_courses: list[str] = []
    if private and private.bearer:
        try:
            timetable = await private.get_my_schedule(day, day)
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
            pass

    slot = PERIOD_WINDOWS.get(period or "全天", ("08:00", "21:55"))
    return f"{day.isoformat()} {slot[0]}", f"{day.isoformat()} {slot[1]}", []


async def action(
    kind: str,
    question: str,
    clock: datetime,
    model,
    request_id,
    *,
    private: PrivateCampus | None = None,
    prior_leave: dict | None = None,
) -> tuple[LeaveAction | None, str, list[ClarificationOption], Literal["ACADEMIC", "SECOND_CLASSROOM", "CPDAILY"] | None, str]:
    """Execute leave/report/records/checkin orchestration without sending unconfirmed campus writes."""
    if kind == "CANCEL":
        return (
            LeaveDraftAction(active=False),
            "已取消当前请假草稿，未向今日校园提交任何信息。",
            [],
            None,
            "CHAT",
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
                resp = await private.http.get("/api/v1/cpdaily/leaves/unreported", headers={"Authorization": private.bearer})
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
                            auto_report=it.autoReport,
                            report_places=it.reportPlaces,
                        )
                        for it in parsed.items
                    ]
                    if not items:
                        return (
                            LeaveReportAction(),
                            "当前没有查询到「审批已通过且待销假」的请假单。你可以点击下方卡片查看全部请假记录。",
                            [],
                            None,
                            "ACTION",
                        )
                    first = items[0]
                    report_act = LeaveReportAction(
                        leaves=items,
                        selected_leave_id=first.id,

                    )
                    auto_tip = "（该假条为不离校请假，到期亦支持学校自动销假）" if first.auto_report else ""
                    return (
                        report_act,
                        f"已找到 {len(items)} 张未销假请假单{auto_tip}。请核对假条，点击「确认销假」，青途会在手机上读取本次定位。",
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
                        status_map = {"1": "审批中", "2": "已撤回", "3": "审批通过（待销假）", "4": "已销假", "5": "审批驳回/流转"}
                        latest = page.rows[0]
                        label = status_map.get(latest.status, "待核实")
                        return (
                            LeaveRecordsAction(kind="RECORDS"),
                            f"你最近一条请假单（{latest.type or '请假'} · {latest.start} 至 {latest.end}）当前状态为「{label}」。点击下方卡片查看完整审批记录。",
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
    new_request = re.search(r"(?:重新|再|另|新).{0,4}(?:请假|假条)|(?:新建|新开).{0,6}(?:请假|假条)", question)
    prior = LeaveDraftAction.model_validate(prior_leave) if prior_leave and prior_leave.get("active") and not new_request else None
    defaults = fallback(question, now, prior.step if prior else None)
    extracted = LeaveDraftFields()

    if callable(getattr(model, "complete", None)):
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

    start = defaults.start or validated_time(extracted.start)
    end = defaults.end or validated_time(extracted.end)
    matched_courses: list[str] = list(prior.matched_courses) if prior else []

    target_day = _extract_target_date(question, now)
    if (not start or not end) and target_day and COURSE_MENTION.search(question):
        c_start, c_end, courses = await _resolve_course_window(question, target_day, private)
        start = start or c_start
        end = end or c_end
        if courses:
            matched_courses = courses

    if not start and prior:
        start = prior.start
    if not end and prior:
        end = prior.end
    if start and end and start >= end:
        end = None

    candidate_reason = extracted.reason if extracted.reason and extracted.reason in question else defaults.reason
    final_reason = candidate_reason or (prior.reason if prior else None)
    leave_type = defaults.leave_type or extracted.leave_type or (prior.leave_type if prior else None)
    out = defaults.out if defaults.out is not None else extracted.out
    if out is None and prior:
        out = prior.out
    if leave_type == "OUT_OF_CITY":
        out = True
    destination = (
        extracted.destination if extracted.destination and extracted.destination in question
        else defaults.destination or (prior.destination if prior else None)
    )

    missing: list[str] = []
    if not leave_type:
        missing.append("请假类型")
    if not start or not end:
        missing.append("起止时间")
    if not final_reason:
        missing.append("请假原因")
    if out and (not destination or len([part for part in destination.split("/") if part.strip()]) < 4):
        missing.append("离校目的地")
    if not final_reason:
        step = "REASON"
    elif not start or not end:
        step = "TIME"
    elif "离校目的地" in missing:
        step = "DESTINATION"
    else:
        step = "CONFIRM"
    answer = ("还需补充" + "、".join(missing) + "。") if missing else "请在正式请假表单核对已识别的信息。"
    draft = LeaveDraftAction(leave_type=leave_type, start=start, end=end, reason=final_reason, out=out,
                             destination=destination, active=True, step=step, matched_courses=matched_courses)
    return draft, answer, [], None, "CLARIFY" if missing else "ACTION"
