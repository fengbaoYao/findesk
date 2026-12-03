import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ChatWorkspace } from "@/components/chat-bot/chat-workspace";
import { parseStockCode } from "@/lib/findesk-v3";

export const metadata: Metadata = {
  title: "FinDesk · Chat-Bot 对话研究",
  description: "并行检索、多视角实时流式问答与原文溯源",
};

export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{
    demo?: string | string[];
    symbol?: string | string[];
    tab?: string | string[];
    monitor_symbol?: string | string[];
    new?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const demo = (Array.isArray(params.demo) ? params.demo[0] : params.demo) === "1";
  const rawSym = Array.isArray(params.symbol) ? params.symbol[0] : params.symbol;
  const rawTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const rawMon = Array.isArray(params.monitor_symbol) ? params.monitor_symbol[0] : params.monitor_symbol;
  const rawNew = Array.isArray(params.new) ? params.new[0] : params.new;

  if (demo) {
    redirect(rawSym ? `/chat?symbol=${encodeURIComponent(rawSym)}` : "/chat");
  }
  if (rawTab === "studio") {
    redirect("/chat/studio");
  }
  if (rawTab === "schedule") {
    redirect(rawMon ? `/watch?symbol=${encodeURIComponent(rawMon)}` : "/watch");
  }

  return (
    <ChatWorkspace
      key={rawNew === "1" ? "new" : "default"}
      symbol={parseStockCode(rawSym)}
      forceNewSession={rawNew === "1"}
    />
  );
}
