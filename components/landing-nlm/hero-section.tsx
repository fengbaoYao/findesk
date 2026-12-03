import Link from "next/link";
import { ArrowDown, ArrowRight, BookOpenText, Bot, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LandingLanguage } from "@/lib/landing-copy";

export function NlmHeroSection({ language }: { language: LandingLanguage }) {
  const isZh = language === "zh";
  const chatHref = `/chat?lang=${language}`;
  const researchHref = `/research`;
  const agentHref = `/agent?lang=${language}`;

  const workspaceEntries = [
    {
      href: chatHref,
      icon: Sparkles,
      name: "Chat-bot",
      badge: isZh ? "几秒级 / 实时" : "Real-time",
      hint: isZh
        ? "整合即时问答、K 线看板与自选持仓：自然语言实时查数与多股对比，侧栏同屏对照原文。"
        : "Q&A, K-line Desk & Watchlist: real-time numbers, multi-stock comparisons, and side-by-side source verification.",
      tone: "text-emerald-600 bg-emerald-50 border-emerald-100",
    },
    {
      href: researchHref,
      icon: BookOpenText,
      name: isZh ? "深度研报" : "Deep Research",
      badge: isZh ? "3–5 分钟" : "3–5 min",
      hint: isZh
        ? "整合深度研报与交付工坊：跨公司多轮白盒取证并关联持仓，沉淀导出保留完整引用角标。"
        : "Deep Research & Studio: white-box multi-round evidence tied to your portfolio, exported with inline citations.",
      tone: "text-indigo-600 bg-indigo-50 border-indigo-100",
    },
    {
      href: agentHref,
      icon: Bot,
      name: "Personal-Agent",
      badge: isZh ? "十余秒–分钟级" : "Event-driven",
      hint: isZh
        ? "整合沙箱助理与定时盯盘：配置阈值与早晚报自动派发任务，在隔离 Python 环境产出原表与代码。"
        : "Sandbox Assistant & Watch Alerts: triggered scripts run in isolated Python to produce downloadable data & code.",
      tone: "text-emerald-700 bg-emerald-50 border-emerald-100",
    },
  ];

  return (
    <section id="hero" className="mx-auto max-w-6xl px-6 pt-16 pb-14 text-center md:px-8 md:pt-24 md:pb-20">
      <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-slate-200/90 bg-white/80 px-4 py-1.5 text-xs font-medium text-slate-700 backdrop-blur-sm">
        <span className="h-2 w-2 rounded-full bg-emerald-500" />
        <span>
          {isZh ? "A 股 · 港股 · 美股 · 面向个人与轻量级投研的 AI 工作台" : "US · China · HK · Verifiable AI Equity Research Workbench"}
        </span>
      </div>

      <h1 className="mx-auto mb-6 max-w-5xl text-balance text-4xl leading-[1.12] font-medium tracking-tight text-slate-950 sm:text-6xl md:text-7xl">
        {isZh ? (
          <>
            <span className="sm:whitespace-nowrap">可验证、可执行、有状态的</span>{" "}
            <span className="bg-gradient-to-r from-emerald-600 via-teal-600 to-indigo-600 bg-clip-text text-transparent sm:whitespace-nowrap">
              AI 投研工作台
            </span>
          </>
        ) : (
          <>
            Verifiable, Executable &amp; Stateful{" "}
            <span className="bg-gradient-to-r from-emerald-600 to-indigo-600 bg-clip-text text-transparent sm:whitespace-nowrap">
              AI Research Desk
            </span>
          </>
        )}
      </h1>

      <p className="mx-auto mb-9 max-w-3xl text-lg leading-relaxed text-slate-600 md:text-xl">
        {isZh
          ? "通过「确定性代码计算 + 事实分级溯源 + 快慢分离调度 + 持仓上下文贯通」，解决通用大模型在严肃金融场景中不敢信、不好用、与决策脱节的核心痛点。"
          : "Combines deterministic sandbox code execution, 3-tier source verification, fast/slow routing, and persistent portfolio context so AI moves reliably into real investment research."}
      </p>

      <div className="flex items-center justify-center">
        <Button asChild size="lg" className="bg-emerald-600 px-8 !text-white shadow-sm hover:bg-emerald-700">
          <Link href={chatHref}>
            <span className="inline-flex items-center gap-2 text-white">
              {isZh ? "进入 FinDesk 工作台" : "Launch FinDesk"}
              <ArrowRight className="h-4 w-4" />
            </span>
          </Link>
        </Button>
      </div>

      <p className="mx-auto mt-10 mb-4 max-w-2xl text-xs font-medium text-slate-500">
        {isZh
          ? "三大核心板块闭环设计：从秒级查数、深研取证到后台盯盘与定量分析"
          : "Three integrated modules bridging instant queries, white-box research, and automated tracking"}
      </p>

      <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 text-left lg:grid-cols-3">
        {workspaceEntries.map((entry) => {
          const EntryIcon = entry.icon;
          return (
            <Link
              key={entry.href}
              href={entry.href}
              className="group flex flex-col justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white/80 p-5 shadow-[0_2px_12px_-2px_rgba(15,23,42,0.05)] backdrop-blur-md transition-all hover:-translate-y-0.5 hover:border-emerald-300 hover:bg-white hover:shadow-md"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border ${entry.tone}`}>
                    <EntryIcon className="h-4 w-4" />
                  </div>
                  {entry.badge && (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80">
                      {entry.badge}
                    </span>
                  )}
                </div>
                <div>
                  <div className="text-base font-semibold text-slate-900">{entry.name}</div>
                  <div className="mt-1.5 text-xs leading-relaxed text-slate-600">{entry.hint}</div>
                </div>
              </div>
              <div className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-emerald-700 transition-colors group-hover:text-emerald-800">
                <span>{isZh ? "进入板块" : "Open module"}</span>
                <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </div>
            </Link>
          );
        })}
      </div>

      <div className="mt-10 flex justify-center">
        <a
          href="#features"
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/70 px-4 py-1.5 text-xs font-medium text-slate-500 backdrop-blur-sm transition-colors hover:border-slate-300 hover:text-slate-900"
        >
          <span>{isZh ? "了解核心产品设计与验证" : "Explore architecture & evals"}</span>
          <ArrowDown className="h-3.5 w-3.5" />
        </a>
      </div>
    </section>
  );
}
