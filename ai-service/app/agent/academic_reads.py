"""Ground academic queries in the current Java session and the school's term catalog."""
import re
import unicodedata
from datetime import date, time, timedelta
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints, StrictBool, StrictInt

from app.agent import academic_dates
from app.agent.grades import Overview, YEAR
from app.agent.intent import Intent
from app.agent.services import ToolError

SchoolId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,32}$")]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class ProjectQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    biz_type_id: SchoolId | None = None


class TermQuery(ProjectQuery):
    semester_id: SchoolId | None = None
    relative: Literal["current", "previous", "next"] = "current"


class ExamQuery(TermQuery):
    course: Name | None = None
    finished: StrictBool | None = None
    recent: StrictBool = False


class Semesters(BaseModel):
    currentSemesterId: SchoolId
    semesterIds: list[SchoolId]
    previousSemesterId: SchoolId | None = None
    nextSemesterId: SchoolId | None = None


class ExamTask(BaseModel):
    courseCode: str
    courseName: str
    date: date
    examTaskId: str
    examType: StrictInt
    examTypeName: str
    finished: StrictBool
    lessonId: str
    lessonNo: str
    placeName: str
    timeStart: time
    timeEnd: time


class Exams(BaseModel):
    semesterId: SchoolId
    tasks: list[ExamTask]


class Lessons(BaseModel):
    semesterId: SchoolId
    arrangeLessons: list[dict]
    unarrangeLessons: list[dict]


COMPOUND = re.compile(r"顺便|同时|另外|以及|并且|再查")
NEGATED = re.compile(r"(?:不要|不用|别|不想)(?:帮我|再)?(?:查|看)")
EXAM = re.compile(r"考试|考完|还没考|没考|未考|待考|已考|(?:什么时候|啥时候|几时|几点|哪天|在哪)考|考什么(?:科目|课)?[？?。!！ ]*$")
SCOPE = re.compile(r"(?:(?:我想知道|想知道|请问一下|请问|麻烦|帮我|我的?|本人|请|这门|这科|本学期|这学期|这个学期|下学期|下一学期|上学期|上一学期|"
                   r"最近|近期|接下来|的|查询|查看|看看|查一下)\s*)+")
COURSE = re.compile(r"(?P<name>[\w+#·（）() -]{1,100}?)(?:[是的]?(?:什么时间|什么时候|啥时候|几时|哪天|几点|几号|在哪|在哪里|什么地点)(?:考试|考)?|"
                    r"(?:考试|考)[是的]?(?:什么时间|什么时候|啥时候|几时|哪天|几点|几号|在哪|在哪里|什么地点|时间|地点))")
ALIASES = (
    ("计算机操作系统", "操作系统", "计操", "operatingsystems", "operatingsystem", "os"),
    ("计算机网络", "计网", "computernetworks"),
    ("数据结构", "数构", "datastructures"),
    ("数据库系统原理", "数据库原理", "数据库", "数据库系统", "db"),
    ("高等数学", "高数"),
    ("线性代数", "线代"),
    ("大学英语", "大英"),
    ("量子力学",),
    ("大学物理", "大物"),
)


def is_exam_query(question: str) -> bool:
    return bool(EXAM.search(question) and not NEGATED.search(question)
                and not re.search(r"(?:怎么|怎样|如何)(?:准备|复习|备考)|复习计划|考试技巧|模拟题|考试规则|四六级|考研|考试中心|考试成绩|考试分数", question))


def term_query(question: str) -> TermQuery:
    explicit = re.search(r"(?:semester_id|学期\s*(?:ID|编号))\s*[:：=]?\s*([A-Za-z0-9_-]{1,32})", question, re.I)
    project = re.search(r"(?:biz_type_id|教学项目|项目编号)\s*[:：=]?\s*([A-Za-z0-9_-]{1,32})", question, re.I)
    return TermQuery(semester_id=explicit[1] if explicit else None, biz_type_id=project[1] if project else None,
                     relative="next" if re.search(r"下(?:一|个)?学期", question)
                     else "previous" if re.search(r"上(?:一|个)?学期", question) else "current")


def exam_query(question: str) -> ExamQuery:
    term = term_query(question)
    pending = re.search(r"没考|未考|待考|未完成|没完成|(?:还有|还剩).{0,8}(?:考|考试)", question)
    done = re.search(r"已(?:经)?考完|已经考了|考完|已完成|已考", question)
    quoted = re.search(r"[《“「](.{1,100}?)[》”」]", question)
    # Remove calendar constraints before extracting a course, including "明天的考试安排".
    focused = SCOPE.sub("", academic_dates.SPAN.sub("", question), count=1)
    match = COURSE.search(focused)
    arrangement = re.fullmatch(r"(.{1,100}?)(?:的)?考试安排[？?。！! ]*", focused)
    course = (quoted[1] if quoted else match["name"].strip() if match else
              SCOPE.sub("", arrangement[1], count=1).strip("的 ") if arrangement else None)
    if course and (re.search(r"哪些|哪个|什么|有啥|有考试|我的|考试安排|查.*学期|20\d\d", course)
                   or re.fullmatch(r"考试?|查|全部|所有|个人|教务", course)):
        course = None
    return ExamQuery(**term.model_dump(), course=course or None,
                     finished=False if pending else True if done else None,
                     recent=bool(re.search(r"最近|近期|接下来", question)))


def direct(question: str) -> tuple[Intent, str, BaseModel] | None:
    if COMPOUND.search(question) or NEGATED.search(question):
        return None
    if is_exam_query(question):
        query = exam_query(question)
        broad = re.search(r"哪些(?:课|考试)|有什么考试|有啥考试|有考试(?:吗|没)|几[门场]考试|考试安排|考试清单|考完|没考|未考|待考|已考", question)
        general = re.fullmatch(r"(?:请帮我|帮我|查询|查看|看看|查一下|我|我的|这学期|本学期|到时候|下学期|上学期|最近|近期|\s)*考试[？?。！! ]*", question)
        dated = academic_dates.SPAN.search(question) and re.search(r"考试|考什么", question)
        if query.course or broad or general or dated:
            return Intent.exam_query, "get_exam_schedule", query
    if re.search(r"未安排课程|未排课课程|没排课的课|全部课程|所有课程", question) and not re.search(r"培养方案|课表|今日|今天", question):
        if re.search(r"学期|未安排|未排课|没排课", question):
            return Intent.semester_lessons_query, "get_unscheduled_lessons", term_query(question)
    if re.search(r"学期列表|学期目录|教务有哪些学期|当前是哪个学期|现在是哪个学期|当前学期[编号ID]+", question):
        return Intent.semester_query, "get_semesters", ProjectQuery(biz_type_id=term_query(question).biz_type_id)
    return None


def normalize(value: str) -> str:
    return re.sub(r"[^\w+#]", "", unicodedata.normalize("NFKC", value).casefold())


def course_matches(course: str, row: ExamTask) -> bool:
    return matches_name(course, row.courseName, row.courseCode)


def matches_name(course: str, name: str, code: str = "") -> bool:
    requested = normalize(course)
    actual = normalize(name)
    if not requested:
        return False
    if requested == normalize(code) or requested in actual:
        return True
    for group in ALIASES:
        if requested not in group:
            continue
        return any(alias == actual or len(alias) >= 3 and alias in actual for alias in group)
    return False


async def resolve_term(campus, query: TermQuery, catalog: Semesters, question: str) -> str | None:
    if query.semester_id:
        return query.semester_id if query.semester_id in catalog.semesterIds else None
    year = YEAR.search(question)
    if year and query.biz_type_id is None:
        result = await campus.read("academic/grades/me/overview", Overview)
        number = 1 if year[2] in {"上", "一", "1", "第一", "第1"} else 2
        matches = {term.id for group in result.years for term in group.semesters
                   if term.year == int(year[1]) and term.semester == number and term.id in catalog.semesterIds}
        return matches.pop() if len(matches) == 1 else None
    if year or re.search(r"去年|前年|大[一二三四五1-5]|以往|历史|以前|历年|往年|第[一二12]学期", question):
        return None
    semester = {"current": catalog.currentSemesterId, "previous": catalog.previousSemesterId,
                "next": catalog.nextSemesterId}[query.relative]
    return semester if semester in catalog.semesterIds else None


def clock_label(value: time) -> str:
    return value.isoformat(timespec="seconds" if value.second else "minutes")


CURRENT_EXAM_ONLY = "目前只提供本学期的考试安排。你可以问我本学期某门课的考试时间，或查看还有哪些考试。"


async def run(name, args, campus, today, question):
    # Prefer explicit wording for scope, and retain validated model arguments for less common phrasings.
    focused = next((part for part in COMPOUND.split(question) if is_exam_query(part)), question) if name == "get_exam_schedule" else question
    requested = None
    if name == "get_exam_schedule":
        tokens = academic_dates.SPAN.findall(focused)
        if tokens:
            try:
                spans = {academic_dates.dates(token, today) for token in tokens}
            except ValueError:
                return "请提供有效的考试日期。", "CLARIFY"
            if len(spans) != 1:
                return "有多个不同的日期。请核对要查的考试日期，例如「明天有哪些考试」。", "CLARIFY"
            requested = spans.pop()
        stated = exam_query(focused)
        updates = {field: value for field, value in stated.model_dump().items()
                   if value is not None and (field not in {"relative", "recent"} or value not in {"current", False})}
        if tokens and not stated.course and args.course and academic_dates.SPAN.fullmatch(args.course):
            updates["course"] = None
        args = args.model_copy(update=updates)
        if args.relative != "current":
            return CURRENT_EXAM_ONLY, "CLARIFY"
        if not args.course and not direct(focused):
            return "请告诉我要查的课程名称，或直接问本学期有哪些考试。", "CLARIFY"
    filters = {"bizTypeId": args.biz_type_id} if args.biz_type_id else {}
    catalog = await campus.read("academic/semesters", Semesters, filters)
    if catalog.currentSemesterId not in catalog.semesterIds:
        raise ToolError("UNVERIFIED_TOOL_RESPONSE")
    if name == "get_semesters":
        return ("当前学期 " + catalog.currentSemesterId + "。教务学期编号：" + "、".join(catalog.semesterIds[:80]) + "。"), "MATCHES"
    semester = await resolve_term(campus, args, catalog, focused)
    if name == "get_exam_schedule" and semester != catalog.currentSemesterId:
        return CURRENT_EXAM_ONLY, "CLARIFY"
    if not semester:
        return "教务学期目录暂时无法核实你指定的学期，请提供学期编号。", "CLARIFY"
    filters["semesterId"] = semester
    if name == "get_unscheduled_lessons":
        data = await campus.read("academic/schedule/semester-lessons", Lessons, filters)
        if data.semesterId != semester:
            raise ToolError("UNVERIFIED_TOOL_RESPONSE")
        pending_only = bool(re.search(r"未安排|未排课|没排课", focused))
        groups = [("未安排课程", data.unarrangeLessons)]
        if not pending_only:
            groups.insert(0, ("已安排课程", data.arrangeLessons))
        lines = [f"学期 {semester}"]
        for title, rows in groups:
            names = [row.get("course_name") for row in rows if isinstance(row.get("course_name"), str) and row["course_name"].strip()]
            lines.append(f"{title} {len(rows)} 条。" + ("课程：" + "、".join(names[:20]) + "。" if names else ""))
        return "\n".join(lines), "MATCHES" if any(rows for _, rows in groups) else "LIMITED_NO_MATCH"
    data = await campus.read("academic/exams/me", Exams, filters)
    if data.semesterId != semester:
        raise ToolError("UNVERIFIED_TOOL_RESPONSE")
    date_label = None
    if requested:
        first, last = requested
        date_label = str(first) if first == last else f"{first} 至 {last}"
    if args.recent:
        start, end = (today - timedelta(days=14), today) if args.finished else (today, today + timedelta(days=14))
    else:
        start, end = date.min, date.max
    rows = [row for row in data.tasks if (args.finished is None or row.finished == args.finished)
            and (requested is None or requested[0] <= row.date <= requested[1])
            and (not args.course or course_matches(args.course, row))
            and start <= row.date <= end
            and (not args.recent or args.finished is not None or not row.finished)]
    if not rows:
        limits = "、".join(filter(None, [args.course, date_label,
                                       ("过去两周" if args.finished else "未来两周") if args.recent else None,
                                       "已完成" if args.finished is True else "未完成" if args.finished is False else None]))
        return f"学期 {semester} " + (f"没有符合「{limits}」的考试记录。" if limits else "暂无教务考试安排。"), "LIMITED_NO_MATCH"
    rows.sort(key=lambda row: (row.date, row.timeStart, row.examTaskId))
    lines = [f"学期 {semester} 共 {len(rows)} 条符合条件的考试。"]
    for row in rows[:25]:
        status = "已完成" if row.finished else "未完成"
        lines.append(f"- {row.courseName}（{row.examTypeName}）· {row.date} {clock_label(row.timeStart)}–"
                     f"{clock_label(row.timeEnd)} · {row.placeName or '教务未提供地点'} · {status}")
    if len(rows) > 25:
        lines.append("显示前 25 条，其余可在考试页查看。")
    return "\n".join(lines), "MATCHES"
