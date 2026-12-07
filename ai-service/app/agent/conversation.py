"""Bounded chat context and structured task memory shared by local and Redis stores."""
from collections import OrderedDict
from hashlib import sha256
import re
from math import ceil
from time import monotonic, time

from app.agent.clarification import PENDING_CHOICE, PendingClarification
from app.schemas import ChatResponse

SECRET_TEXT = re.compile(r"(?i)\b(?:bearer\s+[\w.-]+|sk-[\w-]{12,}|[\w-]{20,}\.[\w-]{20,}\.[\w-]{20,})\b"
                         r"|(?:密码|口令|密钥|token|api.?key)\s*[:：=]\s*\S+")
RECENT_TURNS = 8
COMPACT_TURNS = 8
STORAGE_FIELDS = {"TASK_REVISION", "TASK_UNTIL", "CONTEXT_UNTIL"}
TASK_FIELDS = {"COURSE_TASK", "TASK_REVISION", "TASK_UNTIL"}


def live_snapshot(snapshot: dict) -> dict:
    """Return a copy of snapshot with expired task or conversation fields removed.

    Legacy records without timestamps retain their original storage TTL.
    """
    now = time()
    context_live = snapshot.get("CONTEXT_UNTIL", now + 1) > now
    task_live = snapshot.get("TASK_UNTIL", now + 1) > now
    return {key: value for key, value in snapshot.items()
            if (task_live if key in TASK_FIELDS else context_live)}


def chat_messages(references: dict, recent: int = RECENT_TURNS) -> list[dict]:
    """Return bounded older excerpts and up to recent verbatim turns from references, in chronological order."""
    return [*references.get("COMPRESSED_HISTORY", []), *references.get("HISTORY", [])[-recent:]]


class TaskConflict(ValueError):
    """A concurrent turn changed the draft after this turn loaded it."""


class Conversations:
    def __init__(self, ttl: int = 900, task_ttl: int = 86400):
        """Initialize worker-local conversation and task retention in seconds from ttl and task_ttl."""
        self.ttl = ttl
        self.task_ttl = task_ttl
        self.items = OrderedDict()

    def key(self, bearer: str | None, session_id: str | None):
        """Derive an authenticated chat key without retaining any login credential.

        Args:
            bearer: Valid-shaped AUST AI session supplied on this request.
            session_id: Client's chat identifier.
        Returns:
            A digest for an authenticated chat, or None when context is unavailable.
        """
        if bearer and session_id:
            return sha256(f"{bearer}/{session_id}".encode()).digest()
        if session_id:
            return sha256(f"public/{session_id}".encode()).digest()
        return None

    def get(self, key):
        """Read recent references for the chat key, dropping expired data.

        Args:
            key: Opaque key produced by key().
        Returns:
            Verified display-order references, grouped by entity kind.
        """
        now = monotonic()
        while self.items and next(iter(self.items.values()))[0] <= now:
            self.items.popitem(last=False)
        expires, snapshot = self.items.get(key, (0, {}))
        if expires <= now:
            self.items.pop(key, None)
            return {}
        return live_snapshot(snapshot)

    def save(self, key, result: ChatResponse, *, public: bool, question: str | None = None,
             task_revision: str | None = None):
        """Remember visible entity IDs and short labels for subsequent follow-ups.

        Args:
            key: Current chat scope.
            result: Verified Java-backed response.
            public: Whether only public references may be retained.
            question: Optional already-screened user text for bounded recent conversational conditions.
            task_revision: Version observed before workflow execution, or None for a new or legacy task.
        Raises:
            TaskConflict: This turn attempted to change a draft that was concurrently updated.
        """
        if key is None:
            return
        groups = dict(self.get(key))
        groups.pop("AI_COURSE_LIST", None)
        if not public and result.tool_status == "ASSISTANT_COURSE_HISTORY":
            groups["AI_COURSE_LIST"] = [{"id": card.id, "name": card.title} for card in result.campus_cards]
        previous_pending = groups.pop("PENDING_COURSE", None)
        if not public and result.course_operation:
            groups["PENDING_COURSE"] = {"id": str(result.course_operation.id), "kind": result.course_operation.kind}
        elif not public and result.course_missing_name:
            groups["PENDING_COURSE"] = {"missing_name": result.course_missing_name}
        operation_changed = previous_pending != groups.get("PENDING_COURSE")
        if operation_changed and task_revision != groups.get("TASK_REVISION"):
            raise TaskConflict("A newer turn changed the reviewed course operation")
        if not public and result.course_task:
            task = result.course_task.model_dump(mode="json", exclude={"changed_on"})
            prior = groups.get("COURSE_TASK")
            if prior and "changed_on" in prior:
                prior = {field: value for field, value in prior.items() if field != "changed_on"}
            if result.clarification_options and task_revision != groups.get("TASK_REVISION"):
                raise TaskConflict("The draft changed after these options were prepared")
            if task != prior and (prior or task["active"] and task["groups"]):
                if task_revision != groups.get("TASK_REVISION"):
                    raise TaskConflict("The draft changed after this turn loaded it")
                groups["COURSE_TASK"] = task
                groups["TASK_REVISION"] = str(result.request_id)
                groups["TASK_UNTIL"] = time() + (self.task_ttl if task["active"] and not task["committed"] else self.ttl)
        elif not public and (prior := groups.get("COURSE_TASK")) and prior.get("active") and not prior.get("confirmation_blocked"):
            if task_revision != groups.get("TASK_REVISION"):
                raise TaskConflict("The draft changed before the interrupting turn finished")
            groups["COURSE_TASK"] = {**prior, "confirmation_blocked": True}
            groups["TASK_REVISION"] = str(result.request_id)
        if operation_changed:
            groups["TASK_REVISION"] = str(result.request_id)
            groups.setdefault("TASK_UNTIL", time() + self.ttl)
        if "COURSE_TASK" in groups and "TASK_UNTIL" not in groups:
            groups["TASK_UNTIL"] = time() + self.ttl
        if not public and result.leave_action and result.leave_action.kind == "DRAFT":
            if result.leave_action.active:
                groups["LEAVE_DRAFT"] = result.leave_action.model_dump(mode="json")
            else:
                groups.pop("LEAVE_DRAFT", None)
        elif not public and question and re.search(r"取消请假|不请假了|放弃请假", question):
            groups.pop("LEAVE_DRAFT", None)
        if not public and result.clarification_options and not result.authorization_required and result.outcome != "ERROR":
            draft_choice = bool(result.course_task and result.course_task.active and not result.course_action)
            groups[PENDING_CHOICE] = PendingClarification(
                options=result.clarification_options, draft=draft_choice,
                task_revision=groups.get("TASK_REVISION") if draft_choice else None,
            ).model_dump(mode="json")
        else:
            groups.pop(PENDING_CHOICE, None)
        previous_page = groups.pop("ACTIVITY_PAGE", {})
        if not public and question and len(result.activity_queries) == 1 and result.activity_queries[0].nextPage:
            origin = previous_page.get("question") if question == "继续查找相关活动" else question
            if origin and not SECRET_TEXT.search(origin):
                groups["ACTIVITY_PAGE"] = {"question": origin, "next": result.activity_queries[0].nextPage}
        groups.pop("ROOM_FILTERS", None)
        query = result.classroom_query
        if query and not public and result.outcome not in {"ERROR", "CLARIFY"}:
            groups["ROOM_FILTERS"] = dict(date=query.query_date.isoformat(), campus=query.campus, building=query.building,
                period=query.filter_period, floor=query.floor, start_unit=query.start_unit, end_unit=query.end_unit,
                at_time=query.at_time.isoformat() if query.at_time else None, current=query.intent=="CURRENT",
                from_time=query.from_time.isoformat() if query.from_time else None,
                to_time=query.to_time.isoformat() if query.to_time else None, min_capacity=query.min_capacity)
        if result.weather_context:
            groups["WEATHER"] = result.weather_context.model_dump(mode="json")
        elif question:
            groups.pop("WEATHER", None)
        if question and not public and result.outcome != "ERROR" and not SECRET_TEXT.search(question + "\n" + result.answer):
            rows = [*groups.get("HISTORY", []), {"user": question[:800], "assistant": result.answer[:800]}]
            overflow = [{"user": row["user"][:160], "assistant": row["assistant"][:160]}
                        for row in rows[:-RECENT_TURNS]]
            if overflow:
                groups["COMPRESSED_HISTORY"] = [*groups.get("COMPRESSED_HISTORY", []), *overflow][-COMPACT_TURNS:]
            groups["HISTORY"] = rows[-RECENT_TURNS:]
        if result.notices:
            if len(result.notices) != 1 or result.notices[0].attachments is None or "NOTICE" not in groups:
                groups["NOTICE"] = [(str(n.id), n.title[:120]) for n in result.notices[:10]]
        cards = {}
        for item in result.campus_cards:
            if not public and item.kind in {"COURSE", "ACTIVITY", "PLAN"} and item.id.isascii() and item.id.isdecimal():
                cards.setdefault(item.kind, []).append((item.id, item.title[:120]))
        for kind, refs in cards.items():
            if len(refs) > 1 or kind not in groups or refs[0] not in groups[kind]:
                groups[kind] = refs[:10]
        if groups:
            groups["CONTEXT_UNTIL"] = time() + self.ttl
            lifetime = max(self.ttl, ceil(groups.get("TASK_UNTIL", 0) - time()))
            self.items[key] = (monotonic() + lifetime, groups)
            self.items.move_to_end(key)
            if len(self.items) > 500:
                self.items.popitem(last=False)

