"""Deterministic rule + LLM dual-calibrated confidence scoring for Deep Research."""

from __future__ import annotations

from typing import Literal
from urllib.parse import urlparse

from api.deep_research.prompts import format_authority_label
from api.deep_research.schemas import Citation, ConfidenceBadge

_LEVEL_RANK: dict[str, int] = {"low": 0, "medium": 1, "high": 2}


def _normalize_host(citation: Citation) -> str:
    try:
        host = urlparse(citation.url).netloc.lower().strip()
        if host.startswith("www."):
            host = host[4:]
        if host:
            return host
    except Exception:
        pass
    if citation.site_name and citation.site_name.strip():
        return citation.site_name.strip().lower()
    return f"source-{citation.id}"


def _short_authority_name(authority: int) -> str:
    if authority >= 4:
        return "官方财报/公告"
    if authority == 3:
        return "主流券商/机构"
    if authority >= 1:
        return "财经媒体"
    return "一般网页"


def compute_confidence(
    source_ids: list[int],
    citations: dict[int, Citation],
    llm_level: str | None = None,
    llm_reason: str = "",
) -> ConfidenceBadge:
    """Calibrate confidence from source authority, independent domain count, and LLM caution."""
    valid_ids: list[int] = []
    seen_ids: set[int] = set()
    for sid in source_ids:
        if isinstance(sid, int) and sid in citations and sid not in seen_ids:
            seen_ids.add(sid)
            valid_ids.append(sid)

    if not valid_ids:
        score = 15
        final_level: Literal["high", "medium", "low"] = "low"
        reason_tail = f" · {llm_reason.strip()}" if llm_reason.strip() else ""
        return ConfidenceBadge(
            level=final_level,
            score=score,
            corroborating_sources=0,
            max_authority=0,
            rationale=f"暂无有效编号信源交叉印证{reason_tail}",
        )

    matched = [citations[sid] for sid in valid_ids]
    unique_domains = {_normalize_host(c) for c in matched}
    corroborating = len(unique_domains)
    max_auth = max((int(c.authority) for c in matched), default=0)
    high_auth_domains = {_normalize_host(c) for c in matched if int(c.authority) >= 3}

    if max_auth >= 4:
        base_score = 50
    elif max_auth == 3:
        base_score = 40
    elif max_auth == 2:
        base_score = 28
    else:
        base_score = 18

    if corroborating >= 4:
        domain_bonus = 38
    elif corroborating == 3:
        domain_bonus = 30
    elif corroborating == 2:
        domain_bonus = 18
    else:
        domain_bonus = 6

    auth_bonus = 12 if len(high_auth_domains) >= 2 else 0
    raw_score = max(15, min(98, base_score + domain_bonus + auth_bonus))

    if raw_score >= 75:
        rule_level: Literal["high", "medium", "low"] = "high"
    elif raw_score >= 48:
        rule_level = "medium"
    else:
        rule_level = "low"

    final_level = rule_level
    final_score = raw_score
    normalized_llm = (llm_level or "").strip().lower()
    if normalized_llm in _LEVEL_RANK:
        if _LEVEL_RANK[normalized_llm] < _LEVEL_RANK[rule_level]:
            final_level = normalized_llm  # type: ignore[assignment]
            if final_level == "medium":
                final_score = min(raw_score, 72)
            elif final_level == "low":
                final_score = min(raw_score, 45)
        elif corroborating < 2 and rule_level == "low":
            final_level = "low"

    auth_desc = _short_authority_name(max_auth)
    rationale = f"{corroborating} 个独立信源交叉印证 · 最高信源：{auth_desc}（{format_authority_label(max_auth).split('(')[0]}）"
    if llm_reason.strip():
        rationale = f"{rationale} · {llm_reason.strip()}"

    return ConfidenceBadge(
        level=final_level,
        score=final_score,
        corroborating_sources=corroborating,
        max_authority=max_auth,
        rationale=rationale,
    )
