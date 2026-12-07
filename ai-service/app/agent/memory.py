"""Owned Java-backed memory access; model extraction is never authorization by itself."""
import re
from datetime import datetime
from hashlib import sha256
from uuid import UUID

import httpx
from pydantic import BaseModel, Field, RootModel, ConfigDict

from app.agent.services import ToolError


class Memory(BaseModel):
    memoryId: UUID
    memoryType: str
    memoryKey: str
    memoryValue: list[str]
    source: str
    confidence: float
    expiresAt: datetime | None = None


class Memories(RootModel[list[Memory]]):
    pass


class Extraction(BaseModel):
    model_config = ConfigDict(extra='forbid')
    memory_type: str
    memory_key: str
    memory_value: list[str] = Field(min_length=1, max_length=10)


REPLY_STYLE = re.compile(r"回复|回答|讲解|说话|称呼|叫我|分点说明|语气|(?:用|说|写)[中英]文")
STYLE_ONLY = re.compile(r"^(?:请|多|少|尽量|保持|可以|简洁|简短|详细|精简|不要太啰嗦|[长短]一点|[长短]一些|[，,\s])+$")
EXPLICIT_SAVE = re.compile(r"^(?:请|帮我|你要|麻烦)?(?:记住|记下|保存)(?:一下)?(?:[：:，,\s]+)?(?P<value>.+)$")
FUTURE_STYLE = re.compile(r"^(?:请|你)?(?:以后|今后|从现在起)[，,\s]*(?P<value>.+)$")
NOTE_SAVE = re.compile(r"(?:请|帮我)?(?:保存|记住|记录)(?:一条|这条)?长期备注\s*[：:]\s*(?P<value>.+)")
MEMORY_READ = re.compile(r"(?:请|帮我)?(?:查看|显示)(?:我(?:的|保存的))?(?:长期记忆|长期备注|回复偏好|活动偏好)|你记住了什么")


def explicit_note(question: str) -> dict | None:
    """Turn an explicit long-term note command in question into literal slots, or return None."""
    match = NOTE_SAVE.fullmatch(question)
    value = match["value"].strip() if match else ""
    if not value or len(value) > 300:
        return None
    # Java treats a run of 32 key characters as credential-like. Keep 104 bits for deduplication.
    return {"memory_type": "explicit_note", "memory_key": "note_" + sha256(value.encode()).hexdigest()[:26],
            "memory_value": [value]}


def memory_read_requested(question: str) -> bool:
    """Identify an explicit read of the caller's saved memory from question, independently of model routing."""
    return MEMORY_READ.fullmatch(question.rstrip("。！!？? ")) is not None


def reply_preference(question: str) -> dict | None:
    """Convert question's explicit reply-style request to literal Java fields, or leave it to normal routing."""
    candidate = EXPLICIT_SAVE.fullmatch(question) or FUTURE_STYLE.fullmatch(question)
    if not candidate:
        return None
    value = candidate["value"].strip(" 。！!？?")
    if not (REPLY_STYLE.search(value) or FUTURE_STYLE.fullmatch(question) and STYLE_ONLY.fullmatch(value)):
        return None
    if not value or len(value) > 300 or re.search(r"怎么|如何|假如|如果|例如|比如|密码|口令|密钥|token|api.?key", value, re.I):
        return None
    key = ("reply_language" if re.search(r"(?:用|说|写)[中英]文|[中英]文(?:回答|回复)", value)
           else "preferred_name" if re.search(r"称呼|叫我", value)
           else "reply_length" if re.search(r"简洁|简短|详细|长一点|短一点|啰嗦|精简", value)
           else "reply_style")
    return {"memory_type": "reply_preference", "memory_key": key, "memory_value": [value]}


async def read_memories(campus):
    """Read active memories via campus's current authenticated Java session; return validated rows or ToolError."""
    return (await campus.read('memories', Memories)).root


async def mutate(campus, method, suffix='', payload=None):
    """Send a non-retried memory mutation through campus; method/suffix/payload are server-validated.

    Returns acknowledgement JSON. Missing auth, HTTP failure or invalid JSON raises ToolError.
    No model-supplied URL or user identifier is accepted.
    """
    if not campus.bearer:
        raise ToolError('AUTH_REQUIRED')
    if suffix:
        suffix = '/' + str(UUID(suffix))
    try:
        response = await campus.http.request(method, '/api/v1/memories' + suffix,
            json=payload, headers={'Authorization': campus.bearer})
        response.raise_for_status()
        result = response.json()
        if not isinstance(result, dict):
            raise ValueError('Invalid acknowledgement')
        return result
    except (httpx.HTTPError, ValueError):
        raise ToolError('MEMORY_WRITE_UNCONFIRMED') from None


def extract_explicit(question, slots):
    """Validate slots against question's explicit consent and literal values; return a safe Java write body.

    Rejects inferred preferences, broadened meanings, credentials and missing consent with ValueError.
    """
    literal_slots = explicit_note(question) or reply_preference(question)
    if not literal_slots and not re.search(r'记住|记下|保存|以后.*(?:优先|推荐|回答)|今后.*(?:优先|推荐|回答)', question):
        raise ValueError('Explicit memory instruction required')
    if not literal_slots and re.search(r'不要|别|不用|不必|如何|怎么|例如|比如|假如|如果', question):
        raise ValueError('Ambiguous consent')
    parsed = Extraction.model_validate(literal_slots or slots)
    if parsed.memory_type not in {'interest', 'activity_preference', 'reply_preference', 'explicit_note'}:
        raise ValueError('Unknown memory type')
    if any(not value or value not in question for value in parsed.memory_value):
        raise ValueError('Memory must preserve literal meaning')
    if re.search(r'(?i)密码|口令|密钥|token|password|api.?key|bearer|sk-', question):
        raise ValueError('Sensitive memory rejected')
    return {'memoryType': parsed.memory_type, 'memoryKey': parsed.memory_key,
            'memoryValue': parsed.memory_value, 'confirmed': True}
