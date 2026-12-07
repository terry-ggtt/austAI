"""Provider transport, budgeting, and production response tests with synthetic credentials."""
import asyncio
import json
import logging
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.clients.model import CompatibleComposer, ModelCode, ModelError
from app.config import Settings
from app.main import create_app
from conftest import NOW, CampusFixture, notice

EVIDENCE = [{"id": 13, "published": "2026-11-18", "verified_body_matches": 0, "attachments": 0}]
RESULT = {"choices": [{"message": {"content": '{"style":"table","ordered_ids":[13]}'}}],
          "usage": {"prompt_tokens": 95, "completion_tokens": 14, "total_tokens": 109}}


def config(**options):
    """Return synthetic model settings merged with test-specific options."""
    return Settings(_env_file=None, **({"java_base_url": "http://java.test", "llm_provider": "openai",
                        "llm_model": "mock-layout", "llm_api_key": "synthetic-content"} | options))


@pytest.mark.parametrize(("status", "code"), [(401, ModelCode.AUTHENTICATION), (403, ModelCode.FORBIDDEN),
    (429, ModelCode.RATE_LIMITED), (503, ModelCode.UPSTREAM), (400, ModelCode.REQUEST_REJECTED)])
def test_provider_errors(status, code):
    """Translate each provider status without including its error message or retrying the POST."""
    attempts = []

    def provider(request):
        """Return one potentially sensitive error response for request."""
        attempts.append(request.url.path)
        return httpx.Response(status, json={"error": {"message": "provider-may-echo-secret"}})

    async def check():
        """Assert the adapter raises only the mapped code."""
        async with httpx.AsyncClient(base_url="https://provider.test/v1/", transport=httpx.MockTransport(provider)) as http:
            with pytest.raises(ModelError) as fault:
                await CompatibleComposer(http, config()).layout(EVIDENCE)
            assert str(fault.value) == code and fault.value.code == code

    asyncio.run(check())
    assert attempts == ["/v1/chat/completions"]


def test_usage_is_logged_and_outbound_calls_are_bounded(caplog):
    """Account for provider tokens, enforce the output limit and stop at the daily call budget."""
    request_id = uuid4()

    def provider(request):
        """Verify request payload limits and provide synthetic token counts."""
        payload = json.loads(request.content)
        assert payload["max_completion_tokens"] == 90 and "max_tokens" not in payload
        assert "synthetic-content" not in request.content.decode()
        return httpx.Response(200, json=RESULT)

    async def check():
        """Consume one allowed call and verify later calls are blocked."""
        async with httpx.AsyncClient(base_url="https://provider.test/v1/", transport=httpx.MockTransport(provider)) as http:
            composer = CompatibleComposer(http, config(llm_max_output_tokens=90, llm_daily_calls=1))
            assert (await composer.layout(EVIDENCE, request_id=request_id)).ordered_ids == [13]
            with pytest.raises(ModelError, match="MODEL_BUDGET_EXHAUSTED"):
                await composer.layout(EVIDENCE)
            with pytest.raises(ModelError, match="MODEL_OUTPUT_REJECTED"):
                await composer.layout([{**EVIDENCE[0], "raw_body": "untrusted"}])

    with caplog.at_level(logging.INFO, logger="uvicorn.error.aust_model"):
        asyncio.run(check())
    assert str(request_id) in caplog.text and "prompt_tokens=95 completion_tokens=14 total_tokens=109" in caplog.text
    assert "synthetic-content" not in caplog.text


def test_provider_deadline_and_concurrency():
    """Reject a queued request and time out the provider operation already in flight."""
    async def check():
        """Run the slow transport and check that the model slot is released on timeout."""
        reached = asyncio.Event()

        async def provider(request):
            """Keep request pending long enough to hit the adapter deadline."""
            reached.set()
            await asyncio.sleep(1)
            return httpx.Response(200, json=RESULT)

        async with httpx.AsyncClient(base_url="https://provider.test/v1/", transport=httpx.MockTransport(provider)) as http:
            composer = CompatibleComposer(http, config(llm_timeout=0.05, llm_concurrency=1))
            active = asyncio.create_task(composer.layout(EVIDENCE))
            await reached.wait()
            with pytest.raises(ModelError, match="MODEL_BUSY"):
                await composer.layout(EVIDENCE)
            with pytest.raises(ModelError, match="MODEL_TIMEOUT"):
                await active
            assert not composer.slots.locked()

    asyncio.run(check())


def test_production_requires_provider_and_can_read_mounted_secret(tmp_path, monkeypatch):
    """Require an explicit production provider and load its key with the Compose secret name."""
    monkeypatch.delenv("AUST_AGENT_LLM_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    with pytest.raises(ValidationError, match="explicit model provider"):
        config(environment="production", llm_provider="disabled")
    with pytest.raises(ValidationError, match="single valid API key"):
        config(environment="production", llm_api_key="bad key")
    (tmp_path / "AUST_AGENT_LLM_API_KEY").write_text("synthetic-mounted-key\n", encoding="ascii")
    settings = Settings(_env_file=None, _secrets_dir=tmp_path, environment="production", java_base_url="http://java.test",
                        llm_provider="openai", llm_model="layout-test")
    assert settings.model_key() == "synthetic-mounted-key"


def test_production_model_failure_is_explicit_data_only():
    """Keep real-shaped Java citations and expose the exact safe failure category in production."""
    class FailingModel:
        async def layout(self, evidence, *, request_id=None):
            """Reject a verified evidence batch with a simulated provider authentication failure."""
            assert evidence == EVIDENCE and request_id
            raise ModelError(ModelCode.AUTHENTICATION)

    fixture = CampusFixture([notice(13)])
    app = create_app(config(environment="production"), java_transport=httpx.MockTransport(fixture.dispatch),
                     composer=FailingModel(), clock=lambda: NOW)
    with TestClient(app) as client:
        response = client.post("/api/v1/agent/chat", json={"question": "计算机学院公告"})
    body = response.json()
    assert response.status_code == 200 and body["composition"] == "DATA_ONLY"
    assert "仅提供公告数据" in body["answer"] and "模板" not in body["answer"]
    assert [r["notice_id"] for r in body["citations"]] == [13]
    assert "MODEL_AUTHENTICATION" in {row["code"] for row in body["warnings"]}


@pytest.mark.parametrize(("java_status", "outcome"), [(200, "NO_SOURCE"), (503, "ERROR")])
def test_production_skips_model_without_verified_rows(java_status, outcome):
    """Return uncovered or unavailable Java results without incurring a model call."""
    fixture = CampusFixture()

    def java(request):
        """Return the fixture directory, or fail all reads to simulate Java downtime."""
        return fixture.dispatch(request) if java_status == 200 else httpx.Response(java_status)

    app = create_app(config(environment="production"), java_transport=httpx.MockTransport(java),
                     composer=object(), clock=lambda: NOW)
    with TestClient(app) as client:
        response = client.post("/api/v1/agent/chat", json={"question": "材料学院最近有什么通知？"})
    assert response.status_code == java_status
    assert response.json()["outcome"] == outcome and response.json()["composition"] == "NOT_REQUIRED"
