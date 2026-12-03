from __future__ import annotations

import os
import time
from fastapi.testclient import TestClient
import pytest

import api.financial_bot.monitors as monitors
import api.financial_bot.routes as routes
from api.financial_bot.auth import OwnerContext
from api.financial_bot.db import Database
from api.financial_bot.executor import TaskExecutor
from api.financial_bot.runtime import configure, reset
from api.financial_bot.sandbox_executor import run_sandbox_python
from api.financial_bot.store import FinancialBotStore
import api.main as main
from api.main import app


client = TestClient(app)
OWNER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"


@pytest.fixture()
def sandbox_env(tmp_path, monkeypatch):
    monkeypatch.setenv("FINANCIAL_BOT_SANDBOX_DIR", str(tmp_path / "sandboxes"))
    # Keep sandbox unit tests deterministic/offline even when local .env provides live keys.
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    monkeypatch.delenv("ARK_API_KEY", raising=False)
    monkeypatch.setattr(main.stock_service.config, "llm_api_key", "")
    db = Database(sqlite_path=tmp_path / "sandbox_test.sqlite3")
    db.initialize()
    store = FinancialBotStore(db)
    configure(store=store, executor=TaskExecutor(store))
    monkeypatch.setattr(routes, "resolve_owner", lambda request, config: OwnerContext(owner_id=OWNER, mode="local_single_user"))
    yield store
    reset()


def _wait_task_status(task_id: str, expected: set[str], timeout: float = 12.0) -> dict:
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        res = client.get(f"/api/tasks/{task_id}")
        assert res.status_code == 200
        last = res.json()["task"]
        if last["status"] in expected:
            return last
        time.sleep(0.1)
    raise AssertionError(f"Task {task_id} timed out; last={last}")


def test_bot_role_preset_and_avatar_persistence(sandbox_env):
    res = client.post(
        "/api/bots",
        json={
            "name": "量化实验助手",
            "description": "负责回测脚本与可视化",
            "role_preset": "quant",
            "avatar_config": {
                "preset": "beep",
                "shape": "bot",
                "color": "cyan",
                "face": "screen",
                "style": "vector",
                "variant": "soft",
            },
        },
    )
    assert res.status_code == 201, res.text
    bot = res.json()["bot"]
    assert bot["role_preset"] == "quant"
    assert bot["avatar_config"] == {
        "preset": "beep",
        "shape": "bot",
        "color": "cyan",
        "face": "screen",
        "nose": None,
        "style": "vector",
        "variant": "soft",
    }

    patch = client.patch(
        f"/api/bots/{bot['id']}",
        json={
            "role_preset": "researcher",
            "avatar_config": {
                "preset": "rusty",
                "shape": "fox",
                "color": "orange",
                "face": "line",
                "nose": "bow",
                "style": "pixel",
                "variant": "crisp",
            },
        },
    )
    assert patch.status_code == 200
    assert patch.json()["bot"]["role_preset"] == "researcher"
    assert patch.json()["bot"]["avatar_config"] == {
        "preset": "rusty",
        "shape": "fox",
        "color": "orange",
        "face": "line",
        "nose": "bow",
        "style": "pixel",
        "variant": "crisp",
    }


def test_sandbox_runner_strips_secrets_and_isolates_workspace(tmp_path, monkeypatch):
    monkeypatch.setenv("TEST_SECRET_KEY", "super-secret-value")
    ws = tmp_path / "ws"
    out = run_sandbox_python(
        ws,
        "import os; print('HAS_SECRET=' + str('TEST_SECRET_KEY' in os.environ)); open('out.txt','w').write('ok')",
        filename="check.py",
    )
    assert out["ok"] is True
    assert "HAS_SECRET=False" in out["stdout"]
    assert "out.txt" in out["created_files"]


def test_sandbox_interactive_waiting_user_respond_and_files(sandbox_env):
    bot = sandbox_env.ensure_default_bot(OWNER)
    sess = client.post("/api/threads", json={"bot_id": bot["id"], "title": "交互沙箱"}).json()["session"]["session_id"]

    create = client.post(
        "/api/tasks",
        json={
            "query": "请帮我确认后回测 00700.HK 表现并出图",
            "session_id": sess,
            "bot_id": bot["id"],
            "execution_mode": "sandbox",
        },
    )
    assert create.status_code == 201, create.text
    task = create.json()["task"]
    assert task["execution_mode"] == "sandbox"

    waiting = _wait_task_status(task["id"], {"waiting_user"})
    assert waiting["waiting_reason"] == "question"
    assert waiting["attention"]["question"]

    resp = client.post(f"/api/tasks/{task['id']}/respond", json={"answer": "近 30 日量价波动与 PNG 趋势图"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["task"]["status"] == "running"

    done = _wait_task_status(task["id"], {"completed"})
    assert done["result"]["meta"]["execution_mode"] == "sandbox"

    files_res = client.get(f"/api/tasks/{task['id']}/sandbox/files")
    assert files_res.status_code == 200
    names = [f["name"] for f in files_res.json()["files"]]
    assert "trend_chart.png" in names
    assert "report.md" in names

    img_res = client.get(f"/api/tasks/{task['id']}/sandbox/files/trend_chart.png")
    assert img_res.status_code == 200
    assert img_res.headers.get("content-type", "").startswith("image/png")
    assert img_res.content[:4] == b"\x89PNG"
    assert len(img_res.content) > 5000

    dl = client.get(f"/api/tasks/{task['id']}/sandbox/files/report.md")
    assert dl.status_code == 200
    assert "00700.HK" in dl.text

    # Path traversal blocked
    bad = client.get(f"/api/tasks/{task['id']}/sandbox/files/..%2F..%2Fsecret.txt")
    assert bad.status_code in (400, 404)


def test_chat_delegate_and_monitor_auto_dispatch(sandbox_env, monkeypatch):
    target_bot = client.post(
        "/api/bots",
        json={"name": "沙箱执行官", "role_preset": "executor", "avatar_config": {"shape": "bot", "color": "blue", "face": "screen"}},
    ).json()["bot"]

    dlg = client.post(
        "/api/chat/delegate",
        json={
            "query": "请深入跟踪 00700.HK 波动率并在沙箱出图",
            "bot_id": target_bot["id"],
            "symbol": "00700.HK",
            "context_summary": "Chat-Bot 初步摘要：PE 约 18x。",
            "execution_mode": "sandbox",
            "origin": "chat_manual",
        },
    )
    assert dlg.status_code == 201, dlg.text
    d = dlg.json()
    assert d["bot_id"] == target_bot["id"]
    done = _wait_task_status(d["task"]["id"], {"completed"})
    assert done["execution_mode"] == "sandbox"

    mon = client.post(
        "/api/monitors",
        json={
            "bot_id": target_bot["id"],
            "name": "腾讯自动派单盯盘",
            "symbol": "00700.HK",
            "condition": "price",
            "threshold": 2.0,
            "direction": "both",
            "auto_dispatch_agent": True,
            "target_bot_id": target_bot["id"],
        },
    )
    assert mon.status_code == 201, mon.text
    monitor = mon.json()["monitor"]
    assert monitor["auto_dispatch_agent"] is True

    monkeypatch.setattr(monitors, "fetch_price_snapshot", lambda sym: {"price": 395.0, "change_pct": 4.2, "data_as_of": "2026-11-25", "currency": "HKD"})
    run = client.post(f"/api/monitors/{monitor['id']}/run-now")
    assert run.status_code == 200, run.text
    r_json = run.json()
    assert r_json["triggered"] is True
    assert r_json["dispatched_task_id"]
    _wait_task_status(r_json["dispatched_task_id"], {"completed"})


def test_sandbox_period_inference_source_label_and_coverage_warning(tmp_path):
    from api.financial_bot.sandbox_executor import (
        _fetch_market_data_sync,
        _infer_requested_days,
        _market_data_source_label,
    )

    days_yr, label_yr = _infer_requested_days("分析腾讯回测", "近 1 年趋势与回撤测算")
    assert days_yr == 252
    assert "252" in label_yr

    assert _market_data_source_label("00700.HK", used_fetcher=True).startswith("hk_market_history")
    assert _market_data_source_label("US.AAPL", used_fetcher=True).startswith("us_market_history")
    assert _market_data_source_label("sh600519", used_fetcher=True).startswith("cn_a_share_history")

    res = _fetch_market_data_sync(tmp_path, "00700.HK", days=252)
    assert res["requested_days"] == 252
    assert res["source"] != "ashare_data"
    if res["count"] < 189:
        assert res["coverage_warning"]

