"""Closed-loop thesis re-evaluation & US/HK RSS event watcher for FinDesk monitors.

When a scheduled monitor or sandbox run surfaces a new price shock or company
event, this module:
1. Fetches Yahoo Finance RSS headlines for US/HK symbols (filling the cninfo-only
   gap in monitors.py).
2. Queries existing personal knowledge items (`fb_knowledge_items`) for the same
   symbol to locate the user's prior investment thesis.
3. Classifies the event impact as `STRENGTHEN`, `FALSIFY`, or `NEUTRAL` (via
   configured LLM JSON output with deterministic keyword/numeric fallback).
4. Writes an event-feedback note back into `fb_knowledge_items` and emits a
   high-priority alert into `fb_notifications` when the thesis is falsified or
   strongly reinforced.
"""

from __future__ import annotations

import json
import logging
import re
import xml.etree.ElementTree as ET
from typing import Any

import httpx

from api.financial_bot.store import FinancialBotStore

logger = logging.getLogger(__name__)

_FALSIFY_RE = re.compile(
    r"下调|暴跌|大跌|亏损|调查|立案|制裁|减持|不及预期|警告|召回|违约|破位|"
    r"downgrade|lawsuit|probe|sec investigation|miss|cut guidance|recall|warning|slump|plunge",
    re.IGNORECASE,
)
_STRENGTHEN_RE = re.compile(
    r"超预期|上调|回购|增持|大涨|暴涨|获批|中标|创纪录|新高|"
    r"beat|raises|buyback|repurchase|approval|contract win|record|surge|rally",
    re.IGNORECASE,
)
_PCT_MOVE_RE = re.compile(r"([+-]\d+(?:\.\d+)?)\s*%")


def _rss_ticker(symbol: str) -> str:
    clean = (symbol or "").strip().upper()
    if clean.startswith("US."):
        return clean[3:]
    if clean.endswith(".HK"):
        code, suffix = clean.split(".", 1)
        trimmed = code.lstrip("0")
        return f"{trimmed.zfill(4)}.{suffix}"
    if clean.startswith(("SH", "SZ")) and len(clean) == 8 and clean[2:].isdigit():
        suffix = "SS" if clean.startswith("SH") else "SZ"
        return f"{clean[2:]}.{suffix}"
    return clean


def parse_rss_headline_xml(symbol: str, xml_text: str) -> dict[str, Any] | None:
    """Parse RSS 2.0 XML and return the latest headline snapshot for a monitor."""
    if not (xml_text or "").strip():
        return None
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return None
    item = root.find(".//item")
    if item is None:
        return None
    title = (item.findtext("title") or "").strip()
    if not title:
        return None
    link = (item.findtext("link") or "").strip() or None
    guid = (item.findtext("guid") or link or title).strip()
    pub_date = (item.findtext("pubDate") or "").strip()
    desc = re.sub(r"<[^>]+>", " ", (item.findtext("description") or "")).strip()
    return {
        "event_ref": f"rss:{symbol}:{guid[:120]}",
        "title": f"{pub_date[:16]} · {title}".strip(" ·") if pub_date else title,
        "body": (
            f"{symbol} 最新财经快讯/公告动态：{title}。\n"
            f"{(desc[:320] + '…') if len(desc) > 320 else desc}\n"
            + (f"原文链接：{link}\n" if link else "")
            + "已自动触发投资论点比对与知识库回流检查。"
        ).strip(),
        "url": link,
    }


def fetch_rss_announcement_snapshot(symbol: str, *, timeout: float = 8.0) -> dict[str, Any] | None:
    """Fetch latest RSS event for US/HK (or fallback) tickers."""
    ticker = _rss_ticker(symbol)
    if not ticker:
        return None
    url = f"https://feeds.finance.yahoo.com/rss/2.0/headline?s={ticker}&region=US&lang=en-US"
    try:
        resp = httpx.get(
            url,
            timeout=timeout,
            follow_redirects=True,
            headers={"User-Agent": "FinDesk-Monitor/1.0"},
        )
        if resp.status_code != 200:
            return None
        return parse_rss_headline_xml(symbol, resp.text)
    except Exception as exc:  # noqa: BLE001
        logger.debug("RSS snapshot fetch skipped for %s: %s", symbol, exc)
        return None


def deterministic_thesis_verdict(prior_text: str, event_text: str) -> dict[str, Any]:
    """Classify event impact against prior thesis deterministically when LLM is unavailable."""
    neg_hits = len(_FALSIFY_RE.findall(event_text))
    pos_hits = len(_STRENGTHEN_RE.findall(event_text))
    pct_match = _PCT_MOVE_RE.search(event_text)
    pct_val = float(pct_match.group(1)) if pct_match else None

    if neg_hits > pos_hits or (pct_val is not None and pct_val <= -5.0):
        return {
            "verdict": "FALSIFY",
            "confidence": 0.82 if neg_hits >= 2 or (pct_val is not None and pct_val <= -7.0) else 0.72,
            "rationale": f"触发事件包含负向风险信号或大幅下挫，与现有持仓/研究论点存在潜在冲突（参考既有观点：{prior_text[:100]}）。",
            "suggested_action": "建议立即启动 Personal-Agent 沙箱排查现金流、下修幅度及风控止损线。",
        }
    if pos_hits > neg_hits or (pct_val is not None and pct_val >= 5.0):
        return {
            "verdict": "STRENGTHEN",
            "confidence": 0.80 if pos_hits >= 2 or (pct_val is not None and pct_val >= 7.0) else 0.72,
            "rationale": f"触发事件出现超预期或积极催化信号，印证并强化既有核心研究假设（参考既有观点：{prior_text[:100]}）。",
            "suggested_action": "建议复核目标估值空间及上调盈利预期依据。",
        }
    return {
        "verdict": "NEUTRAL",
        "confidence": 0.55,
        "rationale": "本次动态暂未显著突破或证伪既有核心投资逻辑，属于常规跟踪信息。",
        "suggested_action": "已记录至标的知识库档案，继续保持常规周期巡检。",
    }


async def _llm_thesis_verdict(
    runtime_config: Any,
    *,
    symbol: str,
    prior_thesis: str,
    event_title: str,
    event_body: str,
) -> dict[str, Any] | None:
    api_key = str(getattr(runtime_config, "llm_api_key", "") or "").strip()
    if not api_key or api_key.startswith("test"):
        return None
    base_url = str(getattr(runtime_config, "llm_base_url", "") or "https://api.deepseek.com").rstrip("/")
    model = str(getattr(runtime_config, "llm_model", "") or "deepseek-chat")
    endpoint = base_url if base_url.endswith("/chat/completions") else (f"{base_url}/chat/completions" if base_url.endswith("/v1") else f"{base_url}/v1/chat/completions")
    sys_prompt = (
        "你是个人投研闭环逻辑审计员。请对比用户在知识库沉淀的「既有投资逻辑」与最新捕获的「监控触发事件」，"
        "判断该事件对既有逻辑的影响，严格只输出 JSON：\n"
        '{"verdict":"STRENGTHEN | FALSIFY | NEUTRAL","confidence":0.0,"rationale":"一句话理由(≤90字)","suggested_action":"下一步建议(≤70字)"}\n'
        "标准：\n"
        "- FALSIFY：事件直接挑战、削弱或证伪原核心论点/护城河/财务健康度；\n"
        "- STRENGTHEN：事件为原核心论点提供实质性量化印证或正向催化；\n"
        "- NEUTRAL：常规波动或噪声。"
    )
    user_payload = json.dumps(
        {
            "symbol": symbol,
            "prior_thesis": prior_thesis[:2500],
            "event_title": event_title[:300],
            "event_body": event_body[:2000],
        },
        ensure_ascii=False,
    )
    try:
        from ashare.config import should_disable_thinking

        body: dict[str, Any] = {
            "model": model,
            "messages": [
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": user_payload},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0.1,
            "max_tokens": 350,
        }
        if should_disable_thinking(model, base_url):
            body["thinking"] = {"type": "disabled"}
        async with httpx.AsyncClient(timeout=20.0, trust_env=False) as client:
            resp = await client.post(
                endpoint,
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json=body,
            )
            if resp.status_code != 200:
                return None
            raw = ((resp.json().get("choices") or [{}])[0].get("message") or {}).get("content") or ""
            parsed = json.loads(raw)
            verdict = str(parsed.get("verdict") or "").upper()
            if verdict not in {"STRENGTHEN", "FALSIFY", "NEUTRAL"}:
                return None
            return {
                "verdict": verdict,
                "confidence": max(0.0, min(1.0, float(parsed.get("confidence") or 0.75))),
                "rationale": str(parsed.get("rationale") or "").strip()[:300] or "已完成逻辑影响评估。",
                "suggested_action": str(parsed.get("suggested_action") or "").strip()[:240] or "请结合最新数据进一步核查。",
            }
    except Exception as exc:  # noqa: BLE001
        logger.info("LLM thesis feedback fallback for %s: %s", symbol, exc)
        return None


def _verdict_cn(verdict: str) -> str:
    return {"FALSIFY": "逻辑证伪风险", "STRENGTHEN": "逻辑强化信号", "NEUTRAL": "中性观察"}.get(verdict, verdict)


async def evaluate_thesis_impact(
    store: FinancialBotStore,
    owner_id: str,
    *,
    symbol: str,
    event_title: str,
    event_body: str,
    event_url: str | None = None,
    bot_id: str | None = None,
    monitor_id: str | None = None,
    runtime_config: Any = None,
) -> dict[str, Any]:
    """Compare a newly triggered monitor event against stored knowledge & write back closed-loop feedback."""
    clean_symbol = (symbol or "").strip().upper()
    existing = store.list_knowledge_items(owner_id, symbol=clean_symbol, limit=5) if clean_symbol else []
    if not existing and clean_symbol:
        existing = store.search_knowledge(owner_id, clean_symbol, bot_id=bot_id, limit=5)
    # Exclude prior auto-logged event notes when looking for the core thesis
    core_items = [item for item in existing if "事件回流" not in (item.get("tags") or [])] or existing
    has_prior_thesis = len(core_items) > 0
    prior_thesis = "\n\n".join(
        f"《{item.get('title', '')}》：{item.get('summary') or str(item.get('content') or '')[:500]}"
        for item in core_items[:3]
    ) or f"暂无 {clean_symbol} 既有知识库论点，仅按事件本身评估风险。"

    if runtime_config is None:
        try:
            import api.main as main

            runtime_config = main.settings_store.build_runtime_config(main.stock_service.config)
        except Exception:
            runtime_config = None

    assessment = None
    if has_prior_thesis and runtime_config is not None:
        assessment = await _llm_thesis_verdict(
            runtime_config,
            symbol=clean_symbol,
            prior_thesis=prior_thesis,
            event_title=event_title,
            event_body=event_body,
        )
    if assessment is None:
        assessment = deterministic_thesis_verdict(prior_thesis, f"{event_title}\n{event_body}")

    verdict = assessment["verdict"]
    confidence = float(assessment["confidence"])
    rationale = assessment["rationale"]
    suggested_action = assessment["suggested_action"]

    # Guard against duplicate write-back of identical event title
    note_title = f"[事件回流·{_verdict_cn(verdict)}] {clean_symbol} · {event_title[:90]}".strip()
    already_logged = any(item.get("title") == note_title for item in existing)
    knowledge_item_id: str | None = None
    if not already_logged:
        note_content = (
            f"### 触发事件\n- **标题**：{event_title}\n- **详情**：{event_body}\n"
            + (f"- **来源**：{event_url}\n" if event_url else "")
            + f"\n### 闭环逻辑重估结论\n"
            f"- **判定结果**：`{verdict}`（{_verdict_cn(verdict)}，置信度 {confidence:.0%}）\n"
            f"- **对比分析**：{rationale}\n"
            f"- **跟踪建议**：{suggested_action}\n"
        )
        if core_items:
            note_content += "\n### 参比既有知识库论点\n" + "\n".join(
                f"- 《{c.get('title')}》" for c in core_items[:3]
            )
        created = store.create_knowledge_item(
            owner_id,
            title=note_title,
            kind="manual_note",
            content=note_content,
            summary=f"[{_verdict_cn(verdict)}] {rationale}"[:240],
            symbol=clean_symbol or None,
            tags=["事件回流", f"论点:{verdict}"],
            origin_url=event_url,
            bot_id=bot_id,
        )
        knowledge_item_id = str(created.get("id") or "")

    alert_notification_id: str | None = None
    should_alert = (verdict == "FALSIFY" and has_prior_thesis) or (
        verdict == "STRENGTHEN" and has_prior_thesis and confidence >= 0.75
    )
    if should_alert and bot_id:
        severity = "critical" if verdict == "FALSIFY" else "warning"
        prefix = "[逻辑证伪预警]" if verdict == "FALSIFY" else "[逻辑强化信号]"
        alert_body = (
            f"标的 {clean_symbol} 触发事件「{event_title[:120]}」，经比对既有知识库论点《{core_items[0].get('title')}》判定为 {verdict}（置信度 {confidence:.0%}）。\n"
            f"原因：{rationale}\n建议：{suggested_action}"
        )
        notif = store.create_notification(
            owner_id,
            bot_id=bot_id,
            monitor_id=monitor_id,
            title=f"{prefix} {clean_symbol} · {event_title[:80]}",
            body=alert_body,
            severity=severity,
        )
        alert_notification_id = str(notif.get("id") or "")

    return {
        "verdict": verdict,
        "confidence": confidence,
        "rationale": rationale,
        "suggested_action": suggested_action,
        "has_prior_thesis": has_prior_thesis,
        "knowledge_item_id": knowledge_item_id,
        "alert_notification_id": alert_notification_id,
    }
