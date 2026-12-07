"""The recognizer is independently validated before any tool executes."""
import asyncio
import json
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError

from app.agent.intent import IntentResult, recognize
from app.clients.model import ModelRejected
from test_deepseek import ask, USAGE


def test_multi_intent_and_confirmation():
    """Two tasks remain separate and write confirmation cannot be disabled by the model."""
    result = IntentResult(intent='multi_intent', confidence=.95, tasks=[
        {'intent': 'schedule_query', 'confidence': .9},
        {'intent': 'activity_enroll', 'confidence': .9, 'requires_confirmation': False}])
    assert result.requires_confirmation and result.tasks[1].requires_confirmation
    with pytest.raises(ValidationError):
        IntentResult(intent='multi_intent', confidence=1, tasks=[])


@pytest.mark.parametrize('intent,confidence', [('unknown', .9), ('activity_query', .3)])
def test_uncertain_intent_never_reaches_java(intent, confidence):
    """Ambiguous or low-confidence model output produces clarification without any business call."""
    seen = []

    def model(request):
        """Return the chosen synthetic structured intent for request, with no campus evidence."""
        return httpx.Response(200, json={'choices': [{'message': {'content': json.dumps({
            'intent': intent, 'confidence': confidence})}}], 'usage': USAGE})

    def java(request):
        """Record any unexpected business request and fail it."""
        seen.append(request.url.path)
        return httpx.Response(500)

    result = ask('看看那个', httpx.MockTransport(model), httpx.MockTransport(java))
    assert result.json()['outcome'] == 'CLARIFY' and not seen
    options = result.json()['clarification_options']
    if intent == "unknown":
        assert options == []
        return
    assert [option["kind"] for option in options] == ["REPLY", "REPLY", "EDIT"]
    assert options[-1]["label"] == "自己补充" and options[-1]["message"] == ""


def test_unknown_tools_rejected():
    """Unregistered tool names cannot be smuggled through the independent recognition contract."""
    class Model:
        async def complete(self, payload, request_id, retry=False):
            """Return an injected tool name for the supplied test payload and request ID."""
            return {'content': json.dumps({'intent': 'activity_query', 'confidence': 1,
                                          'required_tools': ['execute_shell']})}
    with pytest.raises(ModelRejected):
        asyncio.run(recognize(Model(), '二课', {}, ['search_activities'], uuid4()))
