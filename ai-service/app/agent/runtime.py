"""Agent request orchestration, independent of FastAPI response and app state."""
import asyncio
import logging
import re
from collections.abc import AsyncIterable, Awaitable, Callable, Coroutine
from dataclasses import dataclass
from datetime import datetime, timezone
from hashlib import blake2s
from time import perf_counter

import httpx
from langgraph.graph.state import CompiledStateGraph
from langsmith import tracing_context
from pydantic import ValidationError
from redis.exceptions import RedisError

from app.agent.intent import Intent
from app.agent import app_guidance, availability, course_operations, course_workflow, grades, academic_reads, leave
from app.agent.classroom_search import continued_room, direct_room_query
from app.agent.activity_intents import classify_activity
from app.agent.answer import error_response
from app.agent.campus_domains import ObjectResult
from app.agent.checkpoint import RedisConversations
from app.agent.clarification import (EDIT_TIME, ORDINAL, PENDING_CHOICE, PendingClarification, explicit_choice,
                                     resolve_choice, selection_candidate, selection_text)
from app.agent.competition import COMPETITION_TOOL_BUDGET
from app.agent.conversation import Conversations, PENDING_COURSE_SCHEDULE, SECRET_TEXT, STORAGE_FIELDS, TaskConflict, chat_messages, model_context
from app.agent.deepseek import Context as DeepSeekContext, direct_read
from app.agent.memory import NOTE_SAVE, memory_read_requested, read_memories, reply_preference
from app.agent.services import SHANGHAI, Context as ServiceContext, PrivateCampus, ToolError, is_private_service
from app.agent.state import Context
from app.agent.telemetry import Turn, event, report_progress, storage_failure
from app.agent.vision import ImageAnswer, ImageRequest, MAX_BODY_BYTES, VisionFailure, VisionProvider, clean_image, course_proposals
from app.clients.java import JavaClient
from app.clients.model import Composer, ModelBudget, ModelError
from app.config import Settings
from app.schemas import ChatRequest, ChatResponse, CourseProposal, CourseTask, Coverage, ReplyOption, Warning, WeatherContext
from app.tools.campus import CampusTools, ToolBudgetExceeded
from app.tools.competition_directory import competition_sites, personal_competition_request, ranked_competition_sites, REGISTRATION
from app.schemas import PublicSource
from app.tools.public_info import PublicInfo, WEATHER_FOLLOW_UP, plan_public, summarize_public

LOG = logging.getLogger("uvicorn.error.aust_agent")
PRIVATE_CONTEXT = {"SESSION_HINTS", "DISPLAYED_COURSES", "COURSE_WINDOW", "ACTIVITY_PAGE", "ROOM_FILTERS", "AI_COURSE_LIST", "PENDING_COURSE", "HISTORY", "COMPRESSED_HISTORY", "COURSE_TASK", "COURSE", "ACTIVITY", "PLAN"}
LEAVE_READ_UNAVAILABLE = "当前请假任务暂时无法读取，请稍后重试。为避免丢失已填写的信息，本次没有修改或提交请假内容。"
WRITE_UNCONFIRMED = "这次操作的结果暂时无法确认。请先到对应页面查看当前状态。"

SECOND_CLASS_PORTAL = "https://win.9xueqi.com/"
SECOND_CLASS = re.compile(r"二课|第二课堂|青春安理")
SECOND_PORTAL_REQUEST = re.compile(r"网页|网址|官网|原站|官方平台|链接|入口|(?:怎么|如何)登录")
SECOND_UNSUPPORTED = re.compile(r"签到|签退|补录|申诉|改密码|修改密码|发布活动")
PHOTO_COURSE = re.compile(r"^识别[。！! ]*$|加课|加入课表|(?:添加|导入|录入|同步).{0,12}(?:课程|课表)|(?:识别|提取).{0,12}(?:课程安排|课表)")


def utc_now() -> datetime:
    """Return an aware clock value for local-date conversion in the graph."""
    return datetime.now(timezone.utc)


class ClientDisconnected(Exception):
    """The HTTP client disconnected before the Agent finished."""


async def until_disconnect(disconnected: Callable[[], Awaitable[bool]], workflow: Coroutine):
    """Cancel outstanding Agent I/O if its HTTP client disconnects.

    Args:
        disconnected: Transport callback used after input has been read.
        workflow: Awaitable Agent execution.
    Returns:
        Completed graph state.
    Raises:
        ClientDisconnected: The caller closed its connection.
    """
    task = asyncio.create_task(workflow)
    try:
        while not task.done():
            await asyncio.wait({task}, timeout=0.2)
            if not task.done() and await disconnected():
                raise ClientDisconnected()
        return task.result()
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)


def merge_public(campus: ChatResponse | None, public: list[ChatResponse]) -> ChatResponse:
    """Merge public results with the campus response, retaining independent failures and cards."""
    if campus is None and len(public) == 1:
        return public[0]
    base = campus or public[0]
    items = ([campus] if campus else []) + public
    sources = list({source.url: source for item in items for source in item.public_sources}.values())[:16]
    matched = bool(sources or base.notices or base.campus_cards)
    outcome = "MATCHES" if matched else base.outcome
    if not matched and len(items) > 1 and outcome != "ACTION":
        if any(item.outcome == "CLARIFY" for item in items):
            outcome = "CLARIFY"
        elif any(item.outcome == "ERROR" for item in items):
            outcome = "ERROR"
    return base.model_copy(update={
        "answer": "\n\n".join(item.answer for item in items),
        "outcome": outcome,
        "composition": "MODEL" if any(item.composition == "MODEL" for item in items) else "DATA_ONLY",
        "public_sources": sources,
        "weather_context": next((item.weather_context for item in reversed(public) if item.weather_context), None),
        "warnings": [*base.warnings, *(warning for item in public if item is not base for warning in item.warnings)],
        "error_code": next((item.error_code for item in items if item.error_code), None),
    })



@dataclass(frozen=True)
class AgentRuntime:
    """Shared immutable dependencies. User authority, budgets and state are scoped to each turn."""

    config: Settings
    clock: Callable[[], datetime]
    java: JavaClient
    java_http: httpx.AsyncClient
    graph: CompiledStateGraph
    service_graph: CompiledStateGraph
    deepseek_graph: CompiledStateGraph
    conversations: Conversations
    redis_conversations: RedisConversations | None
    composer: Composer | None
    vision: VisionProvider | None
    public_info: PublicInfo | None

    model_budget: ModelBudget | None = None

    async def load_references(self, key: bytes | None) -> dict:
        """Load key's short-term context and return an empty snapshot when the shared store is unavailable."""
        if self.redis_conversations is None:
            return self.conversations.get(key)
        started = perf_counter()
        try:
            async with asyncio.timeout(0.5):
                references = await self.redis_conversations.get(key)
                if not isinstance(references, dict):
                    raise ValueError("Invalid conversation snapshot")
                return references
        except (RedisError, TimeoutError, ValueError, TypeError, KeyError):
            storage_failure("conversation_read", started)
            return {}

    async def remember(self, turn: Turn) -> bool:
        """Persist the staged update and attach the leave revision only after storage acknowledges it."""
        if turn.remember is None or turn.storage_degraded:
            return not turn.storage_degraded
        key, result, public, question = turn.remember
        turn.remember = None
        started = perf_counter()
        revisions = {"task_revision": turn.task_revision}
        if turn.leave_task_revision is not None:
            revisions["leave_task_revision"] = turn.leave_task_revision
        try:
            if self.redis_conversations is None:
                saved_leave = self.conversations.save(key, result, public=public, question=question, **revisions)
            else:
                async with asyncio.timeout(0.5):
                    saved_leave = await self.redis_conversations.save(key, result, public=public, question=question, **revisions)
            if saved_leave is not None:
                result.leave_action = saved_leave
            return True
        except TaskConflict:
            storage_failure("conversation_write", started, result="STALE_TASK")
        except (RedisError, TimeoutError, ValueError):
            storage_failure("conversation_write", started)
        return False

    async def run_text(self, body: ChatRequest, turn: Turn, authorization: str | None,
                       disconnected: Callable[[], Awaitable[bool]],
                       image_proposals: list[CourseProposal] | None = None) -> ChatResponse:
        """Run a validated message or image's course proposals under turn's request-local limits.

        authorization is the current app session and disconnected checks the active transport.
        Returns a structured campus reply and populates turn's HTTP metadata.
        """
        request_id = turn.request_id
        config = self.config
        if SECRET_TEXT.search(body.question):
            turn.route = "input"
            turn.no_store = True
            return error_response(request_id, body.session_id, "SENSITIVE_INPUT", "请勿在对话中发送密码或密钥；平台授权请使用「我的」。")
        if image_proposals is None and not body.draft_time and (help_text := app_guidance.local_answer(body.question)):
            turn.route = "input"
            turn.no_store = True
            return ChatResponse(request_id=request_id, session_id=body.session_id, answer=help_text,
                                coverage=Coverage(status="NOT_CHECKED"), outcome="CHAT", composition="DATA_ONLY")
        if image_proposals is None and not body.draft_time and availability.denied(body.question):
            turn.route = "input"
            turn.no_store = True
            return ChatResponse(request_id=request_id, session_id=body.session_id,
                                answer="没有查询你的课表。你可以告诉我已知的安排，我再帮你判断。",
                                coverage=Coverage(status="NOT_CHECKED"), outcome="CLARIFY", composition="DATA_ONLY")
        attendance_entry = re.fullmatch(r"(?:我想|我要|帮我|请帮我)?\s*(?:扫码)?(?:签到|签退)[。！! ]*", body.question)
        if image_proposals is None and (attendance_entry or SECOND_CLASS.search(body.question) and (
                SECOND_PORTAL_REQUEST.search(body.question) or SECOND_UNSUPPORTED.search(body.question)
                and not re.search(r"记录|状态|成功|了吗|能不能查", body.question)
        )) and not re.search(r"顺便|同时|另外|以及|并且", body.question):
            turn.route = "second_classroom_portal"
            result = ChatResponse(request_id=request_id, session_id=body.session_id,
                answer=("打开第二课堂官方网页，进入对应活动后使用平台提供的签到或签退入口。"
                        if attendance_entry else "打开第二课堂网页后，选择「安徽理工大学」。"),
                coverage=Coverage(status="NOT_CHECKED"), outcome="ACTION", second_class_portal=SECOND_CLASS_PORTAL)
            campus = PrivateCampus(self.java_http, authorization)
            key = self.conversations.key(campus.bearer, body.session_id)
            turn.task_revision = (await self.load_references(key)).get("TASK_REVISION")
            turn.remember = (key, result, not campus.bearer, body.question)
            return result
        try:
            async with asyncio.timeout(config.chat_timeout):
                # Do not send university records or user messages to incidental tracing integrations.
                with tracing_context(enabled=False):
                    return await until_disconnect(disconnected, self._text_workflow(body, turn, authorization, image_proposals))
        except ClientDisconnected:
            turn.status = 499
            if turn.campus_write_attempts:
                return error_response(request_id, body.session_id, "WRITE_UNCONFIRMED", WRITE_UNCONFIRMED)
            return error_response(request_id, body.session_id, "CANCELLED", "已取消查询。")
        except TimeoutError:
            if turn.campus_write_attempts:
                turn.status = 200
                return error_response(request_id, body.session_id, "WRITE_UNCONFIRMED", WRITE_UNCONFIRMED)
            turn.status = 504
            return error_response(request_id, body.session_id, "REQUEST_TIMEOUT", "校园查询超过时限，请缩小查询范围或稍后重试。")
        except ToolBudgetExceeded:
            turn.status = 500
            return error_response(request_id, body.session_id, "TOOL_LIMIT", "公告查询达到调用上限，请缩小查询范围。")
        except Exception as exc:
            LOG.error("request_id=%s error_type=%s", request_id, type(exc).__name__)
            if turn.campus_write_attempts:
                turn.status = 200
                return error_response(request_id, body.session_id, "WRITE_UNCONFIRMED", WRITE_UNCONFIRMED)
            turn.status = 500
            return error_response(request_id, body.session_id, "INTERNAL_ERROR", "校园助手暂时无法处理该请求。")

    async def _text_workflow(self, body: ChatRequest, turn: Turn, authorization: str | None,
                             image_proposals: list[CourseProposal] | None) -> ChatResponse:
        """Dispatch validated body under turn with the user authorization and optional course proposals.

        Returns the selected workflow's response and updates the transport metadata on turn.
        """
        request_id, clock, config = turn.request_id, self.clock, self.config
        if body.draft_action is not None:
            return await self._course_draft_action(body, turn, authorization)
        private_for_leave = PrivateCampus(self.java_http, authorization)
        leave_key = self.conversations.key(private_for_leave.bearer, body.session_id)
        references = await self.load_references(leave_key) if leave_key is not None else {}
        turn.task_revision = references.get("TASK_REVISION")
        prior_leave = references.get("LEAVE_DRAFT") if private_for_leave.bearer else None
        consider_leave = not body.draft_time and image_proposals is None
        active_course = references.get("COURSE_TASK") or {}
        edit = course_workflow.draft_follow_up(body.question) if consider_leave and active_course.get("active") else None
        editing_course_name = bool(edit and edit.course_name is not None)
        leave_kind = leave.route(body.question, prior_leave) if consider_leave and not editing_course_name else None
        course_refs = references.get("DISPLAYED_COURSES", []) if private_for_leave.bearer else []
        if (consider_leave and not leave_kind and not editing_course_name and prior_leave and course_refs
                and leave.COURSE_CHOICE.fullmatch(body.question.strip(" 。！!"))):
            leave_kind = "DRAFT"
        if (consider_leave and private_for_leave.bearer and leave_key and turn.storage_degraded
                and (leave_kind in {"DRAFT", "CANCEL", "COMPLETE"} or leave_kind is None and leave.looks_like_follow_up(body.question))):
            turn.route = "campus_leave"
            turn.no_store = True
            return error_response(request_id, body.session_id, "LEAVE_TASK_UNAVAILABLE", LEAVE_READ_UNAVAILABLE)
        if leave_kind:
            turn.route = "campus_leave"
            turn.no_store = True
            turn.leave_task_revision = references.get("LEAVE_TASK_REVISION")
            if leave_kind == "COMPLETE":
                if not private_for_leave.bearer or not leave_key:
                    return error_response(request_id, body.session_id, "AUTH_REQUIRED", "请登录后结束对应的请假草稿。")
                target = leave.FINISH_LEAVE.fullmatch(body.question).groups()
                if prior_leave and target != (prior_leave.get("task_id"), prior_leave.get("task_revision")):
                    return error_response(request_id, body.session_id, "STALE_LEAVE_DRAFT", "当前请假草稿已更新，已保留较新的草稿。")
                if not prior_leave:
                    return ChatResponse(request_id=request_id, session_id=body.session_id,
                        answer="对应的请假草稿已结束或过期。", coverage=Coverage(status="NOT_CHECKED"), outcome="CHAT")
            with_model = self.composer if config.llm_provider != "disabled" else None
            action, answer, options, auth_req, outcome = await leave.action(
                leave_kind,
                body.question,
                clock(),
                with_model,
                request_id,
                private=private_for_leave,
                prior_leave=prior_leave,
                course_refs=course_refs,
            )
            result = ChatResponse(
                request_id=request_id,
                session_id=body.session_id,
                answer=answer,
                coverage=Coverage(status="NOT_CHECKED"),
                outcome=outcome,
                leave_action=action,
                clarification_options=options,
                authorization_required=auth_req,
            )
            turn.remember = (leave_key, result, not private_for_leave.bearer, None)
            if leave_key and private_for_leave.bearer and leave_kind in {"DRAFT", "CANCEL", "COMPLETE"} and not await self.remember(turn):
                return error_response(request_id, body.session_id, "LEAVE_TASK_SAVE_UNCONFIRMED", "暂时无法核实请假草稿的变更，请重试。")
            return result
        ctx = Context(CampusTools(self.java), self.composer, clock, config.timezone,
                      production=config.environment == "production")
        chat_model = self.composer if callable(getattr(self.composer, "complete", None)) else None
        chat_enabled = config.llm_provider != "disabled" and chat_model is not None
        offline = config.llm_provider == "disabled" and self.composer is None
        offline_warning = Warning(code="MODEL_DISABLED", message="本地测试模式未连接 DeepSeek，只能使用规则查询。")
        if body.draft_time:
            body = body.model_copy(update={"question": "修改加课草稿"})
        clauses, explicit_activity_request = classify_activity(body.question)
        public_hint, _ = plan_public(body.question)
        public_follow_up = bool(body.session_id and WEATHER_FOLLOW_UP.fullmatch(body.question))
        if (body.draft_time or image_proposals is not None or chat_enabled or explicit_activity_request and len(clauses) <= 4
                or public_hint or public_follow_up
                or "草稿" in body.question or direct_read(body.question, references, clock().astimezone(SHANGHAI).date()) or reply_preference(body.question)
                or NOTE_SAVE.fullmatch(body.question) or memory_read_requested(body.question)
                or body.session_id and re.search(r"第\s*[一二三四五六七八九十两\d]+\s*[条节个项]", body.question)
                or grades.grade_intent(body.question) or academic_reads.is_exam_query(body.question) or direct_room_query(body.question)
                or course_operations.recognize_course_operation(body.question) or course_workflow.handles(body.question, None)
                or body.session_id and authorization and (
                    selection_candidate(body.question) or course_workflow.draft_follow_up(body.question)
                    or course_workflow.CONFIRM.fullmatch(body.question)
                    or course_workflow.PREVIEW.fullmatch(body.question.strip("。！! ")))):
            return await self._contextual_chat(body, turn, authorization, image_proposals, chat_model, chat_enabled, references)
        if body.session_id and authorization:
            if continued_room(body.question, references) or (references.get("HISTORY") and not is_private_service(body.question)) or "ACTIVITY_PAGE" in references or {"PENDING_COURSE", "AI_COURSE_LIST"} & references.keys() or (references.get("COURSE_TASK") or {}).get("active"):
                return await self._contextual_chat(body, turn, authorization, image_proposals, chat_model, chat_enabled, references)
        if is_private_service(body.question):
            turn.route = "rule_service"
            turn.no_store = True
            private = PrivateCampus(self.java_http, authorization)
            scoped = await self.service_graph.ainvoke(
                {"request": body, "request_id": request_id}, context=ServiceContext(private, clock))
            result = scoped["result"]
            turn.remember = (leave_key, result, not private.bearer, body.question)
            return result.model_copy(update={"warnings": [*result.warnings, offline_warning]}) if offline else result
        turn.route = "notice"
        state = await self.graph.ainvoke(
            {"request": body, "request_id": request_id}, config={"recursion_limit": 12}, context=ctx)
        turn.status = state["status_code"]
        result = state["response"]
        turn.remember = (leave_key, result, not private_for_leave.bearer, body.question)
        return result.model_copy(update={"warnings": [*result.warnings, offline_warning]}) if offline else result

    async def _course_draft_action(self, body: ChatRequest, turn: Turn, authorization: str | None) -> ChatResponse:
        turn.route, turn.no_store = "course_draft_action", True
        action = body.draft_action
        campus = PrivateCampus(self.java_http, authorization)
        key = self.conversations.key(campus.bearer, body.session_id)
        common = dict(request_id=turn.request_id, session_id=body.session_id,
                      composition="DATA_ONLY", coverage=Coverage(status="NOT_CHECKED"))
        if key is None:
            return ChatResponse(**common, answer="请先登录，再核对草稿。", outcome="ACTION",
                                authorization_required="ACADEMIC")
        references = await self.load_references(key)
        if turn.storage_degraded:
            return error_response(turn.request_id, body.session_id, "CONVERSATION_STORAGE_DEGRADED",
                                  "暂时无法读取当前草稿，请稍后重试。")
        raw = references.get("COURSE_TASK")
        task = CourseTask.model_validate(raw) if raw else None
        if (task is None or not task.active or task.committed or task.revision != action.revision
                or task.error == "DRAFT_STATUS_UNCONFIRMED"
                or (task.batch.id if task.batch else None) != action.draft_id):
            return ChatResponse(**common, answer="这张草稿卡已失效，请打开最新草稿。", outcome="CLARIFY",
                                tool_status="STALE_COURSE_CARD")
        turn.task_revision = references.get("TASK_REVISION")
        if action.action == "CANCEL":
            if task.batch is None:
                try:
                    await campus.read("auth/me", ObjectResult)
                except ToolError as failure:
                    return ChatResponse(**common, answer="暂时无法核验当前登录。", outcome="ERROR",
                                        error_code=str(failure), authorization_required=failure.authorization)
            text, task, outcome = await course_workflow.run(
                "", raw, campus, self.clock().astimezone(SHANGHAI).date(), cancel=True,
            )
        else:
            try:
                task = await course_workflow.confirm_draft(campus, task, action.allow_conflict)
                text, outcome = "课程已添加，并已核对课表记录。", "ACTION"
            except ToolError as failure:
                error = str(failure)
                if error in {"AUTH_REQUIRED", "SESSION_EXPIRED"}:
                    return ChatResponse(**common, answer="请重新登录，再核对草稿。", outcome="ACTION",
                                        authorization_required="ACADEMIC", error_code=error)
                if error in {"DRAFT_NOT_FOUND", "DRAFT_EXPIRED", "DRAFT_CONFLICTS_CHANGED", "COURSE_CONFLICT", "DRAFT_CANCELLED"}:
                    task = task.model_copy(update={"error": error, "batch": None})
                    text = "草稿预览已失效或冲突发生变化，请重新预览。"
                else:
                    task = task.model_copy(update={"error": "DRAFT_STATUS_UNCONFIRMED"})
                    text = "暂时无法核对添加结果，请先查看课表或 AI 加课记录。"
                outcome = "ERROR"
        response = ChatResponse(**common, answer=text, outcome=outcome, course_task=task, error_code=task.error,
                                authorization_required="ACADEMIC" if task.error in {"AUTH_REQUIRED", "SESSION_EXPIRED"} else None)
        turn.remember = (key, response, False, None)
        return response

    async def _interpret_choice(self, body: ChatRequest, turn: Turn, pending: PendingClarification,
                                prior_course: dict, custom_time: str | None, model) -> str | ChatResponse | None:
        """Resolve a verified user's pending choice, fall through on new topics, or produce a scoped clarification.

        body and turn identify the request. pending holds the visible options;
        prior_course is the current owned snapshot. custom_time, when present,
        is an explicitly supplied clock range. model may match a label index.
        Returns a normal chat message, None when the turn shifted to a substantive new sentence,
        or a response that leaves the draft intact.
        """
        task = CourseTask.model_validate(prior_course) if pending.draft and prior_course else None
        common = dict(request_id=turn.request_id, session_id=body.session_id, outcome="CLARIFY",
                      coverage=Coverage(status="NOT_CHECKED"), course_task=task)
        if pending.draft and (not task or not task.active or task.committed or pending.task_revision != turn.task_revision):
            return ChatResponse(answer="这组选项对应的草稿已经变化。可以说「继续加课草稿」查看当前版本。", **common)
        if custom_time:
            return pending.options[-1].message + custom_time
        selected = await resolve_choice(body.question, pending.options, model, turn.request_id)
        if selected is not None and 1 <= selected <= len(pending.options):
            option = pending.options[selected - 1]
            if isinstance(option, ReplyOption):
                return option.message
            answer = ("可以直接告诉我你的条件，例如「" + option.message.strip() + " …」。"
                      if option.message.strip() else "可以直接告诉我你的想法，我接着处理。")
        elif selected is None and len(selection_text(body.question)) >= 4 and not ORDINAL.search(selection_text(body.question)):
            return None
        else:
            answer = "我还没确定你指哪一项。可以说「第一个」，或直接补充你的条件。"
        return ChatResponse(answer=answer, clarification_options=pending.options, **common)

    async def _contextual_chat(self, body: ChatRequest, turn: Turn, authorization: str | None,
                               image_proposals: list[CourseProposal] | None, chat_model, chat_enabled: bool, references: dict) -> ChatResponse:
        """Run session-aware campus and public workflows, sharing turn's request scope.

        body contains the user request, authorization scopes Java and image_proposals come from vision.
        chat_model, when enabled by chat_enabled, handles structured intent and response composition.
        Returns a structured reply and stages a short-term history update for the completed turn.
        """
        request_id, clock, config = turn.request_id, self.clock, self.config
        turn.no_store = True
        private = PrivateCampus(self.java_http, authorization)

        async def notices(question, filters=None, *, competition=False):
            """Return verified announcements for question, applying filters and the competition read budget."""
            verified = Context(CampusTools(self.java, calls_left=COMPETITION_TOOL_BUDGET if competition else 12),
                               None, clock, config.timezone, production=True,
                               notice_filters=filters, competition=competition)
            result = await self.graph.ainvoke({"request": body.model_copy(update={"question": question}),
                                                  "request_id": request_id}, context=verified)
            return result["response"]

        turn.route = "campus_graph"
        original_question = body.question
        key = self.conversations.key(private.bearer, body.session_id)
        raw_pending = references.get(PENDING_CHOICE)
        try:
            pending = PendingClarification.model_validate(raw_pending) if raw_pending and private.bearer else None
        except ValidationError:
            pending = None
        retained_schedule = references.get(PENDING_COURSE_SCHEDULE)
        references = {kind: value for kind, value in references.items()
                      if kind not in STORAGE_FIELDS | {PENDING_CHOICE, "LEAVE_DRAFT", PENDING_COURSE_SCHEDULE}}
        prior_course = references.get("COURSE_TASK") or {}
        inherit_schedule = bool(retained_schedule and course_workflow.INHERIT.fullmatch(body.question))
        cancel_schedule = bool(retained_schedule and course_workflow.CANCEL.fullmatch(body.question))
        schedule_command = bool(not body.draft_time and image_proposals is None and (inherit_schedule or cancel_schedule))
        custom_time = None
        if (pending and pending.draft and not isinstance(pending.options[-1], ReplyOption)
                and EDIT_TIME.fullmatch(pending.options[-1].message)):
            candidate_value = course_workflow.normalize_schedule_numbers(
                re.sub(r"^(?:就)?(?:时间(?:改成|改为|是|为)?|改成|改为|换成|用|按)?\s*", "", selection_text(body.question))
            )
            if course_workflow.CLOCK.fullmatch(candidate_value):
                custom_time = candidate_value
        draft_input = course_workflow.draft_follow_up(body.question, prior_course.get("groups"))
        name_edit = bool(prior_course.get("active") and draft_input and draft_input.course_name is not None)
        selecting = bool(pending and image_proposals is None and not schedule_command and not name_edit and
                         (custom_time or selection_candidate(body.question)
                          or explicit_choice(selection_text(body.question), pending.options) is not None))
        course_follow_up = bool(body.draft_time or schedule_command or course_workflow.RESUME.fullmatch(body.question)
                                or course_workflow.COURSE_NAME.fullmatch(body.question)
                                or prior_course.get("active") and draft_input)
        memory_command = bool(NOTE_SAVE.fullmatch(body.question) or memory_read_requested(body.question)
                              or reply_preference(body.question))
        if turn.storage_degraded and image_proposals is None and (course_follow_up or draft_input):
            return error_response(request_id, body.session_id, "CONVERSATION_STORAGE_DEGRADED",
                                  "暂时无法读取加课草稿，请稍后重试。")
        last_weather = WeatherContext.model_validate(references["WEATHER"]) if "WEATHER" in references else None
        prior_city = last_weather.city if last_weather else None
        online, remaining = (([], body.question) if image_proposals is not None or course_follow_up or memory_command or selecting
                             else plan_public(body.question, prior_city))
        history = references.get("HISTORY") or []
        uses_contest_history = False
        if history and (not online or all(not competition_sites(call.query) for call in online)) and re.fullmatch(r"(?:查一下|看看|查|不是学校的公告[，,]我要)?(?:它的|这个比赛的)?(?:官网|官方网站)[？?。 ]*", body.question):
            sites = competition_sites(history[-1]["user"])
            if sites:
                online, remaining = plan_public("、".join(site[0] for site in sites) + "官网")
                uses_contest_history = True
        identity_problem = None
        if (remaining or uses_contest_history) and private.bearer and (selecting or schedule_command or any(references.get(kind) for kind in PRIVATE_CONTEXT)):
            try:
                identity = await self.java_http.get('/api/v1/auth/me', headers={'Authorization': private.bearer})
                identity_status = identity.status_code
            except httpx.HTTPError:
                identity_status = 503
            if identity_status != 200:
                expired = identity_status == 401
                failure = error_response(request_id, body.session_id, 'CONTEXT_AUTH_UNCONFIRMED',
                    '应用登录已失效，请重新登录后继续。' if expired else
                    '暂时无法验证会话，请稍后重试。').model_copy(update={
                        "authorization_required": "ACADEMIC" if expired else None})
                identity_problem = {"status": 200 if expired else 503, "result": failure}
                if not online or uses_contest_history:
                    turn.status = identity_problem["status"]
                    return failure
        schedule_id = None
        if schedule_command and private.bearer:
            groups = [CourseProposal.model_validate(row) for row in retained_schedule["groups"]]
            schedule_id = groups[0].draft_item_id
            if inherit_schedule:
                image_proposals = groups
            elif not prior_course.get("active"):
                result = ChatResponse(request_id=request_id, session_id=body.session_id, coverage=Coverage(status="NOT_CHECKED"),
                                      answer="已取消之前识别的课程安排。", outcome="ACTION", consume_course_schedule=schedule_id)
                turn.remember = (key, result, False, None)
                return result if await self.remember(turn) else error_response(
                    request_id, body.session_id, "COURSE_DRAFT_SAVE_UNCONFIRMED", "暂时无法核实是否取消，请重试。")
        if original_question == "继续查找相关活动" and (page := references.get("ACTIVITY_PAGE")):
            references["NEXT_ACTIVITY_PAGE"] = page["next"]
            body = body.model_copy(update={"question": page["question"]})
            selecting = False
        if selecting and pending:
            started = perf_counter()
            resolution = await self._interpret_choice(body, turn, pending, prior_course, custom_time, chat_model)
            if isinstance(resolution, ChatResponse):
                turn.remember = (key, resolution, False, None)
                event("agent.workflow", stage="clarification", result="CLARIFY", started=started)
                return resolution
            if isinstance(resolution, str):
                body = body.model_copy(update={"question": resolution})
                event("agent.workflow", stage="clarification", result="RESOLVED", started=started)

        history = references.get("HISTORY") or []
        if not identity_problem and history and re.fullmatch(r"(?:我)?(?:上一个问你的问题|刚才问了什么|上个问题是什么)[？?。 ]*", body.question):
            previous = history[-1]["user"]
            result = ChatResponse(request_id=request_id, session_id=body.session_id, coverage=Coverage(status="NOT_CHECKED"),
                                  outcome="CHAT", answer=f"你上一条问的是「{previous}」。", composition="DATA_ONLY")
            turn.remember = (key, result, private.bearer is None, body.question)
            return result
        async def run_graph(question, phase, proposals=None):
            """Run question using phase's checkpoint namespace and optional vision course proposals."""
            started = perf_counter()
            result = await self.deepseek_graph.ainvoke(
                {"request": body.model_copy(update={"question": question}),
                 "request_id": request_id, "references": model_context(references, question),
                 **({"image_proposals": proposals} if proposals is not None else {})},
                config={'configurable': {'thread_id': ':'.join(
                    (key.hex() if key else 'anonymous', str(request_id), phase))}},
                context=DeepSeekContext(chat_model, private, clock, notices,
                    self.vision is not None, self.public_info is not None,
                    config.public_tools_enabled and config.web_search_api_key is not None))
            intent = result.get("intent_result")
            tier = (result.get("availability") or {}).get("mode")
            if not tier and result.get("fast_schedule"):
                tier = "fast"
            if not tier and intent and intent.intent == Intent.schedule_query:
                tier = "agent"
            event("agent.workflow", stage=phase, result=result["result"].outcome, started=started,
                  intent=str(intent.intent) if intent else "", schedule_tier=tier or "",
                  verified_windows=len(result.get("windows", [])))
            return result

        async def run_turn(question, phase):
            """Return the workflow envelope for the secondary question and its fixed phase name."""
            public_calls, remaining = plan_public(question, prior_city)
            if not public_calls or remaining:
                return await run_graph(question, phase)
            return {"result": await run_public(public_calls)}

        async def run_public(calls, *, digest=True):
            """Return verified public results for calls and optionally summarize them when digest is true."""
            service = self.public_info


            async def read_one(call):
                """Fetch call and preserve the structured evidence during optional summarization."""
                if call.kind in {"competition_website", "competition_registration"}:
                    sites = competition_sites(call.query)
                    registration = call.kind == "competition_registration"
                    sources = [PublicSource(kind="WEB", title=title + (" · 报名入口" if registration and title in REGISTRATION else " · 官网"),
                                            url=REGISTRATION.get(title, url) if registration else url) for title, _, url in sites]
                    answer = ("尚未核实这项赛事的官方链接，请提供赛事全称。" if not sites else
                              "数学建模有不同赛事，请选择对应主办方。" if len(sites) > 1 else
                              "主办方的报名入口如下。" if registration and sites[0][0] in REGISTRATION else
                              "已核实主办方官网，可在官网查看本届报名安排。" if registration else "主办方官网如下。")
                    return ChatResponse(request_id=request_id, session_id=body.session_id, coverage=Coverage(status="NOT_CHECKED"),
                        outcome="MATCHES" if sites else "CLARIFY", public_sources=sources, composition="DATA_ONLY", answer=answer)
                if service is None:
                    return error_response(request_id, body.session_id, "PUBLIC_TOOLS_DISABLED", "联网查询暂未启用。")
                started = perf_counter()
                report_progress("public_read")
                found = await service.lookup(call, request_id, body.session_id, clock(), last_weather)
                event("agent.public", stage=call.kind, result=found.outcome, started=started)
                return await summarize_public(chat_model, call, found) if digest else found

            return merge_public(None, await asyncio.gather(*(read_one(call) for call in calls)))

        async def run_campus(question):
            """Route only the campus question and return its result and optional workflow status."""
            if identity_problem:
                return identity_problem
            activity_clauses, explicit_activity = classify_activity(question)
            if (body.draft_time or continued_room(question, references) or chat_enabled
                    or direct_read(question, references, clock().astimezone(SHANGHAI).date()) or reply_preference(question)
                    or grades.grade_intent(question) or academic_reads.is_exam_query(question) or direct_room_query(question) or explicit_activity and len(activity_clauses) <= 4):
                return await run_graph(question, "campus")
            if is_private_service(question):
                return await self.service_graph.ainvoke(
                    {"request": body.model_copy(update={"question": question}), "request_id": request_id},
                    context=ServiceContext(private, clock))
            return {"result": await notices(question)}

        first, *rest = re.split(r"(?:[,，；;]?\s*(?:顺便|同时|另外|并且)|[,，；;]\s*)(?=(?:帮我)?(?:查|看看|看下|问一下))",
                                body.question, maxsplit=1)
        if (not online and not selecting and not course_follow_up and not image_proposals
                and not identity_problem and personal_competition_request(body.question)):
            turn.route = "competition_discovery"

            async def profile_terms() -> list[str]:
                """Read verified academic labels and approved interests without passing them to the public lookup."""
                if not private.bearer:
                    return []
                profile, memories = await asyncio.gather(private.read("second-classroom/me", ObjectResult),
                                                         read_memories(private), return_exceptions=True)
                labels = [value for field in ("collegeName", "majorName")
                          if isinstance(profile, ObjectResult) and isinstance(value := profile.root.get(field), str)]
                if isinstance(memories, list):
                    labels.extend(value for row in memories if row.memoryType in {"interest", "activity_preference"}
                                  for value in row.memoryValue)
                return labels

            campus, terms = await asyncio.gather(notices(body.question, competition=True), profile_terms())
            sources = [PublicSource(kind="WEB", title=title + " · 主办方官网", url=url,
                                    excerpt=("与已核实的专业或已保存偏好相关；" if matches else "") +
                                    "参赛资格待核实。报名日期、条件与学校认可情况待确认。")
                       for title, url, matches in ranked_competition_sites(terms)]
            public = ChatResponse(request_id=request_id, session_id=body.session_id, coverage=Coverage(status="NOT_CHECKED"),
                                  outcome="MATCHES", public_sources=sources, composition="DATA_ONLY",
                                  answer=("这些校外赛事是可进一步核对的候选。请按本届章程核对资格。"
                                          if terms else "以下是主办方目录中的候选。目前没有可用于匹配的专业或兴趣信息。"))
            result = merge_public(campus, [public])
            turn.remember = (key, result, private.bearer is None, body.question)
            return result
        if online:
            turn.route = "combined" if remaining else "public"
            if remaining:
                routed, public_result = await asyncio.gather(run_campus(remaining), run_public(online, digest=False))
                result = merge_public(routed["result"], [public_result])
            else:
                result = await run_public(online)
                routed = {}
        elif rest and not (course_follow_up or memory_command) and (image_proposals is not None or reply_preference(first)
                       or course_workflow.handles(first, references.get("COURSE_TASK"))):
            turn.route = "combined"
            routed = await run_graph(first, "course", image_proposals)
            other = (await run_turn(rest[0], "secondary"))["result"]
            primary = routed["result"]
            result = other.model_copy(update={"course_task": primary.course_task, "course_draft": primary.course_draft,
                "clarification_options": primary.clarification_options or other.clarification_options,
                "answer": primary.answer + "\n\n" + other.answer,
                "outcome": "MATCHES" if other.notices or other.campus_cards or other.public_sources else primary.outcome,
                "authorization_required": primary.authorization_required or other.authorization_required,
                "error_code": primary.error_code or other.error_code})
        else:
            routed = await run_graph(body.question, "chat", image_proposals)
            result = routed["result"]
        if schedule_id and result.course_task and result.outcome != "ERROR":
            task = result.course_task
            adopted = inherit_schedule and task.groups and task.groups[0].draft_item_id == schedule_id
            if adopted or cancel_schedule and not task.active:
                result.consume_course_schedule = schedule_id
            if adopted and all(row.teacher and row.day_of_week and row.start_section and row.weeks
                               and set(row.missing_fields) - {"semester_id"} == {"course_name"} for row in task.groups):
                result.answer = (f"已经读取之前的课程安排，共整理出{len(task.groups)}组课程。"
                                 "星期、节次、周次、地点和教师已经保留，目前只需要补充课程名称。")
        turn.status = 200 if online and result.outcome != "ERROR" else routed.get("status", 200)
        intent = routed.get('intent_result')
        memory_turn = intent and any(str(task.intent).startswith('memory_') for task in intent.tasks or [intent])
        course_operation = intent and intent.intent in course_operations.OPERATIONS
        if intent:
            selected_tool = ",".join(call[0] for call in routed.get("calls", []))
            if routed.get("course_workflow_kind"):
                if routed.get("confirm_course_operation"):
                    selected_tool = "confirm_course_operation"
                elif routed.get("cancel_course_operation"):
                    selected_tool = "cancel_course_operation"
                elif result.course_operation:
                    selected_tool = "preview_course_operation"
                elif result.course_task:
                    selected_tool = "course_draft_workflow"
                elif intent.intent.value == "course_check_conflict":
                    selected_tool = "check_course_conflicts"
            target_digest = (blake2s(intent.target.encode(), key=key, digest_size=12).hexdigest()
                             if key and private.bearer and intent.target else "")
            event("agent.intent", stage=intent.action, domain=intent.domain, action=intent.verb, confidence=intent.confidence,
                  context_mode=intent.context_mode, target=target_digest, target_present=bool(intent.target), target_scope=intent.scope or "",
                  selected_route="course" if routed.get("course_workflow_kind") else turn.route, selected_tool=selected_tool,
                  execution_status=result.outcome, failure_reason=result.error_code or "",
                  result=result.error_code or result.outcome,
                  started=turn.started, entity_count=len(intent.entities), filter_count=len(intent.filters),
                  missing_slot_count=len(intent.missing_slots), conversation_id=key.hex()[:24] if key else "",
                  question_length=len(original_question),
                  explicit_correction=bool(re.match(r"^(?:不对|哦不对|我说错了|我更正|说错了)[，,：:\s]", original_question)))
        history_question = None if memory_turn or course_operation or result.course_task or grades.grade_intent(body.question) or academic_reads.is_exam_query(body.question) else original_question
        if SECOND_CLASS.search(body.question) and (
                result.authorization_required == "SECOND_CLASSROOM"
                or result.outcome in {"ERROR", "CLARIFY", "LIMITED_NO_MATCH"}):
            result = result.model_copy(update={"second_class_portal": SECOND_CLASS_PORTAL})
        # An acknowledged result is returned even when optional short-term persistence fails.
        if result.tool_status != "STALE_COURSE_CARD":
            turn.remember = (key, result, private.bearer is None, history_question)
        name_saved = bool(name_edit and result.course_task and str(result.course_task.revision) != prior_course.get("revision"))
        if ((body.draft_time and body.draft_time.save_only or name_saved) and result.outcome == "ACTION"
                or result.consume_course_schedule) and not await self.remember(turn):
            return error_response(request_id, body.session_id, "COURSE_DRAFT_SAVE_UNCONFIRMED", "暂时无法核实草稿修改，请刷新后重试。")
        return result

    async def run_image(self, stream: AsyncIterable[bytes], turn: Turn, authorization: str | None,
                        disconnected: Callable[[], Awaitable[bool]]) -> ChatResponse:
        """Validate authorized streamed bytes and use turn's shared model budget for vision and course handling.

        authorization is the current app session and disconnected is polled after reading the upload.
        Returns a structured reply and sets turn status for any image or workflow error.
        """
        request_id = turn.request_id
        turn.no_store = True
        turn.route = "vision"
        config = self.config
        session_id = None
        private = PrivateCampus(self.java_http, authorization)
        problems = {
            "AUTH_REQUIRED": (401, "请先在「我的」登录后上传图片。"),
            "SESSION_EXPIRED": (401, "登录已失效，请重新登录后上传。"),
            "VISION_DISABLED": (503, "图片识别暂不可用，可以先把要问的内容发成文字。"),
            "IMAGE_TOO_LARGE": (413, "图片过大，请压缩或裁剪后重试。"),
            "IMAGE_INVALID": (422, "请上传可打开的 JPEG、PNG 或 WebP 图片。"),
            "IMAGE_UPLOAD_TIMEOUT": (408, "图片上传超时，请检查网络后重试。"),
            "IMAGE_RECOGNITION_TIMEOUT": (504, "图片识别超时，请重试或裁剪到关键信息。"),
            "IMAGE_RECOGNITION_FAILED": (502, "暂时没能读出图片内容。可以重试或发送文字。"),
            "IMAGE_NO_COURSES": (422, "图片里未识别到课程安排，请裁剪到课程区域后重试。"),
            "SENSITIVE_INPUT": (422, "请勿在对话中发送密码或密钥。"),
            "MODEL_BUDGET_EXHAUSTED": (503, "本次对话已达到模型调用上限。"),
        }
        timeout_code = "IMAGE_RECOGNITION_FAILED"
        try:
            if not private.bearer:
                raise VisionFailure("AUTH_REQUIRED")
            if self.vision is None:
                raise VisionFailure("VISION_DISABLED")
            auth = await self.java_http.get("/api/v1/auth/me", headers={"Authorization": private.bearer})
            if auth.status_code != 200:
                raise VisionFailure("SESSION_EXPIRED" if auth.status_code == 401 else "IMAGE_RECOGNITION_FAILED")
            body = bytearray()
            timeout_code = "IMAGE_UPLOAD_TIMEOUT"
            async with asyncio.timeout(45):
                async for chunk in stream:
                    if len(body) + len(chunk) > MAX_BODY_BYTES:
                        raise VisionFailure("IMAGE_TOO_LARGE")
                    body.extend(chunk)
            image_request = ImageRequest.model_validate_json(body)
            session_id = image_request.session_id
            if SECRET_TEXT.search(image_request.question):
                raise VisionFailure("SENSITIVE_INPUT")
            image = await asyncio.to_thread(clean_image, image_request.image)
            key = self.conversations.key(private.bearer, session_id)
            recent = await self.load_references(key)
            turn.task_revision = recent.get("TASK_REVISION")
            add_requested = not course_workflow.NEGATED.search(image_request.question) and bool(course_workflow.INHERIT.fullmatch(image_request.question)
                                 or course_workflow.ADD.search(image_request.question) and course_workflow.handles(image_request.question, None)
                                 or re.search(r"加入课表|(?:导入|录入|同步).{0,12}(?:课程|课表)", image_request.question))
            timeout_code = "IMAGE_RECOGNITION_TIMEOUT"
            async with asyncio.timeout(config.vision_timeout):
                try:
                    if self.model_budget is not None:
                        await self.model_budget.reserve()
                    elif not turn.reserve_model_attempt():
                        raise ModelError()
                except ModelError:
                    raise VisionFailure("MODEL_BUDGET_EXHAUSTED") from None
                started = perf_counter()
                report_progress("vision")
                if PHOTO_COURSE.search(image_request.question) or add_requested:
                    groups = await until_disconnect(disconnected, self.vision.recognize(image, image_request.question))
                    answer = f"已识别 {len(groups)} 组课程安排。要加入课表时，可以说「帮我加课」。"
                else:
                    preferences = []
                    try:
                        async with asyncio.timeout(2):
                            rows = await read_memories(private)
                            preferences = [value for row in rows if row.memoryType == "reply_preference" for value in row.memoryValue][:8]
                    except (ToolError, TimeoutError):
                        pass
                    visual_reply = await until_disconnect(disconnected, self.vision.answer(
                        image, image_request.question, chat_messages(model_context(recent, image_request.question), recent=4), preferences))
                    answer = visual_reply.answer if isinstance(visual_reply, ImageAnswer) else visual_reply
                    groups = course_proposals(visual_reply) if isinstance(visual_reply, ImageAnswer) else []
                event("agent.model", stage="vision", result="SUCCESS", started=started)
            if add_requested:
                return await self.run_text(ChatRequest(question=image_request.question, session_id=session_id),
                                           turn, authorization, disconnected, groups)
            reliable = bool(groups and all((row.date or row.day_of_week) and (row.date or row.weeks or row.start_section or row.start_time)
                                           for row in groups))
            if reliable and any(not row.semester_id for row in groups):
                try:
                    async with asyncio.timeout(2):
                        term = (await private.read("academic/schedule/sync-status", course_workflow.SyncState)).term
                    if term:
                        groups = [row if row.semester_id else row.model_copy(update={"semester_id": term.id}) for row in groups]
                except (ToolError, TimeoutError):
                    pass
            result = ChatResponse(request_id=request_id, session_id=session_id, answer=answer,
                pending_course_schedule=groups if reliable else None,
                coverage=Coverage(status="NOT_CHECKED"), outcome="CHAT", composition="MODEL")
            turn.remember = (key, result, False, image_request.question)
            if reliable and (key is None or not await self.remember(turn)):
                result.warnings.append(Warning(code="COURSE_DRAFT_SAVE_UNCONFIRMED", message="课程安排暂未能保存到当前会话。"))
            return result
        except (VisionFailure, ValidationError, ClientDisconnected, TimeoutError, httpx.HTTPError) as failure:
            code = (str(failure) if isinstance(failure, VisionFailure) else "IMAGE_INVALID" if isinstance(failure, ValidationError)
                    else "CANCELLED" if isinstance(failure, ClientDisconnected)
                    else timeout_code if isinstance(failure, (TimeoutError, httpx.TimeoutException))
                    else "IMAGE_RECOGNITION_FAILED")
            if "started" in locals():
                event("agent.model", stage="vision", result=code, started=started)
            status, message = problems.get(code, (499, "图片识别已取消。"))
            turn.status = status
            return error_response(request_id, session_id, code, message)

