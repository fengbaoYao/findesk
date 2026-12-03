"""On-demand Studio artifact generation for FinDesk Chat-Bot.

Unlike the Public Notebook's PostgREST-backed Studio, Chat-Bot Studio runs
directly on the server-configured LLM (settings_store or NOTEBOOK_DEEPSEEK_API_KEY)
and returns validated structured JSON so the browser can render or save it to
Personal-Agent's knowledge base.
"""

from __future__ import annotations

import json
import logging
import os
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Literal

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from api.notebook.studio_generator import (
    STUDIO_LABELS,
    STUDIO_PROMPTS,
    build_turn_prompt_input,
    normalize_artifact_payload,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/chat/studio", tags=["chat-studio"])

_JSON_BLOCK_RE = re.compile(r"\{.*\}", re.DOTALL)


class ChatStudioCitation(BaseModel):
    n: int = Field(ge=1, le=200)
    title: str = Field(default="", max_length=300)
    locator: str = Field(default="", max_length=200)
    quote: str = Field(default="", max_length=1200)
    url: str | None = Field(default=None, max_length=1000)


class ChatStudioGenerateRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    answer: str = Field(min_length=1, max_length=24000)
    format: Literal["brief", "outline", "report", "map", "infographic", "slides", "cards", "quiz", "table"]
    citations: list[ChatStudioCitation] = Field(default_factory=list, max_length=32)
    instructions: str = Field(default="", max_length=400)


class MonitorDraftItem(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    symbol: str = Field(min_length=1, max_length=40)
    condition: Literal["price", "announcement", "earnings", "report"] = "price"
    threshold: float = Field(default=3.0, ge=0.1, le=100.0)
    direction: Literal["up", "down", "both"] = "both"
    interval_minutes: int = Field(default=30, ge=5, le=1440)
    recommended_role: Literal["sentinel", "researcher", "quant", "executor"] = "sentinel"
    rationale: str = Field(default="", max_length=400)
    auto_dispatch_agent: bool = True


class MonitorHandoffRequest(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    content: str = Field(min_length=1, max_length=32000)
    symbol: str | None = Field(default=None, max_length=40)
    format: str | None = Field(default=None, max_length=40)
    structured: dict[str, Any] | None = None


_SYMBOL_EXTRACT_RE = re.compile(
    r"\b(\d{5}\.HK|(?:sh|sz|bj)\d{6}|\d{6}\.(?:SS|SZ|SH|BJ)|US\.[A-Z][A-Z0-9.-]{0,10})\b",
    re.IGNORECASE,
)

_HANDOFF_SYSTEM_PROMPT = """你是金融投研工作流的「跟踪监控规划师（Monitor Handoff Planner）」。
请阅读给定的研究产物（简报、深度报告、思维导图或知识库笔记），提炼 1 到 3 条最值得持续盯盘或事件跟踪的监控草案，输出严格 JSON：
{
  "drafts": [
    {
      "name": "简短监控任务名（≤32字）",
      "symbol": "标的代码（如 00700.HK / US.NVDA / sh600519）",
      "condition": "price | announcement | earnings | report",
      "threshold": 3.0,
      "direction": "up | down | both",
      "interval_minutes": 30,
      "recommended_role": "sentinel | researcher | quant | executor",
      "rationale": "为什么需要设立这条跟踪规则（≤80字，结合文中风险点/催化/待核查缺口）",
      "auto_dispatch_agent": true
    }
  ]
}
规则：
1. 若文本中有涨跌幅风险、技术面支撑/压力或资金异动风险，生成 1 条 `price` 异动监控（threshold 建议 2.0-8.0）；
2. 若涉及公告、监管、回购、产品发布或催化剂，生成 1 条 `announcement` 事件监控；
3. 若涉及季报、年报、营收/利润业绩窗口或信息缺口，生成 1 条 `earnings` 财报跟踪（threshold 为提前天数，默认 7）；
4. symbol 优先使用输入给出的 symbol 或正文里明确出现的股票代码；只输出 JSON。"""


def _extract_primary_symbol(payload: MonitorHandoffRequest) -> str:
    explicit = (payload.symbol or "").strip().upper()
    if explicit:
        return explicit
    haystack = f"{payload.title}\n{payload.content[:4000]}"
    match = _SYMBOL_EXTRACT_RE.search(haystack)
    if match:
        code = match.group(1)
        if code.lower().startswith(("sh", "sz", "bj")):
            return code.lower()
        return code.upper()
    if "腾讯" in haystack:
        return "00700.HK"
    if "茅台" in haystack:
        return "sh600519"
    if "英伟达" in haystack or "NVIDIA" in haystack.upper():
        return "US.NVDA"
    if "苹果" in haystack or "APPLE" in haystack.upper():
        return "US.AAPL"
    return "00700.HK"


def _fallback_monitor_drafts(payload: MonitorHandoffRequest) -> list[dict[str, Any]]:
    symbol = _extract_primary_symbol(payload)
    combined = f"{payload.title}\n{payload.content}"
    drafts: list[dict[str, Any]] = [
        {
            "name": f"{symbol} 异动波动与逻辑复核",
            "symbol": symbol,
            "condition": "price",
            "threshold": 3.0,
            "direction": "both",
            "interval_minutes": 15,
            "recommended_role": "sentinel",
            "rationale": "捕捉 ±3% 关键价格异动并自动派发异动哨兵核查量价与催化。",
            "auto_dispatch_agent": True,
        },
        {
            "name": f"{symbol} 重大公告与事件监听",
            "symbol": symbol,
            "condition": "announcement",
            "threshold": 3.0,
            "direction": "both",
            "interval_minutes": 60,
            "recommended_role": "sentinel",
            "rationale": "持续监听公司公告/披露动态，命中后对比既有投资论点是否强化或证伪。",
            "auto_dispatch_agent": True,
        },
    ]
    if re.search(r"财报|年报|季报|业绩|营收|利润|earnings|guidance", combined, re.IGNORECASE):
        drafts.append(
            {
                "name": f"{symbol} 财报窗口前瞻跟踪",
                "symbol": symbol,
                "condition": "earnings",
                "threshold": 7.0,
                "direction": "both",
                "interval_minutes": 360,
                "recommended_role": "researcher",
                "rationale": "财报披露前 7 天自动提醒，调度首席研究员核对业绩前瞻与预期差。",
                "auto_dispatch_agent": True,
            }
        )
    return drafts


def _normalize_monitor_drafts(raw: dict[str, Any], default_symbol: str) -> list[dict[str, Any]]:
    items = raw.get("drafts")
    if not isinstance(items, list):
        return []
    out: list[dict[str, Any]] = []
    for item in items[:3]:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()[:120]
        if not name:
            continue
        symbol = str(item.get("symbol") or default_symbol).strip()[:40] or default_symbol
        cond = item.get("condition")
        if cond not in {"price", "announcement", "earnings", "report"}:
            cond = "price"
        direction = item.get("direction")
        if direction not in {"up", "down", "both"}:
            direction = "both"
        role = item.get("recommended_role")
        if role not in {"sentinel", "researcher", "quant", "executor"}:
            role = "sentinel"
        try:
            threshold = float(item.get("threshold") or (7.0 if cond == "earnings" else 3.0))
        except (TypeError, ValueError):
            threshold = 7.0 if cond == "earnings" else 3.0
        threshold = max(0.1, min(100.0, round(threshold, 2)))
        try:
            interval = int(item.get("interval_minutes") or (60 if cond == "announcement" else 30))
        except (TypeError, ValueError):
            interval = 30
        interval = max(5, min(1440, interval))
        rationale = str(item.get("rationale") or "").strip()[:400] or "根据研究结论自动生成的持续跟踪规则。"
        validated = MonitorDraftItem(
            name=name,
            symbol=symbol,
            condition=cond,
            threshold=threshold,
            direction=direction,
            interval_minutes=interval,
            recommended_role=role,
            rationale=rationale,
            auto_dispatch_agent=bool(item.get("auto_dispatch_agent", True)),
        )
        out.append(validated.model_dump())
    return out


def _resolve_llm_credentials() -> tuple[str, str, str]:
    """Return (api_key, base_url, model) from workspace settings or DeepSeek env."""
    import api.main as main

    cfg = main.settings_store.build_runtime_config(main.stock_service.config)
    api_key = (getattr(cfg, "llm_api_key", None) or "").strip()
    base_url = (getattr(cfg, "llm_base_url", None) or "").strip()
    model = (getattr(cfg, "llm_model", None) or "").strip()
    if api_key:
        return (
            api_key,
            (base_url or "https://api.deepseek.com").rstrip("/"),
            model or "deepseek-chat",
        )
    fallback_key = (
        os.getenv("DEEPSEEK_API_KEY", "").strip()
        or os.getenv("NOTEBOOK_DEEPSEEK_API_KEY", "").strip()
        or os.getenv("LLM_API_KEY", "").strip()
    )
    if fallback_key:
        fallback_base = os.getenv("DEEPSEEK_BASE_URL", "").strip() or os.getenv("LLM_BASE_URL", "").strip() or "https://api.deepseek.com"
        fallback_model = os.getenv("DEEPSEEK_MODEL", "").strip() or os.getenv("LLM_MODEL", "").strip() or "deepseek-chat"
        return fallback_key, fallback_base.rstrip("/"), fallback_model
    raise HTTPException(status_code=503, detail="尚未配置大模型 API Key，无法生成 Studio 产物。")


def _chat_completions_url(base_url: str) -> str:
    clean = base_url.rstrip("/")
    if clean.endswith("/chat/completions"):
        return clean
    if clean.endswith("/v1"):
        return f"{clean}/chat/completions"
    return f"{clean}/v1/chat/completions" if "openai.com" in clean else f"{clean}/chat/completions"


def _extract_json_dict(raw_text: str) -> dict[str, Any]:
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("empty response")
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    match = _JSON_BLOCK_RE.search(text)
    if not match:
        raise ValueError("no json object found")
    parsed = json.loads(match.group(0))
    if not isinstance(parsed, dict):
        raise ValueError("parsed json is not an object")
    return parsed


async def _call_structured_json(
    *,
    api_key: str,
    base_url: str,
    model: str,
    system: str,
    user_payload: dict[str, Any],
    max_tokens: int,
) -> dict[str, Any]:
    url = _chat_completions_url(base_url)
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    from ashare.config import should_disable_thinking

    base_body: dict[str, Any] = {
        "model": model,
        "stream": False,
        "max_tokens": max_tokens,
        "temperature": 0.2,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False)},
        ],
    }
    if should_disable_thinking(model, base_url):
        base_body["thinking"] = {"type": "disabled"}

    async with httpx.AsyncClient(timeout=httpx.Timeout(45.0, connect=8.0), trust_env=False) as client:
        body_with_rf = {**base_body, "response_format": {"type": "json_object"}}
        resp = await client.post(url, json=body_with_rf, headers=headers)
        if resp.status_code in (400, 422):
            resp = await client.post(url, json=base_body, headers=headers)
        if resp.status_code in (401, 402, 403):
            raise HTTPException(status_code=503, detail="大模型凭证无效或额度不足，请检查设置。")
        if resp.status_code == 429 or resp.status_code >= 500:
            raise HTTPException(status_code=502, detail="大模型服务暂时繁忙，请稍后重试。")
        if resp.status_code != 200:
            raise HTTPException(status_code=502, detail=f"大模型请求失败 ({resp.status_code})。")
        data = resp.json()
        content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        return _extract_json_dict(content)


@router.post("/generate")
async def generate_chat_studio(payload: ChatStudioGenerateRequest) -> dict[str, Any]:
    fmt = payload.format
    system = STUDIO_PROMPTS.get(fmt)
    label = STUDIO_LABELS.get(fmt)
    if not system or not label:
        raise HTTPException(status_code=422, detail="暂不支持该 Studio 产物格式。")

    api_key, base_url, model = _resolve_llm_credentials()
    turn = {
        "query": payload.question,
        "content": payload.answer,
        "citations": [item.model_dump() for item in payload.citations],
    }
    prompt_input, valid_numbers = build_turn_prompt_input(turn)
    custom_instructions = (payload.instructions or "").strip()
    if custom_instructions:
        prompt_input["custom_instructions"] = custom_instructions
        system = (
            f"{system}\n\n【用户定制聚焦要求】在不违反真实数据与引用编号规则的前提下，"
            "请优先满足 input.custom_instructions 中指定的聚焦维度或结构要求。"
        )
    max_tokens = 2500 if fmt == "report" else 1800

    try:
        raw_dict = await _call_structured_json(
            api_key=api_key,
            base_url=base_url,
            model=model,
            system=system,
            user_payload=prompt_input,
            max_tokens=max_tokens,
        )
    except HTTPException:
        raise
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        logger.warning("Chat Studio generation failed (%s): %s", fmt, exc)
        raise HTTPException(status_code=502, detail=f"暂时无法生成{label}，请稍后重试。") from exc

    normalized = normalize_artifact_payload(fmt, raw_dict, valid_numbers)
    if not normalized:
        raise HTTPException(status_code=502, detail=f"{label}生成结果不完整，请重试。")

    short_q = re.sub(r"\s+", " ", payload.question).strip()[:40]
    return {
        "artifact": {
            "id": f"cs_{uuid.uuid4().hex[:12]}",
            "format": fmt,
            "label": label,
            "title": f"{label} · {short_q}" if short_q else label,
            "content": normalized,
            "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
    }


@router.post("/handoff-monitors")
async def handoff_studio_to_monitors(payload: MonitorHandoffRequest) -> dict[str, Any]:
    """Extract 1-3 structured monitor drafts from a Studio artifact or knowledge note."""
    default_symbol = _extract_primary_symbol(payload)
    try:
        api_key, base_url, model = _resolve_llm_credentials()
    except HTTPException:
        return {"drafts": _fallback_monitor_drafts(payload), "source": "fallback"}

    if not api_key or api_key.startswith("test"):
        return {"drafts": _fallback_monitor_drafts(payload), "source": "fallback"}

    prompt_payload = {
        "title": payload.title[:300],
        "symbol_hint": payload.symbol or default_symbol,
        "format": payload.format or "note",
        "content": payload.content[:6000],
        "structured": payload.structured if isinstance(payload.structured, dict) else None,
    }
    try:
        raw_dict = await _call_structured_json(
            api_key=api_key,
            base_url=base_url,
            model=model,
            system=_HANDOFF_SYSTEM_PROMPT,
            user_payload=prompt_payload,
            max_tokens=1000,
        )
        normalized = _normalize_monitor_drafts(raw_dict, default_symbol)
        if normalized:
            return {"drafts": normalized, "source": "llm"}
    except Exception as exc:
        logger.info("Studio monitor handoff LLM fallback: %s", exc)

    return {"drafts": _fallback_monitor_drafts(payload), "source": "fallback"}
