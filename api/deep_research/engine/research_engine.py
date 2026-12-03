import asyncio
import json
import logging
import re
import time
from collections.abc import AsyncGenerator
from datetime import datetime
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from openai import AsyncOpenAI

from api.deep_research.clients.deepseek_tools import DeepSeekAuthError, DeepSeekToolsClient
from api.deep_research.config import Settings
from api.deep_research.engine.confidence import compute_confidence
from api.deep_research.prompts import (
    build_cross_verify_messages,
    build_extractor_messages,
    build_follow_up_messages,
    build_planner_messages,
    build_reflector_messages,
    build_synthesizer_messages,
    format_authority_label,
)
from api.deep_research.schemas import (
    Citation,
    ConsensusItem,
    CrossVerificationResult,
    DivergencePoint,
    DivergenceSide,
    EvidenceItem,
    PortfolioImpactItem,
    ReflectionResult,
    ResearchPlan,
    SearchResultItem,
    ViewpointClaim,
)

logger = logging.getLogger(__name__)

_TRACKING_PARAMS_PREFIX = ("utm_", "spm", "fbclid", "gclid")
_TRAILING_REF_SECTION_RE = re.compile(
    r"\n+#{1,3}\s*(?:参考来源|参考文献|参考资料|References|Sources)\b[\s\S]*$",
    re.IGNORECASE,
)
_BODY_CITE_GROUP_RE = re.compile(r"\[(\d+(?:\s*,\s*\d+)*)\](?!\()")


def reconcile_report_citations(
    markdown: str,
    citations: dict[int, Citation],
    cross_verification: CrossVerificationResult | None = None,
) -> tuple[str, list[Citation], CrossVerificationResult | None]:
    """Strip hallucinated tail reference sections and renumber body/matrix citations strictly [1..K]."""
    cleaned_md = _TRAILING_REF_SECTION_RE.sub("", markdown or "").rstrip()
    old_to_new: dict[int, int] = {}

    for match in _BODY_CITE_GROUP_RE.finditer(cleaned_md):
        for raw_part in match.group(1).split(","):
            try:
                cid = int(raw_part.strip())
            except ValueError:
                continue
            if cid in citations and cid not in old_to_new:
                old_to_new[cid] = len(old_to_new) + 1

    def _rewrite_bracket(match: re.Match[str]) -> str:
        mapped: list[int] = []
        seen_local: set[int] = set()
        for raw_part in match.group(1).split(","):
            try:
                cid = int(raw_part.strip())
            except ValueError:
                continue
            new_cid = old_to_new.get(cid)
            if new_cid and new_cid not in seen_local:
                seen_local.add(new_cid)
                mapped.append(new_cid)
        return "".join(f"[{nid}]" for nid in mapped)

    reconciled_md = _BODY_CITE_GROUP_RE.sub(_rewrite_bracket, cleaned_md)
    final_citations = [
        citations[old_id].model_copy(update={"id": new_id})
        for old_id, new_id in sorted(old_to_new.items(), key=lambda kv: kv[1])
    ]

    if cross_verification is None:
        return reconciled_md, final_citations, None

    def _remap_ids(ids: list[int]) -> list[int]:
        out: list[int] = []
        seen_local: set[int] = set()
        for old_id in ids:
            new_id = old_to_new.get(old_id)
            if new_id and new_id not in seen_local:
                seen_local.add(new_id)
                out.append(new_id)
        return out

    def _remap_single(old_id: int) -> int:
        return old_to_new.get(old_id, 0)

    remapped_cv = CrossVerificationResult(
        overall_confidence=cross_verification.overall_confidence,
        institution_count=cross_verification.institution_count,
        viewpoints=[
            vp.model_copy(update={"source_id": _remap_single(vp.source_id)})
            for vp in cross_verification.viewpoints
            if vp.source_id in old_to_new
        ],
        consensus=[
            c.model_copy(update={"source_ids": _remap_ids(c.source_ids)})
            for c in cross_verification.consensus
        ],
        divergences=[
            d.model_copy(
                update={
                    "bull_side": d.bull_side.model_copy(update={"source_id": _remap_single(d.bull_side.source_id)}),
                    "bear_side": d.bear_side.model_copy(update={"source_id": _remap_single(d.bear_side.source_id)}),
                    "source_ids": _remap_ids(d.source_ids),
                }
            )
            for d in cross_verification.divergences
        ],
        portfolio_impacts=[
            p.model_copy(update={"source_ids": _remap_ids(p.source_ids)})
            for p in cross_verification.portfolio_impacts
        ],
    )
    return reconciled_md, final_citations, remapped_cv


def _parse_json_object(raw: str | None) -> dict[str, Any]:
    """Parse JSON response from LLM, stripping optional Markdown code fences."""
    if not raw:
        return {}
    text = raw.strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.DOTALL)
    if fence_match:
        text = fence_match.group(1)
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        brace_start = text.find("{")
        brace_end = text.rfind("}")
        if brace_start != -1 and brace_end > brace_start:
            try:
                parsed = json.loads(text[brace_start : brace_end + 1])
                return parsed if isinstance(parsed, dict) else {}
            except json.JSONDecodeError:
                return {}
        return {}


def _normalize_url(url: str) -> str:
    """Normalize URL for reliable global deduplication."""
    raw = url.strip()
    if not raw:
        return ""
    try:
        parsed = urlparse(raw)
        scheme = (parsed.scheme or "https").lower()
        netloc = parsed.netloc.lower()
        path = parsed.path.rstrip("/") or "/"
        filtered_query = [
            (k, v)
            for k, v in parse_qsl(parsed.query, keep_blank_values=False)
            if not k.lower().startswith(_TRACKING_PARAMS_PREFIX)
        ]
        query_str = urlencode(filtered_query)
        return urlunparse((scheme, netloc, path, "", query_str, ""))
    except Exception:
        return raw


def _sanitize_queries(queries: list[str], exclude: set[str] | None = None, limit: int = 5) -> list[str]:
    seen = set(exclude or set())
    cleaned: list[str] = []
    for q in queries:
        item = " ".join(str(q).strip().split())[:128]
        key = item.lower()
        if item and key not in seen:
            seen.add(key)
            cleaned.append(item)
        if len(cleaned) >= limit:
            break
    return cleaned


_VALID_STANCES = {"bullish", "neutral", "bearish"}
_VALID_RELATIONS = {"direct", "supply_chain", "competitor", "macro_sector", "watch"}
_VALID_IMPACTS = {"positive", "neutral", "negative", "mixed"}


def _parse_stance(raw: Any) -> str:
    val = str(raw or "").strip().lower()
    if val in _VALID_STANCES:
        return val
    if any(k in val for k in ("bull", "buy", "overweight", "看多", "买入", "增持", "推荐")):
        return "bullish"
    if any(k in val for k in ("bear", "sell", "underweight", "看空", "谨慎", "减持", "卖出")):
        return "bearish"
    return "neutral"


def _sanitize_source_ids(raw: Any, citations: dict[int, Citation], fallback_id: int | None = None) -> list[int]:
    out: list[int] = []
    seen: set[int] = set()
    items = raw if isinstance(raw, list) else ([raw] if isinstance(raw, int) else [])
    for item in items:
        try:
            sid = int(item)
        except (TypeError, ValueError):
            continue
        if sid in citations and sid not in seen:
            seen.add(sid)
            out.append(sid)
    if not out and fallback_id is not None and fallback_id in citations:
        out.append(fallback_id)
    return out


class ResearchEngine:
    """5-stage asynchronous Deep Research state machine."""

    def __init__(
        self,
        llm_client: AsyncOpenAI,
        tools_client: DeepSeekToolsClient,
        settings: Settings,
        follow_up_timeout: float = 5.0,
    ) -> None:
        self.llm = llm_client
        self.tools = tools_client
        self.settings = settings
        self.follow_up_timeout = follow_up_timeout
        self._llm_semaphore = asyncio.Semaphore(settings.max_concurrency)

    async def _chat_json(
        self,
        messages: list[dict[str, str]],
        max_tokens: int | None = None,
    ) -> dict[str, Any]:
        kwargs: dict[str, Any] = {
            "model": self.settings.deepseek_model,
            "messages": messages,
            "response_format": {"type": "json_object"},
            "temperature": 0.2,
        }
        if max_tokens is not None:
            kwargs["max_tokens"] = max_tokens

        async with self._llm_semaphore:
            response = await self.llm.chat.completions.create(**kwargs)
        content = response.choices[0].message.content if response.choices else ""
        return _parse_json_object(content)

    async def _plan(
        self,
        query: str,
        current_date: str,
        watchlist_symbols: list[str] | None = None,
    ) -> ResearchPlan:
        messages = build_planner_messages(query, current_date, watchlist_symbols=watchlist_symbols)
        data = await self._chat_json(messages)

        goal = str(data.get("research_goal") or f"围绕「{query}」开展深度调研与多维分析").strip()
        raw_outline = data.get("outline") or []
        outline = [str(x).strip() for x in raw_outline if str(x).strip()]
        if not outline:
            outline = [
                "核心结论与研究框架",
                "多家机构观点交叉验证与核心分歧",
                "基本面与核心驱动力拆解",
                "风险与关键反转信号",
            ]
        watchlist = [s.strip() for s in (watchlist_symbols or []) if s.strip()]
        if watchlist and not any("持仓" in x or "自选" in x for x in outline):
            outline.append("关联持仓 / 自选股深度解读")

        raw_queries = data.get("queries") or []
        queries = _sanitize_queries([str(x) for x in raw_queries], limit=5)
        if not queries:
            queries = [query.strip()[:128]]

        return ResearchPlan(research_goal=goal, outline=outline, queries=queries)

    async def _extract_one(
        self,
        query: str,
        outline: list[str],
        citation: Citation,
    ) -> EvidenceItem | None:
        raw_text = citation.content.strip()
        if raw_text:
            text_for_llm = raw_text[:4000]
        else:
            text_for_llm = (citation.summary or citation.snippet).strip()

        if not text_for_llm:
            return None

        messages = build_extractor_messages(
            query=query,
            outline=outline,
            source_id=citation.id,
            title=citation.title,
            url=citation.url,
            date=citation.date,
            authority=citation.authority,
            text=text_for_llm,
        )

        facts: list[str] = []
        claims: list[ViewpointClaim] = []
        authority_label = format_authority_label(citation.authority)
        date_str = citation.date or "未知日期"
        try:
            data = await self._chat_json(messages)
            raw_facts = data.get("facts") or []
            for fact in raw_facts:
                fact_str = str(fact).strip()
                if not fact_str:
                    continue
                prefix = f"[{citation.id}]"
                if not fact_str.startswith(prefix) and prefix not in fact_str:
                    fact_str = f"{prefix}[{authority_label}][{date_str}] {fact_str}"
                facts.append(fact_str)

            raw_claims = data.get("claims") or []
            if isinstance(raw_claims, list):
                for item in raw_claims[:4]:
                    if not isinstance(item, dict):
                        continue
                    inst = str(item.get("institution") or citation.site_name or "").strip()[:60]
                    claim_text = str(item.get("claim") or "").strip()[:240]
                    if not inst or not claim_text:
                        continue
                    topic = str(item.get("topic") or "核心观点").strip()[:48]
                    quote = str(item.get("quote") or "").strip()[:120]
                    claims.append(
                        ViewpointClaim(
                            institution=inst,
                            stance=_parse_stance(item.get("stance")),  # type: ignore[arg-type]
                            topic=topic,
                            claim=claim_text,
                            quote=quote,
                            source_id=citation.id,
                            authority=citation.authority,
                            date=citation.date,
                        )
                    )
        except Exception as exc:
            logger.warning("Extractor failed for source [%d]: %s", citation.id, exc)

        if not facts:
            fallback_text = (citation.summary or citation.snippet).strip()[:500]
            if fallback_text:
                facts = [f"[{citation.id}][{authority_label}][{date_str}] {fallback_text}"]

        if not facts and not claims:
            return None

        return EvidenceItem(
            source_id=citation.id,
            title=citation.title,
            url=citation.url,
            date=citation.date,
            authority=citation.authority,
            facts=facts,
            claims=claims,
        )

    async def _reflect(
        self,
        query: str,
        current_date: str,
        outline: list[str],
        evidence_pool: list[EvidenceItem],
        searched_queries: list[str],
        loop: int,
    ) -> ReflectionResult:
        evidence_lines: list[str] = []
        for item in evidence_pool:
            facts_preview = "\n".join(f"  - {f}" for f in item.facts[:6])
            evidence_lines.append(
                f"[{item.source_id}] {item.title} (日期: {item.date or '未知'} | authority={item.authority})\n{facts_preview}"
            )
        evidence_summary = "\n\n".join(evidence_lines) or "暂无有效证据。"

        messages = build_reflector_messages(
            query=query,
            current_date=current_date,
            outline=outline,
            evidence_summary=evidence_summary,
            searched_queries=searched_queries,
            loop=loop,
            max_loops=self.settings.max_loops,
        )
        data = await self._chat_json(messages)

        is_sufficient = bool(data.get("is_sufficient", True))
        missing_info = str(data.get("missing_info") or "").strip()
        raw_follow_up = data.get("follow_up_queries") or []
        searched_lower = {q.lower() for q in searched_queries}
        follow_up = _sanitize_queries(
            [str(x) for x in raw_follow_up],
            exclude=searched_lower,
            limit=4,
        )
        if not follow_up:
            is_sufficient = True

        return ReflectionResult(
            is_sufficient=is_sufficient,
            missing_info=missing_info,
            follow_up_queries=follow_up,
        )

    async def _generate_follow_ups(
        self,
        query: str,
        goal: str,
        outline: list[str],
        report_text: str,
    ) -> list[str]:
        """Generate 3 high-value follow-up questions with a strict 5s timeout."""
        if not report_text.strip():
            return []

        excerpt = report_text.strip()[:2500]
        messages = build_follow_up_messages(
            query=query,
            goal=goal,
            outline=outline,
            report_excerpt=excerpt,
        )
        try:
            data = await asyncio.wait_for(
                self._chat_json(messages, max_tokens=300),
                timeout=self.follow_up_timeout,
            )
            raw_questions = data.get("questions") or []
            questions = [str(q).strip() for q in raw_questions if str(q).strip()]
            return questions[:3]
        except asyncio.TimeoutError:
            logger.warning("Follow-up generator timed out after %.1fs", self.follow_up_timeout)
            return []
        except Exception as exc:
            logger.warning("Follow-up generator failed: %s", exc)
            return []

    async def _cross_verify(
        self,
        query: str,
        current_date: str,
        citations: dict[int, Citation],
        evidence_pool: list[EvidenceItem],
        watchlist_symbols: list[str] | None = None,
        portfolio_note: str = "",
    ) -> tuple[CrossVerificationResult, str]:
        """Cross-verify multi-source institutional claims, extract divergences, and score confidence."""
        valid_ids = sorted(citations.keys())
        fallback_id = valid_ids[0] if valid_ids else None

        collected_claims: list[ViewpointClaim] = []
        seen_claim_keys: set[tuple[str, str]] = set()
        for item in sorted(evidence_pool, key=lambda x: (-x.authority, x.source_id)):
            for claim in item.claims:
                key = (claim.institution.strip().lower(), claim.claim.strip()[:40].lower())
                if key in seen_claim_keys:
                    continue
                seen_claim_keys.add(key)
                collected_claims.append(claim)
        viewpoints = collected_claims[:30]

        claims_lines = [
            f"- [{c.source_id}][{c.institution}][{c.stance}][议题:{c.topic}] {c.claim}"
            + (f"（原文：「{c.quote}」）" if c.quote else "")
            for c in viewpoints
        ]
        claims_text = "\n".join(claims_lines)

        evidence_lines: list[str] = []
        for item in evidence_pool:
            facts_preview = "\n".join(f"  - {f}" for f in item.facts[:4])
            evidence_lines.append(
                f"[{item.source_id}] {item.title} (authority={item.authority}, date={item.date or '未知'})\n{facts_preview}"
            )
        evidence_summary = "\n\n".join(evidence_lines) or "暂无证据。"

        clean_watchlist = [s.strip() for s in (watchlist_symbols or []) if s.strip()]
        raw: dict[str, Any] = {}
        if valid_ids:
            try:
                messages = build_cross_verify_messages(
                    query=query,
                    current_date=current_date,
                    claims_text=claims_text,
                    evidence_summary=evidence_summary,
                    valid_source_ids=valid_ids,
                    watchlist_symbols=clean_watchlist,
                    portfolio_note=portfolio_note,
                )
                raw = await self._chat_json(messages)
            except Exception as exc:
                logger.warning("Cross-verification stage failed, using deterministic fallback: %s", exc)

        consensus: list[ConsensusItem] = []
        for idx, c in enumerate(raw.get("consensus") or []):
            if not isinstance(c, dict):
                continue
            topic = str(c.get("topic") or f"核心共识 {idx + 1}").strip()[:80]
            summary = str(c.get("summary") or "").strip()[:320]
            if not summary:
                continue
            insts = [str(x).strip() for x in (c.get("supporting_institutions") or []) if str(x).strip()][:8]
            sids = _sanitize_source_ids(c.get("source_ids"), citations, fallback_id=fallback_id)
            conf = compute_confidence(
                sids,
                citations,
                llm_level=str(c.get("llm_confidence") or ""),
                llm_reason=str(c.get("confidence_reason") or ""),
            )
            consensus.append(
                ConsensusItem(
                    topic=topic,
                    summary=summary,
                    supporting_institutions=insts,
                    source_ids=sids,
                    confidence=conf,
                )
            )

        divergences: list[DivergencePoint] = []
        for idx, d in enumerate(raw.get("divergences") or []):
            if not isinstance(d, dict):
                continue
            bull_raw = d.get("bull_side") or {}
            bear_raw = d.get("bear_side") or {}
            if not isinstance(bull_raw, dict) or not isinstance(bear_raw, dict):
                continue
            bull_view = str(bull_raw.get("view") or "").strip()[:240]
            bear_view = str(bear_raw.get("view") or "").strip()[:240]
            if not bull_view or not bear_view:
                continue
            bull_sids = _sanitize_source_ids(bull_raw.get("source_id"), citations, fallback_id=fallback_id)
            bear_sids = _sanitize_source_ids(bear_raw.get("source_id"), citations, fallback_id=fallback_id)
            bull_sid = bull_sids[0] if bull_sids else (fallback_id or 0)
            bear_sid = bear_sids[0] if bear_sids else (fallback_id or 0)
            merged_sids = _sanitize_source_ids(
                list(d.get("source_ids") or []) + [bull_sid, bear_sid],
                citations,
                fallback_id=fallback_id,
            )
            conf = compute_confidence(
                merged_sids,
                citations,
                llm_level=str(d.get("llm_confidence") or ""),
                llm_reason=str(d.get("confidence_reason") or ""),
            )
            divergences.append(
                DivergencePoint(
                    id=f"div-{idx + 1}",
                    topic=str(d.get("topic") or f"核心分歧 {idx + 1}").strip()[:80],
                    dimension=str(d.get("dimension") or "多空分歧").strip()[:32],
                    bull_side=DivergenceSide(
                        institution=str(bull_raw.get("institution") or "多头阵营").strip()[:60],
                        stance=_parse_stance(bull_raw.get("stance") or "bullish"),  # type: ignore[arg-type]
                        view=bull_view,
                        key_assumption=str(bull_raw.get("key_assumption") or "").strip()[:140],
                        source_id=bull_sid,
                    ),
                    bear_side=DivergenceSide(
                        institution=str(bear_raw.get("institution") or "谨慎阵营").strip()[:60],
                        stance=_parse_stance(bear_raw.get("stance") or "bearish"),  # type: ignore[arg-type]
                        view=bear_view,
                        key_assumption=str(bear_raw.get("key_assumption") or "").strip()[:140],
                        source_id=bear_sid,
                    ),
                    verdict=str(d.get("verdict") or "有待后续财报与高频数据交叉验证。").strip()[:260],
                    verification_signal=str(d.get("verification_signal") or "关注下季度关键业绩指标兑现情况").strip()[:140],
                    confidence=conf,
                    source_ids=merged_sids,
                )
            )

        portfolio_impacts: list[PortfolioImpactItem] = []
        if clean_watchlist:
            for p in raw.get("portfolio_impacts") or []:
                if not isinstance(p, dict):
                    continue
                sym = str(p.get("symbol") or "").strip()[:48]
                summary = str(p.get("summary") or "").strip()[:280]
                if not sym or not summary:
                    continue
                rel_raw = str(p.get("relation") or "watch").strip().lower()
                relation = rel_raw if rel_raw in _VALID_RELATIONS else "watch"
                imp_raw = str(p.get("impact") or "neutral").strip().lower()
                impact = imp_raw if imp_raw in _VALID_IMPACTS else "neutral"
                sids = _sanitize_source_ids(p.get("source_ids"), citations, fallback_id=fallback_id)
                conf = compute_confidence(
                    sids,
                    citations,
                    llm_level=str(p.get("llm_confidence") or ""),
                    llm_reason=str(p.get("confidence_reason") or ""),
                )
                portfolio_impacts.append(
                    PortfolioImpactItem(
                        symbol=sym,
                        relation=relation,  # type: ignore[arg-type]
                        impact=impact,  # type: ignore[arg-type]
                        summary=summary,
                        action_hint=str(p.get("action_hint") or "结合财报与估值变动跟踪确认。").strip()[:160],
                        source_ids=sids,
                        confidence=conf,
                    )
                )

        cited_ids: list[int] = []
        seen_cited: set[int] = set()
        for sid in (
            [sid for c in consensus for sid in c.source_ids]
            + [sid for d in divergences for sid in d.source_ids]
            + [v.source_id for v in viewpoints]
            + valid_ids
        ):
            if sid in citations and sid not in seen_cited:
                seen_cited.add(sid)
                cited_ids.append(sid)

        overall_confidence = compute_confidence(
            cited_ids,
            citations,
            llm_level=str(raw.get("overall_llm_confidence") or ""),
            llm_reason=str(raw.get("overall_reason") or ""),
        )

        institutions = {
            c.institution.strip().lower()
            for c in viewpoints
            if c.institution.strip()
        }
        for d in divergences:
            if d.bull_side.institution.strip():
                institutions.add(d.bull_side.institution.strip().lower())
            if d.bear_side.institution.strip():
                institutions.add(d.bear_side.institution.strip().lower())
        for c in consensus:
            for inst in c.supporting_institutions:
                if inst.strip():
                    institutions.add(inst.strip().lower())
        institution_count = max(len(institutions), min(len(citations), len(viewpoints)))

        result = CrossVerificationResult(
            overall_confidence=overall_confidence,
            institution_count=institution_count,
            viewpoints=viewpoints,
            consensus=consensus,
            divergences=divergences,
            portfolio_impacts=portfolio_impacts,
        )

        summary_lines = [
            f"- 综合置信度：{overall_confidence.level} ({overall_confidence.score}分) — {overall_confidence.rationale}",
        ]
        for c in consensus:
            summary_lines.append(
                f"- 共识[{c.topic}]（{c.confidence.level}置信度）：{c.summary} {''.join(f'[{sid}]' for sid in c.source_ids)}"
            )
        for d in divergences:
            summary_lines.append(
                f"- 分歧[{d.dimension} · {d.topic}]：{d.bull_side.institution}({d.bull_side.view}[{d.bull_side.source_id}]) "
                f"vs {d.bear_side.institution}({d.bear_side.view}[{d.bear_side.source_id}]) | 裁决：{d.verdict} | 验证信号：{d.verification_signal}"
            )
        for p in portfolio_impacts:
            summary_lines.append(
                f"- 自选/持仓[{p.symbol}]({p.impact})：{p.summary} 建议：{p.action_hint}"
            )
        return result, "\n".join(summary_lines)

    async def run(
        self,
        query: str,
        watchlist_symbols: list[str] | None = None,
        portfolio_note: str = "",
    ) -> AsyncGenerator[dict[str, Any], None]:
        """Execute the full research state machine and yield SSE event dicts."""
        start_time = time.monotonic()
        current_date = datetime.now().strftime("%Y-%m-%d")
        clean_watchlist = [s.strip() for s in (watchlist_symbols or []) if s.strip()]

        visited_urls: set[str] = set()
        citations: dict[int, Citation] = {}
        next_source_id = 1
        evidence_pool: list[EvidenceItem] = []
        searched_queries: list[str] = []

        # Stage 1: Planner
        yield {
            "type": "status",
            "data": {"stage": "planning", "message": "正在拆解研究问题、规划机构研报检索并制定大纲..."},
        }
        plan = await self._plan(query, current_date, watchlist_symbols=clean_watchlist)
        yield {
            "type": "plan_done",
            "data": {
                "goal": plan.research_goal,
                "outline": plan.outline,
                "queries": plan.queries,
            },
        }

        current_queries = list(plan.queries)

        # Stage 2-4: Multi-loop Retrieve -> Extract -> Reflect
        for loop in range(1, self.settings.max_loops + 1):
            if not current_queries:
                break

            yield {
                "type": "status",
                "data": {
                    "stage": "searching",
                    "message": f"第 {loop} 轮检索：正在并发搜索 {len(current_queries)} 个关键词...",
                },
            }
            yield {
                "type": "search_start",
                "data": {"loop": loop, "queries": current_queries},
            }

            search_tasks = [
                self.tools.search(q, count=10, need_content=True)
                for q in current_queries
            ]
            search_batches = await asyncio.gather(*search_tasks, return_exceptions=True)
            searched_queries.extend(current_queries)

            candidates: list[SearchResultItem] = []
            for batch in search_batches:
                if isinstance(batch, DeepSeekAuthError):
                    raise batch
                if isinstance(batch, BaseException):
                    logger.warning("Search task failed: %s", batch)
                    continue
                for item in batch:
                    if item.rerank_score < self.settings.min_rerank_score:
                        continue
                    norm_url = _normalize_url(item.url)
                    if not norm_url or norm_url in visited_urls:
                        continue
                    visited_urls.add(norm_url)
                    candidates.append(item)

            # Hard circuit breaker: stop loop immediately when no new valid URLs found
            if not candidates:
                yield {
                    "type": "status",
                    "data": {
                        "stage": "reflecting",
                        "message": f"第 {loop} 轮未发现新增高相关来源，提前结束检索进入报告生成...",
                    },
                }
                break

            candidates.sort(key=lambda x: (x.rerank_score, x.authority), reverse=True)
            selected = candidates[:12]

            loop_citations: list[Citation] = []
            for item in selected:
                cid = next_source_id
                next_source_id += 1
                citation = Citation(id=cid, **item.model_dump())
                citations[cid] = citation
                loop_citations.append(citation)

            yield {
                "type": "sources_found",
                "data": {
                    "items": [
                        {
                            "id": c.id,
                            "title": c.title,
                            "url": c.url,
                            "site_name": c.site_name,
                            "site_icon": c.site_icon,
                            "snippet": c.snippet,
                            "score": round(c.rerank_score, 2),
                            "authority": c.authority,
                            "date": c.date,
                        }
                        for c in loop_citations
                    ]
                },
            }

            # Fallback Fetch for high-quality items missing content (max 5 per loop)
            to_fetch = [
                c
                for c in loop_citations
                if c.rerank_score >= self.settings.high_quality_rerank_score
                and not c.content.strip()
            ][: self.settings.max_fetch_per_loop]

            if to_fetch:
                yield {
                    "type": "status",
                    "data": {
                        "stage": "fetching",
                        "message": f"正在补抓 {len(to_fetch)} 篇高价值来源正文...",
                    },
                }

                async def _fetch_citation(cit: Citation) -> tuple[Citation, str, str]:
                    fetched = await self.tools.fetch(cit.url)
                    if fetched is None:
                        return cit, "", ""
                    return cit, fetched.title, fetched.content

                fetch_tasks = [asyncio.create_task(_fetch_citation(c)) for c in to_fetch]
                completed = 0
                total_fetch = len(fetch_tasks)
                for coro in asyncio.as_completed(fetch_tasks):
                    try:
                        cit, fetched_title, fetched_content = await coro
                    except DeepSeekAuthError:
                        for t in fetch_tasks:
                            t.cancel()
                        raise
                    except Exception as exc:
                        logger.warning("Fetch task error: %s", exc)
                        completed += 1
                        continue

                    completed += 1
                    if fetched_content.strip():
                        citations[cit.id].content = fetched_content
                        if fetched_title.strip() and citations[cit.id].title == citations[cit.id].url:
                            citations[cit.id].title = fetched_title.strip()

                    yield {
                        "type": "fetch_progress",
                        "data": {
                            "completed": completed,
                            "total": total_fetch,
                            "current_title": citations[cit.id].title,
                        },
                    }

            # Stage 3: Extractor
            yield {
                "type": "status",
                "data": {
                    "stage": "extracting",
                    "message": f"正在从第 {loop} 轮 {len(loop_citations)} 篇来源提炼关键证据...",
                },
            }
            extract_results = await asyncio.gather(
                *[self._extract_one(query, plan.outline, citations[c.id]) for c in loop_citations],
                return_exceptions=True,
            )
            for res in extract_results:
                if isinstance(res, EvidenceItem):
                    evidence_pool.append(res)

            # Hard circuit breaker: max_loops reached
            if loop >= self.settings.max_loops:
                yield {
                    "type": "reflect_done",
                    "data": {
                        "loop": loop,
                        "is_sufficient": True,
                        "missing_info": "",
                        "next_queries": [],
                    },
                }
                break

            # Stage 4: Reflector
            yield {
                "type": "status",
                "data": {
                    "stage": "reflecting",
                    "message": f"第 {loop} 轮反思：正在核查大纲覆盖度与信息缺口...",
                },
            }
            reflection = await self._reflect(
                query=query,
                current_date=current_date,
                outline=plan.outline,
                evidence_pool=evidence_pool,
                searched_queries=searched_queries,
                loop=loop,
            )
            yield {
                "type": "reflect_done",
                "data": {
                    "loop": loop,
                    "is_sufficient": reflection.is_sufficient,
                    "missing_info": reflection.missing_info,
                    "next_queries": reflection.follow_up_queries,
                },
            }

            if reflection.is_sufficient or not reflection.follow_up_queries:
                break

            current_queries = reflection.follow_up_queries

        # Stage 4.5: Cross-Verification & Confidence Calibration
        yield {
            "type": "status",
            "data": {
                "stage": "verifying",
                "message": "正在交叉验证多家机构观点、提炼分歧点并校准置信度...",
            },
        }
        cross_result, cross_verify_summary = await self._cross_verify(
            query=query,
            current_date=current_date,
            citations=citations,
            evidence_pool=evidence_pool,
            watchlist_symbols=clean_watchlist,
            portfolio_note=portfolio_note,
        )
        yield {
            "type": "cross_verify_done",
            "data": cross_result.model_dump(),
        }

        # Stage 5: Synthesizer (Streaming)
        yield {
            "type": "status",
            "data": {"stage": "synthesizing", "message": "正在整合全部证据与交叉验证裁决并流式生成深度研报..."},
        }
        yield {"type": "report_start", "data": {}}

        evidence_blocks: list[str] = []
        for item in evidence_pool:
            facts_str = "\n".join(item.facts)
            authority_label = format_authority_label(item.authority)
            evidence_blocks.append(
                f"### 来源 [{item.source_id}] {item.title}\n"
                f"URL: {item.url} | 日期: {item.date or '未知'} | 权威度: {authority_label} (authority={item.authority})\n"
                f"{facts_str}"
            )
        evidence_text = "\n\n".join(evidence_blocks) or "暂无检索到的有效证据，请明确说明信息不足。"

        synth_messages = build_synthesizer_messages(
            query=query,
            current_date=current_date,
            goal=plan.research_goal,
            outline=plan.outline,
            evidence_text=evidence_text,
            valid_source_ids=sorted(citations.keys()),
            cross_verify_summary=cross_verify_summary,
            watchlist_symbols=clean_watchlist,
            portfolio_note=portfolio_note,
        )

        stream = await self.llm.chat.completions.create(
            model=self.settings.deepseek_model,
            messages=synth_messages,  # type: ignore[arg-type]
            stream=True,
            temperature=0.3,
        )
        report_chunks: list[str] = []
        async for chunk in stream:
            if not chunk.choices:
                continue
            delta = chunk.choices[0].delta
            reasoning = getattr(delta, "reasoning_content", None)
            if reasoning:
                yield {"type": "report_thinking", "data": {"delta": reasoning}}
            content = getattr(delta, "content", None)
            if content:
                report_chunks.append(content)
                yield {"type": "report_delta", "data": {"delta": content}}

        # Stage 5.5: Reconcile body & reference citations strictly [1..K]
        full_report = "".join(report_chunks)
        final_report, final_citations, final_cross = reconcile_report_citations(
            full_report,
            citations,
            cross_result,
        )
        yield {
            "type": "report_finalized",
            "data": {
                "markdown": final_report,
                "sources": [
                    {
                        "id": c.id,
                        "title": c.title,
                        "url": c.url,
                        "site_name": c.site_name,
                        "site_icon": c.site_icon,
                        "snippet": c.snippet,
                        "score": round(c.rerank_score, 2),
                        "authority": c.authority,
                        "date": c.date,
                    }
                    for c in final_citations
                ],
                "cross_verification": final_cross.model_dump() if final_cross else None,
            },
        }

        # Stage 6: Follow-up Generator (5s timeout, silent skip on failure)
        follow_up_questions = await self._generate_follow_ups(
            query=query,
            goal=plan.research_goal,
            outline=plan.outline,
            report_text=final_report,
        )
        if follow_up_questions:
            yield {"type": "follow_ups", "data": {"questions": follow_up_questions}}

        elapsed = round(time.monotonic() - start_time, 1)
        yield {
            "type": "done",
            "data": {
                "total_sources": len(citations),
                "cited_sources": len(final_citations),
                "elapsed_seconds": elapsed,
            },
        }
