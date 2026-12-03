import json
from uuid import UUID

from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.notebook.public_routes import create_public_notebook_router
from api.notebook.public_store import PublicNotebookStore
from api.notebook.vector_store import build_vector_evidence, chunk_source
from api.supabase_config import SupabaseConfig

BASE = "/api/public-notebook"
LOCAL_ID = str(UUID(int=11))
WEB_1 = str(UUID(int=21))
WEB_2 = str(UUID(int=22))
QUESTION = str(UUID(int=31))
ANSWER = str(UUID(int=41))


class VectorSearchDB:
    def __init__(self):
        self.sources = {
            LOCAL_ID: {
                "id": LOCAL_ID,
                "title": "本地财报备忘",
                "url": "note://local-1",
                "status": "ready",
                "kind": "note",
                "origin": "local",
                "content": "本地记录：腾讯 2024 年全年营收为 6,603 亿元人民币。",
                "excerpt": "本地记录：腾讯 2024 年全年营收为 6,603 亿元人民币。",
                "gaps": [],
                "locations": [],
                "version": 1,
                "updated_at": "2026-11-20T00:00:00Z",
            }
        }
        self.chunks = {}
        self.rounds = []
        self.metered = []

    def select(self, table, *, filters, **kwargs):
        if table == "fb_public_notebook_rounds":
            return [r for r in self.rounds if all(r.get(k) == v for k, v in filters.items())]
        if table == "fb_public_notebook_sources":
            row = self.sources.get(filters.get("id"))
            return [row] if row else []
        return []

    def request(self, method, table, *, params):
        assert method == "GET" and table == "fb_public_notebook_sources"
        ids = params["id"][4:-1].split(",") if "id" in params else list(self.sources)
        return [self.sources[i] for i in ids if i in self.sources and self.sources[i]["status"] in {"ready", "partial"}]

    def rpc(self, name, fields):
        op = name.removeprefix("fb_public_notebook_")
        if op == "meter":
            self.metered.append(fields["p_kind"])
            return [{"allowed": True}]
        if op == "upsert_web_sources":
            out = []
            for idx, item in enumerate(fields["p_sources"]):
                existing = next((s for s in self.sources.values() if s["url"] == item["url"]), None)
                if existing:
                    out.append(existing)
                    continue
                sid = WEB_1 if idx == 0 else WEB_2
                row = {
                    **item,
                    "id": sid,
                    "kind": "web",
                    "origin": "web",
                    "version": 1,
                    "updated_at": "2026-11-20T01:00:00Z",
                }
                self.sources[sid] = row
                out.append(row)
            return out
        if op == "get_chunks":
            target = set(fields.get("p_sources") or [])
            rows = []
            for sid, items in self.chunks.items():
                if not target or sid in target:
                    rows.extend(items)
            return rows
        if op == "save_chunks":
            self.chunks[fields["p_source"]] = [
                {**c, "source_id": fields["p_source"], "source_version": fields["p_version"]}
                for c in fields["p_chunks"]
            ]
            return []
        if op == "promote_source":
            row = self.sources[fields["p_source"]]
            row["origin"] = "local"
            return [row]
        if op == "begin_chat":
            turn = {
                "id": ANSWER,
                "question_id": QUESTION,
                "role": "assistant",
                "attempt_id": "att-1",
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


class WebProvider:
    def __init__(self):
        self.search_calls = []

    async def plan(self, query):
        return ["比亚迪 2025 销量", "比亚迪 出海 出口"]

    async def search(self, query, *, ori_question=None, need_content=False, count=10):
        assert need_content is True and ori_question
        self.search_calls.append(query)
        return [
            {
                "url": "https://example.com/byd-2025",
                "title": "比亚迪 2025 年销量突破 427 万辆",
                "snippet": "2025 年比亚迪累计销量超 427 万辆，海外销量同比增长。",
                "summary": "2025 年比亚迪全年销量数据表现强劲。",
                "content": "比亚迪官方披露，2025 年全年新能源乘用车销量达到 427 万辆，其中海外市场出口同比增长明显，成为重要增长极。",
                "site_name": "财联社",
                "site_icon": "https://example.com/favicon.ico",
                "date": "2026-01-10T00:00:00+00:00",
                "rerank_score": 2.7,
                "authority": 4,
            },
            {
                "url": "https://example.com/byd-export",
                "title": "比亚迪海外工厂与出口数据跟踪",
                "snippet": "海外交付量持续攀升。",
                "summary": "比亚迪在欧洲和东南亚持续扩大本地化生产与出口规模，2025 年海外交付量超过 45 万辆。",
                "content": "",
                "site_name": "证券时报",
                "rerank_score": 2.1,
                "authority": 3,
            },
        ]

    async def chat(self, messages):
        yield "比亚迪 2025 年销量达到 427 万辆 [1]，海外交付量超过 45 万辆 [2]。"

    async def suggest(self, question, answer):
        return ["比亚迪 2025 年毛利率如何？"]


def test_vector_chunk_retrieval_reduces_tokens():
    long_filler = "这是一段无关的宏观看法与背景铺垫内容。" * 120
    relevant = "比亚迪 2025 年全年海外出口销量达到 45 万辆，同比增长 72%。"
    sources = [{
        "id": WEB_1,
        "title": "比亚迪 2025 年报",
        "url": "https://example.com/byd",
        "status": "ready",
        "origin": "web",
        "version": 1,
        "rerank_score": 2.6,
        "content": "\n\n".join([long_filler, relevant, long_filler]),
    }]
    chunks = {WEB_1: chunk_source(sources[0])}
    assert len(chunks[WEB_1]) >= 3
    evidence, token_saved = build_vector_evidence(
        "比亚迪 2025 年海外出口销量多少？",
        ["比亚迪 2025 海外出口"],
        sources,
        chunks,
        max_bytes=2600,
        max_chunks=2,
    )
    assert token_saved > 500
    assert any("45 万辆" in ref["quote"] for ref in evidence.refs.values())


def test_public_web_search_stream_and_promote(monkeypatch):
    monkeypatch.setenv("PUBLIC_NOTEBOOK_ENABLED", "1")
    config = SupabaseConfig("http://supabase.test", "anon", "service")
    db = VectorSearchDB()
    store = PublicNotebookStore(config)
    store.client = db
    provider = WebProvider()

    app = FastAPI()
    app.include_router(create_public_notebook_router(
        config, store_factory=lambda _: store, provider_factory=lambda: provider,
    ))
    client = TestClient(app)

    res = client.post(f"{BASE}/messages/stream", json={
        "query": "比亚迪 2025 年销量和出海情况怎么样？",
        "request_id": "web-req-1",
        "source_ids": [],
        "web_search": True,
    })
    assert res.status_code == 200
    frames = [
        (lines[0].removeprefix("event: "), json.loads(lines[1].removeprefix("data: ")))
        for lines in (frame.splitlines() for frame in res.text.strip().split("\n\n"))
    ]
    event_names = [name for name, _ in frames]
    assert event_names[0] == "progress"
    assert "intent" in event_names
    assert event_names.count("source") == 2
    assert "delta" in event_names
    assert "citations" in event_names
    assert "done" in event_names
    assert "suggest" in event_names

    source_events = [data["source"] for name, data in frames if name == "source"]
    assert all(s["origin"] == "web" and s["cached"] is False for s in source_events)
    assert len(db.chunks) == 2

    # Second query hitting the same URLs should report cached=True from local vector DB.
    res2 = client.post(f"{BASE}/messages/stream", json={
        "query": "比亚迪海外销量有多少？",
        "request_id": "web-req-2",
        "source_ids": [LOCAL_ID],
        "web_search": True,
    })
    assert res2.status_code == 200
    frames2 = [
        (lines[0].removeprefix("event: "), json.loads(lines[1].removeprefix("data: ")))
        for lines in (frame.splitlines() for frame in res2.text.strip().split("\n\n"))
    ]
    source_events2 = [data["source"] for name, data in frames2 if name == "source"]
    assert all(s["cached"] is True for s in source_events2)

    # Promote a web search source into persistent local data.
    promoted = client.post(f"{BASE}/sources/{WEB_1}/promote")
    assert promoted.status_code == 200
    assert promoted.json()["source"]["origin"] == "local"
