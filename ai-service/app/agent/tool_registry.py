"""Canonical tool contracts and atomic plan validation for the campus workflow."""
from copy import deepcopy
from dataclasses import dataclass
from datetime import date, time
from types import MappingProxyType
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.agent import academic_reads, campus_domains as domains
from app.agent.intent import ALLOWED
from app.clients.model import ModelRejected
from app.schemas import CalendarDate, ChatResponse, NoticeFilters

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
ID = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,18}$")]

class Empty(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Dates(Empty):
    start: date
    end: date | None = None
    period: Literal["morning", "afternoon", "evening"] | None = None
    from_time: Annotated[time, Field(strict=True)] | None = None
    to_time: Annotated[time, Field(strict=True)] | None = None

    @model_validator(mode="after")
    def validate_window(self):
        """Validate an optional pair of school-local clock bounds."""
        if ((self.from_time is None) != (self.to_time is None)
                or self.from_time and (self.period or self.from_time.tzinfo or self.to_time.tzinfo or self.from_time >= self.to_time)):
            raise ValueError("Invalid course time range")
        return self


class Activities(Empty):
    keyword: Text | None = Field(default=None, description="用户明确提出的二课活动关键词")
    date: CalendarDate | None = None
    period: Literal["morning", "afternoon", "evening"] | None = None
    category_id: Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,8}$")] | None = None
    ongoing_only: bool = Field(default=False, strict=True)
    start_date: CalendarDate | None = None
    end_date: CalendarDate | None = None
    enrollment_deadline: CalendarDate | None = None
    mode: Literal["ELIGIBLE", "ALL", "EXCLUDED"] = "ELIGIBLE"
    competition_only: bool = False


class Detail(Empty):
    activity_id: ID


class NamedActivity(Empty):
    keyword: Text


class MemberPage(domains.SecondPage):
    category: Literal["all", "pending", "enrolling", "upcoming", "ongoing", "ended", "cancelled"] | None = None


class Notice(Empty):
    question: Text
    filters: NoticeFilters | None = None


@dataclass(frozen=True)
class ToolSpec:
    """Canonical parameter contract, model description and execution effect."""

    schema: type[BaseModel]
    description: str
    writes: bool = False
    result_schema: type[ChatResponse] = ChatResponse
    timeout_seconds: float = 9


REGISTRY = MappingProxyType({
    "get_exam_schedule": ToolSpec(academic_reads.ExamQuery, "查询本人本学期考试，支持课程和完成状态筛选。课程简称保留原文。近期用 recent。", timeout_seconds=18),
    "get_semesters": ToolSpec(academic_reads.ProjectQuery, "读取本人教务学期目录和当前学期 ID。"),
    "get_unscheduled_lessons": ToolSpec(academic_reads.TermQuery, "查询学期全部课程，区分已排课和未排课课程。", timeout_seconds=18),
    "get_current_semester_schedule": ToolSpec(Empty, "查询本人本学期全部课次概览；本周范围用 get_courses_by_date。"),
    "get_today_courses": ToolSpec(Empty, "查询本人今天所有课程。"),
    "get_courses_by_date": ToolSpec(Dates, "查询本人指定日期范围或时段的课程。明确给出钟点时使用 from_time 和 to_time。"),
    "get_next_course": ToolSpec(Empty, "查询本人即将开始的下一节课。"),
    "sync_current_semester_schedule": ToolSpec(Empty, "仅在学生明确要求执行同步课表时使用。", writes=True),
    "get_schedule_sync_status": ToolSpec(Empty, "查询本人课表的同步进度，不提交同步。"),
    "get_platform_connections": ToolSpec(Empty, "查询本人教务与二课的连接状态。"),
    "get_assistant_course_history": ToolSpec(Empty, "查由助手添加的课程，以及是否已撤销。"),
    "prepare_manual_course_removal": ToolSpec(domains.NamedCourse, "核对本人要删除的手动课程并提供确认入口，不执行删除。"),
    "search_second_class_activities": ToolSpec(Activities, "仅查第二课堂或赚学时的活动。默认只展示本人确认可报名的活动。"
        "明确要求全部或不能参加时分别用 ALL、EXCLUDED。明确查二课竞赛时设 competition_only=true。"),
    "get_second_class_activity_detail": ToolSpec(Detail, "按活动编号查二课详情，编号可来自前文。"),
    "find_second_class_activity_detail": ToolSpec(NamedActivity, "用户给出活动名并询问地点、时间、详情时先找活动，再按匹配 ID 查询详情。"),
    "get_my_second_class_enrollments": ToolSpec(MemberPage, "分页读取本人二课报名记录。category 可选择待审核或活动状态。"),
    "get_my_second_class_records": ToolSpec(MemberPage, "分页读取本人二课记录，默认已结束；结束不代表签到或取得积分。"),
    "suggest_activities_in_free_time": ToolSpec(Activities, "二课与课表有依赖：按指定日期与时段，先读课表，再筛选不冲突活动。"),
    "search_notices": ToolSpec(Notice, "查询校园资讯、公告来源覆盖、学院目录及通知；保留用户给的学院、关键词、日期和链接。"),
    "search_competitions": ToolSpec(Notice, "从官方公告检索竞赛、比赛及创新创业赛事，按真实报名截止排序。question 保留原始的竞赛方向与日期。仅查询二课平台时才使用二课工具。"),
    "recommend_activities": ToolSpec(Activities, "从真实活动筛选报名开放、未有参与记录的活动。当前明确条件优先；未指定兴趣时参考用户明确保存的偏好。"),
    **{name: ToolSpec(schema, description) for name, (schema, description) in domains.DOMAIN_TOOLS.items()},
})

_ALIASES = {'get_current_schedule': 'get_current_semester_schedule', 'get_all_grades': 'get_academic_grades',
           'search_activities' : 'search_second_class_activities',
           'get_activity_detail': 'get_second_class_activity_detail',
           'get_activity_enrollment_status': 'get_second_class_participant',
           'get_user_enrolled_activities': 'get_my_second_class_enrollments',
           'search_college_notices': 'search_notices', 'search_school_notices': 'search_notices',
           'get_college_sources': 'search_notices'}

MAX_TOOL_CALLS = 4
MAX_ARGUMENT_CHARS = 4000

ALIASES = MappingProxyType(_ALIASES)
TOOL_NAMES = frozenset(REGISTRY) | frozenset(ALIASES)
_SCHEMAS = {spec.schema: spec.schema.model_json_schema() for spec in REGISTRY.values()}
COLLEGE_SOURCES_DESCRIPTION = "查询学院公告来源接入与最近采集状态；question 保留用户的学院名称和覆盖问题。"

if not (set(ALIASES.values()) | set().union(*ALLOWED.values())) <= set(REGISTRY):
    raise RuntimeError("Intent policy or tool alias references an unregistered capability")


def canonical_name(name: str) -> str:
    """Resolve a registered alias to its tool name, leaving other names for validation by the caller."""
    return ALIASES.get(name, name)


def advertise(allowed: set[str], *, forced: str | None = None,
              suppressed: set[str] | None = None) -> list[dict]:
    """Build schemas for allowed tools and aliases after applying the forced and suppressed names."""
    advertised = []
    for name in (*REGISTRY, *ALIASES):
        canonical = canonical_name(name)
        if canonical not in allowed or forced and forced != name or suppressed and canonical in suppressed:
            continue
        spec = REGISTRY[canonical]
        advertised.append({"type": "function", "function": {
            "name": name, "description": COLLEGE_SOURCES_DESCRIPTION if name == "get_college_sources" else spec.description,
            "parameters": deepcopy(_SCHEMAS[spec.schema]),
        }})
    return advertised


def parse_arguments(name: str, raw: str) -> BaseModel:
    """Validate name's bounded provider argument JSON and return its typed value."""
    if not isinstance(raw, str) or len(raw) > MAX_ARGUMENT_CHARS:
        raise ModelRejected()
    return REGISTRY[canonical_name(name)].schema.model_validate_json(raw)


def validate_plan(calls: list[tuple[str, BaseModel]]) -> list[tuple[str, BaseModel]]:
    """Validate and deduplicate all calls before I/O, rejecting any batch that mixes a write with other calls."""
    unique = {}
    for name, args in calls:
        name = canonical_name(name)
        if name not in REGISTRY:
            raise ModelRejected()
        parsed = parse_arguments(name, args.model_dump_json())
        unique[(name, parsed.model_dump_json())] = (name, parsed)
    plan = list(unique.values())
    if not 1 <= len(plan) <= MAX_TOOL_CALLS or len(plan) > 1 and any(REGISTRY[name].writes for name, _ in plan):
        raise ModelRejected()
    return plan
