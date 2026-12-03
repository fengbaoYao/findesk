import type { Metadata } from "next";
import { StockDesk } from "@/components/chat-bot/stock-desk";
import { parseStockCode } from "@/lib/findesk-v3";

export const metadata: Metadata = {
  title: "FinDesk · K线研究看板",
  description: "并发行情、技术均线、估值分位与热点快讯",
};

export default async function ChatDeskPage({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string | string[]; symbol?: string | string[] }>;
}) {
  const params = await searchParams;
  const demo = (Array.isArray(params.demo) ? params.demo[0] : params.demo) === "1";
  const rawSym = Array.isArray(params.symbol) ? params.symbol[0] : params.symbol;
  const symbol = parseStockCode(rawSym) ?? "00700.HK";
  return <StockDesk key={`${demo ? "demo" : "live"}-${symbol}`} demo={demo} initialSymbol={symbol} />;
}
