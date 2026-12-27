"""Bounded chat context and structured task memory shared by local and Redis stores."""
from collections import OrderedDict
from datetime import datetime, timezone
from hashlib import sha256
import re
from math import ceil
from time import monotonic, time
from uuid import uuid4

from app.agent.session_hints import excerpt, model_context, update as update_hints
from app.agent.clarification import PENDING_CHOICE, PendingClarification
from app.schemas import ChatResponse, LeaveDraftAction

SECRET_TEXT = re.compile(r"(?i)\b(?:bearer\s+[\w.-]+|sk-[\w-]{12,}|[\w-]{20,}\.[\w-]{20,}\.[\w-]{20,})\b"
                         r"|(?:密码|口令|密钥|token|dynamicsecret|api.?key)\s*(?:是|为|[:：=])\s*\S+")
PRIVATE_HISTORY = re.compile(r"(?:学号|手机号|身份证(?:号)?|联系方式)\s*(?:是|为|[:：=])?\s*[0-9Xx-]{5,}"
                             r"|(?:我|本人|因为|由于).{0,12}(?:身体不适|身体不舒服|医院复诊|诊断为)")
RECENT_TURNS = 8
COMPACT_TURNS = 8
COURSE_TASK_FIELDS = {"COURSE_TASK", "TASK_REVISION", "TASK_UNTIL"}
LEAVE_TASK_FIELDS = {"LEAVE_DRAFT", "LEAVE_TASK_REVISION", "LEAVE_TASK_UNTIL"}
TASK_FIELDS = COURSE_TASK_FIELDS | LEAVE_TASK_FIELDS
STORAGE_FIELDS = (TASK_FIELDS - {"COURSE_TASK", "LEAVE_DRAFT"}) | {"CONTEXT_UNTIL"}
PENDING_COURSE_SCHEDULE = "PENDING_COURSE_SCHEDULE"
REFERENCE_KINDS = {"COURSE", "ACTIVITY", "PLAN", "NOTICE"}


def live_snapshot(snapshot: dict) -> dict:
    """Return a copy of snapshot with expired task or conversation fields removed.

    Legacy records without timestamps retain their original storage TTL.
    """
    now = time()
    context_live = snapshot.get("CONTEXT_UNTIL", now + 1) > now
    task_live = snapshot.get("TASK_UNTIL", now + 1) > now
    leave_live = snapshot.get("LEAVE_TASK_UNTIL", snapshot.get("CONTEXT_UNTIL", now + 1)) > now
    return {key: value for key, value in snapshot.items()
            if (task_live if key in COURSE_TASK_FIELDS else leave_live if key in LEAVE_TASK_FIELDS else context_live)
            and (key != PENDING_COURSE_SCHEDULE or value["until"] > now)}


def task_until(snapshot: dict) -> float:
    return max(snapshot.get("TASK_UNTIL", 0), snapshot.get("LEAVE_TASK_UNTIL", 0))


def remember_references(groups: dict, result: ChatResponse) -> None:
    """Keep per-domain lists in display order, with a separate pointer to an opened object."""
    if result.outcome in {"ERROR", "CLARIFY"} or result.error_code or result.authorization_required or result.tool_status == "SYNC_STALE":
        return
    updates = dict(result.reference_updates)
    refs = {}
    for card in result.campus_cards:
        if card.kind in REFERENCE_KINDS and re.fullmatch(r"[1-9][0-9]{0,18}", card.id) and not SECRET_TEXT.search(card.title):
            refs.setdefault(card.kind, []).append((card.id, card.title[:120]))
            updates.setdefault(card.kind, "DETAIL" if card.activityMode == "DETAIL" else "LIST")
    if result.notices:
        refs["NOTICE"] = [(str(row.id), row.title[:120]) for row in result.notices if not SECRET_TEXT.search(row.title)]
        updates.setdefault("NOTICE", "DETAIL" if len(result.notices) == 1 and result.notices[0].attachments is not None else "LIST")
    updates = {kind: view for kind, view in updates.items() if kind in REFERENCE_KINDS}
    if not updates:
        return
    focused = dict(groups.get("REFERENCE_OBJECTS", {}))
    for kind, view in updates.items():
        rows = list(dict.fromkeys(refs.get(kind, ())))[:10]
        if view == "DETAIL":
            if len(rows) == 1:
                focused[kind] = rows[0]
                groups.setdefault(kind, rows)
            else:
                focused.pop(kind, None)
        else:
            focused.pop(kind, None)
            if rows:
                groups[kind] = rows
            else:
                groups.pop(kind, None)
    if focused:
        groups["REFERENCE_OBJECTS"] = focused
    else:
        groups.pop("REFERENCE_OBJECTS", None)
    if len(updates) == 1:
        groups["REFERENCE_KIND"] = next(iter(updates))
    else:
        groups.pop("REFERENCE_KIND", None)


def chat_messages(references: dict, recent: int = RECENT_TURNS) -> list[dict]:
    """Return bounded older excerpts and up to recent verbatim turns from references, in chronological order."""
    return [*references.get("COMPRESSED_HISTORY", []), *references.get("HISTORY", [])[-recent:]]


class TaskConflict(ValueError):
    """A concurrent turn changed the draft after this turn loaded it."""


class Conversations:
    def __init__(self, ttl: int = 900, task_ttl: int = 86400, leave_task_ttl: int = 1800):
        """Set independent retention for chat history, course tasks and leave tasks in seconds."""
        self.ttl = ttl
        self.task_ttl = task_ttl
        self.leave_task_ttl = leave_task_ttl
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
             task_revision: str | None = None, leave_task_revision: str | None = None) -> LeaveDraftAction | None:
        """Remember visible entity IDs and short labels for subsequent follow-ups.

        Args:
            key: Current chat scope.
            result: Verified Java-backed response.
            public: Whether only public references may be retained.
            question: Optional already-screened user text for bounded recent conversational conditions.
            task_revision: Version observed before workflow execution, or None for a new or legacy task.
            leave_task_revision: Independently observed leave version, including a recent cancellation.
        Raises:
            TaskConflict: This turn attempted to change a draft that was concurrently updated.
        """
        if key is None:
            return
        groups = dict(self.get(key))
        if "LEAVE_DRAFT" in groups and "LEAVE_TASK_UNTIL" not in groups:
            groups["LEAVE_TASK_UNTIL"] = groups.get("CONTEXT_UNTIL", time() + self.ttl)
        leave_result = not public and result.leave_action is not None
        saved_leave = None
        if leave_result and isinstance(action := result.leave_action, LeaveDraftAction):
            if leave_task_revision != groups.get("LEAVE_TASK_REVISION"):
                raise TaskConflict("The leave draft changed after this turn loaded it")
            now = time()
            groups["LEAVE_TASK_REVISION"] = str(result.request_id)
            groups["LEAVE_TASK_UNTIL"] = now + self.leave_task_ttl
            if action.active:
                timestamp = datetime.fromtimestamp(now, timezone.utc)
                saved_leave = action.model_copy(update={"task_id": action.task_id or uuid4(),
                    "task_revision": result.request_id, "created_at": action.created_at or timestamp,
                    "updated_at": timestamp, "expires_at": datetime.fromtimestamp(groups["LEAVE_TASK_UNTIL"], timezone.utc)})
                groups["LEAVE_DRAFT"] = saved_leave.model_dump(mode="json")
            else:
                groups.pop("LEAVE_DRAFT", None)
        if not public and result.pending_course_schedule:
            groups[PENDING_COURSE_SCHEDULE] = {
                "until": time() + self.ttl,
                "groups": [row.model_dump(mode="json") for row in result.pending_course_schedule],
            }
        if not public and result.consume_course_schedule:
            stored = groups.get(PENDING_COURSE_SCHEDULE)
            if not stored or stored["groups"][0]["draft_item_id"] != str(result.consume_course_schedule):
                raise TaskConflict("The pending schedule changed before this turn finished")
            groups.pop(PENDING_COURSE_SCHEDULE)
        if not leave_result:
            groups.pop("AI_COURSE_LIST", None)
        if not public and result.tool_status == "ASSISTANT_COURSE_HISTORY":
            groups["AI_COURSE_LIST"] = [{"id": card.id, "name": card.title} for card in result.campus_cards]
        previous_pending = groups.get("PENDING_COURSE")
        if not leave_result:
            groups.pop("PENDING_COURSE", None)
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
        elif not public and not leave_result and (prior := groups.get("COURSE_TASK")) and prior.get("active") and not prior.get("confirmation_blocked"):
            if task_revision != groups.get("TASK_REVISION"):
                raise TaskConflict("The draft changed before the interrupting turn finished")
            groups["COURSE_TASK"] = {**prior, "confirmation_blocked": True}
            groups["TASK_REVISION"] = str(result.request_id)
        if operation_changed:
            groups["TASK_REVISION"] = str(result.request_id)
            groups.setdefault("TASK_UNTIL", time() + self.ttl)
        if "COURSE_TASK" in groups and "TASK_UNTIL" not in groups:
            groups["TASK_UNTIL"] = time() + self.ttl
        if not leave_result and not public and result.clarification_options and not result.authorization_required and result.outcome != "ERROR":
            draft_choice = bool(result.course_task and result.course_task.active and not result.course_action)
            groups[PENDING_CHOICE] = PendingClarification(
                options=result.clarification_options, draft=draft_choice,
                task_revision=groups.get("TASK_REVISION") if draft_choice else None,
            ).model_dump(mode="json")
        elif not leave_result:
            groups.pop(PENDING_CHOICE, None)
        previous_page = groups.pop("ACTIVITY_PAGE", {})
        if not public and question and len(result.activity_queries) == 1 and result.activity_queries[0].nextPage:
            origin = previous_page.get("question") if question == "继续查找相关活动" else question
            if origin and not SECRET_TEXT.search(origin):
                groups["ACTIVITY_PAGE"] = {"question": origin, "next": result.activity_queries[0].nextPage}
        # A detail keeps the parent list's date range. Never infer dates from card text.
        if not public and result.course_window and result.tool_status in {"READY", "NO_DATA"}:
            groups["COURSE_WINDOW"] = [day.isoformat() for day in result.course_window]
        elif result.reference_updates.get("COURSE") != "DETAIL":
            groups.pop("COURSE_WINDOW", None)
        # Only the last displayed, verified schedule can be referenced by a leave request.
        # Keep the card text solely for change detection, never as the source of draft times.
        if not (isinstance(result.leave_action, LeaveDraftAction) and result.leave_action.active
                and not result.leave_action.start and not result.leave_action.end):
            groups.pop("DISPLAYED_COURSES", None)
        if (not public and result.outcome == "MATCHES" and not result.error_code and not result.authorization_required
                and (result.tool_status == "READY" or result.reference_updates.get("COURSE") == "DETAIL")
                and result.campus_cards and all(card.kind == "COURSE" for card in result.campus_cards)):
            groups["DISPLAYED_COURSES"] = [[card.id, card.title, card.when] for card in result.campus_cards[:10]
                                        if re.fullmatch(r"[1-9][0-9]{0,18}", card.id)]
        groups.pop("ROOM_FILTERS", None)
        groups.pop("ROOM_IF_FREE", None)
        query = result.classroom_query
        if query and not public and result.outcome not in {"ERROR", "CLARIFY"}:
            if result.room_if_free:
                groups["ROOM_IF_FREE"] = True
            groups["ROOM_FILTERS"] = dict(date=query.query_date.isoformat(), campus=query.campus, building=query.building,
                period=query.filter_period, floor=query.floor, start_unit=query.start_unit, end_unit=query.end_unit,
                at_time=query.at_time.isoformat() if query.at_time else None, current=query.intent=="CURRENT",
                from_time=query.from_time.isoformat() if query.from_time else None,
                to_time=query.to_time.isoformat() if query.to_time else None, min_capacity=query.min_capacity)
        if result.weather_context:
            groups["WEATHER"] = result.weather_context.model_dump(mode="json")
        elif question:
            groups.pop("WEATHER", None)
        if (question and not public and not leave_result and result.outcome != "ERROR" and not result.error_code
                and not SECRET_TEXT.search(question + "\n" + result.answer) and not PRIVATE_HISTORY.search(question + "\n" + result.answer)
                and not any(card.kind in {"GRADE", "ACADEMIC_INFO", "SECOND_INFO"} for card in result.campus_cards)):
            answer = ("已返回校园查询结果。" if result.tool_status != "SYNC_STALE"
                      and any(card.kind in {"COURSE", "ACTIVITY", "PLAN"} for card in result.campus_cards)
                      else result.answer[:800])
            update_hints(groups, question)
            rows = [*groups.get("HISTORY", []), {"user": question[:800], "assistant": answer}]
            overflow = [{"user": excerpt(row["user"]), "assistant": excerpt(row["assistant"])}
                        for row in rows[:-RECENT_TURNS]]
            if overflow:
                groups["COMPRESSED_HISTORY"] = [*groups.get("COMPRESSED_HISTORY", []), *overflow][-COMPACT_TURNS:]
            groups["HISTORY"] = rows[-RECENT_TURNS:]
        if not public:
            remember_references(groups, result)
        elif result.notices and not result.error_code:
            remember_references(groups, result.model_copy(update={"campus_cards": [], "reference_updates": {}}))
        if groups:
            groups["CONTEXT_UNTIL"] = time() + self.ttl
            lifetime = max(self.ttl, ceil(task_until(groups) - time()))
            self.items[key] = (monotonic() + lifetime, groups)
            self.items.move_to_end(key)
            if len(self.items) > 500:
                self.items.popitem(last=False)
        return saved_leave

