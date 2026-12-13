"""Explicit academic dates shared by timetable and exam reads (Shanghai calendar)."""
import re
from datetime import date, timedelta

from app.agent.services import window


RELATIVE = {"前天": -2, "昨天": -1, "今天": 0, "明天": 1, "后天": 2, "大后天": 3}
WEEK = r"(?:[上下这]个?|本)?(?:星期|礼拜|周)"
DAY = re.compile(r"(?:\d{4}-\d{1,2}-\d{1,2}|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]|"
                 + "|".join(RELATIVE) + "|" + WEEK + r"[一二三四五六日天])")
SPAN = re.compile(DAY.pattern + r"|(?:[上下这]个?|本)?周末|(?:[上下这]个?|本)(?:星期|礼拜|周)")


def dates(token: str, today: date) -> tuple[date, date]:
    """Accept one matched token. Invalid calendar dates raise ValueError before any campus read."""
    if token in RELATIVE:
        day = today + timedelta(days=RELATIVE[token])
    elif token[0].isdigit():
        parts = [int(part) for part in re.findall(r"\d+", token)]
        day = date(*parts) if len(parts) == 3 else date(today.year, *parts)
    else:
        normalized = token.replace("个", "").replace("礼拜", "周").replace("星期", "周")
        if normalized.startswith("上"):
            today -= timedelta(days=7)
            normalized = "本" + normalized[1:]
        if normalized.endswith("周末"):
            _, end = window(normalized[:-1] if normalized != "周末" else "本周", today)
            return end - timedelta(days=1), end
        return window(normalized, today)
    if day == date.max:  # A full-day query needs the following midnight.
        raise ValueError("Date has no exclusive upper bound")
    return day, day
