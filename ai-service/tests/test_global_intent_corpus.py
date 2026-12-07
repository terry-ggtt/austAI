"""Checks for expanding the independently labeled intent regression corpus."""
from pathlib import Path

import pytest

from app.agent.intent import Intent, IntentResult

CORPUS = Path(__file__).parent / "fixtures/intent_golden.txt"
GROUPS = [tuple(line.split("|")) for line in CORPUS.read_text(encoding="utf-8").splitlines()
          if line and not line.startswith("#")]


@pytest.mark.parametrize(("action", "cases"), [(action, cases) for action, *cases in GROUPS])
def test_golden_intent_corpus_covers_taxonomy_and_expression_types(action, cases):
    """Catch missing labels, expression groups and repeated utterances in an intent row."""
    allowed = {IntentResult(intent=kind, confidence=1).action for kind in Intent if kind != Intent.multi_intent}
    assert action in allowed
    assert len(cases) == len(set(cases)) == 8
    assert all(case.strip() and len(case) <= 200 for case in cases)

@pytest.mark.live_llm
def test_measure_golden_intent_recognition(record_property):
    """Measure the production intent node against synthetic utterances without executing tools."""
    import asyncio
    import os
    from collections import Counter
    from time import perf_counter
    from types import SimpleNamespace
    from uuid import uuid4

    import httpx

    from app.agent.deepseek import recognize_intent
    from app.clients.model import CompatibleComposer, PROVIDER_URLS
    from app.config import Settings
    from app.schemas import ChatRequest
    from conftest import NOW

    if os.getenv("AUST_LIVE_INTENT_GOLDEN") != "1":
        pytest.skip("Set AUST_LIVE_INTENT_GOLDEN=1 to send synthetic intent utterances to the configured provider")
    config = Settings()
    if config.llm_provider == "disabled":
        pytest.skip("An enabled model provider is required")
    url = str(config.llm_base_url or PROVIDER_URLS[config.llm_provider]).rstrip("/") + "/"

    async def measure():
        """Evaluate each row using the intent node alone; return anonymous aggregate values."""
        totals = Counter()
        started = perf_counter()
        async with httpx.AsyncClient(base_url=url, timeout=config.llm_timeout, follow_redirects=False) as client:
            model = CompatibleComposer(client, config)
            runtime = SimpleNamespace(context=SimpleNamespace(model=model, clock=lambda: NOW,
                                      vision_enabled=False, public_enabled=False, web_enabled=False))
            for action, *cases in GROUPS:
                variants = []
                for i, text in enumerate(cases):
                    references = {}
                    if i == 5:
                        references = {"COURSE": [["1", "操作系统"]], "NOTICE": [["1", "合成公告"], ["2", "另一条公告"]],
                                      "ACTIVITY": [["1", "读书分享会"], ["2", "练习活动"]],
                                      "HISTORY": [{"user": cases[0], "assistant": "已收到你的请求。"}]}
                        if action in {"COURSE_DRAFT_CANCEL", "COURSE_UPDATE"}:
                            references["COURSE_TASK"] = {"active": True, "groups": [{"course_name": "操作系统"}]}
                    result = await recognize_intent({"request": ChatRequest(question=text), "request_id": uuid4(),
                                                     "references": references}, runtime)
                    intent = result.get("intent_result")
                    observed = intent.action if intent else None
                    if i < 6:
                        variants.append(observed)
                        totals["examples"] += 1
                        totals["correct"] += observed == action or (action == "CLARIFICATION_REQUIRED" and
                                                                     bool(intent and intent.clarification_required))
                    elif i == 6:
                        totals["underspecified_needs_clarification"] += bool(intent and intent.clarification_required)
                    else:
                        totals["negative_examples"] += 1
                        totals["misrouted_negatives"] += observed is None or observed == action
                totals["consistent_groups"] += len(set(variants)) == 1 and variants[0] is not None
        return totals, (perf_counter() - started) * 1000

    counts, elapsed = asyncio.run(measure())
    record_property("intent_accuracy", counts["correct"] / counts["examples"])
    record_property("confusable_misroute_rate", counts["misrouted_negatives"] / counts["negative_examples"])
    record_property("same_intent_consistency", counts["consistent_groups"] / len(GROUPS))
    record_property("mean_intent_latency_ms", elapsed / (len(GROUPS) * 8))
    assert counts["correct"] > 0


@pytest.mark.live_llm
def test_classifier_confidence_profile(record_property):
    """Measure confidence gates against labeled held-out phrasing without any Java access."""
    import asyncio
    import json
    import os
    from uuid import uuid4
    import httpx
    from app.agent.intent import recognize
    from app.agent.tool_registry import TOOL_NAMES
    from app.clients.model import CompatibleComposer, PROVIDER_URLS
    from app.config import Settings

    if os.getenv("AUST_CALIBRATE_INTENT") != "1":
        pytest.skip("Explicit synthetic model evaluation required")
    # Use colloquial and misspelled variants from each labeled domain, with no dialogue history.
    cases = [(label, text) for label, *examples in GROUPS for text in [examples[2], examples[4]]
             if label not in {"UNKNOWN", "CLARIFICATION_REQUIRED"}]
    async def measure():
        """Collect model confidence and label agreement for each synthetic question."""
        settings = Settings()
        url = str(settings.llm_base_url or PROVIDER_URLS[settings.llm_provider]).rstrip("/") + "/"
        async with httpx.AsyncClient(base_url=url, timeout=settings.llm_timeout) as client:
            model = CompatibleComposer(client, settings)
            results = []
            for label, question in cases:
                result = await recognize(model, question, {}, TOOL_NAMES, uuid4())
                results.append((result.confidence, result.action == label))
            return results

    values = asyncio.run(measure())
    profile = {str(t): {"accepted": sum(score >= t for score, _ in values),
                        "wrong_accepted": sum(score >= t and not correct for score, correct in values)}
               for t in (.5, .65, .8, .9, .95, .99)}
    record_property("confidence_profile", json.dumps(profile))
    print("Confidence gate counts", profile)
    assert len(values) == len(cases)
