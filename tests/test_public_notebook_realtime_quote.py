from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from uuid import UUID

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.notebook.public_routes import create_public_notebook_router
from api.notebook.public_store import PublicNotebookStore
from api.notebook.realtime_quote import (
    IfindQuoteClient,
    QuoteTarget,
    filter_missing_targets,
    maybe_fetch_ifind_quotes,
    needs_realtime_quote,
    resolve_quote_targets,
)
from api.supabase_config import SupabaseConfig

_SH = timezone(timedelta(hours=8))
_NOW = datetime(2026, 11, 24, 12, 5, 0, tzinfo=_SH)

BASE = "/api/public-notebook"
WEB_1 = str(UUID(int=101))
WEB_2 = str(UUID(int=102))
WEB_3 = str(UUID(int=103))
QUESTION_ID = str(UUID(int=201))
ANSWER_ID = str(UUID(int=301))


def test_needs_realtime_quote_gate():
    assert needs_realtime_quote("今天腾讯股价如何 是什么导致的腾讯股价波动", now=_NOW) is True
    assert needs_realtime_quote("贵州茅台现价多少，PE估值高吗", now=_NOW) is True
    assert needs_realtime_quote("宁德时代今天涨了多少", now=_NOW) is True
    assert needs_realtime_quote("00700.HK 最新报价", now=_NOW) is True
    assert needs_realtime_quote("腾讯股价跌到多少了", now=_NOW) is True

    # Non-realtime / analytical / historical queries must skip iFinD for speed.
    assert needs_realtime_quote("近期腾讯一直在下跌 帮我分析原因", now=_NOW) is False
    assert needs_realtime_quote("对比腾讯和阿里巴巴最近一个季度的营收增速与 AI 资本开支变化。", now=_NOW) is False
    assert needs_realtime_quote("近期港股与A股 AI 基础设施龙头有哪些最新业绩与政策催化？", now=_NOW) is False
    assert needs_realtime_quote("2024年腾讯股价为什么下跌？", now=_NOW) is False
    assert needs_realtime_quote("腾讯视频号商业化进展如何？", now=_NOW) is False
    assert needs_realtime_quote("2026年11月18日腾讯股价表现如何？", now=_NOW) is False


@pytest.mark.anyio
async def test_resolve_targets_handles_ths_as_tool_and_disambiguation():
    targets = await resolve_quote_targets("用同花顺查今天腾讯股价")
    codes = [t.ths_code for t in targets]
    assert codes == ["0700.HK"]

    hk_byd = await resolve_quote_targets("港股比亚迪今天股价多少")
    assert [t.ths_code for t in hk_byd] == ["1211.HK"]

    a_byd = await resolve_quote_targets("比亚迪今天股价多少")
    assert [t.ths_code for t in a_byd] == ["002594.SZ"]

    pingan = await resolve_quote_targets("平安银行现价多少")
    assert [t.ths_code for t in pingan] == ["000001.SZ"]


def test_filter_missing_targets_checks_fresh_quote_coverage():
    target = QuoteTarget(ths_code="0700.HK", name="腾讯控股", aliases=("腾讯", "腾讯控股"))

    stale_sources = [
        {
            "title": "腾讯控股跌近6%",
            "published_at": "2026-11-19",
            "excerpt": "11月19日盘中股价报350.60港元",
            "content": "2026年11月19日腾讯控股报350.60港元。",
        }
    ]
    assert filter_missing_targets([target], stale_sources, "今天腾讯股价如何", now=_NOW) == [target]

    target_price_only_today = [
        {
            "title": "多家大行调整腾讯目标价",
            "published_at": "2026-11-24",
            "excerpt": "给予腾讯目标价450港元",
            "content": "2026-11-24 机构维持腾讯控股目标价450港元，看好长期视频号变现。",
        }
    ]
    assert filter_missing_targets([target], target_price_only_today, "今天腾讯股价如何", now=_NOW) == [target]

    fresh_quote_today = [
        {
            "title": "腾讯控股11月24日午盘行情",
            "published_at": "2026-11-24",
            "excerpt": "截至11月24日午盘，腾讯控股最新价341.40港元",
            "content": "2026-11-24 午盘港股走弱，腾讯控股最新价341.40港元，跌0.76%。",
        }
    ]
    assert filter_missing_targets([target], fresh_quote_today, "今天腾讯股价如何", now=_NOW) == []


@pytest.mark.anyio
async def test_ifind_client_auto_refresh_and_cache(monkeypatch):
    monkeypatch.setenv("IFIND_ENABLED", "1")
    IfindQuoteClient._cached_token = None
    IfindQuoteClient._cached_token_expires_at = 0.0
    IfindQuoteClient._quote_cache.clear()
    IfindQuoteClient._network_cooldown_until = 0.0

    calls: list[tuple[str, str | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/get_access_token"):
            calls.append(("refresh", request.headers.get("refresh_token")))
            return httpx.Response(200, json={"data": {"access_token": "fresh-tok", "expires_in": 7200}})
        if path.endswith("/real_time_quotation"):
            tok = request.headers.get("access_token")
            calls.append(("quote", tok))
            if tok == "expired-tok":
                return httpx.Response(401, json={"errorcode": -401})
            return httpx.Response(200, json={
                "errorcode": 0,
                "tables": [{
                    "thscode": "0700.HK",
                    "table": {
                        "open": [352.0],
                        "high": [353.0],
                        "low": [340.6],
                        "latest": [341.4],
                        "change": [-2.6],
                        "changeRatio": [-0.7558],
                        "preClose": [344.0],
                        "volume": [17003495.0],
                        "amount": [5887289900.0],
                        "tradeDate": ["2026-11-24"],
                        "tradeTime": ["12:05:00"],
                    },
                }],
            })
        raise AssertionError(path)

    client = IfindQuoteClient(
        access_token="expired-tok",
        refresh_token="ref-tok",
        transport=httpx.MockTransport(handler),
    )
    payloads = await maybe_fetch_ifind_quotes(
        query="今天腾讯股价如何 是什么导致的腾讯股价波动",
        existing_sources=[{
            "title": "11月19日腾讯下跌复盘",
            "published_at": "2026-11-19",
            "content": "11月19日收报350.60港元。",
        }],
        client=client,
        now=_NOW,
    )
    assert len(payloads) == 1
    item = payloads[0]
    assert item["site_name"] == "同花顺 iFinD"
    assert item["published_at"] == "2026-11-24"
    assert "341.40 港元" in item["content"]
    assert "-0.76%" in item["content"]
    assert ("refresh", "ref-tok") in calls

    # Second call within TTL hits in-memory quote cache without extra HTTP calls.
    before = len(calls)
    payloads_cached = await maybe_fetch_ifind_quotes(
        query="今天腾讯股价如何",
        existing_sources=[],
        client=client,
        now=_NOW,
    )
    assert len(payloads_cached) == 1
    assert len(calls) == before


class _MemDB:
    def __init__(self):
        self.sources: dict[str, dict] = {}
        self.chunks: dict[str, list[dict]] = {}
        self.rounds: list[dict] = []

    def select(self, table, *, filters, **kwargs):
        if table == "fb_public_notebook_rounds":
            return [r for r in self.rounds if all(r.get(k) == v for k, v in filters.items())]
        return []

    def request(self, method, table, *, params):
        return []

    def rpc(self, name, fields):
        op = name.removeprefix("fb_public_notebook_")
        if op == "meter":
            return [{"allowed": True}]
        if op == "upsert_web_sources":
            out = []
            ids = [WEB_1, WEB_2, WEB_3]
            for idx, item in enumerate(fields["p_sources"]):
                sid = ids[idx]
                row = {
                    **item,
                    "id": sid,
                    "kind": "web",
                    "origin": "web",
                    "version": 1,
                    "updated_at": "2026-11-24T04:05:00Z",
                }
                self.sources[sid] = row
                out.append(row)
            return out
        if op == "get_chunks":
            return []
        if op == "save_chunks":
            self.chunks[fields["p_source"]] = [
                {**c, "source_id": fields["p_source"], "source_version": fields["p_version"]}
                for c in fields["p_chunks"]
            ]
            return []
        if op == "begin_chat":
            turn = {
                "id": ANSWER_ID,
                "question_id": QUESTION_ID,
                "role": "assistant",
                "attempt_id": "att-rt-1",
                "request_id": fields["p_request"],
                "query": fields["p_query"],
                "source_ids": fields["p_sources"],
                "search_queries": fields.get("p_search_queries", []),
                "search_source_ids": fields.get("p_search_source_ids", []),
                "token_saved": fields.get("p_token_saved", 0),
                "status": "streaming",
            }
            self.rounds.append(turn)
            return [turn]
        if op == "finish_chat":
            turn = self.rounds[-1]
            turn.update(status=fields["p_status"], content=fields["p_content"], citations=fields["p_citations"])
            return [turn]
        raise AssertionError(op)


class _StubWebProvider:
    def __init__(self, search_results: list[dict]):
        self.search_results = search_results
        self.messages_seen: list[list[dict]] = []

    async def plan(self, query):
        return ["腾讯 今日 股价", "腾讯 股价 波动原因"]

    async def search(self, query, *, ori_question=None, need_content=False, count=10):
        return self.search_results

    async def chat(self, messages):
        self.messages_seen.append(messages)
        yield "腾讯控股今日（2026-11-24）最新价 341.40 港元 [1]，近期波动受 Q3 业绩与资本开支影响 [2]。"


def _parse_sse(raw: str) -> list[tuple[str, dict]]:
    events = []
    for block in raw.strip().split("\n\n"):
        lines = block.splitlines()
        event_name = ""
        data_text = ""
        for line in lines:
            if line.startswith("event:"):
                event_name = line[6:].strip()
            elif line.startswith("data:"):
                data_text += line[5:].strip()
        if event_name:
            events.append((event_name, json.loads(data_text)))
    return events


def test_stream_calls_ifind_only_when_realtime_missing(monkeypatch):
    monkeypatch.setenv("PUBLIC_NOTEBOOK_ENABLED", "1")
    db = _MemDB()
    store = PublicNotebookStore(SupabaseConfig(url="https://example.invalid", anon_key="k", service_role_key="k"))
    store.client = db

    ifind_calls: list[str] = []

    async def fake_maybe_fetch(*, query, existing_sources, emit_progress=None, **kwargs):
        ifind_calls.append(query)
        if not needs_realtime_quote(query, now=_NOW):
            return []
        targets = await resolve_quote_targets(query)
        missing = filter_missing_targets(targets, existing_sources, query, now=_NOW)
        if not missing:
            return []
        if emit_progress:
            await emit_progress("网页检索未覆盖今日实时股价，正在调用同花顺接口查询 腾讯控股…")
        return [{
            "url": "https://stockpage.10jqka.com.cn/HK0700/",
            "title": "同花顺 iFinD 实时行情：腾讯控股（0700.HK）",
            "status": "ready",
            "content": "截至 2026-11-24 12:05:00，腾讯控股（0700.HK）最新价 341.40 港元，涨跌 -2.60 港元（-0.76%）。",
            "excerpt": "截至 2026-11-24 12:05:00，腾讯控股（0700.HK）最新价 341.40 港元。",
            "gaps": [],
            "locations": ["同花顺 iFinD 实时行情"],
            "site_name": "同花顺 iFinD",
            "site_icon": "",
            "published_at": "2026-11-24",
            "rerank_score": 2.0,
        }]

    monkeypatch.setattr("api.notebook.public_routes.maybe_fetch_ifind_quotes", fake_maybe_fetch)

    stale_provider = _StubWebProvider([
        {
            "url": "https://example.com/tencent-q3",
            "title": "腾讯控股2026Q3业绩与资本开支拆解",
            "snippet": "11月19日收报350.60港元",
            "content": "2026年11月19日腾讯控股盘中报350.60港元，主要受AI资本开支增加影响。",
            "site_name": "财联社",
            "date": "2026-11-19",
            "rerank_score": 2.5,
        }
    ])

    app = FastAPI()
    app.include_router(create_public_notebook_router(
        SupabaseConfig(url="https://example.invalid", anon_key="k", service_role_key="k"),
        provider_factory=lambda: stale_provider,
        store_factory=lambda _cfg: store,
    ))
    client = TestClient(app)

    # 1. Stale web search on a real-time price query -> iFinD source injected at [1].
    resp = client.post(f"{BASE}/messages/stream", json={
        "query": "今天腾讯股价如何 是什么导致的腾讯股价波动",
        "request_id": "req-rt-1",
        "source_ids": [],
        "web_search": True,
    })
    assert resp.status_code == 200
    events = _parse_sse(resp.text)
    source_titles = [d["source"]["title"] for name, d in events if name == "source"]
    assert source_titles[0] == "同花顺 iFinD 实时行情：腾讯控股（0700.HK）"
    payload_sent = json.loads(stale_provider.messages_seen[0][1]["content"])
    assert payload_sent["fragments"][0]["title"].startswith("同花顺 iFinD 实时行情")
    assert "341.40 港元" in payload_sent["fragments"][0]["text"]
    assert len(ifind_calls) == 1

    # 2. Non-realtime query -> fast-path skips iFinD completely (no iFinD source injected).
    db2 = _MemDB()
    store2 = PublicNotebookStore(SupabaseConfig(url="https://example.invalid", anon_key="k", service_role_key="k"))
    store2.client = db2
    provider2 = _StubWebProvider([
        {
            "url": "https://example.com/tencent-q3-only",
            "title": "腾讯控股2026Q3营收与利润率分析",
            "snippet": "Q3经营利润回落",
            "content": "腾讯2026年第三季度非国际财务报告准则经营利润回落，资本开支扩大。",
            "site_name": "证券时报",
            "date": "2026-11-19",
            "rerank_score": 2.4,
        }
    ])
    app2 = FastAPI()
    app2.include_router(create_public_notebook_router(
        SupabaseConfig(url="https://example.invalid", anon_key="k", service_role_key="k"),
        provider_factory=lambda: provider2,
        store_factory=lambda _cfg: store2,
    ))
    client2 = TestClient(app2)
    resp2 = client2.post(f"{BASE}/messages/stream", json={
        "query": "近期腾讯一直在下跌 帮我分析原因",
        "request_id": "req-non-rt-1",
        "source_ids": [],
        "web_search": True,
    })
    assert resp2.status_code == 200
    events2 = _parse_sse(resp2.text)
    source_titles2 = [d["source"]["title"] for name, d in events2 if name == "source"]
    assert all("同花顺 iFinD" not in title for title in source_titles2)
