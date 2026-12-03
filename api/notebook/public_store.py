"""PostgREST access to the independently published notebook."""
from __future__ import annotations

from fastapi import HTTPException

from api.notebook.store import (
    BOOK_FIELDS, ERRORS, MESSAGE_FIELDS, SOURCE_SELECT, NotebookStore, notebook_service_client, visible,
)
from api.supabase_config import SupabaseConfig
from api.supabase_store import SupabaseStoreError

SOURCE = "fb_public_notebook_sources"
ROUND = "fb_public_notebook_rounds"
SUGGESTION = "fb_public_notebook_suggestions"
SUGGESTION_FIELDS = "id,url,title,status"
CHAT_LIMIT = 30
FETCH_LIMIT = 40
DISCOVERY_LIMITS = {"search": 150, "plan": 60, "generate": 80, "import": 20}
SUGGESTION_ERRORS = {
    "PUBLIC_NOTEBOOK_SUGGESTION_LIMIT": (409, "待审核来源已满，请稍后再提交。"),
    "PUBLIC_NOTEBOOK_SUGGESTION_NOT_FOUND": (404, "未找到建议来源。"),
    "PUBLIC_NOTEBOOK_SUGGESTION_CONFLICT": (409, "该来源建议已审核。"),
    "PUBLIC_NOTEBOOK_SUGGESTION_FETCH_FAILED": (502, "无法抓取建议来源的正文，请稍后重试。"),
}


class PublicNotebookStore:
    def __init__(self, config: SupabaseConfig):
        self.client = notebook_service_client(config)

    def _rpc(self, name: str, **fields) -> list[dict]:
        try:
            return self.client.rpc(f"fb_public_notebook_{name}", fields)
        except SupabaseStoreError as exc:
            if "PUBLIC_NOTEBOOK_CHAT_LIMIT" in str(exc):
                raise HTTPException(429, "今日公开问答额度已用完。") from exc
            for code, (status, message) in (ERRORS | SUGGESTION_ERRORS).items():
                if code in str(exc):
                    raise HTTPException(status, message) from exc
            raise

    def detail(self) -> dict:
        rows = self._rpc("detail")
        if not rows:
            raise HTTPException(*ERRORS["NOTEBOOK_NOT_FOUND"])
        row = rows[0]
        messages = []
        for turn in row["rounds"]:
            messages.append({"id": turn["question_id"], "role": "user", "content": turn["query"]})
            messages.append(NotebookStore.message(turn))
        return {"notebook": visible(row["notebook"], BOOK_FIELDS), "messages": messages,
                "sources": [NotebookStore._imported_source(source) for source in row["sources"]], "notes": []}

    def source(self, source_id: str) -> dict:
        rows = self.client.select(
            SOURCE,
            filters={"id": source_id},
            select=SOURCE_SELECT + ",content,origin,site_name,site_icon,published_at,rerank_score",
            limit=1,
        )
        if not rows:
            raise HTTPException(*ERRORS["NOTEBOOK_SOURCE_NOT_FOUND"])
        return rows[0]

    def source_for_url(self, _notebook: str, url: str) -> dict | None:
        rows = self.client.select(SOURCE, filters={"url": url}, select=SOURCE_SELECT, limit=1)
        return rows[0] if rows else None

    def put_sources(self, _notebook: str, sources: list[dict]) -> list[dict]:
        return [NotebookStore._imported_source(row) for row in self._rpc("put_sources", p_sources=sources)]

    def upsert_web_sources(self, sources: list[dict]) -> list[dict]:
        if not sources:
            return []
        return self._rpc("upsert_web_sources", p_sources=sources)

    def promote_source(self, source_id: str) -> dict:
        rows = self._rpc("promote_source", p_source=source_id)
        return NotebookStore._imported_source(rows[0])

    def save_chunks(self, source_id: str, version: int, chunks: list[dict]) -> None:
        if not chunks:
            return
        self._rpc("save_chunks", p_source=source_id, p_version=version, p_chunks=chunks)

    def get_chunks(self, source_ids: list[str] | None = None) -> dict[str, list[dict]]:
        rows = self._rpc("get_chunks", p_sources=source_ids) if source_ids is not None else self._rpc("get_chunks")
        grouped: dict[str, list[dict]] = {}
        for row in rows:
            grouped.setdefault(row["source_id"], []).append(row)
        return grouped

    def sources_by_ids(self, source_ids: list[str]) -> list[dict]:
        if not source_ids:
            return []
        rows = self.client.request("GET", SOURCE, params={
            "id": f"in.({','.join(source_ids)})",
            "status": "in.(ready,partial)",
            "select": SOURCE_SELECT + ",content,locations,origin,site_name,site_icon,published_at,rerank_score",
            "order": "id.asc",
        })
        return [row for row in rows if row.get("content")]

    def meter(self, kind: str) -> None:
        if kind == "fetch":
            limit, message = FETCH_LIMIT, "今日公开笔记本导入额度已用完。"
        elif kind in {"generate", "import"}:
            limit, message = DISCOVERY_LIMITS[kind], "今日公开笔记本生成或导入额度已用完。"
        else:
            limit, message = DISCOVERY_LIMITS[kind], "今日公开笔记本搜索额度已用完。"
        if not self._rpc("meter", p_kind=kind, p_limit=limit)[0]["allowed"]:
            raise HTTPException(429, message)

    def submit_suggestions(self, items: list[dict]) -> int:
        return self._rpc("submit_suggestions", p_items=items)[0]["submitted"]

    def pending_suggestions(self) -> list[dict]:
        return self.client.request("GET", SUGGESTION, params={
            "status": "eq.pending", "select": SUGGESTION_FIELDS, "order": "created_at.asc,id.asc",
        })

    def suggestion(self, suggestion_id: str) -> dict:
        rows = self.client.select(SUGGESTION, filters={"id": suggestion_id}, select=SUGGESTION_FIELDS, limit=1)
        if not rows:
            raise HTTPException(*SUGGESTION_ERRORS["PUBLIC_NOTEBOOK_SUGGESTION_NOT_FOUND"])
        return rows[0]

    def moderate_suggestion(self, suggestion_id: str, status: str, source: dict | None = None) -> dict:
        return self._rpc("moderate_suggestion", p_id=suggestion_id, p_status=status, p_source=source)[0]

    def sources_for_chat(self, selection: list[str] | None) -> list[dict]:
        params = {"status": "in.(ready,partial)", "select": SOURCE_SELECT + ",content,locations", "order": "id.asc"}
        if selection is not None:
            params["id"] = f"in.({','.join(selection)})"
        rows = self.client.request("GET", SOURCE, params=params)
        available = [row for row in rows if row["content"]]
        if selection is not None and set(selection) != {row["id"] for row in available}:
            raise HTTPException(*ERRORS["NOTEBOOK_INVALID_SOURCES"])
        if not available:
            raise HTTPException(422, "公开笔记本还没有可用于问答的来源正文。")
        return available

    def lookup(self, request_id: str, query: str, selection: list[str] | None, *, ignore_selection: bool = False) -> dict | None:
        rows = self.client.select(ROUND, filters={"request_id": request_id},
                                  select=MESSAGE_FIELDS + ",query,source_ids,search_queries,search_source_ids,token_saved", limit=1)
        if not rows:
            return None
        row = rows[0]
        if row["query"] != query or (not ignore_selection and selection is not None and set(selection) != set(row["source_ids"])):
            raise HTTPException(*ERRORS["NOTEBOOK_REQUEST_CONFLICT"])
        return row if row["status"] == "completed" else None

    def begin(
        self,
        request_id: str,
        query: str,
        source_ids: list[str],
        evidence: list[dict],
        *,
        explicit: bool,
        search_queries: list[str] | None = None,
        search_source_ids: list[str] | None = None,
        token_saved: int = 0,
    ) -> dict:
        kwargs: dict = {
            "p_request": request_id,
            "p_query": query,
            "p_sources": source_ids,
            "p_evidence": evidence,
            "p_limit": CHAT_LIMIT,
            "p_explicit": explicit,
        }
        if search_queries or search_source_ids or token_saved:
            kwargs["p_search_queries"] = search_queries or []
            kwargs["p_search_source_ids"] = search_source_ids or []
            kwargs["p_token_saved"] = int(token_saved)
        return self._rpc("begin_chat", **kwargs)[0]

    def finish(self, attempt: str, status: str, content: str = "", citations: list | None = None) -> dict:
        return self._rpc("finish_chat", p_attempt=attempt, p_status=status,
                         p_content=content, p_citations=citations or [])[0]

    def remove_source(self, source_id: str) -> None:
        self._rpc("remove_source", p_source=source_id)

    def remove_round(self, message_id: str) -> None:
        self._rpc("remove_round", p_message=message_id)

    # ── Notes (kind='note' sources) ────────────────────────────────────────
    def create_note(self, title: str, content: str, session_id=None) -> dict:
        rows = self._rpc("create_note", p_title=title, p_content=content, p_session=str(session_id) if session_id else None)
        return NotebookStore._imported_source(rows[0])

    def update_note(self, note_id: str, title: str | None = None, content: str | None = None) -> dict | None:
        fields = {"p_id": note_id}
        if title is not None:
            fields["p_title"] = title
        if content is not None:
            fields["p_content"] = content
        rows = self._rpc("update_note", **fields)
        return NotebookStore._imported_source(rows[0]) if rows else None

    def delete_note(self, note_id: str) -> None:
        self._rpc("delete_note", p_id=note_id)

    # ── Artifacts (shared Studio output) ───────────────────────────────────
    def save_artifact(self, turn_id: str, fmt: str, title: str, content: dict, session_id: str | None = None) -> dict:
        rows = self._rpc("save_artifact", p_turn_id=turn_id, p_format=fmt, p_title=title,
                         p_content=content, p_session=session_id)
        return rows[0]

    def list_artifacts(self) -> list[dict]:
        return self.client.request("GET", "rpc/fb_public_notebook_list_artifacts", params={})

    def artifact_for(self, turn_id: str, fmt: str) -> dict | None:
        rows = self.client.select("fb_public_notebook_artifacts",
                                  filters={"turn_id": turn_id, "format": fmt},
                                  select="id,turn_id,format,title,content,created_at", limit=1)
        return rows[0] if rows else None

    def round_answer(self, turn_id: str) -> dict | None:
        rows = self.client.select(ROUND, filters={"id": turn_id}, select="id,query,content,citations,status", limit=1)
        return rows[0] if rows else None

    # ── Source guides, file sources, retry, usage ──────────────────────────
    def source_guide(self, source_id: str) -> dict | None:
        rows = self.client.select(SOURCE, filters={"id": source_id},
                                  select="id,title,url,kind,status,content,guide", limit=1)
        return rows[0] if rows else None

    def save_guide(self, source_id: str, guide: dict) -> dict:
        rows = self._rpc("save_guide", p_source=source_id, p_guide=guide)
        return rows[0]["guide"] if rows else guide

    def put_file_source(self, title: str, content: str, session_id: str | None) -> dict:
        rows = self._rpc("put_file_source", p_title=title, p_content=content, p_session=session_id)
        return NotebookStore._imported_source(rows[0])

    def usage(self) -> dict:
        rows = self.client.request("GET", "rpc/fb_public_notebook_usage_today", params={})
        row = rows[0] if rows else {}
        return {"chat_used": row.get("chat", 0), "chat_limit": CHAT_LIMIT,
                "fetch_used": row.get("fetch", 0), "fetch_limit": FETCH_LIMIT}
