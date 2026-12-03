import json
import logging
from collections.abc import AsyncGenerator

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from api.deep_research.clients.deepseek_tools import DeepSeekAuthError, DeepSeekToolsClient
from api.deep_research.config import Settings, get_settings
from api.deep_research.engine.research_engine import ResearchEngine
from api.deep_research.schemas import ResearchRequest

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["research"])


def _sse_line(event: dict) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"


@router.get("/deep-research/health")
async def health() -> dict:
    settings = get_settings()
    return {
        "status": "ok",
        "model": settings.deepseek_model,
        "api_key_configured": settings.is_api_key_configured,
    }


@router.post("/research/stream")
async def research_stream(payload: ResearchRequest, request: Request) -> StreamingResponse:
    settings: Settings = getattr(request.app.state, "settings", None) or get_settings()

    async def event_generator() -> AsyncGenerator[str, None]:
        if not settings.is_api_key_configured:
            yield _sse_line(
                {
                    "type": "error",
                    "data": {
                        "message": "未检测到有效的 DEEPSEEK_API_KEY，请在 .env 文件中配置后重启后端服务。"
                    },
                }
            )
            return

        llm_client = request.app.state.llm_client
        tools_client: DeepSeekToolsClient = request.app.state.tools_client
        engine = ResearchEngine(
            llm_client=llm_client,
            tools_client=tools_client,
            settings=settings,
        )

        try:
            async for event in engine.run(
                payload.query,
                watchlist_symbols=payload.watchlist_symbols,
                portfolio_note=payload.portfolio_note,
            ):
                if await request.is_disconnected():
                    logger.info("Client disconnected, stopping research stream.")
                    break
                yield _sse_line(event)
        except DeepSeekAuthError as exc:
            logger.error("DeepSeek auth error: %s", exc)
            yield _sse_line({"type": "error", "data": {"message": str(exc)}})
        except Exception as exc:
            logger.exception("Unexpected error during research stream")
            yield _sse_line(
                {
                    "type": "error",
                    "data": {"message": f"研究流程执行异常：{exc}"},
                }
            )

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
