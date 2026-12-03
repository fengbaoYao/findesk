"""DeepSeek's independent Search, Fetch and Chat endpoints."""
from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import datetime, timedelta, timezone
from typing import TypeVar

import httpx

T = TypeVar("T")

MODEL = "deepseek-flash"
HOST = "https://api.deepseek.com"
MAX_DOCUMENT = 25_000
MAX_RESPONSE_BYTES = 2_000_000
MAX_ANSWER = 24_000


class ProviderError(RuntimeError):
    def __init__(self, message: str, *, retryable: bool = False):
        super().__init__(message)
        self.retryable = retryable


class DeepSeekProvider:
    def __init__(self, api_key: str, *, transport: httpx.AsyncBaseTransport | None = None):
        self.headers = {"Authorization": f"Bearer {api_key}"}
        self.transport = transport

    async def _response(self, path: str, payload: dict) -> AsyncIterator[httpx.Response]:
        async with httpx.AsyncClient(transport=self.transport, timeout=httpx.Timeout(12, connect=4), trust_env=False) as client:
            try:
                async with client.stream("POST", HOST + path, json=payload, headers=self.headers) as response:
                    status = response.status_code
                    if status == 429 or status >= 500:
                        raise ProviderError("DeepSeek 暂时不可用，请稍后重试。", retryable=True)
                    if status in (401, 402, 403):
                        raise ProviderError("DeepSeek 权限或余额不可用，请联系管理员。")
                    if status != 200:
                        raise ProviderError("DeepSeek 无法处理此请求。")
                    yield response
            except httpx.TransportError as exc:
                raise ProviderError("DeepSeek 连接失败，请稍后重试。", retryable=True) from exc

    async def _json(self, path: str, payload: dict) -> dict:
        responses = self._response(path, payload)
        try:
            response = await anext(responses)
            body = bytearray()
            async for chunk in response.aiter_bytes(chunk_size=8192):
                body.extend(chunk)
                if len(body) > MAX_RESPONSE_BYTES:
                    raise ProviderError("DeepSeek 响应超过读取上限。")
            data = json.loads(body)
            if not isinstance(data, dict):
                raise ValueError
            return data
        except httpx.TransportError as exc:
            raise ProviderError("DeepSeek 连接中断，请稍后重试。", retryable=True) from exc
        except (TypeError, ValueError) as exc:
            raise ProviderError("DeepSeek 返回格式无效。") from exc
        finally:
            await responses.aclose()

    async def search(
        self,
        query: str,
        *,
        ori_question: str | None = None,
        need_content: bool = False,
        count: int = 10,
    ) -> list[dict]:
        payload: dict = {
            "query": query.strip()[:128],
            "count": max(1, min(50, count)),
            "need_content": bool(need_content),
        }
        if ori_question and ori_question.strip():
            payload["ori_question"] = ori_question.strip()[:128]
        result = await self._json("/v1/tools/search", payload)
        if not isinstance(result.get("results"), list):
            raise ProviderError("DeepSeek 搜索响应缺少候选列表。")
        return [item for item in result["results"][:count] if isinstance(item, dict)]

    async def fetch(self, url: str) -> dict:
        result = await self._json("/v1/tools/fetch", {"url": url})
        if not isinstance(result.get("content"), str):
            raise ProviderError("DeepSeek 抓取响应缺少正文。")
        return result

    async def plan(self, query: str) -> list[str]:
        today = datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d")
        data = await self._json("/chat/completions", {
            "model": MODEL,
            "stream": False,
            "thinking": {"type": "disabled"},
            "max_tokens": 512,
            "response_format": {"type": "json_object"},
            "messages": [
                {
                    "role": "system",
                    "content": (
                        f"你是研究检索规划助手（今天是 {today}）。请拆分用户提问的真实意图，"
                        "生成 2–3 条彼此互补、适合网页搜索引擎的关键词检索词。"
                        "每条不超过 60 字（最多 128 字），保留主体公司、时间/报告期、核心指标和语境。"
                        "只输出 JSON：{\"queries\":[\"检索词1\",\"检索词2\"]}。"
                    ),
                },
                {"role": "user", "content": query},
            ],
        })
        try:
            queries = json.loads(data["choices"][0]["message"]["content"])["queries"]
            if not isinstance(queries, list):
                raise TypeError
            return [item.strip()[:128] for item in queries[:4] if isinstance(item, str) and item.strip()]
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise ProviderError("DeepSeek 未返回有效的搜索计划。") from exc

    async def chat(self, messages: list[dict]) -> AsyncIterator[str]:
        responses = self._response("/chat/completions", {
            "model": MODEL, "messages": messages, "stream": True, "max_tokens": 4096,
            "thinking": {"type": "disabled"},
        })
        try:
            response = await anext(responses)
            if "text/event-stream" not in response.headers.get("content-type", ""):
                raise ProviderError("DeepSeek 未返回回答流。")
            buffer = bytearray()
            total = 0
            stopped = False
            async for chunk in response.aiter_bytes():
                total += len(chunk)
                if total > MAX_RESPONSE_BYTES:
                    raise ProviderError("DeepSeek 回答流超过读取上限。")
                buffer.extend(chunk)
                while (newline := buffer.find(b"\n")) >= 0:
                    line = bytes(buffer[:newline]).strip()
                    del buffer[:newline + 1]
                    if not line.startswith(b"data:"):
                        continue
                    raw = line[5:].strip()
                    if raw == b"[DONE]":
                        if not stopped:
                            raise ProviderError("DeepSeek 回答未正常结束，请缩小问题范围后重试。")
                        return
                    event = json.loads(raw)
                    if event.get("error"):
                        raise ProviderError("DeepSeek 回答失败，请稍后重试。")
                    for choice in event.get("choices") or []:
                        text = (choice.get("delta") or {}).get("content")
                        if isinstance(text, str) and text:
                            yield text
                        stopped |= choice.get("finish_reason") == "stop"
            raise ProviderError("DeepSeek 回答流提前结束，请重试。", retryable=True)
        except httpx.TransportError as exc:
            raise ProviderError("DeepSeek 回答流中断，请重试。", retryable=True) from exc
        except (TypeError, ValueError, AttributeError) as exc:
            raise ProviderError("DeepSeek 回答流格式无效。") from exc
        finally:
            await responses.aclose()


async def retry_call(call: Callable[[], Awaitable[T]]) -> T:
    """Retry only transport, throttling and server failures, at most once."""
    try:
        return await call()
    except ProviderError as exc:
        if not exc.retryable:
            raise
        await asyncio.sleep(0.35)
        return await call()
