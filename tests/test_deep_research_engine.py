import asyncio
import json
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from httpx import ASGITransport

from api.deep_research.clients.deepseek_tools import DeepSeekAuthError, DeepSeekToolsClient
from api.deep_research.config import Settings
from api.deep_research.engine.research_engine import ResearchEngine
from api.main import app


class _FakeStreamChunk:
    def __init__(self, text: str | None = None, reasoning: str | None = None) -> None:
        self.choices = [
            SimpleNamespace(delta=SimpleNamespace(content=text, reasoning_content=reasoning))
        ]


class _FakeAsyncStream:
    def __init__(self, chunks: list[tuple[str | None, str | None]]) -> None:
        self._chunks = chunks
        self._idx = 0

    def __aiter__(self) -> "_FakeAsyncStream":
        return self

    async def __anext__(self) -> _FakeStreamChunk:
        if self._idx >= len(self._chunks):
            raise StopAsyncIteration
        text, reasoning = self._chunks[self._idx]
        chunk = _FakeStreamChunk(text=text, reasoning=reasoning)
        self._idx += 1
        return chunk


class FakeAsyncOpenAI:
    """Deterministic fake AsyncOpenAI client for ResearchEngine tests."""

    def __init__(
        self,
        reflect_sequence: list[dict[str, Any]] | None = None,
        follow_up_delay: float = 0.0,
        follow_up_fail: bool = False,
    ) -> None:
        self.reflect_sequence = list(
            reflect_sequence
            if reflect_sequence is not None
            else [
                {
                    "is_sufficient": False,
                    "missing_info": "缺少 2026 年商业化落地数据",
                    "follow_up_queries": ["AI Agent 2026 商业化数据"],
                },
                {
                    "is_sufficient": True,
                    "missing_info": "",
                    "follow_up_queries": [],
                },
            ]
        )
        self.reflect_calls = 0
        self.follow_up_delay = follow_up_delay
        self.follow_up_fail = follow_up_fail
        self.calls: list[dict[str, Any]] = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    async def _create(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        messages = kwargs.get("messages", [])
        sys_prompt = messages[0]["content"] if messages else ""
        stream = bool(kwargs.get("stream", False))

        if stream:
            return _FakeAsyncStream(
                [
                    (None, "正在核对全量数据口径..."),
                    ("# 深度研报\n\n", None),
                    ("核心发现显示市场增长显著[1]。", None),
                ]
            )

        if "拆解为结构化研究目标" in sys_prompt:
            payload = {
                "research_goal": "评估 AI Agent 商业化趋势",
                "outline": ["技术演进", "商业化落地"],
                "queries": [
                    "AI Agent 趋势 after:2025-01-01",
                    "AI Agent 市场规模",
                    "AI Agent enterprise adoption lang:en",
                ],
            }
        elif "情报分析与证据提炼专家" in sys_prompt:
            user_prompt = messages[1]["content"]
            import re

            m = re.search(r"来源编号：\[(\d+)\]", user_prompt)
            sid = m.group(1) if m else "1"
            payload = {
                "facts": [f"[{sid}][高权威][2026-11-19] 提炼自来源 {sid} 的核心数据与结论。"],
                "relevant_sections": ["商业化落地"],
            }
        elif "深度研究质检官" in sys_prompt:
            idx = min(self.reflect_calls, len(self.reflect_sequence) - 1)
            payload = self.reflect_sequence[idx]
            self.reflect_calls += 1
        elif "买方投研总监" in sys_prompt:
            if self.follow_up_delay > 0:
                await asyncio.sleep(self.follow_up_delay)
            if self.follow_up_fail:
                raise RuntimeError("follow-up llm error")
            payload = {
                "questions": [
                    "当前市场对企业级 Agent 商业化增速的最大预期差是什么？",
                    "哪些指标恶化会证伪本轮 Agent 资本开支回报逻辑？",
                    "请整理中美头部 Agent 厂商的 ARR 与估值对比表。",
                ]
            }
        else:
            payload = {}

        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(payload, ensure_ascii=False)))]
        )


@pytest.mark.asyncio
async def test_tools_client_semaphore_and_retry() -> None:
    active = 0
    max_active = 0
    attempts = 0

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal active, max_active, attempts
        active += 1
        max_active = max(max_active, active)
        await asyncio.sleep(0.02)
        active -= 1

        if request.url.path == "/v1/tools/search":
            attempts += 1
            if attempts <= 2:
                return httpx.Response(429, json={"error": "rate limit"})
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "title": "Test Title",
                            "url": "https://example.com/a",
                            "snippet": "snippet",
                            "summary": "summary",
                            "content": "full body",
                            "rerank_score": 2.2,
                            "authority": 3,
                            "site_name": "Example",
                            "site_icon": "https://example.com/favicon.ico",
                            "date": "2026-01-01",
                        }
                    ]
                },
            )
        return httpx.Response(200, json={"title": "Fetched", "content": "Markdown content"})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        tools = DeepSeekToolsClient(
            api_key="sk-test",
            max_concurrency=5,
            retry_base_delay=0.01,
            client=http_client,
        )
        res = await tools.search("test query")
        assert len(res) == 1
        assert res[0].title == "Test Title"
        assert attempts == 3

        fetches = await asyncio.gather(*[tools.fetch(f"https://example.com/{i}") for i in range(12)])
        assert len(fetches) == 12
        assert max_active <= 5


@pytest.mark.asyncio
async def test_tools_client_auth_no_retry_and_timeout_skip() -> None:
    calls = 0

    async def auth_handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(401, json={"error": "invalid key"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(auth_handler)) as http_client:
        tools = DeepSeekToolsClient(api_key="sk-bad", retry_base_delay=0.01, client=http_client)
        with pytest.raises(DeepSeekAuthError):
            await tools.search("hello")
        assert calls == 1

    calls_402 = 0

    async def payment_handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls_402
        calls_402 += 1
        return httpx.Response(402, json={"error": "insufficient balance"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(payment_handler)) as http_client:
        tools = DeepSeekToolsClient(api_key="sk-bad", retry_base_delay=0.01, client=http_client)
        with pytest.raises(DeepSeekAuthError):
            await tools.fetch("https://example.com")
        assert calls_402 == 1

    async def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(timeout_handler)) as http_client:
        tools = DeepSeekToolsClient(api_key="sk-test", retry_base_delay=0.01, client=http_client)
        assert await tools.search("slow query") == []
        assert await tools.fetch("https://example.com/slow") is None


@pytest.mark.asyncio
async def test_research_engine_two_loops_dedup_filter_and_fetch_cap() -> None:
    fetched_urls: list[str] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        if request.url.path == "/v1/tools/search":
            q = body["query"]
            if "2026" in q:
                return httpx.Response(
                    200,
                    json={
                        "results": [
                            {
                                "title": "Loop2 Source",
                                "url": "https://example.com/loop2",
                                "snippet": "loop2 snippet",
                                "summary": "loop2 summary",
                                "content": "loop2 full content",
                                "rerank_score": 2.4,
                                "authority": 4,
                                "date": "2026-11-19",
                            }
                        ]
                    },
                )
            items = [
                {
                    "title": "Low Score",
                    "url": "https://example.com/low",
                    "snippet": "low",
                    "rerank_score": 1.1,
                }
            ]
            for i in range(6):
                items.append(
                    {
                        "title": f"High {i}",
                        "url": f"https://example.com/high/{i}",
                        "snippet": f"snippet {i}",
                        "summary": f"summary {i}",
                        "content": "",
                        "rerank_score": 2.0 - i * 0.05,
                        "authority": 3,
                    }
                )
            items.append(
                {
                    "title": "Duplicate High 0",
                    "url": "https://example.com/high/0?utm_source=test",
                    "snippet": "dup",
                    "rerank_score": 2.5,
                }
            )
            return httpx.Response(200, json={"results": items})

        if request.url.path == "/v1/tools/fetch":
            fetched_urls.append(body["url"])
            return httpx.Response(200, json={"title": "Fetched Title", "content": "Fetched Markdown Body"})

        return httpx.Response(404)

    settings = Settings(deepseek_api_key="sk-valid-test", max_loops=3, max_fetch_per_loop=5)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        tools = DeepSeekToolsClient(api_key="sk-valid-test", retry_base_delay=0.01, client=http_client)
        llm = FakeAsyncOpenAI()
        engine = ResearchEngine(llm_client=llm, tools_client=tools, settings=settings)  # type: ignore[arg-type]

        events = [ev async for ev in engine.run("AI Agent 商业化进展")]

    event_types = [e["type"] for e in events]
    assert "plan_done" in event_types
    assert event_types.count("search_start") == 2
    assert event_types.count("reflect_done") == 2
    assert "report_start" in event_types
    assert "follow_ups" in event_types
    assert event_types[-1] == "done"

    follow_up_event = next(e for e in events if e["type"] == "follow_ups")
    assert len(follow_up_event["data"]["questions"]) == 3

    done_event = next(e for e in events if e["type"] == "done")
    assert done_event["data"]["total_sources"] == 7
    assert len(fetched_urls) == 5

    deltas = "".join(e["data"]["delta"] for e in events if e["type"] == "report_delta")
    assert "核心发现显示市场增长显著[1]" in deltas


@pytest.mark.asyncio
async def test_follow_up_timeout_skips_silently() -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "title": "Source",
                        "url": "https://example.com/s",
                        "snippet": "s",
                        "content": "body",
                        "rerank_score": 2.0,
                        "authority": 4,
                    }
                ]
            },
        )

    settings = Settings(deepseek_api_key="sk-valid-test", max_loops=1)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        tools = DeepSeekToolsClient(api_key="sk-valid-test", retry_base_delay=0.01, client=http_client)
        llm = FakeAsyncOpenAI(follow_up_delay=0.5)
        engine = ResearchEngine(
            llm_client=llm,  # type: ignore[arg-type]
            tools_client=tools,
            settings=settings,
            follow_up_timeout=0.05,
        )
        events = [ev async for ev in engine.run("test follow up timeout")]

    event_types = [e["type"] for e in events]
    assert "follow_ups" not in event_types
    assert event_types[-1] == "done"


@pytest.mark.asyncio
async def test_research_engine_hard_circuit_breakers() -> None:
    async def handler_always_new(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        if request.url.path == "/v1/tools/search":
            q = body["query"]
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "title": f"Src for {q}",
                            "url": f"https://example.com/{abs(hash(q))}",
                            "snippet": "s",
                            "content": "body",
                            "rerank_score": 2.0,
                        }
                    ]
                },
            )
        return httpx.Response(200, json={})

    always_insufficient = [
        {"is_sufficient": False, "missing_info": "more", "follow_up_queries": ["follow up 1"]},
        {"is_sufficient": False, "missing_info": "more", "follow_up_queries": ["follow up 2"]},
        {"is_sufficient": False, "missing_info": "more", "follow_up_queries": ["follow up 3"]},
    ]
    settings = Settings(deepseek_api_key="sk-valid-test", max_loops=3)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_always_new)) as http_client:
        tools = DeepSeekToolsClient(api_key="sk-valid-test", retry_base_delay=0.01, client=http_client)
        llm = FakeAsyncOpenAI(reflect_sequence=always_insufficient)
        engine = ResearchEngine(llm_client=llm, tools_client=tools, settings=settings)  # type: ignore[arg-type]
        events = [ev async for ev in engine.run("test breaker 1")]

    assert [e["type"] for e in events].count("search_start") == 3

    async def handler_no_new(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "title": "Same URL",
                        "url": "https://example.com/only-one",
                        "snippet": "s",
                        "content": "body",
                        "rerank_score": 2.0,
                    }
                ]
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_no_new)) as http_client:
        tools = DeepSeekToolsClient(api_key="sk-valid-test", retry_base_delay=0.01, client=http_client)
        llm = FakeAsyncOpenAI(reflect_sequence=always_insufficient)
        engine = ResearchEngine(llm_client=llm, tools_client=tools, settings=settings)  # type: ignore[arg-type]
        events = [ev async for ev in engine.run("test breaker 2")]

    assert [e["type"] for e in events].count("search_start") == 2
    assert [e["type"] for e in events].count("sources_found") == 1


@pytest.mark.asyncio
async def test_sse_endpoint_streams_valid_events() -> None:
    # app imported from api.main

    async def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "title": "SSE Source",
                        "url": "https://example.com/sse",
                        "snippet": "sse snippet",
                        "content": "sse content",
                        "rerank_score": 2.1,
                    }
                ]
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as mock_http:
        app.state.settings = Settings(deepseek_api_key="sk-valid-test", max_loops=1)
        app.state.tools_client = DeepSeekToolsClient(
            api_key="sk-valid-test", retry_base_delay=0.01, client=mock_http
        )
        app.state.llm_client = FakeAsyncOpenAI()

        transport = ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            res = await client.post("/api/research/stream", json={"query": "测试 SSE"})
            assert res.status_code == 200
            assert res.headers["content-type"].startswith("text/event-stream")

            lines = [line for line in res.text.split("\n\n") if line.startswith("data: ")]
            parsed = [json.loads(line.removeprefix("data: ")) for line in lines]
            types = [p["type"] for p in parsed]
            assert types[0] == "status"
            assert "plan_done" in types
            assert "sources_found" in types
            assert "report_thinking" in types
            assert "report_delta" in types
            assert "follow_ups" in types
            assert types[-1] == "done"
