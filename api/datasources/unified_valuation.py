"""Unified valuation & 52-week range service shared by Chat-Bot and K-Line Desk.

Both `/api/stocks/{stock_code}/work-valuation` and `api/v3_bot.py` call
`get_unified_valuation()` so valuation multiples (PE / PB / PS / market_cap)
and 52-week high/low range stay strictly consistent across products.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

logger = logging.getLogger(__name__)

_CACHE_TTL_SECONDS = 120.0
_CACHE_LOCK = threading.Lock()
_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_KEY_LOCKS_GUARD = threading.Lock()
_KEY_LOCKS: dict[str, threading.Lock] = {}


def _key_lock(key: str) -> threading.Lock:
    with _KEY_LOCKS_GUARD:
        lock = _KEY_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _KEY_LOCKS[key] = lock
        return lock


def normalize_valuation_key(stock_code: str) -> str:
    raw = str(stock_code or "").strip()
    upper = raw.upper()
    m_hk = re.fullmatch(r"0*(\d+)\.HK", upper)
    if m_hk:
        return f"{m_hk.group(1).zfill(5)}.HK"
    if re.fullmatch(r"[A-Z]{1,5}", upper):
        return f"US.{upper}"
    m_us = re.fullmatch(r"(?:US-|NASDAQ[:.]|NYSE[:.])(.+)", upper)
    if m_us:
        return f"US.{m_us.group(1)}"
    m_cn = re.fullmatch(r"(\d{6})\.(SH|SS|SZ|BJ)", upper)
    if m_cn:
        exch = "sh" if m_cn.group(2) in {"SH", "SS"} else m_cn.group(2).lower()
        return f"{exch}{m_cn.group(1)}"
    return upper if upper.startswith("US.") else raw.lower() if re.fullmatch(r"(?:sh|sz|bj)\d{6}", raw, re.I) else raw


def _positive(value: Any) -> float | None:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if num != num or num in (float("inf"), float("-inf")) or num <= 0:
        return None
    return num


def _fetch_yf_snapshot(norm_code: str) -> dict[str, Any]:
    try:
        import yfinance as yf
        from api.datasources.yfinance_provider import to_yahoo_symbol

        symbol = to_yahoo_symbol(norm_code)
        info = yf.Ticker(symbol).info or {}
        if not isinstance(info, dict) or not info:
            return {}
        market_time = info.get("regularMarketTime")
        as_of = (
            datetime.fromtimestamp(market_time, tz=timezone.utc).strftime("%Y-%m-%d")
            if isinstance(market_time, (int, float))
            else None
        )
        return {
            "provider": "yfinance",
            "pe": _positive(info.get("trailingPE")),
            "forward_pe": _positive(info.get("forwardPE")),
            "pb": _positive(info.get("priceToBook")),
            "ps": _positive(info.get("priceToSalesTrailing12Months")),
            "market_cap": _positive(info.get("marketCap")),
            "dividend_yield": _positive(info.get("dividendYield")),
            "high_52w": _positive(info.get("fiftyTwoWeekHigh")),
            "low_52w": _positive(info.get("fiftyTwoWeekLow")),
            "current_price": _positive(info.get("currentPrice")) or _positive(info.get("regularMarketPrice")),
            "currency": info.get("currency"),
            "as_of": as_of,
        }
    except Exception as exc:
        logger.debug("Unified valuation yfinance snapshot failed for %s: %s", norm_code, exc)
        return {}


def _fetch_ifind_snapshot(norm_code: str) -> dict[str, Any]:
    if norm_code.upper().startswith("US."):
        return {}
    try:
        from api.datasources.ifind_work import try_valuation

        data = try_valuation(norm_code)
        return dict(data) if isinstance(data, dict) else {}
    except Exception as exc:
        logger.debug("Unified valuation ifind snapshot failed for %s: %s", norm_code, exc)
        return {}


def peek_unified_valuation_cache(stock_code: str) -> dict[str, Any] | None:
    """Non-blocking TTL cache lookup without triggering upstream HTTP I/O."""
    norm_code = normalize_valuation_key(stock_code)
    now = time.monotonic()
    with _CACHE_LOCK:
        cached = _CACHE.get(norm_code)
        if cached and cached[0] > now:
            return dict(cached[1])
    return None


def get_unified_valuation(stock_code: str, *, ttl: float = _CACHE_TTL_SECONDS) -> dict[str, Any] | None:
    """Fetch and merge valuation multiples & 52w range with single-flight TTL cache."""
    norm_code = normalize_valuation_key(stock_code)
    now = time.monotonic()
    with _CACHE_LOCK:
        cached = _CACHE.get(norm_code)
        if cached and cached[0] > now:
            return dict(cached[1])

    with _key_lock(norm_code):
        now = time.monotonic()
        with _CACHE_LOCK:
            cached = _CACHE.get(norm_code)
            if cached and cached[0] > now:
                return dict(cached[1])

        is_us = norm_code.upper().startswith("US.")
        ifind_data: dict[str, Any] = {}
        yf_data: dict[str, Any] = {}

        pool = ThreadPoolExecutor(max_workers=2)
        try:
            f_ifind = None if is_us else pool.submit(_fetch_ifind_snapshot, norm_code)
            f_yf = pool.submit(_fetch_yf_snapshot, norm_code)
            try:
                yf_data = f_yf.result(timeout=4.5) or {}
            except Exception as exc:
                logger.debug("Unified valuation yfinance timed out/failed for %s: %s", norm_code, exc)
                yf_data = {}
            if f_ifind is not None:
                try:
                    ifind_data = f_ifind.result(timeout=4.0) or {}
                except Exception as exc:
                    logger.debug("Unified valuation ifind timed out/failed for %s: %s", norm_code, exc)
                    ifind_data = {}
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

        pe = _positive(ifind_data.get("pe")) or yf_data.get("pe") or yf_data.get("forward_pe")
        forward_pe = yf_data.get("forward_pe")
        pb = _positive(ifind_data.get("pb")) or yf_data.get("pb")
        ps = _positive(ifind_data.get("ps")) or yf_data.get("ps")
        market_cap = _positive(ifind_data.get("market_cap")) or yf_data.get("market_cap")
        high_52w = yf_data.get("high_52w")
        low_52w = yf_data.get("low_52w")

        providers: list[str] = []
        if ifind_data and any(_positive(ifind_data.get(k)) is not None for k in ("pe", "pb", "ps", "market_cap")):
            providers.append(str(ifind_data.get("provider") or "ifind"))
        if yf_data and any(yf_data.get(k) is not None for k in ("pe", "pb", "ps", "market_cap", "high_52w")):
            providers.append("yfinance")

        if pe is None and pb is None and ps is None and market_cap is None and high_52w is None:
            return None

        default_currency = "USD" if is_us else ("HKD" if norm_code.upper().endswith(".HK") else "CNY")
        as_of = str(ifind_data.get("as_of") or yf_data.get("as_of") or datetime.now(timezone.utc).strftime("%Y-%m-%d"))[:10]

        merged: dict[str, Any] = {
            "provider": " + ".join(dict.fromkeys(providers)) or "yfinance",
            "thscode": ifind_data.get("thscode") or norm_code,
            "as_of": as_of,
            "pe": pe,
            "forward_pe": forward_pe,
            "pb": pb,
            "ps": ps,
            "market_cap": market_cap,
            "dividend_yield": yf_data.get("dividend_yield"),
            "high_52w": high_52w,
            "low_52w": low_52w,
            "current_price": yf_data.get("current_price"),
            "currency": ifind_data.get("currency") or yf_data.get("currency") or default_currency,
            "range_52w_basis": "52周日历年区间" if (high_52w is not None and low_52w is not None) else None,
        }

        with _CACHE_LOCK:
            _CACHE[norm_code] = (time.monotonic() + ttl, dict(merged))
        return merged


def clear_unified_valuation_cache() -> None:
    with _CACHE_LOCK:
        _CACHE.clear()
