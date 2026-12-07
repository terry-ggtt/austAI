"""Retrieve and rank official competition announcements with evidence from the notice store."""
import asyncio
import re

from app.agent.activity_intents import COMPETITION, subject
from app.agent.answer import coverage_warnings, row_order
from app.agent.query import declared_deadline_clock, declared_registration_deadline, declared_registration_start
from app.agent.services import SHANGHAI
from app.clients.java import JavaError
from app.schemas import Citation, NoticeId, NoticeResult, SearchQuery, Warning

KEYWORDS = ("竞赛", "比赛", "大赛", "赛事", "挑战赛", "锦标赛")
COMPETITION_CATEGORY = "竞赛通知"
DETAIL_LIMIT = 12
COMPETITION_TOOL_BUDGET = 2 + 2 * (len(KEYWORDS) + 1) + DETAIL_LIMIT
RESULT_TITLE = re.compile(r"获奖|表彰|获奖名单|拟推荐|结果公示|决赛名单|入围名单|晋级名单|圆满|成功举办|落幕|总结|复盘|学分认定|场馆管理")
ENTRY = re.compile(r"报名|参赛|征集|招募|选拔|赛程|赛事通知|竞赛通知|比赛通知|大赛通知|举办.{0,20}(?:" + COMPETITION + ")")
COMPUTING = re.compile(r"计算机|计算科学|程序设计|编程|软件设计|网络安全|网络攻防|网络空间安全|信息安全|蓝桥杯|ACM|ICPC|CTF|ICT|人工智能|大数据|算法|数字媒体科技", re.I)
TOPIC_EVIDENCE = re.compile(r"主办|承办|赛道|实战赛|赛题|竞赛内容|比赛内容|考核内容|命题|竞赛主题")


def competition_evidence(title: str, category: str, content: str, topic: str | None) -> bool:
    """Require title or category/body evidence for an opportunity and honor an explicit topic."""
    if RESULT_TITLE.search(title):
        return False
    title_match = re.search(COMPETITION, title)
    body_match = re.search(COMPETITION, content)
    candidate = bool(title_match or body_match and (
        re.search(COMPETITION, category) or ENTRY.search(title) and ENTRY.search(content)))
    if not candidate or not topic:
        return candidate
    matcher = COMPUTING if topic == "计算机" else re.compile(re.escape(topic), re.I)
    return bool(matcher.search(title + " " + category) or any(
        matcher.search(line) for line in content.splitlines() if TOPIC_EVIDENCE.search(line)))


def make_result(row, detail, topic, now):
    """Create a competition result from matching official text and explicit cutoff evidence."""
    body = detail.content if detail and detail.content else ""
    if not competition_evidence(row.title, row.category or "", body, topic):
        return None
    deadline = declared_registration_deadline(body)
    begins = declared_registration_start(body)
    status = "UNKNOWN"
    if deadline:
        clock = declared_deadline_clock(body, deadline)
        status = ("CLOSED" if deadline < now.date() or clock and clock.replace(tzinfo=SHANGHAI) <= now
                  else "NOT_STARTED" if begins and now.date() < begins <= deadline
                  else "DEADLINE_TODAY" if deadline == now.date() and not clock else "BEFORE_DEADLINE")
    return NoticeResult(**row.model_dump(), content=None, deadline=deadline, registration_status=status)


async def competition_result(state, context) -> dict:
    """Use the existing notice directory and coverage to search, verify and order bounded candidates."""
    plan, coverage = state["plan"], state["coverage"]
    source_codes = {row.source.code for row in coverage.sources}
    college = state.get("college")
    topic = subject(state["request"].question)
    scopes = [(word, None) for word in KEYWORDS] + [(None, COMPETITION_CATEGORY)]
    found, issues = {}, set()
    successful = 0
    for keyword, category in scopes:
        for page in range(2):
            try:
                data = await context.tools.search_notices(SearchQuery(
                    college_id=college.id if college else None, keyword=keyword, category=category,
                    start_date=plan.start, end_date=plan.end, include_body=keyword is not None, page=page, size=10))
            except JavaError as exc:
                issues.add(exc)
                break
            successful += 1
            for row in data.items:
                if row.source_code in source_codes and not RESULT_TITLE.search(row.title):
                    found.setdefault(row.id, row)
            if (page + 1) * 10 >= data.total:
                break
        else:
            issues.add("SEARCH_LIMIT")
    if not successful and issues:
        return {"error": next(iter(issues))}

    rows = sorted(found.values(), key=lambda row: (
        bool(topic and (COMPUTING.search(row.title) if topic == "计算机" else topic in row.title)),
        bool(re.search(COMPETITION, row.title)), row_order(row)), reverse=True)
    limiter = asyncio.Semaphore(4)

    async def detail_of(row):
        """Read one official detail within the competition fan-out; tolerate a partial failure."""
        try:
            async with limiter:
                async with asyncio.timeout(3):
                    detail = await context.tools.get_notice_detail(NoticeId(notice_id=row.id))
            if (detail.id, detail.title, detail.source_code) == (row.id, row.title, row.source_code):
                if not detail.content:
                    issues.add("DETAIL_UNAVAILABLE")
                return detail
        except (JavaError, TimeoutError):
            pass
        issues.add("DETAIL_UNAVAILABLE")
        return None

    details = await asyncio.gather(*(detail_of(row) for row in rows[:DETAIL_LIMIT]))
    if len(rows) > len(details):
        issues.add("DETAIL_LIMIT")
    now = context.clock().astimezone(SHANGHAI)
    items = [item for row, detail in zip(rows, details) if (item := make_result(row, detail, topic, now))]
    order = {"BEFORE_DEADLINE": 0, "DEADLINE_TODAY": 1, "NOT_STARTED": 2, "UNKNOWN": 3, "CLOSED": 4}
    items.sort(key=lambda item: order[item.registration_status])
    warnings = coverage_warnings(coverage)
    if issues or len(items) > 5:
        warnings.append(Warning(code="COMPETITION_PARTIAL", message="部分公告或正文未能核验，查询范围内可能还有其他竞赛。"))
    shown = items[:5]
    active = sum(item.registration_status == "BEFORE_DEADLINE" for item in shown)
    if shown:
        answer = f"从已接入的官方公告查到 {len(shown)} 项相关竞赛。"
        answer += (f"其中 {active} 项已核实报名截止尚未到，排在前面。"
                   if active else "目前没有核实到仍可报名的赛事，请查看各条公告的截止状态。")
    else:
        answer = "在本次核验的官方公告范围内没有找到符合条件的竞赛。"
    return {"competition_values": dict(answer=answer, notices=shown, warnings=warnings,
        citations=[Citation(notice_id=item.id, title=item.title, source_url=item.source_url) for item in shown],
        results_truncated=bool(issues or len(items) > 5), outcome="MATCHES" if shown else "LIMITED_NO_MATCH",
        composition="DATA_ONLY", start_date=plan.start, end_date=plan.end, search_keywords=list(KEYWORDS))}
