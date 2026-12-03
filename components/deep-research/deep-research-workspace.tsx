"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Bell, Bookmark, BookOpen, BookOpenText, CheckCircle2, Clock, History, StopCircle } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { ProductNav } from "@/components/product-nav";
import { SaveKnowledgeModal, type KnowledgeSeedDraft } from "@/components/studio/save-knowledge-modal";
import { HandoffMonitorsModal, type MonitorHandoffSource } from "@/components/studio/handoff-monitors-modal";
import { useDeepResearch } from "@/hooks/use-deep-research";
import { EmptyState } from "./EmptyState";
import { ReportView } from "./ReportView";
import { ResearchOnboardingTour } from "./research-onboarding-tour";
import { ResearchTimeline } from "./ResearchTimeline";
import { SearchHeader } from "./SearchHeader";

export function DeepResearchWorkspace({
  initialQuery,
  initialSymbol,
  autoRun = false,
  botId,
  initialTaskId,
}: {
  initialQuery?: string;
  initialSymbol?: string;
  autoRun?: boolean;
  botId?: string;
  initialTaskId?: string;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const {
    taskId,
    history,
    query,
    status,
    timeline,
    plan,
    crossVerification,
    sourcesMap,
    sourceList,
    reportMarkdown,
    reportThinking,
    followUps,
    isSynthesizing,
    meta,
    errorMessage,
    startResearch,
    stopResearch,
    reset,
    selectTask,
    deleteTask,
  } = useDeepResearch(initialTaskId);

  const [selectedSymbols, setSelectedSymbols] = useState<string[]>(() =>
    initialSymbol?.trim() ? [initialSymbol.trim()] : [],
  );
  const [portfolioNote, setPortfolioNote] = useState("");
  const [timelineExpanded, setTimelineExpanded] = useState(true);
  const [saveDraft, setSaveDraft] = useState<KnowledgeSeedDraft | null>(null);
  const [handoffSource, setHandoffSource] = useState<MonitorHandoffSource | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [showTour, setShowTour] = useState(false);
  const [elapsedRunningSec, setElapsedRunningSec] = useState(0);
  const autoStartedRef = useRef(false);

  useEffect(() => {
    if (status !== "running") {
      setElapsedRunningSec(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedRunningSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  const formatElapsed = (sec: number) =>
    isEn
      ? sec >= 60
        ? `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, "0")}s`
        : `${sec}s`
      : sec >= 60
        ? `${Math.floor(sec / 60)}分${String(sec % 60).padStart(2, "0")}秒`
        : `${sec}秒`;

  const runWithWatchlist = useCallback(
    (nextQuery: string) => {
      void startResearch(nextQuery, {
        watchlistSymbols: selectedSymbols,
        portfolioNote,
      });
    },
    [startResearch, selectedSymbols, portfolioNote],
  );

  const handleDispatchToAgent = useCallback(
    (role: "sentinel" | "researcher", prompt: string) => {
      router.push(`/agent?role=${encodeURIComponent(role)}&q=${encodeURIComponent(prompt)}${isEn ? "&lang=en" : ""}`);
    },
    [router, isEn],
  );

  const handleAskInChat = useCallback(
    (followUpQuestion?: string) => {
      const sym = (initialSymbol || selectedSymbols[0] || "").trim();
      if (typeof window !== "undefined") {
        try {
          window.sessionStorage.setItem(
            "findesk:chat:research-handoff:v1",
            JSON.stringify({
              researchQuery: query,
              summary: (reportMarkdown || plan?.goal || "").replace(/\s+/g, " ").slice(0, 1200),
              symbol: sym,
              followUp: (followUpQuestion || "").trim(),
              createdAt: new Date().toISOString(),
            }),
          );
        } catch {
          /* sessionStorage optional */
        }
      }
      const params = new URLSearchParams({ from: "research" });
      if (sym) params.set("symbol", sym);
      if (isEn) params.set("lang", "en");
      router.push(`/chat?${params.toString()}`);
    },
    [initialSymbol, selectedSymbols, query, reportMarkdown, plan?.goal, isEn, router],
  );

  useEffect(() => {
    if (status === "running" && timeline.length <= 1) {
      setTimelineExpanded(true);
    }
  }, [status, timeline.length]);

  useEffect(() => {
    if (!autoRun || !initialQuery?.trim() || autoStartedRef.current) return;
    autoStartedRef.current = true;
    runWithWatchlist(initialQuery.trim());
  }, [autoRun, initialQuery, runWithWatchlist]);

  const handleOpenSaveModal = () => {
    setSaveDraft({
      title: query ? `${query.slice(0, 56)} · 深度研报` : "深度研报纪要",
      kind: "deep_research",
      content: reportMarkdown,
      summary: plan?.goal || reportMarkdown.replace(/\s+/g, " ").slice(0, 160),
      symbol: initialSymbol || "",
      tags: ["深度研报", "Deep Research"],
      source_refs: sourceList.slice(0, 20).map((src) => ({
        n: src.id,
        title: src.title || src.url,
        source: src.site_name || "",
        url: src.url,
      })),
    });
  };

  const handleOpenMonitorHandoff = () => {
    setHandoffSource({
      title: query ? `${query.slice(0, 56)} · 深度研报跟踪` : "深度研报盯盘规则",
      content: reportMarkdown,
      symbol: initialSymbol || undefined,
      format: "deep_research",
    });
  };

  const toolbarExtraActions =
    reportMarkdown && !isSynthesizing ? (
      <>
        <button
          type="button"
          onClick={() => handleAskInChat()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
        >
          {isEn ? "Follow up in Chat →" : "去 Chat 追问 →"}
        </button>
        <button
          type="button"
          onClick={handleOpenSaveModal}
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
        >
          <Bookmark className="h-3.5 w-3.5" />
          {isEn
            ? `Save to Notes${botId ? " (Linked Role)" : ""}`
            : `存入知识库${botId ? "（绑定当前助手）" : ""}`}
        </button>
        <button
          type="button"
          onClick={handleOpenMonitorHandoff}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
        >
          <Bell className="h-3.5 w-3.5" />
          {isEn ? "Create Watch Alert" : "转设定时盯盘"}
        </button>
      </>
    ) : null;

  return (
    <div className="min-h-full bg-transparent text-slate-900">
      <ProductNav
        active="research"
        chatHref={initialSymbol ? `/chat?symbol=${encodeURIComponent(initialSymbol)}${isEn ? "&lang=en" : ""}` : isEn ? "/chat?lang=en" : "/chat"}
        deskHref={initialSymbol ? `/chat/desk?symbol=${encodeURIComponent(initialSymbol)}${isEn ? "&lang=en" : ""}` : isEn ? "/chat/desk?lang=en" : "/chat/desk"}
        agentHref={botId ? `/agent?bot=${encodeURIComponent(botId)}${isEn ? "&lang=en" : ""}` : isEn ? "/agent?lang=en" : "/agent"}
        subtitle={isEn ? "Deep Research · Autonomous Agent" : "Deep Research · 自主研报智能体"}
        rightSlot={
          <button
            type="button"
            onClick={() => {
              if (status !== "idle") reset();
              setShowTour(true);
            }}
            title={isEn ? "Open Deep Research onboarding tour" : "查看深度研报新手引导"}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-600 shadow-sm transition hover:border-amber-200 hover:bg-amber-50/70 hover:text-amber-800"
          >
            {isEn ? "Guide" : "新手引导"}
          </button>
        }
      />

      {status === "idle" ? (
        <EmptyState
          defaultQuery={initialQuery || ""}
          selectedSymbols={selectedSymbols}
          onChangeSymbols={setSelectedSymbols}
          portfolioNote={portfolioNote}
          onChangeNote={setPortfolioNote}
          onSubmit={runWithWatchlist}
          history={history}
          onSelectTask={selectTask}
          onDeleteTask={deleteTask}
        />
      ) : (
        <>
          <SearchHeader
            query={query}
            status={status}
            onSubmit={runWithWatchlist}
            onStop={stopResearch}
            onReset={reset}
          />

          <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-8">
            {actionNotice && (
              <div className="mb-4 flex items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  {actionNotice}
                </span>
                <button
                  type="button"
                  onClick={() => setActionNotice(null)}
                  className="text-emerald-700 underline"
                >
                  {isEn ? "Dismiss" : "关闭"}
                </button>
              </div>
            )}

            <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200/80 bg-white/85 px-4 py-2.5 text-xs text-slate-600 shadow-soft">
              <span className="inline-flex items-center gap-2">
                <BookOpenText className="h-4 w-4 text-amber-600" />
                <span>
                  {isEn ? (
                    <>
                      <strong className="text-slate-900">Deep Research Pipeline</strong>: Plan → Multi-source extraction → Cross-verification & confidence matrix → Cited long-form report.
                    </>
                  ) : (
                    <>
                      <strong className="text-slate-900">Deep Research 自主研报流程</strong>：研报规划 → 多家研报观点抽取 → 交叉验证与分歧置信度矩阵 → 溯源长文与自选解读。
                    </>
                  )}
                </span>
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {status === "running" && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800">
                    <Clock className="h-3 w-3 text-amber-600" />
                    {isEn
                      ? `Est. ~3–5m · Stop anytime (Elapsed ${formatElapsed(elapsedRunningSec)})`
                      : `预计耗时约 3–5 分钟 · 可随时中断（已耗时 ${formatElapsed(elapsedRunningSec)}）`}
                  </span>
                )}
                {selectedSymbols.length > 0 && (
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-indigo-700">
                    {isEn ? `Linked symbols: ${selectedSymbols.join(", ")}` : `已关联自选/持仓：${selectedSymbols.join("、")}`}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[260px_minmax(0,1fr)]">
              <aside className="hidden xl:block">
                <div className="sticky top-6 space-y-4">
                  {plan && (
                    <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-soft">
                      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                        <BookOpen className="h-3.5 w-3.5 text-amber-600" />
                        {isEn ? "Research Outline" : "研报大纲"}
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-slate-600">{plan.goal}</p>
                      <ul className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
                        {plan.outline.map((item, idx) => (
                          <li
                            key={item}
                            className="flex items-start gap-2 text-xs leading-snug text-slate-700"
                          >
                            <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-amber-50 text-[10px] font-semibold text-amber-800">
                              {idx + 1}
                            </span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-soft">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      {isEn ? "Run Overview" : "研报执行概览"}
                    </div>
                    <div className="mt-3 space-y-2.5 text-xs text-slate-600">
                      <div className="flex items-center justify-between">
                        <span>{isEn ? "Status" : "状态"}</span>
                        <span className="font-medium text-slate-900">
                          {status === "running"
                            ? (isEn ? "Running" : "撰写中")
                            : status === "completed"
                              ? (isEn ? "Completed" : "已完成")
                              : status === "aborted"
                                ? (isEn ? "Paused / Saved" : "已中止")
                                : (isEn ? "Failed" : "异常")}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>{isEn ? "Sources" : "已采集来源"}</span>
                        <span className="font-semibold text-amber-600">{sourceList.length} {isEn ? "" : "篇"}</span>
                      </div>
                      {status === "running" && (
                        <div className="flex items-center justify-between gap-2 text-amber-800">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5 text-amber-600" />
                            {isEn ? "Est. Time" : "预计耗时"}
                          </span>
                          <span className="font-medium">
                            {isEn ? `~3–5m (${elapsedRunningSec}s)` : `约 3–5 分钟（${formatElapsed(elapsedRunningSec)}）`}
                          </span>
                        </div>
                      )}
                      {meta && (
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5 text-slate-400" />
                            {isEn ? "Duration" : "总耗时"}
                          </span>
                          <span className="font-medium text-slate-900">{meta.elapsedSeconds}s</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {history.length > 0 && (
                    <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-soft">
                      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                        <History className="h-3.5 w-3.5 text-amber-600" />
                        {isEn ? "My Reports" : "历史研报"}
                      </div>
                      <div className="mt-2.5 grid gap-1.5">
                        {history.slice(0, 8).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => selectTask(item.id)}
                            className={`w-full rounded-xl border px-2.5 py-2 text-left text-xs transition ${
                              item.id === taskId
                                ? "border-amber-300 bg-amber-50/70 font-semibold text-amber-950"
                                : "border-slate-200/70 bg-slate-50/60 text-slate-700 hover:border-amber-200"
                            }`}
                          >
                            <div className="truncate">{item.query}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </aside>

              <div className="min-w-0 space-y-5">
                {errorMessage && (
                  <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                    <div>
                      <div className="font-semibold">{isEn ? "Deep Research Failed" : "深度研报请求失败"}</div>
                      <p className="mt-0.5 text-xs leading-relaxed text-rose-700">{errorMessage}</p>
                    </div>
                  </div>
                )}

                {status === "aborted" && (
                  <div className="flex items-center gap-2.5 rounded-2xl border border-slate-300 bg-slate-100 px-5 py-3 text-xs font-medium text-slate-700">
                    <StopCircle className="h-4 w-4 shrink-0 text-slate-500" />
                    {isEn
                      ? "Deep Research stopped manually; collected sources and partial report have been preserved."
                      : "已手动中止本次深度研报，已获取的来源与部分报告内容已为你保留。"}
                  </div>
                )}

                {status === "completed" && meta && (
                  <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-200/80 bg-emerald-50/70 px-5 py-3 text-xs font-medium text-emerald-800 xl:hidden">
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      {isEn
                        ? `Completed · ${meta.totalSources} cited sources`
                        : `研报完成 · 引用 ${meta.totalSources} 篇来源`}
                    </span>
                    <span>{isEn ? `${meta.elapsedSeconds}s` : `耗时 ${meta.elapsedSeconds}s`}</span>
                  </div>
                )}

                <ResearchTimeline
                  timeline={timeline}
                  status={status}
                  sourceCount={sourceList.length}
                  isExpanded={timelineExpanded}
                  onToggle={() => setTimelineExpanded((prev) => !prev)}
                />

                <ReportView
                  query={query}
                  markdown={reportMarkdown}
                  reportThinking={reportThinking}
                  isSynthesizing={isSynthesizing}
                  crossVerification={crossVerification}
                  sourcesMap={sourcesMap}
                  sourceList={sourceList}
                  meta={meta}
                  followUps={followUps}
                  isRunning={status === "running"}
                  extraActions={toolbarExtraActions}
                  onFollowUpClick={runWithWatchlist}
                  onAskInChat={handleAskInChat}
                  onDispatchToAgent={handleDispatchToAgent}
                />
              </div>
            </div>
          </main>
        </>
      )}

      {saveDraft && (
        <SaveKnowledgeModal
          draft={saveDraft}
          sourceQuery={query}
          sourceAnswer={reportMarkdown}
          onSaved={(item) => setActionNotice(`已将深度研报《${item.title}》存入 Personal-Agent 知识库`)}
          onClose={() => setSaveDraft(null)}
        />
      )}

      {handoffSource && (
        <HandoffMonitorsModal
          source={handoffSource}
          onCreated={(count) => setActionNotice(`已根据深度研报激活 ${count} 条后台定时盯盘规则`)}
          onClose={() => setHandoffSource(null)}
        />
      )}

      <ResearchOnboardingTour
        ready={status === "idle" && !autoRun}
        forceOpen={showTour && status === "idle"}
        onClose={() => setShowTour(false)}
      />
    </div>
  );
}
