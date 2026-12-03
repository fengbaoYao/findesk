from __future__ import annotations

from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

import api.chat_studio as chat_studio
import api.main as main
import api.v3_bot as v3_bot_module
from api.financial_bot.db import Database
from api.financial_bot.executor import TaskExecutor
from api.financial_bot.runtime import configure, reset
from api.financial_bot.store import FinancialBotStore
from api.financial_bot.thesis_feedback import evaluate_thesis_impact, parse_rss_headline_xml
from api.main import app
from api.notebook.studio_generator import normalize_artifact_payload

client = TestClient(app)
OWNER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"


@pytest.fixture()
def isolated_store(tmp_path):
    db = Database(sqlite_path=tmp_path / "transplant.sqlite3")
    db.initialize()
    store = FinancialBotStore(db)
    configure(store=store, executor=TaskExecutor(store))
    yield store
    reset()


def test_p1_3_v3_bot_analyst_lens_prompt():
    req = v3_bot_module.V3BotStreamRequest(query="分析腾讯毛利率", lens="short_seller")
    assert req.lens == "short_seller"
    msgs = v3_bot_module._build_answer_messages(
        "分析腾讯毛利率",
        [
            {
                "n": 1,
                "kind": "valuation",
                "source": "FinDesk",
                "title": "估值快照",
                "data_as_of": "2026-11-26",
                "freshness": "today",
                "content": "PE 13.2x",
            }
        ],
        [],
        "zh-CN",
        lens="short_seller",
    )
    assert "做空与财务排雷" in msgs[0]["content"]
    assert "[n]" in msgs[0]["content"]


def test_p0_1_studio_handoff_monitors_fallback_and_llm(monkeypatch):
    monkeypatch.setattr(
        main.settings_store,
        "build_runtime_config",
        lambda base: type("Cfg", (), {"llm_api_key": "", "llm_base_url": "", "llm_model": ""})(),
    )
    monkeypatch.delenv("NOTEBOOK_DEEPSEEK_API_KEY", raising=False)
    res_fb = client.post(
        "/api/chat/studio/handoff-monitors",
        json={
            "title": "英伟达（US.NVDA）研究简报",
            "content": "核心判断：需跟踪下季度财报毛利率及出口政策风险。",
            "symbol": "US.NVDA",
            "format": "brief",
        },
    )
    assert res_fb.status_code == 200
    body_fb = res_fb.json()
    assert body_fb["source"] == "fallback"
    assert len(body_fb["drafts"]) >= 2
    assert any(d["condition"] == "earnings" for d in body_fb["drafts"])

    monkeypatch.setattr(
        main.settings_store,
        "build_runtime_config",
        lambda base: type(
            "Cfg",
            (),
            {"llm_api_key": "sk-live-mock", "llm_base_url": "https://api.deepseek.com", "llm_model": "deepseek-chat"},
        )(),
    )
    mock_json = AsyncMock(
        return_value={
            "drafts": [
                {
                    "name": "NVDA ±4% 波动盯盘",
                    "symbol": "US.NVDA",
                    "condition": "price",
                    "threshold": 4.0,
                    "direction": "both",
                    "interval_minutes": 15,
                    "recommended_role": "sentinel",
                    "rationale": "财报前后波动放大，命中后派发哨兵复核。",
                    "auto_dispatch_agent": True,
                }
            ]
        }
    )
    with patch.object(chat_studio, "_call_structured_json", mock_json):
        res_llm = client.post(
            "/api/chat/studio/handoff-monitors",
            json={"title": "NVDA 深度报告", "content": "数据中心营收增长", "symbol": "US.NVDA"},
        )
    assert res_llm.status_code == 200
    body_llm = res_llm.json()
    assert body_llm["source"] == "llm"
    assert body_llm["drafts"][0]["name"] == "NVDA ±4% 波动盯盘"


def test_p0_2_rss_parse_and_thesis_falsify_feedback(isolated_store):
    rss_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel><item>
      <title>NVIDIA cuts Q4 gross margin guidance amid supply probe</title>
      <link>https://finance.yahoo.com/news/nvda-probe-123.html</link>
      <guid>nvda-guid-1</guid>
      <pubDate>Thu, 26 Nov 2026 00:30:00 +0000</pubDate>
      <description>Guidance trimmed below expectations.</description>
    </item></channel></rss>"""
    snap = parse_rss_headline_xml("US.NVDA", rss_xml)
    assert snap is not None
    assert snap["event_ref"] == "rss:US.NVDA:nvda-guid-1"
    assert "guidance" in snap["title"].lower()

    bot = isolated_store.ensure_default_bot(OWNER)
    isolated_store.create_knowledge_item(
        OWNER,
        title="英伟达高毛利护城河核心假设",
        kind="studio_brief",
        content="预计 Blackwell 放量维持 75% 以上毛利率。",
        summary="维持 75%+ 毛利率假设",
        symbol="US.NVDA",
        tags=["AI算力"],
        bot_id=bot["id"],
    )

    import asyncio

    feedback = asyncio.run(
        evaluate_thesis_impact(
            isolated_store,
            OWNER,
            symbol="US.NVDA",
            event_title=snap["title"],
            event_body=snap["body"] + " downgrade and cut guidance -8.5%",
            event_url=snap["url"],
            bot_id=bot["id"],
        )
    )
    assert feedback["verdict"] == "FALSIFY"
    assert feedback["has_prior_thesis"] is True
    assert feedback["knowledge_item_id"]
    assert feedback["alert_notification_id"]

    notifs = isolated_store.list_notifications(OWNER, bot_id=bot["id"], limit=10)
    assert any(n["id"] == feedback["alert_notification_id"] and n["severity"] == "critical" for n in notifs)


def test_p2_4_table_normalization_and_custom_instructions(monkeypatch):
    norm = normalize_artifact_payload(
        "table",
        {
            "title": "科技龙头估值对比",
            "columns": [
                {"key": "company", "label": "公司", "align": "left"},
                {"key": "pe", "label": "PE(TTM)", "align": "right"},
            ],
            "rows": [
                {"company": "Apple", "pe": "31.2x"},
                {"company": "Microsoft", "pe": 34.5},
            ],
            "footnote": "仅作样本口径对比",
        },
        {1},
    )
    assert norm is not None
    assert len(norm["columns"]) == 2
    assert norm["rows"][1]["pe"] == 34.5

    monkeypatch.setattr(
        main.settings_store,
        "build_runtime_config",
        lambda base: type(
            "Cfg",
            (),
            {"llm_api_key": "sk-live-mock", "llm_base_url": "https://api.deepseek.com", "llm_model": "deepseek-chat"},
        )(),
    )
    captured: dict[str, object] = {}

    async def fake_call(**kwargs):
        captured["system"] = kwargs["system"]
        captured["user_payload"] = kwargs["user_payload"]
        return norm

    with patch.object(chat_studio, "_call_structured_json", AsyncMock(side_effect=fake_call)):
        resp = client.post(
            "/api/chat/studio/generate",
            json={
                "question": "对比苹果和微软估值",
                "answer": "Apple PE 31.2x [1]，Microsoft PE 34.5x [1]。",
                "format": "table",
                "instructions": "重点突出 PE 差异",
                "citations": [{"n": 1, "title": "估值汇总", "quote": "31.2x vs 34.5x"}],
            },
        )
    assert resp.status_code == 200
    assert resp.json()["artifact"]["format"] == "table"
    assert captured["user_payload"]["custom_instructions"] == "重点突出 PE 差异"
    assert "custom_instructions" in str(captured["system"])
