"""FastAPI transport, response contracts and dependency lifecycle for the campus Agent."""
import asyncio
import json
from contextlib import AsyncExitStack, asynccontextmanager
from pathlib import Path
from uuid import uuid4

import httpx
from fastapi import FastAPI, Header, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from starlette.requests import ClientDisconnect

from app.agent.answer import error_response
from app.agent.checkpoint import RedisCheckpoints, RedisConversations
from app.agent.conversation import Conversations
from app.agent.deepseek import build_deepseek_graph
from app.agent.graph import build_graph
from app.agent.runtime import AgentRuntime, utc_now
from app.agent.services import build_service_graph
from app.agent.telemetry import event, track_java_request, turn_scope
from app.agent.vision import CompatibleVision, MAX_BODY_BYTES
from app.clients.java import JavaClient
from app.clients.model import CompatibleComposer, ModelBudget, PROVIDER_URLS
from app.config import Settings
from app.schemas import ChatRequest, ChatResponse, Coverage, Warning
from app.tools.public_info import PublicInfo


def create_app(settings=None, *, java_transport=None, composer=None, model_transport=None, vision=None,
               public_transport=None, clock=utc_now) -> FastAPI:
    """Create the service using settings, injectable transports/adapters, and a clock."""
    secret_mount = Path("/run/secrets")
    config = settings or Settings(_secrets_dir=secret_mount if secret_mount.is_dir() else None)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        """Open shared Java, model and public HTTP clients for the supplied FastAPI app."""
        async with AsyncExitStack() as resources:
            client = await resources.enter_async_context(httpx.AsyncClient(
                base_url=str(config.java_base_url), follow_redirects=False, trust_env=False,
                timeout=httpx.Timeout(config.java_timeout, connect=min(config.java_timeout, 1.0)),
                limits=httpx.Limits(max_connections=30, max_keepalive_connections=12),
                transport=java_transport, event_hooks={"request": [track_java_request]},
            ))
            public_info = None
            if config.public_tools_enabled:
                public_http = await resources.enter_async_context(httpx.AsyncClient(
                    follow_redirects=False, trust_env=True, timeout=httpx.Timeout(4, connect=2.5),
                    limits=httpx.Limits(max_connections=8, max_keepalive_connections=4),
                    headers={"User-Agent": "AUST-AI/2.0 (campus public information)"},
                    transport=public_transport,
                ))
                public_info = PublicInfo(public_http, config.web_search_api_key)
            redis_conversations = None
            saver = None
            redis = None
            if config.redis_url:
                from redis.asyncio import Redis
                redis = Redis.from_url(config.redis_url.get_secret_value(), socket_timeout=2, socket_connect_timeout=2)
                resources.push_async_callback(redis.aclose)
                saver = RedisCheckpoints(redis, config.conversation_ttl)
                redis_conversations = RedisConversations(redis, config.conversation_ttl, config.course_task_ttl)
            budget = ModelBudget(config.llm_daily_calls, redis)
            model = composer
            if model is None and config.llm_provider != "disabled":
                base_url = str(config.llm_base_url or PROVIDER_URLS[config.llm_provider]).rstrip("/") + "/"
                model_http = await resources.enter_async_context(httpx.AsyncClient(
                    base_url=base_url, timeout=config.llm_timeout, follow_redirects=False,
                    limits=httpx.Limits(max_connections=12, max_keepalive_connections=6),
                    transport=model_transport,
                ))
                model = CompatibleComposer(model_http, config, budget)
            image_provider = vision
            vision_url = config.vision_base_url
            vision_model = config.vision_model
            vision_key = config.vision_api_key
            text_url = str(config.llm_base_url or "https://api.deepseek.com").rstrip("/")
            if (config.vision_provider == "auto" and not vision_url and config.llm_provider == "deepseek"
                    and text_url == "https://api.deepseek.com"
                    and config.llm_model in {"deepseek-flash", "deepseek-v4-flash-vision-exp"}):
                from pydantic import SecretStr
                vision_url, vision_model, vision_key = text_url, config.llm_model, SecretStr(config.model_key())
            if vision is None and config.vision_provider != "disabled" and vision_url:
                vision_http = await resources.enter_async_context(httpx.AsyncClient(
                    base_url=str(vision_url).rstrip("/") + "/", timeout=config.vision_timeout,
                    follow_redirects=False, trust_env=False))
                image_provider = CompatibleVision(vision_http, vision_model, vision_key.get_secret_value())
            app.state.agent = AgentRuntime(
                config=config, clock=clock, java=JavaClient(client, config.java_attempts), java_http=client,
                graph=build_graph(), service_graph=build_service_graph(), deepseek_graph=build_deepseek_graph(saver),
                conversations=Conversations(config.conversation_ttl, config.course_task_ttl), redis_conversations=redis_conversations,
                composer=model, vision=image_provider, public_info=public_info, model_budget=budget,
            )
            yield

    app = FastAPI(title="AUST AI Campus Agent", version="2.0.0", lifespan=lifespan)

    @app.get("/health", include_in_schema=False)
    async def health():
        """Report process readiness independently of Java or the optional model."""
        return {"status": "UP"}

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, error: RequestValidationError):
        """Return a traceable 422 for request validation error without recording rejected input."""
        with turn_scope("text", config.llm_turn_calls) as turn:
            result = error_response(turn.request_id, None, "INVALID_REQUEST", "请提交有效的问题及可选会话标识。",
                                    coverage=Coverage(status="NOT_CHECKED"))
            event("agent.turn", stage="validation", result=result.outcome, started=turn.started,
                  http_status=422, model_attempts=0, error_code="INVALID_REQUEST")
            return JSONResponse(result.model_dump(mode="json"), status_code=422,
                                headers={"X-Request-ID": str(turn.request_id)})

    async def deliver(request: Request, response: Response, authorization: str | None,
                      body: ChatRequest | None = None, *, scope=None, image: bytes | None = None) -> ChatResponse:
        """Run the endpoint for body or image stream, apply response headers and record the turn outcome."""
        agent: AgentRuntime = request.app.state.agent
        streaming = scope is not None

        async def disconnected():
            # StreamingResponse owns ASGI disconnect handling for negotiated streams.
            return False if streaming else await request.is_disconnected()

        async def uploaded():
            yield image

        with scope or turn_scope("image" if body is None else "text", config.llm_turn_calls) as turn:
            try:
                if body is None:
                    result = await agent.run_image(uploaded() if image is not None else request.stream(), turn, authorization, disconnected)
                else:
                    result = await agent.run_text(body, turn, authorization, disconnected)
            except ClientDisconnect:
                turn.status = 499
                result = error_response(turn.request_id, None, "CANCELLED", "已取消查询。")
            except asyncio.CancelledError:
                event("agent.turn", stage=turn.route, result="CANCELLED", started=turn.started,
                      model_attempts=turn.model_attempts, campus_write_attempts=turn.campus_write_attempts)
                raise
            await agent.remember(turn)
            if turn.storage_degraded and result.outcome != "ERROR":
                result = result.model_copy(update={"warnings": [*result.warnings,
                    Warning(code="CONVERSATION_STORAGE_DEGRADED", message="会话上下文或草稿暂时无法完整读取或保存。")]})
            response.status_code = turn.status
            response.headers["X-Request-ID"] = str(turn.request_id)
            if turn.no_store:
                response.headers["Cache-Control"] = "no-store"
            event("agent.turn", stage=turn.route, result=result.outcome, started=turn.started,
                  http_status=turn.status, model_attempts=turn.model_attempts, error_code=result.error_code or "",
                  prompt_tokens=turn.prompt_tokens, completion_tokens=turn.completion_tokens,
                  model_usage_reports=turn.model_usage_reports, cached_prompt_tokens=turn.cached_prompt_tokens,
                  model_cache_reports=turn.model_cache_reports,
                  campus_write_attempts=turn.campus_write_attempts, storage_degraded=turn.storage_degraded,
                  warnings=len(result.warnings))
            return result

    def wants_events(request: Request) -> bool:
        return any(entry.strip().lower() == "text/event-stream"
                   for entry in request.headers.get("accept", "").split(","))

    def stream(request: Request, authorization: str | None, body: ChatRequest | None = None,
               *, image: bytes | None = None) -> StreamingResponse:
        request_id = uuid4()

        def frame(kind: str, data: dict) -> str:
            return f"event: {kind}\ndata: {json.dumps(data, ensure_ascii=True, separators=(',', ':'))}\n\n"

        async def events():
            progress = asyncio.Queue()
            reported = set()

            def report(stage):
                if stage not in reported:
                    reported.add(stage)
                    progress.put_nowait(stage)

            report("accepted")
            response = Response()
            scope = turn_scope("image" if body is None else "text", config.llm_turn_calls,
                               request_id=request_id, progress=report)
            task = asyncio.create_task(deliver(request, response, authorization, body, scope=scope, image=image))
            task.add_done_callback(lambda _: progress.put_nowait(None))
            try:
                while True:
                    try:
                        stage = await asyncio.wait_for(progress.get(), timeout=2)
                    except TimeoutError:
                        yield ": keep-alive\n\n"
                        continue
                    if stage is None:
                        break
                    yield frame("status", {"stage": stage})
                result = task.result()
                if result.outcome == "ERROR":
                    yield frame("error", {"code": result.error_code or "REQUEST_FAILED", "message": result.answer})
                else:
                    for idx, paragraph in enumerate(result.answer.split("\n\n")):
                        yield frame("delta", {"text": ("\n\n" if idx else "") + paragraph})
                    for card in result.campus_cards:
                        yield frame("card", card.model_dump(mode="json"))
                yield frame("done", {"status": response.status_code, "response": result.model_dump(mode="json")})
            finally:
                if not task.done():
                    task.cancel()
                await asyncio.gather(task, return_exceptions=True)

        return StreamingResponse(events(), media_type="text/event-stream", headers={
            "Cache-Control": "no-store", "Vary": "Accept", "X-Accel-Buffering": "no", "X-Request-ID": str(request_id),
        })

    @app.post("/api/v1/agent/chat", response_model=ChatResponse,
              responses={404: {"model": ChatResponse}, 422: {"model": ChatResponse},
                         500: {"model": ChatResponse}, 502: {"model": ChatResponse},
                         503: {"model": ChatResponse}, 504: {"model": ChatResponse}})
    async def chat(body: ChatRequest, response: Response, request: Request,
                   authorization: str | None = Header(default=None)) -> ChatResponse | StreamingResponse:
        """Return the Agent response for validated body and the active request, response and authorization."""
        if wants_events(request):
            return stream(request, authorization, body)
        return await deliver(request, response, authorization, body)

    @app.post("/api/v1/agent/chat/image", response_model=ChatResponse)
    async def chat_image(response: Response, request: Request,
                         authorization: str | None = Header(default=None)) -> ChatResponse | StreamingResponse:
        """Return the Agent response for an authorized image stream from request using response metadata."""
        if wants_events(request):
            image = bytearray()
            async for chunk in request.stream():
                if len(image) + len(chunk) > MAX_BODY_BYTES:
                    result = error_response(uuid4(), None, "IMAGE_TOO_LARGE", "图片过大，请压缩或裁剪后重试。")
                    return JSONResponse(result.model_dump(mode="json"), status_code=413)
                image.extend(chunk)
            return stream(request, authorization, image=bytes(image))
        return await deliver(request, response, authorization)

    return app
