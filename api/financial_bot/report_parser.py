"""Research report parser (PDF / TXT / MD), Source Guide generator (N1), and Research Gap Diagnostician (N4)."""

from __future__ import annotations

import io
import json
import logging
import re
from typing import Any

import httpx

logger = logging.getLogger(__name__)

_HEADING_RE = re.compile(
    r"^(?:#{1,3}\s+.+|第[一二三四五六七八九十百0-9]+[章节部分][：:\s]?.*|[0-9]+(?:\.[0-9]+)?[\s、.]+[^\d\s].{2,40})$"
)
_SYMBOL_RE = re.compile(
    r"\b(\d{5}\.HK|(?:sh|sz|bj)\d{6}|\d{6}\.(?:SS|SZ|SH|BJ)|US\.[A-Z][A-Z0-9.-]{0,10})\b",
    re.IGNORECASE,
)


def _detect_symbol(text: str, symbol_hint: str | None) -> str | None:
    if (symbol_hint or "").strip():
        return symbol_hint.strip().upper()
    m = _SYMBOL_RE.search(text or "")
    if m:
        code = m.group(1)
        return code.lower() if code.lower().startswith(("sh", "sz", "bj")) else code.upper()
    if "腾讯" in text:
        return "00700.HK"
    if "英伟达" in text or "NVIDIA" in text.upper():
        return "US.NVDA"
    if "茅台" in text:
        return "sh600519"
    if "苹果" in text or "APPLE" in text.upper():
        return "US.AAPL"
    return None


def extract_document_structure(filename: str, raw_bytes: bytes) -> dict[str, Any]:
    """Extract clean text, page metrics, and chapter sections from PDF / TXT / MD bytes."""
    lower = (filename or "").lower()
    sections: list[dict[str, Any]] = []
    full_pages: list[str] = []

    if lower.endswith(".pdf"):
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(raw_bytes))
        page_count = len(reader.pages)
        for idx, page in enumerate(reader.pages):
            try:
                txt = (page.extract_text() or "").strip()
            except Exception:
                txt = ""
            full_pages.append(txt)

        # Build structured chapter index from heading cues or balanced page buckets
        current_start = 1
        current_title = "执行摘要与核心观点"
        current_buf: list[str] = []
        for idx, page_txt in enumerate(full_pages, start=1):
            lines = [ln.strip() for ln in page_txt.splitlines() if ln.strip()]
            matched_heading = next((ln[:48] for ln in lines[:6] if _HEADING_RE.match(ln)), None)
            if matched_heading and idx > 1 and (idx - current_start >= 2 or len(sections) < 6):
                sections.append({
                    "title": current_title,
                    "page_start": current_start,
                    "page_end": idx - 1,
                    "highlight": " ".join(current_buf)[:180] or "该章节包含核心数据与定性论述。",
                })
                current_start = idx
                current_title = matched_heading
                current_buf = lines[:4]
            else:
                current_buf.extend(lines[:3])

        sections.append({
            "title": current_title,
            "page_start": current_start,
            "page_end": max(current_start, page_count),
            "highlight": " ".join(current_buf)[:180] or "核心结论、风险边界与参考附表。",
        })

        # Keep first 6 pages + middle + last 2 pages as representative sample for Source Guide
        non_empty = [(i + 1, t) for i, t in enumerate(full_pages) if t]
        sample_parts: list[str] = []
        if non_empty:
            head = non_empty[:5]
            mid_idx = len(non_empty) // 2
            mid = non_empty[mid_idx:mid_idx + 2] if len(non_empty) > 7 else []
            tail = non_empty[-2:] if len(non_empty) > 9 else []
            for p_num, p_txt in [*head, *mid, *tail]:
                sample_parts.append(f"[P{p_num}]\n{p_txt[:1800]}")
        sample_text = "\n\n".join(sample_parts)[:14000]
        full_text = "\n\n".join(f"--- Page {i + 1} ---\n{t}" for i, t in enumerate(full_pages) if t)
    else:
        decoded = None
        for enc in ("utf-8", "utf-8-sig", "gb18030"):
            try:
                decoded = raw_bytes.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        if decoded is None:
            decoded = raw_bytes.decode("utf-8", errors="replace")
        full_text = decoded.strip()
        lines = full_text.splitlines()
        page_count = max(1, (len(full_text) + 1799) // 1800)
        cur_title = "正文概览"
        cur_lines: list[str] = []
        for ln in lines:
            stripped = ln.strip()
            if stripped.startswith("#"):
                if cur_lines:
                    sections.append({
                        "title": cur_title,
                        "page_start": 1,
                        "page_end": page_count,
                        "highlight": " ".join(cur_lines)[:180],
                    })
                cur_title = stripped.lstrip("# ").strip()[:50] or "章节"
                cur_lines = []
            elif stripped:
                cur_lines.append(stripped)
        if cur_lines or not sections:
            sections.append({
                "title": cur_title,
                "page_start": 1,
                "page_end": page_count,
                "highlight": (" ".join(cur_lines)[:180]) or full_text[:180],
            })
        sample_text = full_text[:14000]

    chunk_count = max(1, (len(full_text) + 999) // 1000)
    return {
        "filename": filename,
        "page_count": max(1, page_count),
        "char_count": len(full_text),
        "chunk_count": chunk_count,
        "sections": sections[:10],
        "sample_text": sample_text or full_text[:14000],
        "full_text": full_text[:28000],
    }


def _fallback_source_guide(filename: str, parsed: dict[str, Any], symbol_hint: str | None) -> dict[str, Any]:
    sample = parsed.get("sample_text") or ""
    symbol = _detect_symbol(f"{filename}\n{sample}", symbol_hint)
    base_title = re.sub(r"\.(pdf|txt|md)$", "", filename, flags=re.IGNORECASE).strip() or "上传研报"
    sections = parsed.get("sections") or []
    first_excerpt = re.sub(r"\s+", " ", sample).strip()[:240]
    tags = ["深度研报", f"{parsed.get('page_count', 1)}页资料"]
    if symbol:
        tags.append(symbol)
    if re.search(r"毛利|盈利|估值|PE|现金流", sample, re.IGNORECASE):
        tags.append("财务估值")
    if re.search(r"风险|壁垒|竞争|监管", sample, re.IGNORECASE):
        tags.append("竞争与风险")

    key_points = [
        f"文档共 {parsed.get('page_count', 1)} 页、切分为 {parsed.get('chunk_count', 1)} 个语义检索块（{len(sections)} 个主要章节）。",
    ]
    for sec in sections[:3]:
        key_points.append(f"【{sec['title']}】(P{sec['page_start']}-P{sec['page_end']})：{sec.get('highlight', '')[:90]}")
    if first_excerpt:
        key_points.append(f"开篇核心脉络：{first_excerpt[:110]}…")

    target_label = symbol or f"《{base_title}》"
    return {
        "title": base_title[:160],
        "symbol": symbol,
        "tags": tags[:6],
        "summary": (
            f"已解析研报《{base_title}》（共 {parsed.get('page_count', 1)} 页 / {parsed.get('chunk_count', 1)} 片段）。"
            + (f" 核心摘录：{first_excerpt[:150]}" if first_excerpt else "")
        ),
        "key_points": key_points[:5],
        "suggested_questions": [
            f"仅依据这份研报，{target_label} 最核心的增长驱动力和关键假设是什么？",
            f"研报中提到了哪些可能导致逻辑证伪的下行风险或财务口径边界？",
            f"请把报告里的关键指标与同业对比拆解成一份可执行跟踪清单。",
            f"基于此研报帮我在个人知识库建立持续盯盘观察点。",
        ],
        "sections": sections,
    }


async def generate_source_guide(
    filename: str,
    parsed: dict[str, Any],
    *,
    symbol_hint: str | None = None,
    runtime_config: Any = None,
) -> dict[str, Any]:
    """Generate a NotebookLM-style Source Guide (summary, key insights, suggested questions, tags)."""
    fallback = _fallback_source_guide(filename, parsed, symbol_hint)
    api_key = str(getattr(runtime_config, "llm_api_key", "") or "").strip()
    if not api_key or api_key.startswith("test") or not (parsed.get("sample_text") or "").strip():
        return fallback

    base_url = str(getattr(runtime_config, "llm_base_url", "") or "https://api.deepseek.com").rstrip("/")
    model = str(getattr(runtime_config, "llm_model", "") or "deepseek-chat")
    endpoint = base_url if base_url.endswith("/chat/completions") else (f"{base_url}/chat/completions" if base_url.endswith("/v1") else f"{base_url}/v1/chat/completions")

    sys_prompt = (
        "你是个人投研知识库的「来源导读助手（Source Guide）」。请阅读上传的研报/财报节选与章节结构，输出严格 JSON：\n"
        '{"title":"精炼文档标题(≤60字)","symbol":"主关联股票代码如 00700.HK / US.NVDA / sh600519 或 null",'
        '"tags":["标签1","标签2"],"summary":"120字以内来源导读摘要",'
        '"key_points":["核心发现1","核心发现2","核心发现3"],'
        '"suggested_questions":["基于本报告的关键追问1","关键追问2","关键追问3"]}\n'
        "只输出 JSON。"
    )
    user_payload = json.dumps(
        {
            "filename": filename,
            "symbol_hint": symbol_hint,
            "page_count": parsed.get("page_count"),
            "sections": parsed.get("sections", [])[:8],
            "sample_text": (parsed.get("sample_text") or "")[:9000],
        },
        ensure_ascii=False,
    )
    try:
        from ashare.config import should_disable_thinking

        body: dict[str, Any] = {
            "model": model,
            "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": user_payload}],
            "response_format": {"type": "json_object"},
            "temperature": 0.2,
            "max_tokens": 900,
        }
        if should_disable_thinking(model, base_url):
            body["thinking"] = {"type": "disabled"}
        async with httpx.AsyncClient(timeout=25.0, trust_env=False) as client:
            resp = await client.post(
                endpoint,
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json=body,
            )
            if resp.status_code != 200:
                return fallback
            raw = ((resp.json().get("choices") or [{}])[0].get("message") or {}).get("content") or ""
            data = json.loads(raw)
            return {
                "title": str(data.get("title") or fallback["title"])[:160],
                "symbol": (str(data.get("symbol") or "").strip().upper() or fallback["symbol"]) if data.get("symbol") else fallback["symbol"],
                "tags": [str(t).strip()[:24] for t in (data.get("tags") or fallback["tags"]) if str(t).strip()][:6] or fallback["tags"],
                "summary": str(data.get("summary") or fallback["summary"])[:500],
                "key_points": [str(p).strip()[:200] for p in (data.get("key_points") or fallback["key_points"]) if str(p).strip()][:6],
                "suggested_questions": [str(q).strip()[:160] for q in (data.get("suggested_questions") or fallback["suggested_questions"]) if str(q).strip()][:4],
                "sections": parsed.get("sections") or [],
            }
    except Exception as exc:  # noqa: BLE001
        logger.info("Source guide LLM fallback for %s: %s", filename, exc)
        return fallback


def diagnose_research_gaps(
    items: list[dict[str, Any]],
    monitors: list[dict[str, Any]],
    *,
    symbol: str | None = None,
) -> dict[str, Any]:
    """N4: Diagnose what research angles are covered vs missing and propose concrete next steps."""
    clean_sym = (symbol or "").strip().upper() or None
    scoped_items = [it for it in items if not clean_sym or str(it.get("symbol") or "").upper() == clean_sym] or items
    if not clean_sym:
        inferred = next((str(it.get("symbol") or "").upper() for it in scoped_items if it.get("symbol")), None)
        clean_sym = inferred

    kinds = {str(it.get("kind") or "") for it in scoped_items}
    text_blob = " ".join(
        f"{it.get('title', '')} {' '.join(it.get('tags') or [])} {it.get('summary', '')}"
        for it in scoped_items
    ).lower()

    has_primary = bool(kinds & {"uploaded_report", "studio_brief", "studio_report", "qa_note"})
    has_skeptic = "studio_outline" in kinds or any(w in text_blob for w in ("排雷", "做空", "证伪", "核验", "short_seller", "falsify"))
    has_quant_visual = bool(kinds & {"studio_table", "studio_infographic"})
    has_deep_research = "deep_research" in kinds or "deepresearch" in text_blob
    active_monitors = [
        m for m in monitors
        if m.get("status") == "active" and (not clean_sym or str(m.get("symbol") or "").upper() == clean_sym)
    ]
    has_monitor = len(active_monitors) > 0

    checks = [
        ("深度研报 / 核心纪要", has_primary),
        ("做空排雷 / 论点证伪审视", has_skeptic),
        ("同业对比表 / 视觉信息图", has_quant_visual),
        ("持续盯盘与异动回流", has_monitor),
        ("Google Deep Research 外部扩源", has_deep_research),
    ]
    covered = [label for label, ok in checks if ok]
    gaps = [label for label, ok in checks if not ok]
    coverage_score = int(round((len(covered) / len(checks)) * 100))

    target_label = clean_sym or "当前研究组合"
    suggestions: list[dict[str, Any]] = []
    if not has_primary:
        suggestions.append({
            "id": "gap-upload",
            "title": "上传 PDF 研报或先沉淀一份核心研究简报",
            "reason": "个人知识库尚缺一手研报/核心论点，上传后可生成导读并作为后续逻辑证伪对比基准。",
            "badge": "基础拼图",
            "action_type": "upload_report",
            "symbol": clean_sym,
            "prompt": "",
        })
    if not has_skeptic:
        suggestions.append({
            "id": "gap-skeptic",
            "title": f"用「做空排雷视角」审计 {target_label} 的潜在风险",
            "reason": "当前知识库偏重正向叙事或基础记录，缺少财务现金流背离、毛利承压与核心假设证伪点检查。",
            "badge": "强烈建议",
            "action_type": "ask_agent",
            "symbol": clean_sym,
            "prompt": f"请结合我知识库已有资料，用「做空排雷与风险审计」视角检查 {target_label} 最致命的 3 个潜在漏洞与证伪触发条件：",
        })
    if not has_monitor:
        suggestions.append({
            "id": "gap-monitor",
            "title": f"将 {target_label} 研究假设转化为定时盯盘规则",
            "reason": "尚未配置生效中的价格/公告盯盘；提炼盯盘后，异动事件将自动与知识库论点比对并触发证伪预警。",
            "badge": "闭环关键",
            "action_type": "handoff_monitor",
            "symbol": clean_sym,
            "prompt": "",
        })
    if not has_deep_research:
        suggestions.append({
            "id": "gap-deep-research",
            "title": f"对 {target_label} 启动 Google Deep Research 扩充外部来源",
            "reason": "通过 Deep Research 自动检索跨语言机构观点、行业供应链与财报原文，避免单一来源盲区。",
            "badge": "外部拓展",
            "action_type": "deep_research",
            "symbol": clean_sym,
            "prompt": f"{target_label} 最新竞争格局、毛利率预期差与供应链关键风险深度调研",
        })
    if not has_quant_visual:
        suggestions.append({
            "id": "gap-table",
            "title": f"让助手整理 {target_label} 的同业估值与指标对比表",
            "reason": "尚未沉淀结构化同业对比表或视觉信息图，补充横向口径有助于识别估值锚点。",
            "badge": "量化口径",
            "action_type": "ask_agent",
            "symbol": clean_sym,
            "prompt": f"请拉取 {target_label} 及 2 家核心同业的最新行情与财务指标，在沙箱中输出可对比的 Markdown 表格与风险排序：",
        })

    return {
        "symbol": clean_sym,
        "coverage_score": coverage_score,
        "covered": covered,
        "gaps": gaps,
        "suggestions": suggestions[:4],
    }
