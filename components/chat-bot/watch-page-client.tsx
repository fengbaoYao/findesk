"use client";

import Link from "next/link";
import { useLanguage } from "@/components/language-provider";
import { ProductNav } from "@/components/product-nav";
import { SchedulePanel } from "@/components/chat-bot/schedule-panel";

export function WatchPageClient({ initialSymbol }: { initialSymbol?: string }) {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  return (
    <div className="flex min-h-full flex-col">
      <ProductNav
        active="watch"
        subtitle={isEn ? "7×24 Anomaly Watch & Dispatch" : "7×24 异动监控与自动派单"}
        rightSlot={
          <Link
            href={isEn ? "/agent?tab=sandbox&lang=en" : "/agent?tab=sandbox"}
            className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            {isEn ? "View Agent Dispatches →" : "查看 Personal-Agent 派单结果 →"}
          </Link>
        }
      />

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 md:px-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {isEn ? "Watchlist Alerts & Briefings Center" : "定时盯盘与早晚报推送中心"}
            </h1>
            <p className="text-xs text-slate-500">
              {isEn
                ? "Configure price move, announcement, or earnings rules; triggered alerts can auto-dispatch to Personal-Agent sandbox."
                : "配置股价涨跌幅、公司公告或财报监控规则；触发条件后可自动派发至 Personal-Agent 沙箱复核。"}
            </p>
          </div>
          <Link
            href={isEn ? "/chat?lang=en" : "/chat"}
            className="rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:text-emerald-700"
          >
            {isEn ? "Back to Chat-Bot" : "返回 Chat-Bot 问答"}
          </Link>
        </div>

        <section className="rounded-2xl border border-slate-200/80 bg-white/75 p-5 shadow-[0_2px_12px_-2px_rgba(15,23,42,0.05)] backdrop-blur-md">
          <SchedulePanel initialSymbol={initialSymbol} compactHeader />
        </section>
      </main>
    </div>
  );
}
