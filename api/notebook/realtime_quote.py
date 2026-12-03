"""Conditional Tonghuashun iFinD real-time quote enrichment for V4 Public Notebook.

Only invokes the iFinD HTTP API when:
1. The user query genuinely asks for current / today's / real-time stock quote or valuation.
2. Retrieved web/local sources do not already cover today's trading quote for the target stock(s).

Keeps zero dependency on ``api.datasources`` / ``ashare`` / ``pandas`` so it runs cleanly
inside the slim ``deploy/public_notebook`` container using ``httpx``.
"""
from __future__ import annotations

import asyncio
import logging
import os
import re
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable
from urllib.parse import quote_plus

import httpx

logger = logging.getLogger(__name__)

_SHANGHAI = timezone(timedelta(hours=8))
DEFAULT_IFIND_BASE_URL = "https://quantapi.51ifind.com/api/v1"
_QUOTE_INDICATORS = "open,high,low,latest,change,changeRatio,preClose,volume,amount,turnoverRatio,tradeDate,tradeTime"
_QUOTE_CACHE_TTL = 45.0
_NETWORK_COOLDOWN_SEC = 60.0
_MAX_TARGETS = 3

_EXPLICIT_REALTIME_RE = re.compile(
    r"(?:今日|今天|现在|当前|目前|最新|实时|此刻|盘中).{0,14}(?:股价|现价|报价|价格|行情|涨跌|涨幅|跌幅|跌多少|涨多少|跌了多少|涨了多少|多少钱|多少点|走势|表现|市值|市盈率|市净率|估值|\bPE\b|\bPB\b)"
    r"|(?:股价|现价|报价|价格|行情|涨跌|涨幅|跌幅|表现|市值|市盈率|市净率|估值).{0,10}(?:今日|今天|现在|当前|目前|最新|实时|此刻|盘中)"
    r"|(?:现价|最新价|实时价|实时报价|今日股价|今天股价|盘中价|开盘价|收盘价)"
    r"|\b(?:stock|share)\s+price\b|\bcurrent\s+price\b|\blive\s+quote\b",
    re.IGNORECASE,
)
_IMPLICIT_QUOTE_RE = re.compile(
    r"(?:股价|市值|市盈率|市净率|点数).{0,8}(?:多少|如何|怎样|怎么样|几何|高不高|贵不贵|低不低|跌到|涨到)"
    r"|(?:多少|几块|什么价).{0,6}(?:每股|一股|股价|市值)",
    re.IGNORECASE,
)
_HISTORICAL_ONLY_RE = re.compile(
    r"(?:201\d|202[0-5]|去年|前年|上个月|上季度|一季度|二季度|三季度|四季度|Q[1-4]|历史上|去年同期|以前)",
    re.IGNORECASE,
)
_PRESENT_ANCHOR_RE = re.compile(
    r"(?:今天|今日|现在|当前|目前|最新|实时|此刻|盘中|\btoday\b|\bnow\b|\bcurrent\b|\blatest\b)",
    re.IGNORECASE,
)
_VALUATION_INTENT_RE = re.compile(
    r"(?:估值|市盈率|市净率|市销率|总市值|市值|\bPE\b|\bPB\b|\bPS\b|valuation|market\s*cap)",
    re.IGNORECASE,
)
_EXPLICIT_IFIND_RE = re.compile(r"(?:同花顺|iFinD)", re.IGNORECASE)
_THS_AS_TOOL_RE = re.compile(r"同花顺.{0,6}(?:接口|查询|查|数据|实时|API|iFinD)|(?:用|调用|走)同花顺", re.IGNORECASE)
_PAST_EXPLICIT_DATE_RE = re.compile(r"(?:20\d{2}[-年/]\d{1,2}[-月/]\d{1,2}|\d{1,2}月\d{1,2}日)")

_FRESH_QUOTE_CUE_RE = re.compile(
    r"(?:最新价|现价|收报|今开|开盘价|收盘价|盘中|实时价|实时报价|当前股价|今日股价)\s*[:：]?\s*\d+(?:\.\d+)?"
    r"|(?:报|收)\s*\d+(?:\.\d+)?\s*(?:港元|港币|元|美元|点)",
    re.IGNORECASE,
)
_TARGET_PRICE_ONLY_RE = re.compile(r"目标价")

_EASTMONEY_CLEAN_RE = re.compile(
    r"(?:请问|帮我|查一下|查询|看看|分析|一下|今天|今日|现在|当前|目前|最新|实时|此刻|盘中|"
    r"股价|现价|最新价|报价|行情|走势|表现|波动|原因|是什么|导致|为什么|怎么|怎么样|怎样|如何|多少|"
    r"估值|市盈率|市净率|市值|涨跌|涨幅|跌幅|上涨|下跌|港股|A股|美股|同花顺|接口|和|与|及|的|了|吗|呢|\bPE\b|\bPB\b)",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class QuoteTarget:
    ths_code: str
    name: str
    aliases: tuple[str, ...] = ()
    is_index: bool = False


# Curated fast-path map (0ms lookup) for major HK, A-share stocks and Mainland/HK indices.
_ALIAS_SPECS: list[tuple[tuple[str, ...], str, str, bool]] = [
    (("腾讯控股", "腾讯"), "0700.HK", "腾讯控股", False),
    (("阿里巴巴", "阿里"), "9988.HK", "阿里巴巴-W", False),
    (("美团",), "3690.HK", "美团-W", False),
    (("小米集团", "小米"), "1810.HK", "小米集团-W", False),
    (("京东集团", "京东"), "9618.HK", "京东集团-SW", False),
    (("网易",), "9999.HK", "网易-S", False),
    (("百度集团", "百度"), "9888.HK", "百度集团-SW", False),
    (("快手",), "1024.HK", "快手-W", False),
    (("泡泡玛特",), "9992.HK", "泡泡玛特", False),
    (("携程集团", "携程"), "9961.HK", "携程集团-S", False),
    (("理想汽车", "理想"), "2015.HK", "理想汽车-W", False),
    (("小鹏汽车", "小鹏"), "9868.HK", "小鹏汽车-W", False),
    (("蔚来",), "9866.HK", "蔚来-SW", False),
    (("农夫山泉",), "9633.HK", "农夫山泉", False),
    (("安踏体育", "安踏"), "2020.HK", "安踏体育", False),
    (("吉利汽车", "吉利"), "0175.HK", "吉利汽车", False),
    (("药明生物",), "2269.HK", "药明生物", False),
    (("香港交易所", "港交所"), "0388.HK", "香港交易所", False),
    (("汇丰控股", "汇丰"), "0005.HK", "汇丰控股", False),
    (("友邦保险", "友邦"), "1299.HK", "友邦保险", False),
    (("比亚迪股份",), "1211.HK", "比亚迪股份", False),
    (("贵州茅台", "茅台"), "600519.SH", "贵州茅台", False),
    (("宁德时代",), "300750.SZ", "宁德时代", False),
    (("比亚迪",), "002594.SZ", "比亚迪", False),
    (("招商银行", "招行"), "600036.SH", "招商银行", False),
    (("平安银行",), "000001.SZ", "平安银行", False),
    (("中国平安",), "601318.SH", "中国平安", False),
    (("五粮液",), "000858.SZ", "五粮液", False),
    (("工商银行",), "601398.SH", "工商银行", False),
    (("建设银行",), "601939.SH", "建设银行", False),
    (("农业银行",), "601288.SH", "农业银行", False),
    (("中国银行",), "601988.SH", "中国银行", False),
    (("寒武纪",), "688256.SH", "寒武纪", False),
    (("海光信息",), "688041.SH", "海光信息", False),
    (("中芯国际",), "688981.SH", "中芯国际", False),
    (("工业富联",), "601138.SH", "工业富联", False),
    (("中际旭创",), "300308.SZ", "中际旭创", False),
    (("新易盛",), "300502.SZ", "新易盛", False),
    (("立讯精密",), "002475.SZ", "立讯精密", False),
    (("阳光电源",), "300274.SZ", "阳光电源", False),
    (("隆基绿能",), "601012.SH", "隆基绿能", False),
    (("美的集团", "美的"), "000333.SZ", "美的集团", False),
    (("格力电器", "格力"), "000651.SZ", "格力电器", False),
    (("海康威视",), "002415.SZ", "海康威视", False),
    (("恒瑞医药",), "600276.SH", "恒瑞医药", False),
    (("药明康德",), "603259.SH", "药明康德", False),
    (("迈瑞医疗",), "300760.SZ", "迈瑞医疗", False),
    (("中国海油",), "600938.SH", "中国海油", False),
    (("中国石油",), "601857.SH", "中国石油", False),
    (("中国移动",), "600941.SH", "中国移动", False),
    (("中国神华",), "601088.SH", "中国神华", False),
    (("长江电力",), "600900.SH", "长江电力", False),
    (("中信证券",), "600030.SH", "中信证券", False),
    (("东方财富",), "300059.SZ", "东方财富", False),
    (("同花顺",), "300033.SZ", "同花顺", False),
    (("上证指数", "上证综指", "沪指"), "000001.SH", "上证指数", True),
    (("深证成指", "深成指"), "399001.SZ", "深证成指", True),
    (("创业板指",), "399006.SZ", "创业板指", True),
    (("科创50",), "000688.SH", "科创50", True),
    (("沪深300",), "000300.SH", "沪深300", True),
    (("恒生科技指数", "恒生科技"), "HSTECH.HK", "恒生科技指数", True),
]

_INDEX_CODES = frozenset({"000001.SH", "399001.SZ", "399006.SZ", "000688.SH", "000300.SH", "HSTECH.HK"})

_NAME_BY_CODE: dict[str, str] = {
    code: name for _aliases, code, name, _idx in _ALIAS_SPECS
}

_HK_OVERRIDES: dict[str, tuple[str, str]] = {
    "比亚迪": ("1211.HK", "比亚迪股份"),
    "中芯国际": ("0981.HK", "中芯国际"),
    "中国移动": ("0941.HK", "中国移动"),
}


def _today_shanghai() -> datetime:
    return datetime.now(_SHANGHAI)


def _today_markers(now: datetime) -> tuple[str, ...]:
    return (
        now.strftime("%Y-%m-%d"),
        f"{now.year}年{now.month}月{now.day}日",
        f"{now.month}月{now.day}日",
        now.strftime("%Y/%m/%d"),
    )


def needs_realtime_quote(query: str, *, now: datetime | None = None) -> bool:
    """Return True only when the query actually asks for current/real-time stock pricing."""
    text = (query or "").strip()
    if not text:
        return False

    current_dt = now or _today_shanghai()
    explicit_rt = bool(_EXPLICIT_REALTIME_RE.search(text))
    implicit_quote = bool(_IMPLICIT_QUOTE_RE.search(text))
    if not (explicit_rt or implicit_quote):
        return False

    if _HISTORICAL_ONLY_RE.search(text) and not _PRESENT_ANCHOR_RE.search(text):
        return False

    # If the user explicitly asks about a specific past date (without today/latest), skip.
    date_hits = _PAST_EXPLICIT_DATE_RE.findall(text)
    if date_hits and not _PRESENT_ANCHOR_RE.search(text):
        markers = set(_today_markers(current_dt))
        if not any(hit in markers for hit in date_hits):
            return False

    return True


def _normalize_hk_digits(digits: str) -> str:
    try:
        val = int(digits)
    except ValueError:
        return f"{digits.zfill(4)}.HK"
    if val <= 0 or val > 99999:
        return ""
    return f"{val:04d}.HK"


def _extract_explicit_targets(query: str) -> list[QuoteTarget]:
    found: list[QuoteTarget] = []
    seen: set[str] = set()

    def add(code: str, default_name: str = ""):
        if not code or code in seen:
            return
        seen.add(code)
        found.append(QuoteTarget(
            ths_code=code,
            name=_NAME_BY_CODE.get(code, default_name or code),
            is_index=code in _INDEX_CODES,
        ))

    for match in re.finditer(r"(?<!\d)(\d{4,5})\.HK\b|\bHK\.?(\d{4,5})\b", query, re.IGNORECASE):
        digits = match.group(1) or match.group(2)
        code = _normalize_hk_digits(digits)
        add(code)

    for match in re.finditer(r"(?<!\d)(\d{6})\.(SH|SZ|BJ)\b|\b(SH|SZ|BJ)(\d{6})\b", query, re.IGNORECASE):
        if match.group(1):
            digits, exch = match.group(1), match.group(2).upper()
        else:
            exch, digits = match.group(3).upper(), match.group(4)
        add(f"{digits}.{exch}")

    return found


def _extract_alias_targets(query: str) -> list[QuoteTarget]:
    found: list[QuoteTarget] = []
    seen: set[str] = set()
    wants_hk = bool(re.search(r"港股|香港", query))
    skip_ths_stock = bool(_THS_AS_TOOL_RE.search(query))

    # Build sorted (alias, code, name, is_index) longest-first so "平安银行" beats "平安".
    candidates: list[tuple[str, str, str, bool]] = []
    for aliases, code, name, is_index in _ALIAS_SPECS:
        for alias in aliases:
            candidates.append((alias, code, name, is_index))
    candidates.sort(key=lambda item: len(item[0]), reverse=True)

    for alias, code, name, is_index in candidates:
        if alias not in query:
            continue
        if alias == "同花顺" and skip_ths_stock:
            continue
        if alias in _HK_OVERRIDES and wants_hk:
            code, name = _HK_OVERRIDES[alias]
        if code in seen:
            continue
        seen.add(code)
        all_aliases = tuple(
            a for aliases, c, _n, _i in _ALIAS_SPECS if c == code for a in aliases
        )
        found.append(QuoteTarget(
            ths_code=code,
            name=name,
            aliases=all_aliases or (alias,),
            is_index=is_index,
        ))
    return found


async def _lookup_eastmoney_targets(query: str) -> list[QuoteTarget]:
    """Secondary fast entity lookup via Eastmoney suggest when no local alias matched."""
    cleaned = _EASTMONEY_CLEAN_RE.sub(" ", query)
    terms = [
        tok.strip()
        for tok in re.findall(r"[\u4e00-\u9fff]{2,8}|[A-Za-z0-9]{2,6}", cleaned)
        if len(tok.strip()) >= 2
    ]
    if not terms:
        return []

    found: list[QuoteTarget] = []
    seen: set[str] = set()
    async with httpx.AsyncClient(timeout=httpx.Timeout(1.8, connect=1.0), trust_env=False) as client:
        for term in terms[:2]:
            try:
                resp = await client.get(
                    "https://searchapi.eastmoney.com/api/suggest/get",
                    params={"input": term, "type": "14", "count": "5"},
                )
                if resp.status_code != 200:
                    continue
                rows = ((resp.json() or {}).get("QuotationCodeTable") or {}).get("Data") or []
            except Exception:
                continue

            for row in rows:
                if not isinstance(row, dict):
                    continue
                name = str(row.get("Name") or "").strip()
                code = str(row.get("Code") or "").strip()
                jys = str(row.get("JYS") or "").strip().upper()
                classify = str(row.get("Classify") or "").strip()
                if not name or not code:
                    continue
                if name not in query and term not in name:
                    continue
                ths_code = ""
                if jys == "HK" or classify == "HK":
                    ths_code = _normalize_hk_digits(code)
                elif code.isdigit() and len(code) == 6:
                    if code.startswith(("6", "9")):
                        ths_code = f"{code}.SH"
                    elif code.startswith(("0", "3")):
                        ths_code = f"{code}.SZ"
                    elif code.startswith(("4", "8")):
                        ths_code = f"{code}.BJ"
                if ths_code and ths_code not in seen:
                    seen.add(ths_code)
                    found.append(QuoteTarget(ths_code=ths_code, name=name, aliases=(name, term)))
                    break
            if len(found) >= _MAX_TARGETS:
                break
    return found


async def resolve_quote_targets(query: str) -> list[QuoteTarget]:
    """Resolve A-share / HK stock targets from query (0ms local fast-path first)."""
    targets = _extract_explicit_targets(query)
    existing_codes = {t.ths_code for t in targets}
    for item in _extract_alias_targets(query):
        if item.ths_code not in existing_codes:
            targets.append(item)
            existing_codes.add(item.ths_code)
    if targets:
        return targets[:_MAX_TARGETS]
    return (await _lookup_eastmoney_targets(query))[:_MAX_TARGETS]


def _target_mentioned_in_text(target: QuoteTarget, text: str) -> bool:
    digits = target.ths_code.split(".")[0].lstrip("0") or target.ths_code.split(".")[0]
    if target.ths_code in text or target.ths_code.split(".")[0] in text:
        return True
    if len(digits) >= 3 and digits in text:
        return True
    if target.name in text:
        return True
    return any(alias in text for alias in target.aliases if len(alias) >= 2)


def has_fresh_quote_in_sources(
    target: QuoteTarget,
    sources: list[dict],
    *,
    now: datetime | None = None,
) -> bool:
    """Return True if existing web/local sources already contain today's actual quote."""
    current_dt = now or _today_shanghai()
    markers = _today_markers(current_dt)
    today_iso = markers[0]

    for src in sources:
        if not isinstance(src, dict):
            continue
        pub = str(src.get("published_at") or "").strip()[:10]
        if pub and pub != today_iso:
            continue
        blob = "\n".join(
            str(part or "")
            for part in (src.get("title"), src.get("excerpt"), src.get("content"))
        )
        if not blob.strip():
            continue
        if not _target_mentioned_in_text(target, blob):
            continue
        if not pub and not any(m in blob for m in markers):
            continue
        if pub == today_iso or any(m in blob for m in markers):
            # Ignore articles that only mention a forward target price without live quote cues.
            for match in _FRESH_QUOTE_CUE_RE.finditer(blob):
                window = blob[max(0, match.start() - 12):min(len(blob), match.end() + 20)]
                if not _TARGET_PRICE_ONLY_RE.search(window):
                    return True
    return False


def filter_missing_targets(
    targets: list[QuoteTarget],
    sources: list[dict],
    query: str,
    *,
    now: datetime | None = None,
) -> list[QuoteTarget]:
    """Return targets lacking fresh real-time quote coverage (or explicitly forced via iFinD)."""
    if not targets:
        return []
    force_ifind = bool(_EXPLICIT_IFIND_RE.search(query or ""))
    if force_ifind:
        return targets
    return [
        target for target in targets
        if not has_fresh_quote_in_sources(target, sources, now=now)
    ]


class IfindQuoteClient:
    """Lightweight async Tonghuashun iFinD client for real-time quotations."""

    _refresh_lock = asyncio.Lock()
    _cached_token: str | None = None
    _cached_token_expires_at: float = 0.0
    _quote_cache: dict[tuple[str, bool], tuple[float, dict[str, Any]]] = {}
    _network_cooldown_until: float = 0.0

    def __init__(
        self,
        *,
        access_token: str | None = None,
        refresh_token: str | None = None,
        base_url: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        self.base_url = (
            base_url
            or os.getenv("IFIND_DATA_API_BASE_URL")
            or DEFAULT_IFIND_BASE_URL
        ).rstrip("/")
        self._access_token = (
            access_token
            or os.getenv("IFIND_ACCESS_TOKEN")
            or os.getenv("ifind_api_access_token")
            or ""
        ).strip()
        self._refresh_token = (
            refresh_token
            or os.getenv("IFIND_REFRESH_TOKEN")
            or os.getenv("ifind_api_refresh_token")
            or ""
        ).strip()
        self.transport = transport

    @property
    def is_enabled(self) -> bool:
        flag = os.getenv("IFIND_ENABLED", "1").strip().lower()
        if flag not in {"1", "true", "yes", "on"}:
            return False
        return bool(self._access_token or self._refresh_token)

    def _effective_token(self) -> str:
        if IfindQuoteClient._cached_token and time.monotonic() < IfindQuoteClient._cached_token_expires_at:
            return IfindQuoteClient._cached_token
        return self._access_token

    async def _refresh_access(self, client: httpx.AsyncClient) -> str | None:
        if not self._refresh_token:
            return None
        async with IfindQuoteClient._refresh_lock:
            if IfindQuoteClient._cached_token and time.monotonic() < IfindQuoteClient._cached_token_expires_at:
                return IfindQuoteClient._cached_token
            resp = await client.post(
                f"{self.base_url}/get_access_token",
                json={},
                headers={"Content-Type": "application/json", "refresh_token": self._refresh_token},
            )
            if resp.status_code != 200:
                return None
            data = (resp.json() or {}).get("data") or {}
            token = str(data.get("access_token") or "").strip()
            if not token:
                return None
            try:
                ttl = max(60, int(data.get("expires_in", 86400)) - 60)
            except (TypeError, ValueError):
                ttl = 3600
            IfindQuoteClient._cached_token = token
            IfindQuoteClient._cached_token_expires_at = time.monotonic() + ttl
            return token

    async def _post(self, endpoint: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        if not self.is_enabled:
            return None
        if self.transport is None and time.monotonic() < IfindQuoteClient._network_cooldown_until:
            return None

        async with httpx.AsyncClient(
            transport=self.transport,
            timeout=httpx.Timeout(4.5, connect=2.0),
            trust_env=False,
        ) as client:
            token = self._effective_token()
            if not token:
                token = await self._refresh_access(client) or ""
            if not token:
                return None

            url = f"{self.base_url}/{endpoint.lstrip('/')}"
            for attempt in range(2):
                try:
                    resp = await client.post(
                        url,
                        json=payload,
                        headers={"Content-Type": "application/json", "access_token": token},
                    )
                except httpx.TransportError as exc:
                    IfindQuoteClient._network_cooldown_until = time.monotonic() + _NETWORK_COOLDOWN_SEC
                    logger.warning("iFinD notebook quote transport failed: %s", type(exc).__name__)
                    return None
                if resp.status_code == 401 and attempt == 0:
                    refreshed = await self._refresh_access(client)
                    if refreshed and refreshed != token:
                        token = refreshed
                        continue
                if not 200 <= resp.status_code < 300:
                    return None
                try:
                    data = resp.json()
                except ValueError:
                    return None
                if not isinstance(data, dict) or int(data.get("errorcode", 0) or 0) != 0:
                    return None
                return data
        return None

    async def fetch_quotes(
        self,
        targets: list[QuoteTarget],
        *,
        include_valuation: bool = False,
    ) -> dict[str, dict[str, Any]]:
        """Batch fetch real-time quotes (and optional valuation) for A-share/HK targets."""
        if not targets or not self.is_enabled:
            return {}

        now_mono = time.monotonic()
        results: dict[str, dict[str, Any]] = {}
        to_fetch: list[QuoteTarget] = []
        for target in targets:
            cached = IfindQuoteClient._quote_cache.get((target.ths_code, include_valuation))
            if cached and cached[0] > now_mono:
                results[target.ths_code] = cached[1]
            else:
                to_fetch.append(target)

        if not to_fetch:
            return results

        codes_csv = ",".join(t.ths_code for t in to_fetch)
        quote_task = self._post(
            "real_time_quotation",
            {"codes": codes_csv, "indicators": _QUOTE_INDICATORS},
        )
        val_tasks: list[tuple[QuoteTarget, Awaitable[dict[str, Any] | None]]] = []
        if include_valuation:
            today_str = _today_shanghai().strftime("%Y-%m-%d")
            for target in to_fetch:
                if target.is_index:
                    continue
                indipara = [
                    {"indicator": "ths_pe_ttm_stock", "indiparams": [today_str, "100"]},
                    {"indicator": "ths_pb_latest_stock", "indiparams": [today_str, "100"]},
                    {"indicator": "ths_market_value_stock", "indiparams": [today_str]},
                ]
                val_tasks.append((
                    target,
                    self._post("basic_data_service", {"codes": target.ths_code, "indipara": indipara}),
                ))

        quote_data = await quote_task
        val_results: dict[str, dict[str, Any]] = {}
        if val_tasks:
            fetched_vals = await asyncio.gather(*(task for _t, task in val_tasks), return_exceptions=True)
            for (target, _task), payload in zip(val_tasks, fetched_vals):
                if isinstance(payload, dict):
                    val_results[target.ths_code] = _parse_valuation(payload)

        if not quote_data:
            return results

        for entry in quote_data.get("tables") or []:
            if not isinstance(entry, dict):
                continue
            code = str(entry.get("thscode") or "").strip().upper()
            table = entry.get("table")
            if not code or not isinstance(table, dict):
                continue
            latest = _num_at(table.get("latest"), 0)
            if latest is None:
                continue
            item: dict[str, Any] = {
                "thscode": code,
                "latest": latest,
                "change": _num_at(table.get("change"), 0),
                "change_pct": _num_at(table.get("changeRatio"), 0),
                "pre_close": _num_at(table.get("preClose"), 0),
                "open": _num_at(table.get("open"), 0),
                "high": _num_at(table.get("high"), 0),
                "low": _num_at(table.get("low"), 0),
                "volume": _num_at(table.get("volume"), 0),
                "amount": _num_at(table.get("amount"), 0),
                "turnover_ratio": _num_at(table.get("turnoverRatio"), 0),
                "trade_date": _str_at(table.get("tradeDate"), 0) or _today_shanghai().strftime("%Y-%m-%d"),
                "trade_time": _str_at(table.get("tradeTime"), 0) or "",
            }
            if code in val_results:
                item["valuation"] = val_results[code]
            results[code] = item
            IfindQuoteClient._quote_cache[(code, include_valuation)] = (
                time.monotonic() + _QUOTE_CACHE_TTL,
                item,
            )

        return results


def _num_at(values: Any, index: int) -> float | None:
    if not isinstance(values, list) or index >= len(values):
        return None
    val = values[index]
    if isinstance(val, (int, float)):
        return float(val)
    try:
        return float(str(val).replace(",", ""))
    except (TypeError, ValueError):
        return None


def _str_at(values: Any, index: int) -> str | None:
    if not isinstance(values, list) or index >= len(values):
        return None
    val = values[index]
    text = str(val).strip() if val is not None else ""
    return text or None


def _parse_valuation(payload: dict[str, Any]) -> dict[str, float | None]:
    tables = payload.get("tables") or []
    table = (tables[0].get("table") if tables and isinstance(tables[0], dict) else None) or {}
    return {
        "pe_ttm": _num_at(table.get("ths_pe_ttm_stock"), 0),
        "pb": _num_at(table.get("ths_pb_latest_stock"), 0),
        "market_cap": _num_at(table.get("ths_market_value_stock"), 0),
    }


def _quote_url(target: QuoteTarget) -> str:
    code = target.ths_code
    if target.is_index:
        return f"https://q.10jqka.com.cn/?index={quote_plus(code)}"
    if code.endswith(".HK"):
        digits = code.split(".")[0].zfill(4)
        return f"https://stockpage.10jqka.com.cn/HK{digits}/"
    digits = code.split(".")[0]
    return f"https://stockpage.10jqka.com.cn/{digits}/"


def _unit_label(target: QuoteTarget) -> str:
    if target.is_index:
        return "点"
    if target.ths_code.endswith(".HK"):
        return "港元"
    return "元"


def _format_amount(amount: float | None, unit: str) -> str | None:
    if amount is None or amount <= 0:
        return None
    if amount >= 1e8:
        return f"{amount / 1e8:.2f} 亿{unit}"
    if amount >= 1e4:
        return f"{amount / 1e4:.2f} 万{unit}"
    return f"{amount:,.0f} {unit}"


def _format_volume(volume: float | None, target: QuoteTarget) -> str | None:
    if volume is None or volume <= 0:
        return None
    if target.is_index:
        return None
    if target.ths_code.endswith(".HK"):
        if volume >= 1e4:
            return f"{volume / 1e4:.2f} 万股"
        return f"{volume:,.0f} 股"
    return f"{volume:,.0f} 手"


def build_ifind_source_payload(target: QuoteTarget, quote: dict[str, Any]) -> dict[str, Any]:
    """Format an iFinD real-time quote into a persistable public notebook web source."""
    unit = _unit_label(target)
    trade_date = str(quote.get("trade_date") or _today_shanghai().strftime("%Y-%m-%d"))
    trade_time = str(quote.get("trade_time") or "").strip()
    as_of = f"{trade_date} {trade_time}".strip()

    latest = quote["latest"]
    change = quote.get("change")
    pct = quote.get("change_pct")
    change_text = ""
    if change is not None and pct is not None:
        sign = "+" if change > 0 else ""
        pct_sign = "+" if pct > 0 else ""
        change_text = f"，涨跌 {sign}{change:.2f} {unit}（{pct_sign}{pct:.2f}%）"
    elif pct is not None:
        pct_sign = "+" if pct > 0 else ""
        change_text = f"，涨跌幅 {pct_sign}{pct:.2f}%"

    headline = f"截至 {as_of}，{target.name}（{target.ths_code}）最新价 {latest:.2f} {unit}{change_text}。"
    lines = [
        f"数据来源：同花顺 iFinD 实时行情接口（real_time_quotation）",
        f"标的：{target.name}（{target.ths_code}）",
        f"行情时间：{as_of}",
        f"最新价：{latest:.2f} {unit}{change_text}",
    ]
    if quote.get("pre_close") is not None:
        lines.append(f"昨收：{quote['pre_close']:.2f} {unit}")
    if quote.get("open") is not None:
        lines.append(f"今开：{quote['open']:.2f} {unit}")
    if quote.get("high") is not None and quote.get("low") is not None:
        lines.append(f"日内区间：最高 {quote['high']:.2f} {unit} / 最低 {quote['low']:.2f} {unit}")
    vol_str = _format_volume(quote.get("volume"), target)
    if vol_str:
        lines.append(f"成交量：{vol_str}")
    amt_str = _format_amount(quote.get("amount"), "港元" if target.ths_code.endswith(".HK") else "元")
    if amt_str:
        lines.append(f"成交额：{amt_str}")
    turnover_ratio = quote.get("turnover_ratio")
    if isinstance(turnover_ratio, (int, float)) and turnover_ratio > 0:
        lines.append(f"换手率：{turnover_ratio:.2f}%")

    val = quote.get("valuation") or {}
    if val:
        val_parts = []
        if val.get("pe_ttm") is not None:
            val_parts.append(f"PE(TTM) {val['pe_ttm']:.2f}x")
        if val.get("pb") is not None:
            val_parts.append(f"PB(最新) {val['pb']:.2f}x")
        if isinstance(val.get("market_cap"), (int, float)) and val["market_cap"] > 0:
            val_parts.append(f"总市值 {val['market_cap'] / 1e8:.2f} 亿元")
        if val_parts:
            lines.append("估值快照（同花顺基础数据）：" + "，".join(val_parts))

    content = "\n".join(lines)
    return {
        "url": _quote_url(target),
        "title": f"同花顺 iFinD 实时行情：{target.name}（{target.ths_code}）",
        "status": "ready",
        "content": content,
        "excerpt": headline[:320],
        "gaps": [],
        "locations": ["同花顺 iFinD 实时行情"],
        "site_name": "同花顺 iFinD",
        "site_icon": "",
        "published_at": trade_date,
        "rerank_score": 2.0,
    }


async def maybe_fetch_ifind_quotes(
    *,
    query: str,
    existing_sources: list[dict],
    emit_progress: Callable[[str], Awaitable[None]] | None = None,
    client: IfindQuoteClient | None = None,
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    """Conditionally fetch iFinD real-time quotes ONLY when needed and missing from sources."""
    if not needs_realtime_quote(query, now=now):
        return []

    quote_client = client or IfindQuoteClient()
    if not quote_client.is_enabled:
        return []

    targets = await resolve_quote_targets(query)
    if not targets:
        return []

    missing = filter_missing_targets(targets, existing_sources, query, now=now)
    if not missing:
        return []

    if emit_progress is not None:
        names = "、".join(t.name for t in missing)
        await emit_progress(f"网页检索未覆盖今日实时股价，正在调用同花顺接口查询 {names}…")

    include_valuation = bool(_VALUATION_INTENT_RE.search(query or ""))
    quotes = await quote_client.fetch_quotes(missing, include_valuation=include_valuation)
    payloads: list[dict[str, Any]] = []
    for target in missing:
        quote = quotes.get(target.ths_code)
        if quote is not None:
            payloads.append(build_ifind_source_payload(target, quote))
    return payloads
