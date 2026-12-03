import type { Metadata } from "next";
import { DeepResearchWorkspace } from "@/components/deep-research/deep-research-workspace";
import { parseStockCode } from "@/lib/findesk-v3";

export const metadata: Metadata = {
  title: "FinDesk · 深度研报（Deep Research）",
  description: "Deep Research 自主研报智能体：先拟定研究计划，再自主多轮联网阅读一手资料、反思补漏，交付带原始链接的长文投研报告",
};

export default async function DeepResearchPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string | string[];
    symbol?: string | string[];
    autorun?: string | string[];
    bot?: string | string[];
    task?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const rawQ = Array.isArray(params.q) ? params.q[0] : params.q;
  const rawSym = Array.isArray(params.symbol) ? params.symbol[0] : params.symbol;
  const rawAuto = Array.isArray(params.autorun) ? params.autorun[0] : params.autorun;
  const rawBot = Array.isArray(params.bot) ? params.bot[0] : params.bot;
  const rawTask = Array.isArray(params.task) ? params.task[0] : params.task;

  return (
    <DeepResearchWorkspace
      initialQuery={rawQ?.trim() || undefined}
      initialSymbol={parseStockCode(rawSym) ?? (rawSym?.trim() || undefined)}
      autoRun={rawAuto === "1" || rawAuto === "true"}
      botId={rawBot?.trim() || undefined}
      initialTaskId={rawTask?.trim() || undefined}
    />
  );
}
