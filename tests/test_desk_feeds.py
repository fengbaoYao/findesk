from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import patch

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from api.services import HotspotService, NewsService


def test_global_news_uses_live_fallback_when_akshare_empty(tmp_path):
    svc = NewsService()
    with (
        patch.object(svc.tracker, "_fetch_ak_news", return_value=None),
        patch.object(svc.state_store, "get_recent_alerts", return_value=[]),
        patch(
            "api.services._search_deepseek_live",
            return_value=[
                {
                    "title": "A股AI算力与光模块板块早盘走强",
                    "url": "https://example.com/news/1",
                    "summary": "多只算力与半导体标的活跃上涨。",
                    "source": "第一财经",
                    "occurred_at": "2026-11-28 10:30",
                    "relation_type": "direct",
                }
            ],
        ),
    ):
        items = svc.get_global_news(limit=5)
    assert len(items) == 1
    assert items[0].title == "A股AI算力与光模块板块早盘走强"
    assert items[0].source == "第一财经"


def test_list_hotspots_uses_live_fallback_when_feeds_empty():
    import api.services as services_mod

    services_mod._HOTSPOTS_CACHE = None
    svc = HotspotService()
    with (
        patch.object(svc.state_store, "get_recent_alerts", return_value=[]),
        patch.object(svc.news_service, "get_global_news", return_value=[]),
        patch.object(svc, "_fetch_hk_rankings_with_timeout", return_value=[]),
        patch(
            "api.services._search_deepseek_live",
            return_value=[
                {
                    "title": "今日港股互联网腾讯与半导体板块领涨",
                    "url": "https://example.com/hot/1",
                    "summary": "腾讯控股、中芯国际等核心资产活跃。",
                    "source": "证券时报",
                    "occurred_at": "2026-11-28 11:00",
                    "relation_type": "direct",
                }
            ],
        ),
    ):
        hotspots = svc.list_hotspots(limit=5)
    assert len(hotspots) >= 1
    assert hotspots[0].topic_name
    assert len(hotspots[0].related_stocks) >= 1


def test_get_stock_news_uses_live_fallback_when_primary_empty():
    svc = NewsService()
    with (
        patch.object(svc.tracker, "fetch_stock_news", return_value=[]),
        patch.object(svc.state_store, "get_recent_alerts", return_value=[]),
        patch("api.datasources.ifind_work.announcements_as_fetched_news", return_value=[]),
        patch(
            "api.services._search_deepseek_live",
            return_value=[
                {
                    "title": "贵州茅台发布季度经营情况说明",
                    "url": "https://example.com/stock/600519",
                    "summary": "贵州茅台披露主营业务营收与现金流稳健。",
                    "source": "上海证券报",
                    "occurred_at": "2026-11-28 09:45",
                    "relation_type": "direct",
                }
            ],
        ),
    ):
        news = svc.get_stock_news("sh600519", limit=5)
    assert len(news) == 1
    assert "贵州茅台" in news[0].title
