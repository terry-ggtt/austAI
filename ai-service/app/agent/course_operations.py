"""Interpret explicit course operations and prepare immutable Java confirmation snapshots."""
import re
import unicodedata
from typing import Any, Literal
from uuid import UUID
from pydantic import BaseModel, AwareDatetime
from datetime import date

from app.agent import course_workflow as drafts
from app.agent.intent import Intent, IntentResult
from app.agent.services import ToolError
from app.schemas import CourseOperation, ReplyOption

MUTATION = re.compile(r"撤[销消]|删[除掉]?|移除|清空|取消|作废|去掉|不想要|不要|别再|别添加|不加了|不录了|不需要")
DRAFT = re.compile(r"草稿|(?:不要|别|不用|不必).{0,10}(?:添加|加课|录入)|不加了|不录了")
SCOPE = re.compile(r"全部|所有|全都|都(?:删|撤|移除|取消)|清空|一键|批量")
RECENT = re.compile(r"刚(?:刚|才)|上(?:一?(?:次|条|批)|回)|最近|最后")
COURSE = re.compile(r"课(?!堂|程表)|课表|实验|(?:AI|助手).{0,6}(?:添加|录入|加的)|草稿", re.I)
NON_COMMAND = re.compile(r"^(?:如何|怎么|怎样|为什么|什么是|例如|比如|假如|如果|不要删|别删|别撤|不用删|不撤)")
MOVE = re.compile(r"(?:把|将)?\s*[「“]?(.{1,100}?)[」”]?\s*(?:这门课)?(?:改到|调到|挪到|移到|调整到|改成|换到)\s*(.+)")
RESTORE = re.compile(r"撤[销消].{0,8}(?:删[除掉]?|移除|清空|取消)|(?:恢复|找回).{0,12}(?:删[除掉]?|移除|撤[销消]|AI.{0,6}课程|加课)", re.I)
SCOPE_WORDS = re.compile(
    r"各个学期|之前|已经|以前|我(?:的)?|帮我|手头|请|麻烦|想|要|把|将|一键|批量|先|"
    r"AI|智能助手|助手|添加|加入|录入|补录|加课|课程|课次|课表|课|记录|请|的|都|吧|了|"
    r"[，,。：:！!？?、\s]+",
    re.I,
)
OPERATIONS = {Intent.course_restore, Intent.course_delete, Intent.course_undo, Intent.course_update, Intent.course_draft_cancel}


class OperationReceipt(BaseModel):
    """Authoritative result of applying one reviewed Java preview."""
    id: UUID
    kind: Literal["REMOVE", "RESTORE", "UPDATE"]
    appliedAt: AwareDatetime
    changedOn: date | None = None


def normalize(value: str) -> str:
    """Normalize value for literal comparisons against owned courses."""
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value)).casefold()


def recognize_course_operation(question: str, previous: dict | None = None) -> IntentResult | None:
    """Classify question using explicit action, target and optional active draft state.

    Returns an intent with server-owned scope, or None for the other intent routes.
    Does not resolve an identity, fetch a course, or execute a write.
    """
    text = unicodedata.normalize("NFKC", question).strip(" 。！？?!")
    command = re.sub(r"^(?:请|麻烦|帮我|我想|我要)+", "", text)
    if (not text or NON_COMMAND.search(command) or drafts.COURSE_NAME.fullmatch(question)
            or re.match(r"^(?:查看|查询|看看|看一下).{0,60}(?:记录|历史|状态|原因)", command)
            or re.search(r"(?:怎么|如何|怎样)(?:才|能|可以)?(?:删除|撤销|取消|清空)|[能可]不能撤销", command)):
        return None
    if re.search(r"二课|第二课堂|报名|记忆|偏好", text) and not re.search(r"课表|加课|课程|草稿", text):
        return None
    previous = previous or {}
    if re.fullmatch(r"(?:撤[销消](?:刚才|上次)?的?删除|(?:恢复|找回)(?:上次|刚才|刚刚|刚)(?:被)?删[除掉]?的(?:ai)?课(?:程)?)", normalize(command)):
        return IntentResult(intent=Intent.course_undo, confidence=1, filters={"scope": "LATEST_REMOVAL"})
    if check := re.fullmatch(r"(?:检查|看看|查一下)(.+?)(?:有没有|是否有|有无)(?:时间)?冲突", command):
        return IntentResult(intent=Intent.course_check_conflict, confidence=1, target=check[1], filters={"scope": "SELECTED"})
    restore = re.fullmatch(r"(?:恢复|找回)(.+)|(?:把|将)(.+?)(?:恢复|找回|弄回来)(?:一下)?", command)
    if restore and not re.search(r"账号|帐号|登录|密码|二课|报名|草稿|记忆|通知|课表同步", text):
        phrase = (restore[1] or restore[2]).strip()
        if re.fullmatch(r"(?:我的)?(?:所有|全部)(?:的)?\s*(?:AI|助手)\s*(?:加课|添加的课程|课程)", phrase, re.I):
            return IntentResult(intent=Intent.course_restore, confidence=1, filters={"scope": "ALL"})
        name = re.sub(r"^(?:我的|删掉的|已删除的|之前删除的|指定)+", "", phrase)
        name = re.sub(r"(?:的\s*)?(?:AI\s*加课|AI\s*课程|\s+加课|这门课)$", "", name, flags=re.I).strip(" 「」“”")
        if name in {"那一门", "那个课", "课程", "加课"}:
            name = ""
        return IntentResult(intent=Intent.course_restore, confidence=1, target=name or None,
                            filters={"scope": "SELECTED"}, missing_slots=[] if name else ["course_name"])
    if MUTATION.search(text) and (COURSE.search(text) or previous.get("active")
                                  or re.fullmatch(r"(?:删除|删掉|移除|撤销刚才添加的)[\w· -]{1,80}", command)):
        if (previous.get("active") and not re.search(r"AI|助手|课表|已添加", text, re.I)
                and (edit := drafts.draft_follow_up(question, previous.get("groups"))) and edit.delete
                and (edit.selection or drafts.GROUPS.search(text))):
            return None
        if ("草稿" in text or not SCOPE.search(text)) and (drafts.CANCEL.fullmatch(question) or DRAFT.search(text)
                                       or re.fullmatch(r"(?:这次)?加课取消(?:吧|了)?", command)
                                       or previous.get("active") and command == "取消"):
            return IntentResult(intent=Intent.course_draft_cancel, confidence=1)
        if re.search(r"手动", text) and not re.search(r"\bAI\b|助手", text, re.I):
            return None
        scope = "LATEST_ADDITION" if RECENT.search(text) else "ALL" if SCOPE.search(text) else "SELECTED"
        kind = Intent.course_undo if scope == "LATEST_ADDITION" else Intent.course_delete
        if scope != "SELECTED":
            residual = SCOPE_WORDS.sub("", RECENT.sub("", SCOPE.sub("", MUTATION.sub("", text))))
            scoped_term = re.search(r"这学期|本学期|上学期|下学期|20\d{2}年", text)
            if residual and scope == "LATEST_ADDITION" and not scoped_term:
                scope, kind = "SELECTED", Intent.course_undo if command.startswith(("撤销", "撤消")) else Intent.course_delete
            elif residual or scoped_term or scope == "ALL" and not re.search(r"AI|助手|加课", text, re.I):
                return IntentResult(intent=kind, confidence=1, clarification_required=True,
                                    filters={"scope": scope}, missing_slots=["ai_scope"])
        target = None
        if scope == "SELECTED" and (named := re.fullmatch(
                r"(?:删除|删掉|移除|撤[销消])(?:刚才|刚刚)?(?:我(?:通过|让)?)?(?:\s*(?:AI|助手)\s*)?(?:添加的|加的)?\s*(.+)", command, re.I)):
            target = re.sub(r"(?:的\s*)?(?:AI\s*加课|AI\s*课程|\s+加课|这门课)$", "", named[1], flags=re.I).strip()
        return IntentResult(intent=kind, confidence=1, target=target, filters={"scope": scope})
    if move := MOVE.fullmatch(text):
        name = re.sub(r"^(?:请|麻烦|帮我|把|将)+", "", move[1]).strip(" 「」“”")
        if not (drafts.ROOM.fullmatch(move[2]) or drafts.WEEKDAY.search(move[2]) or drafts.SECTION.search(drafts.normalize_schedule_numbers(move[2]))):
            return None
        active_names = {normalize(row.get("course_name") or "") for row in previous.get("groups", [])}
        if previous.get("active") and (normalize(name) in active_names or drafts.GROUPS.search(name)
                                       or drafts.EDGE_GROUPS.search(name) or drafts.DRAFT_REFERENCE.search(name)
                                       or drafts.DRAFT_ASSIGN.fullmatch(name)):
            return None
        return IntentResult(intent=Intent.course_update, confidence=1, target=name, filters={"scope": "SELECTED"})
    return None


async def prepare(intent: IntentResult, question: str, campus, today: date, *, displayed: list[dict] | None = None,
                  reference_id: str | None = None) -> tuple[
        str, str, CourseOperation | None, list[ReplyOption], str | None]:
    """Resolve user's question against owned history and return a confirmation preview.

    intent controls the requested operation and scope. campus supplies authenticated
    Java reads and a non-mutating preview POST. today anchors explicit date filters.
    reference_id binds a singular follow-up to its displayed course.
    displayed restricts a follow-up deletion to records in the previous Java result.
    Returns answer, outcome, optional preview, clarification options and safe error code.
    """
    if "course_name" in intent.missing_slots:
        return "请告诉我是哪门 AI 课程，例如「操作系统」。", "CLARIFY", None, [], None
    if intent.clarification_required:
        return "请明确操作范围，例如指定一门课程、撤销上次 AI 加课，或删除所有 AI 添加的课程。", "CLARIFY", None, [], None
    scope = intent.scope or "SELECTED"
    kind = {"RESTORE": "RESTORE", "UPDATE": "UPDATE", "DELETE": "REMOVE", "UNDO_CREATE": "REMOVE"}[intent.verb]
    body: dict[str, Any] = {"kind": kind, "scope": scope}
    try:
        if displayed is not None:
            active = (await campus.read(f"{drafts.PATH}/assistant", drafts.AssistantCourses)).root
            reviewed_ids = {row["id"] for row in displayed}
            body["ids"] = [str(row.id) for row in active if not row.revokedAt and str(row.id) in reviewed_ids]
            if not body["ids"]:
                return "上轮清单中没有仍然有效的 AI 课程。", "CLARIFY", None, [], None
        elif scope == "SELECTED":
            params = {"revokedOnly": "true"} if kind == "RESTORE" else {}
            if intent.target and "#" not in intent.target:
                params["courseName"] = intent.target
            rows = (await campus.read(f"{drafts.PATH}/assistant", drafts.AssistantCourses, params=params)).root
            rows = [row for row in rows if bool(row.revokedAt) == (kind == "RESTORE")]
            if reference_id:
                rows = [row for row in rows if str(row.id) == reference_id]
            literal = normalize(intent.target or question)
            identifier = re.search(r"#([0-9a-f-]{36})(?![0-9a-f-])", question, re.I)
            if identifier:
                rows = [row for row in rows if str(row.id) == identifier[1].lower()]
            elif intent.target:
                exact = [row for row in rows if normalize(row.name) == literal]
                if not exact and kind == "REMOVE" and re.search(r"通过\s*AI\s*添加", question, re.I):
                    # Older course imports used the subject plus 实验 as the stored definition name.
                    candidates = (await campus.read(f"{drafts.PATH}/assistant", drafts.AssistantCourses)).root
                    exact = [row for row in candidates if not row.revokedAt and
                             normalize(row.name) in {literal + "实验", literal + "实验课"}]
                rows = exact
            else:
                # A literal course name plus command grammar may select a row. An arbitrary substring cannot.
                rows = [row for row in rows if normalize(row.name) in literal and
                        not SCOPE_WORDS.sub("", MUTATION.sub("", RECENT.sub("", literal.replace(normalize(row.name), "", 1))))
                        .strip("这门从中给那")]
            if kind == "REMOVE" and not identifier:
                conditions = drafts.fields(question, today, editing=True)
                if day := conditions.get("day_of_week"):
                    rows = [row for row in rows if any(value.isoweekday() == day for value in row.dates)]
                if conditions.get("date") and not day:
                    rows = [row for row in rows if conditions["date"] in row.dates]
                if location := conditions.get("classroom"):
                    rows = [row for row in rows if row.location and normalize(location) in normalize(row.location)]
            if not rows:
                return "没有找到唯一可匹配的 AI 课程。请提供完整课程名，也可在 AI 加课记录中查看。", "CLARIFY", None, [], None
            if len(rows) > 1:
                choices = [] if kind == "UPDATE" else [
                    ReplyOption(label=drafts.course_brief(row)[:80], message=f"恢复指定 #{row.id}" if kind == "RESTORE" else f"删除指定AI课程 #{row.id}") for row in rows[:4]]
                text = "找到多门同名 AI 课程，请补充能区分它们的日期或地点。"
                return text, "CLARIFY", None, choices, None
            body["ids"] = [str(rows[0].id)]
            if kind == "UPDATE":
                move = MOVE.fullmatch(unicodedata.normalize("NFKC", question).strip(" 。！？?!"))
                if not move:
                    return "请提供新的地点或星期和节次。", "CLARIFY", None, [], None
                values = drafts.fields(move[2], today, editing=True)
                body["move"] = {"dayOfWeek": values.get("day_of_week"), "startUnit": values.get("start_section"),
                                "endUnit": values.get("end_section")}
                if drafts.ROOM.fullmatch(move[2]):
                    body["move"]["location"] = move[2]
        preview = await campus.read(f"{drafts.PATH}/assistant/operations", CourseOperation, payload=body)
        if preview.kind != kind or (scope == "SELECTED" and sorted(str(row.id) for row in preview.courses) != sorted(body["ids"])):
            raise ToolError("UNVERIFIED_RECEIPT")
        verb = {"REMOVE": "移除", "RESTORE": "恢复", "UPDATE": "调整"}[kind]
        return f"已找到 {len(preview.courses)} 组待{verb}的 AI 课程安排。请核对清单后在卡片中确认。", "CLARIFY", preview, [], None
    except ToolError as error:
        code = str(error)
        message = {
            "COURSE_OPERATION_NO_MATCH": "没有找到符合条件的 AI 课程操作。",
            "COURSE_OPERATION_CHANGED": "课程状态已变化，请重新查询并核对。",
            "COURSE_CONFLICT": "调整后的时间与当前课表有冲突，请选另一个时间。",
            "AUTH_REQUIRED": "请先登录应用，再查看自己的 AI 课程。",
            "SESSION_EXPIRED": "登录已失效，请重新登录再查看自己的 AI 课程。",
        }.get(code, "暂时无法核实待操作的课程，请稍后重新查询。")
        return message, "CLARIFY" if code == "COURSE_OPERATION_NO_MATCH" else "ERROR", None, [], code
