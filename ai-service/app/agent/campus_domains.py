"""Schemas and Java-backed tools for additional campus domains."""
from datetime import date as CalendarDate, time
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, RootModel, StringConstraints, model_validator

from app.agent.services import PrivateCampus
from app.schemas import CampusCard, ClassroomPeriod, OfficialUrl

NumberId = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,18}$")]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Period = Literal["morning", "afternoon", "evening"]
Unit = Annotated[int, Field(strict=True, ge=1, le=12)]


class Arguments(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CourseRef(Arguments):
    course_id: NumberId


class ActivityRef(Arguments):
    activity_id: NumberId


class NoticeRef(Arguments):
    notice_id: Annotated[int, Field(strict=True, ge=1, le=2**63 - 1)]


class RoomSearch(Arguments):
    date: CalendarDate | None = None
    current: bool = Field(default=False, strict=True)
    floor: Label | None = None
    at_time: time | None = None
    period: Period | None = None
    start_unit: Unit | None = None
    end_unit: Unit | None = None
    campus: Label | None = None
    building: Label | None = None
    min_capacity: Annotated[int, Field(strict=True, ge=1, le=5000)] | None = None
    from_time: time | None = None
    to_time: time | None = None

    @model_validator(mode="after")
    def window(self):
        """Validate mutually consistent unit and local-clock bounds before any Java call."""
        if ((self.end_unit is not None and (self.start_unit is None or self.end_unit < self.start_unit))
                or (self.from_time is None) != (self.to_time is None)
                or (self.from_time and (self.from_time.tzinfo or self.to_time.tzinfo or self.from_time >= self.to_time))
                or (self.from_time and self.start_unit)
                or (self.period and (self.start_unit or self.from_time))
                or (self.at_time and (self.at_time.tzinfo or self.period or self.start_unit or self.from_time))):
            raise ValueError("Invalid classroom time range")
        return self


class CampusDirectory(Arguments):
    campus: Label | None = None


class PlanSearch(Arguments):
    keyword: Label | None = None


class PlanRef(Arguments):
    plan_course_id: NumberId


class NamedCourse(Arguments):
    keyword: Label


class SecondPage(Arguments):
    page: Annotated[int, Field(strict=True, ge=1, le=100)] = 1


class CampusService(Arguments):
    service: Literal["wifi", "academic", "services", "library"] | None = None


class CampusSite(BaseModel):
    id: str
    title: str
    summary: str
    officialUrl: OfficialUrl


class Sites(RootModel[list[CampusSite]]):
    pass


class Building(BaseModel):
    code: str | None = None
    id: str
    name: str


class Campus(BaseModel):
    id: str | None = None
    name: str
    buildingsAvailable: bool
    buildings: list[Building]


class Campuses(RootModel[list[Campus]]):
    pass


class Room(BaseModel):
    id: str
    name: str
    buildingId: str | None = None
    buildingCode: str | None = None
    buildingName: str | None = None
    campusName: str | None = None
    capacity: int | None = None
    floor: str | None = None


class Slot(BaseModel):
    unit: int
    start: time | None
    end: time | None


class TeachingPeriods(BaseModel):
    verified: bool
    units: list[Slot]


class RoomState(BaseModel):
    room: Room
    freeUnits: list[Slot]
    units: list[ClassroomPeriod] | None = None


class DailyRooms(BaseModel):
    date: CalendarDate
    buildingId: str
    dataStatus: str
    semanticsVerified: bool
    timeMappingVerified: bool
    rooms: list[RoomState]
    unknownRooms: list[RoomState] = Field(default_factory=list)
    queriedAt: AwareDatetime | None = None
    excludedUnknownMetadata: int = 0


class PlanCourse(BaseModel):
    id: str | int | None = None
    courseName: str
    credits: dict | None = None
    compulsory: dict | None = None
    remark: object = None


class PlanGroup(BaseModel):
    name: str
    credits: dict | None = None
    courses: list[PlanCourse]
    groups: list["PlanGroup"]


class Plan(BaseModel):
    name: str | None
    courseTree: list[PlanGroup]
    courses: list[PlanCourse]
    majorCourseSubstitutions: list | None = None
    studentCourseSubstitutions: list | None = None


class PlanNode(BaseModel):
    title: str | None
    type: str | None
    content: object = None
    children: list["PlanNode"]


class PlanNodes(RootModel[list[PlanNode]]):
    pass


class Grades(BaseModel):
    semesters: list[dict]


class Unread(BaseModel):
    unReadCount: Annotated[int, Field(ge=0)]


class SecondRows(BaseModel):
    total: int
    list: list[dict]


class ObjectResult(RootModel[dict]):
    pass


class PlatformBinding(BaseModel):
    status: str


class PlatformConnections(BaseModel):
    academic: PlatformBinding
    secondClassroom: PlatformBinding


DOMAIN_TOOLS = {
    "get_course_detail": (CourseRef, "查本人课表中指定课次，追问第一节时使用上下文中的 course_id。"),
    "list_classroom_buildings": (CampusDirectory, "查询学校返回的校区、教学楼。"),
    "find_available_classrooms": (RoomSearch, "查空教室：现在填 current=true；可填日期、节次、钟点 at_time、时段、楼层 floor、楼名或容量。只提取用户明确给出的条件。"),
    "find_classrooms_if_no_courses": (RoomSearch, "用户明确要求如果没有课才找教室时必须独立使用此工具，先校验课表再考虑空教室。"),
    "get_academic_plan": (PlanSearch, "查本人培养方案分类、应修要求、课程、替代信息。不能证明已修或未修。"),
    "get_plan_course_detail": (PlanRef, "按本人方案中已取得的课程 ID 查询课程细则。"),
    "find_plan_course_requirements": (NamedCourse, "知道课程名但没有课程 ID 时，先匹配培养方案课程，再读课程细则。"),
    "get_academic_grades": (PlanSearch, "读取本人教务成绩与课程，支持按课程名筛选。"),
    "get_my_academic_information": (Arguments, "读取本人教务登录关联的姓名和本学期信息，不提供学籍或考试数据。"),
    "get_second_class_unread_count": (Arguments, "查询本人二课站内消息未读数。"),
    "get_second_class_credits": (SecondPage, "按页读取本人二课成绩单、学校记载的学分/学时。"),
    "get_second_class_participant": (ActivityRef, "根据活动 ID 查询本人参与状态。"),
    "get_notice_detail": (NoticeRef, "读取指定官方公告正文和附件。追问第几条时使用上下文中的 notice_id。"),
    "get_campus_services": (CampusService, "提供大学官方入口。wifi 是无线网操作指南，academic 是教务入口，services 是办事大厅，library 是图书馆。"),
}


async def matching_buildings(campus: PrivateCampus, campus_name: str | None, building_name: str | None):
    """Resolve human names against the current student's campus directory.

    Args:
        campus: Current request's Java client.
        campus_name: Optional campus name from the student.
        building_name: Optional building name from the student.
    Returns:
        Matching (campus name, building) pairs.
    """
    directory = await campus.read("classrooms/campuses", Campuses)
    entries = [(site.name, building) for site in directory.root
               if campus_name is None or campus_name in site.name for building in site.buildings]
    return ([entry for entry in entries if entry[1].name == building_name]
            or [entry for entry in entries if building_name is None or building_name in entry[1].name])


def plan_rows(plan: Plan, keyword: str | None):
    """Project a recursive plan to bounded, displayable rows without assuming progress.

    Args:
        plan: Java's normalized student plan.
        keyword: Optional course or category substring.
    Returns:
        Rows with group, course ID and school-reported requirement display.
    """
    def visit(group: PlanGroup, parent: str):
        """Traverse one category with inherited path and return its course/category rows.

        Args:
            group: Current course category.
            parent: Parent category path.
        Returns:
            Flattened rows retaining the full path.
        """
        path = " / ".join(filter(None, (parent, group.name)))
        yield path, group.credits, None
        yield from ((path, course.credits, course) for course in group.courses)
        for child in group.groups:
            yield from visit(child, path)

    rows = [(plan.name or "培养方案", course.credits, course) for course in plan.courses]
    rows.extend(row for group in plan.courseTree for row in visit(group, ""))
    if keyword:
        rows = [row for row in rows if keyword in row[0] or (row[2] and keyword in row[2].courseName)]
    elif plan.courseTree:
        rows = [row for row in rows if row[2] is None or row[0] == plan.name]
    cards = []
    for index, (path, credit, course) in enumerate(rows):
        raw = credit.get("rawText") if credit else None
        parts = [f"{raw} 学分"] if raw is not None else []
        if course and course.compulsory is not None and type(course.compulsory.get("value")) is bool:
            parts.append("必修" if course.compulsory["value"] else "方案标记为非必修")
        if course and isinstance(course.remark, str) and course.remark:
            parts.append(course.remark)
        cards.append(CampusCard(kind="PLAN", id=str(course.id) if course and course.id is not None else f"group-{index}",
            title=course.courseName if course else path, location=path if course else None,
            summary=" · ".join(parts) if parts else None))
    return cards


def plan_detail(nodes: list[PlanNode]):
    """Render verified text/list nodes from a course detail response.

    Args:
        nodes: Java-normalized detail sections.
    Returns:
        Readable lines containing only documented text nodes.
    """
    for node in nodes:
        if node.type in {"text", "textarea"} and isinstance(node.content, str):
            yield " · ".join(filter(None, (node.title, node.content)))
        elif node.type == "list":
            if node.title:
                yield node.title
            yield from plan_detail(node.children)

