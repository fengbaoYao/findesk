from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from api.deep_research.config import Settings
from api.deep_research.engine.confidence import compute_confidence
from api.deep_research.engine.research_engine import ResearchEngine
from api.deep_research.schemas import Citation, SearchResultItem


def _make_citation(cid: int, url: str, authority: int, site_name: str | None = None) -> Citation:
    return Citation(
        id=cid,
        title=f"Source {cid}",
        url=url,
        snippet="snippet",
        summary="",
        content="",
        rerank_score=0.9,
        authority=authority,
        site_name=site_name,
        site_icon=None,
        date="2026-11-20",
    )


def test_compute_confidence_dual_calibration_and_invalid_ids():
    citations = {
        1: _make_citation(1, "https://www.hkexnews.hk/doc/1.pdf", authority=4, site_name="HKEX"),
        2: _make_citation(2, "https://research.goldmansachs.com/note/2", authority=3, site_name="Goldman Sachs"),
        3: _make_citation(3, "https://www.morganstanley.com/note/3", authority=3, site_name="Morgan Stanley"),
    }

    # High authority + 3 independent sources => high confidence
    high = compute_confidence([1, 2, 3, 999], citations, llm_level="high", llm_reason="财报与两家外资投行互相印证")
    assert high.level == "high"
    assert high.score >= 75
    assert high.corroborating_sources == 3
    assert high.max_authority == 4
    assert "3 个独立信源" in high.rationale

    # Duplicate host counts only once, and LLM caution downgrades optimistic metadata
    capped = compute_confidence(
        [1, 2],
        {
            1: _make_citation(1, "https://www.hkexnews.hk/a.pdf", authority=4),
            2: _make_citation(2, "https://www.hkexnews.hk/b.pdf", authority=4),
        },
        llm_level="low",
        llm_reason="仅单一来源且口径存疑",
    )
    assert capped.corroborating_sources == 1
    assert capped.level == "low"
    assert capped.score <= 45

    # Empty valid ids => low score
    empty = compute_confidence([404], citations)
    assert empty.level == "low"
    assert empty.corroborating_sources == 0
    assert empty.score == 15


class _MockStreamingResponse:
    def __init__(self, chunks: list[str]) -> None:
        self._chunks = chunks

    def __aiter__(self):
        return self._gen()

    async def _gen(self):
        for chunk in self._chunks:
            yield SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        delta=SimpleNamespace(reasoning_content=None, content=chunk),
                    )
                ]
            )


@pytest.mark.asyncio
async def test_research_engine_cross_verification_and_watchlist():
    json_replies: list[dict] = []

    async def _mock_create(**kwargs):
        if kwargs.get("stream"):
            return _MockStreamingResponse(["# 深度研报\n\n腾讯 Q3 云与 AI 商业化加快[1][2]。"])

        sys_msg = kwargs["messages"][0]["content"]
        if "深度研究架构师" in sys_msg:
            payload = {
                "research_goal": "验证腾讯 AI Capex 回报与分歧",
                "outline": ["核心摘要", "多家机构观点交叉验证与核心分歧", "关联持仓 / 自选股深度解读"],
                "queries": ["腾讯 00700.HK 研报 分歧", "Tencent AI capex Goldman Morgan Stanley lang:en"],
            }
        elif "研报观点提炼专家" in sys_msg:
            user_msg = kwargs["messages"][1]["content"]
            sid = 1 if "来源编号：[1]" in user_msg else 2
            inst = "Goldman Sachs" if sid == 1 else "Morgan Stanley"
            stance = "bullish" if sid == 1 else "bearish"
            payload = {
                "facts": [f"[{sid}] {inst} 最新点评称云与广告 AI 驱动明显。"],
                "claims": [
                    {
                        "institution": inst,
                        "stance": stance,
                        "topic": "AI Capex 与利润率",
                        "claim": f"{inst} 认为 AI 投入对毛利率的影响存在阶段性差异",
                        "quote": "AI Capex 与盈利兑现节奏",
                    }
                ],
                "relevant_sections": ["多家机构观点交叉验证与核心分歧"],
            }
        elif "深度研究质检官" in sys_msg:
            payload = {"is_sufficient": True, "missing_info": "", "follow_up_queries": []}
        elif "交叉验证官" in sys_msg:
            payload = {
                "overall_llm_confidence": "high",
                "overall_reason": "头部机构观点均已覆盖",
                "consensus": [
                    {
                        "topic": "广告与游戏基本盘韧性",
                        "summary": "两家机构均认可核心主业现金流稳健。",
                        "supporting_institutions": ["Goldman Sachs", "Morgan Stanley"],
                        "source_ids": [1, 2],
                        "llm_confidence": "high",
                        "confidence_reason": "双源一致",
                    }
                ],
                "divergences": [
                    {
                        "topic": "AI Capex 对短期利润率的压制幅度",
                        "dimension": "盈利与Capex",
                        "bull_side": {
                            "institution": "Goldman Sachs",
                            "stance": "bullish",
                            "view": "AI 投入将通过广告精准率提升快速回收",
                            "key_assumption": "混元与视频号商业化加速",
                            "source_id": 1,
                        },
                        "bear_side": {
                            "institution": "Morgan Stanley",
                            "stance": "bearish",
                            "view": "折旧攀升将短期摊薄云业务毛利率",
                            "key_assumption": "算力资本开支维持高位",
                            "source_id": 2,
                        },
                        "verdict": "中期正向但需紧盯下两季折旧占收比。",
                        "verification_signal": "单季 Capex/营收比与毛利率环比变化",
                        "source_ids": [1, 2, 999],
                        "llm_confidence": "medium",
                        "confidence_reason": "卖方预测存在口径差异",
                    }
                ],
                "portfolio_impacts": [
                    {
                        "symbol": "00700.HK",
                        "relation": "direct",
                        "impact": "mixed",
                        "summary": "基本盘稳健但受 AI Capex 折旧预期扰动。",
                        "action_hint": "跟踪 Q4 云业务毛利率及回购执行力度。",
                        "source_ids": [1, 2],
                        "llm_confidence": "high",
                        "confidence_reason": "两家一线投行直接覆盖",
                    }
                ],
            }
        else:
            payload = {"questions": ["问题1", "问题2", "问题3"]}

        json_replies.append(payload)
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(payload, ensure_ascii=False)))]
        )

    mock_llm = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=AsyncMock(side_effect=_mock_create))))
    mock_tools = SimpleNamespace(
        search=AsyncMock(
            return_value=[
                SearchResultItem(
                    title="Goldman Sachs Note on Tencent",
                    url="https://research.goldmansachs.com/tencent-q3",
                    snippet="Bullish on AI monetization",
                    content="Goldman Sachs note on Tencent Q3 earnings and AI ad uplift.",
                    rerank_score=2.2,
                    authority=3,
                    site_name="Goldman Sachs",
                    date="2026-11-20",
                ),
                SearchResultItem(
                    title="Morgan Stanley Caution on Capex",
                    url="https://www.morganstanley.com/tencent-capex",
                    snippet="Watches near-term margin pressure",
                    content="Morgan Stanley notes higher AI depreciation pressure in cloud margin.",
                    rerank_score=2.1,
                    authority=3,
                    site_name="Morgan Stanley",
                    date="2026-11-21",
                ),
            ]
        ),
        fetch=AsyncMock(return_value=None),
    )

    settings = Settings(deepseek_api_key="test-key", max_loops=2)
    engine = ResearchEngine(llm_client=mock_llm, tools_client=mock_tools, settings=settings)

    events = [
        ev
        async for ev in engine.run(
            "腾讯控股 AI Capex 与估值分歧分析",
            watchlist_symbols=["00700.HK"],
            portfolio_note="关注回购与毛利率",
        )
    ]

    event_types = [e["type"] for e in events]
    assert "cross_verify_done" in event_types
    assert any(e["type"] == "status" and e["data"].get("stage") == "verifying" for e in events)

    sources_ev = next(e for e in events if e["type"] == "sources_found")
    assert sources_ev["data"]["items"][0]["authority"] == 3
    assert sources_ev["data"]["items"][0]["date"] == "2026-11-20"

    cv_ev = next(e for e in events if e["type"] == "cross_verify_done")["data"]
    assert cv_ev["institution_count"] == 2
    assert len(cv_ev["viewpoints"]) == 2
    assert len(cv_ev["consensus"]) == 1
    assert len(cv_ev["divergences"]) == 1
    # Invalid id 999 must be stripped from source_ids
    assert cv_ev["divergences"][0]["source_ids"] == [1, 2]
    assert cv_ev["divergences"][0]["confidence"]["level"] == "medium"
    assert len(cv_ev["portfolio_impacts"]) == 1
    assert cv_ev["portfolio_impacts"][0]["symbol"] == "00700.HK"

    # Run without watchlist_symbols => portfolio_impacts must be strictly empty
    events_no_watch = [ev async for ev in engine.run("腾讯控股分析", watchlist_symbols=[])]
    cv_no_watch = next(e for e in events_no_watch if e["type"] == "cross_verify_done")["data"]
    assert cv_no_watch["portfolio_impacts"] == []
