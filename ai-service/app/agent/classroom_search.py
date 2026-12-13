"""Interpret classroom time and project Java's verified occupancy into student-facing results."""
import asyncio
import re
import unicodedata
from time import perf_counter
from app.agent.telemetry import event
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta

from app.agent import academic_dates
from app.agent.building_directory import resolve_buildings
from app.agent.campus_domains import Campuses, DailyRooms, RoomSearch, Slot, TeachingPeriods
from app.agent.services import PrivateCampus, SHANGHAI, ToolError
from app.schemas import CampusCard, ClassroomCard, ClassroomPeriod, ClassroomQuery, ClassroomRun

NUMBER = r"[0-9零一二两三四五六七八九十]+"
NOW = re.compile(r"现在|此刻|当前|这会儿|目前|眼下")
ROOM_REQUEST = re.compile(r"空教室|空闲教室|空着的教室|找(?:个|间)?(?:地方|教室|座位)自习|(?:楼|中心).{0,8}(?:哪间空|能自习|有空房间)|(?:教室|哪间).{0,12}(?:空闲|空着|没课|没人|占用|排课)|(?:去|哪里|哪儿).{0,8}自习")
CLOCK = re.compile(rf"(凌晨|早上|上午|中午|下午|晚上)?\s*({NUMBER})(?:[:：](\d{{2}})|\s*点(?:(\d{{1,2}})分|(半))?)")
FLOOR = re.compile(rf"((?:地下|负|-)?{NUMBER})\s*(?:层|楼(?!栋)|[Ff](?![A-Za-z0-9]))")
CAPACITY = re.compile(rf"(?:容纳|至少|不少于|容量)\s*({NUMBER})\s*(?:人|个座位?)")
UNITS = re.compile(rf"(?:第\s*)?({NUMBER})\s*节?\s*(?:到|至|[-~～—])\s*第?\s*({NUMBER})\s*节|第\s*({NUMBER})\s*节")
SHORT_UNITS = re.compile(r"(?<![第\d一二三四五六七八九十])([一二三四五六七八九])([一二三四五六七八九])节")


def explicit_now(question: str) -> bool:
    """Return whether wording requests the school-local current instant."""
    return bool(NOW.search(question))


def direct_room_query(question: str) -> bool:
    """Identify a standalone classroom search while preserving other and conditional tools."""
    return bool(ROOM_REQUEST.search(question)
                and not re.search(r"顺便|同时|以及|另外|如何|怎么|为什么|规则", question))


def continued_room(question, references):
    """Return inherited search parameters for a bounded room filter edit after a room result."""
    previous = references.get("ROOM_FILTERS")
    if not previous:
        return None
    text = question.strip(" ？?。")
    if re.fullmatch(r"(?:这个楼|这栋楼|这里)?(?:没有的话|没有就)(?:看|查|换成)?[^，,。？?]{1,20}", text):
        return RoomSearch.model_validate(previous)
    cleared = {"楼层不限": "floor", "不限楼层": "floor", "所有楼层": "floor", "不限楼栋": "building",
               "所有楼栋": "building", "不限校区": "campus", "不限容量": "min_capacity"}
    if text in cleared:
        return RoomSearch.model_validate(previous).model_copy(update={cleared[text]: None})
    # Accept only an edit made entirely of room filters, never a new question about another service.
    rest = re.sub(r"^(?:那|换成|换到|换|只看|改成|改为|看看|看|查一下|查|不要|排除)+|(?:呢|有没有|呢吗|还有吗)$", "", text)
    if not rest:
        return None
    for pattern in (academic_dates.DAY, UNITS, SHORT_UNITS, CLOCK, CAPACITY, FLOOR, NOW):
        rest = pattern.sub("", rest)
    rest = re.sub(r"上午|下午|早上|晚上|晚间|全天|一整天|空教室|[的，,至到~～—\s-]", "", rest)
    args = RoomSearch.model_validate(previous)
    if rest:
        if not re.fullmatch(r"[一-龥A-Za-z]{1,10}(?:楼|中心)|天工[南北]?|明理[南北]?", rest):
            return None
        if text.startswith(("不要", "排除")):
            return args.model_copy(update={"building": None})
        name = "大创中心" if rest == "创新楼" and args.building == "大创中心" else rest
        args = args.model_copy(update={"building": name})
    elif text == "空教室":
        return None
    return args


def number(text: str) -> int:
    """Parse Arabic digits or Chinese tens in a school floor, period or time."""
    if text.isascii() and text.isdecimal():
        return int(text)
    digits = {symbol: index for index, symbol in enumerate("零一二三四五六七八九")}
    digits["两"] = 2
    left, found, right = text.partition("十")
    if found:
        return digits.get(left, 1) * 10 + digits.get(right, 0)
    if text in digits:
        return digits[text]
    raise ToolError("CLASSROOM_TIME_INVALID")


def floor_code(text: str | None) -> str | None:
    """Normalize an explicitly supplied floor label without inferring it from a room number."""
    if text is None:
        return None
    clean = unicodedata.normalize("NFKC", text).strip()
    match = re.fullmatch(rf"(地下|负|[-Bb])?\s*({NUMBER})\s*(?:楼|层|[Ff])?", clean)
    if not match:
        return clean
    try:
        return str(number(match[2]) * (-1 if match[1] else 1))
    except ToolError:
        return clean


def clock_time(match: re.Match, fallback: str | None = None) -> time:
    """Resolve a local clock expression and optional inherited day period."""
    shift = match[1] or fallback
    hour = number(match[2])
    if shift in {"下午", "晚上"} and hour < 12 or shift == "中午" and hour < 8:
        hour += 12
    try:
        return time(hour, int(match[3] or match[4] or (30 if match[5] else 0)))
    except ValueError:
        raise ToolError("CLASSROOM_TIME_INVALID") from None


def resolve_intent(args: RoomSearch, question: str, now: datetime, *, inherit=False) -> RoomSearch:
    """Resolve explicitly expressed time and floor before any campus request."""
    text = unicodedata.normalize("NFKC", question)
    today = now.astimezone(SHANGHAI).date()
    day = args.date or today
    date_match = academic_dates.DAY.search(text)
    if date_match:
        try:
            day = academic_dates.dates(date_match[0], today)[0]
        except (ValueError, OverflowError):
            raise ToolError("CLASSROOM_TIME_INVALID") from None
    floor = FLOOR.search(text)
    capacity = CAPACITY.search(text)
    # Keep the explicit basement sign. Java room metadata remains the only floor evidence.
    values = {"date": day, "floor": floor_code(floor[1] if floor else args.floor),
              "min_capacity": number(capacity[1]) if capacity else args.min_capacity, "current": args.current if inherit and not date_match else False}
    units = UNITS.search(text) or SHORT_UNITS.search(text)
    clocks = list(CLOCK.finditer(text))
    period = next((key for words, key in ((("上午", "早上"), "morning"), (("下午",), "afternoon"),
                   (("晚上", "晚间"), "evening")) if any(word in text for word in words)), None)
    reset = dict(start_unit=None, end_unit=None, at_time=None, from_time=None, to_time=None, period=None)
    if explicit_now(text):
        if date_match and day != today:
            raise ToolError("CLASSROOM_TIME_INVALID")
        values.update(reset, date=today, current=True)
    elif units:
        values.update(reset, start_unit=number(units[1] or units[3]), end_unit=number(units[2]) if units[2] else None)
    elif clocks:
        start = clock_time(clocks[0])
        values.update(reset, at_time=start)
        if len(clocks) > 1 and re.fullmatch(r"\s*(?:到|至|[-~～—])\s*", text[clocks[0].end():clocks[1].start()]):
            values.update(at_time=None, from_time=start, to_time=clock_time(clocks[1], clocks[0][1]))
    elif period:
        values.update(reset, period=period)
    elif "全天" in text or "一整天" in text:
        values.update(reset, current=False)
    elif date_match and not inherit:
        values.update(reset)
    if not explicit_now(text) and (units or clocks or period):
        values["current"] = False
    try:
        return RoomSearch.model_validate(args.model_dump() | values)
    except ValueError:
        raise ToolError("CLASSROOM_TIME_INVALID") from None


def active_slot(slots: list[Slot], point: time) -> Slot | None:
    """Find the teaching slot whose half-open interval contains the clock reading."""
    return next((slot for slot in slots if slot.start is not None and slot.end is not None
                 and slot.start <= point < slot.end), None)


async def teaching_periods(campus: PrivateCampus) -> list[Slot]:
    """Read the verified slot configuration from Java; reject incomplete mappings."""
    result = await campus.read("classrooms/periods", TeachingPeriods)
    if (not result.verified or len(result.units) != 12 or [slot.unit for slot in result.units] != list(range(1, 13))
            or any(slot.start is None or slot.end is None or slot.start >= slot.end for slot in result.units)
            or any(left.end > right.start for left, right in zip(result.units, result.units[1:]))):
        raise ToolError("CLASSROOM_PERIODS_UNAVAILABLE")
    return result.units


def runs(periods: list[ClassroomPeriod]) -> list[ClassroomRun]:
    """Group available teaching periods across short transitions, never across a long break."""
    groups: list[list[ClassroomPeriod]] = []
    for slot in periods:
        if groups:
            previous = groups[-1][-1]
            if slot.unit == previous.unit + 1 and slot.start is not None and previous.end is not None:
                gap = (datetime.combine(datetime.min.date(), slot.start)
                       - datetime.combine(datetime.min.date(), previous.end))
                if timedelta(0) <= gap <= timedelta(minutes=15):
                    groups[-1].append(slot)
                    continue
        groups.append([slot])
    return [ClassroomRun(periods=[slot.unit for slot in group], start=group[0].start, end=group[-1].end)
            for group in groups]


@dataclass
class ClassroomResult:
    query: ClassroomQuery
    cards: list[CampusCard]
    answer: str
    truncated: bool = False
    clarification: bool = False


async def search_classrooms(campus: PrivateCampus, args: RoomSearch, question: str, clock,
                            slots: list[Slot] | None = None) -> ClassroomResult:
    """Query Java's bounded building/day reads and classify only verified school periods."""
    now = clock().astimezone(SHANGHAI)
    current_time = now.time().replace(microsecond=0)
    point = current_time if args.current else args.at_time
    selected = None
    range_slots = []
    mode = "CURRENT" if args.current else "CLOCK" if point is not None or args.from_time else "PERIOD" if args.start_unit or args.period else "DAY"
    view = ClassroomQuery(intent=mode, query_date=args.date, current_time=current_time,
                          building=args.building, floor=args.floor, filter_period=args.period,
                          start_unit=args.start_unit, end_unit=args.end_unit, at_time=args.at_time,
                          from_time=args.from_time, to_time=args.to_time, min_capacity=args.min_capacity)
    if point is not None:
        slots = slots or await teaching_periods(campus)
        selected = active_slot(slots, point)
        if args.current and now.date() != args.date:
            raise ToolError("CLASSROOM_DATA_STALE")
        if args.current and selected:
            view.current_period = selected.unit
        if selected is None:
            gap = "课间或休息时段" if slots[0].start <= point < slots[-1].end else "非上课时间"
            upcoming = next((slot for slot in slots if slot.start > point), None)
            next_text = f"下一节是第{upcoming.unit}节（{upcoming.start:%H:%M}）。" if upcoming else ""
            return ClassroomResult(view, [], f"{point:%H:%M} 是{gap}，课表无法核实教室这时是否可用。{next_text}")
    if args.from_time:
        slots = slots or await teaching_periods(campus)
        range_slots = [slot for slot in slots if slot.start < args.to_time and args.from_time < slot.end]
        if (not range_slots or range_slots[0].start > args.from_time or range_slots[-1].end < args.to_time
                or any(datetime.combine(date.min, right.start) - datetime.combine(date.min, left.end) > timedelta(minutes=15)
                       for left, right in zip(range_slots, range_slots[1:]))):
            return ClassroomResult(view, [], "这段时间超出了可核实的上课节次，无法确认整个时段的教室状态。")
    started = perf_counter()
    directory = await campus.read("classrooms/campuses", Campuses)
    sites = [site for site in directory.root if not args.campus or args.campus in site.name]
    if not args.campus and len(named_sites := [site for site in sites if site.name in question]) == 1:
        sites = named_sites
    if len(sites) == 1:
        view.campus = sites[0].name
    lookup = args.building if args.building == "大创中心" and question.strip(" 呢？?") == "创新楼" else question
    if question.strip(" ？?。") in {"不限楼栋", "所有楼栋", "不限楼层", "所有楼层", "楼层不限", "不限容量", "不限校区"}:
        lookup = args.building or ""
    # Strip date/time qualifiers before interpreting a prefix adjacent to a floor as a building.
    lookup = academic_dates.DAY.sub("", lookup)
    lookup = re.sub(r"^(?:那|换成|换到|只看|改成|改为|看看|查一下|查|换)+", "", lookup)
    lookup = CAPACITY.sub("", UNITS.sub("", CLOCK.sub("", lookup)))
    buildings, specific = resolve_buildings(sites, lookup, FLOOR, args.building)
    event("agent.entity", stage="room_directory", result="RESOLVED" if len(buildings) == 1 else "CANDIDATES",
          started=started, specific=specific, candidates=len(buildings), campus_filter=bool(args.campus))
    if not specific:
        view.building = None
    if not buildings:
        return ClassroomResult(view, [], "教务目录没有返回符合条件的教学楼，请核对楼名或校区。", clarification=specific)
    if specific and len(buildings) > 1:
        labels = "、".join(f"{site}·{building.name}" for site, building in buildings[:8])
        return ClassroomResult(view, [], f"找到多个候选教学楼：{labels}。请提供完整楼名和校区。", clarification=True)
    if len(buildings) == 1:
        view.building = buildings[0][1].name
        view.building_id = buildings[0][1].id

    async def read(building_id: str):
        """Fetch the full day so occupied, free and unknown periods can all be represented."""
        params = {"buildingId": building_id, "date": args.date.isoformat()}
        if args.min_capacity is not None:
            params["minCapacity"] = args.min_capacity
        return await campus.read("classrooms/availability", DailyRooms, params)

    batches = await asyncio.gather(*(read(building.id) for _, building in buildings[:4]), return_exceptions=True)
    completed = clock().astimezone(SHANGHAI)
    if args.current and (completed.date() != args.date or active_slot(slots, completed.time()) != selected):
        raise ToolError("CLASSROOM_DATA_STALE")
    cards = []
    verified = failed = empty = stale = floor_matches = 0
    for (site, building), batch in zip(buildings, batches):
        if (isinstance(batch, BaseException) or batch.date != args.date or batch.buildingId != building.id
                or not batch.semanticsVerified or ((point is not None or args.from_time or args.period) and not batch.timeMappingVerified)):
            failed += 1
            continue
        if any((room.campusName and room.campusName != site)
               or (room.buildingName and room.buildingName != building.name)
               or (room.buildingId and room.buildingId != building.id)
               or (room.buildingCode and building.code and room.buildingCode != building.code)
               or not (room.buildingName or room.buildingId or room.buildingCode and building.code)
               for room in (row.room for row in batch.rooms + batch.unknownRooms)):
            failed += 1
            continue
        if batch.dataStatus == "EMPTY":
            empty += 1
            continue
        if args.current and (batch.queriedAt is None or not -5 <= (completed - batch.queriedAt).total_seconds() <= 120
                             or batch.queriedAt.astimezone(SHANGHAI) < now - timedelta(minutes=2)):
            stale += 1
            continue
        verified += 1
        view.unknown_count += batch.excludedUnknownMetadata
        for row in batch.rooms + batch.unknownRooms:
            room = row.room
            floor = floor_code(room.floor)
            if args.floor is not None and args.floor != floor:
                view.unknown_count += int(floor is None)
                continue
            floor_matches += 1
            if args.min_capacity is not None and (room.capacity is None or room.capacity < args.min_capacity):
                view.unknown_count += int(room.capacity is None)
                continue
            periods = row.units or [ClassroomPeriod(**item.model_dump(), status="AVAILABLE") for item in row.freeUnits]
            periods = sorted(periods, key=lambda item: item.unit)
            if (args.current or point is not None or args.from_time) and (len(periods) != 12 or [slot.unit for slot in periods] != list(range(1, 13))
                                 or any((slot.start, slot.end) != (official.start, official.end)
                                        for slot, official in zip(periods, slots))):
                view.unknown_count += 1
                continue
            by_unit = {slot.unit: slot for slot in periods}
            free = [slot for slot in periods if slot.status == "AVAILABLE"]
            reference = selected.unit if selected else args.start_unit or (range_slots[0].unit if range_slots else None)
            if reference:
                last_unit = range_slots[-1].unit if range_slots else args.end_unit or reference
                required = range(reference, last_unit + 1)
                states = [by_unit[unit].status if unit in by_unit else "UNKNOWN" for unit in required]
                if "OCCUPIED" in states:
                    view.occupied_count += 1
                    continue
                if "UNKNOWN" in states:
                    view.unknown_count += 1
                    continue
                relevant = [by_unit[unit] for unit in required]
            elif args.period:
                start, end = {"morning": (time(0), time(12)), "afternoon": (time(12), time(18)),
                              "evening": (time(18), time.max)}[args.period]
                relevant = [slot for slot in free if slot.start is not None and slot.end is not None
                            and start <= slot.start < end]
            else:
                relevant = free
            if not relevant:
                scoped = [slot for slot in periods if not args.period or
                          slot.start is not None and start <= slot.start < end]
                view.occupied_count += int(bool(scoped) and all(slot.status == "OCCUPIED" for slot in scoped))
                view.unknown_count += int(not periods or any(slot.status == "UNKNOWN" for slot in periods))
                continue
            all_runs = runs(free)
            positioned = next((run for run in all_runs if reference in run.periods), None) if reference else None
            continuous = (len([unit for unit in positioned.periods if unit >= reference]) if positioned
                          else max((len(run.periods) for run in runs(relevant)), default=0))
            view.available_count += 1
            detail = ClassroomCard(building=building.name, floor=floor, room_number=room.name, capacity=room.capacity,
                periods=periods, occupied_periods=[slot.unit for slot in periods if slot.status == "OCCUPIED"],
                free_periods=[slot.unit for slot in free], total_free_periods=len(free),
                is_occupied_now=False if args.current else None, current_period=view.current_period,
                next_free_period=next((slot.unit for slot in free if slot.unit > (reference or 0)), None),
                continuous_free_periods=continuous, free_runs=runs(relevant if not args.current else free), queried_at=batch.queriedAt, source="ACADEMIC")
            cards.append(CampusCard(kind="CLASSROOM", id=f"{building.id}-{room.id}", title=room.name,
                                    location=site, when=args.date.isoformat(), classroom=detail))
    event("agent.constraints", stage="room_membership", result="PARTIAL" if failed or verified < len(buildings) else "CHECKED",
          started=started, attempted=len(batches), verified=verified, failed=failed, stale=stale,
          matched=view.available_count, unknown=view.unknown_count, displayed=min(len(cards), 10))
    if not verified:
        errors = {str(item) for item in batches if isinstance(item, ToolError)}
        for code in ("AUTH_REQUIRED", "SESSION_EXPIRED", "RATE_LIMITED", "UPSTREAM_TIMEOUT"):
            if code in errors:
                raise ToolError(code)
        if stale:
            raise ToolError("CLASSROOM_DATA_STALE")
        if empty and not failed:
            return ClassroomResult(view, [], "教务系统没有返回这些教学楼的占用记录，无法判断空闲教室。")
        raise ToolError("CLASSROOM_UNAVAILABLE")

    cards.sort(key=lambda card: (-card.classroom.continuous_free_periods, card.classroom.building, card.title))
    floor_label = ("地下" + args.floor[1:] + "层" if args.floor and args.floor.startswith("-")
                   else args.floor + "楼" if args.floor and args.floor.isdecimal() else args.floor or "")
    place = (view.building or args.campus or "已查询楼栋") + floor_label
    focus = f"第{selected.unit}节（{selected.start:%H:%M}–{selected.end:%H:%M}）" if selected else (
        (f"第{args.start_unit}节" if not args.end_unit or args.end_unit == args.start_unit
         else f"第{args.start_unit}–{args.end_unit}节") if args.start_unit else
        ("上午" if args.period == "morning" else "下午" if args.period == "afternoon" else "晚上" if args.period == "evening"
         else f"{args.from_time:%H:%M}–{args.to_time:%H:%M}" if args.from_time else "这一天"))
    if not floor_matches and args.floor:
        summary = f"{place}没有可核实的楼层记录。"
    elif args.current:
        summary = f"现在 {current_time:%H:%M} 是{focus}。{place}" + (
            f"有{len(cards)}间教室未排课。" if cards else "未找到第" + str(selected.unit) + "节未排课的教室。")
    elif cards:
        summary = (f"{place}有{len(cards)}间教室在当天有未排课节次。" if mode == "DAY"
                   else f"{place}{focus}有{len(cards)}间教室有空闲节次。" if args.period
                   else f"{place}{focus}有{len(cards)}间教室未排课。")
        if re.search(r"什么时候|哪些时段|哪些时间", question):
            top = cards[0]
            start = top.classroom.free_runs[0]
            if start.start and start.end:
                summary += f"例如，{top.title}在 {start.start:%H:%M}–{start.end:%H:%M} 的相关节次未排课。"
    else:
        summary = f"{place}{focus}未找到符合条件的教室。"
    notes = []
    if verified < len(buildings):
        notes.append(f"已核实{verified}/{len(buildings)}栋楼")
    if view.unknown_count:
        notes.append(f"另有{view.unknown_count}间信息不足")
    if len(cards) > 10:
        notes.append("先显示10间")
    notes.append("开放情况以现场为准")
    return ClassroomResult(view, cards[:10], summary + "，".join(notes) + "。", len(cards) > 10 or failed > 0 or verified < len(buildings))

