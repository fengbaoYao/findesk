from __future__ import annotations

import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter

import api.financial_bot.notebooklm_bridge as nlm_bridge
import api.financial_bot.routes as routes
import api.main as main
from api.financial_bot.auth import OwnerContext
from api.financial_bot.db import Database
from api.financial_bot.executor import TaskExecutor
from api.financial_bot.runtime import configure, reset
from api.financial_bot.store import FinancialBotStore
from api.main import app

client = TestClient(app)
OWNER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"


@pytest.fixture()
def isolated_runtime(tmp_path, monkeypatch):
    db = Database(sqlite_path=tmp_path / "guide.sqlite3")
    db.initialize()
    store = FinancialBotStore(db)
    configure(store=store, executor=TaskExecutor(store))
    ctx = OwnerContext(owner_id=OWNER, mode="local_single_user")
    monkeypatch.setattr(routes, "resolve_owner", lambda request, config: ctx)
    monkeypatch.setattr(nlm_bridge, "resolve_owner", lambda request, config: ctx)
    monkeypatch.setenv("NOTEBOOKLM_STORAGE_PATH", str(tmp_path / "missing_storage.json"))
    yield store
    reset()


def test_notebooklm_status_and_deep_research_demo_flow(isolated_runtime):
    st = client.get("/api/notebooklm/status")
    assert st.status_code == 200
    st_body = st.json()
    assert st_body["installed"] is True
    assert st_body["authenticated"] is False
    assert len(st_body["usage_steps"]) >= 3

    start_res = client.post(
        "/api/notebooklm/deep-research/start",
        json={"query": "英伟达 Blackwell 供应链与毛利率分析", "mode": "deep", "symbol": "US.NVDA", "demo": True},
    )
    assert start_res.status_code == 200
    job_id = start_res.json()["job_id"]

    poll_res = client.get(f"/api/notebooklm/deep-research/{job_id}")
    assert poll_res.status_code == 200
    poll_body = poll_res.json()
    assert poll_body["status"] == "completed"
    assert len(poll_body["sources"]) >= 3

    imp_res = client.post(f"/api/notebooklm/deep-research/{job_id}/import")
    assert imp_res.status_code == 200
    imp_body = imp_res.json()
    assert imp_body["item"]["kind"] == "deep_research"
    assert imp_body["item"]["symbol"] == "US.NVDA"


def test_notebooklm_visual_infographic_fallback_without_cookie(isolated_runtime):
    res = client.post(
        "/api/notebooklm/infographic/generate",
        json={
            "title": "腾讯控股核心指标对比",
            "content": "PE 13.2x，股价 378.60 HKD",
            "orientation": "landscape",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["mode"] == "native_fallback"
    assert body["auth_required"] is True


def test_n1_upload_pdf_and_markdown_generates_source_guide(isolated_runtime, monkeypatch):
    monkeypatch.setattr(
        main.settings_store,
        "build_runtime_config",
        lambda base: type("Cfg", (), {"llm_api_key": "", "llm_base_url": "", "llm_model": ""})(),
    )

    # 1. Markdown report upload
    md_bytes = "# 第一章：英伟达 CAPEX 分析\n\nUS.NVDA 数据中心营收保持高速增长，需关注毛利率变化。\n\n## 第二章：风险\n\n注意自研 ASIC 替代曲线。\n".encode("utf-8")
    res_md = client.post(
        "/api/knowledge/upload",
        files={"file": ("nvda_2026_report.md", md_bytes, "text/markdown")},
    )
    assert res_md.status_code == 201
    md_body = res_md.json()
    assert md_body["item"]["kind"] == "uploaded_report"
    assert md_body["item"]["symbol"] == "US.NVDA"
    assert len(md_body["guide"]["suggested_questions"]) >= 3
    assert len(md_body["guide"]["sections"]) >= 2

    # 2. Valid multi-page PDF upload via pypdf.PdfWriter
    writer = PdfWriter()
    writer.add_blank_page(width=300, height=400)
    writer.add_blank_page(width=300, height=400)
    pdf_buf = io.BytesIO()
    writer.write(pdf_buf)

    res_pdf = client.post(
        "/api/knowledge/upload",
        data={"symbol": "00700.HK"},
        files={"file": ("tencent_200p_sample.pdf", pdf_buf.getvalue(), "application/pdf")},
    )
    assert res_pdf.status_code == 201
    pdf_body = res_pdf.json()
    assert pdf_body["guide"]["page_count"] == 2
    assert pdf_body["item"]["symbol"] == "00700.HK"


def test_n2_scoped_knowledge_and_n4_gap_diagnosis(isolated_runtime):
    store: FinancialBotStore = isolated_runtime
    bot = store.ensure_default_bot(OWNER)
    thread = store.create_thread(OWNER, bot_id=bot["id"], parent_session_id=None, title="定向来源测试")
    item_a = store.create_knowledge_item(
        OWNER,
        title="204页算力研报",
        kind="uploaded_report",
        content="重点论述 Blackwell 毛利率。",
        symbol="US.NVDA",
        tags=["深度研报"],
        bot_id=bot["id"],
    )

    # Check N4 gap diagnosis identifies missing skeptic/monitor/deep_research/table angles
    gap_res = client.post(
        "/api/knowledge/suggest-next-steps",
        json={"symbol": "US.NVDA", "bot_id": bot["id"], "knowledge_ids": [item_a["id"]]},
    )
    assert gap_res.status_code == 200
    gap_body = gap_res.json()
    assert gap_body["symbol"] == "US.NVDA"
    assert gap_body["coverage_score"] == 20
    assert any(s["action_type"] == "handoff_monitor" for s in gap_body["suggestions"])

    # Check N2 TaskCreateRequest preserves selected_knowledge_ids in task.ui_context
    task_res = client.post(
        "/api/tasks",
        json={
            "query": "只依据我选中的研报回答毛利率口径",
            "session_id": thread["session_id"],
            "bot_id": bot["id"],
            "language": "zh-CN",
            "research_mode": "quick",
            "execution_mode": "sandbox",
            "idempotency_key": "scoped-test-1",
            "selected_knowledge_ids": [item_a["id"]],
        },
    )
    assert task_res.status_code in (200, 201)
    stored_task = store.get_task(OWNER, task_res.json()["task"]["id"])
    assert stored_task is not None
    assert stored_task["ui_context"]["selected_knowledge_ids"] == [item_a["id"]]


def test_notebooklm_multi_profile_status_detection(isolated_runtime, tmp_path, monkeypatch):
    monkeypatch.delenv("NOTEBOOKLM_STORAGE_PATH", raising=False)
    nlm_home = tmp_path / "nlm_home"
    monkeypatch.setenv("NOTEBOOKLM_HOME", str(nlm_home))

    acct1_dir = nlm_home / "profiles" / "acct1"
    acct2_dir = nlm_home / "profiles" / "acct2"
    acct1_dir.mkdir(parents=True)
    acct2_dir.mkdir(parents=True)
    acct1_storage = acct1_dir / "storage_state.json"
    acct1_storage.write_text('{"cookies": [], "origins": []}', encoding="utf-8")

    st = client.get("/api/notebooklm/status")
    assert st.status_code == 200
    body = st.json()
    assert body["installed"] is True
    assert body["authenticated"] is True
    assert body["storage_path"] == str(acct1_storage.resolve())

    profiles_by_name = {p["name"]: p for p in body["profiles"]}
    assert "acct1" in profiles_by_name
    assert "acct2" in profiles_by_name
    assert profiles_by_name["acct1"]["authenticated"] is True
    assert profiles_by_name["acct2"]["authenticated"] is False


def test_notebooklm_real_owner_resolution_without_mock(tmp_path, monkeypatch):
    db = Database(sqlite_path=tmp_path / "real_owner.sqlite3")
    db.initialize()
    store = FinancialBotStore(db)
    configure(store=store, executor=TaskExecutor(store))
    monkeypatch.setenv("NOTEBOOKLM_STORAGE_PATH", str(tmp_path / "missing_storage.json"))
    try:
        res = client.post(
            "/api/notebooklm/deep-research/start",
            json={"query": "NVIDIA Blackwell", "mode": "fast", "demo": True},
        )
        assert res.status_code == 200
        body = res.json()
        assert "job_id" in body
        assert body["status"] == "running"
    finally:
        reset()


def test_notebooklm_live_poll_not_found_falls_back_to_notebook_poll(isolated_runtime, tmp_path, monkeypatch):
    import sys
    from types import SimpleNamespace

    storage = tmp_path / "ok_storage.json"
    storage.write_text('{"cookies": [], "origins": []}', encoding="utf-8")
    monkeypatch.setenv("NOTEBOOKLM_STORAGE_PATH", str(storage))

    poll_calls: list[tuple[str, str | None]] = []

    class _FakeResearch:
        async def start(self, nb_id, query, source="web", mode="deep"):
            return SimpleNamespace(task_id="start_tid_mismatch")

        async def poll(self, nb_id, task_id=None):
            poll_calls.append((nb_id, task_id))
            if task_id == "start_tid_mismatch":
                return SimpleNamespace(task_id=task_id, status="not_found", sources=[], summary="", report="")
            return SimpleNamespace(
                task_id="actual_poll_tid",
                status="completed",
                sources=[SimpleNamespace(title="腾讯研报", url="https://example.com/tencent", hint="估值承压")],
                summary="",
                report="## Deep Research 完整报告\n核心结论正文。",
            )

        async def import_sources(self, nb_id, task_id, sources):
            return []

    class _FakeNotebooks:
        async def create(self, title):
            return SimpleNamespace(id="nb_test_1")

    class _FakeClient:
        notebooks = _FakeNotebooks()
        research = _FakeResearch()

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

    class _FakeSDK:
        class NotebookLMClient:
            @staticmethod
            async def from_storage(path):
                return _FakeClient()

    monkeypatch.setitem(sys.modules, "notebooklm", _FakeSDK)

    start_res = client.post(
        "/api/notebooklm/deep-research/start",
        json={"query": "腾讯下跌原因", "mode": "deep", "symbol": "00700.HK", "demo": False},
    )
    assert start_res.status_code == 200
    job_id = start_res.json()["job_id"]

    poll_res = client.get(f"/api/notebooklm/deep-research/{job_id}")
    assert poll_res.status_code == 200
    body = poll_res.json()
    assert body["status"] == "completed"
    assert "核心结论正文" in body["summary"]
    assert len(body["sources"]) == 1
    assert poll_calls == [("nb_test_1", "start_tid_mismatch"), ("nb_test_1", None)]
