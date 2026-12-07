"""Aggregate safe Agent events from standard input as a JSON metrics summary."""
import json
import sys
from collections import Counter
from statistics import mean

TOOL_SUCCESS = {"MATCHES", "NO_MATCH", "LIMITED_NO_MATCH", "NO_SOURCE", "ACTION", "CHAT"}


def summarize(lines):
    """Read log lines and return observed latency, tool success and explicit correction rates.

    lines can contain a logging prefix before each JSON event. Rates with no
    qualifying observations are null. Input text and field values are never emitted.
    """
    tool_outcomes = Counter()
    conversation_corrections = Counter()
    latencies = []
    evaluated_turns = 0
    for line in lines:
        offset = line.find('{"event":')
        if offset < 0:
            continue
        try:
            event = json.loads(line[offset:])
        except ValueError:
            continue
        kind = event.get("event")
        if kind == "agent.turn" and isinstance(event.get("duration_ms"), (int, float)):
            latencies.append(event["duration_ms"])
        elif kind == "agent.tool":
            tool_outcomes[event.get("result", "UNKNOWN")] += 1
        elif kind == "agent.intent" and (conversation := event.get("conversation_id")):
            evaluated_turns += 1
            conversation_corrections[conversation] += bool(event.get("explicit_correction"))
    tools = sum(tool_outcomes.values())
    tracked_sessions = len(conversation_corrections)
    return {
        "turns": len(latencies),
        "average_response_ms": round(mean(latencies), 2) if latencies else None,
        "tool_executions": tools,
        "tool_success_rate": sum(tool_outcomes[code] for code in TOOL_SUCCESS) / tools if tools else None,
        "correction_signal_rate": sum(conversation_corrections.values()) / evaluated_turns if evaluated_turns else None,
        "repeated_correction_session_rate": sum(count >= 2 for count in conversation_corrections.values()) / tracked_sessions
        if tracked_sessions else None,
    }


if __name__ == "__main__":
    print(json.dumps(summarize(sys.stdin), indent=2))
