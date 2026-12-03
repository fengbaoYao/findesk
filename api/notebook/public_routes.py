"""Anonymous notebook reads, Q&A, and discovery with authenticated moderation."""
from __future__ import annotations

import asyncio
import io
import json
import logging
import os
import re
from collections.abc import Callable
from functools import partial
from urllib.parse import urlsplit
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from pypdf.errors import PyPdfError

from api.notebook.provider import MAX_ANSWER, MAX_DOCUMENT, ProviderError, retry_call
from api.notebook.public_store import PublicNotebookStore
from api.notebook.realtime_quote import maybe_fetch_ifind_quotes
from api.notebook.routes import NotebookRoute, configured_provider, notebook_answer_stream
from api.notebook.schemas import (
    NotebookImport, NotebookSearch, NotebookSourceItem, PublicNotebookArtifactCreate,
    PublicNotebookArtifactGenerate, PublicNotebookModeration,
    PublicNotebookNoteCreate, PublicNotebookNoteUpdate, PublicNotebookQuestion, PublicNotebookSuggestions,
)
from api.notebook.service import (
    NotebookResearch, answer_chunks, build_evidence, clean, json_text, normalize_url, suggest_questions,
)
from api.notebook.store import NotebookStore
from api.notebook.studio_generator import generate_studio_artifact, is_valid_artifact_payload
from api.notebook.vector_store import build_vector_evidence, chunk_source
from api.sse import encode_sse, sse_response
from api.supabase_auth import require_supabase_user
from api.supabase_config import SupabaseConfig

logger = logging.getLogger(__name__)
MAX_WEB_SEARCH_SOURCES = 6

PUBLIC_NOTEBOOK_PREFIX = "/api/public-notebook"
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
FILE_EXTENSIONS = {".txt", ".md", ".markdown", ".pdf"}

GUIDE_SYSTEM = """你是研究助理。根据给定的资料正文，用中文输出 JSON：
{"summary": "2-3 句话概括资料的内容、对象与结论", "topics": ["主题词1", "主题词2", "主题词3"]}
主题词不超过 6 个，每个不超过 20 字。只输出 JSON。"""

_JSON_RE = re.compile(r"\{.*\}", re.DOTALL)


def _extract_pdf(data: bytes, gaps: list[str]) -> str:
    from pypdf import PdfReader
    pdf = PdfReader(io.BytesIO(data))
    pages = []
    for number, page in enumerate(pdf.pages[:30], 1):
        text = (page.extract_text() or "").strip()
        if text:
            pages.append(f"第 {number} 页\n{text}")
    if len(pdf.pages) > 30:
        gaps.append(f"仅读取前 30 / {len(pdf.pages)} 页。")
    return "\n\n".join(pages)


def _extract_text(data: bytes, gaps: list[str]) -> str:
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        gaps.append("文件不是 UTF-8 编码，已按 GBK 读取。")
        return data.decode("gbk", errors="replace")


async def _structured_json(provider, system: str, user: dict, *, max_tokens: int = 1200) -> dict:
    """One non-streaming LLM call returning parsed JSON content."""
    from api.notebook.provider import MODEL
    if hasattr(provider, "generate_json"):
        return await provider.generate_json(system, user, max_tokens=max_tokens)
    data = await provider._json("/chat/completions", {
        "model": MODEL,
        "stream": False,
        "thinking": {"type": "disabled"},
        "max_tokens": max_tokens,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": json_text(user)},
        ],
    })
    content = data["choices"][0]["message"]["content"]
    match = _JSON_RE.search(content) if isinstance(content, str) else None
    if not match:
        raise ProviderError("生成结果不是有效的 JSON。")
    parsed = json.loads(match[0])
    if not isinstance(parsed, dict):
        raise ProviderError("生成结果的 JSON 结构无效。")
    return parsed


def enabled() -> bool:
    return os.getenv("PUBLIC_NOTEBOOK_ENABLED", "").strip().lower() in {"1", "true", "yes", "on"}


async def review_suggestion(store, research, provider_factory, key: str, action: str) -> dict:
    if action == "reject":
        return await asyncio.to_thread(store.moderate_suggestion, key, "rejected")

    suggestion = await asyncio.to_thread(store.suggestion, key)
    source = None
    if suggestion["status"] == "pending":
        book = (await asyncio.to_thread(store.detail))["notebook"]
        sources = await research.prepare_sources(
            store, provider_factory, book["id"],
            [NotebookSourceItem(url=suggestion["url"], title=suggestion["title"])], book,
        )
        source = sources[0]
    return await asyncio.to_thread(store.moderate_suggestion, key, "approved", source)


def create_public_notebook_router(
    config: SupabaseConfig,
    *,
    provider_factory: Callable = configured_provider,
    store_factory: Callable = PublicNotebookStore,
    auth: Callable = require_supabase_user,
    research: NotebookResearch | None = None,
) -> APIRouter:
    router = APIRouter(prefix=PUBLIC_NOTEBOOK_PREFIX, route_class=NotebookRoute, tags=["public-notebook"])
    research = research or NotebookResearch(fallback_on_provider_error=True)

    def publication_store() -> PublicNotebookStore:
        if not enabled():
            raise HTTPException(404, "公开笔记本尚未发布。")
        if not config.enabled or not config.service_role_key:
            raise HTTPException(503, "公开笔记本数据库尚未配置。")
        return store_factory(config)

    def require_admin(request: Request) -> None:
        user = auth(request, config)
        try:
            admins = {UUID(value.strip()) for value in os.getenv("PUBLIC_NOTEBOOK_ADMIN_USER_IDS", "").split(",")
                      if value.strip()}
        except ValueError as exc:
            raise HTTPException(503, "公开笔记本管理员配置无效。") from exc
        if user.id not in admins:
            raise HTTPException(403, "当前账号没有公开笔记本管理权限。")

    def admin_store(request: Request) -> PublicNotebookStore:
        store = publication_store()
        require_admin(request)
        return store

    @router.get("")
    @router.get("/", include_in_schema=False)
    def detail(store: PublicNotebookStore = Depends(publication_store)):
        return store.detail()

    @router.get("/sources/{source_id}")
    def source(source_id: UUID, store: PublicNotebookStore = Depends(publication_store)):
        return {"source": store.source(str(source_id))}

    @router.get("/sources/{source_id}/guide")
    async def source_guide(source_id: UUID, store: PublicNotebookStore = Depends(publication_store)):
        row = await asyncio.to_thread(store.source_guide, str(source_id))
        if not row:
            raise HTTPException(404, "找不到该来源。")
        if row["kind"] == "note":
            return {"guide": {"kind": "note", "title": row["title"],
                              "summary": clean(row.get("content"), 400), "topics": []}}
        if row.get("guide"):
            return {"guide": row["guide"]}
        if not clean(row.get("content"), 1):
            raise HTTPException(422, "该来源还没有可读正文。")
        await asyncio.to_thread(store.meter, "generate")
        provider = provider_factory()
        try:
            async with asyncio.timeout(30):
                data = await retry_call(lambda: _structured_json(provider, GUIDE_SYSTEM, {
                    "title": row["title"], "content": clean(row["content"], 8000),
                }, max_tokens=600))
        except (ProviderError, TimeoutError) as exc:
            raise HTTPException(502, "暂时无法生成来源指南，请稍后重试。") from exc
        summary = clean(data.get("summary"), 600)
        topics = [clean(item, 40) for item in data.get("topics", [])
                  if isinstance(item, str) and clean(item, 40)][:6]
        if not summary:
            raise HTTPException(502, "来源指南生成结果不完整，请稍后重试。")
        guide = {"summary": summary, "topics": topics}
        return {"guide": await asyncio.to_thread(store.save_guide, str(source_id), guide)}

    @router.post("/sources/{source_id}/retry")
    async def retry_source(source_id: UUID, store: PublicNotebookStore = Depends(publication_store)):
        row = await asyncio.to_thread(store.source_guide, str(source_id))
        if not row:
            raise HTTPException(404, "找不到该来源。")
        if row["status"] != "unavailable" or row["kind"] not in {"web", "youtube"}:
            raise HTTPException(409, "该来源不需要重试。")
        url = normalize_url(row["url"]) if row["url"].startswith("http") else None
        if url is None:
            raise HTTPException(422, "该来源不是可抓取的链接。")
        book = (await asyncio.to_thread(store.detail))["notebook"]
        sources = await research.prepare_sources(
            store, provider_factory, book["id"],
            [NotebookSourceItem(url=url, title=row["title"])], book,
        )
        stored = await asyncio.to_thread(store.put_sources, book["id"], sources)
        return {"source": stored[0]}

    @router.post("/sources/{source_id}/promote")
    def promote_source(source_id: UUID, store: PublicNotebookStore = Depends(publication_store)):
        return {"source": store.promote_source(str(source_id))}


    @router.post("/import")
    async def import_source(payload: NotebookSourceItem, store: PublicNotebookStore = Depends(publication_store)):
        url = normalize_url(payload.url)
        title = clean(payload.title, 300) or None
        book = (await asyncio.to_thread(store.detail))["notebook"]
        sources = await research.import_sources(
            store, provider_factory, book["id"],
            [NotebookSourceItem(url=url, title=title)], book,
        )
        return {"source": sources[0]}

    @router.post("/import/file")
    async def import_file(file: UploadFile = File(...), title: str | None = None,
                          store: PublicNotebookStore = Depends(publication_store)):
        name = (file.filename or "未命名文件").strip()[:300]
        extension = os.path.splitext(name)[1].lower()
        if extension not in FILE_EXTENSIONS:
            raise HTTPException(422, "目前只支持导入 .pdf、.txt、.md 文件。")
        data = await file.read(MAX_UPLOAD_BYTES + 1)
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, "文件超过 5MB 上限。")
        gaps = []
        try:
            if extension == ".pdf":
                content = await asyncio.to_thread(_extract_pdf, data, gaps)
            else:
                content = _extract_text(data, gaps)
        except (PyPdfError, ValueError, UnicodeError) as exc:
            raise HTTPException(422, "无法读取该文件的内容。") from exc
        content = clean(content, MAX_DOCUMENT + 1)
        if len(content) > MAX_DOCUMENT:
            content = content[:MAX_DOCUMENT]
            gaps.append(f"仅保存正文前 {MAX_DOCUMENT} 字。")
        if not content:
            raise HTTPException(422, "文件没有可读正文。")
        await asyncio.to_thread(store.meter, "import")
        book = (await asyncio.to_thread(store.detail))["notebook"]
        if book["source_count"] >= 50:
            raise HTTPException(409, "本地数据最多保存 50 个来源。")
        display_title = clean(title, 300) or name
        source = await asyncio.to_thread(store.put_file_source, display_title, content, None)
        if gaps:
            source = {**source, "gaps": gaps}
        return {"source": source}

    @router.post("/import/text")
    def import_text(payload: PublicNotebookNoteCreate, store: PublicNotebookStore = Depends(publication_store)):
        note = store.create_note(payload.title, payload.content, payload.session_id)
        return {"note": note}
    @router.post("/discover")
    async def discover(payload: NotebookSearch, store: PublicNotebookStore = Depends(publication_store)):
        return await research.search(store, provider_factory(), payload.query, payload.mode)

    @router.post("/suggestions")
    def suggest(payload: PublicNotebookSuggestions, store: PublicNotebookStore = Depends(publication_store)):
        items = {}
        for item in payload.items:
            try:
                url = normalize_url(item.url)
            except (ValueError, UnicodeError) as exc:
                raise HTTPException(422, "请输入公网 HTTP 或 HTTPS 链接。") from exc
            items.setdefault(url, {"url": url, "title": clean(item.title, 300) or None})
        return {"submitted": store.submit_suggestions(list(items.values()))}

    @router.post("/messages/stream")
    async def stream(payload: PublicNotebookQuestion, store: PublicNotebookStore = Depends(publication_store)):
        selection = [str(source_id) for source_id in payload.source_ids] or None
        if payload.web_search:
            previous = await asyncio.to_thread(
                store.lookup, payload.request_id, payload.query, None, ignore_selection=True,
            )
            if previous is not None:
                return notebook_answer_stream(
                    begin_chat=None, finish_chat=store.finish, selected_count=len(previous.get("source_ids") or []),
                    previous=previous, provider=provider_factory(), evidence=None, include_message_id=True,
                    suggest=suggest_questions, question=payload.query,
                )
            return _web_search_answer_stream(
                store=store,
                provider=provider_factory(),
                query=payload.query,
                request_id=payload.request_id,
                local_selection=selection or [],
            )

        lookup = partial(store.lookup, payload.request_id, payload.query, selection)
        previous = await asyncio.to_thread(lookup)
        provider = evidence = None
        selected_count = 0
        begin_chat = None
        if previous is None:
            try:
                rows = await asyncio.to_thread(store.sources_for_chat, selection)
                evidence = build_evidence(payload.query, rows)
            except HTTPException as exc:
                if exc.status_code != 422:
                    raise
                # The same request may have completed since the first lookup.
                previous = await asyncio.to_thread(lookup)
                if previous is None:
                    raise
        if previous is None:
            selected = [row["id"] for row in rows]
            versions = [{"source_id": row["id"], "source_version": row["version"]} for row in rows]
            selected_count = len(selected)
            provider = provider_factory()
            begin = partial(store.begin, payload.request_id, payload.query, selected, versions,
                            explicit=selection is not None)
            if selection is None:
                begin_chat = lambda _evidence: begin()
            else:
                # Resolve locked conflicts before sending the SSE response headers.
                admission = asyncio.create_task(asyncio.to_thread(begin))
                try:
                    reserved = await asyncio.shield(admission)
                except asyncio.CancelledError:
                    with anyio.CancelScope(shield=True):
                        reserved = await admission
                        if reserved["status"] == "streaming":
                            await asyncio.to_thread(store.finish, reserved["attempt_id"], "cancelled")
                    raise
                if reserved["status"] == "completed":
                    previous = reserved
                else:
                    begin_chat = lambda _evidence: reserved
        return notebook_answer_stream(
            begin_chat=begin_chat, finish_chat=store.finish, selected_count=selected_count,
            previous=previous, provider=provider, evidence=evidence, include_message_id=True,
            suggest=suggest_questions, question=payload.query,
        )


    @router.post("/notes")
    def create_note(payload: PublicNotebookNoteCreate, store: PublicNotebookStore = Depends(publication_store)):
        return {"note": store.create_note(payload.title, payload.content, payload.session_id)}

    @router.patch("/notes/{note_id}")
    def update_note(note_id: UUID, payload: PublicNotebookNoteUpdate, store: PublicNotebookStore = Depends(publication_store)):
        note = store.update_note(str(note_id), payload.title, payload.content)
        if note is None:
            raise HTTPException(404, "未找到笔记。")
        return {"note": note}

    @router.delete("/notes/{note_id}")
    def delete_note(note_id: UUID, store: PublicNotebookStore = Depends(publication_store)):
        store.delete_note(str(note_id))
        return Response(status_code=204)

    @router.get("/artifacts")
    def list_artifacts(store: PublicNotebookStore = Depends(publication_store)):
        return {"artifacts": store.list_artifacts()}

    @router.post("/artifacts")
    def save_artifact(payload: PublicNotebookArtifactCreate, store: PublicNotebookStore = Depends(publication_store)):
        return {"artifact": store.save_artifact(
            str(payload.turn_id), payload.format, payload.title, payload.content,
            str(payload.session_id) if payload.session_id else None)}

    @router.post("/artifacts/generate")
    async def generate_artifact(payload: PublicNotebookArtifactGenerate,
                                store: PublicNotebookStore = Depends(publication_store)):
        existing = await asyncio.to_thread(store.artifact_for, str(payload.turn_id), payload.format)
        if existing and not payload.force and is_valid_artifact_payload(payload.format, existing.get("content")):
            return {"artifact": existing}
        turn = await asyncio.to_thread(store.round_answer, str(payload.turn_id))
        if not turn or turn["status"] != "completed" or not clean(turn.get("content"), 1):
            raise HTTPException(422, "该轮回答尚未完成，无法生成产物。")
        await asyncio.to_thread(store.meter, "generate")
        provider = provider_factory()
        title, content = await generate_studio_artifact(provider, turn, payload.format, _structured_json)
        artifact = await asyncio.to_thread(
            store.save_artifact, str(payload.turn_id), payload.format, title, content,
            str(payload.session_id) if payload.session_id else None)
        return {"artifact": artifact}

    @router.get("/usage")
    def usage(store: PublicNotebookStore = Depends(publication_store)):
        return store.usage()

    @router.get("/admin")
    def admin(request: Request):
        if not enabled() or not config.enabled or not config.service_role_key:
            return {"authorized": False}
        try:
            require_admin(request)
        except HTTPException as exc:
            if exc.status_code in {401, 403}:
                return {"authorized": False}
            raise
        return {"authorized": True}

    @router.get("/admin/suggestions")
    def pending_suggestions(store: PublicNotebookStore = Depends(admin_store)):
        return {"suggestions": store.pending_suggestions()}

    @router.post("/admin/suggestions/{suggestion_id}")
    async def moderate_suggestion(suggestion_id: UUID, payload: PublicNotebookModeration,
                                  store: PublicNotebookStore = Depends(admin_store)):
        return await review_suggestion(store, research, provider_factory, str(suggestion_id), payload.action)

    @router.post("/admin/sources")
    async def add_sources(payload: NotebookImport, store: PublicNotebookStore = Depends(admin_store)):
        detail = await asyncio.to_thread(store.detail)
        book = detail["notebook"]
        return {"sources": await research.import_sources(store, provider_factory, book["id"], payload.items, book)}

    @router.delete("/admin/sources/{source_id}", status_code=204)
    def remove_source(source_id: UUID, store: PublicNotebookStore = Depends(admin_store)):
        store.remove_source(str(source_id))
        return Response(status_code=204)

    @router.delete("/admin/messages/{message_id}", status_code=204)
    def remove_round(message_id: UUID, store: PublicNotebookStore = Depends(admin_store)):
        store.remove_round(str(message_id))
        return Response(status_code=204)

    return router


async def _split_intents(store: PublicNotebookStore, provider, query: str) -> list[str]:
    """Decompose a user question into 2-3 complementary search queries."""
    fallback = [clean(query, 128)]
    if not hasattr(provider, "plan"):
        return fallback
    try:
        async with asyncio.timeout(12):
            await asyncio.to_thread(store.meter, "plan")
            planned = await retry_call(lambda: provider.plan(query))
        deduped = list(dict.fromkeys(clean(q, 128) for q in planned if clean(q, 128)))
        return deduped[:3] or fallback
    except HTTPException:
        raise
    except (ProviderError, TimeoutError, Exception):
        return fallback


def _build_web_source_payload(item: dict, url: str) -> dict | None:
    """Convert one DeepSeek Search result into a persistable web source payload."""
    content = clean(item.get("content"), MAX_DOCUMENT)
    summary = clean(item.get("summary"), 4000)
    snippet = clean(item.get("snippet"), 600)
    gaps: list[str] = []
    if len(content) >= 120:
        body = content
        status = "ready"
    elif summary:
        body = f"{summary}\n\n{content}".strip()[:MAX_DOCUMENT]
        status = "partial"
        gaps.append("网页正文较短，已结合搜索长摘要建立向量索引。")
    elif snippet:
        body = snippet
        status = "partial"
        gaps.append("网页仅返回搜索摘要。")
    else:
        return None

    host = urlsplit(url).hostname or ""
    title = clean(item.get("title"), 300) or clean(item.get("site_name"), 120) or host or url
    excerpt = snippet[:320] if snippet else body[:320]
    rerank = item.get("rerank_score")
    score = float(rerank) if isinstance(rerank, (int, float)) else 0.0
    return {
        "url": url,
        "title": title,
        "status": status,
        "content": body[:MAX_DOCUMENT],
        "excerpt": excerpt,
        "gaps": gaps,
        "locations": [],
        "site_name": clean(item.get("site_name"), 120) or host,
        "site_icon": clean(item.get("site_icon"), 512),
        "published_at": clean(item.get("date"), 40),
        "rerank_score": round(score, 4),
    }


async def _collect_web_candidates(
    store: PublicNotebookStore,
    provider,
    sub_queries: list[str],
    ori_question: str,
) -> tuple[list[dict], Exception | None]:
    """Run DeepSeek Search across split queries in parallel and return ranked web payloads."""
    async def run_one(sub_q: str):
        await asyncio.to_thread(store.meter, "search")
        async with asyncio.timeout(20):
            return await retry_call(lambda: provider.search(
                sub_q, ori_question=ori_question, need_content=True, count=5,
            ))

    results = await asyncio.gather(*(run_one(q) for q in sub_queries), return_exceptions=True)
    merged: dict[str, tuple[float, int, dict]] = {}
    first_error: Exception | None = None

    for res in results:
        if isinstance(res, Exception):
            if first_error is None:
                first_error = res
            continue
        for item in res:
            if not isinstance(item, dict):
                continue
            try:
                url = normalize_url(item.get("url") or "")
            except (ValueError, UnicodeError, AttributeError):
                continue
            payload = _build_web_source_payload(item, url)
            if payload is None:
                continue
            authority = item.get("authority") if isinstance(item.get("authority"), int) else -1
            score = payload["rerank_score"]
            if url not in merged or (score, authority) > (merged[url][0], merged[url][1]):
                merged[url] = (score, authority, payload)

    ranked = sorted(merged.values(), key=lambda x: (x[0], x[1], len(x[2]["content"])), reverse=True)
    return [entry[2] for entry in ranked[:MAX_WEB_SEARCH_SOURCES]], (None if ranked else first_error)


def _ensure_chunk_index(
    store: PublicNotebookStore,
    sources: list[dict],
    existing_chunks: dict[str, list[dict]],
) -> set[str]:
    """Ensure every source has vector chunks persisted; return set of source IDs that hit cache."""
    cached_ids: set[str] = set()
    for src in sources:
        sid = src["id"]
        if existing_chunks.get(sid):
            cached_ids.add(sid)
            continue
        chunks = chunk_source(src)
        if chunks:
            store.save_chunks(sid, int(src.get("version", 1)), chunks)
            existing_chunks[sid] = chunks
    return cached_ids


def _web_search_answer_stream(
    *,
    store: PublicNotebookStore,
    provider,
    query: str,
    request_id: str,
    local_selection: list[str],
):
    queue: asyncio.Queue[str | None] = asyncio.Queue(maxsize=64)

    async def emit(event: str, **data):
        await queue.put(encode_sse(event, data))

    async def run():
        attempt = None
        cancelled = False
        try:
            await emit("progress", message="正在拆解提问意图…")
            sub_queries = await _split_intents(store, provider, query)
            await emit(
                "intent",
                queries=sub_queries,
                message=f"已拆解 {len(sub_queries)} 个检索方向，正在全网检索…",
            )

            web_task = asyncio.create_task(
                _collect_web_candidates(store, provider, sub_queries, clean(query, 128))
            )
            local_task = asyncio.create_task(
                asyncio.to_thread(store.sources_by_ids, local_selection)
            )
            (web_payloads, search_error), local_rows = await asyncio.gather(web_task, local_task)

            ifind_payloads: list[dict] = []
            try:
                ifind_payloads = await maybe_fetch_ifind_quotes(
                    query=query,
                    existing_sources=[*web_payloads, *local_rows],
                    emit_progress=lambda msg: emit("progress", message=msg),
                )
            except Exception:
                logger.warning("iFinD real-time quote fallback failed; continuing with retrieved sources", exc_info=True)
            if ifind_payloads:
                web_payloads = [*ifind_payloads, *web_payloads]

            stored_web: list[dict] = []
            if web_payloads:
                stored_web = await asyncio.to_thread(store.upsert_web_sources, web_payloads)

            combined_by_id: dict[str, dict] = {}
            for src in stored_web:
                combined_by_id[src["id"]] = src
            for src in local_rows:
                combined_by_id.setdefault(src["id"], src)
            combined_sources = list(combined_by_id.values())

            if not combined_sources:
                if isinstance(search_error, HTTPException):
                    raise search_error
                if isinstance(search_error, ProviderError):
                    raise search_error
                raise HTTPException(422, "本次全网搜索未找到可用资料，也没有已选本地数据。")

            existing_chunks = await asyncio.to_thread(
                store.get_chunks, [src["id"] for src in combined_sources]
            )
            cached_ids = await asyncio.to_thread(
                _ensure_chunk_index, store, combined_sources, existing_chunks
            )

            for web_src in stored_web:
                summary = NotebookStore._imported_source(web_src)
                summary["origin"] = web_src.get("origin", "web")
                summary["cached"] = web_src["id"] in cached_ids
                await emit("source", source=summary)

            evidence, token_saved = build_vector_evidence(
                query, sub_queries, combined_sources, existing_chunks
            )
            used_ids = [src["id"] for src in combined_sources]
            web_ids = [src["id"] for src in stored_web]

            begin = asyncio.create_task(asyncio.to_thread(
                store.begin,
                request_id,
                query,
                used_ids,
                evidence.snapshot(),
                explicit=bool(local_selection),
                search_queries=sub_queries,
                search_source_ids=web_ids,
                token_saved=token_saved,
            ))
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
                ifind_suffix = "（含同花顺实时行情）" if ifind_payloads else ""
                progress_msg = (
                    f"已收集 {len(stored_web)} 份网页来源与 {len(local_rows)} 份补充资料{ifind_suffix}，正在提炼证据并生成回答…"
                    if local_rows
                    else f"已检索 {len(stored_web)} 份网页来源{ifind_suffix}，正在对比原文生成回答…"
                )
                await emit(
                    "progress",
                    message=progress_msg,
                    message_id=message["id"],
                )
                chunks: list[str] = []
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
                    message = await anyio.to_thread.run_sync(
                        store.finish, attempt, "completed", content, citations
                    )
                    attempt = None
                if message["status"] != "completed":
                    raise ProviderError("本轮回答未完成，请重试。")
            else:
                await emit("delta", text=message["content"])

            await emit("citations", citations=message.get("citations", []))
            await emit("done", message=NotebookStore.message(message))
            if hasattr(provider, "suggest") or hasattr(provider, "_json"):
                try:
                    questions = await asyncio.wait_for(
                        suggest_questions(provider, query, message["content"]), 12
                    )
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
                error = "联网搜索或回答超时，请缩小问题范围后重试。"
            else:
                error = str(exc)
            if attempt:
                with anyio.CancelScope(shield=True):
                    await _settle_failed(store, attempt, "failed")
                attempt = None
            await emit("error", message=error)
        except Exception:
            logger.exception("Public notebook web search stream failed unexpectedly")
            if attempt:
                with anyio.CancelScope(shield=True):
                    await _settle_failed(store, attempt, "failed")
                attempt = None
            await emit("error", message="联网检索或回答暂时无法完成，请重试。")
        finally:
            if attempt:
                with anyio.CancelScope(shield=True):
                    await _settle_failed(store, attempt, "cancelled" if cancelled else "failed")
            if not cancelled:
                await queue.put(None)

    return sse_response(queue, asyncio.create_task(run()))


async def _settle_failed(store: PublicNotebookStore, attempt: str, status: str):
    try:
        await anyio.to_thread.run_sync(store.finish, attempt, status)
    except Exception:
        logger.warning("Notebook could not finalize an interrupted web-search chat attempt")

