"""Coverage assessment, evidence validation and fact-only response rendering."""
import html
import re
from datetime import date
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import ValidationError

from app.agent.state import State
from app.clients.java import JavaErrorCode
from app.clients.model import LOG, Composer, Layout, ModelCode, ModelError, ModelRejected
from app.schemas import ChatResponse, Citation, College, Coverage, JavaCoverage, Notice, NoticeResult, Scan, Warning


def assess(data: JavaCoverage, colleges: list[College], scan: Scan) -> Coverage:
    """Classify the requested scan while keeping recent and deep coverage independent."""
    scope = "COLLEGE" if data.college else "CAMPUS"
    attached = {x.source.college_id for x in data.sources}
    uncovered = sum(c.id not in attached for c in colleges) if scope == "CAMPUS" else None
    available = [x.recent_scan if scan == "RECENT" else x.full_scan for x in data.sources]
    if not available:
        status = "NO_SOURCE"
    elif any(x.source.last_run_status in ("FAILED", "PARTIAL") for x in data.sources):
        status = "DEGRADED"
    elif "NEVER_SYNCED" in available:
        status = "NEVER_SYNCED"
    elif "STALE" in available:
        status = "STALE"
    else:
        status = "FRESH"
    return Coverage(scope=scope, status=status, required_scan=scan, college=data.college,
                    sources=data.sources, uncovered_college_count=uncovered,
                    date_window_confirmed=status == "FRESH" and all(x.full_scan == "FRESH" for x in data.sources))


def coverage_warnings(coverage: Coverage) -> list[Warning]:
    """Explain bounded registered-source coverage and freshness without inferring missing data."""
    warnings = []
    if coverage.scope == "CAMPUS" and coverage.uncovered_college_count:
        warnings.append(Warning(code="PARTIAL_CAMPUS_COVERAGE", message=(
            f"查询仅覆盖已接入的官方栏目。当前学院目录中有 {coverage.uncovered_college_count} 个学院没有启用来源。"
        )))
    messages = {
        "DEGRADED": ("SYNC_FAILED", "至少一个来源最近同步失败或仅部分完成，现有公告可能遗漏。"),
        "STALE": ("STALE_COVERAGE", "所需的扫描覆盖已过期，现有公告可能不是最新数据。"),
        "NEVER_SYNCED": ("SCAN_NOT_COMPLETED", "至少一个来源尚无所需类型的成功扫描记录。"),
    }
    if coverage.status in messages:
        code, message = messages[coverage.status]
        warnings.append(Warning(code=code, message=message))
    if coverage.status == "FRESH" and not coverage.date_window_confirmed:
        warnings.append(Warning(code="WINDOW_NOT_CONFIRMED", message=
            "近期回扫在有效期内，当前信息无法确认回扫页覆盖了所问的整个日期范围。"))
    return warnings


def plain(value: str) -> str:
    """Render an untrusted value as literal Markdown text without preserving control characters."""
    cleaned = " ".join(value.split())
    return re.sub(r"([\\`*_{}\[\]()#+!|])", r"\\\1", html.escape(cleaned, quote=False))


def date_text(start: date | None, end: date | None) -> str:
    """Format an optional inclusive date filter consistently."""
    if start and end:
        return f"（{start.isoformat()} 至 {end.isoformat()}，含首尾）"
    return ""


def sync_note(coverage: Coverage, zone: str) -> str:
    """Format successful exploration watermarks for the requested coverage type in zone."""
    if not coverage.sources:
        return ""
    entries = []
    for row in coverage.sources:
        source = row.source
        stamp = source.last_full_success_at if coverage.required_scan == "FULL" else source.last_success_at
        when = stamp.astimezone(ZoneInfo(zone)).isoformat(timespec="minutes") if stamp else "尚无成功记录"
        entries.append(f"{plain(source.name)} {when}")
    kind = "完整扫描" if coverage.required_scan == "FULL" else "近期扫描"
    return f"\n\n已接入来源的{kind}记录（ISO 时间）\n" + " · ".join(entries)


def error_response(request_id: UUID, session_id: str | None, code: str, message: str,
                   *, coverage: Coverage | None = None) -> ChatResponse:
    """Create a stable public error response without leaked transport details."""
    return ChatResponse(answer=message, request_id=request_id, session_id=session_id, outcome="ERROR",
                        error_code=code, coverage=coverage or Coverage(status="UNAVAILABLE"),
                        warnings=[Warning(code=code, message=message)])


def row_order(row: Notice):
    """Sort newest first when used with reverse=True, leaving undated notices last."""
    return (row.published_at is not None, row.published_at or date.min, row.id)


MODEL_MESSAGES = {
    ModelCode.AUTHENTICATION: "模型服务鉴权失败。",
    ModelCode.FORBIDDEN: "模型服务拒绝访问。",
    ModelCode.RATE_LIMITED: "模型服务达到限流或额度限制。",
    ModelCode.TIMEOUT: "模型服务响应超时。",
    ModelCode.UPSTREAM: "模型服务暂时异常。",
    ModelCode.REQUEST_REJECTED: "模型服务拒绝本次请求。",
    ModelCode.BUSY: "模型服务当前繁忙。",
    ModelCode.BUDGET: "模型服务达到今日调用上限。",
    ModelCode.OUTPUT_REJECTED: "模型编排未通过校验。",
    ModelCode.UNAVAILABLE: "模型编排暂不可用。",
}


async def render(state: State, request_id: UUID, composer: Composer | None, zone: str,
                 *, production: bool = False) -> tuple[ChatResponse, int]:
    """Return verified state with request_id, optional composer, display zone and production policy."""
    request = state["request"]
    coverage = state.get("coverage", Coverage(status="NOT_CHECKED"))
    common = dict(request_id=request_id, session_id=request.session_id, coverage=coverage)
    if error := state.get("error"):
        if error.code == JavaErrorCode.NOT_FOUND and state.get("detail_missing"):
            return error_response(request_id, request.session_id, "NOTICE_NOT_FOUND",
                                  "公告库中找不到这个公告 ID。", coverage=coverage), 404
        message = "校园公告查询服务暂时不可用，请稍后重试。"
        if error.code == JavaErrorCode.CONTRACT:
            message = "校园公告查询服务返回了无法验证的数据，请稍后重试。"
        return error_response(request_id, request.session_id, error.code.value, message), (
            502 if error.code in (JavaErrorCode.CONTRACT, JavaErrorCode.NOT_FOUND) else 503
        )
    if issue := state.get("issue"):
        return ChatResponse(**common, answer=issue.message, outcome="CLARIFY",
                            warnings=[Warning(code=issue.code, message=issue.message)],
                            error_code=issue.code), 422 if issue.bad_request else 200

    plan = state["plan"]
    common.update(start_date=plan.start, end_date=plan.end, search_keywords=list(plan.keywords),
                  results_truncated=state.get("truncated", False))
    departments = list(dict.fromkeys(source.title.split(" · ", 1)[0] for source in state.get("department_sources", {}).values()))
    scope = "、".join(departments) if departments else plain(coverage.college.name) if coverage.college else "已接入的校内栏目"
    window = date_text(plan.start, plan.end)
    warnings = [*coverage_warnings(coverage), *state.get("warnings", [])]
    if coverage.status == "NO_SOURCE" and plan.kind != "DETAIL":
        target = "、".join(departments) if departments else plain(coverage.college.name) if coverage.college else "校内"
        message = f"目前尚未接入{target}的公告来源，暂时无法通过公告库查询{window}的通知。"
        return ChatResponse(**common, answer=message, outcome="NO_SOURCE",
                            warnings=[*warnings, Warning(code="NO_SOURCE", message="当前查询范围未配置启用的公告来源。")]), 200

    rows = state.get("rows", [])
    if plan.keywords:
        warnings.append(Warning(code="TITLE_MATCH_ONLY", message="关键词检索按公告标题匹配。"))
    if state.get("truncated"):
        warnings.append(Warning(code="RESULT_LIMIT", message="结果受返回数量或分页预算限制，范围内可能还有其他记录。"))
    if not rows:
        complete = coverage.date_window_confirmed and not state.get("truncated")
        message = f"在{scope}{window}的公告库中未检索到匹配记录。"
        if not complete:
            message += "当前扫描覆盖有限，无法据此判断官网是否发布过相关公告。"
        return ChatResponse(**common, answer=message + sync_note(coverage, zone),
                            outcome="NO_MATCH" if complete else "LIMITED_NO_MATCH", warnings=warnings), 200

    details = state.get("details", {})
    items = []
    for row in rows:
        detail = details.get(row.id)
        body = detail.content if detail else None
        terms = [term for term in plan.keywords if body and term.casefold() in body.casefold()] if plan.priority else []
        items.append(NoticeResult(**row.model_dump(), content=body if not plan.priority or plan.want_details else None,
                                  attachments=detail.attachments if detail else None, attention_terms=terms))
    if plan.priority:
        items.sort(key=lambda item: len(item.attention_terms), reverse=True)
        if not plan.keywords:
            warnings.append(Warning(code="PRIORITY_NEEDS_CRITERIA", message=(
                "可以按日期列出公告。若要判断哪些值得优先关注，请补充用途或关键词。"
            )))
        elif not any(item.attention_terms for item in items):
            warnings.append(Warning(code="NO_PRIORITY_EVIDENCE", message=(
                "已检查的正文中没有足够证据支持优先推荐，以下按发布日期列出。"
            )))

    style, composition = "bullets", "DATA_ONLY" if production else "TEMPLATE"
    if composer:
        evidence = [
            {"id": item.id, "published": item.published_at.isoformat() if item.published_at else None,
             "verified_body_matches": len(item.attention_terms), "attachments": len(item.attachments or [])}
            for item in items
        ]
        try:
            layout = Layout.model_validate(await composer.layout(evidence, request_id=request_id))
            item_ids = {item.id for item in items}
            if len(layout.ordered_ids) != len(items) or set(layout.ordered_ids) != item_ids:
                raise ModelRejected
            ordered = {item.id: item for item in items}
            if plan.priority and any(item.attention_terms for item in items):
                ranked = [ordered[id_] for id_ in layout.ordered_ids]
                if [len(item.attention_terms) for item in ranked] != [len(item.attention_terms) for item in items]:
                    raise ModelRejected
                items = ranked
            style, composition = layout.style, "MODEL"
        except (ModelError, ValidationError) as exc:
            code = exc.code if isinstance(exc, ModelError) else ModelCode.OUTPUT_REJECTED
            LOG.warning("event=llm_failure request_id=%s code=%s", request_id, code)
            mode = "仅展示已核验的公告数据。" if production else "当前以开发模板展示已核验公告。"
            warnings.append(Warning(code=code.value, message=MODEL_MESSAGES[code] + mode))

    citations = [Citation(notice_id=item.id, title=item.title, source_url=item.source_url) for item in items]
    if style == "table":
        lines = ["| 发布日期 | 公告 |", "| --- | --- |"]
    else:
        lines = []
    if composition == "DATA_ONLY":
        title = f"在{scope}{window}查到 {len(items)} 条公告。"
        if composer:
            title += "本次仅提供公告数据。"
        return ChatResponse(**common, answer=title, notices=items, citations=citations,
                            outcome="MATCHES", warnings=warnings, composition=composition), 200
    for item in items:
        when = item.published_at.isoformat() if item.published_at else "日期未记录"
        entry = f"[{plain(item.title)}](<{item.source_url}>)（公告 ID {item.id}）"
        lines.append(f"| {when} | {entry} |" if style == "table" else f"- {when} · {entry}")
    title = f"在{scope}{window}检索到以下公告。"
    if plan.kind == "DETAIL":
        title = f"已找到公告 ID {items[0].id}。"
        if not items[0].content and items[0].attachments:
            warnings.append(Warning(code="ATTACHMENT_ONLY", message="公告正文以附件发布，可查看官方公告页或附件链接。"))
    for item in items:
        if item.attention_terms:
            terms = "、".join(plain(term) for term in item.attention_terms)
            lines.append(f"\n关注提示（基于你指定的条件） · 公告 ID {item.id} 的正文包含 {terms}。")
    statuses = "\n\n" + "\n".join(w.message for w in warnings) if warnings else ""
    answer = title + "\n\n" + "\n".join(lines) + sync_note(coverage, zone) + statuses
    return ChatResponse(**common, answer=answer, notices=items, citations=citations,
                        outcome="MATCHES", warnings=warnings, composition=composition), 200
