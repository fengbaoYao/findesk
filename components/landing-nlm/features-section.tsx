import { BellRing, Network, ShieldCheck, Zap } from "lucide-react";
import type { LandingLanguage } from "@/lib/landing-copy";

export function NlmFeaturesSection({ language }: { language: LandingLanguage }) {
  const isZh = language === "zh";

  return (
    <section id="features" className="mx-auto max-w-7xl px-6 py-20 md:px-10 lg:px-16">
      <div className="mx-auto mb-16 max-w-3xl text-center">
        <h2 className="text-3xl font-normal tracking-tight text-gray-950 md:text-5xl">
          {isZh ? "不做更会聊天的 Chatbot，重构可靠投研闭环" : "Built around verifiable, executable & stateful workflows"}
        </h2>
        <p className="mt-4 text-base text-gray-500 md:text-lg">
          {isZh
            ? "从超过 60% 耗时在机械搬运数据的传统工作流出发，围绕「确定性、快慢分离、持仓贯通与人机边界」打造完整投研台。"
            : "Replacing fragmented manual lookups and hallucination-prone generic chats with grounded architecture and measured reliability."}
        </p>
      </div>

      <div className="grid gap-20 md:gap-24">
        {/* Feature 1: Deterministic Calculation & 3-Tier Sources */}
        <div className="grid items-center gap-12 md:grid-cols-2 lg:gap-16">
          <div className="space-y-5">
            <div className="flex items-center gap-3.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <h3 className="text-2xl font-medium text-gray-950">
                {isZh ? "算术交代码、信息源强分三档、缺数显式直说" : "Code-checked math, 3-tier sources & honest missing-data gaps"}
              </h3>
            </div>
            <p className="text-base leading-relaxed text-gray-600 md:text-lg">
              {isZh
                ? "坚决不让大模型“心算”和“脑补”：加减乘除、同比环比与估值分位收敛至后端与 Python 沙箱计算；信息源强分为「官方公告行情（事实）、媒体新闻（线索留链）、同花顺 iFinD 实时数据（最新源）」；缺数直接提示「缺少数据」。在 120 条三层隔离评测集上，编造财务数字错误率从 26.67% 压降至 4.3%。"
                : "Math runs in backend code and Python sandboxes rather than LLM guesswork. Sources are strictly tiered across filings/quotes (facts), news (linked clues), and Tonghuashun iFinD real-time data, cutting fabricated-number errors from 26.67% to 4.3% on 120 isolated eval cases."}
            </p>
          </div>

          <div className="rounded-3xl border border-slate-200/80 bg-slate-950/95 p-6 text-white shadow-xl backdrop-blur-md">
            <div className="mb-4 flex items-center justify-between text-xs text-gray-400">
              <span>{isZh ? "120 条三层隔离评测集 · 幻觉压降实测" : "120-Case Isolated Eval · Hallucination Drop"}</span>
              <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-emerald-300">
                26.67% → 4.3%
              </span>
            </div>
            <div className="grid gap-3">
              {[
                {
                  tier: "TIER 1 · 事实",
                  name: isZh ? "官方公告 / 行情数据" : "Official Filings & Quotes",
                  rule: isZh ? "基准事实 · 支持右栏对照原文" : "Direct fact baseline",
                  tone: "text-emerald-300",
                },
                {
                  tier: "TIER 2 · 线索",
                  name: isZh ? "媒体新闻" : "Financial Media News",
                  rule: isZh ? "参考线索 · 强制保留原文外链" : "Linked clues only",
                  tone: "text-sky-300",
                },
                {
                  tier: "TIER 3 · 实时",
                  name: isZh ? "同花顺 iFinD 实时数据" : "Tonghuashun iFinD Real-time",
                  rule: isZh ? "最新源 · 后处理修正时间差" : "Freshness post-check",
                  tone: "text-amber-300",
                },
              ].map((row) => (
                <div
                  key={row.tier}
                  className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-4 py-3"
                >
                  <div>
                    <div className={`font-mono text-[11px] font-semibold ${row.tone}`}>{row.tier}</div>
                    <div className="text-sm font-medium text-white">{row.name}</div>
                  </div>
                  <div className="rounded-full bg-white/10 px-3 py-1 text-xs text-gray-200">{row.rule}</div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
              {isZh
                ? "* 剩余 4.3% 主要来自新闻发稿时间与数据实际产生时间差，已通过后处理流程接入实时数据兜底解决。"
                : "* Remaining 4.3% stems from publish-vs-data timestamp skew, mitigated via real-time post-processing."}
            </p>
          </div>
        </div>

        {/* Feature 2: Fast/Slow 7B Routing & White-Box Deep Research */}
        <div className="grid items-center gap-12 md:grid-cols-2 lg:gap-16">
          <div className="order-2 rounded-3xl border border-slate-200/80 bg-white/75 p-6 shadow-sm backdrop-blur-md md:order-1">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              {[
                { label: isZh ? "轻量 7B 前置路由" : "7B Local Router", active: true },
                { label: isZh ? "快问 · 几秒级" : "Chat-bot · Seconds", active: false },
                { label: isZh ? "深度研报 · 3–5 分钟" : "Research · 3–5m", active: false },
                { label: isZh ? "带去快问" : "Send to Fast Q&A", active: false },
              ].map((step) => (
                <span
                  key={step.label}
                  className={
                    step.active
                      ? "rounded-full bg-indigo-600 px-3 py-1 text-xs font-semibold text-white shadow-xs"
                      : "rounded-full border border-gray-200 bg-white px-3 py-1 text-xs text-gray-600"
                  }
                >
                  {step.label}
                </span>
              ))}
            </div>
            <div className="space-y-3 rounded-2xl border border-gray-200/80 bg-white p-4 text-sm leading-relaxed text-gray-700">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-900">
                <span>{isZh ? "深度研报 · 白盒四步执行" : "Deep Research · White-box Pipeline"}</span>
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700">
                  {isZh ? "支持随时中断" : "Interruptible"}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-gray-600">
                {isZh
                  ? "大纲拆解 → 多轮检索 → 原文提取 → 缺口反思，清晰告知 3–5 分钟预计耗时；末尾自动结合自选池逐只拆解影响。"
                  : "Outline → Multi-round Search → Extraction → Gap Reflection with clear 3–5m progress and automatic portfolio impact breakdown."}
              </p>
              <div className="border-t border-gray-100 pt-2.5 text-xs text-indigo-700">
                {isZh
                  ? "↗ 点击「带去快问」可一键携研报摘要跳回 Chat-bot 秒级追问细节，无需重跑整篇深研"
                  : "↗ One-click 'Follow up in Chat-bot' carries your summary back for instant detail Q&A."}
              </div>
            </div>
          </div>

          <div className="order-1 space-y-5 md:order-2">
            <div className="flex items-center gap-3.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <Zap className="h-5 w-5" />
              </div>
              <h3 className="text-2xl font-medium text-gray-950">
                {isZh ? "快慢分离调度：本地 7B 前置分流 + 白盒深研" : "Fast/slow routing via local 7B & white-box deep research"}
              </h3>
            </div>
            <p className="text-base leading-relaxed text-gray-600 md:text-lg">
              {isZh
                ? "引入轻量 7B 本地模型担任前置护栏、分词与路由调度层：简单查估值走秒级通道，跨公司产业链课题走 3–5 分钟深度研报并全程摊开步骤；读完研报一键「带去快问」，省去重跑等待。"
                : "A lightweight local 7B model handles guardrails, tokenization, and routing—sending simple lookups to sub-second Chat-bot and complex topics to transparent 3–5 minute Deep Research."}
            </p>
          </div>
        </div>

        {/* Feature 3: Global Portfolio Spine & Studio Deliverables */}
        <div className="grid items-center gap-12 md:grid-cols-2 lg:gap-16">
          <div className="space-y-5">
            <div className="flex items-center gap-3.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                <Network className="h-5 w-5" />
              </div>
              <h3 className="text-2xl font-medium text-gray-950">
                {isZh ? "以自选持仓贯穿全站状态，交付工坊沉淀带角标成果" : "Persistent portfolio spine & Studio cited deliverables"}
              </h3>
            </div>
            <p className="text-base leading-relaxed text-gray-600 md:text-lg">
              {isZh
                ? "自选持仓作为全站基线，问答顶部与看板快捷带出、深研末尾逐只关联解读；跨页切换无缝保留当前标的、锁定问答、研报摘要及中英文/万亿与 K/M/B/T 习惯，再由 Qwen 7B SFT + 交付工坊沉淀为剔除死链且保留角标的简报或对比表。"
                : "Your Portfolio acts as a stateful spine across Chat-bot, K-Line Desk, and Deep Research, carrying symbols, locked Q&As, bilingual/unit settings, and Studio outputs with intact source citations."}
            </p>
          </div>

          <div className="rounded-3xl border border-slate-200/80 bg-white/75 p-6 shadow-md backdrop-blur-md">
            <div className="mb-4 flex items-center justify-between">
              <span className="text-xs font-semibold tracking-wide text-gray-500">
                {isZh ? "全站状态延续 · 交付工坊（STUDIO）" : "STATEFUL CONTEXT · STUDIO"}
              </span>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                {isZh ? "导出保留角标" : "Citations Kept"}
              </span>
            </div>
            <div className="overflow-hidden rounded-2xl border border-gray-200">
              <div className="grid grid-cols-3 bg-gray-50 px-4 py-2.5 text-xs font-semibold text-gray-600">
                <span>{isZh ? "跨页同步项" : "Synced State"}</span>
                <span>{isZh ? "承接位置" : "Destination"}</span>
                <span className="text-right">{isZh ? "产出形式" : "Output"}</span>
              </div>
              {[
                { name: isZh ? "自选持仓池" : "Portfolio List", dest: isZh ? "问答 / 看板 / 深研" : "All Workspaces", out: isZh ? "逐只影响解读" : "Impact Notes" },
                { name: isZh ? "锁定带引用问答" : "Locked Q&A", dest: isZh ? "Studio 交付工坊" : "Studio", out: isZh ? "简报 / 同业对比表" : "Cited Briefs" },
                { name: isZh ? "中英 & 数字习惯" : "EN/ZH & Units", dest: isZh ? "万/亿 ↔ K/M/B/T" : "K/M/B/T Sync", out: isZh ? "全站无损跟随" : "Lossless Sync" },
              ].map((item) => (
                <div
                  key={item.name}
                  className="grid grid-cols-3 border-t border-gray-100 px-4 py-2.5 text-xs text-gray-800"
                >
                  <span className="font-medium">{item.name}</span>
                  <span className="text-gray-500">{item.dest}</span>
                  <span className="text-right font-mono text-emerald-700">{item.out}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Feature 4: Personal-Agent Sandbox & Watch */}
        <div className="grid items-center gap-12 md:grid-cols-2 lg:gap-16">
          <div className="order-2 rounded-3xl border border-gray-200 bg-gray-950 p-6 text-white shadow-xl md:order-1">
            <div className="mb-4 flex items-center justify-between text-xs text-gray-400">
              <span>{isZh ? "Personal-Agent · 隔离 Python 沙箱与定时盯盘" : "Personal-Agent · Isolated Python Sandbox"}</span>
              <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 font-medium text-emerald-300">
                {isZh ? "十余秒–分钟级" : "Event-Driven"}
              </span>
            </div>
            <div className="space-y-3">
              <div className="rounded-2xl border border-emerald-400/25 bg-emerald-500/10 p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-emerald-200">
                  <span>{isZh ? "[异动阈值触发] 自动派发定量复核" : "[Alert Triggered] Auto Sandbox Run"}</span>
                  <span>{isZh ? "Python 隔离环境" : "Isolated Sandbox"}</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-gray-200">
                  {isZh
                    ? "配置的股价波动率 / 回撤监控阈值及早晚报触发后，自动在隔离 Python 环境跑真实日线数据脚本，直接验证指标而非靠大模型语言估计。"
                    : "Threshold alerts and morning/evening digests dispatch scripts in isolated Python on real historical bars rather than text estimation."}
                </p>
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-4 py-3 font-mono text-xs text-gray-300">
                <span>metrics.json · market.csv · analyze.py</span>
                <span className="text-emerald-400">{isZh ? "原表与代码可下载" : "Downloadable"}</span>
              </div>
            </div>
          </div>

          <div className="order-1 space-y-5 md:order-2">
            <div className="flex items-center gap-3.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <BellRing className="h-5 w-5" />
              </div>
              <h3 className="text-2xl font-medium text-gray-950">
                {isZh ? "Personal-Agent：定时盯盘派发 + 沙箱真跑数出表" : "Personal-Agent: Scheduled alerts & real Python scripts"}
              </h3>
            </div>
            <p className="text-base leading-relaxed text-gray-600 md:text-lg">
              {isZh
                ? "在工作台直接配置价格/异动阈值与早晚报，触发后自动向沙箱助理派发分析任务；回撤、波动率等定量计算全部在隔离 Python 环境中跑完，产出可点击下载的原表与脚本代码。"
                : "Set price thresholds or digests; triggered events dispatch isolated Python scripts for drawdown/volatility calculations and yield downloadable CSV tables and scripts."}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
