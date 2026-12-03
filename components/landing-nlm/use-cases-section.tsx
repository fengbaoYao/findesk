import { Layers, Radar, TrendingUp } from "lucide-react";
import type { LandingLanguage } from "@/lib/landing-copy";

export function NlmUseCasesSection({ language }: { language: LandingLanguage }) {
  const isZh = language === "zh";

  const cases = [
    {
      icon: TrendingUp,
      iconColor: "text-emerald-600",
      title: isZh ? "Chat-bot · 几秒级查数与同屏核验" : "Chat-bot · Real-time Lookup & Verification",
      description: isZh
        ? "整合即时问答、K 线看板与自选持仓上下文，自然语言实时查估值与多股对比，侧栏同屏对照官方公告与实时行情原文。"
        : "Integrates Q&A, K-line charts, and watchlist context for second-level queries, stock comparisons, and side-by-side source review.",
      tagline: isZh ? "高频轻量交互 · 响应几秒级" : "High-frequency lookup · Real-time response",
    },
    {
      icon: Layers,
      iconColor: "text-indigo-600",
      title: isZh ? "深度研报 · 白盒取证与工坊沉淀" : "Deep Research · Cited Reports & Studio",
      description: isZh
        ? "跨公司、跨公告多轮取证并摊开思考过程，末尾自动结合自选持仓解读；锁定带引用片段经交付工坊输出简报与对比表，保留完整角标。"
        : "White-box cross-company evidence tied to your portfolio, saved via Studio into clean briefs and tables with intact citations.",
      tagline: isZh ? "复杂课题研究 · 明确 3–5 分钟" : "Multi-round research · 3–5 minute pacing",
    },
    {
      icon: Radar,
      iconColor: "text-amber-500",
      title: isZh ? "Personal-Agent · 盯盘派发与沙箱跑数" : "Personal-Agent · Alerts & Python Sandbox",
      description: isZh
        ? "设置价格/异动阈值与早晚报，触发后自动派发任务并在隔离 Python 沙箱计算回撤、波动率等指标，交付可下载原表与脚本。"
        : "Threshold alerts and digests trigger isolated Python scripts for drawdown/volatility analysis with downloadable CSVs and code.",
      tagline: isZh ? "事件驱动执行 · 十余秒至分钟级" : "Event-driven execution · Seconds to minutes",
    },
  ];

  return (
    <section id="use-cases" className="bg-transparent px-6 py-20 md:px-10 lg:px-16">
      <div className="mx-auto max-w-7xl">
        <h2 className="mb-16 text-center text-3xl font-normal tracking-tight text-slate-950 md:text-5xl">
          {isZh ? "三大核心板块，串起完整投研工作流" : "Three core modules, one continuous workflow"}
        </h2>

        <div className="grid gap-8 md:grid-cols-3 md:gap-10">
          {cases.map((item) => {
            const CaseIcon = item.icon;
            return (
              <div
                key={item.title}
                className="flex flex-col justify-between space-y-5 rounded-3xl border border-slate-200/80 bg-white/75 p-7 shadow-[0_2px_12px_-2px_rgba(15,23,42,0.05)] backdrop-blur-md"
              >
                <div className="space-y-4">
                  <CaseIcon className={`h-11 w-11 ${item.iconColor}`} />
                  <h3 className="text-xl font-semibold text-slate-950">{item.title}</h3>
                  <p className="text-sm leading-relaxed text-slate-600 md:text-base">{item.description}</p>
                  <p className="text-sm italic text-slate-500">{item.tagline}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
