"""Optional Google NotebookLM bridge for Deep Research & Visual Infographic PNGs.

Uses `notebooklm-py` (`NotebookLMClient.from_storage`) when the user has logged in
via `notebooklm login`, and supports a cookie-free demo / native fallback mode
so FinDesk never breaks if Google authentication is absent or expired.
"""

from __future__ import annotations

import logging
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from api.financial_bot import runtime
from api.financial_bot.auth import resolve_owner

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/notebooklm", tags=["notebooklm"])

_RESEARCH_JOBS: dict[str, dict[str, Any]] = {}
_SAFE_MEDIA_RE = re.compile(r"^[A-Za-z0-9_.-]+\.(png|svg|jpg|jpeg|webp)$")
_PROFILE_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")


def _validate_profile_name(profile: str) -> str:
    cleaned = profile.strip()
    if not _PROFILE_NAME_RE.match(cleaned):
        raise HTTPException(status_code=400, detail="NotebookLM profile 名称格式不合法。")
    return cleaned


def _profile_storage_path(profile: str | None = None) -> Path:
    try:
        from notebooklm.paths import get_storage_path

        return get_storage_path(profile=profile)
    except Exception:
        name = (profile or "default").strip() or "default"
        return Path.home() / ".notebooklm" / "profiles" / name / "storage_state.json"


def _storage_path(profile: str | None = None) -> Path:
    if (profile or "").strip():
        name = _validate_profile_name(profile or "")
        return _profile_storage_path(name)

    custom = (os.getenv("NOTEBOOKLM_STORAGE_PATH") or "").strip()
    if custom:
        return Path(custom).expanduser()

    active_path = _profile_storage_path(None)
    if active_path.exists() and active_path.is_file():
        return active_path

    try:
        from notebooklm.paths import list_profiles

        for name in list_profiles():
            candidate = _profile_storage_path(name)
            if candidate.exists() and candidate.is_file():
                return candidate
    except Exception:
        pass
    return active_path


def _read_profile_account(path: Path) -> str | None:
    if not (path.exists() and path.is_file()):
        return None
    try:
        import json

        from notebooklm._auth.storage import read_account_metadata_from_storage_state

        raw = json.loads(path.read_text(encoding="utf-8"))
        meta = read_account_metadata_from_storage_state(raw)
        email = meta.get("email") if isinstance(meta, dict) else None
        return str(email).strip() or None if email else None
    except Exception:
        return None


def _list_profiles_status() -> tuple[str, list[dict[str, Any]]]:
    custom = (os.getenv("NOTEBOOKLM_STORAGE_PATH") or "").strip()
    if custom:
        path = Path(custom).expanduser()
        exists = path.exists() and path.is_file()
        return (
            "custom",
            [
                {
                    "name": "custom",
                    "storage_path": str(path),
                    "authenticated": exists,
                    "active": True,
                    "account": _read_profile_account(path) if exists else None,
                }
            ],
        )

    active_profile = "default"
    names: list[str] = []
    try:
        from notebooklm.paths import list_profiles, resolve_profile

        active_profile = resolve_profile() or "default"
        names = list_profiles()
    except Exception:
        pass

    if active_profile not in names:
        names = [active_profile, *names]

    profiles: list[dict[str, Any]] = []
    for name in names:
        path = _profile_storage_path(name)
        exists = path.exists() and path.is_file()
        profiles.append(
            {
                "name": name,
                "storage_path": str(path),
                "authenticated": exists,
                "active": name == active_profile,
                "account": _read_profile_account(path) if exists else None,
            }
        )
    return active_profile, profiles


def _media_dir() -> Path:
    custom = (os.getenv("NOTEBOOKLM_MEDIA_DIR") or "").strip()
    base = Path(custom).expanduser() if custom else Path("data/notebooklm_media")
    base = base.resolve()
    base.mkdir(parents=True, exist_ok=True)
    return base


def _sdk_installed() -> bool:
    try:
        import notebooklm  # noqa: F401

        return True
    except Exception:
        return False


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _owner_id(request: Request) -> str:
    from api.main import supabase_config

    return resolve_owner(request, supabase_config).owner_id


def _store():
    return runtime.get_store()


class DeepResearchStartRequest(BaseModel):
    query: str = Field(min_length=2, max_length=2000)
    mode: Literal["deep", "fast"] = "deep"
    symbol: str | None = Field(default=None, max_length=40)
    bot_id: str | None = Field(default=None, max_length=200)
    profile: str | None = Field(default=None, max_length=64)
    demo: bool = False


class InfographicBridgeRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=24000)
    instructions: str = Field(default="", max_length=400)
    orientation: Literal["landscape", "portrait", "square"] = "landscape"
    detail: Literal["concise", "standard", "detailed"] = "standard"
    symbol: str | None = Field(default=None, max_length=40)
    profile: str | None = Field(default=None, max_length=64)


def _demo_sources(query: str, symbol: str | None) -> tuple[str, list[dict[str, str]]]:
    target = (symbol or "").strip().upper() or "行业龙头"
    summary = (
        f"## Google Deep Research 演示汇总 · {target}\n\n"
        f"围绕检索主题「{query}」，Deep Research 自动遍历了财报披露、机构纪要与行业新闻源，"
        "沉淀出以下核心验证线索：\n"
        "1. **资本开支与盈利兑现节奏**：头部云厂商资本开支维持高景气，但市场对折旧摊销与毛利率弹性敏感度提升。\n"
        "2. **竞争格局与替代风险**：自研芯片与开放生态并行，需持续跟踪大客户订单集中度与软件栈迁移壁垒。\n"
        "3. **估值与安全边际**：若业绩增速环比趋缓，高估值标的更易受利率与指引微调冲击，建议配合定时盯盘复核。"
    )
    sources = [
        {
            "title": f"{target} 最新季度财报与业绩电话会官方纪要（IR 原文）",
            "url": "https://www.sec.gov/edgar/searchedgar/companysearch",
            "snippet": "管理层重点回应了毛利率指引区间、数据中心交付节奏与下季度产能爬坡判断。",
        },
        {
            "title": "全球云基础设施 CAPEX 与 AI 服务器供应链季度追踪报告",
            "url": "https://finance.yahoo.com/",
            "snippet": "北美四大云厂商全年资本开支指引保持双位数扩张，机柜功耗与液体冷却渗透率提升。",
        },
        {
            "title": f"{target} 估值分位、同行利润率比较及买方分歧聚焦",
            "url": "https://www.morningstar.com/",
            "snippet": "机构对明年自由现金流转化率及竞争对手新品放量节奏仍存在 10%-15% 盈利预测分歧。",
        },
        {
            "title": "监管合规与出口管制政策敏感性补充线索",
            "url": "https://www.reuters.com/technology/",
            "snippet": "跨区域交付规则变动可能带来季度营收结构调整，需在投研框架中设立前置预警。",
        },
    ]
    return summary, sources


@router.get("/status")
def notebooklm_status() -> dict[str, Any]:
    path = _storage_path()
    installed = _sdk_installed()
    authenticated = installed and path.exists() and path.is_file()
    active_profile, profiles = _list_profiles_status()
    return {
        "installed": installed,
        "authenticated": authenticated,
        "storage_path": str(path),
        "active_profile": active_profile,
        "profiles": profiles,
        "setup_commands": [
            "cd <path-to-findesk-repo>",
            ".venv/bin/notebooklm profile create account1",
            ".venv/bin/notebooklm -p account1 login --browser chrome --fresh",
            ".venv/bin/notebooklm -p account1 auth check",
        ],
        "usage_steps": [
            "第 1 步（一次性授权）：在终端运行 `.venv/bin/notebooklm -p account1 login --browser chrome --fresh`，在弹出的 Chrome 登录 Google 账号（保存至 ~/.notebooklm/profiles/<profile>/storage_state.json，支持多账号独立存储）。",
            "第 2 步（启动 Deep Research）：在 FinDesk 输入研究主题与标的，选择 Deep（全网多轮深度调研）或 Fast（快速检索），点击「启动 Deep Research」。",
            "第 3 步（自动轮询与筛选来源）：系统通过 Google NotebookLM 异步搜索权威网页、财报与行业报告并实时列出发现来源。",
            "第 4 步（一键入库形成闭环）：研究完成后点击「导入个人知识库」，即刻融入 FinDesk Personal-Agent 定向问答、研究缺口诊断与盯盘逻辑证伪对比。",
        ],
    }


@router.post("/deep-research/start")
async def start_deep_research(request: Request, payload: DeepResearchStartRequest) -> dict[str, Any]:
    owner_id = _owner_id(request)
    installed = _sdk_installed()
    storage = _storage_path(payload.profile)
    authenticated = installed and storage.exists()

    if payload.demo or not authenticated:
        if not payload.demo:
            return {
                "status": "auth_required",
                "authenticated": False,
                "installed": installed,
                "message": "尚未检测到 Google NotebookLM 登录状态。请先在终端执行 `notebooklm -p account1 login --browser chrome --fresh` 完成一次授权，或直接点击「演示模式体验」完整走通 Deep Research 导入流程。",
                "setup_commands": [
                    ".venv/bin/notebooklm -p account1 login --browser chrome --fresh",
                    ".venv/bin/notebooklm -p account1 auth check",
                ],
            }
        job_id = f"dr_demo_{uuid.uuid4().hex[:10]}"
        _RESEARCH_JOBS[job_id] = {
            "job_id": job_id,
            "owner_id": owner_id,
            "mode": "demo",
            "research_mode": payload.mode,
            "query": payload.query.strip(),
            "symbol": (payload.symbol or "").strip().upper() or None,
            "bot_id": payload.bot_id,
            "profile": payload.profile,
            "status": "running",
            "poll_count": 0,
            "sources": [],
            "summary": "",
            "created_at": _now_iso(),
        }
        return {
            "job_id": job_id,
            "status": "running",
            "mode": "demo",
            "authenticated": authenticated,
            "message": "已启动 Deep Research 演示任务，正在采集并核验外部权威来源…",
        }

    try:
        from notebooklm import NotebookLMClient

        async with await NotebookLMClient.from_storage(str(storage)) as client:
            nb = await client.notebooks.create(title=f"FinDesk DeepResearch · {payload.query[:40]}")
            start_res = await client.research.start(nb.id, payload.query.strip(), source="web", mode=payload.mode)
            job_id = f"dr_{uuid.uuid4().hex[:10]}"
            task_id = getattr(start_res, "task_id", None) or getattr(start_res, "id", None)
            _RESEARCH_JOBS[job_id] = {
                "job_id": job_id,
                "owner_id": owner_id,
                "mode": "live",
                "research_mode": payload.mode,
                "query": payload.query.strip(),
                "symbol": (payload.symbol or "").strip().upper() or None,
                "bot_id": payload.bot_id,
                "profile": payload.profile,
                "notebook_id": nb.id,
                "task_id": task_id,
                "status": "running",
                "sources": [],
                "summary": "",
                "created_at": _now_iso(),
            }
            return {
                "job_id": job_id,
                "status": "running",
                "mode": "live",
                "notebook_id": nb.id,
                "task_id": task_id,
                "authenticated": True,
                "message": "Google Deep Research 已启动，正在后台跨源检索与综合分析…",
            }
    except Exception as exc:  # noqa: BLE001
        logger.warning("NotebookLM Deep Research start failed: %s", exc)
        return {
            "status": "auth_required",
            "authenticated": False,
            "installed": installed,
            "error": str(exc),
            "message": f"调用 Google NotebookLM 失败（可能登录 Cookie 已过期）：{str(exc)[:160]}。可运行 `notebooklm auth refresh` 或切换「演示模式」。",
            "setup_commands": [".venv/bin/notebooklm login", ".venv/bin/notebooklm auth refresh"],
        }


@router.get("/deep-research/{job_id}")
async def poll_deep_research(request: Request, job_id: str) -> dict[str, Any]:
    owner_id = _owner_id(request)
    job = _RESEARCH_JOBS.get(job_id)
    if not job or job.get("owner_id") != owner_id:
        raise HTTPException(status_code=404, detail="Deep Research 任务不存在或已过期。")

    if job["mode"] == "demo":
        job["poll_count"] = int(job.get("poll_count") or 0) + 1
        if job["status"] != "completed":
            summary, sources = _demo_sources(job["query"], job.get("symbol"))
            job["summary"] = summary
            job["sources"] = sources
            job["status"] = "completed"
        return {
            "job_id": job_id,
            "status": job["status"],
            "mode": "demo",
            "query": job["query"],
            "symbol": job.get("symbol"),
            "summary": job["summary"],
            "sources": job["sources"],
        }

    if job["status"] == "completed":
        return {
            "job_id": job_id,
            "status": "completed",
            "mode": "live",
            "query": job["query"],
            "symbol": job.get("symbol"),
            "summary": job.get("summary") or "",
            "sources": job.get("sources") or [],
        }

    try:
        from notebooklm import NotebookLMClient

        storage = _storage_path(job.get("profile"))
        async with await NotebookLMClient.from_storage(str(storage)) as client:
            res = await client.research.poll(job["notebook_id"], job.get("task_id"))
            st_obj = getattr(res, "status", "")
            raw_status = str(getattr(st_obj, "value", st_obj) or "").lower()
            if raw_status == "not_found" and job.get("task_id"):
                res = await client.research.poll(job["notebook_id"])
                st_obj = getattr(res, "status", "")
                raw_status = str(getattr(st_obj, "value", st_obj) or "").lower()
                matched_tid = getattr(res, "task_id", None)
                if matched_tid:
                    job["task_id"] = matched_tid
            raw_sources = getattr(res, "sources", None) or []
            norm_sources: list[dict[str, str]] = []
            first_report_md = ""
            for item in raw_sources[:20]:
                if isinstance(item, dict):
                    title_val = item.get("title") or item.get("url") or "参考来源"
                    url_val = item.get("url") or ""
                    report_md = str(item.get("report_markdown") or "").strip()
                    snippet_val = (
                        item.get("snippet")
                        or item.get("summary")
                        or item.get("hint")
                        or report_md
                        or ""
                    )
                else:
                    title_val = getattr(item, "title", None) or getattr(item, "url", None) or "参考来源"
                    url_val = getattr(item, "url", None) or ""
                    report_md = str(getattr(item, "report_markdown", None) or "").strip()
                    snippet_val = (
                        getattr(item, "snippet", None)
                        or getattr(item, "summary", None)
                        or getattr(item, "hint", None)
                        or report_md
                        or ""
                    )
                if report_md and not first_report_md:
                    first_report_md = report_md
                norm_sources.append({
                    "title": str(title_val)[:240],
                    "url": str(url_val)[:1000],
                    "snippet": str(snippet_val)[:400],
                })
            summary_text = str(
                getattr(res, "report", None)
                or getattr(res, "summary", None)
                or first_report_md
                or ""
            ).strip()
            done = raw_status in {"completed", "done", "ready"} or (
                bool(norm_sources) and raw_status not in {"running", "in_progress", "pending", "not_found", "no_research"}
            )
            if done:
                importable = [
                    s for s in raw_sources
                    if (s.get("url") if isinstance(s, dict) else getattr(s, "url", None))
                ][:8]
                import_tid = getattr(res, "task_id", None) or job.get("task_id")
                if importable and import_tid:
                    try:
                        await client.research.import_sources(job["notebook_id"], import_tid, importable)
                    except Exception:
                        pass
                job["status"] = "completed"
                job["sources"] = norm_sources
                job["summary"] = summary_text or (
                    f"## Google Deep Research 调研报告 · {job['query']}\n\n"
                    f"共发现 {len(norm_sources)} 条相关外部来源，已整理为结构化线索供导入个人知识库。"
                )
            elif raw_status in {"failed", "error"}:
                job["status"] = "failed"
            return {
                "job_id": job_id,
                "status": job["status"],
                "mode": "live",
                "query": job["query"],
                "symbol": job.get("symbol"),
                "summary": job.get("summary") or "",
                "sources": job.get("sources") or norm_sources,
            }
    except Exception as exc:  # noqa: BLE001
        logger.warning("NotebookLM Deep Research poll failed: %s", exc)
        job["status"] = "failed"
        return {
            "job_id": job_id,
            "status": "failed",
            "mode": "live",
            "query": job["query"],
            "error": str(exc),
            "summary": "",
            "sources": [],
        }


@router.post("/deep-research/{job_id}/import")
def import_deep_research_to_knowledge(request: Request, job_id: str) -> dict[str, Any]:
    owner_id = _owner_id(request)
    job = _RESEARCH_JOBS.get(job_id)
    if not job or job.get("owner_id") != owner_id:
        raise HTTPException(status_code=404, detail="Deep Research 任务不存在或已过期。")
    if job.get("status") != "completed":
        raise HTTPException(status_code=409, detail="Deep Research 尚未完成，请稍后轮询后再导入。")

    store = _store()
    bot_id = job.get("bot_id") or store.ensure_default_bot(owner_id)["id"]
    sources: list[dict[str, str]] = job.get("sources") or []
    source_lines = "\n".join(
        f"- **[{idx + 1}] {s.get('title', '来源')}**"
        + (f" ({s['url']})" if s.get("url") else "")
        + (f"：{s['snippet']}" if s.get("snippet") else "")
        for idx, s in enumerate(sources)
    )
    full_content = (
        f"{job.get('summary') or ''}\n\n"
        f"### Deep Research 外部权威来源清单（{len(sources)} 篇）\n"
        f"{source_lines or '- 暂无来源列表'}"
    ).strip()

    symbol = job.get("symbol")
    tags = ["DeepResearch", "GoogleNotebookLM"]
    if symbol:
        tags.append(symbol)
    if job.get("mode") == "demo":
        tags.append("演示样本")

    item = store.create_knowledge_item(
        owner_id,
        title=f"Deep Research · {symbol + ' · ' if symbol else ''}{job['query'][:48]}",
        kind="deep_research",
        content=full_content,
        summary=(job.get("summary") or full_content)[:260],
        symbol=symbol,
        tags=tags,
        structured={
            "kind": "deep_research",
            "query": job["query"],
            "mode": job.get("mode"),
            "research_mode": job.get("research_mode"),
            "sources": sources,
            "suggested_questions": [
                f"结合这份 Deep Research 外部线索，目前市场预期差主要集中在哪个环节？",
                f"这些来源中最可能证伪 {symbol or '核心假设'} 投资逻辑的风险点是什么？",
                f"帮我根据 Deep Research 结论生成一份同业对比表或盯盘阈值建议。",
            ],
        },
        source_refs=[
            {"n": idx + 1, "title": s.get("title", ""), "url": s.get("url"), "quote": s.get("snippet", "")}
            for idx, s in enumerate(sources)
        ],
        bot_id=bot_id,
    )
    return {"item": item, "imported_count": len(sources)}


@router.post("/infographic/generate")
async def generate_visual_infographic(request: Request, payload: InfographicBridgeRequest) -> dict[str, Any]:
    _owner_id(request)
    installed = _sdk_installed()
    storage = _storage_path(payload.profile)
    if not (installed and storage.exists()):
        return {
            "mode": "native_fallback",
            "auth_required": True,
            "installed": installed,
            "message": "当前未登录 Google NotebookLM，可直接点击「下载 PNG 海报 / 下载 SVG」使用内置高清视觉信息图；如需 Google 原生渲染，请先在终端运行 `.venv/bin/notebooklm login`。",
        }

    try:
        from notebooklm import NotebookLMClient
        from notebooklm.rpc.types import InfographicDetail, InfographicOrientation

        orient_map = {
            "landscape": InfographicOrientation.LANDSCAPE,
            "portrait": InfographicOrientation.PORTRAIT,
            "square": InfographicOrientation.SQUARE,
        }
        detail_map = {
            "concise": InfographicDetail.CONCISE,
            "standard": InfographicDetail.STANDARD,
            "detailed": InfographicDetail.DETAILED,
        }
        async with await NotebookLMClient.from_storage(str(storage)) as client:
            nb = await client.notebooks.create(title=f"FinDesk Infographic · {payload.title[:36]}")
            await client.sources.add_text(nb.id, title=payload.title[:100], content=payload.content[:15000], wait=True)
            status = await client.artifacts.generate_infographic(
                nb.id,
                language="zh",
                instructions=payload.instructions.strip() or None,
                orientation=orient_map.get(payload.orientation, InfographicOrientation.LANDSCAPE),
                detail_level=detail_map.get(payload.detail, InfographicDetail.STANDARD),
            )
            final_status = await client.artifacts.wait_for_completion(nb.id, status.task_id, timeout=180.0)
            filename = f"nlm_infographic_{uuid.uuid4().hex[:10]}.png"
            out_path = _media_dir() / filename
            await client.artifacts.download_infographic(nb.id, str(out_path), artifact_id=getattr(final_status, "artifact_id", None))
            return {
                "mode": "notebooklm_png",
                "image_url": f"/api/notebooklm/media/{filename}",
                "filename": filename,
                "title": payload.title,
            }
    except Exception as exc:  # noqa: BLE001
        logger.warning("NotebookLM visual infographic fallback: %s", exc)
        return {
            "mode": "native_fallback",
            "auth_required": False,
            "error": str(exc),
            "message": f"NotebookLM 视觉信息图生成暂不可用（{str(exc)[:120]}），可直接使用下方内置高清矢量信息图并导出 PNG。",
        }


@router.get("/media/{filename}")
def get_notebooklm_media(filename: str):
    if not _SAFE_MEDIA_RE.match(filename):
        raise HTTPException(status_code=400, detail="invalid filename")
    target = (_media_dir() / filename).resolve()
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="media file not found")
    return FileResponse(path=str(target), filename=target.name)
