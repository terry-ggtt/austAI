"""Formats official academic totals without sending grade values to a model."""
import re
from decimal import Decimal

from pydantic import BaseModel, Field

from app.agent.intent import Intent

GRADE = re.compile(r"总绩点|平均绩点|绩点|GPA|我的成绩|成绩单|学业成绩|(?:查|看看|看下|各科|这学期|上学期|下学期|大[一二三四五1-5]|学年).{0,14}成绩", re.I)
CONCEPTUAL_GRADE = re.compile(
    r"什么是|是啥|怎么算|如何计算|计算公式|计算方法|算法|评分标准|换算|满分(?:是)?多少|算高吗|算低吗|什么水平|高不高|"
    r"怎么提高|如何提高|怎么刷|如何刷|重要吗|有用吗|什么意思|是什么|区别|影响(?:保研|奖学金|毕业)?"
)
OWN_GRADE = re.compile(r"我的|本人|帮我查|查一下|查我|看看我|看下我|大[一二三四五1-5]|20\d\d|这学期|本学期|上学期|下学期")
YEAR = re.compile(r"(20\d\d)(?:[-–/]20\d\d)?(?:学年|年)?\s*(上|下|第?[一二12])(?:学期|期)")
RELATIVE = re.compile(r"大([一二三四五1-5])(?:年级)?(?:第)?([上下12一二])(?:学期|期)")
INTAKE = re.compile(r"(20\d\d)\s*年?\s*(?:入学|级入学)")


class OfficialDecimal(BaseModel):
    status: str
    value: Decimal | None = None
    rawText: str | None = None


class Term(BaseModel):
    id: str | None
    label: str | None
    year: int | None
    semester: int | None
    courseCount: int = Field(ge=0)
    credits: OfficialDecimal | None
    gp: OfficialDecimal | None


class Year(BaseModel):
    semesters: list[Term]


class Overview(BaseModel):
    totalCredits: OfficialDecimal | None
    totalGp: OfficialDecimal | None
    courseCount: int = Field(ge=0)
    years: list[Year]


def grade_intent(question: str) -> Intent | None:
    """Select grade or GPA when explicit, excluding conceptual questions, second-classroom transcripts and negation."""
    if (not GRADE.search(question) or re.search(r"(?:不用|不要|别|不想)(?:再|帮我)?(?:查|看).{0,6}(?:成绩|绩点)", question)
            or re.search(r"(?:二课|第二课堂).{0,8}(?:成绩单|成绩|学时|学分)", question)
            or CONCEPTUAL_GRADE.search(question) and not OWN_GRADE.search(question)):
        return None
    return Intent.gpa_query if re.search(r"绩点|GPA", question, re.I) else Intent.grade_query


def number(value: OfficialDecimal | None) -> str:
    """Preserve the official decimal precision or display that it is unavailable."""
    if not value or value.status != "PARSED" or value.value is None:
        return "教务未提供"
    if value.rawText and re.fullmatch(r"[+-]?\d+(?:\.\d+)?", value.rawText.strip()):
        return value.rawText.strip()
    return format(value.value, "f")


async def summary(campus, question: str, kind: Intent) -> str:
    """Read official totals and report the requested school term, if uniquely known."""
    grade_parts = [part for part in re.split(r"同时|顺便|另外|并且", question) if grade_intent(part)]
    if grade_parts and not INTAKE.search(question):
        question = grade_parts[0]
    relative = RELATIVE.search(question)
    intake = INTAKE.search(question)
    year = YEAR.search(question)
    if relative and not intake:
        return "教务成绩接口没有提供入学年份。请告诉我入学年份，或直接说学年和学期。"
    result = await campus.read("academic/grades/me/overview", Overview)
    terms = [term for group in result.years for term in group.semesters]
    if relative or year:
        requested_year = int(intake[1]) + ("一二三四五".index(relative[1]) if not relative[1].isdigit()
                                        else int(relative[1]) - 1) if relative else int(year[1])
        requested_term = 1 if (relative or year)[2] in {"上", "一", "1", "第一", "第1"} else 2
        matches = [term for term in terms if term.year == requested_year and term.semester == requested_term]
        label = f"{requested_year}–{requested_year + 1}学年第{requested_term}学期"
        if len(matches) != 1:
            return f"教务响应中未能唯一核实{label}的成绩。你可以打开成绩中心查看教务返回的学期。"
        term = matches[0]
        detail = f"{label}官方平均绩点：{number(term.gp)}。"
        return detail if kind == Intent.gpa_query else detail + f"共 {term.courseCount} 条课程成绩记录，学分：{number(term.credits)}。"
    if re.search(r"本学期|这学期|上学期|下学期", question):
        sync = await campus.read("academic/schedule/sync-status", GradeTermContext)
        matches = [term for term in terms if sync.term and term.id == sync.term.id]
        if len(matches) == 1 and not re.search(r"上学期|下学期", question):
            term = matches[0]
            return f"{term.label or '本学期'}官方平均绩点：{number(term.gp)}。共 {term.courseCount} 条课程成绩记录。"
        return "未能核实你指定学期的成绩，请在成绩中心选择对应学期。"
    if kind == Intent.gpa_query:
        return f"教务返回的累计平均绩点：{number(result.totalGp)}。统计范围为当前教务项目的累计成绩。"
    text = (f"教务累计平均绩点：{number(result.totalGp)}，累计学分：{number(result.totalCredits)}。"
            f"本次返回 {result.courseCount} 条课程成绩记录。")
    latest = next((term for term in terms if term.year and term.semester), None)
    if latest:
        text += f"最近有成绩记录的学期为 {latest.label}，共 {latest.courseCount} 条，官方平均绩点：{number(latest.gp)}。"
    return text


class TermIdentity(BaseModel):
    id: str


class GradeTermContext(BaseModel):
    term: TermIdentity | None
