"""Owner-scoped PostgREST access. All RPCs also take an explicit owner."""
from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from fastapi import HTTPException

from api.supabase_config import SupabaseConfig
from api.supabase_store import SupabaseRestClient, SupabaseStoreError

BOOK = "fb_notebooks"
SOURCE = "fb_notebook_sources"
MESSAGE = "fb_notebook_messages"
NOTE = "fb_notebook_notes"
BOOK_FIELDS = "id,title,description,status,source_count,vector_chunk_count,updated_at,selected_source_ids"
SOURCE_FIELDS = "id,title,url,status,excerpt,gaps,fetched_at,version,kind,origin,site_name,site_icon,published_at,rerank_score"
SOURCE_SELECT = "id,title,url,status,excerpt,gaps,fetched_at:updated_at,version,kind"
MESSAGE_FIELDS = "id,role,content,citations,status"
NOTE_FIELDS = "id,title,content,citations,message_id"


def visible(row: dict, fields: str) -> dict:
    return {key: row[key] for key in fields.split(",") if key in row and row[key] is not None}


ERRORS = {
    "NOTEBOOK_NOT_FOUND": (404, "找不到该笔记本。"),
    "NOTEBOOK_SOURCE_NOT_FOUND": (404, "找不到该来源。"),
    "NOTEBOOK_MESSAGE_NOT_FOUND": (404, "找不到已完成的回答。"),
    "NOTEBOOK_BUSY": (409, "已有回答正在生成，请稍后再试。"),
    "NOTEBOOK_REQUEST_CONFLICT": (409, "该请求编号已用于另一轮问答。"),
    "NOTEBOOK_SOURCE_LIMIT": (409, "每个笔记本最多保存 12 个来源。"),
    "NOTEBOOK_INVALID_SOURCES": (422, "选源已变更或没有可用正文，请重新选择。"),
    "INSUFFICIENT_CREDITS": (402, "Credit 余额不足，请充值后继续。"),
}


def notebook_service_client(config: SupabaseConfig) -> SupabaseRestClient:
    # Supabase's new secret keys are sent via apikey only.
    key = config.service_role_key
    client_type = _SecretClient if key.startswith("sb_secret_") else SupabaseRestClient
    return client_type(replace(config, anon_key=key), key)


class NotebookStore:
    def __init__(self, config: SupabaseConfig, owner: UUID):
        self.client = notebook_service_client(config)
        self.owner = str(owner)

    def _filters(self, **fields: Any) -> dict:
        return {"owner_id": self.owner, **fields}

    def _rpc(self, name: str, **fields: Any) -> list[dict]:
        try:
            return self.client.rpc(f"fb_notebook_{name}", {"p_owner": self.owner, **fields})
        except SupabaseStoreError as exc:
            for code, (status, message) in ERRORS.items():
                if code in str(exc):
                    raise HTTPException(status, message) from exc
            raise HTTPException(503, "笔记本数据服务暂时不可用。") from exc

    def list(self) -> list[dict]:
        rows = self.client.select(BOOK, filters=self._filters(), select=BOOK_FIELDS, order="updated_at.desc,id.asc", limit=500)
        return [visible(row, BOOK_FIELDS) for row in rows]

    def create(self, title: str) -> dict:
        return visible(self.client.insert(BOOK, {"title": title, "owner_id": self.owner}), BOOK_FIELDS)

    def book(self, notebook: str) -> dict:
        rows = self.client.select(BOOK, filters=self._filters(id=notebook), select=BOOK_FIELDS, limit=1)
        if not rows:
            raise HTTPException(*ERRORS["NOTEBOOK_NOT_FOUND"])
        return visible(rows[0], BOOK_FIELDS)

    def patch(self, notebook: str, patch: dict) -> dict:
        return visible(self._rpc("patch", p_notebook=notebook, p_patch=patch)[0], BOOK_FIELDS)

    def detail(self, notebook: str) -> dict:
        rows = self._rpc("detail", p_notebook=notebook)
        if not rows:
            raise HTTPException(*ERRORS["NOTEBOOK_NOT_FOUND"])
        row = rows[0]
        return {"notebook": visible(row["notebook"], BOOK_FIELDS),
                "sources": [self._imported_source(source) for source in row["sources"]],
                "messages": [self.message(message) for message in row["messages"]],
                "notes": [visible(note, NOTE_FIELDS) for note in row["notes"]]}

    def source(self, notebook: str, source_id: str) -> dict:
        rows = self.client.select(SOURCE, filters=self._filters(notebook_id=notebook, id=source_id),
                                  select=SOURCE_SELECT + ",content", limit=1)
        if not rows:
            raise HTTPException(*ERRORS["NOTEBOOK_SOURCE_NOT_FOUND"])
        return rows[0]

    def sources_for_chat(self, notebook: str, source_ids: list[str]) -> list[dict]:
        rows = self.client.request("GET", SOURCE, params={
            "owner_id": f"eq.{self.owner}", "notebook_id": f"eq.{notebook}",
            "id": f"in.({','.join(source_ids)})", "select": SOURCE_SELECT + ",content,locations", "order": "id.asc",
        })
        if len(rows) != len(source_ids) or any(row["status"] == "unavailable" or not row["content"] for row in rows):
            raise HTTPException(*ERRORS["NOTEBOOK_INVALID_SOURCES"])
        return rows

    def source_for_url(self, notebook: str, url: str) -> dict | None:
        rows = self.client.select(SOURCE, filters=self._filters(notebook_id=notebook, url=url),
                                  select=SOURCE_SELECT, limit=1)
        return rows[0] if rows else None

    @staticmethod
    def _imported_source(row: dict) -> dict:
        return visible({**row, "fetched_at": row["updated_at"]}, SOURCE_FIELDS)

    def put_sources(self, notebook: str, sources: list[dict]) -> list[dict]:
        return [self._imported_source(row) for row in self._rpc("put_sources", p_notebook=notebook, p_sources=sources)]

    def meter(self, kind: str) -> None:
        # Count each outbound attempt, including transient failures and retries.
        if not self._rpc("meter", p_kind=kind, p_limit={"search": 30, "fetch": 40, "plan": 12}[kind])[0]["allowed"]:
            raise HTTPException(429, "今日笔记本搜索或导入额度已用完。")

    def remove(self, notebook: str, source_id: str | None = None) -> None:
        self._rpc("remove", p_notebook=notebook, p_source=source_id)

    def lookup(self, notebook: str, request_id: str, query: str, source_ids: list[str]) -> dict | None:
        rows = self.client.select(MESSAGE, filters=self._filters(notebook_id=notebook, request_id=request_id),
                                  select=MESSAGE_FIELDS + ",query,source_ids", limit=1)
        if not rows:
            return None
        row = rows[0]
        if row["query"] != query or row["source_ids"] != source_ids:
            raise HTTPException(*ERRORS["NOTEBOOK_REQUEST_CONFLICT"])
        return row if row["status"] == "completed" else None

    def begin(self, notebook: str, request_id: str, query: str, source_ids: list[str], evidence: list[dict]) -> dict:
        return self._rpc("begin_chat", p_notebook=notebook, p_request=request_id, p_query=query,
                         p_sources=source_ids, p_evidence=evidence)[0]

    def finish(self, notebook: str, attempt: str, status: str, content: str = "", citations: list | None = None) -> dict:
        return self._rpc("finish_chat", p_notebook=notebook, p_attempt=attempt, p_status=status,
                         p_content=content, p_citations=citations or [])[0]

    def save(self, notebook: str, message: str) -> dict:
        return visible(self._rpc("save_note", p_notebook=notebook, p_message=message)[0], NOTE_FIELDS)

    @staticmethod
    def message(row: dict) -> dict:
        result = visible(row, MESSAGE_FIELDS)
        if row.get("search_queries"):
            result["search_queries"] = row["search_queries"]
        if row.get("search_source_ids"):
            result["search_source_ids"] = row["search_source_ids"]
        if row.get("token_saved"):
            result["token_saved"] = row["token_saved"]
        lease = row.get("lease_until")
        if result["status"] == "streaming" and lease and datetime.fromisoformat(lease) <= datetime.now(timezone.utc):
            result["status"] = "failed"
        return result


class _SecretClient(SupabaseRestClient):
    def _headers(self, *, prefer: str | None = None) -> dict[str, str]:
        headers = super()._headers(prefer=prefer)
        headers.pop("Authorization", None)
        return headers
