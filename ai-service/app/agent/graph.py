"""Explicit LangGraph workflow for verified public-announcement QA."""
from zoneinfo import ZoneInfo

from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app.agent.answer import assess, render, row_order
from app.agent.competition import competition_result
from app.agent.notice_departments import department_scope
from app.agent.query import QueryIssue, parse, resolve
from app.agent.state import Context, State
from app.clients.java import JavaError, JavaErrorCode
from app.schemas import ChatResponse, CoverageQuery, Notice, NoticeDetail, NoticeId, SearchQuery, Warning

PAGE_SIZE = 5
MAX_RESULTS = 5
DETAIL_BUDGET = 3


def parse_query(state: State, runtime: Runtime[Context]) -> dict:
    """Parse the request using the injected aware clock and local timezone."""
    context = runtime.context
    local_date = context.clock().astimezone(ZoneInfo(context.timezone)).date()
    try:
        question = state["request"].question
        scope = department_scope(question) if not context.competition else {}
        if scope and not any(term in question for term in ("公告", "通知", "公示")):
            question += " 公告"
        return {"plan": parse(question, local_date, competition=context.competition), "department_sources": scope}
    except QueryIssue as exc:
        return {"issue": exc}


async def resolve_college(state: State, runtime: Runtime[Context]) -> dict:
    """Resolve the college against Java's directory before selecting the query scope."""
    try:
        colleges = await runtime.context.tools.get_colleges()
        return {"colleges": colleges, "college": None if state.get("department_sources")
                else resolve(state["request"].question, colleges)}
    except QueryIssue as exc:
        return {"issue": exc}
    except JavaError as exc:
        return {"error": exc}


async def lookup_notice(state: State, runtime: Runtime[Context]) -> dict:
    """Resolve an explicit notice ID and verify the requested college before showing its detail."""
    try:
        notice = await runtime.context.tools.get_notice_detail(NoticeId(notice_id=state["plan"].notice_id))
    except JavaError as exc:
        return {"error": exc, "detail_missing": exc.code == JavaErrorCode.NOT_FOUND}
    college = state.get("college")
    if college and notice.college_id != college.id:
        return {"issue": QueryIssue("NOTICE_COLLEGE_MISMATCH", "该公告 ID 不属于你指定的学院，请检查公告 ID。")}
    if notice.college_id:
        college = next((x for x in state["colleges"] if x.id == notice.college_id), None)
        if college is None:
            return {"error": JavaError(JavaErrorCode.CONTRACT)}
    row = Notice.model_validate(notice.model_dump())
    return {"college": college, "rows": [row], "details": {notice.id: notice}}


async def check_coverage(state: State, runtime: Runtime[Context]) -> dict:
    """Load coverage for the resolved scope and assess it for the requested time window."""
    college = state.get("college")
    try:
        data = await runtime.context.tools.get_notice_coverage(
            CoverageQuery(college_id=college.id if college else None))
    except JavaError as exc:
        return {"error": exc}
    scope = state.get("department_sources")
    if scope:
        source_code = runtime.context.notice_filters.source_code if runtime.context.notice_filters else None
        data = data.model_copy(update={"sources": [entry for entry in data.sources
            if entry.source.code in scope and (not source_code or entry.source.code == source_code)]})
    coverage = assess(data, state["colleges"], state["plan"].scan)
    if scope:
        coverage = coverage.model_copy(update={"uncovered_college_count": None})
    return {"coverage": coverage}


async def query_notices(state: State, runtime: Runtime[Context]) -> dict:
    """Merge up to two Java pages per keyword, checking enabled source provenance and deduplicating IDs."""
    plan = state["plan"]
    if runtime.context.competition:
        return await competition_result(state, runtime.context)
    college = state.get("college")
    source_codes = {entry.source.code for entry in state["coverage"].sources}
    filters = runtime.context.notice_filters
    keywords = (filters.keyword,) if filters and filters.keyword else plan.keywords or (None,)
    found: dict[int, Notice] = {}
    truncated = False
    department = bool(state.get("department_sources"))
    codes = sorted(source_codes) if department else [filters.source_code if filters else None]
    try:
        for keyword in keywords:
            for code in codes:
                if department and runtime.context.tools.calls_left <= DETAIL_BUDGET:
                    truncated = True
                    break
                for page_index in range(1 if department else 2):
                    page = await runtime.context.tools.search_notices(SearchQuery(
                        college_id=college.id if college else None, keyword=keyword,
                        start_date=plan.start, end_date=plan.end, size=PAGE_SIZE, page=page_index,
                        source_code=code, category=filters.category if filters else None,
                        include_body=filters.include_body if filters else False))
                    for row in page.items:
                        if row.source_code in source_codes and (not code or code == row.source_code):
                            found.setdefault(row.id, row)
                    if (page_index + 1) * PAGE_SIZE >= page.total:
                        break
                else:
                    truncated = True
    except JavaError as exc:
        return {"error": exc}

    rows = sorted(found.values(), key=row_order, reverse=True)
    return {"rows": rows[:MAX_RESULTS], "truncated": truncated or len(rows) > MAX_RESULTS}


async def fetch_details(state: State, runtime: Runtime[Context]) -> dict:
    """Load bounded detail evidence for explicit detail requests or an importance criterion."""
    details: dict[int, NoticeDetail] = {}
    warnings = []
    for row in state["rows"][:DETAIL_BUDGET]:
        try:
            detail = await runtime.context.tools.get_notice_detail(NoticeId(notice_id=row.id))
        except JavaError:
            if not warnings:
                warnings.append(Warning(code="DETAILS_UNAVAILABLE", message="部分公告正文暂时无法读取，已保留可核验的列表和链接。"))
            continue
        if Notice.model_validate(detail.model_dump()) == row:
            details[row.id] = detail
        elif not any(w.code == "DETAIL_CHANGED" for w in warnings):
            warnings.append(Warning(code="DETAIL_CHANGED", message="部分公告在查询过程中发生变化，请以官方详情页为准。"))
    if len(state["rows"]) > DETAIL_BUDGET:
        warnings.append(Warning(code="DETAIL_LIMIT", message=f"本次最多读取前 {DETAIL_BUDGET} 条公告的正文。"))
    return {"details": details, "warnings": warnings}


async def compose_answer(state: State, runtime: Runtime[Context]) -> dict:
    """Use the verified graph state to build a public response and HTTP status."""
    context = runtime.context
    if values := state.get("competition_values"):
        return {"response": ChatResponse(request_id=state["request_id"], session_id=state["request"].session_id,
                                         coverage=state["coverage"], **values), "status_code": 200}
    response, status = await render(state, state["request_id"], context.composer, context.timezone,
                                    production=context.production)
    if state.get("department_sources") and state["plan"].kind == "SEARCH" and not response.notices:
        response = response.model_copy(update={"outcome": "MATCHES", "public_sources": list(state["department_sources"].values())})
        status = 200
    return {"response": response, "status_code": status}


def after_parse(state: State) -> str:
    """Stop invalid requests before reaching Java."""
    return "compose_answer" if "issue" in state else "resolve_college"


def after_resolve(state: State) -> str:
    """Choose a detail lookup or source-coverage query for resolved input."""
    if "error" in state or "issue" in state:
        return "compose_answer"
    return "lookup_notice" if state["plan"].kind == "DETAIL" else "check_coverage"


def after_lookup(state: State) -> str:
    """Supplement a successful detail with source coverage."""
    return "compose_answer" if "error" in state or "issue" in state else "check_coverage"


def after_coverage(state: State) -> str:
    """Skip listing on an unresolved coverage lookup or a scope with no registered source."""
    if "error" in state or state["coverage"].status == "NO_SOURCE" or state["plan"].kind == "DETAIL":
        return "compose_answer"
    return "query_notices"


def after_search(state: State) -> str:
    """Call detail retrieval only when it can help answer the verified search."""
    plan = state["plan"]
    if state.get("rows") and (plan.want_details or plan.priority):
        return "fetch_details"
    return "compose_answer"


def build_graph():
    """Compile the finite request graph without persistent cross-user state."""
    graph = StateGraph(State, context_schema=Context)
    for node in (parse_query, resolve_college, lookup_notice, check_coverage, query_notices, fetch_details, compose_answer):
        graph.add_node(node.__name__, node)
    graph.add_edge(START, "parse_query")
    graph.add_conditional_edges("parse_query", after_parse, ["compose_answer", "resolve_college"])
    graph.add_conditional_edges("resolve_college", after_resolve, ["compose_answer", "lookup_notice", "check_coverage"])
    graph.add_conditional_edges("lookup_notice", after_lookup, ["compose_answer", "check_coverage"])
    graph.add_conditional_edges("check_coverage", after_coverage, ["compose_answer", "query_notices"])
    graph.add_conditional_edges("query_notices", after_search, ["compose_answer", "fetch_details"])
    graph.add_edge("fetch_details", "compose_answer")
    graph.add_edge("compose_answer", END)
    return graph.compile()
