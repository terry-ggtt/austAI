"""Deterministic LangGraph tools for private campus services and verified time matching."""
import asyncio
import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from time import perf_counter
from typing import Callable, TypedDict, TypeVar
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from pydantic import BaseModel, Field, ValidationError, model_validator

from app.agent.telemetry import event
from app.schemas import ActivityCredit, ActivityEligibility, ActivityQuerySummary, CampusCard, ChatRequest, ChatResponse, Coverage, CreditStatus

SHANGHAI = ZoneInfo("Asia/Shanghai")
COURSES = re.compile(r"课表|什么课|哪些课|有没有课|没(?:有)?课|空闲|课程")
ACTIVITIES = re.compile(r"二课|第二课堂|我(?:已|曾经)?报名|活动\s*(?:ID|编号)", re.I)


class Course(BaseModel):
    courseName: str
    date: date
    startTime: time
    endTime: time
    classroom: str | None = None
    startUnit: int | None = None
    endUnit: int | None = None


class Occurrence(BaseModel):
    id: int
    course: Course
    manualCourseId: str | None = None
    source: str | None = None


class Timetable(BaseModel):
    status: str
    lastSyncedAt: datetime | None = None
    courses: list[Occurrence]


class Activity(BaseModel):
    id: str
    name: str
    fields: dict = Field(default_factory=dict)
    introduce: str | None = None
    credits: list[ActivityCredit] = Field(default_factory=list)
    creditStatus: CreditStatus = "UNAVAILABLE"


class EvaluatedActivity(BaseModel):
    activity: Activity
    eligibility: ActivityEligibility


class ActivityQuery(ActivityQuerySummary):
    eligibleActivities: list[EvaluatedActivity]
    otherActivities: list[EvaluatedActivity]

    @model_validator(mode="after")
    def lists(self):
        """Verify both disclosure mode and count/ID integrity before rendering."""
        rows = self.eligibleActivities + self.otherActivities
        if (len({row.activity.id for row in rows}) != len(rows) or len(self.eligibleActivities) != self.eligibleCount
                or any(not row.eligibility.canEnroll for row in self.eligibleActivities)
                or any(row.eligibility.canEnroll for row in self.otherActivities)
                or self.mode == "ELIGIBLE" and self.otherActivities
                or self.mode == "ALL" and len(rows) != self.totalCount
                or self.mode == "EXCLUDED" and (len(self.otherActivities) != self.excludedCount
                    or any(not row.eligibility.excluded for row in self.otherActivities))):
            raise ValueError("Inconsistent evaluated activities")
        return self


class ActivityPage(BaseModel):
    total: int = Field(ge=0)
    pageNum: int | None = None
    pageSize: int
    list: list[dict]


class ToolError(Exception):
    """A safe private-tool failure and optional login action from the authoritative endpoint."""

    def __init__(self, code: str, authorization: str | None = None):
        """Keep the caller-visible error code and platform, with no raw response contents."""
        super().__init__(code)
        self.authorization = authorization


ResponseModel = TypeVar("ResponseModel", bound=BaseModel)


class PrivateCampus:
    def __init__(self, http: httpx.AsyncClient, authorization: str | None):
        """Bind only this request's application Bearer to explicit Java campus reads."""
        self.http = http
        self.bearer = authorization if authorization and re.fullmatch(r"Bearer [A-Za-z0-9_-]{43}", authorization) else None

    async def read(self, path: str, schema: type[ResponseModel], params=None, *, payload=None, public=False) -> ResponseModel:
        """Read a fixed Java path and validate its typed response.

        Args:
            path: Internal API path selected by server code.
            schema: Response validator.
            params: Optional named query parameters.
            payload: Explicit draft or sync body for POST, otherwise GET.
            public: Omit application authorization for a public route.
        Returns:
            Validated Java response.
        Raises:
            ToolError: Classified authentication, timeout or contract errors.
        """
        if not public and not self.bearer:
            raise ToolError("AUTH_REQUIRED", "ACADEMIC")
        if payload is not None and path not in {
            "academic/schedule/current/sync", "academic/schedule/manual-courses/drafts",
            "academic/schedule/manual-courses/batch-drafts",
            "academic/schedule/manual-courses/assistant/operations",
            "cpdaily/approve-flow",
        } and not re.fullmatch(
                r"academic/schedule/manual-courses/(?:batch-drafts/[a-f0-9-]{36}/(?:confirm|cancel)|assistant/[a-f0-9-]{36}/revoke|assistant/operations/[a-f0-9-]{36}/(?:confirm|cancel))", path):
            raise ToolError("ACCESS_DENIED")
        started = perf_counter()
        method = "GET" if payload is None else "POST"
        attempt = 0
        status = 0
        try:
            headers = {} if public else {"Authorization": self.bearer}
            if path.startswith("academic/timetable"):
                headers["X-Aust-Require-Academic"] = "true"
            for attempt in range(2 if payload is None else 1):
                try:
                    response = await self.http.request(method, "/api/v1/" + path,
                                                       params=params, json=payload, headers=headers)
                except (httpx.ConnectError, httpx.RemoteProtocolError):
                    if payload is not None or attempt:
                        raise
                else:
                    status = response.status_code
                    if payload is not None or attempt or status != 503:
                        break
                await asyncio.sleep(0.1)
            if response.status_code == 401:
                raise ToolError("SESSION_EXPIRED", "ACADEMIC")
            if response.status_code == 409:
                code = response.json().get("code")
                if code == "EXAMS_CURRENT_TERM_ONLY" and path == "academic/exams/me":
                    raise ToolError(code)
                if code == "SECOND_CLASSROOM_NOT_BOUND":
                    raise ToolError("AUTH_REQUIRED", "SECOND_CLASSROOM")
                if code == "CPDAILY_SESSION_REQUIRED":
                    raise ToolError("AUTH_REQUIRED", "CPDAILY")
                if code in {"SECOND_CLASSROOM_UNAUTHORIZED", "SCHOOL_REAUTHENTICATION_REQUIRED"}:
                    raise ToolError("SESSION_EXPIRED",
                                    "SECOND_CLASSROOM" if code == "SECOND_CLASSROOM_UNAUTHORIZED" else "ACADEMIC")
                if code in {"CURRENT_TERM_UNAVAILABLE", "DATE_OUTSIDE_CURRENT_TERM", "COURSE_CONFLICT",
                            "DRAFT_TERM_CHANGED", "DUPLICATE_COURSE", "UNIT_TIMES_UNAVAILABLE",
                            "DRAFT_CONFLICTS_CHANGED", "DRAFT_EXPIRED", "DRAFT_CANCELLED", "DRAFT_NOT_CANCELLABLE",
                            "COURSE_OPERATION_CHANGED", "COURSE_OPERATION_EXPIRED"}:
                    raise ToolError(code)
            if response.status_code == 404 and response.json().get("code") in {"DATE_OUTSIDE_CURRENT_TERM", "COURSE_NOT_FOUND", "DRAFT_NOT_FOUND", "ASSISTANT_COURSE_NOT_FOUND", "COURSE_OPERATION_NO_MATCH"}:
                raise ToolError(response.json()["code"])
            if response.status_code in {400, 502, 503} and path.startswith("academic/"):
                code = response.json().get("code")
                if code in {"SCHOOL_UNAVAILABLE", "SCHOOL_RESPONSE_TOO_LARGE", "SCHOOL_READ_RESPONSE_INVALID",
                            "STORAGE_UNAVAILABLE", "INVALID_REQUEST"}:
                    raise ToolError(code)
            if response.status_code == 504:
                raise ToolError("UPSTREAM_TIMEOUT")
            if response.status_code == 403:
                raise ToolError("ACCESS_DENIED")
            if response.status_code == 429:
                raise ToolError("RATE_LIMITED")
            response.raise_for_status()
            return schema.model_validate(response.json())
        except httpx.TimeoutException:
            raise ToolError("UPSTREAM_TIMEOUT") from None
        except (httpx.HTTPError, ValueError, AttributeError, ValidationError):
            raise ToolError("UPSTREAM_UNAVAILABLE") from None
        finally:
            event("agent.java", stage=schema.__name__, result=str(status) if status else "NO_RESPONSE",
                  started=started, method=method, retries=attempt)

    async def get_my_schedule(self, start: date, end: date) -> Timetable:
        """Read the authorized calendar window from start to end, both inclusive."""
        result = await self.read("academic/timetable", Timetable, {"start": start.isoformat(), "end": end.isoformat()})
        if result.status not in {"READY", "NO_DATA", "SYNC_STALE"} or any(
            not start <= row.course.date <= end or row.course.startTime >= row.course.endTime for row in result.courses
        ) or (result.status == "NO_DATA" and result.courses):
            raise ToolError("UPSTREAM_UNAVAILABLE")
        return result

    async def get_today_courses(self, today: date) -> Timetable:
        """Read today's authorized courses for the Shanghai calendar date."""
        return await self.get_my_schedule(today, today)

    async def search_second_class_activities(self, keyword: str, category: str | None) -> list[Activity]:
        """Read at most two pages of matching activities; time filtering uses returned timestamps."""
        result = []
        for page in (1, 2):
            params = {"pageNum": page, "pageSize": 20, "search": keyword}
            if category:
                params["classifyId"] = category
            data = await self.read("second-classroom/activities", ActivityPage, params)
            result.extend(Activity.model_validate(row) for row in data.list)
            if len(result) >= data.total or not data.list:
                break
        return list({row.id: row for row in result}.values())

    async def activity_recommendations(self, **filters) -> ActivityQuery:
        """Read the current user's evaluated Java results for the supplied typed query options."""
        result = await self.read("second-classroom/activities/recommendations", ActivityQuery,
                                 {key: value for key, value in filters.items() if value is not None})
        if result.mode != filters.get("mode", "ELIGIBLE"):
            raise ToolError("UNVERIFIED_TOOL_RESPONSE")
        return result

    async def my_activity_page(self, category: str | None, page_number: int, page_size: int = 8):
        """Return a page of the authenticated student's activity records and its count.

        Args:
            category: Optional Java-supported member activity category.
            page_number: One-based result page.
            page_size: Bounded number of records requested from Java.
        Returns:
            An activity list and the platform's reported total.
        Raises:
            ToolError: The platform returned a different page than requested.
        """
        params = {"pageNum": page_number, "pageSize": page_size}
        if category is not None:
            params["category"] = category
        page = await self.read("second-classroom/my-activities", ActivityPage, params)
        if page.pageNum is not None and page.pageNum != page_number:
            raise ToolError("UNVERIFIED_TOOL_RESPONSE")
        return [Activity(id=str(row["id"]), name=row["name"], fields=row) for row in page.list], page.total

    async def get_my_second_class_enrollments(self, category: str | None = None) -> list[Activity]:
        """Return the first visible records for the legacy activity graph."""
        rows, _ = await self.my_activity_page(category, 1, 20)
        return rows

    async def get_second_class_activity_detail(self, activity_id: str) -> Activity:
        """Reads the verified activity ID via the fixed Java detail route."""
        if not re.fullmatch(r"[1-9][0-9]{0,18}", activity_id):
            raise ToolError("INVALID_ACTIVITY")
        result = await self.read(f"second-classroom/activities/{activity_id}", Activity)
        if result.id != activity_id:
            raise ToolError("UPSTREAM_UNAVAILABLE")
        return result


@dataclass(frozen=True)
class Context:
    campus: PrivateCampus
    clock: Callable[[], datetime]


class State(TypedDict, total=False):
    request: ChatRequest
    request_id: UUID
    result: ChatResponse


def is_private_service(question: str) -> bool:
    """Route known timetable and second classroom intents without changing the notices graph."""
    if re.search(r"公告|通知", question) and not re.search(r"我(?:的|今天|明天|报名)|没课|空闲", question):
        return False
    return bool(ACTIVITIES.search(question) or COURSES.search(question) or re.search(r"我.*(?:有|要)课", question))


async def verified_course(private: PrivateCampus, reference: list[str]) -> tuple[Course | None, str]:
    """Use the signed-in user's current course record only while it agrees with the displayed card."""
    identifier, title, stamp = reference
    if not re.fullmatch(r"[1-9][0-9]{0,18}", identifier):
        return None, "请重新查课表后再选择。"
    try:
        row = await private.read(f"academic/timetable/{identifier}", Occurrence)
    except ToolError:
        return None, "暂时无法核验这节课，请重新查课表。"
    course = row.course
    if (str(row.id) != identifier or course.courseName != title or course.startTime >= course.endTime
            or f"{course.date} {course.startTime:%H:%M}–{course.endTime:%H:%M}" != stamp):
        return None, "课次信息已变化，请重新查课表后再选择。"
    return course, ""


def window(question: str, today: date) -> tuple[date, date]:
    """Resolve explicit or relative date text against today, without inventing semester week numbers."""
    if match := re.search(r"\b\d{4}-\d{2}-\d{2}\b", question):
        day = date.fromisoformat(match[0]); return day, day
    if "明天" in question:
        return today + timedelta(days=1), today + timedelta(days=1)
    monday = today - timedelta(days=today.weekday())
    if match := re.search(r"(?:周|星期)([一二三四五六日天])", question):
        day = monday + timedelta(days="一二三四五六日天".index(match[1]) % 7 if match[1] != "天" else 6)
        if "下周" in question or day < today and "这周" not in question and "本周" not in question:
            day += timedelta(days=7)
        return day, day
    if "这周" in question or "本周" in question or "下周" in question:
        monday += timedelta(days=7 if "下周" in question else 0)
        return monday, monday + timedelta(days=6)
    return today, today


def activity_span(activity: Activity) -> tuple[datetime, datetime] | None:
    """Read observed millisecond start/end fields without guessing seconds, timezone or duration."""
    try:
        stamps = [activity.fields.get(key) for key in ("startTime", "endTime")]
        if not all(re.fullmatch(r"\d{13}", str(v)) for v in stamps):
            return None
        start, end = (datetime.fromtimestamp(int(v) / 1000, timezone.utc).astimezone(SHANGHAI) for v in stamps)
        return (start, end) if start < end else None
    except (ValueError, OverflowError, OSError):
        return None


async def collect(state: State, runtime: Runtime[Context]):
    """Execute only the required fixed reads and return verified cards or an explicit failure state."""
    from app.agent.activity_results import activity_card, recommendation_result

    question = state["request"].question
    context = runtime.context
    today = context.clock().astimezone(SHANGHAI).date()
    campus = context.campus
    cards = []
    status = "READY"
    stamp = ""
    activity_query = bool(ACTIVITIES.search(question))
    mine = bool(re.search(r"我(?:已|曾经)?报名|我的二课", question))
    combined = activity_query and bool(COURSES.search(question))
    auth_platform = "ACADEMIC"
    detail = None
    try:
        start, end = window(question, today)
        lower = datetime.combine(start, time(12) if "下午" in question else time.min, SHANGHAI)
        upper = datetime.combine(end, time(18), SHANGHAI) if "下午" in question else datetime.combine(end + timedelta(days=1), time.min, SHANGHAI)
        timetable = None
        if combined or not activity_query:
            timetable = await (campus.get_today_courses(today) if start == end == today else campus.get_my_schedule(start, end))
            status = timetable.status
            if timetable.lastSyncedAt:
                stamp = " 课表同步于 " + timetable.lastSyncedAt.astimezone(SHANGHAI).strftime("%m-%d %H:%M") + "。"
        intervals = []
        if timetable:
            for row in timetable.courses:
                course = row.course
                first = datetime.combine(course.date, course.startTime, SHANGHAI)
                last = datetime.combine(course.date, course.endTime, SHANGHAI)
                intervals.append((first, last))
                if not activity_query and first < upper and lower < last:
                    cards.append(CampusCard(kind="COURSE", id=str(row.id), title=course.courseName,
                        when=f"{course.date} {course.startTime:%H:%M}–{course.endTime:%H:%M}", location=course.classroom))
        if activity_query and (not combined or status != "SYNC_STALE"):
            if campus.bearer:
                auth_platform = "SECOND_CLASSROOM"
            status = "READY"
            detail = re.search(r"活动\s*(?:ID|编号)\s*[:：#]?\s*(\d+)", question, re.I)
            keyword = re.search(r"[「“]([^」”]{1,40})[」”]", question)
            category = re.search(r"分类\s*(?:ID|编号)\s*[:：]?\s*(\d{1,9})", question, re.I)
            if detail:
                activities = [await campus.get_second_class_activity_detail(detail[1])]
            elif mine:
                activities = await campus.get_my_second_class_enrollments()
            else:
                needs_dates = combined or bool(re.search(r"今天|明天|[本这下]周|(?:周|星期)[一二三四五六日天]|\d{4}-\d{2}-\d{2}", question))
                result = await campus.activity_recommendations(search=keyword[1] if keyword else "",
                    category=category[1] if category else None, start=start if needs_dates else None,
                    end=end if needs_dates else None)

                def available(activity):
                    """Require the activity span to fit the requested time without course overlap."""
                    span = activity_span(activity)
                    return bool(span and lower <= span[0] < span[1] <= upper
                                and not any(first < span[1] and span[0] < last for first, last in intervals))

                answer, values = recommendation_result(result, visible=available if needs_dates else None)
                return {"result": ChatResponse(request_id=state["request_id"], session_id=state["request"].session_id,
                    answer=answer, coverage=Coverage(status="NOT_CHECKED"), reference_updates={"ACTIVITY": "LIST"}, **values)}
            needs_dates = combined or bool(re.search(r"今天|明天|[本这下]周|(?:周|星期)[一二三四五六日天]|\d{4}-\d{2}-\d{2}", question))
            for activity in activities:
                span = activity_span(activity)
                if needs_dates and not detail and (not span or not lower <= span[0] < span[1] <= upper):
                    continue
                if combined and (not span or any(first < span[1] and span[0] < last for first, last in intervals)):
                    continue
                cards.append(activity_card(activity, "ENROLLED" if mine else "DETAIL"))
        if not cards and status == "READY":
            status = "NO_DATA"
    except ToolError as exc:
        status = str(exc)
        auth_platform = exc.authorization or auth_platform
    except (ValidationError, KeyError, TypeError):
        status = "UPSTREAM_UNAVAILABLE"
    except ValueError:
        status = "INVALID_DATE"
    messages = {
        "AUTH_REQUIRED": "请先在「我的」完成所需平台授权。", "SESSION_EXPIRED": "授权已失效，请在「我的」重新连接。",
        "SYNC_STALE": "此日期的教务快照缺少覆盖或已过期，请刷新课表。", "UPSTREAM_UNAVAILABLE": "学校平台暂不可用，请稍后重试。",
        "ACCESS_DENIED": "当前平台授权无权查看此数据。", "RATE_LIMITED": "学校平台请求过于频繁，请稍后重试。",
        "INVALID_DATE": "请检查日期格式。", "INVALID_ACTIVITY": "请提供有效的活动编号。",
        "NO_DATA": "已查询的范围内没有符合条件的二课记录。" if activity_query else "这个时段没有课。",
        "READY": "已从授权的校园服务查询结果。",
    }
    if combined and status == "READY":
        messages["READY"] = "这些活动的已知时间与本次已同步的课程没有交叉，报名资格以二课平台为准。"
    return {"result": ChatResponse(request_id=state["request_id"], session_id=state["request"].session_id,
        answer=messages.get(status, messages["UPSTREAM_UNAVAILABLE"]) + stamp,
        coverage=Coverage(status="NOT_CHECKED"), outcome="MATCHES" if cards else "NO_MATCH" if status == "NO_DATA" else "CLARIFY",
        campus_cards=cards[:7], tool_status=status, composition="DATA_ONLY", results_truncated=len(cards) > 7,
        reference_updates=({"ACTIVITY": "DETAIL" if detail else "LIST"} if activity_query else {"COURSE": "LIST"})
        if status in {"READY", "NO_DATA"} else {},
        authorization_required=auth_platform if status in {"AUTH_REQUIRED", "SESSION_EXPIRED"} else None)}


def build_service_graph():
    """Compile the bounded private-service branch alongside the existing announcement graph."""
    graph = StateGraph(State, context_schema=Context)
    graph.add_node("collect", collect)
    graph.add_edge(START, "collect")
    graph.add_edge("collect", END)
    return graph.compile()
