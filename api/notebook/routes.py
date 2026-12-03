from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import Callable
from functools import partial
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.routing import APIRoute

from api.notebook.provider import DeepSeekProvider, ProviderError
from api.notebook.schemas import (
    NotebookCreate, NotebookImport, NotebookPatch, NotebookQuestion, NotebookSaveNote, NotebookSearch,
)
from api.notebook.service import NotebookResearch, answer_chunks, build_evidence, suggest_questions
from api.notebook.store import NotebookStore
from api.sse import encode_sse, sse_response
from api.supabase_auth import require_supabase_user
from api.supabase_config import SupabaseConfig
from api.supabase_store import SupabaseStoreError

logger = logging.getLogger(__name__)
INVITE_LIMIT = 4


def invited_users(raw: str, limit_text: str = str(INVITE_LIMIT)) -> frozenset[UUID]:
    try:
        limit = int(limit_text)
        ids = frozenset(UUID(value.strip()) for value in raw.split(",") if value.strip())
    except ValueError as exc:
        raise ValueError("Notebook invitation configuration is invalid") from exc
    if not 1 <= limit <= INVITE_LIMIT or len(ids) > limit:
        raise ValueError("Notebook permits at most four invited Supabase user UUIDs")
    return ids


def configured_provider() -> DeepSeekProvider:
    key = (
        os.getenv("NOTEBOOK_DEEPSEEK_API_KEY", "").strip()
        or os.getenv("DEEPSEEK_API_KEY", "").strip()
        or os.getenv("LLM_API_KEY", "").strip()
    )
    if not key:
        raise HTTPException(503, "Notebook DeepSeek 尚未配置。")
    return DeepSeekProvider(key)


class NotebookRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def translate_store_error(request: Request):
            try:
                return await handler(request)
            except SupabaseStoreError as exc:
                raise HTTPException(503, "笔记本数据服务暂时不可用。") from exc

        return translate_store_error


def create_notebook_router(
    config: SupabaseConfig,
    *,
    provider_factory: Callable = configured_provider,
    store_factory: Callable = NotebookStore,
    auth: Callable = require_supabase_user,
    invites: Callable[[], frozenset[UUID]] | None = None,
    research: NotebookResearch | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/notebooks", route_class=NotebookRoute, tags=["notebooks"])
    research = research or NotebookResearch()

    def access(request: Request) -> NotebookStore:
        user = getattr(request.state, "supabase_user", None) or auth(request, config)
        try:
            users = invites() if invites else invited_users(
                os.getenv("NOTEBOOK_INVITED_USER_IDS", ""), os.getenv("NOTEBOOK_INVITE_LIMIT", str(INVITE_LIMIT)),
            )
        except ValueError as exc:
            raise HTTPException(503, "笔记本邀请配置无效。") from exc
        if len(users) > INVITE_LIMIT:
            raise HTTPException(503, "笔记本邀请配置无效。")
        if user.id not in users:
            raise HTTPException(403, "当前账号未获邀使用笔记本。")
        if not config.service_role_key:
            raise HTTPException(503, "笔记本数据库尚未配置。")
        return store_factory(config, user.id)

    @router.get("/")
    @router.get("", include_in_schema=False)
    def list_books(store: NotebookStore = Depends(access)):
        return {"notebooks": store.list()}

    @router.post("/", status_code=201)
    @router.post("", status_code=201, include_in_schema=False)
    def create_book(payload: NotebookCreate, store: NotebookStore = Depends(access)):
        return {"notebook": store.create(payload.title)}

    @router.get("/{notebook_id}")
    def detail(notebook_id: UUID, store: NotebookStore = Depends(access)):
        return store.detail(str(notebook_id))

    @router.patch("/{notebook_id}")
    def patch(notebook_id: UUID, payload: NotebookPatch, store: NotebookStore = Depends(access)):
        return {"notebook": store.patch(str(notebook_id), payload.model_dump(mode="json", exclude_unset=True))}

    @router.delete("/{notebook_id}", status_code=204)
    def remove_book(notebook_id: UUID, store: NotebookStore = Depends(access)):
        store.remove(str(notebook_id))
        return Response(status_code=204)

    @router.post("/{notebook_id}/sources/search")
    async def search(notebook_id: UUID, payload: NotebookSearch, store: NotebookStore = Depends(access)):
        await asyncio.to_thread(store.book, str(notebook_id))
        return await research.search(store, provider_factory(), payload.query, payload.mode)

    @router.post("/{notebook_id}/sources")
    async def add_sources(notebook_id: UUID, payload: NotebookImport, store: NotebookStore = Depends(access)):
        book = await asyncio.to_thread(store.book, str(notebook_id))
        return {"sources": await research.import_sources(store, provider_factory, str(notebook_id), payload.items, book)}

    @router.get("/{notebook_id}/sources/{source_id}")
    def detail_source(notebook_id: UUID, source_id: UUID, store: NotebookStore = Depends(access)):
        return {"source": store.source(str(notebook_id), str(source_id))}

    @router.delete("/{notebook_id}/sources/{source_id}", status_code=204)
    def remove_source(notebook_id: UUID, source_id: UUID, store: NotebookStore = Depends(access)):
        store.remove(str(notebook_id), str(source_id))
        return Response(status_code=204)

    @router.post("/{notebook_id}/messages/stream")
    async def stream(notebook_id: UUID, payload: NotebookQuestion, store: NotebookStore = Depends(access)):
        notebook = str(notebook_id)
        selected = [str(value) for value in payload.source_ids]
        await asyncio.to_thread(store.book, notebook)
        previous = await asyncio.to_thread(store.lookup, notebook, payload.request_id, payload.query, selected)
        provider = evidence = None
        if previous is None:
            rows = await asyncio.to_thread(store.sources_for_chat, notebook, selected)
            evidence = build_evidence(payload.query, rows)
            provider = provider_factory()

        return notebook_answer_stream(
            begin_chat=partial(store.begin, notebook, payload.request_id, payload.query, selected),
            finish_chat=partial(store.finish, notebook), selected_count=len(selected),
            previous=previous, provider=provider, evidence=evidence, question=payload.query,
        )

    @router.post("/{notebook_id}/notes", status_code=201)
    def save_note(notebook_id: UUID, payload: NotebookSaveNote, store: NotebookStore = Depends(access)):
        return {"note": store.save(str(notebook_id), str(payload.message_id))}

    return router


def notebook_answer_stream(*, begin_chat, finish_chat, selected_count, previous, provider, evidence,
                           include_message_id=False, suggest=None, question: str | None = None):
    queue: asyncio.Queue[str | None] = asyncio.Queue(maxsize=32)

    async def emit(event, **data):
        await queue.put(encode_sse(event, data))

    async def run():
        attempt = None
        cancelled = False
        try:
            message = previous
            if message is None:
                assert evidence is not None and provider is not None
                # Wait for the RPC response even when the client disconnects.
                # Its transaction may have reserved a credit already.
                begin = asyncio.create_task(asyncio.to_thread(
                    begin_chat, evidence.snapshot()))
                try:
                    message = await asyncio.shield(begin)
                except asyncio.CancelledError:
                    with anyio.CancelScope(shield=True):
                        message = await begin
                        if message["status"] == "streaming":
                            attempt = message["attempt_id"]
                    raise
                attempt = message.get("attempt_id") if message["status"] != "completed" else None
                if attempt:
                    progress = {"message_id": message["id"]} if include_message_id else {}
                    await emit("progress", message=f"已整理 {selected_count} 个来源的片段，正在生成回答。", **progress)
                    chunks = []
                    pending = ""
                    async with asyncio.timeout(105):
                        async for text in answer_chunks(provider, evidence):
                            chunks.append(text)
                            safe, pending = evidence.split_delta(pending + text)
                            if safe:
                                await emit("delta", text=evidence.finalize(safe)[0])
                        if pending:
                            await emit("delta", text=pending)
                    content, citations = evidence.finalize("".join(chunks))
                    if not content.strip():
                        raise ProviderError("DeepSeek 没有返回可保存的答案。")
                    with anyio.CancelScope(shield=True):
                        message = await anyio.to_thread.run_sync(finish_chat, attempt, "completed", content, citations)
                        attempt = None
                    if message["status"] != "completed":
                        raise ProviderError("本轮回答未完成，请重试。")
                else:
                    await emit("delta", text=message["content"])
            else:
                await emit("delta", text=message["content"])
            await emit("citations", citations=message.get("citations", []))
            await emit("done", message=NotebookStore.message(message))
            capable = provider is not None and (hasattr(provider, "suggest") or hasattr(provider, "_json"))
            if suggest and capable and (question or message.get("query")):
                try:
                    questions = await asyncio.wait_for(
                        suggest(provider, question or message["query"], message["content"]), 12)
                    if questions:
                        await emit("suggest", questions=questions)
                except (ProviderError, TimeoutError):
                    pass
                except Exception:
                    logger.warning("Notebook follow-up suggestions failed")
        except asyncio.CancelledError:
            cancelled = True
            raise
        except (HTTPException, ProviderError, TimeoutError) as exc:
            if isinstance(exc, HTTPException):
                error = str(exc.detail)
            elif isinstance(exc, TimeoutError):
                error = "回答超时，请缩小问题范围后重试。"
            else:
                error = str(exc)
            if attempt:
                with anyio.CancelScope(shield=True):
                    await settle_failed(attempt, "failed")
                attempt = None
            await emit("error", message=error)
        except Exception:
            logger.warning("Notebook chat failed unexpectedly")
            if attempt:
                with anyio.CancelScope(shield=True):
                    await settle_failed(attempt, "failed")
                attempt = None
            await emit("error", message="回答暂时无法生成，请重试。")
        finally:
            if attempt:
                with anyio.CancelScope(shield=True):
                    await settle_failed(attempt, "cancelled" if cancelled else "failed")
            if not cancelled:
                await queue.put(None)

    async def settle_failed(attempt: str, status: str):
        try:
            await anyio.to_thread.run_sync(finish_chat, attempt, status)
        except Exception:
            # The DB lease allows the next request to recover the hold.
            logger.warning("Notebook could not finalize an interrupted chat attempt")

    return sse_response(queue, asyncio.create_task(run()))
