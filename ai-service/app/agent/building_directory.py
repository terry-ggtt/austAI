"""Resolve explicit building references against the current Java directory."""
import re
import unicodedata

# Only apply this known spelling variant if the canonical name exists in the directory.
ALIASES = {"天公南": "天工南", "天宫南": "天工南", "大创": "大创中心", "大学生创新创业中心": "大创中心"}


def name_key(value: str) -> str:
    """Normalize spelling, spacing and the optional building suffix in value."""
    return re.sub(r"(?:教学楼|楼)$", "", re.sub(r"\s+", "", unicodedata.normalize("NFKC", value))).casefold()


def distance_one(left: str, right: str) -> bool:
    """Return whether left and right differ by one insertion, deletion or substitution."""
    if len(left) == len(right):
        return sum(a != b for a, b in zip(left, right)) == 1
    short, longer = sorted((left, right), key=len)
    return len(longer) == len(short) + 1 and any(longer[:i] + longer[i + 1:] == short for i in range(len(longer)))


def resolve_buildings(directory, question: str, floor_pattern, hint: str | None = None):
    """Resolve question's place to directory entries, plus whether a specific building was requested.

    floor_pattern separates an adjacent floor from the building. hint is only used
    when it appears in the question. Multiple matches are returned for clarification.
    """
    text = unicodedata.normalize("NFKC", question)
    compact = re.sub(r"\s+", "", text).casefold()
    entries = [(site.name, building) for site in directory if site.name in text or not any(
        item.name in text for item in directory) for building in site.buildings]
    mentions = []
    for site, building in entries:
        name = re.sub(r"\s+", "", unicodedata.normalize("NFKC", building.name)).casefold()
        if name:
            mentions.extend((site, building, span.start(), span.end())
                            for span in re.finditer(re.escape(name), compact))
    # A short name inside another official name is a single mention. Independent mentions stay ambiguous.
    exact = [(site, building) for site, building in entries if any(
        site == source and building == match and not any(
            other_start <= start and end <= other_end and (other_end - other_start) > (end - start)
            for _, _, other_start, other_end in mentions)
        for source, match, start, end in mentions)]
    excluded = re.search(r"(?:不要|排除|除了)([^，,。？?]+)", text)
    if excluded:
        removed = [entry for entry in entries if entry[1].name in excluded[1]]
        if not removed:
            return [], True
        remaining = [entry for entry in entries if entry not in removed]
        wanted = [entry for entry in exact if entry not in removed]
        return (wanted, True) if wanted else (remaining, False)
    if re.search(r"没有的话|没有就", text):
        return [], True
    if exact:
        return exact, True
    candidate = None
    if floor := floor_pattern.search(text):
        prefix = text[:floor.start()].rstrip()
        candidate = re.search(r"[\u4e00-\u9fffA-Za-z0-9]{2,24}$", prefix)
        candidate = candidate[0] if candidate else None
    if not candidate:
        named = re.search(r"([\u4e00-\u9fffA-Za-z0-9]{2,24}(?:楼|中心))(?!层|梯|栋)", floor_pattern.sub("", text))
        candidate = named[1] if named else None
    stripped = re.sub(r"^(?:(?:换成|换到|只看|请|帮我|麻烦|想|我想|找|查|一下|看|看看|有没有|空教室|教室|在|去|的|今天|明天|后天|现在|当前|上午|下午|晚上|本部)+)", "", candidate or "")
    key = name_key(stripped)
    if key in {"哪栋", "哪座", "哪一栋", "几", "附近", "一", "二", "三"}:
        key = ""
    if not key and hint:
        key = name_key(hint)
    # Bare verified aliases and floor-only edits retain the same directory constraint.
    named_alias = ALIASES.get(key) or ALIASES.get(name_key(compact))
    alias_targets = {named_alias} if named_alias else {
        target for alias, target in ALIASES.items()
        if re.search(re.escape(alias) + r"(?:教学楼|楼)?(?:的|有|在|空教室|[，。！？,!?]|$)", compact)
    }
    matches = [(site, b) for site, b in entries if name_key(b.name) in alias_targets]
    if matches:
        return matches, True
    normalized = [(site, b) for site, b in entries if
                  (stem := name_key(b.name)) and (key == stem or not key and len(stem) >= 2 and stem in compact)]
    if normalized:
        longest = max(len(name_key(b.name)) for _, b in normalized)
        return [(site, b) for site, b in normalized if len(name_key(b.name)) == longest], True
    if len(key) >= 3:
        close = [(site, b) for site, b in entries if distance_one(key, name_key(b.name))]
        return close if len(close) > 1 else [], True
    return ([], True) if key else (entries, False)
