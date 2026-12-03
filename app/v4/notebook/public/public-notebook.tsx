"use client";

import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import { ProductNav } from "@/components/product-nav";
import { NotebookError, type Citation, type Message, type Source } from "@/lib/notebook-api";
import {
  pendingPublicMessage,
  publicAccessRevoked,
  publicNotebookApi,
  publicSessionId,
  readPublicFeedback,
  readPublicHistory,
  writePublicFeedback,
  writePublicHistory,
  type PublicDetail,
  type PublicMessage,
  type PublicUsage,
} from "@/lib/public-notebook-api";
import { createClient } from "@/utils/supabase/client";
import { EvidencePanel, ResearchText } from "../research-text";
import s from "../notebook.module.css";
import p from "./public.module.css";
import {
  IconArrowDown,
  IconBookOpen,
  IconBookmark,
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconCornerDownRight,
  IconGlobe,
  IconPanelLeft,
  IconPanelRight,
  IconRefresh,
  IconRotateCcw,
  IconSend,
  IconSparkles,
  IconStop,
  IconThumbDown,
  IconThumbUp,
  IconX,
} from "./icons";
import { PublicNotebookStudio, studioTurns } from "./studio";
import { publicPreviewApi } from "./preview-api";
import { DEMO_QUESTION } from "../demo-fixture";

const emptySources: Source[] = [];

const webStarterExamples = [
  { label: "追踪最新市场动态", query: "近期港股与A股 AI 基础设施龙头有哪些最新业绩与政策催化？" },
  { label: "对比龙头财报表现", query: "对比腾讯和阿里巴巴最近一个季度的营收增速与 AI 资本开支变化。" },
  { label: "梳理行业风险与分歧", query: "近期机构对互联网大厂盈利预期和估值的主要分歧是什么？" },
];

type Submission = { query: string; id: string };
type LiveTurn = {
  question: Submission;
  content: string;
  progress: string;
  searchQueries: string[];
  searchSources: Source[];
  citations?: Citation[];
  done?: Message;
  messageId?: string;
  stopped?: boolean;
};
type Evidence = { citation: Citation; displayNumber?: number; source?: Source; error?: string; removed?: boolean };

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "服务暂时不可用，请重试。";
}

function readMyQuestions(): string[] {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem("findesk:public-notebook:my-questions:v1") ?? "[]");
    if (Array.isArray(stored)) return stored.filter((item): item is string => typeof item === "string").slice(-30);
  } catch { /* Best-effort session marker. */ }
  return [];
}

function SourceFavicon({ src }: { src?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <IconGlobe size={13} className={p.sourceRowIcon} />;
  }
  return (
    <img
      src={src}
      alt=""
      width={14}
      height={14}
      className={p.sourceRowFavicon}
      onError={() => setFailed(true)}
    />
  );
}

export function PublicNotebook({ demo = false }: { demo?: boolean }) {
  const api = demo ? publicPreviewApi : publicNotebookApi;
  const [detail, setDetail] = useState<PublicDetail>();
  const [access, setAccess] = useState<"checking" | "live" | "offline" | "closed">("checking");
  const [readError, setReadError] = useState("");
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string>("");
  const [query, setQuery] = useState("");
  const [live, setLive] = useState<LiveTurn>();
  const [retry, setRetry] = useState<Submission>();
  const [chatError, setChatError] = useState("");
  const [sessionToken, setSessionToken] = useState("");
  const [authorizedToken, setAuthorizedToken] = useState("");
  const [adminError, setAdminError] = useState("");
  const [adminBusy, setAdminBusy] = useState(false);
  const [removal, setRemoval] = useState<{ kind: "sources" | "messages"; id: string }>();
  const [panel, setPanel] = useState<"sources" | "chat" | "studio">("chat");
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [studioRequest, setStudioRequest] = useState<{ messageId: string }>();
  const [evidence, setEvidence] = useState<Evidence>();
  const [feedback, setFeedback] = useState<Record<string, "up" | "down">>({});
  const [suggestions, setSuggestions] = useState<Record<string, string[]>>({});
  const [sessionId, setSessionId] = useState<string>();
  const [usage, setUsage] = useState<PublicUsage>();
  const [copiedId, setCopiedId] = useState<string>();
  const [savedNoteId, setSavedNoteId] = useState<string>();
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [myQuestions, setMyQuestions] = useState<string[]>([]);
  const [onlyMine, setOnlyMine] = useState(false);
  const [sidebarQueriesOpen, setSidebarQueriesOpen] = useState(false);
  const [focusedTurnId, setFocusedTurnId] = useState<string>();
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});

  const session = useRef<string | undefined>(undefined);
  const noteActions = useRef<AbortController | null>(null);
  const reads = useRef<AbortController | null>(null);
  const streams = useRef<AbortController | null>(null);
  const sourceReads = useRef<AbortController | null>(null);
  const adminActions = useRef<AbortController | null>(null);
  const evidenceTrigger = useRef<HTMLElement | null>(null);
  const removeDialog = useRef<HTMLDialogElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const stickToEnd = useRef(true);
  const copyTimer = useRef<number | undefined>(undefined);
  const saveNoteTimer = useRef<number | undefined>(undefined);

  const pending = detail?.messages.some(pendingPublicMessage) ?? false;
  const isStreaming = Boolean(live && !live.done && !live.stopped);
  const pollingFast = pending || isStreaming;
  const published = access === "live";
  const token = published && authorizedToken === sessionToken ? authorizedToken : "";

  const refresh = useCallback(async () => {
    reads.current?.abort();
    const controller = new AbortController();
    reads.current = controller;
    const { signal } = controller;
    setRetrying(true);
    try {
      const snapshot = await api.detail(signal);
      if (signal.aborted) return;
      if (!demo) writePublicHistory(snapshot);
      setDetail(snapshot);
      setAccess("live");
      setReadError("");
      setErrorStatus(null);
      api.usage(signal).then(setUsage).catch(() => {});
      setLive((turn) => {
        if (!turn?.done || streams.current) return turn;
        const settled = snapshot.messages.some((m) => m.id === turn.messageId && !pendingPublicMessage(m));
        return settled ? undefined : turn;
      });
      setEvidence((current) => current?.source && !snapshot.sources.some((source) => source.id === current.citation.source_id)
        ? { citation: current.citation, displayNumber: current.displayNumber, removed: true } : current);
    } catch (error) {
      if (signal.aborted) return;
      const status = error instanceof NotebookError ? error.status : null;
      setErrorStatus(status);
      if (publicAccessRevoked(error)) {
        if (!demo) writePublicHistory();
        streams.current?.abort();
        sourceReads.current?.abort();
        adminActions.current?.abort();
        setDetail(undefined);
        setLive(undefined);
        setRetry(undefined);
        setChatError("");
        setEvidence(undefined);
        setStudioRequest(undefined);
        setRemoval(undefined);
        setAdminBusy(false);
        setAccess("closed");
      } else {
        setAccess((current) => current === "closed" ? current : "offline");
      }
      setReadError(errorText(error));
    } finally {
      if (reads.current === controller) reads.current = null;
      if (!signal.aborted) {
        setRetrying(false);
        setLastCheckedAt(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
      }
    }
  }, [api, demo]);

  useEffect(() => {
    if (!demo) {
      setDetail(readPublicHistory());
      session.current = publicSessionId();
      setSessionId(session.current);
      setFeedback(readPublicFeedback());
      setMyQuestions(readMyQuestions());
    }
    void refresh();
    return () => {
      reads.current?.abort();
      streams.current?.abort();
      sourceReads.current?.abort();
      adminActions.current?.abort();
      noteActions.current?.abort();
      window.clearTimeout(copyTimer.current);
      window.clearTimeout(saveNoteTimer.current);
    };
  }, [demo, refresh]);

  useEffect(() => {
    const update = () => {
      if (document.visibilityState === "visible" && !reads.current && !streams.current) void refresh();
    };
    const timer = window.setInterval(update, pollingFast ? 3000 : 20000);
    window.addEventListener("online", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [pollingFast, refresh]);

  useEffect(() => {
    if (demo) return;
    let client: ReturnType<typeof createClient>;
    try { client = createClient(); } catch { return; }
    const { data: { subscription } } = client.auth.onAuthStateChange((_event: AuthChangeEvent, session: Session | null) => {
      setSessionToken(session?.access_token ?? "");
    });
    return () => subscription.unsubscribe();
  }, [demo]);

  useEffect(() => {
    setAuthorizedToken("");
    setRemoval(undefined);
    setAdminBusy(false);
    if (!published || !sessionToken) return;
    const controller = new AbortController();
    void publicNotebookApi.admin(sessionToken, controller.signal).then(({ authorized }) => {
      if (!controller.signal.aborted && authorized) setAuthorizedToken(sessionToken);
    }).catch(() => {});
    return () => {
      controller.abort();
      adminActions.current?.abort();
    };
  }, [published, sessionToken]);

  useEffect(() => {
    if (live?.done && !streams.current && detail?.messages.some((m) => m.id === live.messageId && !pendingPublicMessage(m))) {
      setLive(undefined);
    }
  }, [detail, live]);

  useEffect(() => {
    const element = thread.current;
    if (element && stickToEnd.current) {
      element.scrollTop = element.scrollHeight;
      setShowJumpBottom(false);
    }
  }, [detail, live, panel, onlyMine]);

  useEffect(() => {
    const element = questionInput.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(156, Math.max(28, element.scrollHeight))}px`;
  }, [query]);

  useEffect(() => {
    const dialog = removeDialog.current;
    if (removal && !dialog?.open) dialog?.showModal();
    if (!removal && dialog?.open) dialog.close();
  }, [removal]);

  async function loadSource(citation: Citation, displayNumber?: number) {
    sourceReads.current?.abort();
    const controller = new AbortController();
    sourceReads.current = controller;
    setRightOpen(true);
    setEvidence({ citation, displayNumber });
    try {
      const { source } = await api.source(citation.source_id, controller.signal);
      if (!controller.signal.aborted) setEvidence({ citation, displayNumber, source });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (publicAccessRevoked(error)) void refresh();
      setEvidence(error instanceof NotebookError && error.status === 404
        ? { citation, displayNumber, removed: true } : { citation, displayNumber, error: errorText(error) });
    }
  }

  function openEvidence(citation: Citation, trigger: HTMLElement, displayNumber?: number) {
    evidenceTrigger.current = trigger;
    void loadSource(citation, displayNumber);
  }

  function closeEvidence() {
    sourceReads.current?.abort();
    setEvidence(undefined);
    evidenceTrigger.current?.focus();
  }

  const isAdmin = Boolean(token);
  const sources = detail?.sources ?? emptySources;
  const notes = sources.filter(({ kind }) => kind === "note");
  const sourceById = new Map(sources.map((item) => [item.id, item]));
  const canAsk = access === "live" && !pending && !isStreaming;
  const draftQuestion = query.replaceAll("\0", "").trim();
  const retryTarget = retry?.query === draftQuestion ? retry : undefined;
  const settledInDetail = Boolean(
    live?.messageId && detail?.messages.some((message) => message.id === live.messageId && !pendingPublicMessage(message)),
  );
  const currentLive = live && !settledInDetail ? live : undefined;
  const examples = demo
    ? [{ label: "对照全年与第三季度", query: DEMO_QUESTION }]
    : webStarterExamples;

  const searchTurns = (detail?.messages ?? []).filter(
    (msg) => msg.role === "assistant" && ((msg.search_source_ids?.length ?? 0) > 0 || (msg.search_queries?.length ?? 0) > 0),
  );
  const focusedTurn = focusedTurnId ? searchTurns.find((msg) => msg.id === focusedTurnId) : undefined;
  const latestSearchTurn = focusedTurn ?? searchTurns.at(-1);
  const activeSearchLive = !focusedTurn ? live : undefined;
  const searchDrawerScope = focusedTurn ? focusedTurn.id : "latest";
  const displayedSearchQueries = activeSearchLive ? activeSearchLive.searchQueries : (latestSearchTurn?.search_queries ?? []);
  const displayedSearchSources = activeSearchLive
    ? activeSearchLive.searchSources
    : (latestSearchTurn?.search_source_ids ?? [])
      .map((id) => sourceById.get(id))
      .filter((item): item is Source => Boolean(item));
  const isSearchingWeb = Boolean(activeSearchLive && !activeSearchLive.done && !activeSearchLive.stopped);
  const activeSourceId = evidence?.citation.source_id;

  function rememberQuestion(text: string) {
    setMyQuestions((current) => {
      const next = [...current.filter((item) => item !== text), text].slice(-30);
      try { sessionStorage.setItem("findesk:public-notebook:my-questions:v1", JSON.stringify(next)); } catch { /* best effort */ }
      return next;
    });
  }

  async function submitQuestion(rawText: string, { clearInput = true }: { clearInput?: boolean } = {}) {
    const cleanText = rawText.replaceAll("\0", "").trim();
    if (!canAsk || streams.current || !cleanText) return;
    const retryMatch = retry?.query === cleanText ? retry : undefined;
    const question: Submission = retryMatch ?? { query: cleanText, id: crypto.randomUUID() };

    const controller = new AbortController();
    streams.current = controller;
    stickToEnd.current = true;
    if (clearInput) setQuery("");
    setRetry(undefined);
    setChatError("");
    setFocusedTurnId(undefined);
    setPanel("chat");
    setLeftOpen(true);
    rememberQuestion(question.query);
    setLive({
      question,
      content: "",
      progress: "正在拆解研究方向…",
      searchQueries: [],
      searchSources: [],
    });

    try {
      let answerId: string | undefined;
      let followUps: string[] | undefined;
      await api.stream(question.query, question.id, [], (event) => {
        if (event.type === "done") answerId = event.message.id;
        if (event.type === "suggest") followUps = event.questions;
        if (answerId && followUps) {
          const id = answerId;
          const questions = followUps;
          setSuggestions((current) => ({ ...current, [id]: questions }));
          followUps = undefined;
        }
        if (event.type === "suggest") return;
        setLive((turn) => {
          if (!turn || turn.question.id !== question.id) return turn;
          switch (event.type) {
            case "progress": return { ...turn, progress: event.message, messageId: event.message_id };
            case "intent": return {
              ...turn,
              searchQueries: event.queries,
              ...(event.message ? { progress: event.message } : {}),
            };
            case "source": {
              if (turn.searchSources.some((item) => item.id === event.source.id)) return turn;
              return { ...turn, searchSources: [...turn.searchSources, event.source] };
            }
            case "delta": return { ...turn, content: turn.content + event.text };
            case "citations": return { ...turn, citations: event.citations };
            case "done": return { ...turn, done: event.message, messageId: event.message.id };
          }
        });
      }, controller.signal, true);
    } catch (error) {
      if (controller.signal.aborted) return;
      setLive(undefined);
      setChatError(errorText(error));
      setRetry(question);
      setQuery((current) => current || question.query);
    } finally {
      if (streams.current === controller) streams.current = null;
      if (!controller.signal.aborted) void refresh();
    }
  }

  function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitQuestion(query);
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canAsk && draftQuestion) void submitQuestion(query);
    }
  }

  function cancelLive() {
    const controller = streams.current;
    if (!controller) return;
    streams.current = null;
    controller.abort();
    setLive((turn) => {
      if (!turn) return turn;
      if (!turn.content.trim()) {
        setRetry(turn.question);
        setQuery((current) => current || turn.question.query);
        return undefined;
      }
      return { ...turn, stopped: true };
    });
    void refresh();
  }

  function markSavedNote(id: string) {
    setSavedNoteId(id);
    window.clearTimeout(saveNoteTimer.current);
    saveNoteTimer.current = window.setTimeout(() => setSavedNoteId(undefined), 2000);
  }

  function saveAnswerAsNote(message: Message, question?: string) {
    const noteTitle = (question ?? "研究问答").replace(/\s+/g, " ").trim().slice(0, 80) || "研究问答";
    const body = [question && `> ${question}`, message.content].filter(Boolean).join("\n\n").slice(0, 8000);
    const controller = new AbortController();
    noteActions.current = controller;
    void api.createNote(noteTitle, body, sessionId, controller.signal).then(({ note }) => {
      if (controller.signal.aborted) return;
      setDetail((current) => current && { ...current, sources: [note, ...current.sources] });
      markSavedNote(message.id);
    }).catch((error) => {
      if (!controller.signal.aborted) setChatError(errorText(error));
    }).finally(() => {
      if (noteActions.current === controller) noteActions.current = null;
    });
  }

  function markCopied(id: string) {
    setCopiedId(id);
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopiedId(undefined), 1800);
  }

  function copyAnswer(message: Message) {
    const fallbackCopy = () => {
      try {
        const box = document.createElement("textarea");
        box.value = message.content;
        box.style.position = "fixed";
        box.style.opacity = "0";
        document.body.appendChild(box);
        box.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(box);
        if (ok) markCopied(message.id);
      } catch { /* Clipboard may be unavailable. */ }
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(message.content).then(() => markCopied(message.id)).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  function rateAnswer(message: Message, value: "up" | "down") {
    const next = feedback[message.id] === value ? undefined : value;
    writePublicFeedback(message.id, next);
    setFeedback(readPublicFeedback());
  }

  async function runAdmin(action: (signal: AbortSignal) => Promise<void>) {
    if (access !== "live" || !token || adminActions.current) return;
    const controller = new AbortController();
    adminActions.current = controller;
    setAdminBusy(true);
    setAdminError("");
    try {
      await action(controller.signal);
      if (!controller.signal.aborted) await refresh();
    } catch (error) {
      if (controller.signal.aborted) return;
      setAdminError(errorText(error));
      if (error instanceof NotebookError && [401, 403].includes(error.status)) setAuthorizedToken("");
      if (publicAccessRevoked(error)) void refresh();
    } finally {
      if (adminActions.current === controller) adminActions.current = null;
      if (!controller.signal.aborted) setAdminBusy(false);
    }
  }

  function removeConfirmed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!removal) return;
    const { kind, id } = removal;
    setRemoval(undefined);
    void runAdmin(async (signal) => {
      await publicNotebookApi.remove(kind, id, token, signal);
      if (signal.aborted) return;
      setDetail((current) => {
        if (!current) return current;
        if (kind === "sources") return { ...current, sources: current.sources.filter((source) => source.id !== id) };
        const index = current.messages.findIndex((message) => message.id === id && message.role === "user");
        if (index === -1) return current;
        const answer = current.messages[index + 1];
        return { ...current, messages: current.messages.filter((message) => message.id !== id && !(answer?.role === "assistant" && message.id === answer.id)) };
      });
      if (kind === "messages") writePublicHistory();
      if (kind === "sources") setEvidence((current) => current?.citation.source_id === id ? { citation: current.citation, displayNumber: current.displayNumber, removed: true } : current);
    });
  }

  function repeatQuestion(question: string) {
    setRetry(undefined);
    setChatError("");
    setQuery(question);
    setPanel("chat");
    requestAnimationFrame(() => questionInput.current?.focus());
  }

  function jumpToTurnSources(turnMessageId: string) {
    setFocusedTurnId(turnMessageId);
    setLeftOpen(true);
    setPanel("sources");
  }

  function scrollToBottom() {
    const el = thread.current;
    if (!el) return;
    stickToEnd.current = true;
    setShowJumpBottom(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }

  const activeEvidenceKey = evidence ? `${evidence.citation.source_id}:${evidence.citation.n}` : undefined;

  function renderAnswer(
    message: Message,
    progress?: string,
    question?: string,
    stopped?: boolean,
    liveMeta?: { searchQueries: string[]; searchSourcesCount: number },
  ) {
    const waiting = pendingPublicMessage(message) && !stopped;
    const suggested = suggestions[message.id] ?? [];
    const copied = copiedId === message.id;
    const savedAsNote = savedNoteId === message.id;
    const intentQueries = liveMeta?.searchQueries.length ? liveMeta.searchQueries : (message.search_queries ?? []);
    const webSourceCount = liveMeta ? liveMeta.searchSourcesCount : (message.search_source_ids?.length ?? 0);
    const showSearchTrace = Boolean(liveMeta || intentQueries.length > 0 || webSourceCount > 0);
    const traceOpen = waiting || Boolean(expandedTraces[message.id]);
    const traceSummaryParts = [
      webSourceCount > 0 ? `已检索 ${webSourceCount} 份网页来源` : "联网检索",
      intentQueries.length > 0 ? `${intentQueries.length} 个检索方向` : "",
    ].filter(Boolean);

    return (
      <div className={p.answerBlock}>
        {showSearchTrace ? (
          <div className={p.traceShell} data-streaming={waiting ? "true" : undefined} data-open={traceOpen ? "true" : undefined}>
            <button
              type="button"
              className={p.traceSummaryBtn}
              aria-expanded={traceOpen}
              onClick={() => setExpandedTraces((current) => ({ ...current, [message.id]: !traceOpen }))}
            >
              <span className={p.traceSummaryLeft}>
                {waiting ? (
                  <IconSparkles size={13} className={p.sparkleSpin} />
                ) : (
                  <span className={p.answerDot} aria-hidden="true" />
                )}
                {waiting ? (
                  <span className={p.shimmerText}>
                    {webSourceCount > 0
                      ? `已检索 ${webSourceCount} 份网页来源`
                      : (intentQueries.length ? "正在全网检索相关资料…" : "正在拆解研究方向…")}
                  </span>
                ) : (
                  <span>{traceSummaryParts.join(" · ")}</span>
                )}
              </span>
              <span className={p.traceChevron}>
                <IconChevronDown size={13} />
              </span>
            </button>

            {traceOpen && (
              <div className={p.traceBody}>
                {intentQueries.length > 0 && (
                  <div className={p.intentChips} aria-label="检索方向">
                    {intentQueries.map((q, index) => (
                      <span
                        key={q}
                        className={p.intentChip}
                        style={{ "--chip-delay": `${index * 65}ms` } as CSSProperties}
                      >
                        {q}
                      </span>
                    ))}
                  </div>
                )}
                {!waiting && webSourceCount > 0 && (
                  <div className={p.traceBodyFoot}>
                    <button type="button" className={p.traceLinkBtn} onClick={() => jumpToTurnSources(message.id)}>
                      查看左侧 {webSourceCount} 份来源 →
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className={p.answerHeader}>
            <span className={p.answerByline}>
              <span className={`${p.answerDot} ${waiting ? p.answerDotPulse : ""}`} aria-hidden="true" />
              {waiting ? "正在生成回答" : "FinDesk 研究回答"}
            </span>
          </div>
        )}

        {waiting && !message.content && (
          <div className={p.thinkingCard} role="status">
            <div className={p.thinkingStatus}>
              <IconSparkles size={13} className={p.sparkleSpin} />
              <span className={p.shimmerText}>{progress || "正在整理原文证据…"}</span>
            </div>
            <div className={p.thinkingSkeleton} aria-hidden="true">
              <span className={`${p.skeletonLine} ${p.skeletonW95}`} />
              <span className={`${p.skeletonLine} ${p.skeletonW75}`} />
              <span className={`${p.skeletonLine} ${p.skeletonW50}`} />
            </div>
          </div>
        )}
        {stopped && (
          <div className={p.warnBanner} role="status">
            <span>已停止生成，可继续编辑或重新提问</span>
            {question && <button type="button" className={p.linkBtn} onClick={() => repeatQuestion(question)}>重问</button>}
          </div>
        )}
        {message.status === "cancelled" && (
          <div className={p.warnBanner}>
            <span>本轮回答已中断。</span>
            {question && <button type="button" className={p.linkBtn} disabled={!canAsk} onClick={() => void submitQuestion(question)}>重新回答</button>}
          </div>
        )}
        {message.status === "failed" && (
          <div className={p.warnBanner}>
            <span>本轮回答未完成。</span>
            {question && <button type="button" className={p.linkBtn} disabled={!canAsk} onClick={() => void submitQuestion(question)}>重新回答</button>}
          </div>
        )}
        {message.content && (
          <div className={p.answerProse} data-streaming={waiting ? "true" : undefined}>
            <ResearchText
              content={message.content}
              citations={message.citations}
              open={openEvidence}
              renumber
              activeKey={activeEvidenceKey}
            />
            {waiting && <span className={p.streamingTail} aria-hidden="true" />}
          </div>
        )}
        {!waiting && !stopped && question && published && (
          <div className={p.actionBar}>
            <div className={p.actionGroup}>
              {message.content && (
                <button type="button" className={p.actionGhostBtn} data-copied={copied ? "true" : undefined} onClick={() => copyAnswer(message)}>
                  {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
                  {copied ? "已复制" : "复制"}
                </button>
              )}
              {message.status === "completed" && (
                <button type="button" className={p.actionGhostBtn} data-copied={savedAsNote ? "true" : undefined} onClick={() => saveAnswerAsNote(message, question)}>
                  {savedAsNote ? <IconCheck size={13} /> : <IconBookmark size={13} />}
                  {savedAsNote ? "已存笔记" : "存笔记"}
                </button>
              )}
              {message.status === "completed" && (
                <button
                  type="button"
                  className={p.actionGhostBtn}
                  onClick={() => {
                    setStudioRequest({ messageId: message.id });
                    setRightOpen(true);
                    setPanel("studio");
                    setEvidence(undefined);
                    requestAnimationFrame(() => document.getElementById("public-studio-heading")?.focus());
                  }}
                >
                  <IconSparkles size={13} /> Studio 整理
                </button>
              )}
            </div>
            <div className={p.actionIconGroup}>
              <button type="button" className={p.actionIconOnly} onClick={() => repeatQuestion(question)} title="填入输入框重新提问" aria-label="重新提问">
                <IconRotateCcw size={13} />
              </button>
              <button
                type="button"
                className={p.actionIconOnly}
                aria-pressed={feedback[message.id] === "up"}
                aria-label="回答有用"
                title="回答有用"
                onClick={() => rateAnswer(message, "up")}
              >
                <IconThumbUp size={13} />
              </button>
              <button
                type="button"
                className={p.actionIconOnly}
                aria-pressed={feedback[message.id] === "down"}
                aria-label="回答无用"
                title="回答无用"
                onClick={() => rateAnswer(message, "down")}
              >
                <IconThumbDown size={13} />
              </button>
            </div>
          </div>
        )}
        {!waiting && !stopped && suggested.length > 0 && (
          <div className={p.followupStrip} aria-label="推荐追问">
            {suggested.map((item, index) => (
              <button
                type="button"
                key={item}
                className={p.followupChip}
                style={{ "--chip-delay": `${60 + index * 65}ms` } as CSSProperties}
                disabled={!canAsk}
                onClick={() => void submitQuestion(item)}
              >
                <IconCornerDownRight size={12} /> {item}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Group flat messages into clean Q&A turns.
  const turns: { user?: PublicMessage; assistant?: PublicMessage; index: number }[] = [];
  if (detail) {
    const msgs = detail.messages;
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.role === "user") {
        const next = msgs[i + 1]?.role === "assistant" ? msgs[i + 1] : undefined;
        turns.push({ user: m, assistant: next, index: turns.length });
        if (next) i++;
      } else {
        turns.push({ assistant: m, index: turns.length });
      }
    }
  }
  const myQuestionSet = new Set(myQuestions);
  const myTurnCount = turns.filter((turn) => turn.user && myQuestionSet.has(turn.user.content)).length;
  const visibleTurns = onlyMine && myTurnCount > 0
    ? turns.filter((turn) => turn.user && myQuestionSet.has(turn.user.content))
    : turns;

  const quotaLow = usage ? usage.chat_limit - usage.chat_used <= 5 : false;

  const emptyReason = (() => {
    if (errorStatus === 401 || errorStatus === 403) {
      return {
        title: "需要登录后才能访问该笔记本",
        hint: readError || "当前会话未登录或没有访问权限，请先登录或切换其他工作区。",
      };
    }
    if (errorStatus === 404) {
      return {
        title: "公开研究笔记本尚未发布",
        hint: "当前环境未启用公开笔记本（服务端返回 404），你可以先体验离线演示笔记本，或前往个人工作区使用完整知识库。",
      };
    }
    if (errorStatus === 503) {
      return {
        title: "公开笔记本云端存储尚未配置",
        hint: "当前未连接云端公开笔记本数据库（HTTP 503），可先进入演示模式或使用本地 Personal-Agent 知识库。",
      };
    }
    return {
      title: access === "closed" ? "研究笔记本当前不可访问" : "暂时无法连接研究笔记本服务",
      hint: readError || "请确认后端服务运行正常，或点击下方「体验演示笔记本」先行浏览。",
    };
  })();

  return (
    <main className={`${s.desk} ${s.publicDesk} ${p.publicShell}`} aria-label="FinDesk 研究笔记本">
      <ProductNav
        active="notebook"
        subtitle={demo ? "演示模式" : "公开研究笔记本"}
        rightSlot={
          <div className={p.topbarRight}>
            {usage && (
              <span
                className={p.quotaPill}
                data-low={quotaLow ? "true" : undefined}
                title={`今日问答 ${usage.chat_used}/${usage.chat_limit}`}
              >
                今日 {usage.chat_used}/{usage.chat_limit}
              </span>
            )}
            {detail && (
              <div className={p.panelToggles}>
                <button
                  type="button"
                  className={p.iconToggle}
                  aria-pressed={leftOpen}
                  onClick={() => setLeftOpen((value) => !value)}
                  title={leftOpen ? "收起左侧来源栏" : "展开左侧来源栏"}
                >
                  <IconPanelLeft size={14} /> 来源
                </button>
                <button
                  type="button"
                  className={p.iconToggle}
                  aria-pressed={rightOpen}
                  onClick={() => setRightOpen((value) => !value)}
                  title={rightOpen ? "收起右侧 Studio" : "展开右侧 Studio"}
                >
                  <IconPanelRight size={14} /> Studio
                </button>
              </div>
            )}
          </div>
        }
      />

      {readError && detail && (
        <div className={p.statusBanner} role="status">
          <span>暂时无法同步最新记录，正在显示缓存。</span>
          <button type="button" className={p.linkBtn} onClick={() => void refresh()}>重新同步</button>
        </div>
      )}
      {adminError && <div className={p.statusBanner} role="alert"><span>{adminError}</span></div>}

      {!detail ? (
        access === "checking" ? (
          <>
            <div className={p.mobileTabs} aria-hidden="true">
              <button type="button" disabled>来源</button>
              <button type="button" aria-pressed="true" disabled>问答</button>
              <button type="button" disabled>Studio</button>
            </div>
            <div className={p.workspace} data-active="chat" data-left="open" data-right="open" role="status" aria-label="正在打开研究笔记本">
              <aside className={`${p.cardPanel} ${p.sourcesPanel}`} aria-hidden="true">
                <div className={p.cardHeader}>
                  <span className={`${p.skeletonLine} ${p.skeletonW40}`} />
                </div>
                <div className={p.skeletonBody}>
                  <div className={p.sourceRowSkeleton}><span className={`${p.skeletonLine} ${p.skeletonW85}`} /><span className={`${p.skeletonLine} ${p.skeletonW60}`} /></div>
                  <div className={p.sourceRowSkeleton}><span className={`${p.skeletonLine} ${p.skeletonW75}`} /><span className={`${p.skeletonLine} ${p.skeletonW50}`} /></div>
                  <div className={p.sourceRowSkeleton}><span className={`${p.skeletonLine} ${p.skeletonW85}`} /><span className={`${p.skeletonLine} ${p.skeletonW65}`} /></div>
                </div>
              </aside>
              <section className={`${p.cardPanel} ${p.chatPanel}`}>
                <div className={p.cardHeader}>
                  <span className={`${p.skeletonLine} ${p.skeletonW30}`} />
                </div>
                <div className={p.skeletonChatBody}>
                  <div className={p.loadingStatusPill}>
                    <span className={`${p.answerDot} ${p.answerDotPulse}`} aria-hidden="true" />
                    <span>正在打开研究笔记本…</span>
                  </div>
                  <div className={p.skeletonProse}>
                    <span className={`${p.skeletonLine} ${p.skeletonW70}`} />
                    <span className={`${p.skeletonLine} ${p.skeletonW95}`} />
                    <span className={`${p.skeletonLine} ${p.skeletonW85}`} />
                    <span className={`${p.skeletonLine} ${p.skeletonW60}`} />
                  </div>
                </div>
                <div className={p.composerDock} aria-hidden="true">
                  <div className={p.composerInner}>
                    <div className={p.skeletonComposer} />
                  </div>
                </div>
              </section>
              <aside className={`${p.cardPanel} ${p.studioPanel}`} aria-hidden="true">
                <div className={p.cardHeader}>
                  <span className={`${p.skeletonLine} ${p.skeletonW30}`} />
                </div>
                <div className={p.skeletonBody}>
                  <div className={p.skeletonTileGrid}>
                    <div className={p.skeletonTile} />
                    <div className={p.skeletonTile} />
                    <div className={p.skeletonTile} />
                    <div className={p.skeletonTile} />
                    <div className={p.skeletonTile} />
                    <div className={p.skeletonTile} />
                  </div>
                </div>
              </aside>
            </div>
          </>
        ) : (
          <div className={p.pageEmpty}>
            <div className={p.pageEmptyIcon} aria-hidden="true">
              <IconBookOpen size={20} />
            </div>
            <h2 style={{ fontSize: 17, fontWeight: 700, color: "#0f172a" }}>{emptyReason.title}</h2>
            <p role="status" style={{ fontSize: 13, lineHeight: 1.6 }}>{emptyReason.hint}</p>
            {lastCheckedAt && (
              <div style={{ fontSize: 11.5, color: "#64748b" }}>
                上次检测 {lastCheckedAt}{errorStatus ? ` · HTTP ${errorStatus}` : ""}
              </div>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 8, marginTop: 4 }}>
              <Link href="/v4/notebook/public?demo=1" className={p.primaryBtn} style={{ textDecoration: "none" }}>
                体验演示笔记本 →
              </Link>
              <button
                type="button"
                className={p.outlineBtn}
                disabled={retrying}
                onClick={() => void refresh()}
              >
                {retrying ? "正在重新读取…" : "重新读取"}
              </button>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 12, marginTop: 4, fontSize: 12 }}>
              <Link href="/chat" className={p.linkBtn}>前往 Chat-Bot</Link>
              <Link href="/agent?tab=knowledge" className={p.linkBtn}>打开 Personal-Agent 知识库</Link>
              <Link href="/landing" className={p.linkBtn}>返回首页</Link>
            </div>
          </div>
        )
      ) : (
        <>
          <nav className={p.mobileTabs} aria-label="笔记本分区">
            <button type="button" aria-pressed={panel === "sources"} onClick={() => setPanel("sources")}>
              来源 ({displayedSearchSources.length})
            </button>
            <button type="button" aria-pressed={panel === "chat"} onClick={() => setPanel("chat")}>
              问答 ({turns.length})
            </button>
            <button type="button" aria-pressed={panel === "studio"} onClick={() => setPanel("studio")}>
              Studio
            </button>
          </nav>

          <div
            className={p.workspace}
            data-active={panel}
            data-left={leftOpen ? "open" : "closed"}
            data-right={rightOpen ? "open" : "closed"}
          >
            {/* ── Left Panel: Web Sources (2-line compact NotebookLM-style rows) ── */}
            <section className={`${p.cardPanel} ${p.sourcesPanel}`}>
              <div className={p.cardHeader}>
                <div className={p.cardHeaderTitle}>
                  <h2>来源</h2>
                  <span className={p.countBadge}>{displayedSearchSources.length}</span>
                </div>
                <div className={p.groupHeaderMeta}>
                  {focusedTurn && (
                    <button type="button" className={p.microToggleBtn} onClick={() => setFocusedTurnId(undefined)}>
                      返回最新
                    </button>
                  )}
                  {displayedSearchQueries.length > 0 && (
                    <button
                      type="button"
                      className={p.microToggleBtn}
                      aria-expanded={sidebarQueriesOpen}
                      onClick={() => setSidebarQueriesOpen((value) => !value)}
                    >
                      检索词 {displayedSearchQueries.length}
                    </button>
                  )}
                </div>
              </div>

              <div className={p.cardBody}>
                {isSearchingWeb && (
                  <div className={p.searchLiveBanner} role="status">
                    <IconSparkles size={13} className={p.sparkleSpin} />
                    <span className={p.shimmerText}>
                      {displayedSearchSources.length
                        ? `已检索 ${displayedSearchSources.length} 份网页资料…`
                        : (displayedSearchQueries.length ? "正在全网检索相关资料…" : "正在拆解研究方向…")}
                    </span>
                  </div>
                )}

                {(sidebarQueriesOpen || isSearchingWeb) && displayedSearchQueries.length > 0 && (
                  <div className={p.sidebarIntentStrip} aria-label="检索方向">
                    {displayedSearchQueries.map((q, index) => (
                      <span
                        key={q}
                        className={p.sidebarIntentChip}
                        style={{ "--chip-delay": `${index * 65}ms` } as CSSProperties}
                        title={q}
                      >
                        {q}
                      </span>
                    ))}
                  </div>
                )}

                {!displayedSearchSources.length && !isSearchingWeb ? (
                  <div className={p.searchEmptyBox}>
                    提问后将自动全网检索最新一手资料，点击任意条目即可查看原文与来源细节。
                  </div>
                ) : displayedSearchSources.length === 0 ? (
                  <div className={p.sourceRowList}>
                    {Array.from({ length: 3 }).map((_, idx) => (
                      <div
                        key={`skeleton-${idx}`}
                        className={p.sourceRowSkeleton}
                        style={{ "--row-delay": `${idx * 40}ms` } as CSSProperties}
                        aria-hidden="true"
                      >
                        <span className={`${p.skeletonLine} ${idx % 2 === 0 ? p.skeletonW85 : p.skeletonW70}`} />
                        <span className={`${p.skeletonLine} ${p.skeletonW60}`} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div key={searchDrawerScope} className={`${p.sourceRowList} ${p.webSourceDrawer}`}>
                    {displayedSearchSources.map((source, index) => {
                      const summary = [
                        source.site_name,
                        source.excerpt || source.published_at?.slice(0, 10) || source.url,
                      ].filter(Boolean).join(" · ");
                      return (
                        <button
                          type="button"
                          key={`${searchDrawerScope}:${source.id}`}
                          className={p.sourceRowCard}
                          style={{ "--row-delay": `${Math.min(index, 10) * 34}ms` } as CSSProperties}
                          data-active={activeSourceId === source.id ? "true" : undefined}
                          onClick={(event) => openEvidence({ n: 0, source_id: source.id, title: source.title, url: source.url }, event.currentTarget)}
                        >
                          <span className={p.sourceRowLine1}>
                            <SourceFavicon src={source.site_icon} />
                            <span className={p.sourceRowTitle}>{source.title}</span>
                          </span>
                          <span className={p.sourceRowLine2}>
                            <span className={p.sourceRowSummary}>{summary}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* ── Center Panel: Chat & Questioning ── */}
            <section className={`${p.cardPanel} ${p.chatPanel}`}>
              <div className={p.cardHeader}>
                <div className={p.cardHeaderTitle}>
                  <h2>研究问答</h2>
                  <span className={p.countBadge}>{turns.length} 轮</span>
                </div>
                <div className={p.chatHeaderActions}>
                  {myTurnCount > 0 && (
                    <button
                      type="button"
                      className={p.filterPill}
                      aria-pressed={onlyMine}
                      onClick={() => setOnlyMine((value) => !value)}
                    >
                      {onlyMine ? `仅看我问的 (${myTurnCount})` : "全部记录"}
                    </button>
                  )}
                  <button type="button" className={p.ghostBtn} onClick={() => void refresh()} title="刷新">
                    <IconRefresh size={13} /> 刷新
                  </button>
                </div>
              </div>

              <div className={p.threadWrap}>
                <div
                  className={p.threadScroll}
                  ref={thread}
                  onScroll={(event) => {
                    const el = event.currentTarget;
                    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
                    stickToEnd.current = atEnd;
                    setShowJumpBottom(!atEnd);
                  }}
                >
                  <div className={p.threadInner}>
                    {!visibleTurns.length && !currentLive && (
                      <div className={p.emptyHero}>
                        <h3>{demo ? "腾讯财报怎么说？" : "输入问题，即刻全网研究"}</h3>
                        <p>
                          每次提问都会自动拆解方向并全网检索最新资料，所有结论均附带可核对的原文引文。
                        </p>
                        {canAsk && examples.length > 0 && (
                          <div className={p.emptyPrompts}>
                            {examples.map(({ label, query: example }) => (
                              <button
                                key={label}
                                type="button"
                                className={p.emptyPromptBtn}
                                onClick={() => void submitQuestion(example)}
                              >
                                <div>
                                  <strong>{label}</strong>
                                  <small>{example}</small>
                                </div>
                                <IconSend size={14} />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {visibleTurns.map(({ user, assistant, index }) => (
                      <div className={p.turnBlock} key={user?.id ?? assistant?.id ?? index}>
                        {user && (
                          <div>
                            {(myQuestionSet.has(user.content) || isAdmin) && (
                              <div className={p.userMeta}>
                                {myQuestionSet.has(user.content) && <span>我的提问</span>}
                                {isAdmin && (
                                  <button type="button" className={p.linkBtn} disabled={adminBusy} onClick={() => setRemoval({ kind: "messages", id: user.id })}>
                                    删除本轮
                                  </button>
                                )}
                              </div>
                            )}
                            <div className={p.userRow}>
                              <div className={p.userBubble}>{user.content}</div>
                            </div>
                          </div>
                        )}
                        {assistant && renderAnswer(assistant, assistant.progress, user?.content)}
                      </div>
                    ))}

                    {currentLive && (
                      <div className={`${p.turnBlock} ${p.turnEnter}`}>
                        <div>
                          <div className={p.userMeta}><span>本次提问</span></div>
                          <div className={p.userRow}>
                            <div className={p.userBubble}>{currentLive.question.query}</div>
                          </div>
                        </div>
                        {renderAnswer(
                          currentLive.done ?? { id: currentLive.question.id, role: "assistant", status: "streaming", content: currentLive.content, citations: currentLive.citations },
                          currentLive.progress,
                          currentLive.question.query,
                          currentLive.stopped,
                          {
                            searchQueries: currentLive.searchQueries,
                            searchSourcesCount: currentLive.searchSources.length,
                          },
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {showJumpBottom && (turns.length > 0 || currentLive) && (
                  <button type="button" className={p.scrollBottomBtn} onClick={scrollToBottom}>
                    <IconArrowDown size={13} /> {isStreaming ? "查看生成进度" : "回到底部"}
                  </button>
                )}
              </div>

              <form className={p.composerDock} onSubmit={ask}>
                <div className={p.composerInner}>
                  {chatError && (
                    <p className={p.composerError} role="alert">
                      {chatError}
                    </p>
                  )}

                  <div className={p.composerCard}>
                    <label className={p.srOnly} htmlFor="public-question">输入研究问题</label>
                    <textarea
                      id="public-question"
                      ref={questionInput}
                      className={p.composerInput}
                      rows={1}
                      maxLength={4000}
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      onKeyDown={handleComposerKeyDown}
                      placeholder="输入研究问题，回车发送…"
                    />
                    <div className={p.composerFooter}>
                      <div className={p.composerActions}>
                        {isStreaming ? (
                          <button type="button" className={p.stopBtn} onClick={cancelLive}>
                            <IconStop size={12} /> 停止
                          </button>
                        ) : (
                          <button className={p.sendBtn} type="submit" disabled={!canAsk || !draftQuestion} aria-label={retryTarget ? "重试提问" : "发送提问"}>
                            <IconSend size={13} /> {retryTarget ? "重试" : "提问"}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </form>
            </section>

            {/* ── Right Panel: Studio & Evidence ── */}
            {evidence && <div className={p.evidenceBackdrop} onClick={closeEvidence} aria-hidden="true" />}
            <section className={`${p.cardPanel} ${p.studioPanel}`} data-evidence={Boolean(evidence)}>
              {evidence && <div className={p.sheetHandle} aria-hidden="true" />}
              <div className={p.cardHeader}>
                <div className={p.cardHeaderTitle}>
                  <h2 id="public-studio-heading" tabIndex={-1}>{evidence ? "来源证据" : "Studio"}</h2>
                </div>
                {evidence && (
                  <button type="button" className={p.ghostBtn} onClick={closeEvidence}>
                    <IconX size={14} /> 关闭证据
                  </button>
                )}
              </div>
              <div className={p.cardBody}>
                {evidence && (
                  <EvidencePanel
                    {...evidence}
                    demo={demo}
                    retry={() => void loadSource(evidence.citation, evidence.displayNumber)}
                  />
                )}
                <div hidden={Boolean(evidence)}>
                  <PublicNotebookStudio
                    demo={demo}
                    api={api}
                    sessionId={sessionId}
                    notes={notes.map(({ id, title, excerpt }) => ({ id, title, excerpt }))}
                    turns={studioTurns(detail.messages)}
                    requestedId={studioRequest?.messageId}
                    openCitation={openEvidence}
                    onNoteCreated={(note) => setDetail((current) => current && {
                      ...current,
                      sources: [note, ...current.sources.filter((item) => item.id !== note.id)],
                    })}
                  />
                </div>
              </div>
            </section>
          </div>
        </>
      )}

      <dialog ref={removeDialog} className={p.dialog} onClose={() => setRemoval(undefined)} aria-labelledby="public-remove-title">
        <form onSubmit={removeConfirmed}>
          <h2 id="public-remove-title">{removal?.kind === "sources" ? "删除来源？" : "删除这轮问答？"}</h2>
          <p>{removal?.kind === "sources" ? "此来源的正文将被移除。" : "这条问题及其回答将从看板中移除。"}</p>
          <div className={p.dialogActions}>
            <button type="button" className={p.outlineBtn} onClick={() => setRemoval(undefined)} autoFocus>取消</button>
            <button className={p.primaryBtn}>确认删除</button>
          </div>
        </form>
      </dialog>
    </main>
  );
}
