"""Restricted LLM presentation protocol. The provider receives no raw web text."""
import asyncio
import json
import logging
from datetime import date, datetime, timezone
from enum import StrEnum
from time import perf_counter
from typing import Annotated, Literal, Protocol
from uuid import UUID

import httpx
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError
from redis.exceptions import RedisError

from app.agent.telemetry import current_turn, event, report_progress
from app.config import Settings
from app.schemas import PositiveId

LOG = logging.getLogger("uvicorn.error.aust_model")


class Layout(BaseModel):
    model_config = ConfigDict(extra="forbid")
    style: Literal["bullets", "table"]
    ordered_ids: Annotated[list[PositiveId], Field(min_length=1, max_length=5)]


class Composer(Protocol):
    async def layout(self, evidence: list[dict], *, request_id: UUID | None = None) -> Layout:
        """Return a layout for bounded evidence, correlating diagnostics by request_id."""


class ModelCode(StrEnum):
    UNAVAILABLE = "MODEL_UNAVAILABLE"
    AUTHENTICATION = "MODEL_AUTHENTICATION"
    FORBIDDEN = "MODEL_FORBIDDEN"
    RATE_LIMITED = "MODEL_RATE_LIMITED"
    TIMEOUT = "MODEL_TIMEOUT"
    UPSTREAM = "MODEL_UPSTREAM_ERROR"
    REQUEST_REJECTED = "MODEL_REQUEST_REJECTED"
    BUSY = "MODEL_BUSY"
    BUDGET = "MODEL_BUDGET_EXHAUSTED"
    OUTPUT_REJECTED = "MODEL_OUTPUT_REJECTED"


class ModelError(Exception):
    def __init__(self, code: ModelCode = ModelCode.UNAVAILABLE):
        """Store only a public-safe code, excluding provider text and authorization details."""
        self.code = code
        super().__init__(code.value)


class ModelRejected(ModelError):
    def __init__(self):
        """Mark output that failed the bounded presentation contract."""
        super().__init__(ModelCode.OUTPUT_REJECTED)


class Evidence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: PositiveId
    published: date | None
    verified_body_matches: Annotated[int, Field(ge=0, le=10, strict=True)]
    attachments: Annotated[int, Field(ge=0, le=10000, strict=True)]


class Usage(BaseModel):
    prompt_tokens: Annotated[int, Field(ge=0, strict=True)]
    completion_tokens: Annotated[int, Field(ge=0, strict=True)]
    total_tokens: Annotated[int, Field(ge=0, strict=True)]


EVIDENCE = TypeAdapter(Annotated[list[Evidence], Field(min_length=1, max_length=5)])
HTTP_ERRORS = {401: ModelCode.AUTHENTICATION, 403: ModelCode.FORBIDDEN, 429: ModelCode.RATE_LIMITED}
OUTPUT_LIMITS = {"plan": 768, "summary": 384, "chat": 640}


class ModelBudget:
    def __init__(self, daily_limit: int, redis=None):
        self.daily_limit = daily_limit
        self.redis = redis
        self.day: date | None = None
        self.calls = 0

    async def reserve(self) -> None:
        started = perf_counter()
        turn = current_turn.get()
        if turn is not None and turn.model_attempts >= turn.model_limit:
            event("agent.model_budget", stage="turn", result="EXHAUSTED", started=started)
            raise ModelError(ModelCode.BUDGET)
        day = datetime.now(timezone.utc).date()
        if self.redis is not None:
            try:
                async with self.redis.pipeline(transaction=True) as batch:
                    batch.incr(f"aust:agent:model-calls:{day}")
                    batch.expire(f"aust:agent:model-calls:{day}", 172800)
                    calls, _ = await batch.execute()
            except (RedisError, TimeoutError, OSError):
                event("agent.model_budget", stage="shared_day", result="UNAVAILABLE", started=started)
                raise ModelError(ModelCode.BUDGET) from None
        else:
            if day != self.day:
                self.day, self.calls = day, 0
            self.calls += 1
            calls = self.calls
        if calls > self.daily_limit:
            event("agent.model_budget", stage="day", result="EXHAUSTED", started=started)
            raise ModelError(ModelCode.BUDGET)
        if turn is not None and not turn.reserve_model_attempt():
            event("agent.model_budget", stage="turn", result="EXHAUSTED", started=started)
            raise ModelError(ModelCode.BUDGET)


class CompatibleComposer:
    def __init__(self, client: httpx.AsyncClient, settings: Settings, budget: ModelBudget | None = None):
        self.client = client
        self.settings = settings
        self.slots = asyncio.Semaphore(settings.llm_concurrency)
        self.budget = budget or ModelBudget(settings.llm_daily_calls)

    async def layout(self, evidence: list[dict], *, request_id: UUID | None = None) -> Layout:
        """Return a layout for verified evidence with request_id for logs, or raise ModelError."""
        try:
            bounded = EVIDENCE.validate_python(evidence)
        except ValidationError:
            raise ModelRejected from None
        payload = {
            "messages": [
                {"role": "system", "content": (
                    'Return one JSON object {"style":"bullets" or "table","ordered_ids":[...]} only. '
                    'Use every provided ID exactly once and add no text or fields. '
                    'Prefer a table for several dated rows. Rank rows with more verified '
                    'body matches first when there are matches, otherwise keep publication order.'
                )},
                {"role": "user", "content": json.dumps([row.model_dump(mode="json") for row in bounded])},
            ],
            "response_format": {"type": "json_object"},
        }
        message = await self.complete(payload, request_id)
        try:
            raw = message["content"]
            if not isinstance(raw, str) or len(raw) > 4096:
                raise ValueError("Invalid output length")
            return Layout.model_validate_json(raw)
        except (ValueError, KeyError, TypeError):
            raise ModelRejected from None

    async def complete(self, payload: dict, request_id: UUID | None, *, retry: bool = False) -> dict:
        """Send payload with the shared budget; retry transient failures only when requested."""
        model = self.settings
        payload = dict(payload)
        purpose = payload.pop("_purpose", "plan" if payload.get("response_format") or payload.get("tools") else "chat")
        if len(json.dumps(payload, ensure_ascii=False)) > model.llm_max_input_chars:
            raise ModelError(ModelCode.BUDGET)
        token_field = "max_completion_tokens" if model.llm_provider == "openai" else "max_tokens"
        selected = model.llm_routing_model if purpose == "plan" and model.llm_routing_model else model.llm_model
        payload = {**payload, "model": selected,
                   token_field: min(model.llm_max_output_tokens, OUTPUT_LIMITS[purpose])}
        if model.llm_provider == "dashscope":
            payload["enable_thinking"] = False
        if model.llm_provider == "deepseek":
            payload["thinking"] = {"type": "disabled"}
        if self.slots.locked():
            raise ModelError(ModelCode.BUSY)
        async with self.slots:
            for attempt in range(2 if retry else 1):
                started = perf_counter()
                await self.budget.reserve()
                try:
                    report_progress("composing" if purpose == "summary" else "model")
                    message = await self._send(payload, request_id)
                except ModelError as error:
                    event("agent.model", stage=purpose, result=error.code.value, started=started, retry=bool(attempt))
                    if not retry or attempt or error.code not in {ModelCode.UPSTREAM, ModelCode.UNAVAILABLE}:
                        raise
                    await asyncio.sleep(0.2)
                except asyncio.CancelledError:
                    event("agent.model", stage=purpose, result="CANCELLED", started=started, retry=bool(attempt))
                    raise
                else:
                    event("agent.model", stage=purpose, result="SUCCESS", started=started, retry=bool(attempt))
                    return message
        raise ModelError()

    async def _send(self, payload: dict, request_id: UUID | None) -> dict:
        """Send one request and log only safe usage information correlated by request_id."""
        model = self.settings
        deadline = model.llm_timeout
        try:
            async with asyncio.timeout(deadline):
                response = await self.client.post(
                    "chat/completions", json=payload,
                    headers={"Authorization": "Bearer " + model.model_key()},
                )
        except (httpx.TimeoutException, TimeoutError):
            raise ModelError(ModelCode.TIMEOUT) from None
        except httpx.HTTPError:
            raise ModelError from None
        status = response.status_code
        if not response.is_success:
            default = ModelCode.UPSTREAM if status >= 500 else ModelCode.REQUEST_REJECTED
            raise ModelError(HTTP_ERRORS.get(status, default))
        try:
            body = response.json()
        except ValueError:
            raise ModelRejected from None
        try:
            usage = Usage.model_validate(body.get("usage")) if isinstance(body, dict) else None
        except ValidationError:
            usage = None
        turn = current_turn.get()
        if usage and turn is not None:
            turn.prompt_tokens += usage.prompt_tokens
            turn.completion_tokens += usage.completion_tokens
            turn.model_usage_reports += 1
            raw_usage = body["usage"]
            prompt_details = raw_usage.get("prompt_tokens_details")
            cache_hit = raw_usage.get("prompt_cache_hit_tokens")
            if cache_hit is None and isinstance(prompt_details, dict):
                cache_hit = prompt_details.get("cached_tokens")
            if type(cache_hit) is int and 0 <= cache_hit <= usage.prompt_tokens:
                turn.cached_prompt_tokens += cache_hit
                turn.model_cache_reports += 1
        LOG.info("event=llm_usage request_id=%s provider=%s prompt_tokens=%s completion_tokens=%s total_tokens=%s",
                 request_id, model.llm_provider, usage.prompt_tokens if usage else "unknown",
                 usage.completion_tokens if usage else "unknown", usage.total_tokens if usage else "unknown")
        try:
            choice = body["choices"][0]
            message = choice["message"]
            finish = choice.get("finish_reason")
            plain_prose = not payload.get("response_format") and not (isinstance(message, dict) and message.get("tool_calls"))
            allowed_finish = {None, "stop", "tool_calls"} | ({"length"} if plain_prose else set())
            if not isinstance(message, dict) or finish not in allowed_finish:
                raise ValueError("Invalid model message")
            return message
        except (ValueError, KeyError, TypeError, IndexError):
            raise ModelRejected from None


PROVIDER_URLS = {
    "deepseek": "https://api.deepseek.com/",
    "dashscope": "https://dashscope.aliyuncs.com/compatible-mode/v1/",
    "openai": "https://api.openai.com/v1/",
}
