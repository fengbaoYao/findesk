from __future__ import annotations

import csv
import json
import sys
from pathlib import Path
from unittest.mock import patch

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from api.financial_bot.sandbox_executor import (
    _ensure_trend_chart_png,
    _extract_symbol,
    _fetch_market_data_sync,
    _normalize_market_symbol,
    _should_auto_render_chart,
)


def test_moutai_symbol_extraction_and_normalization():
    assert _extract_symbol("用python画茅台近一年股价") == "600519.SH"
    assert _normalize_market_symbol("600519.SS") == "600519.SH"
    assert _normalize_market_symbol("600519") == "600519.SH"
    assert _normalize_market_symbol("000001") == "000001.SZ"


def test_auto_render_chart_intent_detection():
    assert _should_auto_render_chart("用python画茅台近一年股价") is True
    assert _should_auto_render_chart("Calculate drawdown chart for NVDA") is True


def test_fetch_market_data_sync_writes_close_csv_and_renders_chart(tmp_path: Path):
    dates = pd.date_range("2026-01-05", periods=30, freq="B").strftime("%Y-%m-%d").tolist()
    sample_df = pd.DataFrame(
        {
            "日期": dates,
            "开盘": [1450.0 + i for i in range(30)],
            "收盘": [1455.0 + i * 1.2 for i in range(30)],
            "最高": [1465.0 + i for i in range(30)],
            "最低": [1445.0 + i for i in range(30)],
            "成交量": [100000 + i * 500 for i in range(30)],
        }
    )

    with patch("ashare.data.DataFetcher.fetch_stock_data", return_value=sample_df):
        meta = _fetch_market_data_sync(tmp_path, "600519.SH", days=252)

    assert meta["symbol"] == "600519.SH"
    assert meta["csv_file"] == "600519.SH_market.csv"
    assert "close" in meta["csv_columns"]

    csv_path = tmp_path / meta["csv_file"]
    json_path = tmp_path / meta["json_file"]
    assert csv_path.exists()
    assert json_path.exists()

    with csv_path.open("r", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))
    assert len(rows) == 30
    assert "close" in rows[0]
    assert float(rows[-1]["close"]) > 1455.0

    payload = json.loads(json_path.read_text(encoding="utf-8"))
    assert len(payload["rows"]) == 30
    assert "close" in payload["rows"][0]

    rendered = _ensure_trend_chart_png(tmp_path, "600519.SH")
    assert rendered is True
    png = tmp_path / "trend_chart.png"
    assert png.exists() and png.stat().st_size > 1000
