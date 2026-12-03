"""Tests for all 8 Public Notebook Studio artifact generators and legacy upgrade."""
import os
import sys
import types
import unittest
from uuid import UUID

try:
    import python_multipart  # noqa: F401
except ImportError:
    _pm = types.ModuleType("python_multipart")
    _pm.__version__ = "0.0.20"
    _pm_sub = types.ModuleType("python_multipart.multipart")
    _pm_sub.parse_options_header = lambda value: (b"", {})
    sys.modules.setdefault("python_multipart", _pm)
    sys.modules.setdefault("python_multipart.multipart", _pm_sub)
    _mp = types.ModuleType("multipart")
    _mp.__version__ = "0.0.20"
    _mp_sub = types.ModuleType("multipart.multipart")
    _mp_sub.parse_options_header = lambda value: (b"", {})
    sys.modules.setdefault("multipart", _mp)
    sys.modules.setdefault("multipart.multipart", _mp_sub)

from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.notebook.public_routes import create_public_notebook_router
from api.notebook.public_store import PublicNotebookStore
from api.supabase_config import SupabaseConfig

BASE = "/api/public-notebook"
TURN_ID = str(UUID(int=99))


class StudioFakeDB:
    def __init__(self):
        self.turn = {
            "id": TURN_ID,
            "query": "近期腾讯为什么下跌？",
            "content": "腾讯近期回调主要受大盘情绪和游戏增速放缓担忧影响 [1]，但广告与AI驱动依然稳健 [2]。",
            "citations": [
                {"n": 1, "source_id": str(UUID(int=1)), "title": "港股科技追踪", "locator": "第2段", "quote": "游戏业务同比增速放缓至 6%。"},
                {"n": 2, "source_id": str(UUID(int=2)), "title": "腾讯财报点评", "locator": "第1段", "quote": "营销服务收入同比增长 20%，全年营收 6,603 亿元。"},
            ],
            "status": "completed",
        }
        self.artifacts = {}
        self.metered = []

    def select(self, table, *, filters, **kwargs):
        if table == "fb_public_notebook_rounds":
            return [self.turn] if filters.get("id") == TURN_ID else []
        if table == "fb_public_notebook_artifacts":
            key = (filters.get("turn_id"), filters.get("format"))
            row = self.artifacts.get(key)
            return [row] if row else []
        return []

    def rpc(self, name, fields):
        op = name.removeprefix("fb_public_notebook_")
        if op == "meter":
            self.metered.append(fields["p_kind"])
            return [{"allowed": True}]
        if op == "save_artifact":
            key = (fields["p_turn_id"], fields["p_format"])
            row = {
                "id": str(UUID(int=200 + len(self.artifacts))),
                "turn_id": fields["p_turn_id"],
                "format": fields["p_format"],
                "title": fields["p_title"],
                "content": fields["p_content"],
                "created_at": "2026-11-23T08:00:00Z",
            }
            self.artifacts[key] = row
            return [row]
        raise AssertionError(f"Unexpected RPC: {op}")


class StudioFakeProvider:
    def __init__(self):
        self.calls = []

    async def generate_json(self, system: str, user: dict, *, max_tokens: int = 1200) -> dict:
        self.calls.append((system[:20], len(user.get("citations", []))))
        if "投研决策简报" in system:
            return {
                "verdict": "短期受游戏增速担忧压制，但广告业务保持 20% 高增 [2]。",
                "catalysts": ["营销服务同比 +20% [2]"],
                "risks": ["游戏同比增速放缓至 6% [1]"],
                "key_metrics": [{"label": "全年营收", "value": "6,603亿元", "citation": 2}],
                "gaps": ["缺少最新单季回购明细"],
            }
        if "事实核验" in system:
            return {
                "claims": [
                    {"claim": "营销服务同比增长 20%", "status": "single", "citations": [2], "note": "仅单一来源提及"},
                    {"claim": "不存在的引用会被过滤", "status": "multi", "citations": [99, 1], "note": ""},
                ]
            }
        if "结构化深度报告" in system:
            return {
                "summary": "腾讯短期波动由市场情绪与业务分化共同导致 [1][2]。",
                "sections": [{"heading": "业务分化", "body": "营销服务同比增长 20% [2]，游戏增速放缓至 6% [1]。"}],
                "findings": ["营销服务增长强劲 [2]"],
                "conclusion": "长期需观察核心游戏流水恢复。",
            }
        if "层级思维导图" in system:
            return {
                "root": "腾讯近期回调归因",
                "branches": [
                    {
                        "name": "承压因素",
                        "tag": "游戏放缓",
                        "citation": 1,
                        "children": [{"label": "游戏同比 +6%", "detail": "增速低于前期预期", "citation": 1}],
                    },
                    {
                        "name": "支撑亮点",
                        "tag": "广告高增",
                        "citation": 2,
                        "children": [{"label": "营销服务 +20%", "detail": "AI 与视频号驱动", "citation": 2}],
                    },
                ],
            }
        if "金融数据可视化" in system:
            return {
                "headline": "腾讯核心指标与增速对比",
                "kpis": [{"label": "全年营收", "value": "6,603 亿元", "delta": "+8%", "tone": "up", "citation": 2}],
                "groups": [
                    {
                        "title": "分业务增速",
                        "unit": "%",
                        "items": [
                            {"label": "营销服务", "value": 20, "display": "+20%", "citation": 2},
                            {"label": "游戏业务", "value": 6, "display": "+6%", "citation": 1},
                        ],
                    }
                ],
                "caveat": "口径来源于公开摘要",
            }
        if "幻灯片策划" in system:
            return {
                "deck_title": "腾讯近期回调复盘",
                "slides": [
                    {
                        "title": "核心结论",
                        "takeaway": "短期估值承压，但广告基本面稳健 [2]",
                        "bullets": ["游戏增速放缓至 6% [1]", "营销服务同比 +20% [2]"],
                        "speaker_note": "先讲结论再展开数据对比。",
                        "citations": [1, 2],
                    }
                ],
            }
        if "双面闪卡" in system:
            return {
                "cards": [
                    {"front": "营销服务最新同比增速是多少？", "back": "同比增长 20%", "evidence": "营销服务收入同比增长 20%。", "citation": 2}
                ]
            }
        if "单选题" in system:
            return {
                "questions": [
                    {
                        "question": "根据引文，腾讯营销服务收入同比增速为多少？",
                        "options": ["6%", "8%", "20%", "35%"],
                        "answer_index": 2,
                        "explanation": "引文 [2] 明确指出营销服务收入同比增长 20%。",
                        "citation": 2,
                    }
                ]
            }
        raise AssertionError(f"Unknown prompt: {system}")


class PublicNotebookStudioTests(unittest.TestCase):
    def setUp(self):
        os.environ["PUBLIC_NOTEBOOK_ENABLED"] = "1"
        self.db = StudioFakeDB()
        self.provider = StudioFakeProvider()
        config = SupabaseConfig("http://supabase.test", "anon", "service")
        store = PublicNotebookStore(config)
        store.client = self.db
        app = FastAPI()
        app.include_router(create_public_notebook_router(
            config, store_factory=lambda _: store, provider_factory=lambda: self.provider,
        ))
        self.client = TestClient(app)

    def test_generate_all_8_formats_and_cache(self):
        formats = ["brief", "outline", "report", "map", "infographic", "slides", "cards", "quiz"]
        for fmt in formats:
            res = self.client.post(f"{BASE}/artifacts/generate", json={"turn_id": TURN_ID, "format": fmt})
            self.assertEqual(res.status_code, 200, (fmt, res.text))
            artifact = res.json()["artifact"]
            self.assertEqual(artifact["format"], fmt)
            self.assertNotIn(" · ", artifact["title"])

        self.assertEqual(len(self.provider.calls), 8)
        # Every call received both citations from round_answer.
        self.assertTrue(all(cite_count == 2 for _, cite_count in self.provider.calls))
        # Out-of-range citation [99] in outline was filtered out cleanly.
        self.assertEqual(self.db.artifacts[(TURN_ID, "outline")]["content"]["claims"][1]["citations"], [1])

        # Second call returns cached DB artifact with zero new provider calls.
        cached = self.client.post(f"{BASE}/artifacts/generate", json={"turn_id": TURN_ID, "format": "brief"})
        self.assertEqual(cached.status_code, 200)
        self.assertEqual(len(self.provider.calls), 8)

        # Force=True triggers regeneration.
        forced = self.client.post(f"{BASE}/artifacts/generate", json={"turn_id": TURN_ID, "format": "brief", "force": True})
        self.assertEqual(forced.status_code, 200)
        self.assertEqual(len(self.provider.calls), 9)

    def test_legacy_stub_artifact_auto_upgrades(self):
        # Seed legacy stub format like {question, citations} or {topics}
        self.db.artifacts[(TURN_ID, "brief")] = {
            "id": str(UUID(int=500)),
            "turn_id": TURN_ID,
            "format": "brief",
            "title": "研究简报 · 近期腾讯为什么下跌？",
            "content": {"question": "近期腾讯为什么下跌？", "citations": []},
            "created_at": "2026-11-21T00:00:00Z",
        }
        res = self.client.post(f"{BASE}/artifacts/generate", json={"turn_id": TURN_ID, "format": "brief"})
        self.assertEqual(res.status_code, 200)
        self.assertIn("verdict", res.json()["artifact"]["content"])
        self.assertEqual(len(self.provider.calls), 1)

    def test_unsupported_format_rejected(self):
        res = self.client.post(f"{BASE}/artifacts/generate", json={"turn_id": TURN_ID, "format": "readout"})
        self.assertEqual(res.status_code, 422)


if __name__ == "__main__":
    unittest.main()
