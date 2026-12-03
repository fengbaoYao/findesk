import asyncio
import logging
from typing import Any

import httpx

from api.deep_research.schemas import FetchResult, SearchResultItem

logger = logging.getLogger(__name__)


class DeepSeekAPIError(Exception):
    """Base error for DeepSeek standalone tool APIs."""

    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class DeepSeekAuthError(DeepSeekAPIError):
    """Raised immediately on HTTP 401/402 without retrying."""


class DeepSeekToolsClient:
    """Async client for DeepSeek Standalone Search and Fetch APIs."""

    def __init__(
        self,
        api_key: str,
        base_url: str = "https://api.deepseek.com",
        max_concurrency: int = 5,
        timeout: float = 15.0,
        retry_base_delay: float = 1.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.api_key = api_key.strip()
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.retry_base_delay = retry_base_delay
        self._semaphore = asyncio.Semaphore(max_concurrency)
        self._owns_client = client is None
        self._client = client or httpx.AsyncClient(timeout=httpx.Timeout(timeout))

    @property
    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

    async def aclose(self) -> None:
        if self._owns_client:
            await self._client.aclose()

    async def __aenter__(self) -> "DeepSeekToolsClient":
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.aclose()

    async def _request_with_retry(self, path: str, payload: dict[str, Any]) -> Any | None:
        """Execute POST request with semaphore concurrency control and exponential backoff."""
        url = f"{self.base_url}{path}"
        max_retries = 2

        for attempt in range(max_retries + 1):
            try:
                async with self._semaphore:
                    response = await self._client.post(
                        url,
                        headers=self._headers,
                        json=payload,
                        timeout=httpx.Timeout(self.timeout),
                    )
            except (httpx.TimeoutException, httpx.RequestError) as exc:
                logger.warning("DeepSeek tool request error (%s): %s", path, exc)
                return None

            status = response.status_code
            if status in (401, 402):
                detail = response.text[:300]
                raise DeepSeekAuthError(
                    f"DeepSeek API 鉴权或余额异常 (HTTP {status}): {detail}",
                    status_code=status,
                )

            if status == 429 or 500 <= status < 600:
                if attempt < max_retries:
                    delay = self.retry_base_delay * (2**attempt)
                    logger.warning(
                        "DeepSeek tool HTTP %s on %s, retrying in %.2fs (attempt %d/%d)",
                        status,
                        path,
                        delay,
                        attempt + 1,
                        max_retries,
                    )
                    await asyncio.sleep(delay)
                    continue
                logger.warning("DeepSeek tool HTTP %s on %s exhausted retries", status, path)
                return None

            if status != 200:
                logger.warning("DeepSeek tool HTTP %s on %s: %s", status, path, response.text[:300])
                return None

            try:
                return response.json()
            except ValueError as exc:
                logger.warning("Invalid JSON from DeepSeek tool %s: %s", path, exc)
                return None

        return None

    async def search(
        self,
        query: str,
        count: int = 10,
        need_content: bool = True,
    ) -> list[SearchResultItem]:
        """Call POST /v1/tools/search and normalize results."""
        sanitized = " ".join(query.strip().split())[:128]
        if not sanitized:
            return []

        payload = {
            "query": sanitized,
            "count": count,
            "need_content": need_content,
        }
        data = await self._request_with_retry("/v1/tools/search", payload)
        if data is None:
            return []

        raw_items: list[Any] = []
        if isinstance(data, list):
            raw_items = data
        elif isinstance(data, dict):
            if isinstance(data.get("results"), list):
                raw_items = data["results"]
            elif isinstance(data.get("data"), list):
                raw_items = data["data"]
            elif isinstance(data.get("data"), dict) and isinstance(data["data"].get("results"), list):
                raw_items = data["data"]["results"]

        results: list[SearchResultItem] = []
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            url = str(item.get("url") or "").strip()
            if not url:
                continue
            results.append(
                SearchResultItem(
                    title=str(item.get("title") or url),
                    url=url,
                    snippet=str(item.get("snippet") or ""),
                    summary=str(item.get("summary") or ""),
                    content=str(item.get("content") or ""),
                    rerank_score=float(item.get("rerank_score") or 0.0),
                    authority=int(item.get("authority") or 0),
                    site_name=item.get("site_name") or None,
                    site_icon=item.get("site_icon") or None,
                    date=item.get("date") or None,
                )
            )
        return results

    async def fetch(self, url: str) -> FetchResult | None:
        """Call POST /v1/tools/fetch as a fallback when search content is empty."""
        target = url.strip()
        if not target:
            return None

        data = await self._request_with_retry("/v1/tools/fetch", {"url": target})
        if not isinstance(data, dict):
            return None

        payload = data.get("data") if isinstance(data.get("data"), dict) else data
        title = str(payload.get("title") or "")
        content = str(payload.get("content") or "")
        if not content.strip():
            return None
        return FetchResult(title=title, content=content)
