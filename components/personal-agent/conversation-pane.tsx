"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useLanguage } from "@/components/language-provider";
import { AgentAoraAvatar } from "@/components/aora/agent-aora-avatar";
import { SaveKnowledgeModal, type KnowledgeSeedDraft } from "@/components/studio/save-knowledge-modal";
import { mapTaskPhaseToAoraState, resolveBotAppearance } from "@/lib/aora/personas";
import { isTranscriptNearBottom, scrollTranscriptToBottom } from "@/lib/bot-transcript-scroll";
import {
  BotApiError,
  cancelTask,
  createTask,
  downloadSandboxFile,
  getTask,
  getTaskPlan,
  listMessages,
  listTasks,
  respondToTask,
  resumeTask,
  streamTaskEvents,
  type BotProfile,
  type BotSessionSummary,
} from "@/lib/financial-bot/client";
import { prepareAgentStudioHandoff } from "@/lib/financial-bot/studio-handoff";
import { applyTaskEvents, EMPTY_RUN, isTerminal, startRun, statusLabel, type RunState } from "@/lib/financial-bot/state";
import type { BotMessage, BotTask, KnowledgeItem, SandboxFile, TaskEvent, TaskPlan } from "@/lib/financial-bot/types";
import s from "./personal-agent.module.css";

const REMARK_PLUGINS = [remarkGfm];

const SANDBOX_TOOL_LABELS: Record<string, string> = {
  "sandbox:fetch_market_data": "拉取历史行情数据",
  "sandbox.fetch_market_data": "拉取历史行情数据",
  "sandbox:run_python": "运行 Python 量化脚本",
  "sandbox.run_python": "运行 Python 量化脚本",
  "sandbox:write_file": "保存沙箱分析文件",
  "sandbox.write_file": "保存沙箱分析文件",
  "sandbox:chart": "生成可视化走势图",
  "sandbox.chart": "生成可视化走势图",
};

function toolDisplayLabel(tool: string): string {
  return SANDBOX_TOOL_LABELS[tool] ?? tool;
}

function formatMsgTime(iso: string | undefined, isEn: boolean): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleTimeString(isEn ? "en-US" : "zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function matchSandboxArtifactToken(token: string, files?: SandboxFile[]): SandboxFile | undefined {
  if (!files?.length) return undefined;
  const clean = token.trim().replace(/^`+|`+$/g, "");
  if (!clean) return undefined;
  const lower = clean.toLowerCase();
  return files.find((f) => {
    const base = f.name.split("/").pop() || f.name;
    return f.name.toLowerCase() === lower || base.toLowerCase() === lower;
  });
}

const MarkdownBlock = memo(function MarkdownBlock({
  content,
  sandboxFiles,
  onDownloadFile,
}: {
  content: string;
  sandboxFiles?: SandboxFile[];
  onDownloadFile?: (file: SandboxFile) => void;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS}
      components={{
        code({ className, children, ...props }) {
          const text = String(children ?? "").trim();
          const matched = !className && onDownloadFile ? matchSandboxArtifactToken(text, sandboxFiles) : undefined;
          if (matched) {
            return (
              <button
                type="button"
                className={s.inlineFileChip}
                title={matched.is_image ? `查看 ${matched.name}` : `下载 ${matched.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onDownloadFile?.(matched);
                }}
              >
                <span>{text}</span>
                <span aria-hidden="true">↓</span>
              </button>
            );
          }
          return (
            <code className={className} {...props}>
              {children}
            </code>
          );
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
});

const TranscriptMessageItem = memo(function TranscriptMessageItem({
  msg,
  linkedTask,
  look,
  botId,
  botName,
  rolePreset,
  isLatest = false,
  isHistorical = false,
  taskPrompt,
  isCollapsed = false,
  onToggleCollapse,
  cardRef,
  onSaveDraft,
  onResume,
  onOpenSandboxTab,
  onSwitchToQuant,
  onNotice,
  onError,
}: {
  msg: BotMessage;
  linkedTask?: BotTask;
  look: ReturnType<typeof resolveBotAppearance>;
  botId: string;
  botName?: string;
  rolePreset?: string | null;
  isLatest?: boolean;
  isHistorical?: boolean;
  taskPrompt?: string;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  cardRef?: (el: HTMLDivElement | null) => void;
  onSaveDraft: (draft: KnowledgeSeedDraft) => void;
  onResume: (taskId: string) => void;
  onOpenSandboxTab: (task?: BotTask | null, fallbackTaskId?: string | null) => void;
  onSwitchToQuant?: (prefillText?: string) => void;
  onNotice?: (msg: string) => void;
  onError?: (msg: string) => void;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  if (msg.role === "user") {
    return (
      <div className={`${s.msgRow} ${s.msgRowUser}`}>
        <div className={s.userBubble}>{msg.content}</div>
      </div>
    );
  }

  if (msg.kind === "delegation") {
    return (
      <div className={s.delegationBanner}>
        <span className={s.badge} data-tone="indigo">{isEn ? "Dispatched from Chat-Bot" : "来自 Chat-Bot 自动委派"}</span>
        <span>{msg.content}</span>
      </div>
    );
  }

  if (msg.kind === "progress") {
    const stepState = (msg.metadata?.aora_state as Parameters<typeof AgentAoraAvatar>[0]["state"]) || "working";
    return (
      <div className={s.progressBubble}>
        <AgentAoraAvatar
          preset={look.castId}
          shape={look.shape}
          color={look.color}
          face={look.face}
          nose={look.nose}
          style={look.style}
          variant={look.variant}
          state={stepState}
          size={28}
          seed={botId}
          entryEffects={false}
        />
        <span>{msg.content}</span>
      </div>
    );
  }

  if (msg.kind === "confirmation") {
    const opts = Array.isArray(msg.metadata?.options)
      ? msg.metadata.options.map((o) => String(o)).filter(Boolean)
      : [];
    return (
      <div className={s.proactiveCard}>
        <span className={s.proactiveTag}>{isEn ? "Sandbox Paused · Confirmation Required" : "沙箱执行中 · 需要你的确认"}</span>
        <div className={s.markdownBody}>
          <MarkdownBlock content={msg.content} />
        </div>
        {opts.length > 0 && (
          <ol className={s.confirmHistoryOptions}>
            {opts.map((opt, idx) => (
              <li key={`${msg.id}-opt-${idx}`} className={s.confirmHistoryOption}>
                <span className={s.confirmHistoryIdx}>{idx + 1}</span>
                <span>{opt}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  }

  if (msg.kind === "proactive") {
    return (
      <div className={s.proactiveCard}>
        <span className={s.proactiveTag}>{isEn ? "Watch Alert" : "主动监控提醒"}</span>
        <div className={s.markdownBody}>
          <MarkdownBlock content={msg.content} />
        </div>
      </div>
    );
  }

  const meta = linkedTask?.result?.meta;
  const memoryCount = typeof meta?.memory_hits_count === "number" ? meta.memory_hits_count : 0;
  const knowledgeHits = asKnowledgeHits(meta);
  const sandboxFiles = asSandboxFiles(meta);
  const researchSteps = linkedTask?.result?.research_steps ?? [];
  const evidence = linkedTask?.result?.evidence ?? [];
  const dataGaps = linkedTask?.result?.data_gaps ?? [];
  const canResume = linkedTask && (linkedTask.status === "partial" || linkedTask.status === "failed");
  const statusTone =
    linkedTask?.status === "failed"
      ? "error"
      : linkedTask?.status === "partial" || linkedTask?.status === "waiting_user"
        ? "warn"
        : "done";
  const statusText = linkedTask
    ? statusLabel(linkedTask.status, isEn ? "en" : "zh", linkedTask.waiting_reason)
    : (isEn ? "Completed" : "已完成");
  const timeLabel = formatMsgTime(msg.created_at || linkedTask?.created_at, isEn);
  const artifactTaskId = linkedTask?.id || msg.task_id;
  const nonImageFiles = sandboxFiles.filter((f) => !f.is_image);

  const handleDownloadArtifact = (file: SandboxFile) => {
    if (file.is_image && file.download_url) {
      window.open(file.download_url, "_blank", "noopener,noreferrer");
      return;
    }
    if (!artifactTaskId) {
      onOpenSandboxTab(linkedTask ?? null, msg.task_id ?? null);
      return;
    }
    void downloadSandboxFile(artifactTaskId, file)
      .then((saved) => onNotice?.(isEn ? `Downloaded: ${saved}` : `已开始下载：${saved}`))
      .catch((err) =>
        onError?.(
          isEn
            ? `Download failed (${file.name}): ${err instanceof Error ? err.message : String(err)}`
            : `下载失败（${file.name}）：${err instanceof Error ? err.message : String(err)}`,
        ),
      );
  };

  const handleSendToStudio = () => {
    const url = prepareAgentStudioHandoff(
      {
        taskId: artifactTaskId || msg.id,
        title: (linkedTask?.query || msg.content).slice(0, 48),
        query: linkedTask?.query || taskPrompt || msg.content.slice(0, 60),
        answer: msg.content,
        symbol: linkedTask?.result?.identity?.stock_code || "",
        evidence,
        sandboxFiles,
      },
      isEn,
    );
    router.push(url);
  };

  return (
    <div className={s.msgRow}>
      <div
        ref={cardRef}
        className={s.assistantCard}
        data-latest={isLatest ? "true" : undefined}
        data-historical={isHistorical ? "true" : undefined}
      >
        <div className={s.assistantCardHead}>
          <div className={s.assistantCardHeadLeft}>
            {isLatest && (
              <span className={s.latestConclusionTag}>
                {isEn ? "Latest Conclusion" : "最新结论"}
              </span>
            )}
            <span className={s.assistantRoleName}>{botName || look.preset.name}</span>
            <span className={s.statusChip} data-tone={statusTone}>
              {statusText}
            </span>
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            {timeLabel && <span className={s.assistantTimeMeta}>{timeLabel}</span>}
            {isHistorical && msg.content.length > 360 && onToggleCollapse && (
              <button
                type="button"
                className={s.historyCollapseBtn}
                aria-expanded={!isCollapsed}
                onClick={onToggleCollapse}
              >
                {isCollapsed ? (isEn ? "Expand" : "展开") : (isEn ? "Collapse" : "收起")}
              </button>
            )}
          </div>
        </div>

        {isLatest && taskPrompt && (
          <div className={s.taskPromptLine} title={taskPrompt}>
            {isEn ? `Task: ${taskPrompt}` : `当前任务：${taskPrompt}`}
          </div>
        )}

        {isCollapsed ? (
          <div className={s.historyCardPreview}>
            {msg.content.replace(/[#*`>\n]+/g, " ").trim().slice(0, 180)}
          </div>
        ) : (
          <>
            {(memoryCount > 0 || knowledgeHits.length > 0 || linkedTask?.execution_mode === "sandbox") && (
              <div className={s.hitBadges}>
                {linkedTask?.execution_mode === "sandbox" && (
                  <span className={s.hitPill} data-tone="indigo">
                    {isEn ? "Sandbox Completed" : "隔离沙箱执行完成"}
                  </span>
                )}
                {memoryCount > 0 && (
                  <span className={s.hitPill}>
                    {isEn ? `Memory: ${memoryCount} notes` : `记忆召回：${memoryCount} 条长期偏好/观点`}
                  </span>
                )}
                {knowledgeHits.map((k, idx) => (
                  <span key={k.id || idx} className={s.hitPill}>
                    {isEn ? `Knowledge: ${k.title || "Note"}` : `知识库引用：《${k.title || "笔记"}》`}
                  </span>
                ))}
              </div>
            )}

            {sandboxFiles.some((f) => f.is_image) && (
              <div className={s.inlineChartStack}>
                {sandboxFiles
                  .filter((f) => f.is_image)
                  .map((img) => (
                    <div key={img.name} className={s.inlineChartWrap}>
                      <div className={s.inlineChartHead}>
                        <span>{isEn ? `Sandbox Chart · ${img.name}` : `沙箱量化走势图 · ${img.name}`}</span>
                        <a href={img.download_url} target="_blank" rel="noreferrer">
                          {isEn ? "Open full image ↗" : "查看原图 ↗"}
                        </a>
                      </div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={img.download_url}
                        alt={img.name}
                        style={{ display: "block", width: "100%", maxHeight: 340, objectFit: "contain" }}
                      />
                    </div>
                  ))}
              </div>
            )}

            <div className={s.markdownBody}>
              <MarkdownBlock
                content={msg.content}
                sandboxFiles={sandboxFiles}
                onDownloadFile={handleDownloadArtifact}
              />
            </div>

            {nonImageFiles.length > 0 && (
              <div className={s.inlineArtifactStrip} aria-label={isEn ? "Download sandbox files" : "沙箱产物文件快捷下载"}>
                <span className={s.inlineArtifactLabel}>{isEn ? "Files:" : "产物下载："}</span>
                {nonImageFiles.map((file) => (
                  <button
                    key={file.name}
                    type="button"
                    className={s.inlineFileChip}
                    title={isEn ? `Download ${file.name}` : `点击下载 ${file.name}`}
                    onClick={() => handleDownloadArtifact(file)}
                  >
                    <span>{file.name}</span>
                    <span aria-hidden="true">↓</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {researchSteps.length > 0 && (
          <details className={s.detailsBox}>
            <summary>{isEn ? `Execution Steps (${researchSteps.length})` : `执行步骤（${researchSteps.length} 步）`}</summary>
            <div className={s.stepList}>
              {researchSteps.map((st, idx) => (
                <div key={idx} className={s.stepRow}>
                  <span>{toolDisplayLabel(st.tool)}</span>
                  <span className={s.badge} data-tone={st.status === "completed" || st.status === "ok" ? "good" : "warn"}>
                    {st.status === "completed" || st.status === "ok" ? (isEn ? "Done" : "已完成") : st.status} · {st.evidence_count ?? 0} {isEn ? "refs" : "份依据"}
                  </span>
                </div>
              ))}
            </div>
          </details>
        )}

        {evidence.length > 0 && (
          <details className={s.detailsBox}>
            <summary>{isEn ? `Cited Sources (${evidence.length})` : `引用资料（${evidence.length} 份）`}</summary>
            <div className={s.evidenceGrid}>
              {evidence.map((ev, idx) => (
                <div key={ev.id || idx} className={s.evidenceCard}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                    {isSafeHttpUrl(ev.url) ? (
                      <a href={ev.url} target="_blank" rel="noreferrer">{ev.title || ev.source}</a>
                    ) : (
                      <strong>{ev.title || ev.source}</strong>
                    )}
                    <span>{ev.data_as_of || ev.source}</span>
                  </div>
                  {ev.excerpts?.[0]?.text && (
                    <div style={{ color: "var(--subtle)", marginTop: 3 }}>{ev.excerpts[0].text.slice(0, 180)}</div>
                  )}
                </div>
              ))}
            </div>
          </details>
        )}

        {dataGaps.length > 0 && (
          <details className={s.detailsBox}>
            <summary>{isEn ? `Data Gaps (${dataGaps.length})` : `缺失数据提示（${dataGaps.length} 项）`}</summary>
            <ul style={{ paddingLeft: 18, marginTop: 4 }}>
              {dataGaps.map((g, i) => <li key={i}>{g}</li>)}
            </ul>
          </details>
        )}

        <div className={s.msgFooter}>
          <span>{linkedTask ? statusLabel(linkedTask.status, isEn ? "en" : "zh", linkedTask.waiting_reason) : (isEn ? "Completed" : "已完成")}</span>
          <div className={s.railActions}>
            {canResume && linkedTask && (
              <button type="button" className={s.smallBtn} onClick={() => onResume(linkedTask.id)}>
                {isEn ? "Continue →" : "继续完成 →"}
              </button>
            )}
            {onSwitchToQuant &&
              rolePreset !== "quant" &&
              (linkedTask?.status === "failed" ||
                linkedTask?.status === "partial" ||
                /缺\s*close|部分完成|无法生成图表|未生成图表/.test(msg.content)) && (
                <button
                  type="button"
                  className={s.smallBtn}
                  onClick={() => onSwitchToQuant(linkedTask?.query)}
                >
                  {isEn ? "Retry with Quant Analyst →" : "换「量化分析师」重试 →"}
                </button>
              )}
            {sandboxFiles.length > 0 && (
              <button
                type="button"
                className={s.smallBtn}
                onClick={() => onOpenSandboxTab(linkedTask ?? null, msg.task_id ?? null)}
              >
                {isEn ? `Sandbox Files (${sandboxFiles.length})` : `查看沙箱产物 (${sandboxFiles.length})`}
              </button>
            )}
            <button
              type="button"
              className={s.smallBtn}
              data-active="true"
              onClick={handleSendToStudio}
            >
              {isEn ? "Send to Studio →" : "送到 Studio 加工 →"}
            </button>
            <button
              type="button"
              className={s.smallBtn}
              onClick={() =>
                onSaveDraft({
                  title: (linkedTask?.query || msg.content).slice(0, 60),
                  kind: "qa_note",
                  content: msg.content,
                  summary: msg.content.replace(/\s+/g, " ").slice(0, 140),
                  symbol: linkedTask?.result?.identity?.stock_code || "",
                  tags: ["Personal-Agent", "笔记沉淀"],
                  source_refs: evidence.slice(0, 8).map((ev, i) => ({
                    n: i + 1,
                    title: ev.title || ev.source,
                    url: ev.url || null,
                  })),
                })
              }
            >
              {isEn ? "+ Save to Notes" : "+ 保存到笔记"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `pa-${crypto.randomUUID()}`;
  }
  return `pa-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function asKnowledgeHits(meta?: Record<string, unknown>): Array<{ id?: string; title?: string; symbol?: string | null }> {
  const raw = meta?.knowledge_hits;
  return Array.isArray(raw) ? (raw as Array<{ id?: string; title?: string; symbol?: string | null }>) : [];
}

function asSandboxFiles(meta?: Record<string, unknown>): SandboxFile[] {
  const raw = meta?.sandbox_files;
  return Array.isArray(raw) ? (raw as SandboxFile[]) : [];
}

function isSafeHttpUrl(url?: string | null): url is string {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function ConversationPane({
  bot,
  session,
  sessions = [],
  activeSessionId,
  externalStreamTask,
  prefillPrompt,
  knowledgeItems = [],
  selectedKnowledgeIds = [],
  onToggleKnowledgeId,
  onClearKnowledgeIds,
  mobileHidden,
  onConsumePrefill,
  onAfterTurn,
  onActiveTaskChange,
  onNotice,
  onError,
  onOpenBotSettings,
  onOpenSandboxTab,
  onOpenKnowledgeTab,
  onSwitchToQuant,
  onSelectSession,
  onCreateSession,
  onPinSession,
  onRenameSession,
  onArchiveSession,
  onDeleteSession,
}: {
  bot: BotProfile | null;
  session: BotSessionSummary | null;
  sessions?: BotSessionSummary[];
  activeSessionId: string | null;
  externalStreamTask: BotTask | null;
  prefillPrompt: string | null;
  knowledgeItems?: KnowledgeItem[];
  selectedKnowledgeIds?: string[];
  onToggleKnowledgeId?: (id: string) => void;
  onClearKnowledgeIds?: () => void;
  mobileHidden: boolean;
  onConsumePrefill: () => void;
  onAfterTurn: () => Promise<void>;
  onActiveTaskChange: (task: BotTask | null, activity?: string | null) => void;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
  onOpenBotSettings?: () => void;
  onOpenSandboxTab: (task?: BotTask | null, fallbackTaskId?: string | null) => void;
  onOpenKnowledgeTab: () => void;
  onSwitchToQuant?: (prefillText?: string) => void;
  onSelectSession?: (sessionId: string) => void;
  onCreateSession?: () => void;
  onPinSession?: (session: BotSessionSummary) => void;
  onRenameSession?: (session: BotSessionSummary, nextTitle: string) => void;
  onArchiveSession?: (session: BotSessionSummary) => void;
  onDeleteSession?: (session: BotSessionSummary) => void;
}) {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [messages, setMessages] = useState<BotMessage[]>([]);
  const [tasksById, setTasksById] = useState<Record<string, BotTask>>({});
  const [plansByTaskId, setPlansByTaskId] = useState<Record<string, TaskPlan | null>>({});
  const [run, setRun] = useState<RunState>(EMPTY_RUN);
  const [executionMode, setExecutionMode] = useState<"sandbox" | "research">("sandbox");
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [replyDraft, setReplyDraft] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [pendingApproval, setPendingApproval] = useState<{ query: string; reason: string } | null>(null);
  const [saveModalDraft, setSaveModalDraft] = useState<KnowledgeSeedDraft | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [scopePickerOpen, setScopePickerOpen] = useState(false);
  const [showArchivedHistory, setShowArchivedHistory] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [collapsedHistoryIds, setCollapsedHistoryIds] = useState<Record<string, boolean>>({});
  const historyRef = useRef<HTMLDivElement | null>(null);
  const scopePickerRef = useRef<HTMLDivElement | null>(null);
  const latestCardRef = useRef<HTMLDivElement | null>(null);

  const selectedKnowledgeItems = useMemo(
    () => knowledgeItems.filter((it) => selectedKnowledgeIds.includes(it.id)),
    [knowledgeItems, selectedKnowledgeIds],
  );

  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const transcriptContentRef = useRef<HTMLDivElement | null>(null);
  const shouldFollowTranscriptRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const scrollRafRef = useRef<number | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const loadedSessionRef = useRef<string | null>(null);
  const pendingEventsRef = useRef<TaskEvent[]>([]);
  const eventsRafRef = useRef<number | null>(null);
  const lastActivityRef = useRef<string | null>(null);
  const stepRefreshInFlightRef = useRef(false);
  const lastStepRefreshAtRef = useRef(0);
  const onAfterTurnRef = useRef(onAfterTurn);
  const onActiveTaskChangeRef = useRef(onActiveTaskChange);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onAfterTurnRef.current = onAfterTurn;
    onActiveTaskChangeRef.current = onActiveTaskChange;
    onErrorRef.current = onError;
  }, [onAfterTurn, onActiveTaskChange, onError]);

  useEffect(() => {
    if (!prefillPrompt) return;
    setInput(prefillPrompt);
    onConsumePrefill();
  }, [prefillPrompt, onConsumePrefill]);

  const loadSessionData = useCallback(async (sid: string) => {
    try {
      const [msgRes, taskRes] = await Promise.all([listMessages(sid, 200), listTasks(sid, 40)]);
      if (loadedSessionRef.current !== sid) return null;
      setMessages(msgRes.messages);
      const map: Record<string, BotTask> = {};
      for (const t of taskRes.tasks) map[t.id] = t;
      setTasksById(map);

      const sortedTasks = [...taskRes.tasks].sort((a, b) =>
        (b.created_at || "").localeCompare(a.created_at || ""),
      );
      const runningTask = sortedTasks.find((t) => t.status === "running" || t.status === "queued");
      const latestTask = runningTask ?? sortedTasks[0] ?? null;
      lastActivityRef.current = null;
      onActiveTaskChangeRef.current(latestTask, null);
      if (runningTask && (!streamAbortRef.current || streamAbortRef.current.signal.aborted)) {
        return runningTask;
      }
      return null;
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, []);

  const followTask = useCallback(async (task: BotTask, sid: string) => {
    streamAbortRef.current?.abort();
    if (eventsRafRef.current != null) {
      cancelAnimationFrame(eventsRafRef.current);
      eventsRafRef.current = null;
    }
    pendingEventsRef.current = [];
    stepRefreshInFlightRef.current = false;
    lastStepRefreshAtRef.current = 0;
    shouldFollowTranscriptRef.current = true;
    setShowScrollBottom(false);

    const controller = new AbortController();
    streamAbortRef.current = controller;
    setRun(startRun(task.id));
    setTasksById((prev) => ({ ...prev, [task.id]: task }));
    lastActivityRef.current = "thinking";
    onActiveTaskChangeRef.current(task, "thinking");

    getTaskPlan(task.id)
      .then((res) => {
        if (!controller.signal.aborted && res.plan) {
          setPlansByTaskId((prev) => ({ ...prev, [task.id]: res.plan }));
        }
      })
      .catch(() => {});

    const flushPendingEvents = () => {
      eventsRafRef.current = null;
      if (controller.signal.aborted || pendingEventsRef.current.length === 0) return;
      const batch = pendingEventsRef.current;
      pendingEventsRef.current = [];
      setRun((cur) => applyTaskEvents(cur, batch));
    };

    try {
      await streamTaskEvents(task.id, 0, {
        signal: controller.signal,
        onEvent: (event) => {
          pendingEventsRef.current.push(event);
          const isImmediate =
            event.kind === "answer" ||
            event.kind === "error" ||
            (event.kind === "status" && isTerminal(event.status as BotTask["status"]));
          if (isImmediate) {
            if (eventsRafRef.current != null) {
              cancelAnimationFrame(eventsRafRef.current);
              eventsRafRef.current = null;
            }
            flushPendingEvents();
          } else if (eventsRafRef.current == null) {
            eventsRafRef.current = requestAnimationFrame(flushPendingEvents);
          }

          const aoraRef = event.source_refs?.find((r) => r?.type === "aora");
          const activity = typeof aoraRef?.activity === "string" ? aoraRef.activity : typeof aoraRef?.state === "string" ? aoraRef.state : null;
          if (activity && activity !== lastActivityRef.current) {
            lastActivityRef.current = activity;
            onActiveTaskChangeRef.current(task, activity);
          }

          if (event.kind === "step") {
            const now = Date.now();
            if (!stepRefreshInFlightRef.current && now - lastStepRefreshAtRef.current >= 1500) {
              stepRefreshInFlightRef.current = true;
              lastStepRefreshAtRef.current = now;
              void listMessages(sid, 200)
                .then((r) => {
                  if (loadedSessionRef.current === sid) setMessages(r.messages);
                })
                .catch(() => {})
                .finally(() => {
                  stepRefreshInFlightRef.current = false;
                });
            }
          }
        },
        onDone: () => {
          if (eventsRafRef.current != null) {
            cancelAnimationFrame(eventsRafRef.current);
            eventsRafRef.current = null;
          }
          flushPendingEvents();
        },
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        onErrorRef.current(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (eventsRafRef.current != null) {
        cancelAnimationFrame(eventsRafRef.current);
        eventsRafRef.current = null;
      }
      pendingEventsRef.current = [];
      if (!controller.signal.aborted) {
        try {
          const [finalTaskRes, planRes] = await Promise.all([getTask(task.id), getTaskPlan(task.id).catch(() => ({ plan: null }))]);
          setTasksById((prev) => ({ ...prev, [task.id]: finalTaskRes.task }));
          lastActivityRef.current = null;
          onActiveTaskChangeRef.current(finalTaskRes.task, null);
          if (planRes.plan) setPlansByTaskId((prev) => ({ ...prev, [task.id]: planRes.plan }));
        } catch {}
        setRun(EMPTY_RUN);
        await loadSessionData(sid);
        await onAfterTurnRef.current();
      }
    }
  }, [loadSessionData]);

  useEffect(() => {
    loadedSessionRef.current = activeSessionId;
    streamAbortRef.current?.abort();
    setRun(EMPTY_RUN);
    setPendingApproval(null);
    if (!activeSessionId) {
      setMessages([]);
      setTasksById({});
      onActiveTaskChangeRef.current(null, null);
      return;
    }
    shouldFollowTranscriptRef.current = true;
    setShowScrollBottom(false);
    void loadSessionData(activeSessionId).then((running) => {
      if (running && loadedSessionRef.current === activeSessionId) {
        void followTask(running, activeSessionId);
      }
    });
    return () => {
      streamAbortRef.current?.abort();
      if (eventsRafRef.current != null) {
        cancelAnimationFrame(eventsRafRef.current);
        eventsRafRef.current = null;
      }
      if (scrollRafRef.current != null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [activeSessionId, loadSessionData, followTask]);

  useEffect(() => {
    if (!externalStreamTask || !activeSessionId) return;
    if (externalStreamTask.session_id && externalStreamTask.session_id !== activeSessionId) return;
    if (run.taskId === externalStreamTask.id) return;
    void followTask(externalStreamTask, activeSessionId);
  }, [externalStreamTask, activeSessionId, run.taskId, followTask]);

  const activeTask = useMemo(() => {
    const all = Object.values(tasksById).sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
    if (run.taskId && tasksById[run.taskId]) return tasksById[run.taskId];
    return all[0] ?? null;
  }, [tasksById, run.taskId]);

  const waitingTask = useMemo(() => {
    if (activeTask && activeTask.status === "waiting_user" && activeTask.attention?.question) return activeTask;
    return Object.values(tasksById).find((t) => t.status === "waiting_user" && t.attention?.question) ?? null;
  }, [activeTask, tasksById]);

  const liveActivity = useMemo(() => {
    const lastEvent = run.events.at(-1);
    const aoraRef = lastEvent?.source_refs?.find((r) => r?.type === "aora");
    return typeof aoraRef?.activity === "string"
      ? aoraRef.activity
      : typeof aoraRef?.state === "string"
        ? aoraRef.state
        : null;
  }, [run.events]);

  const look = useMemo(() => resolveBotAppearance(bot), [bot]);
  const liveStatus = (run.taskId && !isTerminal(run.status) ? run.status : activeTask?.status) ?? null;
  const aora = mapTaskPhaseToAoraState({
    status: liveStatus,
    activity: liveActivity,
    streamingText: run.streamText,
  });

  const activeTaskPlan = useMemo(() => {
    if (!run.taskId) return null;
    return plansByTaskId[run.taskId] ?? null;
  }, [run.taskId, plansByTaskId]);

  const scheduleScrollToBottom = useCallback(() => {
    if (!shouldFollowTranscriptRef.current) return;
    const el = transcriptRef.current;
    if (!el) return;
    if (scrollRafRef.current != null) {
      cancelAnimationFrame(scrollRafRef.current);
    }
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (!shouldFollowTranscriptRef.current) return;
      programmaticScrollRef.current = true;
      scrollTranscriptToBottom(el, shouldFollowTranscriptRef.current);
      requestAnimationFrame(() => {
        programmaticScrollRef.current = false;
      });
    });
  }, []);

  useEffect(() => {
    scheduleScrollToBottom();
  }, [
    scheduleScrollToBottom,
    messages.length,
    run.events.length,
    run.streamText,
    run.steps.length,
    run.status,
    pendingApproval,
    waitingTask?.id,
  ]);

  useEffect(() => {
    const contentEl = transcriptContentRef.current;
    if (!contentEl || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (shouldFollowTranscriptRef.current) {
        scheduleScrollToBottom();
      }
    });
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [scheduleScrollToBottom, activeSessionId]);

  async function submitQuery(queryText: string, modelApproved = false) {
    const q = queryText.trim();
    if (!q) {
      setInputError(isEn ? "Please enter a task description before running." : "请输入任务描述或研究问题后再开始执行");
      return;
    }
    if (!activeSessionId || !bot || submitting) return;
    setInputError(null);
    setSubmitting(true);
    setPendingApproval(null);
    shouldFollowTranscriptRef.current = true;
    try {
      const res = await createTask({
        query: q,
        sessionId: activeSessionId,
        botId: bot.id,
        modelApproved,
        language: "zh-CN",
        researchMode: "quick",
        executionMode,
        modelProvider: "deepseek",
        idempotencyKey: makeIdempotencyKey(),
        uiContext: { page: "bot", last_action: modelApproved ? "confirm_model_budget" : "ask" },
        selectedKnowledgeIds,
      });
      setInput("");
      await loadSessionData(activeSessionId);
      await followTask(res.task, activeSessionId);
    } catch (err) {
      if (err instanceof BotApiError && err.status === 409 && err.code === "model_approval_required") {
        setPendingApproval({
          query: q,
          reason: typeof err.payload?.detail === "string" ? err.payload.detail : "当前深度研究预估消耗达到高成本确认阈值，请确认授权执行。",
        });
      } else {
        onError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmReply(answerText: string) {
    const text = answerText.trim();
    if (!waitingTask || !text || !activeSessionId || replyBusy) return;
    setReplyBusy(true);
    shouldFollowTranscriptRef.current = true;
    try {
      const res = await respondToTask(waitingTask.id, text);
      setReplyDraft("");
      await loadSessionData(activeSessionId);
      await followTask(res.task, activeSessionId);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setReplyBusy(false);
    }
  }

  function handleSubmitForm(e: FormEvent) {
    e.preventDefault();
    void submitQuery(input, false);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitQuery(input, false);
    }
  }

  async function handleStopRun() {
    if (!run.taskId) return;
    try {
      await cancelTask(run.taskId);
      streamAbortRef.current?.abort();
      setRun(EMPTY_RUN);
      if (activeSessionId) await loadSessionData(activeSessionId);
      onNotice("已取消当前任务");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }

  const handleResume = useCallback(async (taskId: string) => {
    if (!activeSessionId) return;
    try {
      const res = await resumeTask(taskId);
      setPlansByTaskId((prev) => ({ ...prev, [taskId]: res.plan }));
      await followTask(res.task, activeSessionId);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }, [activeSessionId, followTask, onError]);

  useEffect(() => {
    if (!historyOpen && !scopePickerOpen) return;
    function onDocDown(e: MouseEvent) {
      if (historyOpen && historyRef.current && !historyRef.current.contains(e.target as Node)) {
        setHistoryOpen(false);
        setRenamingId(null);
      }
      if (scopePickerOpen && scopePickerRef.current && !scopePickerRef.current.contains(e.target as Node)) {
        setScopePickerOpen(false);
      }
    }
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") {
        setHistoryOpen(false);
        setRenamingId(null);
        setScopePickerOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [historyOpen, scopePickerOpen]);

  const orderedSessions = useMemo(() => {
    const list = sessions.filter((it) => showArchivedHistory || !it.archived);
    return [...list].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return (b.updated_at || "").localeCompare(a.updated_at || "");
    });
  }, [sessions, showArchivedHistory]);

  const isStreaming = Boolean(run.taskId && !isTerminal(run.status));
  const hasTranscriptContent = messages.length > 0 || isStreaming;
  const roleWorkSummary = (bot?.description || look.preset.description).trim();

  const displayEntries = useMemo(() => {
    const filtered: BotMessage[] = [];
    const seenUserTexts = new Set<string>();
    for (const m of messages) {
      if (m.kind === "activity") continue;
      if (m.role === "user") {
        const trimmed = m.content.trim();
        const meta = m.metadata as Record<string, unknown> | undefined;
        if (meta?.source === "backfill" && seenUserTexts.has(trimmed)) {
          continue;
        }
        if (trimmed) seenUserTexts.add(trimmed);
      }
      filtered.push(m);
    }

    const entries: Array<
      | { type: "message"; msg: BotMessage }
      | { type: "progress_group"; id: string; items: BotMessage[]; hasAnswerAfter: boolean }
    > = [];
    for (let i = 0; i < filtered.length; i++) {
      const cur = filtered[i];
      if (cur.kind === "progress") {
        const items = [cur];
        while (i + 1 < filtered.length && filtered[i + 1].kind === "progress") {
          i += 1;
          items.push(filtered[i]);
        }
        const hasAnswerAfter = filtered
          .slice(i + 1)
          .some((after) => after.kind === "answer" || (after.role === "assistant" && after.kind !== "delegation"));
        entries.push({
          type: "progress_group",
          id: `pg-${cur.id}`,
          items,
          hasAnswerAfter,
        });
      } else {
        entries.push({ type: "message", msg: cur });
      }
    }
    return entries;
  }, [messages]);

  const { lastAssistantMsgId, promptByMsgId } = useMemo(() => {
    let lastUserPrompt = "";
    let lastId: string | null = null;
    const prompts: Record<string, string> = {};
    for (const entry of displayEntries) {
      if (entry.type !== "message") continue;
      const m = entry.msg;
      if (m.role === "user") {
        lastUserPrompt = m.content.trim();
      } else if (m.role === "assistant" && m.kind !== "delegation" && m.kind !== "progress") {
        lastId = m.id;
        if (lastUserPrompt) prompts[m.id] = lastUserPrompt;
      }
    }
    return { lastAssistantMsgId: lastId, promptByMsgId: prompts };
  }, [displayEntries]);

  const activeTaskTitle = activeTask?.query || session?.title || "";
  const activeTaskTone =
    liveStatus === "failed"
      ? "error"
      : liveStatus === "running" || liveStatus === "queued" || liveStatus === "waiting_user" || liveStatus === "partial"
        ? "warn"
        : "done";
  const activeTaskStatusText = liveStatus
    ? statusLabel(liveStatus, isEn ? "en" : "zh", activeTask?.waiting_reason)
    : (isEn ? "Completed" : "已完成");

  return (
    <section className={`${s.panelCard} ${s.centerCard}`} data-mobile-hidden={mobileHidden ? "true" : undefined} aria-label="Personal-Agent 沙箱助手对话">
      <div className={s.convHeader}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <button
            type="button"
            className={s.headerAvatarBtn}
            title="点击定制角色形象与工作描述"
            onClick={() => onOpenBotSettings?.()}
          >
            <AgentAoraAvatar
              preset={look.castId}
              shape={look.shape}
              color={look.color}
              face={look.face}
              nose={look.nose}
              style={look.style}
              variant={look.variant}
              state={aora.state}
              size={40}
              halo
              seed={bot?.id || "header-agent"}
              followPointer={!isStreaming}
              antics={!isStreaming}
            />
          </button>
          <div className={s.convTitleBlock}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flexWrap: "wrap" }}>
              <h1 className={s.convTitle}>
                {bot?.name || look.preset.name}
              </h1>
              <span
                className={s.roleBadgeChip}
                style={{ color: look.preset.accent, background: look.preset.softBg, borderColor: look.preset.borderGlow }}
              >
                {isStreaming ? look.preset.workBadge : look.preset.tagline}
              </span>
              {onOpenBotSettings && (
                <button type="button" className={s.smallBtn} onClick={onOpenBotSettings}>
                  {isEn ? "Customize Role" : "定制形象/职责"}
                </button>
              )}
            </div>
            <span className={s.convMeta}>
              {isStreaming
                ? `${aora.statusText}`
                : session?.title && hasTranscriptContent
                  ? `${session.title} · ${aora.statusText}`
                  : roleWorkSummary}
            </span>
          </div>
        </div>

        <div className={s.convHeaderActions} data-agent-tour="history">
          {onSelectSession && (
            <div ref={historyRef} className={s.headerHistoryWrap}>
              <button
                type="button"
                className={s.ghostBtn}
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen((v) => !v)}
              >
                {isEn ? `Threads (${orderedSessions.length})` : `执行记录 (${orderedSessions.length})`} ▾
              </button>
              {historyOpen && (
                <div className={s.headerHistoryPopover} role="dialog" aria-label={isEn ? "Role threads" : "当前角色执行记录"}>
                  <div className={s.botHeaderRow} style={{ padding: "4px 6px 6px", borderBottom: "1px solid var(--border)" }}>
                    <span className={s.sectionLabel}>{bot?.name || look.preset.name} · {isEn ? "Threads" : "执行记录"}</span>
                    <button
                      type="button"
                      className={s.smallBtn}
                      data-active={showArchivedHistory ? "true" : undefined}
                      onClick={() => setShowArchivedHistory((v) => !v)}
                    >
                      {showArchivedHistory ? (isEn ? "Hide Archived" : "隐藏归档") : (isEn ? "Archived" : "含归档")}
                    </button>
                  </div>
                  <div style={{ display: "grid", gap: 4, maxHeight: 280, overflowY: "auto", padding: "6px 2px 2px" }}>
                    {orderedSessions.length === 0 ? (
                      <div className={s.emptySmall}>{isEn ? "No execution threads yet" : "当前角色暂无执行记录"}</div>
                    ) : (
                      orderedSessions.map((item) => (
                        <div key={item.id} className={s.historyItem} data-active={item.id === activeSessionId ? "true" : undefined}>
                          {renamingId === item.id && onRenameSession ? (
                            <form
                              style={{ display: "flex", gap: 4, width: "100%" }}
                              onSubmit={(e) => {
                                e.preventDefault();
                                const next = renameText.trim();
                                if (next) onRenameSession(item, next);
                                setRenamingId(null);
                              }}
                            >
                              <input
                                className={s.searchInput}
                                value={renameText}
                                autoFocus
                                onChange={(e) => setRenameText(e.target.value)}
                                onBlur={() => setRenamingId(null)}
                              />
                            </form>
                          ) : (
                            <>
                              <button
                                type="button"
                                className={s.historyItemMain}
                                onClick={() => {
                                  setHistoryOpen(false);
                                  onSelectSession(item.id);
                                }}
                              >
                                <span className={s.threadTitle}>
                                  {item.pinned ? "📌 " : ""}
                                  {item.archived ? (isEn ? "[Archived] " : "[归档] ") : ""}
                                  {item.title || (isEn ? "New Sandbox Thread" : "新沙箱任务")}
                                </span>
                                <span className={s.threadMeta}>
                                  <span>{isEn ? `${item.task_count} runs` : `${item.task_count} 轮任务`}</span>
                                </span>
                              </button>
                              <div style={{ display: "inline-flex", gap: 3 }}>
                                {onPinSession && (
                                  <button type="button" className={s.smallBtn} title={item.pinned ? (isEn ? "Unpin" : "取消置顶") : (isEn ? "Pin" : "置顶")} onClick={() => onPinSession(item)}>
                                    {item.pinned ? (isEn ? "Unpin" : "取消") : (isEn ? "Pin" : "置顶")}
                                  </button>
                                )}
                                {onRenameSession && (
                                  <button
                                    type="button"
                                    className={s.smallBtn}
                                    onClick={() => {
                                      setRenameText(item.title || "");
                                      setRenamingId(item.id);
                                    }}
                                  >
                                    {isEn ? "Rename" : "改名"}
                                  </button>
                                )}
                                {onArchiveSession && (
                                  <button type="button" className={s.smallBtn} onClick={() => onArchiveSession(item)}>
                                    {item.archived ? (isEn ? "Restore" : "恢复") : (isEn ? "Archive" : "归档")}
                                  </button>
                                )}
                                {onDeleteSession && (
                                  <button type="button" className={s.smallBtn} style={{ color: "var(--danger-ink)" }} onClick={() => onDeleteSession(item)}>
                                    {isEn ? "Del" : "删"}
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
          {onCreateSession && (
            <button type="button" className={s.primaryBtn} style={{ padding: "5px 12px", fontSize: 12 }} onClick={onCreateSession}>
              {isEn ? "+ New Thread" : "+ 新对话"}
            </button>
          )}
        </div>
      </div>

      <div className={s.transcriptWrap}>
        {hasTranscriptContent && activeTaskTitle && (
          <div className={s.activeTaskContextBar}>
            <div className={s.activeTaskContextLeft}>
              <span className={s.activeTaskStatusPill} data-tone={activeTaskTone}>
                {activeTaskStatusText}
              </span>
              <span className={s.activeTaskTitleText} title={activeTaskTitle}>
                {activeTaskTitle}
              </span>
            </div>
            {lastAssistantMsgId && !isStreaming && (
              <button
                type="button"
                className={s.activeTaskJumpBtn}
                onClick={() => {
                  shouldFollowTranscriptRef.current = false;
                  latestCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              >
                {isEn ? "Top of conclusion ↑" : "回到结论开头 ↑"}
              </button>
            )}
          </div>
        )}
        <div
          ref={transcriptRef}
          className={s.transcript}
          onWheel={(e) => {
            const el = transcriptRef.current;
            if (!el || el.scrollHeight <= el.clientHeight + 8) return;
            if (e.deltaY < 0) {
              shouldFollowTranscriptRef.current = false;
              if (scrollRafRef.current != null) {
                cancelAnimationFrame(scrollRafRef.current);
                scrollRafRef.current = null;
              }
              setShowScrollBottom((prev) => (prev ? prev : true));
            }
          }}
          onTouchMove={() => {
            const el = transcriptRef.current;
            if (!el || el.scrollHeight <= el.clientHeight + 8) return;
            const nearBottom = isTranscriptNearBottom(el, 64);
            if (!nearBottom) {
              shouldFollowTranscriptRef.current = false;
              setShowScrollBottom((prev) => (prev ? prev : true));
            }
          }}
          onScroll={(event) => {
            if (programmaticScrollRef.current) return;
            const el = event.currentTarget;
            if (el.scrollHeight <= el.clientHeight + 8) {
              shouldFollowTranscriptRef.current = true;
              setShowScrollBottom(false);
              return;
            }
            const nearBottom = isTranscriptNearBottom(el, 64);
            shouldFollowTranscriptRef.current = nearBottom;
            const shouldShow = !nearBottom;
            setShowScrollBottom((prev) => (prev === shouldShow ? prev : shouldShow));
          }}
        >
          <div ref={transcriptContentRef} className={s.transcriptInner}>
          {!hasTranscriptContent ? (
            <div className={s.emptyState}>
              <div className={s.missionHero} style={{ borderColor: look.preset.borderGlow }}>
                <span className={s.missionStageBadge} style={{ color: look.preset.accent, background: look.preset.softBg }}>
                  {bot?.name || look.preset.name} · {look.preset.tagline}
                </span>
                <AgentAoraAvatar
                  preset={look.castId}
                  shape={look.shape}
                  color={look.color}
                  face={look.face}
                  nose={look.nose}
                  style={look.style}
                  variant={look.variant}
                  state="idle"
                  size={76}
                  halo
                  seed={bot?.id || "empty-agent"}
                  followPointer
                  antics
                />
                <div>
                  <h3>{isEn ? `Assign a task to ${bot?.name || look.preset.name}` : `向「${bot?.name || look.preset.name}」下达专属任务`}</h3>
                  <p style={{ maxWidth: 480, fontSize: 13, marginTop: 4 }}>
                    {roleWorkSummary}
                  </p>
                </div>
                <div className={s.missionSteps} aria-label={isEn ? "Agent workflow" : "角色协作模式"}>
                  <span className={s.missionStepPill}>{isEn ? "1. Role-specific prompt" : "① 匹配专属职责 Prompt"}</span>
                  <span className={s.missionStepPill}>→</span>
                  <span className={s.missionStepPill}>{isEn ? "2. Isolated sandbox run" : "② 隔离沙箱执行与播报"}</span>
                  <span className={s.missionStepPill}>→</span>
                  <span className={s.missionStepPill}>{isEn ? "3. Save artifacts & notes" : "③ 输出产物并可沉淀知识库"}</span>
                </div>
                <div className={s.missionGrid}>
                  {look.preset.quickTasks.map((card) => (
                    <button
                      key={card.title}
                      type="button"
                      className={s.missionCard}
                      onClick={() => setInput(card.prompt)}
                    >
                      <span className={s.missionCardTag} style={{ color: look.preset.accent }}>{card.tag}</span>
                      <strong>{card.title}</strong>
                      <small>{isEn ? "Click to fill composer, Enter to run" : "点击填入输入框，按 Enter 启动"}</small>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            displayEntries.map((entry) => {
              if (entry.type === "progress_group") {
                const lastSummary = entry.items[entry.items.length - 1]?.content || (isEn ? "Sandbox execution progress" : "沙箱执行过程");
                return (
                  <details
                    key={entry.id}
                    className={s.progressGroup}
                    open={!entry.hasAnswerAfter ? true : undefined}
                  >
                    <summary className={s.progressSummary}>
                      <span className={s.progressSummaryLeft}>
                        <AgentAoraAvatar
                          preset={look.castId}
                          shape={look.shape}
                          color={look.color}
                          face={look.face}
                          nose={look.nose}
                          style={look.style}
                          variant={look.variant}
                          state={entry.hasAnswerAfter ? "happy" : "working"}
                          size={22}
                          seed={bot?.id || "step-summary"}
                          entryEffects={false}
                        />
                        <strong>
                          {entry.hasAnswerAfter
                            ? isEn
                              ? `Completed ${entry.items.length} sandbox steps`
                              : `已完成 ${entry.items.length} 步沙箱分析`
                            : isEn
                              ? `Running step ${entry.items.length}`
                              : `正在执行第 ${entry.items.length} 步`}
                        </strong>
                        <span className={s.progressSummaryPreview}>{lastSummary}</span>
                      </span>
                      <span className={s.progressSummaryHint}>{isEn ? "Steps ▾" : "过程详情 ▾"}</span>
                    </summary>
                    <div className={s.progressGroupList}>
                      {entry.items.map((stepMsg) => {
                        const stepState =
                          (stepMsg.metadata?.aora_state as Parameters<typeof AgentAoraAvatar>[0]["state"]) || "working";
                        return (
                          <div key={stepMsg.id} className={s.progressBubble}>
                            <AgentAoraAvatar
                              preset={look.castId}
                              shape={look.shape}
                              color={look.color}
                              face={look.face}
                              nose={look.nose}
                              style={look.style}
                              variant={look.variant}
                              state={stepState}
                              size={24}
                              seed={bot?.id || "step-item"}
                              entryEffects={false}
                            />
                            <span>{stepMsg.content}</span>
                          </div>
                        );
                      })}
                    </div>
                  </details>
                );
              }
              const isLatestMsg = !isStreaming && entry.msg.id === lastAssistantMsgId;
              const isHistoricalMsg =
                Boolean(lastAssistantMsgId) &&
                entry.msg.role === "assistant" &&
                entry.msg.kind !== "delegation" &&
                entry.msg.kind !== "progress" &&
                entry.msg.id !== lastAssistantMsgId;
              const isCollapsedMsg = isHistoricalMsg && Boolean(collapsedHistoryIds[entry.msg.id]);
              return (
                <TranscriptMessageItem
                  key={entry.msg.id}
                  msg={entry.msg}
                  linkedTask={entry.msg.task_id ? tasksById[entry.msg.task_id] : undefined}
                  look={look}
                  botId={bot?.id || "step"}
                  botName={bot?.name || look.preset.name}
                  rolePreset={bot?.role_preset}
                  isLatest={isLatestMsg}
                  isHistorical={isHistoricalMsg}
                  taskPrompt={promptByMsgId[entry.msg.id]}
                  isCollapsed={isCollapsedMsg}
                  onToggleCollapse={() =>
                    setCollapsedHistoryIds((prev) => ({
                      ...prev,
                      [entry.msg.id]: !isCollapsedMsg,
                    }))
                  }
                  cardRef={isLatestMsg ? (el) => { latestCardRef.current = el; } : undefined}
                  onSaveDraft={setSaveModalDraft}
                  onResume={handleResume}
                  onOpenSandboxTab={onOpenSandboxTab}
                  onSwitchToQuant={onSwitchToQuant}
                  onNotice={onNotice}
                  onError={onError}
                />
              );
            })
          )}

          {isStreaming && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, ease: "easeOut" }}
              className={s.liveBox}
            >
              <div className={s.liveHeader}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <AgentAoraAvatar
                    preset={look.castId}
                    shape={look.shape}
                    color={look.color}
                    face={look.face}
                    nose={look.nose}
                    style={look.style}
                    variant={look.variant}
                    state={aora.state}
                    size={32}
                    seed={bot?.id || "live"}
                    entryEffects={false}
                  />
                  <span>{statusLabel(run.status, "zh")} · {aora.statusText}</span>
                </div>
                <button type="button" className={s.dangerBtn} style={{ padding: "2px 8px", fontSize: 11.5 }} onClick={handleStopRun}>
                  停止执行
                </button>
              </div>
              {(activeTaskPlan?.steps?.length || run.steps.length) > 0 && (
                <div className={s.stepList}>
                  {run.steps.map((st) => (
                    <div key={st.stepId} className={s.stepRow}>
                      <span>{st.summary}</span>
                      <span className={s.badge} data-tone={st.status === "completed" ? "good" : "indigo"}>{st.status}</span>
                    </div>
                  ))}
                </div>
              )}
              {run.streamText && (
                <div className={s.markdownBody}>
                  <MarkdownBlock content={run.streamText} />
                </div>
              )}
            </motion.div>
          )}

          <AnimatePresence>
            {waitingTask && waitingTask.attention && (
              <motion.div
                key="waiting-confirm-card"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.24, ease: "easeOut" }}
                className={s.confirmCard}
                role="region"
                aria-label="等待用户确认继续执行"
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <AgentAoraAvatar
                    preset={look.castId}
                    shape={look.shape}
                    color={look.color}
                    face={look.face}
                    nose={look.nose}
                    style={look.style}
                    variant={look.variant}
                    state="waiting"
                    size={44}
                    halo
                    seed={bot?.id || "waiting"}
                  />
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "var(--warn-ink)" }}>
                      任务已暂停 · {bot?.name || "助手"}正在等你确认继续
                    </div>
                    <div style={{ fontSize: 13.5, fontWeight: 600, marginTop: 2 }}>
                      {waitingTask.attention.question}
                    </div>
                  </div>
                </div>

                {Array.isArray(waitingTask.attention.options) && waitingTask.attention.options.length > 0 && (
                  <div className={s.filterPills}>
                    {waitingTask.attention.options.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        className={s.smallBtn}
                        data-active="true"
                        disabled={replyBusy}
                        onClick={() => void handleConfirmReply(opt)}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}

                <div className={s.composerBox}>
                  <input
                    className={s.searchInput}
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    placeholder="或直接输入你的补充说明 / 确认口径…"
                    disabled={replyBusy}
                  />
                  <button
                    type="button"
                    className={s.primaryBtn}
                    disabled={replyBusy || !replyDraft.trim()}
                    onClick={() => void handleConfirmReply(replyDraft)}
                  >
                    {replyBusy ? "恢复中…" : "确认并继续"}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {pendingApproval && (
            <div className={s.approvalBox} role="alert">
              <div>
                <strong>高成本深度任务授权确认</strong>
                <div style={{ fontSize: 12, color: "var(--warn-ink)" }}>{pendingApproval.reason}</div>
              </div>
              <div className={s.railActions}>
                <button type="button" className={s.primaryBtn} onClick={() => submitQuery(pendingApproval.query, true)}>
                  授权并继续执行
                </button>
                <button type="button" className={s.smallBtn} onClick={() => setPendingApproval(null)}>
                  取消
                </button>
              </div>
            </div>
          )}
          </div>
        </div>

        {showScrollBottom && hasTranscriptContent && (
          <button
            type="button"
            className={s.scrollBottomBtn}
            onClick={() => {
              const el = transcriptRef.current;
              if (!el) return;
              shouldFollowTranscriptRef.current = true;
              setShowScrollBottom(false);
              programmaticScrollRef.current = true;
              el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
              window.setTimeout(() => {
                programmaticScrollRef.current = false;
              }, 350);
            }}
          >
            ↓ {isStreaming ? (isEn ? "Live output" : "查看实时输出") : (isEn ? "Jump to bottom" : "回到底部")}
          </button>
        )}
      </div>

      <form className={s.composerWrap} data-agent-tour="composer" onSubmit={handleSubmitForm}>
        {selectedKnowledgeItems.length > 0 && (
          <div className={s.scopeBar}>
            <span className={s.scopeLabel}>定向来源 ({selectedKnowledgeItems.length})：</span>
            <div className={s.scopeChips}>
              {selectedKnowledgeItems.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  className={s.scopeChip}
                  title="点击取消勾选此来源"
                  onClick={() => onToggleKnowledgeId?.(it.id)}
                >
                  <span>{it.title.slice(0, 22)}</span>
                  <span>×</span>
                </button>
              ))}
              {onClearKnowledgeIds && (
                <button type="button" className={s.smallBtn} onClick={onClearKnowledgeIds}>
                  清空锁定
                </button>
              )}
            </div>
          </div>
        )}

        <div className={s.composerMetaRow}>
          <div className={s.modeGroup} role="group" aria-label="执行模式">
            <button
              type="button"
              className={s.modeBtn}
              data-active={executionMode === "sandbox" ? "true" : undefined}
              onClick={() => setExecutionMode("sandbox")}
            >
              {isEn ? "Sandbox Run" : "沙箱执行"}
            </button>
            <button
              type="button"
              className={s.modeBtn}
              data-active={executionMode === "research" ? "true" : undefined}
              onClick={() => setExecutionMode("research")}
            >
              {isEn ? "Quick Q&A" : "快速问答"}
            </button>
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            {knowledgeItems.length > 0 && (
              <div className={s.scopePickerWrap} ref={scopePickerRef}>
                <button
                  type="button"
                  className={s.smallBtn}
                  data-active={selectedKnowledgeItems.length > 0 || scopePickerOpen ? "true" : undefined}
                  aria-expanded={scopePickerOpen}
                  onClick={() => setScopePickerOpen((v) => !v)}
                  title={
                    isEn
                      ? `Pin specific saved notes (${knowledgeItems.length} available in knowledge base) to ground this run`
                      : `勾选特定知识库笔记（当前共有 ${knowledgeItems.length} 份），让助手仅围绕选中资料作答`
                  }
                >
                  {selectedKnowledgeItems.length > 0
                    ? isEn
                      ? `Scoped (${selectedKnowledgeItems.length} notes) ▾`
                      : `已锁定 ${selectedKnowledgeItems.length} 份笔记 ▾`
                    : isEn
                      ? `+ Knowledge Scope (${knowledgeItems.length} notes)`
                      : `+ 限定知识库范围 (${knowledgeItems.length} 份笔记)`}
                </button>
                {scopePickerOpen && (
                  <div className={s.scopePopover} role="dialog" aria-label={isEn ? "Select Knowledge Scope" : "勾选限定参考笔记"}>
                    <div className={s.scopePopoverHead}>
                      <span>{isEn ? "Select notes to scope answer" : "勾选要锁定的参考笔记 / 研报"}</span>
                      {selectedKnowledgeItems.length > 0 && onClearKnowledgeIds && (
                        <button type="button" className={s.smallBtn} onClick={onClearKnowledgeIds}>
                          {isEn ? "Clear" : "清空"}
                        </button>
                      )}
                    </div>
                    <div className={s.scopePopoverList}>
                      {knowledgeItems.slice(0, 12).map((item) => {
                        const checked = selectedKnowledgeIds.includes(item.id);
                        return (
                          <label
                            key={item.id}
                            className={s.scopePopoverOption}
                            data-checked={checked ? "true" : undefined}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => onToggleKnowledgeId?.(item.id)}
                              style={{ accentColor: "#4f46e5", marginTop: 2 }}
                            />
                            <span style={{ minWidth: 0, flex: 1 }}>
                              <span style={{ display: "block", fontWeight: 600 }}>
                                {item.title}
                              </span>
                              {item.symbol && (
                                <span style={{ fontSize: 11, color: "var(--subtle)" }}>{item.symbol}</span>
                              )}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    <div className={s.scopePopoverFooter}>
                      <button
                        type="button"
                        className={s.smallBtn}
                        onClick={() => {
                          setScopePickerOpen(false);
                          onOpenKnowledgeTab();
                        }}
                      >
                        {isEn ? "Manage All Notes →" : "管理全部笔记 →"}
                      </button>
                      <button type="button" className={s.smallBtn} onClick={() => setScopePickerOpen(false)}>
                        {isEn ? "Done" : "完成"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            <span className={s.convMeta}>{isEn ? "Enter to send" : "Enter 发送"}</span>
          </div>
        </div>

        {inputError && (
          <div role="alert" style={{ padding: "4px 10px 0", fontSize: 12, fontWeight: 500, color: "#be123c" }}>
            {inputError}
          </div>
        )}
        <div className={s.composerBox}>
          <textarea
            className={s.composerInput}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (inputError && e.target.value.trim()) setInputError(null);
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              !activeSessionId
                ? (isEn ? "Initializing session…" : "正在初始化会话…")
                : isEn
                  ? `Assign a long-running task to ${bot?.name || "Sandbox Agent"} (Python backtest, chart, or multi-step check)…`
                  : `给 ${bot?.name || "沙箱助手"} 下达长程任务（如回测脚本、画图或需交互确认的分析）…`
            }
            disabled={!activeSessionId || submitting}
          />
          <button
            type="submit"
            className={s.primaryBtn}
            style={{ height: 42, padding: "0 16px" }}
            disabled={!activeSessionId || submitting || isStreaming}
          >
            {submitting || isStreaming ? (isEn ? "Running…" : "执行中…") : (isEn ? "Run Task" : "开始执行")}
          </button>
        </div>
      </form>

      {saveModalDraft && (
        <SaveKnowledgeModal
          draft={saveModalDraft}
          onClose={() => setSaveModalDraft(null)}
          onSaved={(item) => {
            onNotice(`已保存到个人笔记：《${item.title}》`);
            void onAfterTurn();
          }}
        />
      )}
    </section>
  );
}
