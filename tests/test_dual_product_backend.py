from __future__ import annotations

from datetime import datetime
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

import api.chat_studio as chat_studio
import api.financial_bot.dispatch as dispatch
import api.financial_bot.monitors as monitors
import api.financial_bot.routes as routes
import api.main as main
from api.financial_bot.auth import OwnerContext
from api.financial_bot.db import Database
from api.financial_bot.executor import TaskExecutor
from api.financial_bot.runtime import configure, reset
from api.financial_bot.store import FinancialBotStore
from api.main import app
from api.schemas import AgentResponse


client = TestClient(app)
OWNER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"


@pytest.fixture()
def bot_runtime(tmp_path):
    db = Database(sqlite_path=tmp_path / "dual_product.sqlite3")
    db.initialize()
    store = FinancialBotStore(db)
    configure(store=store, executor=TaskExecutor(store))
    yield store
    reset()


def _use_owner(monkeypatch, owner_id: str = OWNER_A):
    context = OwnerContext(owner_id=owner_id, mode="supabase_authenticated")
    monkeypatch.setattr(routes, "resolve_owner", lambda request, config: context)


def test_chat_studio_returns_503_without_api_key(monkeypatch):
    monkeypatch.setattr(
        main.settings_store,
        "build_runtime_config",
        lambda base: type("Cfg", (), {"llm_api_key": "", "llm_base_url": "", "llm_model": ""})(),
    )
    monkeypatch.delenv("NOTEBOOK_DEEPSEEK_API_KEY", raising=False)
    resp = client.post(
        "/api/chat/studio/generate",
        json={
            "question": "腾讯现在估值怎么样？",
            "answer": "样本PE为13.2倍 [1]。",
            "format": "brief",
            "citations": [{"n": 1, "title": "行情估值", "quote": "PE 13.2"}],
        },
    )
    assert resp.status_code == 503


def test_chat_studio_generates_brief_map_and_infographic(monkeypatch):
    monkeypatch.setattr(
        chat_studio,
        "_resolve_llm_credentials",
        lambda: ("sk-test", "https://api.deepseek.com", "deepseek-chat"),
    )

    async def fake_call(*, api_key, base_url, model, system, user_payload, max_tokens):
        if "verdict" in system:
            return {
                "verdict": "腾讯当前PE处于偏低区间 [1]。",
                "catalysts": ["AI生态推进 [1]"],
                "risks": ["消费复苏节奏待观察"],
                "key_metrics": [{"label": "PE(TTM)", "value": "13.2x", "citation": 1}],
                "gaps": [],
            }
        if "branches" in system:
            return {
                "root": "腾讯估值研究",
                "branches": [
                    {
                        "name": "估值水平",
                        "tag": "偏低",
                        "citation": 1,
                        "children": [{"label": "PE(TTM) 13.2x", "detail": "低于近五年中枢", "citation": 1}],
                    }
                ],
            }
        return {
            "headline": "腾讯核心指标对比",
            "kpis": [{"label": "PE(TTM)", "value": "13.2x", "tone": "neutral", "citation": 1}],
            "groups": [{"title": "估值倍数", "unit": "x", "items": [{"label": "腾讯控股", "value": 13.2, "display": "13.2x", "citation": 1}]}],
            "caveat": "仅作示例口径对比。",
        }

    monkeypatch.setattr(chat_studio, "_call_structured_json", fake_call)

    for fmt in ("brief", "map", "infographic"):
        resp = client.post(
            "/api/chat/studio/generate",
            json={
                "question": "腾讯控股估值如何？",
                "answer": "腾讯PE(TTM)为13.2倍 [1]。",
                "format": fmt,
                "citations": [{"n": 1, "title": "行情快照", "quote": "PE 13.2"}],
            },
        )
        assert resp.status_code == 200
        artifact = resp.json()["artifact"]
        assert artifact["format"] == fmt
        assert artifact["id"].startswith("cs_")
        assert isinstance(artifact["content"], dict)


def test_knowledge_crud_search_and_executor_injection(bot_runtime, monkeypatch):
    store = bot_runtime
    _use_owner(monkeypatch, OWNER_A)

    created = client.post(
        "/api/knowledge",
        json={
            "title": "腾讯控股 Q3 简报沉淀",
            "kind": "studio_brief",
            "symbol": "00700.HK",
            "tags": ["腾讯", "估值"],
            "summary": "云业务毛利率持续改善，视频号广告保持高增。",
            "content": "核心判断：腾讯控股云业务毛利率改善，游戏稳健复苏。",
            "structured": {"verdict": "腾讯基本面稳健"},
            "also_add_memory": True,
        },
    )
    assert created.status_code == 201
    item = created.json()["item"]
    assert item["symbol"] == "00700.HK"
    assert created.json()["memory"] is not None

    listed = client.get("/api/knowledge", params={"q": "腾讯 估值"})
    assert listed.status_code == 200
    assert any(row["id"] == item["id"] for row in listed.json()["items"])

    patched = client.patch(
        f"/api/knowledge/{item['id']}",
        json={"tags": ["腾讯", "港股龙头"], "summary": "更新后的核心摘要"},
    )
    assert patched.status_code == 200
    assert patched.json()["item"]["tags"] == ["腾讯", "港股龙头"]

    # Verify executor injects matched knowledge into bot_prompt & _meta.knowledge_hits
    captured = {}

    async def fake_run_agent_request(payload, history, profile, report, watchlist_store=None, **kwargs):
        captured["bot_prompt"] = payload.bot_prompt
        return AgentResponse(intent="pydantic_ai_agent", summary="结合历史知识库与当前行情已完成分析。", payload={"_meta": {}})

    monkeypatch.setattr(main, "_run_agent_request", fake_run_agent_request)
    bot = store.ensure_default_bot(OWNER_A)
    task, _ = store.create_task(
        owner_id=OWNER_A,
        query="腾讯最新估值与云业务表现如何？",
        session_id="sess-know-1",
        language="zh-CN",
        research_mode="quick",
        idempotency_key="know-exec-1",
    )
    executor = TaskExecutor(store)
    import asyncio
    resp = asyncio.run(executor._run_agent(OwnerContext(owner_id=OWNER_A, mode="local_single_user"), task))
    assert "个人研究知识库沉淀" in captured["bot_prompt"]
    assert "腾讯控股 Q3 简报沉淀" in captured["bot_prompt"]
    hits = resp.payload["_meta"]["knowledge_hits"]
    assert len(hits) == 1 and hits[0]["id"] == item["id"]

    deleted = client.delete(f"/api/knowledge/{item['id']}")
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] == item["id"]
    assert client.get(f"/api/knowledge/{item['id']}").status_code == 404


def test_manual_memory_create_and_monitor_run_now(bot_runtime, monkeypatch):
    _use_owner(monkeypatch, OWNER_A)

    mem_resp = client.post(
        "/api/memories",
        json={"kind": "holding", "text": "持有宁德时代 200 股，重点看海外储能订单"},
    )
    assert mem_resp.status_code == 201
    assert mem_resp.json()["memory"]["kind"] == "holding"

    mon_resp = client.post(
        "/api/monitors",
        json={"name": "腾讯异动", "symbol": "00700.HK", "condition": "price", "threshold": 2.0, "direction": "both"},
    )
    assert mon_resp.status_code == 201
    monitor_id = mon_resp.json()["monitor"]["id"]

    with patch.object(
        monitors,
        "fetch_price_snapshot",
        return_value={"price": 412.5, "change_pct": 3.25, "data_as_of": "2026-11-25", "currency": "HKD"},
    ):
        run_resp = client.post(f"/api/monitors/{monitor_id}/run-now")
    assert run_resp.status_code == 200
    data = run_resp.json()
    assert data["triggered"] is True
    assert "412.50" in data["summary"]


def test_dispatch_formats_feishu_dingtalk_wecom_and_standard():
    note = {"title": "腾讯异动", "body": "涨幅 +3.2%", "severity": "warning", "created_at": "2026-11-25T01:00:00Z"}

    feishu = dispatch._format_webhook_payload(note, "https://open.feishu.cn/open-apis/bot/v2/hook/abc")
    assert feishu["msg_type"] == "interactive"
    assert feishu["card"]["header"]["template"] == "orange"

    ding = dispatch._format_webhook_payload(note, "https://oapi.dingtalk.com/robot/send?access_token=xyz")
    assert ding["msgtype"] == "markdown"
    assert "腾讯异动" in ding["markdown"]["text"]

    wecom = dispatch._format_webhook_payload(note, "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=123")
    assert wecom["msgtype"] == "markdown"
    assert "腾讯异动" in wecom["markdown"]["content"]

    std = dispatch._format_webhook_payload(note, "https://example.com/hook")
    assert std["type"] == "financial_bot.notification"


def test_twice_daily_digest_sends_morning_and_evening(bot_runtime, monkeypatch):
    store = bot_runtime
    bot = store.ensure_default_bot(OWNER_A)
    store.update_bot(
        OWNER_A,
        bot["id"],
        digest_mode="twice_daily",
        morning_digest_hour="08:30",
        digest_hour="18:00",
        webhook_url="https://example.com/hook",
    )
    runner = monitors.MonitorRunner(store)

    class FakeDT:
        @classmethod
        def now(cls):
            return cls()

        def astimezone(self):
            return datetime(2026, 11, 25, 19, 0, 0)

    monkeypatch.setattr(monitors, "datetime", FakeDT)
    monkeypatch.setattr(monitors, "build_digest_body", lambda unread, slot_label="": f"摘要({slot_label})")
    sent_titles = []

    def fake_dispatch(payload, *, webhook_url=None, email_to=None):
        sent_titles.append(payload["title"])
        return {"webhook": True, "email": False}

    monkeypatch.setattr(dispatch, "dispatch_notification", fake_dispatch)

    import asyncio
    count = asyncio.run(runner.run_digests())
    assert count == 2
    assert any("早报" in t for t in sent_titles)
    assert any("晚报" in t for t in sent_titles)
