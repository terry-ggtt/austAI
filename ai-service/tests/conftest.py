"""Offline Java and model fixtures used by the HTTP tests."""
from datetime import datetime, timezone

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

NOW = datetime(2026, 11, 19, 17, 0, tzinfo=timezone.utc)  # Nov 20 in Shanghai.
API = "/api/v1/agent/chat"
STAMP = "2026-11-20T00:00:00Z"


def evaluated_activities(eligible=(), excluded=(), unknown=(), *, mode="ELIGIBLE", failed=False):
    """Build an explicitly synthetic Java recommendation response with consistent counts."""
    def item(row, qualification, can_enroll, excluded, reason=None):
        """Produce one status-bearing fixture row."""
        return {"activity": row, "eligibility": {"qualification": qualification, "canEnroll": can_enroll,
            "excluded": excluded, "enrollmentWindow": "OPEN", "reasons": [reason] if reason else []}}

    eligible_rows = [item(row, "ELIGIBLE", True, False) for row in eligible]
    excluded_rows = [item(row, "INELIGIBLE", False, True, "PLATFORM_RESTRICTED") for row in excluded]
    unknown_rows = [item(row, "UNKNOWN", False, False, "DETAIL_UNVERIFIED") for row in unknown]
    total = len(eligible_rows) + len(excluded_rows) + len(unknown_rows)
    return {"sourceTotal": total, "totalCount": total, "eligibleCount": len(eligible_rows),
        "excludedCount": len(excluded_rows), "unknownCount": len(unknown_rows), "eligibleActivities": eligible_rows,
        "otherActivities": excluded_rows + (unknown_rows if mode == "ALL" else []) if mode != "ELIGIBLE" else [],
        "exclusionSummary": ({"PLATFORM_RESTRICTED": len(excluded_rows)} if excluded_rows else {}),
        "queryStatus": "FAILED" if failed else "PARTIAL" if unknown_rows else "SUCCESS", "evaluatedAt": STAMP,
        "mode": mode, "issues": ["LIST_NETWORK"] if failed else ["DETAIL_UNAVAILABLE"] if unknown_rows else []}


def college(cid, name, host, aliases=()):
    """Build the Java teaching-unit contract for the provided identity and aliases."""
    return dict(id=cid, name=name, shortName=None, aliases=list(aliases),
                officialUrl=f"https://{host}.aust.edu.cn/", sourceUrl="https://www.aust.edu.cn/jgsz/jxdw.htm",
                sourceVerifiedAt=STAMP)


UNITS = [
    college(10, "计算机科学与工程学院", "jsj", ("计科",)),
    college(8, "人工智能学院", "ai"),
    college(6, "电气与信息工程学院", "dq"),
    college(7, "材料科学与工程学院", "clx"),
]
CODES = {10: "aust_jsj", 8: "aust_ai", 6: "aust_dq"}


def notice(nid, cid=10, *, title="校园公告", published="2026-11-18"):
    """Create a Java notice with bound college, date and canonical public URL."""
    code = CODES[cid]
    host = code.split("_")[1]
    return dict(id=nid, collegeId=cid, title=title, category="通知公告", sourceName="测试官方栏目",
                publishedAt=published, publishDate=published, fetchedAt=STAMP, sourceCode=code,
                sourceUrl=f"https://{host}.aust.edu.cn/info/1/{nid}.htm")


class CampusFixture:
    def __init__(self, notices=(), *, recent="FRESH", full="FRESH", status="SUCCESS", body="测试正文"):
        """Use specified notice rows and coverage statuses to emulate Java."""
        self.notices = list(notices)
        self.recent, self.full, self.status, self.body = recent, full, status, body
        self.requests: list[httpx.Request] = []

    def dispatch(self, request: httpx.Request) -> httpx.Response:
        """Serve documented read endpoints for request using fixture data."""
        self.requests.append(request)
        assert request.url.host == "java.test"
        path, params = request.url.path, request.url.params
        if path == '/api/v1/auth/me':
            return httpx.Response(200, json={'id': 'synthetic'})
        cid = int(params["collegeId"]) if "collegeId" in params else None
        if path == "/api/v1/colleges":
            return httpx.Response(200, json=UNITS)
        if path.startswith("/api/v1/colleges/"):
            wanted = int(path.rsplit("/", 1)[-1])
            result = next((c for c in UNITS if c["id"] == wanted), None)
            return httpx.Response(200, json=result) if result else httpx.Response(404)
        if path == "/api/v1/notices/coverage":
            entries = []
            for key, code in CODES.items():
                if cid and cid != key:
                    continue
                host = code.split("_")[1]
                entries.append({
                    "recentScan": self.recent, "fullScan": self.full,
                    "source": dict(code=code, name=f"栏目 {code}", collegeId=key,
                                   baseUrl=f"https://{host}.aust.edu.cn",
                                   listUrl=f"https://{host}.aust.edu.cn/tzgg.htm",
                                   lastSuccessAt=STAMP if self.recent != "NEVER_SYNCED" else None,
                                   lastFullSuccessAt=STAMP if self.full != "NEVER_SYNCED" else None,
                                   lastAttemptAt=STAMP, lastRunStatus=self.status,
                                   lastError="NETWORK" if self.status in ("FAILED", "PARTIAL") else None),
                })
            return httpx.Response(200, json=dict(
                college=next((c for c in UNITS if c["id"] == cid), None),
                configurationStatus="CONFIGURED" if entries else "NO_SOURCE", sources=entries))
        if path == "/api/v1/notices":
            page, size = int(params["page"]), int(params["size"])
            selected = [n for n in self.notices if (
                (not cid or cid == n["collegeId"])
                and (not params.get("category") or params["category"] == n["category"])
                and (not params.get("keyword") or params["keyword"].casefold() in (
                    n["title"] + (" " + (self.body.get(n["id"], "") if isinstance(self.body, dict) else self.body or "")
                                  if params.get("includeBody") == "true" else "")).casefold())
                and (not params.get("startDate") or n["publishedAt"] and n["publishedAt"] >= params["startDate"])
                and (not params.get("endDate") or n["publishedAt"] and n["publishedAt"] <= params["endDate"])
            )]
            selected.sort(key=lambda n: (n["publishedAt"] or "", n["id"]), reverse=True)
            return httpx.Response(200, json=dict(items=selected[page*size:(page+1)*size],
                                                total=len(selected), page=page, size=size))
        if path.startswith("/api/v1/notices/"):
            nid = int(path.rsplit("/", 1)[-1])
            row = next((item for item in self.notices if item["id"] == nid), None)
            if row:
                body = self.body.get(nid) if isinstance(self.body, dict) else self.body
                return httpx.Response(200, json=dict(**row, detailUrl=row["sourceUrl"],
                    content=body, attachments=[dict(name="原公告附件", url=f"https://jsj.aust.edu.cn/fixture-{nid}.pdf")]))
            return httpx.Response(404)
        raise AssertionError(path)


def app_client(dispatch, composer=None):
    """Create a TestClient with Mock Java, optional Mock model and the fixed Shanghai clock."""
    settings = Settings(java_base_url="http://java.test", llm_provider="disabled")
    return TestClient(create_app(settings, java_transport=httpx.MockTransport(dispatch),
                                 composer=composer, clock=lambda: NOW))
