"""Offline unit tests for the fast V3 Bot streaming endpoint and helpers."""

from __future__ import annotations

import json
from types import SimpleNamespace

from fastapi.testclient import TestClient

import api.v3_bot as v3_bot_module
from api.main import app

client = TestClient(app)


def test_resolve_targets_does_not_pollute_broad_market_query():
    targets = v3_bot_module._resolve_targets("今天A股市场有哪些热点板块？", "00700.HK")
    assert targets == []


def test_resolve_targets_uses_active_symbol_for_contextual_followup():
    targets = v3_bot_module._resolve_targets("估值怎么样", "00700.HK")
    assert targets == [("00700.HK", "腾讯控股")]


def test_resolve_targets_prefers_explicit_company_over_active_symbol():
    targets = v3_bot_module._resolve_targets("对比苹果和微软最新财报", "00700.HK")
    codes = [code for code, _ in targets]
    assert codes == ["US.AAPL", "US.MSFT"]


def test_v3_bot_stream_greeting_fast_path():
    response = client.post("/api/v3/bot/stream", json={"query": "你好"})
    assert response.status_code == 200
    body = response.text
    assert '"kind": "intent"' in body
    assert '"kind": "delta"' in body
    assert '"kind": "result"' in body
    assert '"kind": "suggest"' in body
    assert '"kind": "done"' in body


def test_v3_bot_stream_parallel_sources_and_token_streaming(monkeypatch):
    async def fake_quote(code, name, query, deps):
        return (
            [
                {
                    "id": f"analysis:{code}",
                    "kind": "analysis",
                    "title": f"行情与技术快照：{name}（{code}）",
                    "source": "FinDesk 行情",
                    "url": None,
                    "data_as_of": "2026-11-24",
                    "retrieved_at": "2026-11-24T13:30:00+08:00",
                    "currency": "HKD",
                    "excerpt": "最新报价 380.00 HKD",
                    "content": "腾讯控股最新报价 380.00 HKD，RSI 48.2",
                }
            ],
            {
                "stock_name": name,
                "stock_code": code,
                "price": 380.0,
                "change_pct": 1.25,
                "currency": "HKD",
                "as_of": "2026-11-24",
                "provider": "FinDesk 行情",
            },
            [],
        )

    async def fake_news(code, name, deps):
        return (
            [
                {
                    "id": "news:t1",
                    "kind": "news",
                    "title": "腾讯视频号广告增长稳健",
                    "source": "财经资讯",
                    "url": "https://example.com/tencent",
                    "data_as_of": "2026-11-24",
                    "retrieved_at": "2026-11-24T13:30:00+08:00",
                    "currency": None,
                    "excerpt": "广告与 AI 驱动收入增长",
                    "content": "腾讯视频号广告收入增长稳健，AI 投入持续提升投放效率。",
                }
            ],
            [],
        )

    async def fake_web(query, deps, cfg):
        return [], []

    async def fake_llm(messages, cfg):
        for part in ["腾讯控股", "最新报价 380.00 HKD [", "1]，", "广告业务增长稳健 [2]", "（无依据 [99]）。"]:
            yield part

    async def fake_followups(query, answer, targets, cfg):
        return ["腾讯接下来的催化剂是什么？", "当前均线支撑位在哪里？"]

    monkeypatch.setenv("IFIND_REFRESH_TOKEN", "")
    monkeypatch.setenv("IFIND_ACCESS_TOKEN", "")
    monkeypatch.setattr(v3_bot_module, "_fetch_quote_analysis", fake_quote)
    monkeypatch.setattr(v3_bot_module, "_fetch_stock_news", fake_news)
    monkeypatch.setattr(v3_bot_module, "_fetch_web_sources", fake_web)
    monkeypatch.setattr(v3_bot_module, "_stream_llm_answer", fake_llm)
    monkeypatch.setattr(v3_bot_module, "_generate_followups", fake_followups)
    monkeypatch.setattr(
        v3_bot_module,
        "_runtime_deps",
        lambda: {
            "stock_service": SimpleNamespace(config=SimpleNamespace()),
            "news_service": SimpleNamespace(),
            "hotspot_service": SimpleNamespace(),
            "web_search_service": SimpleNamespace(),
            "settings_store": SimpleNamespace(
                build_runtime_config=lambda _cfg: SimpleNamespace(
                    llm_api_key="test-key",
                    llm_base_url="https://api.deepseek.com",
                    llm_model="deepseek-flash",
                )
            ),
            "agent_memory_store": SimpleNamespace(append_turn=lambda *a, **kw: None),
        },
    )

    response = client.post(
        "/api/v3/bot/stream",
        json={"query": "腾讯控股为什么上涨？", "session_id": "test-v3-session"},
    )
    assert response.status_code == 200
    events = []
    for block in response.text.strip().split("\n\n"):
        for line in block.splitlines():
            if line.startswith("data:"):
                events.append(json.loads(line[5:].strip()))

    kinds = [ev.get("kind") for ev in events]
    assert "intent" in kinds
    assert "step_update" in kinds
    assert "source" in kinds
    assert "delta" in kinds
    assert "result" in kinds
    assert "suggest" in kinds
    assert "done" in kinds

    intent_ev = next(ev for ev in events if ev.get("kind") == "intent")
    assert isinstance(intent_ev.get("plan"), list) and len(intent_ev["plan"]) >= 1

    result_ev = next(ev for ev in events if ev.get("kind") == "result")
    summary = result_ev["payload"]["summary"]
    assert "[1]" in summary
    assert "[2]" in summary
    assert "[99]" not in summary
    assert "（引用待核对）" in summary
    assert result_ev["payload"]["metrics"]["price"] == 380.0


def test_plan_lanes_and_task_plan_adaptation():
    spot_lanes = v3_bot_module._plan_lanes("腾讯控股股价", [("00700.HK", "腾讯控股")])
    assert "quote_analysis" in spot_lanes
    assert "stock_news" not in spot_lanes

    news_lanes = v3_bot_module._plan_lanes("腾讯控股近期有什么催化剂和风险", [("00700.HK", "腾讯控股")])
    assert "stock_news" in news_lanes
    assert "web" in news_lanes

    plan = v3_bot_module._build_task_plan("腾讯控股近期催化剂", [("00700.HK", "腾讯控股")], news_lanes)
    assert all(step["status"] == "running" for step in plan)
    assert any("腾讯控股" in step["detail"] for step in plan)


def test_knowledge_suggest_worthiness_and_fallback(monkeypatch):
    monkeypatch.setattr(
        v3_bot_module,
        "_runtime_deps",
        lambda: {
            "stock_service": SimpleNamespace(config=SimpleNamespace()),
            "settings_store": SimpleNamespace(
                build_runtime_config=lambda _cfg: SimpleNamespace(
                    llm_api_key="",
                    llm_base_url="https://api.deepseek.com",
                    llm_model="deepseek-chat",
                )
            ),
        },
    )

    trivial = client.post(
        "/api/v3/bot/knowledge-suggest",
        json={"query": "腾讯现在股价多少", "answer": "当前报价 380.00 港元。", "symbol": "00700.HK"},
    )
    assert trivial.status_code == 200
    assert trivial.json()["worthy"] is False

    worthy_res = client.post(
        "/api/v3/bot/knowledge-suggest",
        json={
            "query": "对比苹果和微软最新财报及估值表现",
            "answer": (
                "根据最新季报和估值快照，苹果当前 PE(TTM) 约 32x，现金流稳健但硬件换机周期温和；"
                "微软受 Azure 云和 Copilot 商业化拉动，云业务增速保持高位，营收和利润率共振扩张。"
                "二者在估值溢价与 AI 资本开支回报节奏上存在明显差异，中短期需重点跟踪云收入增速与 AI 货币化进度。[1][2]"
            ),
            "symbol": "US.AAPL",
            "sources": [{"n": 1, "title": "AAPL 财报", "source": "SEC", "excerpt": "cashflow"}],
        },
    )
    assert worthy_res.status_code == 200
    payload = worthy_res.json()
    assert payload["worthy"] is True
    assert payload["category"] == "多标的对比研究"
    assert payload["draft"]["title"]
    assert payload["draft"]["summary"]
    assert "US.AAPL" in payload["draft"]["tags"]


def test_freshness_filter_drops_february_and_undated_community_for_today_query():
    from datetime import datetime, timedelta, timezone

    now_dt = datetime(2026, 11, 25, 17, 10, tzinfo=timezone(timedelta(hours=8)))
    sources = [
        {
            "id": "ifind:indices:2026-11-25",
            "kind": "ifind",
            "title": "同花顺 iFinD 实时指数快照",
            "source": "同花顺 iFinD",
            "url": None,
            "data_as_of": "2026-11-25 16:00:58",
            "content": "上证指数 3476.47 (-2.03%)",
        },
        {
            "id": "web:feb",
            "kind": "web",
            "title": "2026年2月25日A股收盘分析",
            "source": "旧网页资讯",
            "url": "https://example.com/2026/02/25/a-share",
            "data_as_of": "2026-02-25",
            "content": "2026-02-25 A股市场走势回顾",
        },
        {
            "id": "web:alipay",
            "kind": "web",
            "title": "观点：稀土领涨+芯片突围",
            "source": "支付宝",
            "url": "https://render.alipay.com/p/yuyan/180020010001268694/index.html?commentId=2030022552",
            "data_as_of": None,
            "content": "40分钟前 今日市场小记：稀土狂舞",
        },
        {
            "id": "web:yesterday",
            "kind": "web",
            "title": "A股11月24日科技股走强",
            "source": "证券时报",
            "url": "https://example.com/news",
            "data_as_of": "2026-11-24",
            "content": "11月24日创业板走强",
        },
    ]

    kept, notes = v3_bot_module._annotate_and_filter_sources(
        sources,
        "A股和港股今天有哪些核心市场热点与领涨板块？",
        now=now_dt,
    )
    kept_ids = [item["id"] for item in kept]
    assert "ifind:indices:2026-11-25" in kept_ids
    assert "web:yesterday" in kept_ids
    assert "web:feb" not in kept_ids
    assert "web:alipay" not in kept_ids
    assert kept[0]["freshness"] == "today"
    assert kept[1]["freshness"] == "recent"
    assert notes and "2 条" in notes[0]


def test_ifind_market_overview_orchestration(monkeypatch):
    import asyncio
    from api.datasources import ifind_work

    monkeypatch.setattr(
        ifind_work,
        "try_batch_quotes",
        lambda codes: [
            {
                "provider": "ifind",
                "thscode": "000001.SH",
                "price": 3476.47,
                "change_pct": -2.03,
                "amount": 6.52e11,
                "data_as_of": "2026-11-25 16:00:58",
            },
            {
                "provider": "ifind",
                "thscode": "HSI.HI",
                "price": 19150.2,
                "change_pct": 0.45,
                "amount": 1.12e11,
                "data_as_of": "2026-11-25 16:08:00",
            },
        ],
    )
    monkeypatch.setattr(
        ifind_work,
        "try_screen",
        lambda q, market="stock", limit=10: {
            "provider": "ifind",
            "query": q,
            "market": market,
            "columns": ["指数代码", "指数简称", "指数@涨跌幅:前复权[20261125]"],
            "rows": [
                {
                    "指数代码": "884006.TI" if market == "index" else "300308.SZ",
                    "指数简称": "水产养殖" if market == "index" else "中际旭创",
                    "指数@涨跌幅:前复权[20261125]": "7.88",
                }
            ],
        },
    )
    deps = {
        "hotspot_service": SimpleNamespace(list_hotspots=lambda _limit=6: []),
        "news_service": SimpleNamespace(get_global_news=lambda _limit=6: []),
    }
    sources, gaps = asyncio.run(v3_bot_module._fetch_market_overview(deps, "今日A股和港股热点"))
    assert gaps == []
    assert len(sources) >= 3
    assert all(src["kind"] == "ifind" for src in sources)
    assert "3,476.47" in sources[0]["content"]
    assert "水产养殖" in sources[1]["content"]
