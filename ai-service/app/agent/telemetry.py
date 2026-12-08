"""Request-local model budget and payload-free execution events."""
import json
import logging
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from time import perf_counter
from uuid import UUID, uuid4

import httpx

from app.schemas import ChatResponse

LOG = logging.getLogger("uvicorn.error.aust_agent")


@dataclass
class Turn:
    """Mutable runtime metadata shared by the tasks belonging to one HTTP turn."""

    channel: str
    model_limit: int
    request_id: UUID = field(default_factory=uuid4)
    status: int = 200
    no_store: bool = False
    route: str = "unassigned"
    model_attempts: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cached_prompt_tokens: int = 0
    model_usage_reports: int = 0
    model_cache_reports: int = 0
    campus_write_attempts: int = 0
    storage_degraded: bool = False
    started: float = field(default_factory=perf_counter)
    remember: tuple[bytes | None, ChatResponse, bool, str | None] | None = field(default=None, repr=False)
    task_revision: str | None = field(default=None, repr=False)
    progress: Callable[[str], None] | None = field(default=None, repr=False)
    leave_task_revision: str | None = field(default=None, repr=False)

    def reserve_model_attempt(self) -> bool:
        """Charge one attempt before upstream I/O and return whether it is within this turn's limit."""
        if self.model_attempts >= self.model_limit:
            return False
        self.model_attempts += 1
        return True


current_turn: ContextVar[Turn | None] = ContextVar("aust_agent_turn", default=None)


@contextmanager
def turn_scope(channel: str, model_limit: int, *, request_id: UUID | None = None,
               progress: Callable[[str], None] | None = None) -> Iterator[Turn]:
    """Bind a new channel and model_limit to downstream tasks and yield the per-request runtime metadata."""
    turn = Turn(channel, model_limit, request_id=request_id or uuid4(), progress=progress)
    token = current_turn.set(turn)
    try:
        yield turn
    finally:
        current_turn.reset(token)


def report_progress(stage: str) -> None:
    turn = current_turn.get()
    if turn is not None and turn.progress is not None:
        turn.progress(stage)


def event(name: str, *, stage: str, result: str, started: float, **counters: int | float | bool | str) -> None:
    """Log a fixed event name, stage, result code and elapsed time with server-owned counters.

    Callers pass identifiers selected by application code and counts, never tool inputs or message content.
    """
    turn = current_turn.get()
    if turn is not None:
        LOG.info("%s", json.dumps({
            "event": name, "request_id": str(turn.request_id), "channel": turn.channel,
            "stage": stage, "result": result, "duration_ms": round((perf_counter() - started) * 1000, 2),
            **counters,
        }, ensure_ascii=True, separators=(",", ":")))


def storage_failure(operation: str, started: float, *, result: str = "UNAVAILABLE") -> None:
    """Flag this turn's storage degradation and log operation, elapsed time and a fixed result code."""
    turn = current_turn.get()
    if turn is not None:
        turn.storage_degraded = True
    event("agent.storage", stage=operation, result=result, started=started)


def storage_degraded() -> bool:
    """Return whether this turn has already hit a shared storage failure."""
    turn = current_turn.get()
    return turn is not None and turn.storage_degraded


async def track_java_request(request: httpx.Request) -> None:
    """Attach the turn ID to Java request and count write dispatches before upstream I/O."""
    turn = current_turn.get()
    if turn is not None:
        request.headers["X-Request-ID"] = str(turn.request_id)
        if (request.method in {"POST", "PUT", "PATCH", "DELETE"}
                and request.url.path != "/api/v1/academic/schedule/manual-courses/assistant/operations"):
            turn.campus_write_attempts += 1
            report_progress("campus_write")
        else:
            report_progress("campus_read")
