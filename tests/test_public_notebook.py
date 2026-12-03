import json
from uuid import UUID

from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.notebook.public_routes import create_public_notebook_router
from api.notebook.provider import ProviderError
from api.notebook.public_store import DISCOVERY_LIMITS, PublicNotebookStore
from api.notebook.service import NotebookResearch
from api.supabase_config import SupabaseConfig
from api.supabase_store import SupabaseStoreError

BASE = "/api/public-notebook"
ADMIN = str(UUID(int=1))
SOURCE = str(UUID(int=2))
QUESTION = str(UUID(int=3))
ANSWER = str(UUID(int=4))
URL = "https://example.com/report"


class PublicDatabase:
    def __init__(self):
        self.source = None
        self.turn = None
        self.selected = []
        self.suggestions = {}
        self.metered = []
        self.exhausted = set()

    def select(self, table, *, filters, **kwargs):
        if table == "fb_public_notebook_suggestions":
            row = self.suggestions.get(filters["id"])
        elif table == "fb_public_notebook_sources":
            row = self.source
        else:
            assert table == "fb_public_notebook_rounds"
            row = self.turn
        return [row] if row and all(row[key] == value for key, value in filters.items()) else []

    def request(self, method, table, *, params):
        assert method == "GET"
        if table == "fb_public_notebook_suggestions":
            assert params["status"] == "eq.pending"
            return [row for row in self.suggestions.values() if row["status"] == "pending"]
        assert table == "fb_public_notebook_sources"
        assert params["status"] == "in.(ready,partial)"
        return [self.source] if self.source else []

    def rpc(self, name, fields):
        assert name.startswith("fb_public_notebook_")
        match name.removeprefix("fb_public_notebook_"):
            case "detail":
                return [{"notebook": {"id": str(UUID(int=5)), "source_count": int(self.source is not None)},
                         "sources": [self.source] if self.source else [], "rounds": [self.turn] if self.turn else []}]
            case "meter":
                self.metered.append((fields["p_kind"], fields["p_limit"]))
                return [{"allowed": fields["p_kind"] not in self.exhausted}]
            case "submit_suggestions":
                submitted = 0
                for item in fields["p_items"]:
                    if any(row["url"] == item["url"] for row in self.suggestions.values()):
                        continue
                    key = str(UUID(int=100 + len(self.suggestions)))
                    self.suggestions[key] = {**item, "id": key, "status": "pending"}
                    submitted += 1
                return [{"submitted": submitted}]
            case "moderate_suggestion":
                row = self.suggestions.get(fields["p_id"])
                status = fields["p_status"]
                if row is None:
                    raise SupabaseStoreError("PUBLIC_NOTEBOOK_SUGGESTION_NOT_FOUND")
                if row["status"] == status:
                    return [{"status": status}]
                if row["status"] != "pending":
                    raise SupabaseStoreError("PUBLIC_NOTEBOOK_SUGGESTION_CONFLICT")
                if status == "approved":
                    source = fields["p_source"]
                    if source["status"] == "unavailable":
                        raise SupabaseStoreError("PUBLIC_NOTEBOOK_SUGGESTION_FETCH_FAILED")
                    self.rpc("fb_public_notebook_put_sources", {"p_sources": [source]})
                row["status"] = status
                return [{"status": status}]
            case "put_sources":
                self.source = {**fields["p_sources"][0], "id": SOURCE, "version": 1, "updated_at": "2026-11-19"}
                return [self.source]
            case "begin_chat":
                self.selected = fields["p_sources"]
                self.turn = {"id": ANSWER, "question_id": QUESTION, "role": "assistant", "attempt_id": "attempt",
                             "request_id": fields["p_request"], "query": fields["p_query"],
                             "source_ids": fields["p_sources"], "status": "streaming"}
                return [self.turn]
            case "finish_chat":
                self.turn.update(status=fields["p_status"], content=fields["p_content"], citations=fields["p_citations"])
                return [self.turn]
            case "remove_source":
                assert fields["p_source"] == SOURCE
                self.source = None
                return []
            case "remove_round":
                assert fields["p_message"] in {QUESTION, ANSWER}
                self.turn = None
                return []
        raise AssertionError(name)


class Provider:
    async def fetch(self, url):
        assert url == URL
        return {"title": "报告", "content": "2025 年营收为 72 亿元。"}

    async def chat(self, messages):
        assert "2025 年营收为 72 亿元。" in messages[-1]["content"]
        yield "营收为 72 亿元 [1]。"


def test_public_contract_and_admin_auth(monkeypatch):
    from api import main
    from api.supabase_auth import requests

    class AuthResponse:
        def raise_for_status(self):
            pass

        def json(self):
            return {"id": self.user_id}

    def auth_get(url, *, headers, timeout):
        assert url == "http://supabase.test/auth/v1/user"
        assert headers["apikey"] == "anon-key"
        response = AuthResponse()
        response.user_id = ADMIN if headers["Authorization"] == "Bearer admin-token" else str(UUID(int=10))
        return response

    monkeypatch.setattr(requests, "get", auth_get)
    monkeypatch.delenv("PUBLIC_NOTEBOOK_ENABLED", raising=False)
    monkeypatch.setenv("PUBLIC_NOTEBOOK_ADMIN_USER_IDS", ADMIN)
    config = SupabaseConfig("http://supabase.test", "anon-key", "service-key")
    monkeypatch.setattr(main, "supabase_config", config)
    hosted_client = TestClient(main.app)
    assert hosted_client.get(BASE).status_code == 404
    assert hosted_client.get("/api/notebooks").status_code == 401

    store = PublicNotebookStore(config)
    db = PublicDatabase()
    store.client = db
    validated = []
    app = FastAPI()
    app.middleware("http")(main.enforce_hosted_beta_access)
    app.include_router(create_public_notebook_router(
        config, store_factory=lambda _: store, provider_factory=Provider,
        research=NotebookResearch(validate_url=validated.append),
    ))
    client = TestClient(app)
    admin = {"Authorization": "Bearer admin-token"}
    visitor = {"Authorization": "Bearer visitor-token"}
    assert client.get(BASE).status_code == 404
    assert client.get(f"{BASE}/admin", headers=admin).json() == {"authorized": False}

    monkeypatch.setenv("PUBLIC_NOTEBOOK_ENABLED", "1")
    detail = client.get(BASE)
    assert detail.json()["notes"] == []
    assert "no-store" in detail.headers["cache-control"]
    query = {"query": "营收是多少？", "request_id": "public-123"}
    assert client.post(f"{BASE}/messages/stream", json={**query, "source_ids": {"invalid": True}}).status_code == 422
    assert client.get(f"{BASE}/admin").json() == {"authorized": False}
    assert client.get(f"{BASE}/admin", headers=visitor).json() == {"authorized": False}
    assert client.get(f"{BASE}/admin", headers=admin).json() == {"authorized": True}
    sources_path = f"{BASE}/admin/sources"
    payload = {"items": [{"url": URL, "title": "财报"}]}
    assert client.post(sources_path, json=payload).status_code == 401
    assert client.post(sources_path, json=payload, headers=visitor).status_code == 403
    imported = client.post(sources_path, json=payload, headers=admin).json()["sources"]
    assert imported[0]["id"] == SOURCE and imported[0]["title"] == "财报"
    assert validated == [URL]
    assert "content" in client.get(f"{BASE}/sources/{SOURCE}").json()["source"]
    assert "content" not in client.get(BASE).json()["sources"][0]

    stream = client.post(f"{BASE}/messages/stream", json=query)
    assert stream.headers["content-type"].startswith("text/event-stream")
    events = {name.removeprefix("event: "): json.loads(data.removeprefix("data: "))
              for name, data in (frame.splitlines() for frame in stream.text.strip().split("\n\n"))}
    assert list(events) == ["progress", "delta", "citations", "done"]
    assert db.selected == [SOURCE]
    assert events["progress"]["message_id"] == ANSWER
    assert events["done"]["message"]["id"] == ANSWER
    assert events["citations"]["citations"][0]["source_id"] == SOURCE
    messages = client.get(BASE).json()["messages"]
    assert [(row["id"], row["role"]) for row in messages] == [(QUESTION, "user"), (ANSWER, "assistant")]
    assert all("request_id" not in row and "attempt_id" not in row for row in messages)
    db.turn.update(status="streaming", content="", citations=[], lease_until="2099-01-01T00:00:00+00:00")
    messages = client.get(BASE).json()["messages"]
    assert messages[0] == {"id": QUESTION, "role": "user", "content": query["query"]}
    assert messages[1]["status"] == "streaming"
    assert "lease_until" not in messages[1]
    db.turn.update(lease_until="2000-01-01T00:00:00+00:00")
    assert client.get(BASE).json()["messages"][1]["status"] == "failed"
    db.turn.update(status="cancelled")
    assert client.get(BASE).json()["messages"][1]["status"] == "cancelled"

    assert client.delete(f"{BASE}/admin/messages/{QUESTION}", headers=visitor).status_code == 403
    assert client.delete(f"{BASE}/admin/messages/{QUESTION}", headers=admin).status_code == 204
    assert client.get(BASE).json()["messages"] == []
    assert client.delete(f"{sources_path}/{SOURCE}", headers=admin).status_code == 204
    assert client.get(BASE).json()["sources"] == []


def test_public_discovery_and_suggestion_moderation(monkeypatch):
    from types import SimpleNamespace

    from fastapi import HTTPException

    calls = []
    validated = []
    reject_url = "https://example.com/opinion"

    class DiscoveryProvider(Provider):
        fail_fetch = True

        async def search(self, query):
            calls.append(("search", query))
            return [{"url": URL + "?utm_source=search", "title": "报告"}]

        async def plan(self, query):
            calls.append(("plan", query))
            return ["report", "company"]

        async def fetch(self, url):
            calls.append(("fetch", url))
            if self.fail_fetch:
                raise ProviderError("Fetch failed")
            return await super().fetch(url)

    def auth(request, _config):
        token = request.headers.get("Authorization")
        if token is None:
            raise HTTPException(401)
        return SimpleNamespace(id=UUID(ADMIN) if token == "Bearer admin" else UUID(int=10))

    config = SupabaseConfig("http://supabase.test", "anon-key", "service-key")
    db = PublicDatabase()
    store = PublicNotebookStore(config)
    store.client = db
    provider = DiscoveryProvider()
    app = FastAPI()
    app.include_router(create_public_notebook_router(
        config, store_factory=lambda _: store, provider_factory=lambda: provider, auth=auth,
        research=NotebookResearch(validate_url=validated.append),
    ))
    client = TestClient(app)
    admin = {"Authorization": "Bearer admin"}
    visitor = {"Authorization": "Bearer visitor"}
    discover = f"{BASE}/discover"
    submit = f"{BASE}/suggestions"
    queue = f"{BASE}/admin/suggestions"
    payload = {"items": [{"url": "HTTPS://Example.COM:443/report?utm_source=test#top", "title": " 报告 "},
                         {"url": URL}, {"url": reject_url}]}
    monkeypatch.delenv("PUBLIC_NOTEBOOK_ENABLED", raising=False)
    monkeypatch.setenv("PUBLIC_NOTEBOOK_ADMIN_USER_IDS", ADMIN)
    assert client.post(discover, json={"query": "report", "mode": "quick"}).status_code == 404
    assert client.post(submit, json=payload).status_code == 404

    monkeypatch.setenv("PUBLIC_NOTEBOOK_ENABLED", "1")
    assert client.post(submit, json={"items": [{"url": "http://127.0.0.1/"}]}).status_code == 422
    assert client.post(submit, json=payload).json() == {"submitted": 2}
    assert client.post(submit, json=payload).json() == {"submitted": 0}
    assert not calls and not validated and not db.metered
    assert client.get(BASE).json()["sources"] == []
    assert client.get(queue).status_code == 401
    assert client.get(queue, headers=visitor).status_code == 403
    approve, reject = client.get(queue, headers=admin).json()["suggestions"]
    assert approve == {"id": approve["id"], "url": URL, "title": "报告", "status": "pending"}
    assert reject["title"] is None

    assert client.post(discover, json={"query": " report ", "mode": "quick"}).json() == {
        "candidates": [{"url": URL, "title": "报告", "snippet": ""}],
    }
    assert len(client.post(discover, json={"query": "report", "mode": "deep"}).json()["candidates"]) == 1
    assert calls.count(("search", "report")) == 2
    assert ("plan", "report") in calls and ("search", "company") in calls
    assert sorted(db.metered) == sorted([("plan", DISCOVERY_LIMITS["plan"])] +
                                        [("search", DISCOVERY_LIMITS["search"])] * 3)
    db.exhausted.add("plan")
    assert client.post(discover, json={"query": "report", "mode": "deep"}).json()["warnings"]
    db.exhausted.add("search")
    assert client.post(discover, json={"query": "report", "mode": "quick"}).status_code == 429

    approve_path = f"{queue}/{approve['id']}"
    reject_path = f"{queue}/{reject['id']}"
    assert client.post(approve_path, headers=visitor, json={"action": "approve"}).status_code == 403
    assert client.post(reject_path, headers=admin, json={"action": "reject"}).json() == {"status": "rejected"}
    assert client.post(reject_path, headers=admin, json={"action": "approve"}).status_code == 409
    assert not validated
    assert client.post(approve_path, headers=admin, json={"action": "approve"}).status_code == 502
    assert client.get(queue, headers=admin).json() == {"suggestions": [approve]}
    assert client.get(BASE).json()["sources"] == []
    provider.fail_fetch = False
    for _ in range(2):
        assert client.post(approve_path, headers=admin, json={"action": "approve"}).json() == {"status": "approved"}
    assert validated == [URL, URL]
    assert client.get(queue, headers=admin).json() == {"suggestions": []}
    assert client.get(BASE).json()["sources"][0]["id"] == SOURCE
    assert client.get(f"{BASE}/sources/{SOURCE}").json()["source"]["content"] == "2025 年营收为 72 亿元。"


def test_public_question_source_selection(monkeypatch):
    monkeypatch.setenv("PUBLIC_NOTEBOOK_ENABLED", "1")
    selected, excluded, unavailable, empty, missing = [str(UUID(int=i)) for i in range(41, 46)]

    class SelectionDatabase(PublicDatabase):
        def __init__(self):
            super().__init__()
            self.sources = {
                key: {"id": key, "title": f"Report {key}", "url": f"https://example.com/{key}",
                      "version": 1, "status": status, "content": content}
                for key, status, content in [
                    (SOURCE, "ready", "2025 年营收为 72 亿元。"),
                    (selected, "partial", "Selected partial report."),
                    (excluded, "ready", "Excluded report."),
                    (unavailable, "unavailable", "Unavailable report."),
                    (empty, "ready", ""),
                ]
            }
            self.reads = []
            self.admissions = []
            self.race_error = None

        def request(self, method, table, *, params):
            assert method == "GET" and table == "fb_public_notebook_sources"
            assert params["status"] == "in.(ready,partial)"
            self.reads.append(params)
            ids = params["id"][4:-1].split(",") if "id" in params else self.sources
            return [self.sources[key] for key in ids if key in self.sources
                    and self.sources[key]["status"] in {"ready", "partial"}]

        def rpc(self, name, fields):
            if name == "fb_public_notebook_begin_chat":
                self.admissions.append(fields)
                if self.race_error:
                    raise SupabaseStoreError(self.race_error)
            return super().rpc(name, fields)

    provider_messages = []

    class SelectionProvider(Provider):
        async def chat(self, messages):
            provider_messages.append(json.dumps(messages, ensure_ascii=False))
            async for chunk in super().chat(messages):
                yield chunk

    config = SupabaseConfig(url="https://supabase.example", anon_key="anon", service_role_key="service")
    store = PublicNotebookStore(config)
    db = SelectionDatabase()
    store.client = db
    app = FastAPI()
    app.include_router(create_public_notebook_router(config, store_factory=lambda _: store,
                                                    provider_factory=SelectionProvider))
    client = TestClient(app)
    path = f"{BASE}/messages/stream"
    query = {"query": "营收是多少？", "request_id": "selection"}

    for invalid in ([], None, ["not-a-uuid"], [SOURCE, SOURCE.replace("-", "")]):
        assert client.post(path, json={**query, "source_ids": invalid}).status_code == 422
    assert db.reads == []
    for invalid in (unavailable, empty, missing):
        assert client.post(path, json={**query, "source_ids": [SOURCE, invalid]}).status_code == 422
    assert db.admissions == []

    result = client.post(path, json={**query, "source_ids": [selected, SOURCE]})
    assert result.status_code == 200 and "event: done" in result.text
    assert db.reads[-1]["id"] == f"in.({SOURCE},{selected})"
    assert db.admissions[0]["p_sources"] == [SOURCE, selected]
    assert db.admissions[0]["p_explicit"] is True
    assert "Selected partial report" in provider_messages[0]
    assert "Excluded report" not in provider_messages[0]

    db.sources.clear()
    read_count = len(db.reads)
    for payload in (query, {**query, "source_ids": [SOURCE, selected]}):
        replay = client.post(path, json=payload)
        assert replay.status_code == 200 and "event: done" in replay.text
        assert "event: progress" not in replay.text
    assert client.post(path, json={**query, "source_ids": [SOURCE]}).status_code == 409
    assert len(db.reads) == read_count and len(db.admissions) == 1 and len(provider_messages) == 1

    db.sources[SOURCE] = {"id": SOURCE, "title": "Report", "url": URL, "version": 1,
                          "status": "ready", "content": "2025 年营收为 72 亿元。"}
    for error, status in (("NOTEBOOK_REQUEST_CONFLICT", 409), ("NOTEBOOK_INVALID_SOURCES", 422)):
        db.race_error = error
        response = client.post(path, json={**query, "request_id": "race", "source_ids": [SOURCE]})
        assert response.status_code == status
    assert len(provider_messages) == 1

    db.race_error = None
    db.sources[excluded] = {**db.sources[SOURCE], "id": excluded, "content": "Newly published report."}
    legacy_query = {**query, "request_id": "legacy"}
    assert "event: done" in client.post(path, json=legacy_query).text
    assert "id" not in db.reads[-1]
    assert db.admissions[-1]["p_sources"] == [SOURCE, excluded]
    assert db.admissions[-1]["p_explicit"] is False
    assert "Newly published report." in provider_messages[-1]

    db.turn["source_ids"] = [excluded, SOURCE]  # Historical arrays need not be sorted.
    db.sources.clear()
    assert "event: done" in client.post(path, json=legacy_query).text
    assert client.post(path, json={**legacy_query, "source_ids": [SOURCE, excluded]}).status_code == 200
    assert client.post(path, json={**legacy_query, "source_ids": [selected]}).status_code == 409
    assert len(provider_messages) == 2
