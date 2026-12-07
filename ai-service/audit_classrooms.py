"""Read-only building matrix. Run with the local Java origin, date and an AUST_AUDIT_SESSION environment credential."""
import argparse
import asyncio
import json
import os
from datetime import date, datetime
from urllib.parse import urlsplit

import httpx
from pydantic import RootModel

from app.agent.building_directory import ALIASES, name_key, resolve_buildings
from app.agent.campus_domains import Campuses, DailyRooms, Room, RoomSearch
from app.agent.classroom_search import FLOOR, search_classrooms
from app.agent.services import PrivateCampus, SHANGHAI, ToolError


async def audit(origin: str, day: date):
    """Yield directory and occupancy evidence for every building on day, sequentially through local Java."""
    if urlsplit(origin).hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise ValueError("Use the local authenticated Java endpoint")
    token = os.environ.get("AUST_AUDIT_SESSION")
    async with httpx.AsyncClient(base_url=origin, timeout=15, trust_env=False) as http:
        campus = PrivateCampus(http, "Bearer " + token if token else None)
        catalog = await campus.read("classrooms/campuses", Campuses)
        room_list = await campus.read("classrooms/rooms", RootModel[list[Room]])
        for site in catalog.root:
            if not site.buildings:
                yield {"campusName": site.name, "status": "EMPTY" if site.buildingsAvailable else "UNSUPPORTED"}
            for b in site.buildings:
                aliases = [alias for alias, target in ALIASES.items() if target == name_key(b.name)]
                row = dict(campusId=site.id, campusName=site.name, buildingId=b.id, buildingName=b.name,
                           aliases=aliases, date=str(day), source="JAVA_ACADEMIC", checkedAt=datetime.now(SHANGHAI).isoformat())
                try:
                    listed_ids = {room.id for room in room_list.root if room.buildingId == b.id}
                    row.update(listedRooms=len(listed_ids))
                    params = {"buildingId": b.id, "date": str(day)}
                    rooms = await campus.read("classrooms/availability", DailyRooms, params)
                    if rooms.buildingId != b.id or rooms.date != day:
                        raise ToolError("RESULT_MISMATCH")
                    rows = rooms.rooms + rooms.unknownRooms
                    if any(r.room.id not in listed_ids or (r.room.buildingId and r.room.buildingId != b.id)
                           or (r.room.buildingName and r.room.buildingName != b.name) for r in rows):
                        raise ToolError("ROOM_MEMBERSHIP_UNVERIFIED")
                    labels = {b.name, name_key(b.name), *aliases}
                    scoped_variants = {
                        phrase for label in labels for phrase in (
                            f"{site.name}的{label}", f"帮我查一下{site.name}今天下午{label}的空教室",
                        )
                    }
                    unscoped = {label: resolve_buildings(catalog.root, label, FLOOR) for label in labels}
                    missed = sorted(label for label, (matches, specific) in unscoped.items()
                                    if not specific or (site.name, b) not in matches)
                    missed.extend(label for label in sorted(scoped_variants)
                                  if resolve_buildings(catalog.root, label, FLOOR) != ([(site.name, b)], True))
                    if missed:
                        row.update(unresolvedExpressions=missed)
                        raise ToolError("ENTITY_MISMATCH")
                    result = await search_classrooms(campus, RoomSearch(date=day, campus=site.name, building=b.name,
                        period="afternoon"), b.name, lambda: datetime.now(SHANGHAI))
                    if any(card.classroom.building != b.name for card in result.cards):
                        raise ToolError("CARD_MISMATCH")
                    row.update(checkedExpressions=len(labels | scoped_variants),
                               ambiguousUnscopedLabels=sorted(label for label, (matches, _) in unscoped.items() if len(matches) > 1),
                               roomCount=len(listed_ids), occupancyRows=len(rows), floors=sorted({r.room.floor for r in rows if r.room.floor}),
                               freeRooms=result.query.available_count,
                               status=("UNSUPPORTED" if not rows or not rooms.timeMappingVerified or not rooms.semanticsVerified else
                                       "PASS" if result.cards else "NOT_TESTED" if result.query.unknown_count else "EMPTY"))
                except ToolError as exc:
                    row.update(status="AUTH_REQUIRED" if str(exc) in {"AUTH_REQUIRED","SESSION_EXPIRED"} else "FAIL",
                               error=str(exc))
                yield row
                await asyncio.sleep(0.35)


async def main():
    """Emit JSON lines suitable for retaining the verified inventory or authentication blocker."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--date", type=date.fromisoformat, default=datetime.now(SHANGHAI).date())
    options = parser.parse_args()
    try:
        async for row in audit(options.origin, options.date):
            print(json.dumps(row, ensure_ascii=False))
    except ToolError as exc:
        print(json.dumps({"status":"AUTH_REQUIRED" if str(exc) in {"AUTH_REQUIRED","SESSION_EXPIRED"} else "FAIL",
                          "error": str(exc), "stage":"directory"}))
        raise SystemExit(2)


if __name__ == "__main__":
    asyncio.run(main())
