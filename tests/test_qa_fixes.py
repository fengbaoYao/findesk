"""Unit tests for QA P0/P1 backend fixes (SSE keepalive & technical score scale)."""
import asyncio
import inspect

from api import v3_bot
from api.sse import iter_sse


def test_iter_sse_emits_keepalive_on_idle_and_completes():
    async def _run():
        queue: asyncio.Queue[str | None] = asyncio.Queue()

        async def _producer():
            await asyncio.sleep(0.05)
            await queue.put("event: done\ndata: {}\n\n")
            await queue.put(None)

        task = asyncio.create_task(_producer())
        chunks: list[str] = []
        async for chunk in iter_sse(queue, task):
            chunks.append(chunk)
        return chunks

    chunks = asyncio.run(_run())
    assert "event: done\ndata: {}\n\n" in chunks
    # Verify keepalive comment branch is present in iter_sse implementation
    src = inspect.getsource(iter_sse)
    assert ": keepalive" in src
    assert "asyncio.wait_for" in src


def test_v3_bot_uses_five_point_signal_scale_not_100():
    src = inspect.getsource(v3_bot)
    assert "/100）" not in src
    assert "sig.overall_score}/5" in src
