import type { Metadata } from "next";
import { WatchPageClient } from "@/components/chat-bot/watch-page-client";
import { parseStockCode } from "@/lib/findesk-v3";

export const metadata: Metadata = {
  title: "FinDesk · 定时盯盘与推送",
  description: "配置涨跌幅、公告与财报监控规则，触发后自动派发 Personal-Agent 沙箱复核",
};

export default async function WatchPage({
  searchParams,
}: {
  searchParams: Promise<{ symbol?: string | string[]; monitor_symbol?: string | string[] }>;
}) {
  const params = await searchParams;
  const raw =
    (Array.isArray(params.symbol) ? params.symbol[0] : params.symbol) ??
    (Array.isArray(params.monitor_symbol) ? params.monitor_symbol[0] : params.monitor_symbol);
  const symbol = parseStockCode(raw) ?? (raw?.trim() || undefined);
  return <WatchPageClient initialSymbol={symbol} />;
}
