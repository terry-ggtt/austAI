"""Typed campus read tools with a per-chat call budget."""
from dataclasses import dataclass

from app.clients.java import JavaClient
from app.schemas import College, CollegeId, CoverageQuery, JavaCoverage, NoticeDetail, NoticeId, NoticePage, SearchQuery


class ToolBudgetExceeded(Exception):
    """The request has exhausted its Java tool budget."""


@dataclass
class CampusTools:
    java: JavaClient
    calls_left: int = 12

    def _charge(self) -> None:
        """Consume one logical call before any Java request, or fail closed."""
        if self.calls_left <= 0:
            raise ToolBudgetExceeded
        self.calls_left -= 1

    async def get_colleges(self) -> list[College]:
        """Read the catalog used to resolve college aliases."""
        self._charge()
        return await self.java.colleges()

    async def get_college(self, query: CollegeId) -> College:
        """Read the teaching unit for the validated query."""
        self._charge()
        return await self.java.college(query)

    async def search_notices(self, query: SearchQuery) -> NoticePage:
        """Return one validated Java page under the filters and page limits in query."""
        self._charge()
        return await self.java.notices(query)

    async def get_notice_detail(self, query: NoticeId) -> NoticeDetail:
        """Fetch a validated announcement ID and its original text and links."""
        self._charge()
        return await self.java.detail(query)

    async def get_notice_coverage(self, query: CoverageQuery) -> JavaCoverage:
        """Read enabled sources and their independent sync watermarks for query."""
        self._charge()
        return await self.java.coverage(query)
