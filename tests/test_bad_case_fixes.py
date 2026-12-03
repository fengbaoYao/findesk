from __future__ import annotations

import json
from pathlib import Path

from api.financial_bot.db import Database
from api.financial_bot.monitors import dispatch_monitor_to_agent
from api.financial_bot.sandbox_executor import _ensure_trend_chart_png, _sanitize_report_leaks
from api.financial_bot.store import FinancialBotStore

OWNER = "11111111-1111-4111-8111-111111111111"


def test_knowledge_search_isolates_cross_symbol_notes(tmp_path: Path) -> None:
    db = Database(sqlite_path=tmp_path / "knowledge_iso.sqlite3")
    db.initialize()
    store = FinancialBotStore(db)
    sentinel = store.get_bot_by_preset(OWNER, "sentinel")

    store.create_knowledge_item(
        OWNER,
        bot_id=sentinel["id"],
        kind="qa_note",
        title="苹果（US.AAPL）产品与业务生态综述",
        summary="苹果服务收入与硬件毛利率波动跟踪笔记",
        content="US.AAPL 苹果公司在手机与服务业务上的现金流评估。",
        symbol="US.AAPL",
        tags=["监控", "波动", "US.AAPL"],
    )
    store.create_knowledge_item(
        OWNER,
        bot_id=sentinel["id"],
        kind="qa_note",
        title="腾讯控股（00700.HK）估值与回购监控笔记",
        summary="00700.HK 腾讯回购节奏与游戏流水异动边界",
        content="腾讯控股（00700.HK）股价波动超过 3% 时的异动核查框架。",
        symbol="00700.HK",
        tags=["监控", "波动", "00700.HK"],
    )
    store.create_knowledge_item(
        OWNER,
        bot_id=sentinel["id"],
        kind="qa_note",
        title="港股高波动异动通用排查清单",
        summary="适用于所有港股标的量价与波动率复盘的通用排查清单",
        content="通用方法论：结合成交量比、20日波动率与均线位置排查股价异动。",
        symbol="",
        tags=["监控", "波动", "通用方法"],
    )

    hits = store.search_knowledge(
        OWNER,
        "定时盯盘规则在 00700.HK 腾讯控股 上已触发，港股波动监控排查",
        bot_id=sentinel["id"],
        symbol="00700.HK",
        limit=5,
    )
    titles = [h["title"] for h in hits]
    assert "苹果（US.AAPL）产品与业务生态综述" not in titles
    assert titles[0] == "腾讯控股（00700.HK）估值与回购监控笔记"
    assert "港股高波动异动通用排查清单" in titles


def test_dispatch_monitor_routes_to_sentinel_without_backfill_duplicates(tmp_path: Path) -> None:
    db = Database(sqlite_path=tmp_path / "dispatch.sqlite3")
    db.initialize()
    store = FinancialBotStore(db)
    executor = store.get_bot_by_preset(OWNER, "executor")
    sentinel = store.get_bot_by_preset(OWNER, "sentinel")

    # Even if an older monitor points to default executor, dispatch_monitor_to_agent routes to sentinel
    with db.connect(owner_id=OWNER, write=True) as conn:
        conn.execute(
            """
            INSERT INTO fb_monitors
                (id, owner_id, bot_id, name, symbol, condition, threshold, direction,
                 interval_minutes, cooldown_minutes, status, auto_dispatch_agent, target_bot_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'price', 3.0, 'both', 15, 120, 'active', 1, ?, '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z')
            """,
            ("mon-legacy-1", OWNER, executor["id"], "腾讯控股价格异动监控", "00700.HK", executor["id"]),
        )

    monitor = store.get_monitor(OWNER, "mon-legacy-1")
    dispatched = dispatch_monitor_to_agent(store, monitor, summary="00700.HK 现价 352.00 (+3.23%)")
    assert dispatched is not None
    assert dispatched["bot_id"] == sentinel["id"]

    # Simulate sandbox execution steps saved on task result + answer message
    result_payload = {
        "summary": "已完成核查",
        "research_steps": [
            {"tool": "sandbox:fetch_market_data", "status": "completed", "evidence_count": 1},
            {"tool": "sandbox:run_python", "status": "completed", "evidence_count": 1},
        ],
    }
    with db.connect(owner_id=OWNER, write=True) as conn:
        conn.execute(
            "UPDATE fb_tasks SET status = 'completed', result_json = ? WHERE id = ? AND owner_id = ?",
            (json.dumps(result_payload, ensure_ascii=False), dispatched["task_id"], OWNER),
        )
    store.append_message(
        OWNER,
        session_id=dispatched["session_id"],
        role="assistant",
        kind="answer",
        content="已完成核查",
        task_id=dispatched["task_id"],
        bot_id=sentinel["id"],
    )

    added = store.backfill_session_messages(OWNER, dispatched["session_id"])
    assert added == 0

    msgs = store.list_messages(OWNER, dispatched["session_id"])
    assert [m["kind"] for m in msgs] == ["delegation", "message", "answer"]
    assert all(m.get("task_id") == dispatched["task_id"] for m in msgs)

    # Calling ensure_preset_bots migrates legacy executor monitor targets to sentinel
    store.ensure_preset_bots(OWNER)
    migrated = store.get_monitor(OWNER, "mon-legacy-1")
    assert migrated is not None
    assert migrated["target_bot_id"] == sentinel["id"]


def test_ensure_trend_chart_png_and_leak_sanitizer(tmp_path: Path) -> None:
    ws = tmp_path / "sandbox_ws"
    ws.mkdir(parents=True, exist_ok=True)
    market_payload = {
        "symbol": "00700.HK",
        "source": "test_market",
        "date_start": "2026-11-01",
        "date_end": "2026-11-27",
        "rows": [
            {"date": f"2026-11-{day:02d}", "close": 340.0 + (day % 7) * 1.5}
            for day in range(1, 26)
        ],
    }
    (ws / "00700.HK_market.json").write_text(json.dumps(market_payload), encoding="utf-8")
    created = _ensure_trend_chart_png(ws, "00700.HK")
    assert created is True
    assert (ws / "trend_chart.png").stat().st_size > 1000

    # Calling again does not overwrite or error once PNG exists
    assert _ensure_trend_chart_png(ws, "00700.HK") is False

    leaked = "样本覆盖：2025-11-20 至 2026-11-27，共 252 个交易日（近 1 年目标），coverage_warning 为空，样本完整。"
    cleaned = _sanitize_report_leaks(leaked)
    assert "coverage_warning" not in cleaned


def test_resolve_user_answer_and_existing_report_preserved(tmp_path: Path) -> None:
    from api.financial_bot.sandbox_executor import _find_existing_report, _resolve_user_answer

    opts = ["近1年估值与回撤", "最新财报拆分", "竞争格局", "沉淀研究备忘录"]
    assert _resolve_user_answer("4", opts) == "选项4（沉淀研究备忘录）"
    assert _resolve_user_answer("1, 3", opts) == "选项1（近1年估值与回撤）；选项3（竞争格局）"
    assert _resolve_user_answer("重点看现金流", opts) == "重点看现金流"

    ws = tmp_path / "ws_existing"
    ws.mkdir(parents=True, exist_ok=True)
    memo_text = "# 00700.HK 深度财报与估值备忘录\n\n" + ("核心主业韧性与回购对冲分析内容。" * 15)
    (ws / "00700.HK_研究备忘录.md").write_text(memo_text, encoding="utf-8")
    (ws / "notes.md").write_text("short", encoding="utf-8")
    found = _find_existing_report(ws)
    assert found is not None
    assert "00700.HK 深度财报与估值备忘录" in found
