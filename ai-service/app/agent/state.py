"""Request-local graph state and dependency context."""
from dataclasses import dataclass
from datetime import datetime
from typing import Callable
from typing_extensions import TypedDict
from uuid import UUID

from app.agent.query import Plan, QueryIssue
from app.clients.java import JavaError
from app.clients.model import Composer
from app.schemas import ChatRequest, ChatResponse, College, Coverage, Notice, NoticeDetail, NoticeFilters, PublicSource, Warning
from app.tools.campus import CampusTools


class State(TypedDict, total=False):
    request: ChatRequest
    request_id: UUID
    plan: Plan
    colleges: list[College]
    college: College | None
    coverage: Coverage
    rows: list[Notice]
    details: dict[int, NoticeDetail]
    truncated: bool
    warnings: list[Warning]
    issue: QueryIssue
    error: JavaError
    detail_missing: bool
    response: ChatResponse
    status_code: int
    competition_values: dict
    department_sources: dict[str, PublicSource]


@dataclass(frozen=True)
class Context:
    tools: CampusTools
    composer: Composer | None
    clock: Callable[[], datetime]
    timezone: str
    production: bool = False
    notice_filters: NoticeFilters | None = None
    competition: bool = False
