"""Render trusted Java activity results without sending candidate facts to the model."""
from datetime import datetime
import re

from app.agent.services import Activity, ActivityQuery, SHANGHAI, activity_span
from app.schemas import ActivityEligibility, ActivityQuerySummary, CampusCard, Warning

REASONS = {
    "COLLEGE": "学院限制", "MAJOR": "专业限制", "GRADE": "年级限制",
    "PLATFORM_RESTRICTED": "平台报名资格限制", "FULL": "名额已满", "ALREADY_ENROLLED": "已有报名记录",
    "NOT_STARTED": "报名尚未开始", "DEADLINE_PASSED": "报名已截止", "STARTED_OR_ENDED": "活动已开始或结束",
    "MATERIAL_REQUIRED": "需要额外报名材料",
}
ONLINE_VENUE = re.compile(r"^(?:线上|网络|云端|线上活动|线上开展|无需到场)$|腾讯会议|钉钉会议|飞书会议|线上直播")
HEFEI_HINT = re.compile(r"合肥|高研院|高等研究院|长丰|双凤|产教融合")
HUAINAN_HINT = re.compile(
    r"淮南|山南|校本部|本部|明理|博学|厚德|秉心|宁远|润德|崇礼|求本|至诚|笃行|弘毅|慎思|明德|"
    r"义苑|仁苑|礼苑|智苑|信苑|舜耕|信勇"
)


def activity_campus(activity: Activity) -> str | None:
    """Infer verified campus scope ('淮南校区', '合肥校区', '线上', '淮南/合肥校区', or '校区未注明') from activity fields."""
    fields = activity.fields or {}
    raw_address = fields.get("address")
    address = raw_address.strip() if isinstance(raw_address, str) else ""
    org = fields.get("organizationName")
    org_text = org.strip() if isinstance(org, str) else ""
    campus_items = fields.get("campusList")
    campus_names = " ".join(
        item.get("name", "") if isinstance(item, dict) else str(item)
        for item in (campus_items if isinstance(campus_items, list) else [])
    )
    if "合肥" in campus_names and re.search(r"淮南|山南|本部", campus_names):
        return "淮南/合肥校区"
    if address and ONLINE_VENUE.search(address):
        return "线上"
    combined = f"{campus_names} {address} {activity.name} {org_text}"
    has_hefei = bool(HEFEI_HINT.search(combined))
    has_huainan = bool(HUAINAN_HINT.search(f"{campus_names} {address} {activity.name}"))
    if has_hefei and has_huainan:
        return "淮南/合肥校区"
    if has_hefei:
        return "合肥校区"
    if has_huainan:
        return "淮南校区"
    if address:
        return "校区未注明"
    return None


def format_activity_location(address: str | None, campus: str | None) -> str | None:
    """Combine raw address with explicit campus badge so students immediately see Huainan vs Hefei."""
    clean = address.strip() if isinstance(address, str) and address.strip() else ""
    if not clean and not campus:
        return None
    if campus == "线上":
        return clean if "线上" in clean else (f"线上 · {clean}" if clean else "线上")
    if campus in {"淮南校区", "合肥校区", "淮南/合肥校区"}:
        if not clean:
            return campus
        return clean if campus in clean else f"{campus} · {clean}"
    if campus == "校区未注明" and clean:
        return f"{clean}（校区未注明）"
    return clean or campus


def activity_card(activity: Activity, mode: str, eligibility: ActivityEligibility | None = None,
                  summary: str | None = None) -> CampusCard:
    """Convert one verified activity and optional decision into the shared mobile card."""
    span = activity_span(activity)
    raw_address = activity.fields.get("address")
    address = raw_address if isinstance(raw_address, str) else None
    campus = activity_campus(activity)
    location = format_activity_location(address, campus)
    hefei_alert = "⚠️ 合肥校区线下活动：淮南校区同学请勿误报（异地无法到场签到）。"
    card_summary = summary
    if campus == "合肥校区" and mode in {"ELIGIBLE", "DETAIL"}:
        card_summary = f"{hefei_alert}\n{summary}" if summary else hefei_alert
    deadline = activity.fields.get("enrollEndTime")
    return CampusCard(kind="ACTIVITY", id=activity.id, title=activity.name,
        when=f"{span[0]:%m-%d %H:%M} – {span[1]:%m-%d %H:%M}" if span else None,
        location=location, summary=card_summary,
        credits=activity.credits, creditStatus=activity.creditStatus, activityMode=mode, eligibility=eligibility,
        enrollmentDeadline=datetime.fromtimestamp(deadline / 1000, SHANGHAI)
        if type(deadline) is int and 0 < deadline <= 4_102_444_800_000 else None)


def recommendation_result(result: ActivityQuery, *, visible=None, preferences=(), label="二课活动",
                          strict_campus=False, requested_campus: str | None = None) -> tuple[str, dict]:
    """Summarize Java counts, and expose only rows allowed by the selected view, time, and campus filter."""
    candidates = (result.eligibleActivities if result.mode == "ELIGIBLE" else result.otherActivities
                  if result.mode == "EXCLUDED" else result.eligibleActivities + result.otherActivities)
    if preferences:
        candidates = sorted(candidates, key=lambda row: -sum(pref in (
            row.activity.name + " " + str(row.activity.fields.get("classifyName", ""))) for pref in preferences))
    if visible is not None:
        candidates = [row for row in candidates if visible(row.activity)]
    if requested_campus:
        def _matches_campus(activity: Activity) -> bool:
            detected = activity_campus(activity)
            if requested_campus == "线上":
                return detected == "线上"
            return detected in {requested_campus, "淮南/合肥校区"} or (not strict_campus and detected == "线上")
        candidates = [row for row in candidates if _matches_campus(row.activity)]
    warnings = []
    if result.queryStatus == "FAILED":
        answer = f"{label}查询失败，暂时无法确认有哪些活动可以报名。"
    elif result.totalCount == 0:
        answer = "本次只完成了部分查询或核验。" if result.queryStatus == "PARTIAL" else ""
    else:
        answer = f"本次查到 {result.totalCount} 项{label}，其中 {result.eligibleCount} 项确认可以报名"
        answer += f"，{result.excludedCount} 项当前不可报名。" if result.excludedCount else "。"
        reasons = [(REASONS[key], count) for key, count in result.exclusionSummary.items() if key in REASONS]
        if reasons:
            answer += "涉及" + "、".join(f"{name} {count} 项" for name, count in reasons) + "。"
            if sum(count for _, count in reasons) > result.excludedCount:
                answer += "一项活动可能涉及多个原因。"
        if result.unknownCount:
            answer += f"另有 {result.unknownCount} 项的资格或报名条件暂未确认。"
        if result.queryStatus == "PARTIAL":
            answer += "本次只完成了部分查询或核验。"
        if visible is not None:
            answer += f"其中 {len(candidates)} 项符合你指定的时间或课表条件。"
        if requested_campus:
            answer += f"按「{requested_campus}」{'' if strict_campus else '（含线上）'}筛选后共 {len(candidates)} 项。"
        if len(candidates) > 8:
            answer += "下方展示前 8 项。"
    if not candidates and result.queryStatus != "FAILED":
        limited = result.queryStatus == "PARTIAL" or result.nextPage or "PAGE_LIMIT" in result.issues
        scope = "已查询的范围内" if limited else ""
        qualifier = "符合条件的"
        if result.totalCount:
            qualifier = {"ELIGIBLE": "已确认可报名的", "EXCLUDED": "已确认不可报名的"}.get(result.mode, qualifier)
        if result.totalCount and (requested_campus or visible is not None):
            scope += "按你的条件筛选后，"
            answer = "筛选前，" + answer
        answer = f"{scope}没有{qualifier}{label}。" + answer
    shown = candidates[:8]
    hefei_titles = [row.activity.name for row in shown if activity_campus(row.activity) == "合肥校区"]
    huainan_count = sum(1 for row in shown if activity_campus(row.activity) == "淮南校区")
    online_count = sum(1 for row in shown if activity_campus(row.activity) == "线上")
    if shown and (hefei_titles or huainan_count or online_count):
        parts = []
        if huainan_count:
            parts.append(f"淮南校区 {huainan_count} 项")
        if hefei_titles:
            parts.append(f"合肥校区 {len(hefei_titles)} 项")
        if online_count:
            parts.append(f"线上 {online_count} 项")
        answer += "展示活动中含" + "、".join(parts) + "。"
    if hefei_titles:
        sample = "、".join(f"「{title}」" for title in hefei_titles[:2])
        hefei_msg = (
            f"校区提醒：{sample}位于【合肥校区】。学校分为淮南、合肥两个异地校区，"
            "二课平台允许跨校区报名但异地无法到场签到，淮南校区同学请勿误报（反之亦然）。"
        )
        answer += hefei_msg
        warnings.append(Warning(code="CROSS_CAMPUS_HEFEI", message=hefei_msg))
    elif huainan_count and not requested_campus:
        answer += "线下活动已标注淮南/合肥校区，跨校区同学请留意异地距离，避免误报。"
    if "PAGE_LIMIT" in result.issues:
        warnings.append(Warning(code="ACTIVITY_PAGE_LIMIT", message=f"平台原始查询报告 {result.sourceTotal} 项，仍有页面未扫描。"))
    cards = [activity_card(row.activity, result.mode, row.eligibility) for row in shown]
    return answer, {"campus_cards": cards, "warnings": warnings,
        "outcome": "ERROR" if result.queryStatus == "FAILED" else "MATCHES" if cards else
        "LIMITED_NO_MATCH" if result.queryStatus == "PARTIAL" else "NO_MATCH",
        "composition": "DATA_ONLY", "tool_status": result.queryStatus,
        "results_truncated": len(candidates) > 8 or "PAGE_LIMIT" in result.issues,
        "activity_queries": [ActivityQuerySummary.model_validate(result.model_dump())]}
