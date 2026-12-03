"""Notebook v4 acceptance tests with injected providers and an optional local database."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import httpx
import pytest

from api.notebook.provider import DeepSeekProvider, ProviderError
from api.notebook.routes import create_notebook_router, invited_users
from api.notebook.schemas import NotebookSourceItem
from api.notebook.service import NotebookResearch, build_evidence, normalize_url
from api.supabase_config import SupabaseConfig

A, B, C = [UUID(int=i) for i in (1, 2, 3)]
BOOK, SOURCE, OTHER_SOURCE, MESSAGE = [str(UUID(int=i)) for i in (10, 11, 12, 13)]


def source(source_id=SOURCE, content="2025 年营收为 72 亿元。"):
    return {"id": source_id, "url": "https://example.com/a", "title": "原文", "status": "ready",
            "content": content, "version": 1}


class Store:
    def __init__(self):
        self.sources = [source(), source(OTHER_SOURCE, "上期利润：只能在未选源看到的数值")]
        self.result = None
        self.metered = []
        self.finishes = []

    def book(self, book_id):
        if book_id != BOOK:
            raise HTTPException(404, "Not Found")
        return {"id": book_id, "title": "财报", "source_count": len(self.sources)}

    def list(self):
        return [self.book(BOOK)]

    def detail(self, book_id):
        return {"notebook": self.book(book_id), "sources": [], "messages": [], "notes": []}

    def lookup(self, *args):
        return self.result if self.result and self.result["status"] == "completed" else None

    def sources_for_chat(self, book_id, source_ids):
        rows = [row for row in self.sources if row["id"] in source_ids]
        if len(rows) != len(source_ids):
            raise HTTPException(422)
        return rows

    def begin(self, book_id, request_id, query, source_ids, evidence):
        assert not any("quote" in ref for ref in evidence)
        return {"attempt_id": "attempt", "status": "streaming"}

    def finish(self, book_id, attempt, status, content="", citations=None):
        self.finishes.append(status)
        self.result = {"id": MESSAGE, "role": "assistant", "status": status, "content": content, "citations": citations or []}
        return self.result

    def meter(self, kind):
        self.metered.append(kind)

    def source_for_url(self, book_id, url):
        return next((row for row in self.sources if row["url"] == url), None)

    def put_sources(self, book_id, payloads):
        return [next(row for row in self.sources if row["id"] == payload["cached_id"])
                if "cached_id" in payload else self.put_source(book_id, payload) for payload in payloads]

    def put_source(self, book_id, payload):
        old = self.source_for_url(book_id, payload["url"])
        if old:
            old.update(payload)
            return old
        created = {"id": str(uuid4()), **payload}
        self.sources.append(created)
        return created


class Provider:
    def __init__(self):
        self.requests = []
        self.calls = 0
        self.fail_chat = False
        self.fail_fetch = False

    async def chat(self, messages):
        self.requests.append(messages)
        yield "本期营收 72 亿元 [1]"
        if self.fail_chat:
            raise ProviderError("中断", retryable=True)
        yield "。其他数据待核对 [9"
        yield "9]。"

    async def plan(self, query):
        return ["腾讯 2025 财报", "腾讯 财报 2024"]

    async def search(self, query):
        return [{"url": "https://example.com/report?utm_source=feed#p1", "title": "报告", "snippet": query}]

    async def fetch(self, url):
        self.calls += 1
        if self.calls == 1 or self.fail_fetch:
            raise ProviderError("暂时不可用", retryable=True)
        return {"title": "报告", "content": "财" * 25001}


def fake_client():
    app, store, provider = FastAPI(), Store(), Provider()

    def auth(request, config):
        if not (header := request.headers.get("authorization")):
            raise HTTPException(401)
        return SimpleNamespace(id=UUID(header))

    app.include_router(create_notebook_router(
        SupabaseConfig(service_role_key="test-placeholder"), provider_factory=lambda: provider,
        store_factory=lambda config, owner: store if owner == A else StoreForB(), auth=auth,
        invites=lambda: frozenset([A, B]), research=NotebookResearch(validate_url=lambda url: None),
    ))
    return TestClient(app), store, provider


class StoreForB:
    def detail(self, book_id):
        raise HTTPException(404)


def post_question(client, **fields):
    return client.post(f"/api/notebooks/{BOOK}/messages/stream", headers={"authorization": str(A)},
                       json={"query": "本期营收？", "source_ids": [SOURCE], "request_id": "r1", **fields})


def events(response):
    return [(part.splitlines()[0][7:], json.loads(part.splitlines()[1][6:]))
            for part in response.text.strip().split("\n\n")]


def test_invite_gate_and_owner_isolation():
    client, _, _ = fake_client()
    assert client.get("/api/notebooks").status_code == 401
    assert client.get("/api/notebooks", headers={"authorization": str(C)}).status_code == 403
    assert client.get(f"/api/notebooks/{BOOK}", headers={"authorization": str(B)}).status_code == 404
    assert client.get("/api/notebooks/", headers={"authorization": str(A)}).json()["notebooks"][0]["id"] == BOOK
    assert len(invited_users(",".join(str(UUID(int=i)) for i in range(4)))) == 4
    with pytest.raises(ValueError):
        invited_users(",".join(str(UUID(int=i)) for i in range(5)))
    with pytest.raises(ValueError):
        invited_users(str(A), "5")


def test_stream_contract_excludes_unselected_sources_and_replays_without_charge():
    client, store, provider = fake_client()
    store.result = {"status": "failed", "content": "旧答案包含另一期未知数据"}
    result = events(post_question(client))
    assert [kind for kind, _ in result] == ["progress", "delta", "delta", "delta", "citations", "done"]
    assert "".join(data["text"] for kind, data in result if kind == "delta") == store.result["content"]
    cited = result[-2][1]["citations"]
    assert [(r["n"], r["source_id"], r["quote"]) for r in cited] == [(1, SOURCE, source()["content"])]
    assert result[-1][1]["message"] == store.result
    assert "[99]" not in store.result["content"]
    payload = json.loads(provider.requests[0][1]["content"])
    assert payload["fragments"] == [{"n": 1, "title": "原文", "text": source()["content"]}]
    assert "旧答案" not in str(provider.requests)
    assert "未选源" not in str(provider.requests)
    assert events(post_question(client))[-1] == result[-1]
    assert len(provider.requests) == 1 and store.finishes == ["completed"]


def test_partial_stream_failure_can_retry_same_request():
    client, store, provider = fake_client()
    provider.fail_chat = True
    assert events(post_question(client))[-1] == ("error", {"message": "中断"})
    assert store.finishes == ["failed"] and store.result["content"] == ""
    provider.fail_chat = False
    assert events(post_question(client))[-1][0] == "done"
    assert store.finishes == ["failed", "completed"]


def test_search_dedup_and_import_retry():
    client, store, provider = fake_client()
    headers = {"authorization": str(A)}
    path = f"/api/notebooks/{BOOK}/sources"
    result = client.post(path + "/search", headers=headers, json={"query": "腾讯财报", "mode": "deep"}).json()
    assert len(result["candidates"]) == 1 and result["candidates"][0]["url"] == "https://example.com/report"
    assert store.metered == ["plan", "search", "search"] and len(store.sources) == 2
    body = {"items": [{"url": "https://EXAMPLE.com:443/report?utm_source=feed#p1"}, {"url": "https://example.com/report"}]}
    provider.fail_fetch = True
    first = client.post(path, headers=headers, json=body).json()["sources"]
    assert len(first) == 1 and first[0]["status"] == "unavailable"
    provider.fail_fetch = False
    second = client.post(path, headers=headers, json=body).json()["sources"]
    assert second[0]["id"] == first[0]["id"] and second[0]["status"] == "partial"
    assert client.post(path, headers=headers, json=body).status_code == 200
    assert provider.calls == 3
    assert normalize_url("https://Example.com/a?key=2&fbclid=xyz#t") == "https://example.com/a?key=2"
    assert client.post(path, headers=headers, json={"items": [{"url": "https://127.0.0.1/"}]}).status_code == 422


def test_evidence_budget_and_exact_passages():
    sources = [source(str(UUID(int=i)), ('"财务段落\\数值' * 5000)[:25000]) for i in range(20, 32)]
    evidence = build_evidence("中文问题" * 1000, sources)
    assert len(json.dumps(evidence.messages, ensure_ascii=False).encode()) <= 58000
    content = {row["id"]: row["content"] for row in sources}
    for ref in evidence.refs.values():
        assert content[ref["source_id"]][ref["start"]:ref["end"]] == ref["quote"]
    assert len(json.loads(evidence.messages[1]["content"])["incomplete_sources"]) == 12


def test_deepseek_provider_matches_official_requests():
    def respond(request):
        payload = json.loads(request.content)
        assert request.url.host == "api.deepseek.com"
        if request.url.path.endswith("/search"):
            assert payload == {"query": "腾讯", "count": 10, "need_content": False}
            return httpx.Response(200, json={"results": [{"url": "https://example.com"}]})
        if request.url.path.endswith("/fetch"):
            assert payload == {"url": "https://example.com"}
            return httpx.Response(200, json={"title": "报告", "content": "数据"})
        assert payload["model"] == "deepseek-flash" and request.url.path == "/chat/completions"
        assert "tools" not in payload
        if not payload["stream"]:
            return httpx.Response(200, json={"choices": [{"message": {"content": '{"queries":["一","二"]}'}}]})
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=(
            'data: {"choices":[{"delta":{"content":"数据"}}]}\n\n'
            'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'
            'data: [DONE]\n\n').encode())

    async def run():
        provider = DeepSeekProvider("test-key", transport=httpx.MockTransport(respond))
        assert await provider.search("腾讯") == [{"url": "https://example.com"}]
        assert (await provider.fetch("https://example.com"))["content"] == "数据"
        assert await provider.plan("腾讯") == ["一", "二"]
        assert [part async for part in provider.chat([])] == ["数据"]

    asyncio.run(run())


def test_disconnect_cancels_attempt_and_cleans_up():
    async def run():
        store = Store()
        provider_started = asyncio.Event()
        disconnect = asyncio.Event()

        class WaitingProvider:
            async def chat(self, _messages):
                provider_started.set()
                await asyncio.Event().wait()
                yield "should not publish"

        app = FastAPI()
        app.include_router(create_notebook_router(
            SupabaseConfig(service_role_key="test-placeholder"), provider_factory=WaitingProvider,
            store_factory=lambda config, owner: store, auth=lambda request, config: SimpleNamespace(id=A),
            invites=lambda: frozenset([A]),
        ))
        body = json.dumps({"query": "营收？", "source_ids": [SOURCE], "request_id": "r1"}).encode()
        path = f"/api/notebooks/{BOOK}/messages/stream"
        scope = {"type": "http", "asgi": {"version": "3.0", "spec_version": "2.3"}, "scheme": "http",
                 "http_version": "1.1", "method": "POST", "path": path, "root_path": "", "query_string": b"",
                 "headers": [(b"content-type", b"application/json")]}
        received = False

        async def receive():
            nonlocal received
            if not received:
                received = True
                return {"type": "http.request", "body": body, "more_body": False}
            await disconnect.wait()
            return {"type": "http.disconnect"}

        async def send(message):
            pass

        request = asyncio.create_task(app(scope, receive, send))
        try:
            await asyncio.wait_for(provider_started.wait(), 2)
            disconnect.set()
            await asyncio.wait_for(request, 4)
        finally:
            if not request.done():
                request.cancel()
        assert store.finishes == ["cancelled"]

    asyncio.run(run())


def test_real_postgres_credit_and_owner_contract(monkeypatch):
    import os
    import shutil

    # Opt in only against a disposable Unix-socket cluster.
    socket = os.getenv("NOTEBOOK_TEST_POSTGRES_SOCKET")
    if not socket or not Path(socket).is_dir() or not shutil.which("psql"):
        pytest.skip("set NOTEBOOK_TEST_POSTGRES_SOCKET to a disposable PostgreSQL cluster")
    monkeypatch.setenv("PGHOST", socket)
    database = f"notebook_test_{uuid4().hex}"

    def sql(query=None, *, migration=None, db=database, ok=True):
        args = ["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-d", db]
        if migration:
            args.extend(["-f", str(Path(__file__).resolve().parents[1] / "supabase/migrations" / migration)])
        result = subprocess.run(args, input=query, text=True, capture_output=True, timeout=10)
        if ok is not None:
            assert (result.returncode == 0) == ok, result.stderr or result.stdout
        return (result.stdout if result.returncode == 0 else result.stderr).strip()

    sql(f'create database "{database}";', db="postgres")
    owner_a, owner_b = str(A), str(B)
    try:
        sql(f"""
        do $$ begin
          if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
          if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
          if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
        end $$;
        create schema auth;
        create table auth.users (id uuid primary key);
        create function auth.uid() returns uuid language sql stable as $$
          select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
            nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
        $$;
        insert into auth.users values ('{owner_a}'), ('{owner_b}');
        """)
        for filename in ("0001_openashare_workspace.sql", "0002_credit_system.sql", "0003_fix_credit_rpc_ambiguity.sql",
                         "0026_notebook_v4.sql", "0027_notebook_consistency.sql"):
            sql(migration=filename)
        assert "permission denied" in sql("set role authenticated; select * from fb_notebooks;", ok=False)
        sql(f"set role service_role; insert into fb_notebooks (id, owner_id, title) values ('{BOOK}', '{owner_a}', 'A');")
        assert "NOTEBOOK_NOT_FOUND" in sql(
            f"set role service_role; select fb_notebook_remove('{owner_b}', '{BOOK}', null);", ok=False)
        assert "NOTEBOOK_NOT_FOUND" in sql(
            f"set role service_role; select fb_notebook_save_note('{owner_b}', '{BOOK}', '{MESSAGE}');", ok=False)
        unavailable = '{"url":"https://example.com/","title":"报告","status":"unavailable","content":"","excerpt":"","gaps":[]}'
        ready = unavailable.replace('unavailable', 'ready').replace('"content":""', '"content":"72 亿"')
        def put(body):
            return sql(f"set role service_role; select id from fb_notebook_put_source('{owner_a}', '{BOOK}', '{body}');")

        sid = put(unavailable)
        assert put(ready) == sid == put(ready)
        assert sql(f"select source_count || ':' || selected_source_ids::text from fb_notebooks where id='{BOOK}';") == f"1:{{{sid}}}"
        assert sql(f"set role service_role; select allowed from fb_notebook_meter('{owner_a}', 'fetch', 1); select allowed from fb_notebook_meter('{owner_a}', 'fetch', 1);") == "t\nf"
        evidence = json.dumps([{"source_id": sid, "source_version": 2, "start": 0, "end": 4}])
        begin = f"from fb_notebook_begin_chat('{owner_a}', '{BOOK}', 'r1', '问', array['{sid}'::uuid], '{evidence}');"
        role = "set role service_role; "
        attempt = sql(role + "select attempt_id " + begin)
        assert "NOTEBOOK_BUSY" in sql(role + "select attempt_id " + begin, ok=False)
        assert sql(role + f"select status from fb_notebook_finish_chat('{owner_a}', '{BOOK}', '{attempt}', 'cancelled', '', '[]');") == "cancelled"
        assert sql("select balance from credit_accounts;") == "100"
        attempt = sql(role + "select attempt_id " + begin)
        citation = json.dumps([{"n": 1, "source_id": sid, "quote": "72 亿", "locator": "段落 1"}], ensure_ascii=False)
        message = sql(role + f"select id from fb_notebook_finish_chat('{owner_a}', '{BOOK}', '{attempt}', 'completed', '答 [1]', '{citation}');")
        assert sql(role + "select id " + begin) == message
        assert sql("select balance || ':' || lifetime_used from credit_accounts;") == "99:1"
        note_sql = role + f"select id from fb_notebook_save_note('{owner_a}', '{BOOK}', '{message}');"
        assert sql(note_sql) == sql(note_sql)
        sql(role + f"select fb_notebook_remove('{owner_a}', '{BOOK}', '{sid}');")
        assert sql("select citations->0->>'quote' from fb_notebook_notes;") == ""
        assert sql("select citations->0->>'source_id' from fb_notebook_notes;") == sid
        detail_sql = role + f"select row_to_json(d) from fb_notebook_detail('{owner_a}', '{BOOK}') d;"
        detail = json.loads(sql(detail_sql))
        assert detail["sources"] == detail["notebook"]["selected_source_ids"] == []
        assert detail["notebook"]["source_count"] == 0
        assistant = next(msg for msg in detail["messages"] if msg["role"] == "assistant")
        assert assistant["citations"] == detail["notes"][0]["citations"] == [{"n": 1, "source_id": sid}]
        sql(role + f"select fb_notebook_remove('{owner_a}', '{BOOK}', null);")
        for table in ('fb_notebooks', 'fb_notebook_sources', 'fb_notebook_messages', 'fb_notebook_notes'):
            assert sql(f"select count(*) from {table};") == "0"

        sql(role + f"insert into fb_notebooks (id, owner_id, title) values ('{BOOK}', '{owner_a}', 'A');")
        for i in range(9):
            put(ready.replace("example.com/", f"example.com/initial-{i}"))

        def import_batch(label):
            batch = json.dumps([json.loads(ready.replace("example.com/", f"example.com/{label}-{i}"))
                                for i in range(2)], ensure_ascii=False)
            # Capture both outcomes without baking in which connection wins.
            return sql(role + f"select count(*) from fb_notebook_put_sources('{owner_a}', '{BOOK}', '{batch}');",
                       ok=None)

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(import_batch, ("left", "right")))
        assert sum(result == "2" for result in results) == 1
        assert sum("NOTEBOOK_SOURCE_LIMIT" in result for result in results) == 1
        detail = json.loads(sql(role + f"select row_to_json(d) from fb_notebook_detail('{owner_a}', '{BOOK}') d;"))
        assert detail["notebook"]["source_count"] == len(detail["sources"]) == 11
        assert set(detail["notebook"]["selected_source_ids"]) == {s["id"] for s in detail["sources"]}
        assert len({s["url"].rsplit('/', 1)[-1].split('-')[0] for s in detail["sources"]}) == 2
        assert sql(role + f"select count(*) from fb_notebook_detail('{owner_b}', '{BOOK}');") == "0"
    finally:
        sql(f'drop database "{database}";', db="postgres")
