from __future__ import annotations

from datetime import datetime, timedelta, timezone

from api import v3_bot
from api.agent_pydantic import SYSTEM_PROMPT
from api.datasources.unified_valuation import clear_unified_valuation_cache, peek_unified_valuation_cache
from api.deep_research.engine.research_engine import reconcile_report_citations
from api.deep_research.prompts import build_extractor_messages, build_synthesizer_messages
from api.deep_research.schemas import (
    Citation,
    ConfidenceBadge,
    ConsensusItem,
    CrossVerificationResult,
    DivergencePoint,
    DivergenceSide,
    ViewpointClaim,
)
from api.financial_bot.prompt import ROLE_PRESET_SYSTEM_RULES


def test_prompt_financial_terminology_disambiguation_rules() -> None:
    zh_msgs = v3_bot._build_answer_messages("分析腾讯 Q3 财报", [], [], "zh-CN")
    assert "财务口径术语严格区分" in zh_msgs[0]["content"]
    assert "严禁复用同一指标简称" in zh_msgs[0]["content"]

    en_msgs = v3_bot._build_answer_messages("Analyze Tencent Q3", [], [], "en-US")
    assert "FINANCIAL METRIC TERMINOLOGY" in en_msgs[0]["content"]

    dr_ext = build_extractor_messages("腾讯 Q3 财报", ["盈利"], 1, "标题", "https://example.com", "2026-11-20", 4, "正文")
    assert "口径限定词" in dr_ext[0]["content"]

    dr_syn = build_synthesizer_messages("腾讯 Q3", "2026-11-28", "目标", ["章节"], "证据", [1])
    assert "财务口径术语严格区分" in dr_syn[0]["content"]
    assert "严禁复用同一术语简称" in dr_syn[0]["content"]

    assert "严禁复用同一指标简称" in ROLE_PRESET_SYSTEM_RULES["researcher"]
    assert "财报口径术语区分" in SYSTEM_PROMPT


def test_filter_drops_undated_community_and_interview_even_on_non_recency_query() -> None:
    sh = timezone(timedelta(hours=8))
    now = datetime(2026, 11, 28, 10, 0, tzinfo=sh)
    raw = [
        {
            "id": "quote-1",
            "kind": "ifind",
            "title": "贵州茅台同花顺行情",
            "source": "同花顺 iFinD",
            "url": None,
            "data_as_of": "2026-11-28",
            "excerpt": "1520.00",
            "content": "1520.00",
        },
        {
            "id": "web-interview-undated",
            "kind": "web",
            "title": "某投资人访谈实录：白酒行业未来十年怎么走",
            "source": "某财经播客",
            "url": "https://example.com/talk/123",
            "data_as_of": None,
            "excerpt": "无绝对日期的访谈纪要",
            "content": "无绝对日期的访谈纪要",
        },
        {
            "id": "web-community-undated",
            "kind": "web",
            "title": "茅台 vs 五粮液怎么选",
            "source": "雪球",
            "url": "https://xueqiu.com/post/456",
            "data_as_of": None,
            "excerpt": "股友讨论",
            "content": "股友讨论",
        },
        {
            "id": "web-news-dated",
            "kind": "web",
            "title": "2026年11月27日贵州茅台三季报点评",
            "source": "证券时报",
            "url": "https://stcn.com/2026-11-27/article.html",
            "data_as_of": "2026-11-27",
            "excerpt": "有明确日期的财经报道",
            "content": "有明确日期的财经报道",
        },
    ]

    kept, dropped = v3_bot._filter_and_annotate_sources(raw, "对比贵州茅台和五粮液估值", now=now)
    kept_ids = [item["id"] for item in kept]
    assert dropped == 2
    assert kept_ids == ["quote-1", "web-news-dated"]


def test_reconcile_report_citations_removes_unused_and_renumbers_contiguous() -> None:
    citations = {
        i: Citation(
            id=i,
            title=f"Source {i}",
            url=f"https://example.com/s/{i}",
            snippet=f"Snippet {i}",
            summary="",
            content="",
            rerank_score=2.0,
            authority=3,
            site_name="Example",
            site_icon=None,
            date="2026-11-25",
        )
        for i in range(1, 37)
    }
    badge = ConfidenceBadge(level="high", score=80, corroborating_sources=2, max_authority=3, rationale="多源一致")
    cv = CrossVerificationResult(
        overall_confidence=badge,
        institution_count=2,
        viewpoints=[
            ViewpointClaim(institution="A", stance="bullish", topic="t", claim="c", source_id=35),
            ViewpointClaim(institution="B", stance="bearish", topic="t", claim="c", source_id=36),
        ],
        consensus=[ConsensusItem(topic="k", summary="s", supporting_institutions=["A"], source_ids=[3, 36], confidence=badge)],
        divergences=[
            DivergencePoint(
                id="d1",
                topic="div",
                dimension="估值",
                bull_side=DivergenceSide(institution="A", stance="bullish", view="v1", source_id=3),
                bear_side=DivergenceSide(institution="B", stance="bearish", view="v2", source_id=1),
                verdict="v",
                verification_signal="sig",
                confidence=badge,
                source_ids=[3, 1, 36],
            )
        ],
        portfolio_impacts=[],
    )

    body = "# 研报标题\n\n观点一[3, 1]，观点二[35]，再次引用[3]，无效编号[999]。\n\n## 参考来源\n- [36] 不应保留"
    out_md, out_cits, out_cv = reconcile_report_citations(body, citations, cv)

    assert "参考来源" not in out_md
    assert "[999]" not in out_md
    assert "观点一[1][2]，观点二[3]，再次引用[1]" in out_md
    assert [c.id for c in out_cits] == [1, 2, 3]
    assert [c.title for c in out_cits] == ["Source 3", "Source 1", "Source 35"]
    assert out_cv is not None
    assert len(out_cv.viewpoints) == 1
    assert out_cv.viewpoints[0].source_id == 3  # 35 -> 3
    assert out_cv.consensus[0].source_ids == [1]  # [3, 36] -> [1]
    assert out_cv.divergences[0].bull_side.source_id == 1  # 3 -> 1
    assert out_cv.divergences[0].bear_side.source_id == 2  # 1 -> 2
    assert out_cv.divergences[0].source_ids == [1, 2]


def test_peek_unified_valuation_cache_is_non_blocking_on_miss() -> None:
    clear_unified_valuation_cache()
    assert peek_unified_valuation_cache("sh600519") is None
