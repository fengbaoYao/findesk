"""Standalone Public Notebook API backed by a separate PostgREST instance."""

import os
from dataclasses import dataclass

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware

from api.notebook.public_routes import create_public_notebook_router
from api.notebook.public_store import PublicNotebookStore
from api.supabase_auth import require_supabase_user
from api.supabase_config import SupabaseConfig
from api.supabase_store import SupabaseStoreError


@dataclass(frozen=True)
class StandalonePostgREST(SupabaseConfig):
    @property
    def rest_url(self) -> str:
        return self.url


service_token = os.environ["PUBLIC_NOTEBOOK_POSTGREST_TOKEN"]
database = StandalonePostgREST(
    url=os.environ["PUBLIC_NOTEBOOK_POSTGREST_URL"].rstrip("/"),
    anon_key=service_token,
    service_role_key=service_token,
)
auth_config = SupabaseConfig.from_env()


def authenticate_admin(request: Request, _database: SupabaseConfig):
    if not auth_config.enabled:
        raise HTTPException(403, "公开笔记本管理员登录尚未配置。")
    return require_supabase_user(request, auth_config)


app = FastAPI(title="FinDesk Public Notebook", docs_url=None, redoc_url=None, openapi_url=None)
origins = os.getenv(
    "PUBLIC_NOTEBOOK_ALLOWED_ORIGINS",
    "http://localhost:3000,http://localhost:3001,http://127.0.0.1:3000,http://127.0.0.1:3001",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in origins.split(",") if origin.strip()],
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)
app.include_router(create_public_notebook_router(database, auth=authenticate_admin))


@app.get("/health")
@app.get("/healthz")
def health() -> dict:
    try:
        rows = PublicNotebookStore(database).client.select("fb_public_notebook", select="id", limit=1)
    except SupabaseStoreError as exc:
        raise HTTPException(503, "公开笔记本数据库暂时不可用。") from exc
    if not rows:
        raise HTTPException(503, "公开笔记本数据库尚未初始化。")
    return {"status": "ok", "database": "ok"}
