"use client";

import { FormEvent, useRef, useState } from "react";
import { ArrowRight, BookOpenText, CheckCircle2, ChevronDown, Clock, History, RotateCcw, Search, Sparkles, Trash2 } from "lucide-react";
import { motion } from "framer-motion";
import { useLanguage } from "@/components/language-provider";
import type { StoredResearchTask } from "@/lib/deep-research-storage";
import { WatchlistSelectorBar } from "./WatchlistSelectorBar";

interface EmptyStateProps {
  defaultQuery?: string;
  selectedSymbols: string[];
  onChangeSymbols: (next: string[]) => void;
  portfolioNote: string;
  onChangeNote: (next: string) => void;
  onSubmit: (query: string) => void;
  history?: StoredResearchTask[];
  onSelectTask?: (taskId: string) => void;
  onDeleteTask?: (taskId: string) => void;
}

const EXAMPLE_PROMPTS_ZH = [
  {
    tag: "个股深研",
    title: "腾讯控股（00700.HK）最新估值、回购节奏与 AI 商业化兑现度深度研报",
  },
  {
    tag: "产业周期",
    title: "2026 年全球固态电池量产时间表、核心技术路线与中游材料竞争格局深度研报",
  },
  {
    tag: "美股龙头",
    title: "英伟达（US.NVDA）Blackwell 出货节奏、毛利率趋势与国产算力替代冲击深度研报",
  },
  {
    tag: "行业对比",
    title: "中美企业级 AI Agent 商业化 ARR 进展与盈利拐点对比研究报告",
  },
];

const EXAMPLE_PROMPTS_EN = [
  {
    tag: "Equity Deep Dive",
    title: "Tencent (00700.HK) latest valuation multiples, buyback pace, and AI monetization report",
  },
  {
    tag: "Industry Cycle",
    title: "2026 global solid-state battery mass-production timeline, tech routes, and supply chain competition",
  },
  {
    tag: "US Tech Leader",
    title: "NVIDIA (US.NVDA) Blackwell shipment cadence, gross margin trajectory, and competitive moat",
  },
  {
    tag: "Sector Compare",
    title: "US vs. China enterprise AI Agent commercialization ARR progress and profitability inflection",
  },
];

const WORKFLOW_STEPS_ZH = [
  { num: "01", label: "拟定研报大纲" },
  { num: "02", label: "多家研报观点抽取" },
  { num: "03", label: "交叉验证 · 分歧与置信度" },
  { num: "04", label: "溯源长文与自选解读" },
];

const WORKFLOW_STEPS_EN = [
  { num: "01", label: "Research Plan" },
  { num: "02", label: "Multi-Source Extraction" },
  { num: "03", label: "Cross-Verification" },
  { num: "04", label: "Cited Report & Portfolio Impact" },
];

const DIAGRAM_STAGES = [
  {
    x: 24,
    num: "01",
    title: "拟定研究计划",
    lines: ["• 拆解核心课题与边界", "• 自动生成结构化大纲", "• 规划多家研报检索词"],
  },
  {
    x: 236,
    num: "02",
    title: "观点与证据抽取",
    lines: ["• 并发检索财报与研报", "• 提取各机构立场与依据", "• 识别缺口自动补充追搜"],
  },
  {
    x: 448,
    num: "03",
    title: "交叉验证与分歧",
    lines: ["• 比对多空分歧与关键假设", "• 权威度+信源数双校验", "• 映射关联持仓/自选影响"],
  },
  {
    x: 660,
    num: "04",
    title: "溯源长文与盯盘",
    lines: ["• 呈现分歧与置信度矩阵", "• 逐句绑定 [id] 原文出处", "• 一键派发 Agent 盯盘"],
  },
];

export function EmptyState({
  defaultQuery = "",
  selectedSymbols,
  onChangeSymbols,
  portfolioNote,
  onChangeNote,
  onSubmit,
  history = [],
  onSelectTask,
  onDeleteTask,
}: EmptyStateProps) {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [input, setInput] = useState(defaultQuery);
  const [inputError, setInputError] = useState<string | null>(null);
  const [showPipeline, setShowPipeline] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const examplePrompts = isEn ? EXAMPLE_PROMPTS_EN : EXAMPLE_PROMPTS_ZH;
  const workflowSteps = isEn ? WORKFLOW_STEPS_EN : WORKFLOW_STEPS_ZH;

  const completedTasks = history.filter((t) => t.status === "completed");
  const latestCompleted = completedTasks[0] ?? null;
  const remainingHistory = history
    .filter((t) => t.id !== latestCompleted?.id)
    .sort((a, b) => {
      const rank = (s: StoredResearchTask["status"]) =>
        s === "completed" ? 0 : s === "running" ? 1 : s === "aborted" ? 2 : 3;
      return rank(a.status) - rank(b.status);
    });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim()) {
      setInputError(isEn ? "Please enter a research topic before starting." : "请输入研究课题（如公司名或行业主题）");
      inputRef.current?.focus();
      return;
    }
    setInputError(null);
    onSubmit(input.trim());
  };

  return (
    <div className="relative mx-auto flex w-full max-w-5xl flex-col items-center px-5 py-7 sm:py-9">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,_rgba(245,158,11,0.13),transparent_56%),radial-gradient(ellipse_at_bottom_right,_rgba(251,191,36,0.09),transparent_50%)]" />

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: "easeOut" }}
        className="w-full max-w-4xl text-center"
      >
        <div
          data-research-tour="badge"
          className="mb-3 inline-flex items-center gap-2 rounded-full border border-amber-200/90 bg-amber-50/90 px-3.5 py-1 text-xs font-semibold text-amber-800 shadow-sm"
        >
          <BookOpenText className="h-3.5 w-3.5 text-amber-600" />
          {isEn ? "Deep Research · Autonomous Research Agent" : "Deep Research · 自主研报智能体"}
        </div>

        <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
          FinDesk <span className="text-amber-600">{isEn ? "Deep Research" : "深度研报"}</span>
        </h1>
        <p className="mx-auto mt-2.5 max-w-2xl text-sm leading-relaxed text-slate-600 sm:text-base">
          {isEn
            ? "Submit a complex investment question. FinDesk drafts a research plan, searches primary filings and reports across rounds, cross-verifies sources, and delivers a cited long-form report."
            : "抛出一个复杂投研命题，AI 将先拟定研究计划，再自主查阅数十篇一手财报与全网资料、反思追问补漏，数分钟内交付结构严谨、句句可溯源的长文研报。"}
        </p>

        <form onSubmit={handleSubmit} data-research-tour="search-form" className="relative mx-auto mt-5 max-w-3xl">
          <div className={`relative flex items-center rounded-2xl border-1.5 bg-white p-2 shadow-elevated transition focus-within:ring-4 ${inputError ? "border-rose-300 focus-within:border-rose-400 focus-within:ring-rose-100/80" : "border-slate-300/90 focus-within:border-amber-400 focus-within:ring-amber-100/80"}`}>
            <Search className="ml-3 h-5 w-5 shrink-0 text-slate-400" />
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (inputError && e.target.value.trim()) setInputError(null);
              }}
              placeholder={isEn ? "Commission a deep research topic, e.g. NVIDIA Blackwell supply & margins..." : "委托一项专题研究，如「英伟达 Blackwell 产能与竞争格局分析」..."}
              className="w-full border-0 bg-transparent px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 outline-none focus:outline-none focus:ring-0"
              autoFocus
            />
            <button
              type="submit"
              data-empty={!input.trim() ? "true" : undefined}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border-0 bg-amber-600 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-amber-700"
            >
              {isEn ? "Start Research" : "启动深度研报"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
          {inputError && (
            <div role="alert" className="mt-2 text-xs font-medium text-rose-600">
              {inputError}
            </div>
          )}
          <div className="mx-auto mt-2.5 flex items-center justify-center gap-1.5 text-xs text-slate-500">
            <Clock className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              {isEn
                ? "Deep Research takes ~3–5 minutes (multi-round search + cross-verification); you can stop anytime."
                : "深度研报预计耗时约 3–5 分钟（多轮检索 + 交叉验证），生成过程中可随时停止中断。"}
            </span>
          </div>
        </form>

        {latestCompleted && onSelectTask && (
          <div className="mx-auto mt-5 max-w-3xl rounded-2xl border border-slate-200/90 border-l-4 border-l-emerald-500 bg-white p-4 text-left shadow-soft">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                    <CheckCircle2 className="h-3 w-3" />
                    {isEn ? "Latest Report" : "最新完成研报"}
                  </span>
                  <span className="text-[11.5px] text-slate-500">
                    {Object.keys(latestCompleted.sourcesMap || {}).length} {isEn ? "sources" : "篇来源"}
                    {latestCompleted.meta?.elapsedSeconds ? ` · ${latestCompleted.meta.elapsedSeconds}s` : ""}
                  </span>
                </div>
                <h2
                  title={latestCompleted.query}
                  className="line-clamp-2 text-sm font-semibold leading-snug text-slate-900 sm:text-base"
                >
                  {latestCompleted.query}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onSelectTask(latestCompleted.id)}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100"
              >
                {isEn ? "Open Report →" : "查看最新研报 →"}
              </button>
            </div>
          </div>
        )}

        {remainingHistory.length > 0 && onSelectTask && (
          <div className="mx-auto mt-4 max-w-3xl rounded-2xl border border-slate-200/90 bg-white/90 p-3.5 text-left shadow-soft">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <History className="h-3.5 w-3.5 text-amber-600" />
                {isEn ? `Saved Reports (${remainingHistory.length})` : `历史研报记录（${remainingHistory.length}）`}
              </span>
              <span className="text-[11px] font-normal text-slate-400">
                {isEn ? "Click to open or retry" : "点击查看或重试失败任务"}
              </span>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {remainingHistory.slice(0, 6).map((task) => {
                const isError = task.status === "error";
                const statusBadge =
                  task.status === "completed"
                    ? { label: isEn ? "Completed" : "已完成", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" }
                    : task.status === "aborted"
                      ? { label: isEn ? "Partial" : "已保留进度", cls: "border-amber-200 bg-amber-50 text-amber-800" }
                      : isError
                        ? { label: isEn ? "Failed" : "生成异常", cls: "border-rose-200 bg-rose-50 text-rose-700" }
                        : { label: isEn ? "Running" : "进行中", cls: "border-amber-200 bg-amber-50 text-amber-800" };
                return (
                  <div
                    key={task.id}
                    className={`flex items-start justify-between gap-2 rounded-xl border p-3 transition ${
                      isError
                        ? "border-rose-200/80 bg-rose-50/40 hover:border-rose-300"
                        : "border-slate-200/80 bg-slate-50/70 hover:border-amber-200 hover:bg-amber-50/40"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectTask(task.id)}
                      className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left"
                    >
                      <div
                        title={task.query}
                        className="line-clamp-2 text-xs font-semibold leading-snug text-slate-800"
                      >
                        {task.query}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${statusBadge.cls}`}>
                          {statusBadge.label}
                        </span>
                        <span>
                          {Object.keys(task.sourcesMap || {}).length} {isEn ? "sources" : "篇来源"}
                        </span>
                      </div>
                      {isError && (
                        <div
                          title={task.errorMessage || ""}
                          className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-rose-700/90"
                        >
                          {task.errorMessage || (isEn ? "Upstream search or stream interrupted; click Retry." : "上游检索或流式连接中断，可点击右侧重试。")}
                        </div>
                      )}
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      {isError && (
                        <button
                          type="button"
                          onClick={() => onSubmit(task.query)}
                          title={isEn ? "Retry this research topic" : "重新生成该研报"}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>{isEn ? "Retry" : "重试"}</span>
                        </button>
                      )}
                      {onDeleteTask && (
                        <button
                          type="button"
                          aria-label={isEn ? `Delete report ${task.query}` : `删除研报 ${task.query}`}
                          onClick={() => onDeleteTask(task.id)}
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <WatchlistSelectorBar
          selectedSymbols={selectedSymbols}
          onChangeSymbols={onChangeSymbols}
          portfolioNote={portfolioNote}
          onChangeNote={onChangeNote}
        />

        <div
          data-research-tour="examples"
          className="mx-auto mt-6 grid max-w-3xl grid-cols-1 gap-3 text-left sm:grid-cols-2"
        >
          {examplePrompts.map((item, idx) => (
            <motion.button
              key={item.title}
              type="button"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.06 + idx * 0.04, duration: 0.3 }}
              onClick={() => onSubmit(item.title)}
              className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200/90 bg-white/85 p-4 shadow-soft transition hover:-translate-y-0.5 hover:border-amber-200 hover:bg-white hover:shadow-md"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 group-hover:bg-amber-50 group-hover:text-amber-800">
                  {item.tag}
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-amber-600" />
              </div>
              <p className="text-sm font-medium leading-snug text-slate-800 group-hover:text-slate-950">
                {item.title}
              </p>
            </motion.button>
          ))}
        </div>

        <div className="mx-auto mt-6 max-w-3xl">
          <button
            type="button"
            data-research-tour="pipeline-toggle"
            aria-expanded={showPipeline}
            onClick={() => setShowPipeline((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/85 px-4 py-1.5 text-xs font-medium text-slate-600 shadow-sm transition hover:border-amber-200 hover:text-amber-800"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-500" />
            <span>
              {isEn
                ? "How does Deep Research work? View 4-stage pipeline"
                : "自主深度研报是如何工作的？展开 4 阶段流程图解"}
            </span>
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showPipeline ? "rotate-180" : ""}`} />
          </button>

          {showPipeline && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, ease: "easeOut" }}
              className="mt-4 overflow-hidden rounded-2xl border border-amber-200/90 bg-white/95 p-4 text-left shadow-soft"
            >
              <div className="mb-3 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-600">
                {workflowSteps.map((st, idx) => (
                  <div key={st.num} className="inline-flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200/80 bg-amber-50/70 px-2.5 py-1 font-medium text-slate-700">
                      <span className="font-mono text-[10.5px] font-bold text-amber-600">{st.num}</span>
                      <span>{st.label}</span>
                    </span>
                    {idx < workflowSteps.length - 1 && (
                      <ArrowRight className="h-3 w-3 text-amber-400" aria-hidden="true" />
                    )}
                  </div>
                ))}
              </div>
              <svg
                viewBox="0 0 880 332"
                className="h-auto w-full"
                role="img"
                aria-label="自主深度研报工作原理图解"
                style={{ fontFamily: '"Inter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif' }}
              >
                <defs>
                  <marker id="dr-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#d97706" />
                  </marker>
                  <linearGradient id="dr-stage-tint" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#fffbeb" stopOpacity="0.95" />
                    <stop offset="100%" stopColor="#ffffff" stopOpacity="0.98" />
                  </linearGradient>
                </defs>

                <rect x="0" y="0" width="880" height="332" rx="16" fill="#f8fafc" />

                {/* Top title row */}
                <text x="24" y="34" fontSize="14" fontWeight="700" fill="#0f172a">
                  FinDesk 自主深度研报 · 四阶段闭环工作流
                </text>
                <rect x="642" y="15" width="214" height="26" rx="13" fill="#fffbeb" stroke="#fde68a" />
                <text x="749" y="32" fontSize="11" fontWeight="600" fill="#b45309" textAnchor="middle">
                  预计 3–5 分钟 · 逐句可溯源
                </text>

                {/* Horizontal connectors between stages */}
                <line x1="216" y1="118" x2="231" y2="118" stroke="#d97706" strokeWidth="2" markerEnd="url(#dr-arrow)" />
                <line x1="428" y1="118" x2="443" y2="118" stroke="#d97706" strokeWidth="2" markerEnd="url(#dr-arrow)" />
                <line x1="640" y1="118" x2="655" y2="118" stroke="#d97706" strokeWidth="2" markerEnd="url(#dr-arrow)" />

                {/* Stage Cards */}
                {DIAGRAM_STAGES.map((st) => (
                  <g key={st.num}>
                    <rect
                      x={st.x}
                      y={58}
                      width={192}
                      height={120}
                      rx={14}
                      fill="url(#dr-stage-tint)"
                      stroke="#fcd34d"
                      strokeWidth="1.25"
                    />
                    <rect x={st.x + 14} y={72} width={28} height={20} rx={6} fill="#fef3c7" stroke="#fde68a" />
                    <text x={st.x + 28} y={86} fontSize="11" fontWeight="700" fill="#b45309" textAnchor="middle">
                      {st.num}
                    </text>
                    <text x={st.x + 50} y={86} fontSize="13.5" fontWeight="700" fill="#0f172a">
                      {st.title}
                    </text>
                    <line x1={st.x + 14} y1={102} x2={st.x + 178} y2={102} stroke="#fde68a" strokeOpacity="0.6" />
                    {st.lines.map((line, lIdx) => (
                      <text
                        key={line}
                        x={st.x + 14}
                        y={122 + lIdx * 20}
                        fontSize="11.5"
                        fill="#475569"
                      >
                        {line}
                      </text>
                    ))}
                  </g>
                ))}

                {/* Iterative Reflection Loop from Stage 03 back to Stage 02 */}
                <path
                  d="M 544 178 C 544 224, 332 224, 332 183"
                  fill="none"
                  stroke="#d97706"
                  strokeWidth="1.8"
                  strokeDasharray="5 4"
                  markerEnd="url(#dr-arrow)"
                />
                <rect x="292" y="201" width="292" height="24" rx="12" fill="#fffbeb" stroke="#fcd34d" />
                <text x="438" y="217" fontSize="11" fontWeight="600" fill="#b45309" textAnchor="middle">
                  信息不足时自动发起补充检索（最多 3 轮闭环）
                </text>

                {/* Vertical connector from Stage 04 down to delivery bar */}
                <line x1="756" y1="178" x2="756" y2="251" stroke="#d97706" strokeWidth="2" markerEnd="url(#dr-arrow)" />

                {/* Bottom Delivery & Action Bar */}
                <rect x="24" y="256" width="832" height="56" rx="14" fill="#ffffff" stroke="#e2e8f0" strokeWidth="1.25" />
                <text x="42" y="288" fontSize="12.5" fontWeight="700" fill="#0f172a">
                  交付产物与后续联动
                </text>

                <rect x="196" y="269" width="194" height="30" rx="15" fill="#fffbeb" stroke="#fde68a" />
                <text x="293" y="288" fontSize="11.5" fontWeight="600" fill="#b45309" textAnchor="middle">
                  逐句 [id] 原文直连核验
                </text>

                <rect x="404" y="269" width="234" height="30" rx="15" fill="#eef2ff" stroke="#c7d2fe" />
                <text x="521" y="288" fontSize="11.5" fontWeight="600" fill="#4338ca" textAnchor="middle">
                  一键存入 Personal-Agent 知识库
                </text>

                <rect x="652" y="269" width="188" height="30" rx="15" fill="#ecfdf5" stroke="#a7f3d0" />
                <text x="746" y="288" fontSize="11.5" fontWeight="600" fill="#047857" textAnchor="middle">
                  一键转设 7×24 定时盯盘
                </text>
              </svg>
            </motion.div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
