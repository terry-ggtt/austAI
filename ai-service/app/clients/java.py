"""Read-only typed client for fixed AUST AI Java routes."""
import asyncio
from enum import StrEnum
from typing import TypeVar

import httpx
from pydantic import TypeAdapter, ValidationError

from app.schemas import College, CollegeId, CoverageQuery, JavaCoverage, NoticeDetail, NoticeId, NoticePage, SearchQuery

T = TypeVar("T")
RETRYABLE = {408, 429, 500, 502, 503, 504}


class JavaErrorCode(StrEnum):
    TIMEOUT = "JAVA_TIMEOUT"
    UNAVAILABLE = "JAVA_UNAVAILABLE"
    NOT_FOUND = "JAVA_NOT_FOUND"
    CONTRACT = "JAVA_INVALID_RESPONSE"


class JavaError(Exception):
    """Safe error code for an outbound Java operation."""

    def __init__(self, code: JavaErrorCode):
        """Store only the public code; transport responses remain internal."""
        super().__init__(code.value)
        self.code = code


class JavaClient:
    def __init__(self, client: httpx.AsyncClient, attempts: int):
        """Use a lifecycle-managed connection pool and bounded attempts per idempotent GET."""
        self.client = client
        self.attempts = attempts

    async def _get(self, path: str, output: TypeAdapter[T], params: dict | None = None) -> T:
        """Read a fixed relative path with bound params and validate through output."""
        for attempt in range(self.attempts):
            try:
                response = await self.client.get(path, params=params)
            except httpx.TimeoutException:
                code = JavaErrorCode.TIMEOUT
            except (httpx.NetworkError, httpx.RemoteProtocolError):
                code = JavaErrorCode.UNAVAILABLE
            else:
                if response.status_code == 404:
                    raise JavaError(JavaErrorCode.NOT_FOUND)
                if response.status_code == 200:
                    try:
                        return output.validate_json(response.content)
                    except ValidationError:
                        raise JavaError(JavaErrorCode.CONTRACT) from None
                if response.status_code not in RETRYABLE:
                    if response.status_code >= 500:
                        raise JavaError(JavaErrorCode.UNAVAILABLE)
                    raise JavaError(JavaErrorCode.CONTRACT)
                code = JavaErrorCode.TIMEOUT if response.status_code in {408, 504} else JavaErrorCode.UNAVAILABLE
            if attempt + 1 == self.attempts:
                raise JavaError(code)
            await asyncio.sleep(0.10 * (2**attempt))
        raise RuntimeError("Invalid retry policy")

    async def colleges(self) -> list[College]:
        """Return the public teaching-unit directory with unique IDs."""
        items = await self._get("/api/v1/colleges", TypeAdapter(list[College]))
        if not items or len({x.id for x in items}) != len(items):
            raise JavaError(JavaErrorCode.CONTRACT)
        return items

    async def college(self, query: CollegeId) -> College:
        """Fetch and verify the teaching unit requested by query."""
        result = await self._get(f"/api/v1/colleges/{query.college_id}", TypeAdapter(College))
        if result.id != query.college_id:
            raise JavaError(JavaErrorCode.CONTRACT)
        return result

    async def notices(self, query: SearchQuery) -> NoticePage:
        """Search the documented Java list contract and verify the returned page and scope."""
        params = query.model_dump(mode="json", by_alias=False, exclude_none=True)
        for old, new in (("college_id", "collegeId"), ("start_date", "startDate"), ("end_date", "endDate"),
                         ("source_code", "sourceCode"), ("include_body", "includeBody")):
            if old in params:
                params[new] = params.pop(old)
        result = await self._get("/api/v1/notices", TypeAdapter(NoticePage), params)
        if (result.page != query.page or result.size != query.size or len(result.items) > result.size
                or result.items and result.total < result.page * result.size + len(result.items)):
            raise JavaError(JavaErrorCode.CONTRACT)
        for item in result.items:
            if (query.college_id and item.college_id != query.college_id
                    or query.start_date and (not item.published_at or item.published_at < query.start_date)
                    or query.end_date and (not item.published_at or item.published_at > query.end_date)
                    or query.source_code and item.source_code != query.source_code
                    or query.category and item.category != query.category
                    or not query.include_body and query.keyword and query.keyword.casefold() not in item.title.casefold()):
                raise JavaError(JavaErrorCode.CONTRACT)
        return result

    async def detail(self, query: NoticeId) -> NoticeDetail:
        """Return the notice with the exact ID in query or raise a typed Java error."""
        result = await self._get(f"/api/v1/notices/{query.notice_id}", TypeAdapter(NoticeDetail))
        if result.id != query.notice_id:
            raise JavaError(JavaErrorCode.CONTRACT)
        return result

    async def coverage(self, query: CoverageQuery) -> JavaCoverage:
        """Return V1.1 coverage, rejecting a mismatched scope or source registry."""
        cid = query.college_id
        result = await self._get("/api/v1/notices/coverage", TypeAdapter(JavaCoverage),
                                 {"collegeId": cid} if cid else None)
        if ((result.college.id if result.college else None) != cid
                or bool(result.sources) != (result.configuration_status == "CONFIGURED")
                or len({x.source.code for x in result.sources}) != len(result.sources)
                or cid and any(x.source.college_id != cid for x in result.sources)):
            raise JavaError(JavaErrorCode.CONTRACT)
        return result
