"""Validated campus wire contracts and the public chat response."""
from datetime import date, time
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from pydantic import AwareDatetime, AfterValidator, AliasGenerator, BaseModel, ConfigDict, Field, StrictBool, StringConstraints, model_validator
from pydantic.alias_generators import to_camel


def public_url(value: str) -> str:
    """Return the original safe HTTP(S) URL, rejecting credentials and unsafe markup."""
    if any(ch.isspace() or ord(ch) < 32 or ch in '<>\\' for ch in value):
        raise ValueError("Unsafe URL")
    url = urlsplit(value)
    if url.scheme not in {"http", "https"} or not url.hostname or url.username is not None:
        raise ValueError("Expected a public HTTP(S) URL")
    return value


def official_url(value: str) -> str:
    """Validate that the public URL belongs to the university's official domain."""
    validated = public_url(value)
    host = urlsplit(value).hostname
    if host != "aust.edu.cn" and not host.endswith(".aust.edu.cn"):
        raise ValueError("Expected official university URL")
    return validated


PositiveId = Annotated[int, Field(strict=True, ge=1, le=2**63 - 1)]
PublicUrl = Annotated[str, AfterValidator(public_url)]
OfficialUrl = Annotated[str, AfterValidator(official_url)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Freshness = Literal["NEVER_SYNCED", "STALE", "FRESH"]
RunStatus = Literal["SUCCESS", "PARTIAL", "FAILED"]
Scan = Literal["RECENT", "FULL"]


class JavaDto(BaseModel):
    model_config = ConfigDict(alias_generator=AliasGenerator(validation_alias=to_camel), populate_by_name=True)


class College(JavaDto):
    id: PositiveId
    name: Title
    short_name: str | None
    aliases: list[str]
    official_url: OfficialUrl | None
    source_url: OfficialUrl
    source_verified_at: AwareDatetime | None


class Notice(JavaDto):
    id: PositiveId
    title: Title
    category: str | None
    source_name: str | None
    college_id: PositiveId | None
    published_at: date | None
    fetched_at: AwareDatetime | None
    source_code: Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{1,80}$")]
    source_url: OfficialUrl


class Attachment(BaseModel):
    name: str
    url: PublicUrl


class NoticeDetail(Notice):
    content: str | None
    attachments: list[Attachment]


class NoticePage(JavaDto):
    items: list[Notice]
    total: Annotated[int, Field(strict=True, ge=0)]
    page: Annotated[int, Field(strict=True, ge=0)]
    size: Annotated[int, Field(strict=True, ge=1, le=100)]


class Source(JavaDto):
    code: Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{1,80}$")]
    name: Title
    college_id: PositiveId | None
    base_url: OfficialUrl
    list_url: OfficialUrl | None = None
    last_success_at: AwareDatetime | None
    last_full_success_at: AwareDatetime | None
    last_attempt_at: AwareDatetime | None = None
    last_run_status: RunStatus | None = None
    last_error: Literal[
        "ROBOTS_DENIED", "NETWORK", "LIST_UNAVAILABLE", "DETAIL_UNAVAILABLE",
        "PAGINATION_INCOMPLETE", "IMPORT_FAILED", "WORKER_ERROR",
    ] | None = None


class SourceCoverage(JavaDto):
    source: Source
    recent_scan: Freshness
    full_scan: Freshness


class JavaCoverage(JavaDto):
    college: College | None
    configuration_status: Literal["NO_SOURCE", "CONFIGURED"]
    sources: list[SourceCoverage]


class CollegeId(BaseModel):
    college_id: PositiveId


class NoticeId(BaseModel):
    notice_id: PositiveId


class CoverageQuery(BaseModel):
    college_id: PositiveId | None = None


class NoticeFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_code: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,80}$")] | None = None
    category: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)] | None = None
    keyword: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)] | None = None
    include_body: bool = Field(default=False, strict=True)


class SearchQuery(CoverageQuery):
    source_code: str | None = None
    category: str | None = None
    include_body: bool = False
    keyword: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None
    start_date: date | None = None
    end_date: date | None = None
    page: int = Field(default=0, ge=0, le=1)
    size: int = Field(default=5, ge=1, le=10)

    @model_validator(mode="after")
    def date_order(self):
        """Reject reversed date bounds and return the verified query."""
        if self.start_date and self.end_date and self.start_date > self.end_date:
            raise ValueError("Reversed date bounds")
        return self


CalendarDate = date


class DraftTimePatch(BaseModel):
    """Versioned field edit against specific server-issued draft group IDs."""
    model_config = ConfigDict(extra="forbid")
    revision: UUID
    ids: list[UUID] = Field(min_length=1, max_length=20)
    start_time: str | None = Field(default=None, pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    end_time: str | None = Field(default=None, pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    start_section: int | None = Field(default=None, ge=1, le=12, strict=True)
    end_section: int | None = Field(default=None, ge=1, le=12, strict=True)
    course_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None
    classroom: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)] | None = None
    teacher: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None
    day_of_week: Annotated[int, Field(ge=1, le=7, strict=True)] | None = None
    date: CalendarDate | None = None
    weeks: list[Annotated[int, Field(ge=1, le=33, strict=True)]] | None = Field(default=None, max_length=33)
    week_mode: Literal["RANGE", "LIST"] | None = None
    parity: Literal["EVERY", "ODD", "EVEN"] | None = None
    only_missing_name: bool = False
    save_only: bool = False

    @model_validator(mode="after")
    def valid_range(self):
        """Check explicit fields without treating omitted fields as clears."""
        clock = self.start_time and self.end_time and self.start_time < self.end_time
        units = self.start_section and self.end_section and self.start_section <= self.end_section
        fields = self.model_fields_set - {"ids", "revision", "only_missing_name", "save_only"}
        time_fields = fields & {"start_time", "end_time", "start_section", "end_section"}
        if (not fields or len(set(self.ids)) != len(self.ids)
                or self.only_missing_name and (fields != {"course_name"} or not self.course_name)
                or time_fields and not ((clock and self.start_section is None and self.end_section is None)
                                        or (units and self.start_time is None and self.end_time is None))
                or "weeks" in fields and (self.weeks is None or self.weeks != sorted(set(self.weeks)))
                or "parity" in fields and self.parity is None or "week_mode" in fields and self.week_mode is None):
            raise ValueError("Invalid draft field selection")
        return self


class DraftAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["CONFIRM", "CANCEL"]
    revision: UUID
    draft_id: UUID | None
    allow_conflict: StrictBool = False

    @model_validator(mode="after")
    def valid_action(self):
        if (self.action == "CONFIRM" and self.draft_id is None) or (self.action == "CANCEL" and self.allow_conflict):
            raise ValueError("Invalid course draft action")
        return self


class ChatRequest(BaseModel):
    draft_time: DraftTimePatch | None = None
    draft_action: DraftAction | None = None
    model_config = ConfigDict(extra="forbid")
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
    session_id: Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9._-]{1,128}$")] | None = None

    @model_validator(mode="after")
    def valid_draft_command(self):
        if self.draft_action and (self.draft_time or not self.session_id):
            raise ValueError("Draft action requires a session and no simultaneous edit")
        return self


class Warning(BaseModel):
    code: str
    message: str


class Coverage(BaseModel):
    scope: Literal["COLLEGE", "CAMPUS"] | None = None
    status: Literal["NOT_CHECKED", "UNAVAILABLE", "NO_SOURCE", "NEVER_SYNCED", "FRESH", "STALE", "DEGRADED"]
    required_scan: Scan | None = None
    college: College | None = None
    sources: list[SourceCoverage] = Field(default_factory=list)
    uncovered_college_count: int | None = None
    date_window_confirmed: bool = False


class Citation(BaseModel):
    notice_id: PositiveId
    title: Title
    source_url: OfficialUrl


class PublicSource(BaseModel):
    kind: Literal["OFFICIAL_WEB", "WEB", "WEATHER"]
    title: Title
    url: PublicUrl
    excerpt: str | None = Field(default=None, max_length=500)
    published_on: date | None = None

    @model_validator(mode="after")
    def validate_origin(self):
        """Require official sources to stay on the school's normal HTTPS origin."""
        url = urlsplit(self.url)
        if self.kind == "OFFICIAL_WEB":
            official_url(self.url)
            if url.scheme != "https" or url.port is not None:
                raise ValueError("Expected an official HTTPS origin")
        return self


class WeatherContext(BaseModel):
    city: Literal["淮南", "合肥"]
    dates: list[date] = Field(min_length=1, max_length=3)


class NoticeResult(Notice):
    registration_status: Literal["BEFORE_DEADLINE", "DEADLINE_TODAY", "NOT_STARTED", "CLOSED", "UNKNOWN"] | None = None
    deadline: date | None = None
    content: str | None = None
    attachments: list[Attachment] | None = None
    attention_terms: list[str] = Field(default_factory=list)


class ClassroomPeriod(BaseModel):
    unit: int
    start: time | None = None
    end: time | None = None
    status: Literal["AVAILABLE", "OCCUPIED", "UNKNOWN"]


class ClassroomRun(BaseModel):
    periods: list[int]
    start: time | None = None
    end: time | None = None


class ClassroomCard(BaseModel):
    source: Literal["ACADEMIC"] | None = None
    building: str
    floor: str | None = None
    room_number: str
    capacity: int | None = None
    periods: list[ClassroomPeriod]
    occupied_periods: list[int]
    free_periods: list[int]
    is_occupied_now: bool | None = None
    current_period: int | None = None
    next_free_period: int | None = None
    continuous_free_periods: int
    total_free_periods: int
    free_runs: list[ClassroomRun]
    queried_at: AwareDatetime | None = None


class ClassroomQuery(BaseModel):
    campus: str | None = None
    building_id: str | None = None
    source: Literal["ACADEMIC"] = "ACADEMIC"
    filter_period: Literal["morning", "afternoon", "evening"] | None = None
    start_unit: int | None = None
    end_unit: int | None = None
    at_time: time | None = None
    from_time: time | None = None
    to_time: time | None = None
    min_capacity: int | None = None
    intent: Literal["CURRENT", "DAY", "PERIOD", "CLOCK"]
    query_date: date
    current_time: time
    current_period: int | None = None
    building: str | None = None
    floor: str | None = None
    available_count: int = 0
    occupied_count: int = 0
    unknown_count: int = 0
    scope: Literal["TIMETABLE_ONLY"] = "TIMETABLE_ONLY"


class ActivityCredit(BaseModel):
    categoryId: str | None = None
    category: str
    hours: float = Field(ge=0, allow_inf_nan=False)


CreditStatus = Literal["AVAILABLE", "NOT_PUBLISHED", "UNAVAILABLE"]
ActivityMode = Literal["ELIGIBLE", "ALL", "EXCLUDED"]


class ActivityEligibility(BaseModel):
    qualification: Literal["ELIGIBLE", "INELIGIBLE", "UNKNOWN"]
    enrollmentWindow: Literal["OPEN", "NOT_STARTED", "CLOSED", "UNKNOWN"]
    canEnroll: bool
    excluded: bool
    reasons: list[str]

    @model_validator(mode="after")
    def consistent(self):
        """Reject contradictory recommendation eligibility before creating cards."""
        if self.canEnroll and (self.excluded or self.qualification != "ELIGIBLE" or self.enrollmentWindow != "OPEN" or self.reasons):
            raise ValueError("Inconsistent eligibility")
        return self


class ActivityQuerySummary(BaseModel):
    scannedCount: int | None = Field(default=None, ge=0)
    nextPage: int | None = Field(default=None, ge=2, le=10000)
    sourceTotal: int = Field(ge=0)
    totalCount: int = Field(ge=0)
    eligibleCount: int = Field(ge=0)
    excludedCount: int = Field(ge=0)
    unknownCount: int = Field(ge=0)
    exclusionSummary: dict[str, int]
    queryStatus: Literal["SUCCESS", "PARTIAL", "FAILED"]
    evaluatedAt: AwareDatetime
    mode: ActivityMode
    issues: list[str]

    @model_validator(mode="after")
    def counts(self):
        """Require mutually exclusive activity counts and a distinct failure state."""
        if (self.totalCount != self.eligibleCount + self.excludedCount + self.unknownCount
                or self.queryStatus == "FAILED" and self.totalCount
                or self.queryStatus == "SUCCESS" and (self.unknownCount or self.issues)
                or any(not 0 < count <= self.excludedCount + self.unknownCount for count in self.exclusionSummary.values())):
            raise ValueError("Inconsistent activity counts")
        return self


class CampusCard(BaseModel):
    kind: Literal["COURSE", "ACTIVITY", "CLASSROOM", "BUILDING", "PLAN", "GRADE", "ACADEMIC_INFO", "SECOND_INFO", "SERVICE"]
    id: Annotated[str, StringConstraints(min_length=1, max_length=220)]
    title: str
    when: str | None = None
    location: str | None = None
    summary: str | None = None
    official_url: OfficialUrl | None = None
    classroom: ClassroomCard | None = None
    credits: list[ActivityCredit] = Field(default_factory=list)
    creditStatus: CreditStatus | None = None
    eligibility: ActivityEligibility | None = None
    enrollmentDeadline: AwareDatetime | None = None
    activityMode: Literal["ELIGIBLE", "ALL", "EXCLUDED", "ENROLLED", "DETAIL"] | None = None


class Recurrence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dayOfWeek: Annotated[int, Field(ge=1, le=7, strict=True)]
    firstWeek: Annotated[int, Field(ge=1, le=33, strict=True)]
    lastWeek: Annotated[int, Field(ge=1, le=33, strict=True)]
    parity: Literal["EVERY", "ODD", "EVEN"]
    weeks: list[Annotated[int, Field(ge=1, le=33)]] | None = None


class ManualCourse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    location: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
    teacher: str | None = None
    startTime: str | None = None
    endTime: str | None = None
    startUnit: int | None = None
    endUnit: int | None = None
    date: CalendarDate | None = None
    recurrence: Recurrence | None = None
    note: str | None = None


class CourseConflict(BaseModel):
    id: PositiveId
    title: str
    date: CalendarDate
    startTime: str
    endTime: str


class CourseDraft(BaseModel):
    id: UUID
    course: ManualCourse
    dates: list[date]
    conflicts: list[CourseConflict]
    expiresAt: AwareDatetime


class CourseProposal(BaseModel):
    draft_item_id: UUID = Field(default_factory=uuid4)
    model_config = ConfigDict(extra="forbid")
    course_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None
    course_type: Literal["实验", "课设", "理论"] | None = None
    semester_id: str | None = None
    weeks: list[Annotated[int, Field(ge=1, le=33, strict=True)]] = Field(default_factory=list, max_length=33)
    week_mode: Literal["RANGE", "LIST"] | None = None
    parity: Literal["EVERY", "ODD", "EVEN"] = "EVERY"
    day_of_week: Annotated[int, Field(ge=1, le=7, strict=True)] | None = None
    date: CalendarDate | None = None
    start_section: Annotated[int, Field(ge=1, le=12, strict=True)] | None = None
    end_section: Annotated[int, Field(ge=1, le=12, strict=True)] | None = None
    start_time: Annotated[str, StringConstraints(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")] | None = None
    end_time: Annotated[str, StringConstraints(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")] | None = None
    classroom: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)] | None = None
    teacher: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None
    period: Literal["上午", "下午", "晚上"] | None = None
    source: Literal["AI_TEXT", "AI_IMAGE"] = "AI_TEXT"
    missing_fields: list[str] = Field(default_factory=list, max_length=15)
    uncertain_fields: list[str] = Field(default_factory=list, max_length=15)


class CheckedCourseGroup(BaseModel):
    course: ManualCourse
    source: Literal["AI_TEXT", "AI_IMAGE"]
    dates: list[date] = Field(min_length=1, max_length=33)
    conflicts: list[CourseConflict]


class CourseBatchDraft(BaseModel):
    id: UUID
    semesterId: str
    groups: list[CheckedCourseGroup] = Field(min_length=1, max_length=20)
    expiresAt: AwareDatetime


class CourseOperationItem(BaseModel):
    id: UUID
    name: str
    semesterId: str
    location: str
    startTime: time
    endTime: time
    dates: list[date]


class CourseOperation(BaseModel):
    id: UUID
    kind: Literal["REMOVE", "RESTORE", "UPDATE"]
    courses: list[CourseOperationItem] = Field(min_length=1)
    expiresAt: AwareDatetime


class CourseTask(BaseModel):
    revision: UUID = Field(default_factory=uuid4)
    draft_id: UUID | None = None
    groups: list[CourseProposal] = Field(max_length=20)
    active: bool
    batch: CourseBatchDraft | None = None
    error: str | None = None
    committed: bool = False
    confirmation_blocked: bool = False
    changed_on: CalendarDate | None = None


class ReplyOption(BaseModel):
    """A visible clarification choice that sends a regular chat message when tapped."""

    kind: Literal["REPLY"] = "REPLY"
    label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class EditOption(BaseModel):
    """A visible clarification choice that opens the composer without sending."""

    kind: Literal["EDIT"] = "EDIT"
    label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)] = "自己补充"
    message: str = Field(default="", max_length=500)


ClarificationOption = Annotated[ReplyOption | EditOption, Field(discriminator="kind")]


class LeaveDraftFields(BaseModel):
    model_config = ConfigDict(extra="forbid")
    leave_type: Literal["IN_CAMPUS", "OUT_OF_CITY"] | None = None
    start: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$")
    end: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$")
    reason: str | None = Field(default=None, max_length=1000)
    out: bool | None = None
    destination: str | None = Field(default=None, max_length=300)


class LeaveDraftAction(LeaveDraftFields):
    # Older persisted drafts may include fields from the retired chat form.
    model_config = ConfigDict(extra="ignore")
    kind: Literal["DRAFT"] = "DRAFT"
    task_type: Literal["LEAVE"] = "LEAVE"
    task_id: UUID | None = None
    task_revision: UUID | None = None
    created_at: AwareDatetime | None = None
    updated_at: AwareDatetime | None = None
    expires_at: AwareDatetime | None = None
    missing_fields: list[Literal["leave_type", "start", "end", "reason", "destination"]] = Field(default_factory=list)
    active: bool = True
    step: Literal["REASON", "TIME", "TYPE", "DESTINATION", "APPROVER", "CONFIRM"] | None = None
    matched_courses: list[str] = Field(default_factory=list, max_length=12)


class LeaveReportItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")]
    type: str = Field(default="请假", max_length=80)
    start: str = Field(default="", max_length=40)
    end: str = Field(default="", max_length=40)
    reason: str = Field(default="", max_length=1000)
    out: bool = False
    auto_report: bool = False
    act_status: str = Field(default="", max_length=16)
    report_places: list[str] = Field(default_factory=list, max_length=10)
    suggested_location: str = Field(default="", max_length=240)
    suggested_longitude: str = Field(default="", max_length=32)
    suggested_latitude: str = Field(default="", max_length=32)


class LeavePresetPlace(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(max_length=40)
    address: str = Field(max_length=240)
    longitude: str = Field(max_length=32)
    latitude: str = Field(max_length=32)
    radius: int = Field(default=800, ge=10, le=50000)


class LeaveReportAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["REPORT"] = "REPORT"
    partial: bool = False
    leaves: list[LeaveReportItem] = Field(default_factory=list, max_length=10)
    selected_leave_id: str | None = Field(default=None, max_length=64)
    report_location: str | None = Field(default=None, max_length=240)
    longitude: str | None = Field(default=None, max_length=32)
    latitude: str | None = Field(default=None, max_length=32)
    preset_places: list[LeavePresetPlace] = Field(default_factory=list, max_length=10)
    ip_hint: str | None = Field(default=None, max_length=160)


class LeaveRecordsAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["RECORDS", "CHECKIN"]
    pending_withdraw: bool | None = None


LeaveAction = Annotated[LeaveDraftAction | LeaveReportAction | LeaveRecordsAction, Field(discriminator="kind")]


class ChatResponse(BaseModel):
    answer: str
    notices: list[NoticeResult] = Field(default_factory=list)
    citations: list[Citation] = Field(default_factory=list)
    public_sources: list[PublicSource] = Field(default_factory=list, max_length=16)
    second_class_portal: Literal["https://win.9xueqi.com/"] | None = None
    leave_action: LeaveAction | None = None
    # Local follow-up context only. Never part of the response body.
    room_if_free: bool = Field(default=False, exclude=True)
    course_window: tuple[date, date] | None = Field(default=None, exclude=True)
    reference_updates: dict[str, Literal["LIST", "DETAIL"]] = Field(default_factory=dict, exclude=True)
    weather_context: WeatherContext | None = None
    coverage: Coverage
    warnings: list[Warning] = Field(default_factory=list)
    request_id: UUID
    session_id: str | None = None
    outcome: Literal["MATCHES", "NO_MATCH", "LIMITED_NO_MATCH", "NO_SOURCE", "CLARIFY", "ERROR", "CHAT", "ACTION"]
    start_date: date | None = None
    end_date: date | None = None
    search_keywords: list[str] = Field(default_factory=list)
    results_truncated: bool = False
    composition: Literal["MODEL", "TEMPLATE", "DATA_ONLY", "NOT_REQUIRED"] = "NOT_REQUIRED"
    error_code: str | None = None
    campus_cards: list[CampusCard] = Field(default_factory=list)
    classroom_query: ClassroomQuery | None = None
    tool_status: str | None = None
    course_draft: CourseDraft | None = None
    course_task: CourseTask | None = None
    pending_course_schedule: list[CourseProposal] | None = Field(default=None, exclude=True)
    consume_course_schedule: UUID | None = Field(default=None, exclude=True)
    course_missing_name: Literal["RESTORE", "DELETE", "UPDATE", "UNDO"] | None = Field(default=None, exclude=True)
    course_changed_on: CalendarDate | None = None
    course_operation: CourseOperation | None = None
    course_action: Literal["DELETE", "UNDO", "RESTORE", "UPDATE", "CONFIRMATION_REQUIRED"] | None = None
    authorization_required: Literal["ACADEMIC", "SECOND_CLASSROOM", "CPDAILY"] | None = None
    activity_queries: list[ActivityQuerySummary] = Field(default_factory=list)
    clarification_options: list[ClarificationOption] = Field(default_factory=list, max_length=8)
