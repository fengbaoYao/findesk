"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useLanguage } from "@/components/language-provider";
import { ProductNav } from "@/components/product-nav";
import { AgentAoraAvatar } from "@/components/aora/agent-aora-avatar";
import { ChatOnboardingTour } from "@/components/chat-bot/chat-onboarding-tour";
import { SaveKnowledgeModal, type KnowledgeSeedDraft } from "@/components/studio/save-knowledge-modal";
import { HandoffMonitorsModal, type MonitorHandoffSource } from "@/components/studio/handoff-monitors-modal";
import { buildDelegatedPromptForRole, getRolePreset, recommendRolePresetForTask, resolveBotAppearance } from "@/lib/aora/personas";
import { delegateFromChat, listBots, type BotProfile } from "@/lib/financial-bot/client";
import {
  IconArrowDown,
  IconBell,
  IconBookmark,
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconCornerDownRight,
  IconExternalLink,
  IconPanelLeft,
  IconPanelRight,
  IconPlus,
  IconRotateCcw,
  IconSend,
  IconSparkles,
  IconStop,
  IconTrash,
  IconX,
} from "@/components/studio/icons";
import { sameWatchSymbol, useWatchlistWithPrices } from "@/lib/chat-bot/watchlist";
import { deriveSessionTitle } from "@/lib/chat-bot/session-title";
import {
  fmt,
  streamV3BotQuery,
  suggestKnowledgeSave,
  type AgentResult,
  type AnalystLens,
  type V3BotMetrics,
  type V3BotPlanStep,
  type V3BotSource,
} from "@/lib/v2/api";
import type { AgentHistoryTurn } from "@/lib/types";
import {
  DEMO_ANSWER,
  DEMO_DATE,
  DEMO_EVIDENCE,
  DEMO_FOLLOW_UP,
  DEMO_METRICS,
  DEMO_QUESTION,
  TENCENT,
  formatDemoSnapshotAge,
  localizeStockName,
  parseStockCode,
} from "@/lib/findesk-v3";
import s from "./chat-workspace.module.css";

type Turn = {
  id: string;
  question: string;
  answer: string;
  symbol?: string;
  lens?: AnalystLens;
  streaming?: boolean;
  stopped?: boolean;
  progress?: string;
  lanes?: string[];
  plan?: V3BotPlanStep[];
  targets?: { code: string; name: string }[];
  sources?: V3BotSource[];
  metrics?: V3BotMetrics | null;
  followups?: string[];
  elapsedMs?: number;
  result?: AgentResult | null;
  error?: string;
};

type ChatSession = {
  id: string;
  title: string;
  updatedAt: string;
  symbol?: string;
  turns: Turn[];
};

const SESSIONS_KEY = "findesk:chat:sessions:v1";
const LENS_STORAGE_KEY = "findesk:chat:lens:v1";
const DRAFT_KEY_PREFIX = "findesk:chat:draft:v1:";
const LATEST_DRAFT_KEY = "findesk:chat:draft:v1:__latest__";
const RESEARCH_HANDOFF_KEY = "findesk:chat:research-handoff:v1";
const VALID_LENS = new Set<AnalystLens>(["default", "buy_side", "short_seller", "macro_risk"]);
const MAX_QUERY_LENGTH = 1000;
const HARD_PASTE_CAP = 2000;

type ResearchHandoffContext = {
  researchQuery: string;
  summary: string;
  symbol?: string;
  followUp?: string;
};

type PendingKnowledgePush = {
  turnId: string;
  draft: KnowledgeSeedDraft;
  meta: {
    autoReason?: string;
    autoCategory?: string;
    sourceQuery?: string;
    sourceAnswer?: string;
  };
  status: "pending" | "saved" | "dismissed";
};

const HERO_CARDS_ZH: Array<{
  tag: string;
  title: string;
  desc: string;
  tone?: "emerald" | "amber";
  action: "ask" | "schedule";
  query?: string;
}> = [
  {
    tag: "示例 · 个股估值",
    title: "“腾讯控股最新股价、PE 与技术面怎么样？”",
    desc: "点击直接体验实时行情、多空技术指标与原文引文溯源",
    action: "ask",
    query: "腾讯控股（00700.HK）最新股价、市盈率和技术面走势怎么样？",
  },
  {
    tag: "示例 · 财报对比",
    title: "“对比苹果和微软最新财报及估值水平”",
    desc: "US.AAPL vs US.MSFT 成长质量与盈利表现同口径对比",
    action: "ask",
    query: "对比苹果（US.AAPL）和微软（US.MSFT）最新财报与估值表现",
  },
  {
    tag: "示例 · 盘面热点",
    title: "“今天 A 股与港股有哪些核心领涨主线？”",
    desc: "盘面主线板块、今日最新催化与关联标的列表",
    action: "ask",
    query: "A股和港股今天有哪些核心市场热点与领涨板块？",
  },
  {
    tag: "盯盘中心",
    title: "前往「定时盯盘」设置涨跌幅与公告监控",
    desc: "达到条件后自动提醒，并可让 AI 在后台自动复核原因",
    tone: "amber",
    action: "schedule",
  },
];

const HERO_CARDS_EN: typeof HERO_CARDS_ZH = [
  {
    tag: "Sample · Valuation",
    title: "\"How are Tencent's latest price, PE & technicals?\"",
    desc: "Live quote, multi-horizon indicators & verifiable citations",
    action: "ask",
    query: "What are the latest share price, valuation multiples, and technicals for Tencent (00700.HK)?",
  },
  {
    tag: "Sample · Peers",
    title: "\"Compare Apple vs Microsoft latest earnings & multiples\"",
    desc: "US.AAPL vs US.MSFT growth quality and profitability side-by-side",
    action: "ask",
    query: "Compare Apple (US.AAPL) and Microsoft (US.MSFT) on latest earnings and valuation multiples.",
  },
  {
    tag: "Sample · Market Themes",
    title: "\"What are today's leading themes in China & HK markets?\"",
    desc: "Sector catalysts, fund flows & linked constituent stocks",
    action: "ask",
    query: "What are today's top market hotspots and leading sectors in A-shares and Hong Kong equities?",
  },
  {
    tag: "Watch Alerts",
    title: "Set price & filing alerts in Watch Center",
    desc: "Get notified on moves and auto-dispatch Personal-Agent sandbox follow-ups",
    tone: "amber",
    action: "schedule",
  },
];

const LENS_OPTIONS_ZH: Array<{ id: AnalystLens; label: string; desc: string }> = [
  { id: "default", label: "默认视角", desc: "中立客观：综合利好与风险，给出均衡结论" },
  { id: "buy_side", label: "买方多头", desc: "看涨视角：重点找增长亮点、竞争优势与上涨空间" },
  { id: "short_seller", label: "做空排雷", desc: "挑刺排雷：专查财务水分、利润下滑与潜在风险" },
  { id: "macro_risk", label: "宏观风控", desc: "风险压力测试：评估利率、政策与大盘下跌时的抗跌性" },
];

const LENS_OPTIONS_EN: Array<{ id: AnalystLens; label: string; desc: string }> = [
  { id: "default", label: "Balanced", desc: "Objective synthesis weighing catalysts and risks evenly" },
  { id: "buy_side", label: "Buy-Side", desc: "Bullish focus on growth drivers, moat, and upside catalysts" },
  { id: "short_seller", label: "Short-Seller", desc: "Risk-first scrutiny on accounting quality, margin drag, and downside" },
  { id: "macro_risk", label: "Macro Risk", desc: "Stress-test sensitivity to rates, policy, and drawdown regimes" },
];

const KIND_LABELS_ZH: Record<V3BotSource["kind"], string> = {
  ifind: "同花顺实时",
  quote: "报价",
  analysis: "行情技术",
  valuation: "估值",
  news: "资讯",
  hotspot: "热点",
  sec: "SEC 财报",
  web: "全网",
};

const KIND_LABELS_EN: Record<V3BotSource["kind"], string> = {
  ifind: "iFinD Live",
  quote: "Quote",
  analysis: "Technicals",
  valuation: "Valuation",
  news: "News",
  hotspot: "Hotspots",
  sec: "SEC Filings",
  web: "Web",
};

const demoSources: V3BotSource[] = DEMO_EVIDENCE.map((ev, idx) => ({
  id: `demo-src-${idx + 1}`,
  n: idx + 1,
  kind: idx === 0 ? "quote" : idx === 1 ? "analysis" : "web",
  title: ev.label,
  source: `演示快照 · ${DEMO_DATE}`,
  url: ev.url ?? null,
  data_as_of: DEMO_DATE,
  retrieved_at: `${DEMO_DATE}T09:00:00+08:00`,
  excerpt: ev.detail,
  content: ev.detail,
  freshness: "recent",
}));

const demoThread: Turn[] = [
  {
    id: "demo-1",
    question: DEMO_QUESTION,
    answer: DEMO_ANSWER,
    symbol: TENCENT.code,
    sources: demoSources,
    followups: [DEMO_FOLLOW_UP, "从均线和 RSI 看腾讯技术面企稳了吗？"],
  },
];

let uidSeq = 0;
function nextTurnId() {
  uidSeq += 1;
  return `chat-t-${Date.now().toString(36)}-${uidSeq}`;
}

function nextSessionId() {
  return `chat-s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function kindLabel(kind: V3BotSource["kind"], isEn = false) {
  return (isEn ? KIND_LABELS_EN : KIND_LABELS_ZH)[kind] ?? (isEn ? "Source" : "来源");
}

function sourceFreshnessInfo(
  src?: Pick<V3BotSource, "freshness" | "data_as_of">,
  isEn = false,
): {
  tone: "today" | "recent" | "older" | "undated";
  label: string;
} | null {
  if (!src) return null;
  if (src.freshness === "today") return { tone: "today", label: isEn ? "Today" : "今日" };
  const datePart = (src.data_as_of || "").slice(0, 10);
  if (src.freshness === "recent") return { tone: "recent", label: datePart || (isEn ? "Recent" : "近期") };
  if (src.freshness === "older" || src.freshness === "stale") {
    return { tone: "older", label: datePart ? (isEn ? `Prior ${datePart.slice(5)}` : `历史 ${datePart.slice(5)}`) : isEn ? "Older" : "较早" };
  }
  if (src.freshness === "undated") return { tone: "undated", label: isEn ? "Undated" : "未标日期" };
  return datePart ? { tone: "recent", label: datePart.slice(5) } : null;
}

function formatMarketCap(value?: number | null, currency?: string | null, isEn = false) {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  if (currency === "USD") {
    if (value >= 1e12) return `$${(value / 1e12).toFixed(2)}T`;
    if (value >= 1e9) return `$${(value / 1e9).toFixed(1)}B`;
    return `$${(value / 1e6).toFixed(0)}M`;
  }
  return fmt.compact(value, isEn ? "en" : "zh");
}

function formatVolumeMetric(value?: number | null, code?: string, isEn = false) {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  if (isEn) {
    return `${fmt.compact(value, "en")} shares`;
  }
  const upper = (code ?? "").toUpperCase();
  if (upper.endsWith(".HK") || upper.startsWith("US.")) {
    if (value >= 1e8) return `${(value / 1e8).toFixed(2)} 亿股`;
    if (value >= 1e4) return `${(value / 1e4).toFixed(2)} 万股`;
    return `${Math.round(value).toLocaleString()} 股`;
  }
  if (value >= 1e8) return `${(value / 1e8).toFixed(2)} 亿`;
  if (value >= 1e4) return `${(value / 1e4).toFixed(2)} 万`;
  return Math.round(value).toLocaleString();
}

function formatAmountMetric(value?: number | null, currency?: string | null, isEn = false) {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  if (isEn) {
    const codeUnit = currency === "USD" ? "USD" : currency === "HKD" ? "HKD" : "CNY";
    return `${fmt.compact(value, "en")} ${codeUnit}`;
  }
  const unit = currency === "USD" ? "美元" : currency === "HKD" ? "港元" : "元";
  if (value >= 1e8) return `${(value / 1e8).toFixed(2)} 亿${unit}`;
  if (value >= 1e4) return `${(value / 1e4).toFixed(1)} 万${unit}`;
  return `${Math.round(value).toLocaleString()} ${unit}`;
}

function nowMs() {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function resolveTurnPrimarySymbol(turn?: Turn): string | undefined {
  if (!turn) return undefined;
  const payload = turn.result?.payload as
    | { stock_code?: string; targets?: Array<{ code?: string; name?: string }> }
    | undefined;
  return (
    parseStockCode(turn.targets?.[0]?.code) ??
    parseStockCode(payload?.targets?.[0]?.code) ??
    parseStockCode(payload?.stock_code) ??
    parseStockCode(turn.metrics?.stock_code) ??
    parseStockCode(turn.symbol)
  );
}

function chatHrefFor(symbol?: string) {
  const params = new URLSearchParams();
  if (symbol) params.set("symbol", symbol);
  return `/chat${params.size ? `?${params}` : ""}`;
}

function deskHrefFor(symbol?: string) {
  const params = new URLSearchParams();
  if (symbol) params.set("symbol", symbol);
  return `/chat/desk${params.size ? `?${params}` : ""}`;
}

function InlineCitationBadge({
  number,
  tipTitle,
  tipBody,
  isActive,
  onOpen,
}: {
  number: number;
  tipTitle: string;
  tipBody: string;
  isActive: boolean;
  onOpen: () => void;
}) {
  const [showTip, setShowTip] = useState(false);
  return (
    <span
      className={s.citationWrap}
      onMouseEnter={() => setShowTip(true)}
      onMouseLeave={() => setShowTip(false)}
    >
      <button
        type="button"
        className={s.citationBtn}
        data-inline-cite={number}
        data-active={isActive ? "true" : undefined}
        aria-label={`查看来源 [${number}]：${tipTitle}`}
        onFocus={() => setShowTip(true)}
        onBlur={() => setShowTip(false)}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onOpen();
        }}
      >
        {number}
      </button>
      {showTip && (
        <span className={s.citationTip} role="tooltip">
          <strong>{tipTitle}</strong>
          {tipBody && (
            <span>
              {tipBody.slice(0, 110)}
              {tipBody.length > 110 ? "…" : ""}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

export function ChatWorkspace({
  symbol,
  forceNewSession = false,
}: {
  symbol?: string;
  forceNewSession?: boolean;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>(() => nextSessionId());
  const [isDemoSample, setIsDemoSample] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState("");
  const [lens, setLens] = useState<AnalystLens>("default");
  const [turnPopover, setTurnPopover] = useState<{ turnId: string; kind: "lens" | "more" | "push" } | null>(null);
  const [composerLensOpen, setComposerLensOpen] = useState(false);
  const [collapsedHistoryTurns, setCollapsedHistoryTurns] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState(false);
  const [activeSymbol, setActiveSymbol] = useState(symbol);
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<"sessions" | "chat" | "right">("chat");
  const [showTour, setShowTour] = useState(false);
  const [focusedTurnId, setFocusedTurnId] = useState<string | undefined>();
  const [focusedCitation, setFocusedCitation] = useState<number | undefined>();
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [expandedSourcesMap, setExpandedSourcesMap] = useState<Record<string, boolean>>({});
  const [selectedSource, setSelectedSource] = useState<{ turnId: string; n: number } | null>(null);
  const [copiedId, setCopiedId] = useState<string>();
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [saveDraft, setSaveDraft] = useState<KnowledgeSeedDraft | null>(null);
  const [saveDraftTurnId, setSaveDraftTurnId] = useState<string | null>(null);
  const [saveDraftMeta, setSaveDraftMeta] = useState<{
    autoReason?: string;
    autoCategory?: string;
    sourceQuery?: string;
    sourceAnswer?: string;
  } | null>(null);
  const [knowledgePushes, setKnowledgePushes] = useState<Record<string, PendingKnowledgePush>>({});
  const [handoffSource, setHandoffSource] = useState<MonitorHandoffSource | null>(null);
  const [handoffTurnId, setHandoffTurnId] = useState<string | null>(null);
  const [actionFeedbackByTurn, setActionFeedbackByTurn] = useState<Record<string, { text: string; url?: string }>>({});
  const [dismissedActionTurns, setDismissedActionTurns] = useState<Record<string, boolean>>({});
  const [autoSuggestDisabled, setAutoSuggestDisabled] = useState(false);
  const [pushDispatchBusy, setPushDispatchBusy] = useState<string | null>(null);
  const [delegateTurn, setDelegateTurn] = useState<Turn | null>(null);
  const [delegateBots, setDelegateBots] = useState<BotProfile[]>([]);
  const [delegateBotId, setDelegateBotId] = useState<string>("");
  const [delegateBusy, setDelegateBusy] = useState(false);
  const [delegateError, setDelegateError] = useState<string | null>(null);
  const [delegateDone, setDelegateDone] = useState<{ agent_url: string; bot_name: string } | null>(null);
  const [dispatchBanner, setDispatchBanner] = useState<{ botName: string; roleName: string; agentUrl: string } | null>(null);
  const [errorToast, setErrorToast] = useState<{ turnId: string; question: string; message: string; lens?: AnalystLens } | null>(null);
  const [researchContextBanner, setResearchContextBanner] = useState<ResearchHandoffContext | null>(null);

  const controller = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const rightBodyRef = useRef<HTMLDivElement>(null);
  const stickToEnd = useRef(true);
  const copyTimer = useRef<number | undefined>(undefined);
  const startRef = useRef<number>(0);
  const autoSuggestedTurnsRef = useRef<Set<string>>(new Set());

  const isStreaming = turns.some((turn) => turn.streaming);
  const {
    items: watchlistItems,
    prices: watchlistPrices,
    loading: watchlistLoading,
    hasSymbol,
    toggleSymbol,
    mutatingCode,
  } = useWatchlistWithPrices();

  useEffect(() => {
    try {
      const savedLens = localStorage.getItem(LENS_STORAGE_KEY) as AnalystLens | null;
      if (savedLens && VALID_LENS.has(savedLens)) {
        setLens(savedLens);
      }
    } catch {
      /* Storage optional */
    }
    let loadedExisting = false;
    let resolvedActiveSessionId = activeSessionId;
    try {
      const raw = localStorage.getItem(SESSIONS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ChatSession[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const cleaned = parsed.slice(0, 20).map((sess) => ({
            ...sess,
            turns: (sess.turns ?? []).map((turn) => ({
              ...turn,
              id: turn.id || nextTurnId(),
              streaming: false,
              error: turn.streaming && !turn.answer ? "上次研究已中断，可点击重试。" : turn.error,
            })),
          }));
          setSessions(cleaned);
          if (!forceNewSession) {
            resolvedActiveSessionId = cleaned[0].id;
            setActiveSessionId(cleaned[0].id);
            setTurns(cleaned[0].turns);
            setFocusedTurnId(cleaned[0].turns.at(-1)?.id);
            if (!symbol && cleaned[0].symbol) {
              setActiveSymbol(parseStockCode(cleaned[0].symbol));
            }
            loadedExisting = cleaned[0].turns.length > 0;
          }
        }
      }
    } catch {
      /* Storage optional */
    }
    if (!loadedExisting && !forceNewSession && !symbol) {
      setIsDemoSample(true);
      setTurns(demoThread);
      setFocusedTurnId("demo-1");
      setActiveSymbol(TENCENT.code);
    }

    let consumedHandoff = false;
    if (typeof window !== "undefined") {
      try {
        const sp = new URLSearchParams(window.location.search);
        if (sp.get("from") === "research") {
          const rawHandoff = window.sessionStorage.getItem(RESEARCH_HANDOFF_KEY);
          if (rawHandoff) {
            window.sessionStorage.removeItem(RESEARCH_HANDOFF_KEY);
            const ctx = JSON.parse(rawHandoff) as ResearchHandoffContext;
            if (ctx?.researchQuery) {
              consumedHandoff = true;
              setResearchContextBanner(ctx);
              const prefill = ctx.followUp?.trim() || ctx.researchQuery;
              setInput(prefill);
              requestAnimationFrame(() => inputRef.current?.focus());
            }
          }
        }
      } catch {
        /* sessionStorage optional */
      }
    }
    if (!consumedHandoff) {
      try {
        const savedDraft =
          localStorage.getItem(`${DRAFT_KEY_PREFIX}${resolvedActiveSessionId}`) ||
          localStorage.getItem(LATEST_DRAFT_KEY);
        if (savedDraft) {
          setInput(savedDraft);
        }
      } catch {
        /* Storage optional */
      }
    }
    setReady(true);
    return () => {
      controller.current?.abort();
      window.clearTimeout(copyTimer.current);
    };
  }, [symbol, forceNewSession]);

  useEffect(() => {
    if (!ready) return;
    try {
      const key = `${DRAFT_KEY_PREFIX}${activeSessionId}`;
      if (input.length > 0) {
        localStorage.setItem(key, input);
        localStorage.setItem(LATEST_DRAFT_KEY, input);
      } else {
        localStorage.removeItem(key);
        localStorage.removeItem(LATEST_DRAFT_KEY);
      }
    } catch {
      /* Storage optional */
    }
  }, [ready, input, activeSessionId]);

  useEffect(() => {
    const liveTurns = turns.filter((t) => t.id !== "demo-1");
    if (!ready || isDemoSample || liveTurns.length === 0) return;
    const cleanTurns = liveTurns.slice(-20).map((turn) => ({ ...turn, streaming: false }));
    const title = deriveSessionTitle(cleanTurns, "新对话");
    setSessions((prev) => {
      const updated: ChatSession = {
        id: activeSessionId,
        title,
        updatedAt: new Date().toISOString(),
        symbol: activeSymbol,
        turns: cleanTurns,
      };
      const next = [updated, ...prev.filter((item) => item.id !== activeSessionId)].slice(0, 20);
      try {
        localStorage.setItem(SESSIONS_KEY, JSON.stringify(next));
      } catch {
        /* ignore quota */
      }
      return next;
    });
  }, [ready, isDemoSample, turns, activeSessionId, activeSymbol]);

  useEffect(() => {
    if (!turnPopover && !composerLensOpen) return;
    function onDocDown(event: MouseEvent) {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-popover-root='true']")) {
        setTurnPopover(null);
        setComposerLensOpen(false);
      }
    }
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setTurnPopover(null);
        setComposerLensOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [turnPopover, composerLensOpen]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToEnd.current) {
      el.scrollTop = el.scrollHeight;
      setShowJumpBottom(false);
    }
  }, [turns]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(156, Math.max(26, el.scrollHeight))}px`;
  }, [input]);

  useEffect(() => {
    if (focusedCitation == null || !rightOpen || !rightBodyRef.current) return;
    const card = rightBodyRef.current.querySelector<HTMLElement>(`[data-citation="${focusedCitation}"]`);
    card?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focusedCitation, focusedTurnId, rightOpen, mobileTab]);

  const focusedTurn = useMemo(() => {
    if (focusedTurnId) {
      const hit = turns.find((turn) => turn.id === focusedTurnId);
      if (hit) return hit;
    }
    return turns.at(-1);
  }, [turns, focusedTurnId]);

  const activeSources: V3BotSource[] = useMemo(() => focusedTurn?.sources ?? [], [focusedTurn]);

  useEffect(() => {
    if (!selectedSource) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setSelectedSource(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedSource]);

  function openSourceReader(turnId: string, citationNumber: number) {
    setFocusedTurnId(turnId);
    setFocusedCitation(citationNumber);
    setSelectedSource({ turnId, n: citationNumber });
    setMobileTab("chat");
  }

  function openEvidenceCitation(turnId: string, citationNumber?: number) {
    setFocusedTurnId(turnId);
    setFocusedCitation(citationNumber);
    setRightOpen(true);
    setMobileTab("right");
    if (citationNumber != null) {
      setSelectedSource({ turnId, n: citationNumber });
    }
  }

  function openSaveTurnToKnowledge(turn: Turn) {
    const refs = (turn.sources ?? []).slice(0, 12).map((src) => ({
      n: src.n,
      title: src.title,
      source: src.source,
      url: src.url,
      data_as_of: src.data_as_of,
    }));
    setSaveDraftMeta({
      sourceQuery: turn.question,
      sourceAnswer: turn.answer,
    });
    setSaveDraft({
      title: turn.question.slice(0, 80),
      kind: "qa_note",
      content: `## 研究问题\n${turn.question}\n\n## 研究结论与依据\n${turn.answer}`,
      summary: turn.answer.replace(/[#>*`\n]+/g, " ").trim().slice(0, 180),
      symbol: turn.symbol ?? activeSymbol,
      tags: ["Chat-Bot", "即时研究"],
      source_refs: refs,
    });
  }

  function stopStreaming() {
    const ctrl = controller.current;
    if (!ctrl) return;
    controller.current = null;
    ctrl.abort();
    setTurns((prev) =>
      prev.map((turn) =>
        turn.streaming
          ? {
              ...turn,
              streaming: false,
              stopped: true,
              progress: undefined,
              answer: turn.answer || "（已停止本次研究）",
            }
          : turn,
      ),
    );
  }

  function startNewSession() {
    controller.current?.abort();
    controller.current = null;
    const newId = nextSessionId();
    const blankSession: ChatSession = {
      id: newId,
      title: `新研究会话 ${sessions.length + 1}`,
      updatedAt: new Date().toISOString(),
      symbol: activeSymbol,
      turns: [],
    };
    setSessions((prev) => {
      const next = [blankSession, ...prev.filter((item) => item.id !== newId)].slice(0, 20);
      try {
        localStorage.setItem(SESSIONS_KEY, JSON.stringify(next));
      } catch {
        /* ignore quota */
      }
      return next;
    });
    setActiveSessionId(newId);
    setIsDemoSample(false);
    setTurns([]);
    setFocusedTurnId(undefined);
    setFocusedCitation(undefined);
    setSelectedSource(null);
    setRightOpen(false);
    setLeftOpen(true);
    setMobileTab("chat");
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function selectSession(sess: ChatSession) {
    controller.current?.abort();
    controller.current = null;
    setIsDemoSample(false);
    setActiveSessionId(sess.id);
    setTurns(sess.turns);
    setActiveSymbol(sess.symbol);
    try {
      setInput(localStorage.getItem(`${DRAFT_KEY_PREFIX}${sess.id}`) ?? "");
    } catch {
      /* Storage optional */
    }
    setFocusedTurnId(sess.turns.at(-1)?.id);
    setFocusedCitation(undefined);
    setSelectedSource(null);
    setRightOpen(false);
    setMobileTab("chat");
  }

  function removeSession(sessionId: string) {
    const remaining = sessions.filter((item) => item.id !== sessionId);
    setSessions(remaining);
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(remaining));
    } catch {
      /* ignore */
    }
    if (sessionId === activeSessionId) {
      if (remaining.length > 0) {
        selectSession(remaining[0]);
      } else {
        setActiveSessionId(nextSessionId());
        setIsDemoSample(false);
        setTurns([]);
        setFocusedTurnId(undefined);
        setFocusedCitation(undefined);
        setSelectedSource(null);
        setRightOpen(false);
      }
    }
  }

  function copyAnswer(turn: Turn) {
    if (!turn.answer) return;
    const done = () => {
      setCopiedId(turn.id);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedId(undefined), 1800);
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(turn.answer).then(done).catch(() => {});
    }
  }

  function selectDefaultLens(next: AnalystLens) {
    setLens(next);
    try {
      localStorage.setItem(LENS_STORAGE_KEY, next);
    } catch {
      /* Storage optional */
    }
  }

  function ask(raw: string, opts?: { lens?: AnalystLens; persistLens?: boolean; replaceTurnId?: string }) {
    const trimmedLength = raw.trim().length;
    if (!trimmedLength) {
      setInputError(isEn ? "Please enter a company name, ticker, or research question." : "请先输入公司名称、股票代码或研究问题");
      inputRef.current?.focus();
      return;
    }
    if (raw.length > MAX_QUERY_LENGTH || trimmedLength > MAX_QUERY_LENGTH) {
      const len = Math.max(raw.length, trimmedLength);
      setInputError(
        isEn
          ? `Query exceeds ${MAX_QUERY_LENGTH} characters (currently ${len}). Please shorten it.`
          : `问题内容超过 ${MAX_QUERY_LENGTH} 字上限（当前 ${len} 字），请精简后再提问`,
      );
      inputRef.current?.focus();
      return;
    }
    const question = raw.trim();
    if (!ready || controller.current) return;
    setInputError("");
    setErrorToast(null);

    const requested = question.match(/\b(?:\d{5}\.HK|(?:sh|sz|bj)\d{6}|\d{6}\.(?:SH|SZ|BJ)|US\.[A-Z][A-Z0-9.-]{0,11})\b/i)?.[0];
    const matchedCode = parseStockCode(requested) ?? (/腾讯/.test(question) ? TENCENT.code : undefined);

    const activeLens = opts?.lens ?? lens;
    if (opts?.lens && opts.persistLens) selectDefaultLens(opts.lens);
    if (question === input.trim()) setInput("");
    try {
      localStorage.removeItem(`${DRAFT_KEY_PREFIX}${activeSessionId}`);
      localStorage.removeItem(LATEST_DRAFT_KEY);
    } catch {
      /* Storage optional */
    }

    const leavingDemo = isDemoSample;
    if (leavingDemo) setIsDemoSample(false);

    const replaceTurnId = opts?.replaceTurnId;
    const turnId = replaceTurnId || nextTurnId();
    stickToEnd.current = true;
    setFocusedTurnId(turnId);
    setFocusedCitation(undefined);
    setSelectedSource(null);

    if (matchedCode) setActiveSymbol(matchedCode);

    const history = turns
      .filter((turn) => turn.id !== "demo-1" && turn.id !== replaceTurnId && turn.answer && !turn.error && !turn.stopped)
      .slice(-4)
      .flatMap<AgentHistoryTurn>((turn) => [
        { role: "user", content: turn.question },
        { role: "agent", content: turn.answer },
      ]);
    if (researchContextBanner?.summary) {
      history.unshift(
        { role: "user", content: researchContextBanner.researchQuery },
        { role: "agent", content: researchContextBanner.summary },
      );
      setResearchContextBanner(null);
    }

    const ctrl = new AbortController();
    controller.current = ctrl;
    startRef.current = nowMs();

    let resolvedTurnSymbol: string | undefined = matchedCode;

    const nextTurn: Turn = {
      id: turnId,
      question,
      answer: "",
      // Only set an optimistic symbol when explicitly detected; never inherit stale activeSymbol.
      symbol: matchedCode,
      lens: activeLens,
      streaming: true,
      progress: replaceTurnId
        ? (isEn ? "Retrying research stream…" : "正在重新连接并发起并行研究…")
        : (isEn ? "Planning research tasks and retrieving evidence…" : "正在拆解研究任务并启动并行获取…"),
      lanes: [],
      plan: [],
      targets: [],
      sources: [],
      error: undefined,
      stopped: false,
      result: undefined,
      metrics: undefined,
    };
    setTurns((prev) => {
      if (replaceTurnId && prev.some((t) => t.id === replaceTurnId)) {
        return prev.map((t) => (t.id === replaceTurnId ? nextTurn : t));
      }
      return leavingDemo ? [nextTurn] : [...prev.filter((t) => t.id !== "demo-1"), nextTurn];
    });

    const maybeAutoSuggestKnowledge = (finalAnswer: string, finalSources: V3BotSource[], sym?: string) => {
      if (autoSuggestDisabled || autoSuggestedTurnsRef.current.has(turnId)) return;
      if (!finalAnswer || finalAnswer.trim().length < 140) return;
      autoSuggestedTurnsRef.current.add(turnId);
      void suggestKnowledgeSave({
        query: question,
        answer: finalAnswer,
        symbol: sym,
        sources: finalSources.slice(0, 8).map((src) => ({
          n: src.n,
          title: src.title,
          source: src.source,
          excerpt: src.excerpt,
        })),
        force: false,
      })
        .then((res) => {
          if (!res.worthy || !res.draft) return;
          const refs = finalSources.slice(0, 12).map((src) => ({
            n: src.n,
            title: src.title,
            source: src.source,
            url: src.url,
            data_as_of: src.data_as_of,
          }));
          const draft: KnowledgeSeedDraft = {
            title: res.draft.title,
            kind: "qa_note",
            content: res.draft.content,
            summary: res.draft.summary,
            symbol: sym,
            tags: res.draft.tags,
            source_refs: refs,
          };
          const meta = {
            autoReason: res.reason,
            autoCategory: res.category,
            sourceQuery: question,
            sourceAnswer: finalAnswer,
          };
          setKnowledgePushes((prev) => ({
            ...prev,
            [turnId]: {
              turnId,
              draft,
              meta,
              status: "pending",
            },
          }));
        })
        .catch(() => {});
    };

    const updateTurn = (fn: (turn: Turn) => Turn) => {
      if (ctrl.signal.aborted || controller.current !== ctrl) return;
      setTurns((prev) => prev.map((t) => (t.id === turnId ? fn(t) : t)));
    };

    const finish = () => {
      if (controller.current !== ctrl) return;
      controller.current = null;
      const elapsedMs = Math.round(nowMs() - startRef.current);
      setTurns((prev) =>
        prev.map((t) => (t.id === turnId ? { ...t, streaming: false, elapsedMs: t.elapsedMs ?? elapsedMs } : t)),
      );
    };

    void streamV3BotQuery(
      question,
      {
        onIntent: (data) => {
          const normalizedTargets = (data.targets ?? []).map((tgt) => ({
            code: parseStockCode(tgt.code) ?? tgt.code,
            name: tgt.name,
          }));
          const primaryCode = normalizedTargets.length > 0 ? parseStockCode(normalizedTargets[0].code) : undefined;
          resolvedTurnSymbol = primaryCode;
          setActiveSymbol(primaryCode);
          updateTurn((t) => ({
            ...t,
            symbol: primaryCode,
            lanes: data.queries,
            plan: data.plan ?? t.plan,
            targets: normalizedTargets,
            progress: data.message ?? "正在并行获取行情与资讯…",
          }));
        },
        onStepUpdate: (stepUpd) => {
          updateTurn((t) => ({
            ...t,
            plan: (t.plan ?? []).map((st) =>
              st.lane === stepUpd.lane ? { ...st, status: stepUpd.status, count: stepUpd.count ?? st.count } : st,
            ),
          }));
        },
        onSource: (source) => {
          updateTurn((t) => {
            const existing = t.sources ?? [];
            if (existing.some((item) => item.id === source.id)) return t;
            return { ...t, sources: [...existing, source] };
          });
        },
        onProgress: (data) => {
          const metricCode = parseStockCode(data.metrics?.stock_code);
          if (!resolvedTurnSymbol && metricCode) {
            resolvedTurnSymbol = metricCode;
            setActiveSymbol(metricCode);
          }
          updateTurn((t) => ({
            ...t,
            symbol: t.symbol ?? metricCode,
            progress: data.message ?? t.progress,
            metrics: data.metrics ?? t.metrics,
          }));
        },
        onDelta: (delta) => updateTurn((t) => ({ ...t, answer: t.answer + delta })),
        onSuggest: (questions) => {
          if (ctrl.signal.aborted) return;
          setTurns((prev) => prev.map((t) => (t.id === turnId ? { ...t, followups: questions } : t)));
        },
        onDone: (result) => {
          const elapsedMs = Math.round(nowMs() - startRef.current);
          let finalText = result?.summary || "";
          let finalSrcs: V3BotSource[] = result?.sources?.length ? result.sources : [];
          const donePayload = result?.payload as
            | {
                stock_code?: string;
                targets?: Array<{ code: string; name: string }>;
                _meta?: { plan?: V3BotPlanStep[] };
              }
            | undefined;
          const finalPlan = donePayload?._meta?.plan;
          const finalTargets = donePayload?.targets?.map((tgt) => ({
            code: parseStockCode(tgt.code) ?? tgt.code,
            name: tgt.name,
          }));
          const finalCode =
            parseStockCode(donePayload?.stock_code) ??
            parseStockCode(finalTargets?.[0]?.code) ??
            parseStockCode(result?.metrics?.stock_code) ??
            resolvedTurnSymbol;
          resolvedTurnSymbol = finalCode;
          if (finalCode) setActiveSymbol(finalCode);

          updateTurn((t) => {
            finalText = result?.summary || t.answer || "";
            finalSrcs = result?.sources?.length ? result.sources : (t.sources ?? []);
            const resolvedTargets = finalTargets?.length ? finalTargets : t.targets;
            return {
              ...t,
              streaming: false,
              progress: undefined,
              answer: finalText,
              symbol: finalCode ?? parseStockCode(resolvedTargets?.[0]?.code) ?? t.symbol,
              targets: resolvedTargets,
              result,
              plan: finalPlan ?? (t.plan ?? []).map((st) => (st.status === "running" ? { ...st, status: "done" } : st)),
              sources: finalSrcs,
              metrics: result?.metrics ?? t.metrics,
              elapsedMs,
              error: finalText ? undefined : "研究服务未返回有效回答。",
            };
          });
          finish();
          if (finalText) {
            maybeAutoSuggestKnowledge(finalText, finalSrcs, finalCode);
          }
        },
        onError: (error) => {
          updateTurn((t) => ({ ...t, streaming: false, progress: undefined, error }));
          setErrorToast({ turnId, question, message: error, lens: activeLens });
          finish();
        },
      },
      {
        activeSymbol: matchedCode ?? activeSymbol,
        history,
        sessionId: activeSessionId,
        language: isEn ? "en-US" : "zh-CN",
        lens: activeLens,
        signal: ctrl.signal,
      },
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    ask(input);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    const isComposing =
      event.nativeEvent.isComposing ||
      (event as unknown as { keyCode?: number }).keyCode === 229;
    if (event.key === "Enter" && !event.shiftKey && !isComposing) {
      event.preventDefault();
      if (!ready || isStreaming) return;
      if (!input.trim()) {
        return;
      }
      ask(input);
    }
  }

  const readerSources: V3BotSource[] = useMemo(() => {
    if (!selectedSource) return [];
    const targetTurn = turns.find((t) => t.id === selectedSource.turnId) ?? focusedTurn;
    if (targetTurn?.sources?.length) {
      return targetTurn.sources.map((src, idx) => ({ ...src, n: Number(src.n) || idx + 1 }));
    }
    return (targetTurn?.result?.evidence ?? []).map((ev, idx) => ({
      id: ev.id,
      n: ev.source_number ?? idx + 1,
      kind: "web",
      title: ev.title || ev.source,
      source: ev.source,
      url: ev.url,
      data_as_of: ev.data_as_of,
      retrieved_at: ev.retrieved_at,
      currency: ev.currency,
      excerpt: ev.excerpts?.[0] ? Object.values(ev.excerpts[0]).join(" · ").slice(0, 180) : ev.source,
      content: ev.excerpts?.map((ex) => Object.values(ex).join(" · ")).join("\n") || ev.title || ev.source,
    }));
  }, [selectedSource, turns, focusedTurn]);

  const activeReaderSource = useMemo(() => {
    if (!selectedSource) return null;
    return (
      readerSources.find((src) => src.n === selectedSource.n) ??
      readerSources[selectedSource.n - 1] ??
      readerSources[0] ??
      null
    );
  }, [selectedSource, readerSources]);

  const activeReaderIdx = useMemo(() => {
    if (!activeReaderSource) return -1;
    return readerSources.findIndex((src) => src.n === activeReaderSource.n);
  }, [readerSources, activeReaderSource]);

  const heroCards = isEn ? HERO_CARDS_EN : HERO_CARDS_ZH;
  const lensOptions = isEn ? LENS_OPTIONS_EN : LENS_OPTIONS_ZH;
  const focusedTurnSymbol = resolveTurnPrimarySymbol(focusedTurn);
  const deskHref = deskHrefFor(activeSymbol);
  const selectedDeskHref = deskHrefFor(focusedTurnSymbol ?? activeSymbol);
  const activeStockItem = watchlistItems.find((item) => sameWatchSymbol(item.code, activeSymbol));
  const contextLabel =
    activeSymbol === TENCENT.code
      ? `${isEn ? "Tencent" : TENCENT.name} · ${TENCENT.code}`
      : activeStockItem
        ? `${localizeStockName(activeStockItem.code, activeStockItem.name, isEn)} · ${activeStockItem.code}`
        : activeSymbol
          ? `${localizeStockName(activeSymbol, activeSymbol, isEn)} · ${activeSymbol}`
          : undefined;
  const quickPrompt = isEn
    ? contextLabel
      ? `What are the latest valuation multiples and technical signals for ${contextLabel}?`
      : "What is Tencent (00700.HK)'s latest valuation and earnings outlook?"
    : contextLabel
      ? `${contextLabel} 最新估值与技术面怎么样？`
      : "腾讯控股现在估值怎么样？";
  const demoAgeLabel = formatDemoSnapshotAge(isEn ? "en" : "zh", DEMO_DATE);
  const showingDemoTurn = isDemoSample && focusedTurn?.id === "demo-1";
  const isOverLimit = input.length > MAX_QUERY_LENGTH;
  const isNearLimit = input.length >= Math.floor(MAX_QUERY_LENGTH * 0.8) && !isOverLimit;

  return (
    <main className={s.botShell} aria-label={isEn ? "FinDesk Chat-Bot Research" : "FinDesk Chat-Bot 对话研究"}>
      <ProductNav
        active="chat"
        chatHref={chatHrefFor(activeSymbol)}
        deskHref={deskHref}
        rightSlot={
          <>
            <button
              type="button"
              className={s.iconToggle}
              onClick={() => setShowTour(true)}
              title={isEn ? "Open 30s feature guide" : "查看 30 秒功能导览"}
            >
              {isEn ? "Guide" : "新手引导"}
            </button>
            <button
              type="button"
              className={s.iconToggle}
              aria-pressed={leftOpen}
              onClick={() => setLeftOpen((v) => !v)}
            >
              <IconPanelLeft size={14} /> {isEn ? "Chats" : "会话"}{sessions.length > 0 ? ` (${sessions.length})` : ""}
            </button>
            <button
              type="button"
              className={s.iconToggle}
              data-chat-tour="right-drawer-btn"
              aria-pressed={rightOpen}
              onClick={() => setRightOpen((v) => !v)}
            >
              <IconPanelRight size={14} />{" "}
              {activeSources.length > 0
                ? isEn
                  ? `${activeSources.length} Sources`
                  : `${activeSources.length} 条来源`
                : isEn
                  ? "Sources"
                  : "来源与指标"}
            </button>
          </>
        }
      />

      <div className={s.mobileTabs} role="tablist" aria-label={isEn ? "Workspace panels" : "研究面板切换"}>
        <button type="button" aria-pressed={mobileTab === "sessions"} onClick={() => setMobileTab("sessions")}>
          {isEn ? "Chats" : "会话"} ({sessions.length || 1})
        </button>
        <button type="button" aria-pressed={mobileTab === "chat"} onClick={() => setMobileTab("chat")}>
          {isEn ? "Q&A" : "问答"} ({turns.length})
        </button>
        <button type="button" aria-pressed={mobileTab === "right"} onClick={() => setMobileTab("right")}>
          {isEn ? "Sources" : "来源"} ({activeSources.length})
        </button>
      </div>

      <div
        className={s.workspace}
        data-left={leftOpen ? "open" : "closed"}
        data-right={rightOpen ? "open" : "closed"}
        data-mobile={mobileTab}
      >
        {/* Left: Local Session History */}
        <aside className={`${s.cardPanel} ${s.leftPanel}`} aria-label={isEn ? "Chat History" : "对话历史"}>
          <div className={s.cardHeader}>
            <div className={s.cardHeaderTitle}>
              <h2>{isEn ? "Research Chats" : "研究会话"}</h2>
              <span className={s.countBadge}>{sessions.length}</span>
            </div>
            <button type="button" className={s.ghostBtn} onClick={startNewSession}>
              <IconPlus size={13} /> {isEn ? "New Chat" : "新对话"}
            </button>
          </div>
          <div className={s.cardBody}>
            {sessions.length === 0 ? (
              <p className={s.watchHint}>
                {isEn
                  ? "Click \"+ New Chat\" above to start an independent session; conversations are saved here automatically."
                  : "点击右上「+ 新对话」可新建独立会话；提问后会自动保存于此，方便随时回溯历史。"}
              </p>
            ) : (
              <div className={s.sessionList}>
                {sessions.map((sess) => (
                  <div
                    key={sess.id}
                    className={s.sessionItem}
                    data-active={sess.id === activeSessionId ? "true" : undefined}
                  >
                    <button type="button" className={s.sessionPickBtn} onClick={() => selectSession(sess)}>
                      <strong>{sess.title}</strong>
                      <small>
                        {sess.turns.length === 0
                          ? isEn
                            ? "Empty · Click to continue"
                            : "尚未提问 · 点击继续"
                          : isEn
                            ? `${sess.turns.length} turn${sess.turns.length > 1 ? "s" : ""}`
                            : `${sess.turns.length} 轮`} · {fmt.time(sess.updatedAt)}
                      </small>
                    </button>
                    <button
                      type="button"
                      className={s.sessionDelBtn}
                      aria-label={isEn ? `Delete chat ${sess.title}` : `删除会话 ${sess.title}`}
                      onClick={() => removeSession(sess.id)}
                    >
                      <IconTrash size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* Center: Watchlist Strip + Integrated Chart Desk Link + Chat */}
        <section className={`${s.cardPanel} ${s.chatPanel}`} aria-label={isEn ? "Research Chat" : "研究对话"}>
          <div className={s.watchlistBar} aria-label={isEn ? "Watchlist & Chart Link" : "焦点自选标的与行情看板"}>
            {contextLabel && (
              <span className={s.contextChip}>
                <span>{contextLabel}</span>
                <button
                  type="button"
                  className={s.contextClearBtn}
                  aria-label={isEn ? "Clear active symbol" : "清除当前标的"}
                  onClick={() => setActiveSymbol(undefined)}
                >
                  <IconX size={10} />
                </button>
              </span>
            )}
            <div className={s.watchlistStrip}>
              {watchlistLoading && watchlistItems.length === 0 ? (
                isDemoSample ? (
                  <button
                    type="button"
                    className={s.watchPillBtn}
                    aria-pressed={activeSymbol === TENCENT.code}
                    onClick={() => setActiveSymbol(TENCENT.code)}
                  >
                    <span className={s.watchDot} />
                    <span className={s.watchName}>{isEn ? "Tencent" : TENCENT.name}</span>
                    <span className={s.watchPrice}>341.00 ({isEn ? `Snapshot ${DEMO_DATE}` : `快照 ${DEMO_DATE}`})</span>
                  </button>
                ) : (
                  <span className={s.watchHint}>{isEn ? "Syncing watchlist…" : "同步自选行情…"}</span>
                )
              ) : watchlistItems.length > 0 ? (
                watchlistItems.map((item) => {
                  const px = watchlistPrices?.[item.code];
                  const dir = fmt.sign(px?.pct);
                  const selected = sameWatchSymbol(activeSymbol, item.code);
                  return (
                    <button
                      key={item.code}
                      type="button"
                      className={s.watchPillBtn}
                      aria-pressed={selected}
                      onClick={() => setActiveSymbol(selected ? undefined : item.code)}
                    >
                      <span className={s.watchDot} data-dir={dir} />
                      <span className={s.watchName}>{localizeStockName(item.code, item.name, isEn)}</span>
                      {px?.price != null && <span className={s.watchPrice}>{fmt.num(px.price)}</span>}
                      {px?.pct != null && <span className={s.watchPct} data-dir={dir}>{fmt.pct(px.pct, 1)}</span>}
                    </button>
                  );
                })
              ) : isDemoSample ? (
                <button
                  type="button"
                  className={s.watchPillBtn}
                  aria-pressed={activeSymbol === TENCENT.code}
                  onClick={() => setActiveSymbol(TENCENT.code)}
                >
                  <span className={s.watchDot} />
                  <span className={s.watchName}>{isEn ? "Tencent" : TENCENT.name}</span>
                  <span className={s.watchPrice}>341.00 ({isEn ? `Snapshot ${DEMO_DATE}` : `快照 ${DEMO_DATE}`})</span>
                </button>
              ) : null}
            </div>

            <div className={s.chatToolsCluster} data-chat-tour="chat-tools">
              <Link href={isEn ? `${deskHref}${deskHref.includes("?") ? "&" : "?"}lang=en` : deskHref} className={s.chatToolPill} title={isEn ? "Open Chart Desk & quantitative multiples" : "打开当前标的 K 线与量化指标看板"}>
                {isEn ? "Chart Desk →" : "K线看板 →"}
              </Link>
            </div>
          </div>

          {isDemoSample && (
            <div className={s.demoWelcomeCard} role="status">
              <span className={s.demoBannerText}>
                {isEn ? (
                  <>
                    <strong>Demo Snapshot</strong> ({DEMO_DATE}, {demoAgeLabel}) · Ask any question below to start a live local session
                  </>
                ) : (
                  <>
                    <strong>演示快照</strong>（{DEMO_DATE} · {demoAgeLabel}）· 直接在下方提问即可开启个人本地会话
                  </>
                )}
              </span>
              <button type="button" className={s.demoClearBtn} onClick={startNewSession}>
                {isEn ? "Clear Sample" : "清空示例"}
              </button>
            </div>
          )}

          <div className={s.threadWrap}>
            <div
              className={s.threadScroll}
              ref={scrollRef}
              onScroll={(event) => {
                const el = event.currentTarget;
                const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
                stickToEnd.current = atEnd;
                setShowJumpBottom(!atEnd);
              }}
            >
              <div className={s.threadInner}>
                {turns.length === 0 && (
                  <div className={s.emptyHero}>
                    <div className={s.heroHeader}>
                      <span className={s.heroBadge}>
                        {isEn ? "Chat-Bot · Research & Alerts Desk" : "Chat-Bot · 金融研究与定时中心"}
                      </span>
                      <h3>
                        {isEn
                          ? "Live quotes, cited answers, and watchlist alerts"
                          : "实时查行情、核证据、设定时盯盘"}
                      </h3>
                      <p>
                        {isEn
                          ? "Concurrently fetches real-time market data, valuation percentiles, and primary filings; hand off long-running Python backtests or charts to Personal-Agent."
                          : "极速并发拉取实时行情、估值分位与公告原文；若需要写 Python 回测、绘制走势图或执行长程跟踪，可一键委派给 Personal-Agent。"}
                      </p>
                    </div>
                    <div className={s.heroCardGrid}>
                      {heroCards.map((card) => (
                        <button
                          key={card.title}
                          type="button"
                          className={s.heroCard}
                          data-tone={card.tone}
                          disabled={!ready || isStreaming}
                          onClick={() => {
                            if (card.action === "schedule") {
                              router.push(isEn ? "/watch?lang=en" : "/watch");
                            } else if (card.query) {
                              ask(card.query);
                            }
                          }}
                        >
                          <div className={s.heroCardBody}>
                            <span className={s.heroCardTag}>{card.tag}</span>
                            <strong>{card.title}</strong>
                            <small>{card.desc}</small>
                          </div>
                          <IconSend size={13} />
                        </button>
                      ))}
                    </div>
                    <div className={s.heroFooterLinks}>
                      <span className={s.watchHint}>{isEn ? "Jump to workspace:" : "快速直达其他工作区："}</span>
                      <div className={s.actionGroup}>
                        <Link href={isEn ? `${deskHref}${deskHref.includes("?") ? "&" : "?"}lang=en` : deskHref} className={s.heroQuickLink}>
                          {isEn ? "Chart Desk →" : "K 线行情看板 →"}
                        </Link>
                        <Link href={isEn ? "/agent?lang=en" : "/agent"} className={s.heroQuickLink}>
                          {isEn ? "Personal-Agent Sandbox →" : "Personal-Agent 沙箱助手 →"}
                        </Link>
                      </div>
                    </div>
                  </div>
                )}

                {turns.map((turn, turnIndex) => {
                  const isLatest = turnIndex === turns.length - 1;
                  const isHistorical = !isLatest && turns.length > 1;
                  const isCollapsed = isHistorical && Boolean(collapsedHistoryTurns[turn.id]);
                  const planList = turn.plan ?? [];
                  const isTourTurn = turn.id === (focusedTurn?.id ?? turns[turns.length - 1]?.id);
                  const planDoneCount = planList.filter((p) => p.status !== "running").length;
                  const traceOpen = Boolean(turn.streaming) || Boolean(expandedTraces[turn.id]);
                  const hasPlan = Boolean(planList.length > 0 || (turn.lanes && turn.lanes.length > 0));
                  const sourcesList = turn.sources ?? [];
                  const sourcesExpanded = Boolean(turn.streaming) || Boolean(expandedSourcesMap[turn.id]);
                  const elapsedLabel = turn.elapsedMs != null ? `${(turn.elapsedMs / 1000).toFixed(1)}s` : undefined;
                  const sourceByNum = new Map<number, V3BotSource>();
                  sourcesList.forEach((src, idx) => {
                    const num = Number(src.n) || idx + 1;
                    sourceByNum.set(num, src);
                  });
                  const evByNum = new Map<number, NonNullable<AgentResult["evidence"]>[number]>();
                  (turn.result?.evidence ?? []).forEach((ev, idx) => {
                    const num = Number(ev.source_number) || idx + 1;
                    evByNum.set(num, ev);
                  });

                  const hasCite = (n: number) =>
                    (turn.id === "demo-1" && Boolean(DEMO_EVIDENCE[n - 1])) || sourceByNum.has(n) || evByNum.has(n);

                  const markdownText = turn.answer.replace(
                    /(?:\[\s*(\d+(?:\s*[,，、]\s*\d+)*)\s*\]|【\s*(\d+(?:\s*[,，、]\s*\d+)*)\s*】)(?!\()/g,
                    (full, g1: string | undefined, g2: string | undefined) => {
                      const inner = g1 ?? g2 ?? "";
                      const nums = inner
                        .split(/[,，、]+/)
                        .map((part) => Number(part.trim()))
                        .filter((n) => Number.isInteger(n) && n > 0);
                      if (!nums.length || !nums.some((n) => hasCite(n))) return full;
                      return nums
                        .map((n) => (hasCite(n) ? `[${n}](#evidence-${n})` : `[${n}]`))
                        .join("");
                    },
                  );

                  const turnPrimarySym = resolveTurnPrimarySymbol(turn);
                  const turnTargetCodes = (turn.targets ?? [])
                    .map((tgt) => parseStockCode(tgt.code) ?? tgt.code)
                    .filter(Boolean);
                  return (
                    <article
                      key={turn.id}
                      className={s.turnBlock}
                      data-latest={isLatest ? "true" : undefined}
                      data-historical={isHistorical ? "true" : undefined}
                      onClick={() => {
                        if (focusedTurnId !== turn.id) setFocusedTurnId(turn.id);
                        if (turnPrimarySym && !sameWatchSymbol(activeSymbol, turnPrimarySym)) {
                          setActiveSymbol(turnPrimarySym);
                        }
                      }}
                    >
                      <div className={s.userRow}>
                        <div className={s.userBubble}>
                          {turn.id === "demo-1" && (
                            <span className={s.demoTurnBadge}>{isEn ? "Sample" : "示例"}</span>
                          )}
                          {turn.lens && turn.lens !== "default" && (
                            <span className={s.lensTurnBadge}>
                              {lensOptions.find((item) => item.id === turn.lens)?.label ?? turn.lens}
                            </span>
                          )}
                          <span>{turn.question}</span>
                        </div>
                      </div>

                      <div className={s.answerBlock}>
                        {/* 阶段 1：任务拆解结果 */}
                        {hasPlan && !isCollapsed && (
                          <div className={s.planCard}>
                            <button
                              type="button"
                              className={s.planHeadBtn}
                              aria-expanded={traceOpen}
                              onClick={() => setExpandedTraces((curr) => ({ ...curr, [turn.id]: !traceOpen }))}
                            >
                              <span className={s.planHeadLeft}>
                                {turn.streaming ? (
                                  <IconSparkles size={13} className={s.sparkleSpin} />
                                ) : (
                                  <span className={s.answerDot} />
                                )}
                                <span className={s.planStepTag}>{isEn ? "1 · Plan" : "1 · 任务拆解"}</span>
                                <span>
                                  {planList.length > 0
                                    ? turn.streaming
                                      ? isEn
                                        ? `Running ${planDoneCount}/${planList.length} retrieval lanes`
                                        : `正在并行执行 ${planDoneCount}/${planList.length} 项数据获取`
                                      : isEn
                                        ? `Completed ${planList.length} tasks${elapsedLabel ? ` · ${elapsedLabel}` : ""}`
                                        : `已完成 ${planList.length} 项编排任务${elapsedLabel ? ` · ${elapsedLabel}` : ""}`
                                    : turn.progress || (isEn ? `Queried ${turn.lanes?.length ?? 0} lanes` : `已调取 ${turn.lanes?.length ?? 0} 路研究数据`)}
                                </span>
                                {(turn.targets ?? []).map((tgt) => (
                                  <span key={tgt.code} className={s.intentChip}>{tgt.name}</span>
                                ))}
                              </span>
                              <span className={s.traceChevron}><IconChevronDown size={13} /></span>
                            </button>

                            {traceOpen && (
                              <motion.div
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.2 }}
                                className={s.planSteps}
                              >
                                {planList.length > 0 ? (
                                  planList.map((st) => (
                                    <div key={st.id} className={s.planStepRow}>
                                      <div className={s.planStepLeft}>
                                        <span className={s.planDot} data-status={st.status} />
                                        <div className={s.planStepText}>
                                          <strong>{st.title}</strong>
                                          <span>{st.detail}</span>
                                        </div>
                                      </div>
                                      <span className={s.planStepBadge}>
                                        {st.status === "running"
                                          ? "获取中…"
                                          : st.status === "done"
                                            ? `${st.count ?? 0} 份`
                                            : st.status === "empty"
                                              ? "无新增"
                                              : "跳过"}
                                      </span>
                                    </div>
                                  ))
                                ) : (
                                  <div className={s.intentChips}>
                                    {(turn.lanes ?? []).map((lane, idx) => (
                                      <span key={`${lane}-${idx}`} className={s.intentChip}>{lane}</span>
                                    ))}
                                  </div>
                                )}
                              </motion.div>
                            )}
                          </div>
                        )}

                        {/* 阶段 2：渐进式折叠实证来源（默认 1 行，点击展开全部） */}
                        {sourcesList.length > 0 && !isCollapsed && (
                          <div className={s.inlineSourceSection}>
                            <button
                              type="button"
                              className={s.inlineSourceToggle}
                              data-chat-tour={isTourTurn ? "sources-bar" : undefined}
                              aria-expanded={sourcesExpanded}
                              onClick={() =>
                                setExpandedSourcesMap((cur) => ({ ...cur, [turn.id]: !cur[turn.id] }))
                              }
                            >
                              <span>
                                {isEn
                                  ? `2 · ${sourcesList.length} Verified Sources Cited${sourcesExpanded ? "" : " (expand list or click inline [n])"}`
                                  : `2 · 已引用 ${sourcesList.length} 份实证来源${sourcesExpanded ? "" : "（点击展开列表或直接点击正文 [数字] 角标）"}`}
                              </span>
                              <span className={s.inlineSourceToggleHint}>
                                {sourcesExpanded ? (isEn ? "Hide ▴" : "收起 ▴") : (isEn ? "View ▾" : "展开查看 ▾")}
                              </span>
                            </button>
                            {sourcesExpanded && (
                              <div className={s.inlineSourceList}>
                                {sourcesList.map((src, idx) => {
                                  const fresh = sourceFreshnessInfo(src, isEn);
                                  const num = Number(src.n) || idx + 1;
                                  return (
                                    <button
                                      key={src.id}
                                      type="button"
                                      className={s.inlineSourceRow}
                                      onClick={() => openSourceReader(turn.id, num)}
                                    >
                                      <span className={s.inlineSourceMain}>
                                        <span className={s.sourceNumBadge}>{num}</span>
                                        <span className={s.sourceKindTag}>{kindLabel(src.kind, isEn)}</span>
                                        {fresh && (
                                          <span className={s.freshnessTag} data-fresh={fresh.tone}>
                                            {fresh.label}
                                          </span>
                                        )}
                                        <span className={s.inlineSourceTitle}>{src.title}</span>
                                      </span>
                                      <span className={s.inlineSourceMeta}>
                                        {[src.source, src.data_as_of].filter(Boolean).join(" · ")} · {isEn ? "View →" : "查看 →"}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}

                        {(turn.streaming || turn.answer || turn.error) && (
                          <div
                            className={s.answerCard}
                            data-latest={isLatest ? "true" : undefined}
                            data-historical={isHistorical ? "true" : undefined}
                          >
                            {turn.answer && (
                              <div className={s.turnAnchorBar}>
                                <div className={s.turnAnchorLeft}>
                                  {isLatest ? (
                                    <span className={s.latestBadge}>
                                      <span className={s.latestPulseDot} aria-hidden="true" />
                                      {turn.id === "demo-1"
                                        ? (isEn ? "Demo Snapshot" : "演示快照")
                                        : (isEn ? "Latest Answer" : "最新回答")}
                                    </span>
                                  ) : (
                                    <span className={s.historyBadge}>
                                      {isEn ? "Earlier" : "历史回答"}
                                    </span>
                                  )}
                                  <span className={s.turnAnchorTime}>
                                    {turn.streaming
                                      ? (isEn ? "Generating…" : "生成中…")
                                      : elapsedLabel
                                        ? (isEn ? `Done in ${elapsedLabel}` : `刚刚 · 耗时 ${elapsedLabel}`)
                                        : (isEn ? "Just now" : "刚刚")}
                                  </span>
                                  {turnTargetCodes.length > 0 ? (
                                    turnTargetCodes.map((code) => (
                                      <span key={code} className={s.turnAnchorSym}>{code}</span>
                                    ))
                                  ) : turnPrimarySym ? (
                                    <span className={s.turnAnchorSym}>{turnPrimarySym}</span>
                                  ) : null}
                                </div>
                                {isHistorical && (
                                  <button
                                    type="button"
                                    className={s.historyToggleBtn}
                                    aria-expanded={!isCollapsed}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setCollapsedHistoryTurns((prev) => ({
                                        ...prev,
                                        [turn.id]: !isCollapsed,
                                      }));
                                    }}
                                  >
                                    {isCollapsed ? (isEn ? "Expand" : "展开") : (isEn ? "Collapse" : "收起")}
                                  </button>
                                )}
                              </div>
                            )}

                            {turn.streaming && !turn.answer && (
                              <div className={s.thinkingCard} aria-hidden="true">
                                <div className={s.thinkingSkeleton}>
                                  <span className={`${s.skeletonLine} ${s.skeletonW85}`} />
                                  <span className={`${s.skeletonLine} ${s.skeletonW70}`} />
                                  <span className={`${s.skeletonLine} ${s.skeletonW60}`} />
                                </div>
                              </div>
                            )}

                            {turn.answer && (
                              isCollapsed ? (
                                <p className={s.historyCollapsedPreview}>
                                  {turn.answer.replace(/[#*`>\n]+/g, " ").trim().slice(0, 160)}
                                </p>
                              ) : (
                                <div className={s.answerProse}>
                                  <ReactMarkdown
                                    remarkPlugins={[remarkGfm]}
                                    components={{
                                      a: ({ href, children }) => {
                                        const marker = href?.match(/^#evidence-(\d+)$/);
                                        const number = marker ? Number(marker[1]) : Number(children);
                                        const liveSrc = sourceByNum.get(number);
                                        const liveEv = evByNum.get(number);
                                        const demoEv = turn.id === "demo-1" ? DEMO_EVIDENCE[number - 1] : undefined;
                                        if ((marker && (demoEv || liveSrc || liveEv)) || (liveEv && liveEv.url === href)) {
                                          const tipTitle = liveSrc?.title ?? liveEv?.title ?? liveEv?.source ?? demoEv?.label ?? `${isEn ? "Source" : "来源"} ${number}`;
                                          const tipBody = liveSrc?.excerpt ?? demoEv?.detail ?? "";
                                          const isActive = focusedTurn?.id === turn.id && focusedCitation === number;
                                          return (
                                            <InlineCitationBadge
                                              number={number}
                                              tipTitle={tipTitle}
                                              tipBody={tipBody}
                                              isActive={isActive}
                                              onOpen={() => openEvidenceCitation(turn.id, number)}
                                            />
                                          );
                                        }
                                        return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
                                      },
                                    }}
                                  >
                                    {markdownText}
                                  </ReactMarkdown>
                                  {turn.streaming && <span className={s.streamingTail} aria-hidden="true" />}
                                </div>
                              )
                            )}

                            {turn.error && (
                              <div className={s.errorBanner} role="alert">
                                <span className={s.errorBannerText}>
                                  <span className={s.errorBannerBadge}>{isEn ? "Failed" : "请求失败"}</span>
                                  <span>{turn.error}</span>
                                </span>
                                <button
                                  type="button"
                                  className={s.errorRetryBtn}
                                  onClick={() => ask(turn.question, { lens: turn.lens, replaceTurnId: turn.id })}
                                >
                                  {isEn ? "Retry Now" : "立即重试"}
                                </button>
                              </div>
                            )}
                          </div>
                        )}

                        {!turn.streaming && turn.answer && !isCollapsed && (
                          <div className={s.actionBar}>
                            <div className={s.actionGroup} data-chat-tour={isTourTurn ? "turn-actions" : undefined}>
                              <Link
                                href={`/chat/studio?session=${encodeURIComponent(activeSessionId)}&turn=${encodeURIComponent(turn.id)}${turn.id === "demo-1" ? "&demo=1" : ""}${isEn ? "&lang=en" : ""}`}
                                className={s.actionGhostBtn}
                                data-emphasis="studio"
                                style={{ textDecoration: "none" }}
                              >
                                <IconSparkles size={13} /> {isEn ? "Studio" : "Studio 加工"}
                              </Link>
                              <button
                                type="button"
                                className={s.actionGhostBtn}
                                data-copied={copiedId === turn.id ? "true" : undefined}
                                onClick={() => copyAnswer(turn)}
                              >
                                {copiedId === turn.id ? <IconCheck size={13} /> : <IconCopy size={13} />}
                                {copiedId === turn.id ? (isEn ? "Copied" : "已复制") : (isEn ? "Copy" : "复制")}
                              </button>
                              {turnPrimarySym && (() => {
                                const starSym = turnPrimarySym;
                                const starred = hasSymbol(starSym);
                                return (
                                  <button
                                    type="button"
                                    className={s.actionGhostBtn}
                                    aria-pressed={starred}
                                    disabled={mutatingCode === starSym}
                                    onClick={() => void toggleSymbol(starSym)}
                                    style={starred ? { borderColor: "rgba(245, 158, 11, 0.45)", background: "#fffbeb", color: "#b45309" } : undefined}
                                  >
                                    {starred ? (isEn ? "★ Watchlisted" : "★ 已自选") : (isEn ? "☆ Watchlist" : "☆ 加自选")}
                                  </button>
                                );
                              })()}

                              <div className={s.popoverWrap} data-popover-root="true">
                                <button
                                  type="button"
                                  className={s.actionGhostBtn}
                                  title={isEn ? "Re-run this question from a different perspective (Bull / Bear / Earnings / Risk)" : "以多头 / 空头 / 财报 / 风险等不同分析视角重答"}
                                  aria-expanded={turnPopover?.turnId === turn.id && turnPopover.kind === "lens"}
                                  onClick={() =>
                                    setTurnPopover((cur) =>
                                      cur?.turnId === turn.id && cur.kind === "lens"
                                        ? null
                                        : { turnId: turn.id, kind: "lens" },
                                    )
                                  }
                                >
                                  {isEn ? "Switch Lens ▾" : "换视角重答 ▾"}
                                </button>
                                {turnPopover?.turnId === turn.id && turnPopover.kind === "lens" && (
                                  <div className={s.popoverMenu} role="menu" aria-label={isEn ? "Switch perspective" : "切换分析视角重答"}>
                                    <div className={s.popoverMenuHead}>{isEn ? "Re-run this question with a new lens (keeps prior answer)" : "以新视角立即重答本问题（保留原回答）"}</div>
                                    {lensOptions.map((opt) => {
                                      const isCurrent = (turn.lens ?? "default") === opt.id;
                                      return (
                                        <button
                                          key={opt.id}
                                          type="button"
                                          role="menuitem"
                                          className={s.popoverMenuItem}
                                          data-active={isCurrent ? "true" : undefined}
                                          disabled={isStreaming}
                                          onClick={() => {
                                            setTurnPopover(null);
                                            ask(turn.question, { lens: opt.id });
                                          }}
                                        >
                                          <strong>{opt.label}{isCurrent ? (isEn ? " · Active" : " · 当前") : ""}</strong>
                                          <small>{opt.desc}</small>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>

                              <div className={s.popoverWrap} data-popover-root="true">
                                <button
                                  type="button"
                                  className={s.actionGhostBtn}
                                  title={isEn ? "Regenerate answer or save to Personal-Agent notes" : "重新生成回答或保存到笔记"}
                                  aria-expanded={turnPopover?.turnId === turn.id && turnPopover.kind === "more"}
                                  onClick={() =>
                                    setTurnPopover((cur) =>
                                      cur?.turnId === turn.id && cur.kind === "more"
                                        ? null
                                        : { turnId: turn.id, kind: "more" },
                                    )
                                  }
                                >
                                  {isEn ? "More ▾" : "更多 ▾"}
                                </button>
                                {turnPopover?.turnId === turn.id && turnPopover.kind === "more" && (
                                  <div className={s.popoverMenu} role="menu" aria-label={isEn ? "More actions" : "更多操作"}>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className={s.popoverMenuItem}
                                      disabled={isStreaming}
                                      onClick={() => {
                                        setTurnPopover(null);
                                        ask(turn.question);
                                      }}
                                    >
                                      <strong><IconRotateCcw size={12} /> {isEn ? "Regenerate" : "重新生成"}</strong>
                                      <small>{isEn ? "Refresh live quotes & sources" : "按当前口径刷新最新行情与检索"}</small>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className={s.popoverMenuItem}
                                      onClick={() => {
                                        setTurnPopover(null);
                                        openSaveTurnToKnowledge(turn);
                                      }}
                                    >
                                      <strong><IconBookmark size={12} /> {isEn ? "Save to Notes" : "保存到笔记"}</strong>
                                      <small>{isEn ? "Store in Personal-Agent knowledge base" : "加入 Personal-Agent 知识库长期复用"}</small>
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        )}

                        {isLatest &&
                          !turn.streaming &&
                          turn.answer &&
                          turn.id !== "demo-1" &&
                          turn.answer.trim().length >= 80 &&
                          !dismissedActionTurns[turn.id] && (() => {
                            const push = knowledgePushes[turn.id];
                            const targetSym = turnPrimarySym;
                            const targetLabel = targetSym || (isEn ? "this symbol" : "当前标的");
                            const feedback = actionFeedbackByTurn[turn.id];

                            async function dispatchRoleFromPush(rolePreset: "quant" | "researcher" | "editor") {
                              if (pushDispatchBusy) return;
                              const key = `${turn.id}:${rolePreset}`;
                              setPushDispatchBusy(key);
                              setTurnPopover(null);
                              try {
                                const res = await delegateFromChat({
                                  query: buildDelegatedPromptForRole(rolePreset, turn.question, targetSym),
                                  rolePreset,
                                  symbol: targetSym,
                                  contextSummary: (turn.answer || "").slice(0, 2400),
                                  executionMode: "sandbox",
                                  origin: "chat_auto",
                                });
                                const presetName = getRolePreset(res.role_preset || rolePreset).name;
                                const botName = res.bot_name || presetName;
                                setActionFeedbackByTurn((prev) => ({
                                  ...prev,
                                  [turn.id]: {
                                    text: isEn ? `Dispatched to ${botName}` : `已派给「${botName}」后台执行`,
                                    url: res.agent_url,
                                  },
                                }));
                                setDispatchBanner({ botName, roleName: presetName, agentUrl: res.agent_url });
                              } catch (err) {
                                setActionFeedbackByTurn((prev) => ({
                                  ...prev,
                                  [turn.id]: { text: err instanceof Error ? err.message : (isEn ? "Dispatch failed, please retry" : "派单失败，请稍后重试") },
                                }));
                              } finally {
                                setPushDispatchBusy(null);
                              }
                            }

                            return (
                              <div className={s.knowledgePushCard} role="region" aria-label={isEn ? "Follow-up Actions" : "后续落地"}>
                                <div className={s.knowledgePushRow}>
                                  <span
                                    className={s.knowledgePushInlineLabel}
                                    title={push?.meta.autoReason || (isEn ? `Follow-up actions for ${targetLabel}` : `把「${targetLabel}」结论分派给专属角色后台推进`)}
                                  >
                                    <IconSparkles size={12} /> {isEn ? "Follow-up actions:" : "后续落地："}
                                  </span>
                                  <div className={s.knowledgePushActions}>
                                    <button
                                      type="button"
                                      className={s.knowledgePushPrimary}
                                      disabled={pushDispatchBusy === `${turn.id}:quant`}
                                      onClick={() => void dispatchRoleFromPush("quant")}
                                    >
                                      {pushDispatchBusy === `${turn.id}:quant`
                                        ? isEn
                                          ? "Dispatching…"
                                          : "派单中…"
                                        : isEn
                                          ? "Quant Analyst · Chart"
                                          : "量化分析师 · 出图"}
                                    </button>
                                    <button
                                      type="button"
                                      className={s.knowledgePushSecondary}
                                      onClick={() => {
                                        setHandoffTurnId(turn.id);
                                        setHandoffSource({
                                          title: push?.draft.title || turn.question.slice(0, 60),
                                          content: turn.answer,
                                          symbol: targetSym,
                                          format: "qa_note",
                                        });
                                      }}
                                    >
                                      <IconBell size={12} /> {isEn ? "Alert Sentinel · Watch" : "异动哨兵 · 盯盘"}
                                    </button>
                                    <div className={s.popoverWrap} data-popover-root="true">
                                      <button
                                        type="button"
                                        className={s.knowledgePushGhost}
                                        aria-expanded={turnPopover?.turnId === turn.id && turnPopover.kind === "push"}
                                        onClick={() =>
                                          setTurnPopover((cur) =>
                                            cur?.turnId === turn.id && cur.kind === "push"
                                              ? null
                                              : { turnId: turn.id, kind: "push" },
                                          )
                                        }
                                      >
                                        {isEn ? "More roles ▾" : "其他角色 ▾"}
                                      </button>
                                      {turnPopover?.turnId === turn.id && turnPopover.kind === "push" && (
                                        <div className={s.popoverMenu} role="menu" aria-label={isEn ? "More roles" : "其他研究落地角色"}>
                                          <button
                                            type="button"
                                            role="menuitem"
                                            className={s.popoverMenuItem}
                                            onClick={() => void dispatchRoleFromPush("researcher")}
                                          >
                                            <strong>{isEn ? "Chief Researcher · Deep Dive" : "派给「首席研究员」深挖"}</strong>
                                            <small>{isEn ? "Filings, moat, and evidence gaps" : "穿透财报公告、竞争格局与证据缺口"}</small>
                                          </button>
                                          <button
                                            type="button"
                                            role="menuitem"
                                            className={s.popoverMenuItem}
                                            onClick={() => void dispatchRoleFromPush("editor")}
                                          >
                                            <strong>{isEn ? "Briefing Editor · Summary" : "派给「晨晚报主编」定简报"}</strong>
                                            <small>{isEn ? "Concise recap & action items using memory" : "结合长期记忆梳理精炼复盘与行动清单"}</small>
                                          </button>
                                          <button
                                            type="button"
                                            role="menuitem"
                                            className={s.popoverMenuItem}
                                            onClick={() => {
                                              setTurnPopover(null);
                                              setDelegateTurn(turn);
                                              setDelegateDone(null);
                                              setDelegateError(null);
                                              const recPreset = recommendRolePresetForTask(turn.question);
                                              listBots()
                                                .then((res) => {
                                                  setDelegateBots(res.bots);
                                                  const recommended = res.bots.find((b) => b.role_preset === recPreset) ?? res.bots[0];
                                                  setDelegateBotId(recommended?.id || "");
                                                })
                                                .catch(() => {});
                                            }}
                                          >
                                            <strong><IconExternalLink size={12} /> {isEn ? "Custom Dispatch…" : "自定义派发角色…"}</strong>
                                            <small>{isEn ? "Pick role and edit task prompt" : "自选角色并微调沙箱执行任务描述"}</small>
                                          </button>
                                          <button
                                            type="button"
                                            role="menuitem"
                                            className={s.popoverMenuItem}
                                            onClick={() => {
                                              setTurnPopover(null);
                                              if (push && push.status !== "saved") {
                                                setSaveDraftTurnId(turn.id);
                                                setSaveDraftMeta(push.meta);
                                                setSaveDraft(push.draft);
                                              } else {
                                                openSaveTurnToKnowledge(turn);
                                              }
                                            }}
                                          >
                                            <strong><IconBookmark size={12} /> {push?.status === "saved" ? (isEn ? "Save Again" : "再次保存到笔记") : (isEn ? "Save to Notes" : "保存到笔记")}</strong>
                                            <small>{isEn ? "Keep as reusable research note" : "沉淀为可复用的研究笔记"}</small>
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      className={s.knowledgePushDismissBtn}
                                      aria-label={isEn ? "Dismiss" : "收起"}
                                      title={isEn ? "Dismiss follow-up bar" : "收起推荐动作"}
                                      onClick={() =>
                                        setDismissedActionTurns((prev) => ({
                                          ...prev,
                                          [turn.id]: true,
                                        }))
                                      }
                                    >
                                      <IconX size={12} />
                                    </button>
                                  </div>
                                </div>
                                {feedback && (
                                  <div className={s.knowledgePushSaved}>
                                    <IconCheck size={13} />
                                    <span>{feedback.text}</span>
                                    {feedback.url && (
                                      <Link href={feedback.url} style={{ color: "#4338ca", fontWeight: 700, marginLeft: 8, textDecoration: "none" }}>
                                        {isEn ? "View Progress →" : "去围观工作状态 →"}
                                      </Link>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })()}

                        {isLatest && !turn.streaming && turn.followups && turn.followups.length > 0 && (
                          <div className={s.followupStrip} aria-label={isEn ? "Suggested follow-ups" : "推荐追问"}>
                            {turn.followups.map((item) => (
                              <button
                                key={item}
                                type="button"
                                className={s.followupChip}
                                disabled={isStreaming}
                                onClick={() => ask(item)}
                              >
                                <IconCornerDownRight size={12} /> {item}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>

            {showJumpBottom && turns.length > 0 && (
              <button
                type="button"
                className={s.scrollBottomBtn}
                onClick={() => {
                  const el = scrollRef.current;
                  if (!el) return;
                  stickToEnd.current = true;
                  setShowJumpBottom(false);
                  el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
                }}
              >
                <IconArrowDown size={13} /> {isStreaming ? (isEn ? "Live output" : "查看生成进度") : (isEn ? "Jump to bottom" : "回到底部")}
              </button>
            )}
          </div>

          <form className={s.composerDock} onSubmit={handleSubmit}>
            <div className={s.composerInner}>
              {researchContextBanner && (
                <div
                  role="status"
                  style={{
                    marginBottom: 7,
                    padding: "7px 12px",
                    borderRadius: 10,
                    border: "1px solid #a7f3d0",
                    background: "#ecfdf5",
                    color: "#065f46",
                    fontSize: 12,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {isEn ? "Deep Research context loaded: " : "已载入深度研报上下文："}
                    <strong>{researchContextBanner.researchQuery}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setResearchContextBanner(null)}
                    aria-label={isEn ? "Dismiss context" : "清除研报上下文"}
                    style={{ border: 0, background: "transparent", color: "#047857", fontWeight: 700, cursor: "pointer" }}
                  >
                    ×
                  </button>
                </div>
              )}
              {inputError && (
                <div className={s.composerErrorTip} role="alert">
                  <span className={s.composerErrorIcon} aria-hidden="true">!</span>
                  <span>{inputError}</span>
                </div>
              )}
              <div className={s.composerCard} data-chat-tour="composer" data-error={inputError ? "true" : undefined}>
                <label className={s.srOnly} htmlFor="findesk-chat-question">输入研究问题</label>
                <textarea
                  id="findesk-chat-question"
                  ref={inputRef}
                  className={s.composerInput}
                  rows={1}
                  value={input}
                  onChange={(e) => {
                    const rawVal = e.target.value;
                    const nextVal = rawVal.length > HARD_PASTE_CAP ? rawVal.slice(0, HARD_PASTE_CAP) : rawVal;
                    setInput(nextVal);
                    if (rawVal.length > HARD_PASTE_CAP) {
                      setInputError(`粘贴内容过长已自动截断至 ${HARD_PASTE_CAP} 字；单次提问上限为 ${MAX_QUERY_LENGTH} 字`);
                    } else if (nextVal.length > MAX_QUERY_LENGTH) {
                      setInputError(`问题内容超过 ${MAX_QUERY_LENGTH} 字上限（当前 ${nextVal.length} 字），请精简后再提问`);
                    } else if (inputError) {
                      setInputError("");
                    }
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    isEn
                      ? `Ask a research question, e.g. ${quickPrompt}`
                      : `输入研究问题，如：${quickPrompt}`
                  }
                />
                <div className={s.composerFooter}>
                  <div className={s.composerMeta} data-chat-tour="mode-lens">
                    <div className={s.popoverWrap} data-popover-root="true">
                      <button
                        type="button"
                        className={s.lensSelectBtn}
                        title={isEn ? "Choose the analytical perspective (Balanced, Bull, Bear, Earnings, Risk)" : "预设后续提问的分析立场（均衡 / 多头 / 空头 / 财报 / 风险）"}
                        aria-expanded={composerLensOpen}
                        disabled={isStreaming}
                        onClick={() => setComposerLensOpen((v) => !v)}
                      >
                        <span>
                          {isEn ? "Perspective: " : "分析视角："}
                          {lensOptions.find((o) => o.id === lens)?.label ?? (isEn ? "Balanced" : "默认视角")}
                        </span>
                        <span aria-hidden="true">▾</span>
                      </button>
                      {composerLensOpen && (
                        <div className={`${s.popoverMenu} ${s.popoverUp}`} role="menu" aria-label={isEn ? "Choose Analyst Lens" : "选择分析视角"}>
                          <div className={s.popoverMenuHead}>{isEn ? "Preset perspective for upcoming questions" : "预设后续新提问的分析立场"}</div>
                          {lensOptions.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={lens === opt.id}
                              className={s.popoverMenuItem}
                              data-active={lens === opt.id ? "true" : undefined}
                              onClick={() => {
                                selectDefaultLens(opt.id);
                                setComposerLensOpen(false);
                              }}
                            >
                              <strong>{opt.label}</strong>
                              <small>{opt.desc}</small>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className={s.lensSelectBtn}
                      disabled={isStreaming || !ready}
                      onClick={() => ask(quickPrompt)}
                      title={quickPrompt}
                    >
                      <span>{isEn ? "Try sample →" : "试试示例 →"}</span>
                    </button>
                  </div>
                  <div className={s.composerSendWrap}>
                    {input.length > 0 && (
                      <span
                        className={s.charCounter}
                        data-state={isOverLimit ? "over" : isNearLimit ? "warn" : "normal"}
                        aria-live="polite"
                      >
                        {input.length}/{MAX_QUERY_LENGTH}
                      </span>
                    )}
                    {isStreaming ? (
                      <button type="button" className={s.stopBtn} onClick={stopStreaming}>
                        <IconStop size={12} /> {isEn ? "Stop" : "停止"}
                      </button>
                    ) : (
                      <button
                        type="submit"
                        className={s.sendBtn}
                        disabled={!ready}
                        data-empty={!input.trim() ? "true" : undefined}
                        data-over-limit={isOverLimit ? "true" : undefined}
                        title={
                          !input.trim()
                            ? (isEn ? "Enter a question first" : "请先输入问题")
                            : isOverLimit
                              ? (isEn ? `Exceeds ${MAX_QUERY_LENGTH} chars limit` : `超出 ${MAX_QUERY_LENGTH} 字上限，请精简后再提问`)
                              : (isEn ? "Ask" : "发送提问")
                        }
                      >
                        <IconSend size={13} /> {isEn ? "Ask" : "提问"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </form>

          <AnimatePresence>
            {activeReaderSource && (
              <motion.section
                key="source-reader-overlay"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.22, ease: "easeOut" }}
                className={s.sourceReaderOverlay}
                aria-label={isEn ? "Source Reader" : "来源原文阅读器"}
              >
                <div className={s.sourceReaderHead}>
                  <div className={s.sourceReaderTitleBlock}>
                    <div className={s.sourceReaderMeta}>
                      <span className={s.sourceNumBadge}>{activeReaderSource.n}</span>
                      <span className={s.sourceKindTag}>{kindLabel(activeReaderSource.kind, isEn)}</span>
                      {sourceFreshnessInfo(activeReaderSource, isEn) && (
                        <span
                          className={s.freshnessTag}
                          data-fresh={sourceFreshnessInfo(activeReaderSource, isEn)!.tone}
                        >
                          {sourceFreshnessInfo(activeReaderSource, isEn)!.label}
                        </span>
                      )}
                      <span>{[activeReaderSource.source, activeReaderSource.data_as_of, activeReaderSource.currency].filter(Boolean).join(" · ")}</span>
                    </div>
                    <h3>{activeReaderSource.title}</h3>
                  </div>
                  <div className={s.sourceReaderNav}>
                    <button
                      type="button"
                      className={s.readerNavBtn}
                      disabled={activeReaderIdx <= 0}
                      onClick={() => {
                        const prev = readerSources[activeReaderIdx - 1];
                        if (prev && selectedSource) openSourceReader(selectedSource.turnId, prev.n);
                      }}
                    >
                      {isEn ? "← Prev" : "← 上一条"}
                    </button>
                    <button
                      type="button"
                      className={s.readerNavBtn}
                      disabled={activeReaderIdx < 0 || activeReaderIdx >= readerSources.length - 1}
                      onClick={() => {
                        const next = readerSources[activeReaderIdx + 1];
                        if (next && selectedSource) openSourceReader(selectedSource.turnId, next.n);
                      }}
                    >
                      {isEn ? "Next →" : "下一条 →"}
                    </button>
                    {activeReaderSource.url && /^https?:\/\//i.test(activeReaderSource.url) && (
                      <a
                        href={activeReaderSource.url}
                        target="_blank"
                        rel="noreferrer"
                        className={s.readerNavBtn}
                        style={{ textDecoration: "none", color: "#4f46e5" }}
                      >
                        {isEn ? "Open Webpage" : "打开原网页"} <IconExternalLink size={12} />
                      </a>
                    )}
                    <button
                      type="button"
                      className={s.readerNavBtn}
                      onClick={() => setSelectedSource(null)}
                    >
                      <IconX size={13} /> {isEn ? "Close" : "关闭"}
                    </button>
                  </div>
                </div>
                <div className={s.sourceReaderBody}>
                  <div className={s.sourceReaderProse}>
                    {activeReaderSource.content || activeReaderSource.excerpt || (isEn ? "No additional passage text available." : "该来源暂无更多正文内容。")}
                  </div>
                </div>
              </motion.section>
            )}
          </AnimatePresence>
        </section>

        {/* Right: Sources & Metrics Inspector (Studio and Watch now live on dedicated routes) */}
        <aside className={`${s.cardPanel} ${s.rightPanel}`} aria-label={isEn ? "Sources & Metrics" : "来源与指标面板"}>
          <div className={s.cardHeader}>
            <div className={s.cardHeaderTitle}>
              <h2>{isEn ? "Sources & Metrics" : "来源与指标"}</h2>
              {activeSources.length > 0 && <span className={s.countBadge}>{activeSources.length}</span>}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Link
                href={`/chat/studio?session=${encodeURIComponent(activeSessionId)}${showingDemoTurn ? "&demo=1" : ""}${isEn ? "&lang=en" : ""}`}
                className={s.linkBtn}
              >
                Studio →
              </Link>
              <button
                type="button"
                className={s.collapseDrawerBtn}
                aria-label={isEn ? "Close right drawer" : "收起右侧面板"}
                title={isEn ? "Close right drawer" : "收起右侧面板"}
                onClick={() => setRightOpen(false)}
              >
                <IconX size={14} />
              </button>
            </div>
          </div>

          <div className={s.cardBody} ref={rightBodyRef}>
            {showingDemoTurn ? (
              <>
                <div className={s.metricsCard}>
                  <div className={s.metricsHead}>
                    <div>
                      <strong>{isEn ? `Tencent · ${TENCENT.code}` : `${TENCENT.name} · ${TENCENT.code}`}</strong>
                      <span>
                        {isEn
                          ? `Snapshot · ${DEMO_DATE} (${demoAgeLabel}, Static)`
                          : `演示快照 · ${DEMO_DATE}（${demoAgeLabel}，非实时）`}
                      </span>
                    </div>
                    <div className={s.metricsActions}>
                      <button
                        type="button"
                        className={s.linkBtn}
                        disabled={mutatingCode === TENCENT.code}
                        onClick={() => void toggleSymbol(TENCENT.code)}
                      >
                        {hasSymbol(TENCENT.code) ? (isEn ? "★ Watchlisted" : "★ 已自选") : (isEn ? "☆ Watchlist" : "☆ 加自选")}
                      </button>
                      <Link href={isEn ? `${selectedDeskHref}&lang=en` : selectedDeskHref} className={s.linkBtn}>{isEn ? "Chart →" : "K 线详情 →"}</Link>
                      <Link href={`/watch?symbol=${encodeURIComponent(TENCENT.code)}${isEn ? "&lang=en" : ""}`} className={s.linkBtn}>
                        {isEn ? "Set Alert →" : "设为定时盯盘 →"}
                      </Link>
                    </div>
                  </div>
                  <dl className={s.metricsGrid}>
                    {DEMO_METRICS.map(({ label, value }) => (
                      <div className={s.metricTile} key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <div className={s.evidenceList}>
                  {DEMO_EVIDENCE.map((item, idx) => (
                    <section
                      key={item.label}
                      className={s.evidenceCard}
                      data-citation={idx + 1}
                      data-active={focusedCitation === idx + 1 ? "true" : undefined}
                      role="button"
                      tabIndex={0}
                      onClick={() => openSourceReader("demo-1", idx + 1)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openSourceReader("demo-1", idx + 1);
                        }
                      }}
                    >
                      <div className={s.evidenceCardHead}><h3>{item.label}</h3></div>
                      <div className={s.evidenceExcerpt}>{item.detail}</div>
                      {item.url && (
                        <a href={item.url} target="_blank" rel="noreferrer" className={s.evidenceExtLink} onClick={(e) => e.stopPropagation()}>
                          打开腾讯财务报告 <IconExternalLink size={12} />
                        </a>
                      )}
                    </section>
                  ))}
                </div>
              </>
            ) : (
              <LiveEvidenceInspector
                turn={focusedTurn}
                focusedCitation={selectedSource?.n ?? focusedCitation}
                deskHref={selectedDeskHref}
                activeSymbol={focusedTurnSymbol}
                hasSymbol={hasSymbol}
                onToggleWatchlist={(code) => void toggleSymbol(code)}
                mutatingWatchCode={mutatingCode}
                isEn={isEn}
                onOpenSourceReader={(n) => {
                  const tid = focusedTurn?.id || turns.at(-1)?.id;
                  if (tid) openSourceReader(tid, n);
                }}
              />
            )}
          </div>
        </aside>
      </div>

      {saveDraft && (
        <SaveKnowledgeModal
          draft={saveDraft}
          autoReason={saveDraftMeta?.autoReason}
          autoCategory={saveDraftMeta?.autoCategory}
          sourceQuery={saveDraftMeta?.sourceQuery}
          sourceAnswer={saveDraftMeta?.sourceAnswer}
          onDisableAutoSuggest={() => setAutoSuggestDisabled(true)}
          onSaved={(item) => {
            const targetId = saveDraftTurnId || focusedTurn?.id;
            if (targetId) {
              setActionFeedbackByTurn((prev) => ({
                ...prev,
                [targetId]: { text: `已存入知识库：《${item.title}》`, url: "/agent?tab=knowledge" },
              }));
            }
            if (saveDraftTurnId) {
              setKnowledgePushes((prev) => {
                const existing = prev[saveDraftTurnId];
                if (!existing) return prev;
                return {
                  ...prev,
                  [saveDraftTurnId]: { ...existing, status: "saved" },
                };
              });
            }
          }}
          onClose={() => {
            setSaveDraft(null);
            setSaveDraftMeta(null);
            setSaveDraftTurnId(null);
          }}
        />
      )}

      {handoffSource && (
        <HandoffMonitorsModal
          source={handoffSource}
          onCreated={(cnt) => {
            if (handoffTurnId) {
              setActionFeedbackByTurn((prev) => ({
                ...prev,
                [handoffTurnId]: {
                  text: `已激活 ${cnt} 条后台定时盯盘规则（命中将由「异动哨兵」自动排查）`,
                  url: "/watch",
                },
              }));
            }
          }}
          onClose={() => {
            setHandoffSource(null);
            setHandoffTurnId(null);
          }}
        />
      )}

      {delegateTurn && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="交给 Personal-Agent 后台分析"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 95,
            background: "rgba(15, 23, 42, 0.42)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            style={{
              width: "min(520px, 100%)",
              borderRadius: 16,
              border: "1px solid rgba(226, 232, 240, 0.9)",
              background: "rgba(255, 255, 255, 0.96)",
              backdropFilter: "blur(14px)",
              padding: 18,
              display: "flex",
              flexDirection: "column",
              gap: 12,
              boxShadow: "0 12px 32px -4px rgba(15, 23, 42, 0.10), 0 4px 12px -2px rgba(15, 23, 42, 0.04)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ fontSize: 15, color: "#0f172a" }}>派发 Personal-Agent 在沙箱执行后续任务</strong>
              <button
                type="button"
                onClick={() => setDelegateTurn(null)}
                style={{ border: "1px solid rgba(226, 232, 240, 0.9)", background: "#fff", color: "#475569", borderRadius: 999, padding: "3px 10px", fontSize: 12 }}
              >
                关闭
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: "#64748b", lineHeight: 1.55 }}>
              基于刚才的问答结果直接执行定量验证（不重复回答问题）：在独立沙箱中编写 Python 拉取历史走势、测算回撤与波动率并输出图表 PNG：
            </p>

            {delegateError && (
              <div style={{ padding: "7px 10px", borderRadius: 10, background: "#fff1f2", border: "1px solid rgba(254, 205, 211, 0.9)", color: "#be123c", fontSize: 12 }}>
                {delegateError}
              </div>
            )}

            {delegateDone ? (
              <div style={{ padding: 12, borderRadius: 12, background: "#ecfdf5", border: "1px solid rgba(167, 243, 208, 0.9)", display: "flex", flexDirection: "column", gap: 8 }}>
                <strong style={{ fontSize: 13, color: "#047857" }}>
                  已交给「{delegateDone.bot_name}」在后台开始分析
                </strong>
                <div style={{ display: "flex", gap: 8 }}>
                  <Link
                    href={delegateDone.agent_url}
                    style={{
                      padding: "6px 14px",
                      borderRadius: 999,
                      background: "#4f46e5",
                      color: "#fff",
                      fontSize: 12.5,
                      fontWeight: 600,
                      textDecoration: "none",
                    }}
                  >
                    前往查看分析进度与图表 →
                  </Link>
                  <button
                    type="button"
                    onClick={() => setDelegateTurn(null)}
                    style={{ padding: "6px 12px", borderRadius: 999, border: "1px solid rgba(203, 213, 225, 0.9)", background: "#fff", color: "#475569", fontSize: 12 }}
                  >
                    留在 Chat-Bot
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 360, overflowY: "auto" }}>
                  {delegateBots.map((b) => {
                    const look = resolveBotAppearance(b);
                    const selected = b.id === delegateBotId;
                    const recommendedPreset = recommendRolePresetForTask(delegateTurn.question);
                    const isRecommended = (b.role_preset || "executor") === recommendedPreset;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setDelegateBotId(b.id)}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          padding: "8px 10px",
                          borderRadius: 12,
                          border: selected ? `1.5px solid ${look.preset.accent}` : "1px solid rgba(226, 232, 240, 0.9)",
                          background: selected ? look.preset.softBg : "#fff",
                          textAlign: "left",
                        }}
                      >
                        <AgentAoraAvatar
                          preset={look.castId}
                          shape={look.shape}
                          color={look.color}
                          face={look.face}
                          nose={look.nose}
                          style={look.style}
                          variant={look.variant}
                          size={36}
                          halo
                          seed={b.id}
                        />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 13, fontWeight: 600, color: "#0f172a" }}>
                            <span>{b.name}</span>
                            <span style={{ color: look.preset.accent, fontSize: 11.5 }}>{look.preset.tagline}</span>
                            {isRecommended && (
                              <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 7px", borderRadius: 999, background: "#eef2ff", color: "#4338ca" }}>
                                推荐承接
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 11.5, color: "#64748b", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {b.description || look.preset.description}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setDelegateTurn(null)}
                    style={{ padding: "6px 12px", borderRadius: 999, border: "1px solid rgba(203, 213, 225, 0.9)", background: "#fff", color: "#475569", fontSize: 12.5 }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={delegateBusy || !delegateBotId}
                    onClick={async () => {
                      if (!delegateTurn || delegateBusy) return;
                      setDelegateBusy(true);
                      setDelegateError(null);
                      try {
                        const targetSym = delegateTurn.symbol || activeSymbol;
                        const chosen = delegateBots.find((x) => x.id === delegateBotId);
                        const rolePreset = chosen?.role_preset || recommendRolePresetForTask(delegateTurn.question);
                        const execPrompt = buildDelegatedPromptForRole(rolePreset, delegateTurn.question, targetSym);
                        const res = await delegateFromChat({
                          query: execPrompt,
                          botId: delegateBotId,
                          rolePreset,
                          symbol: targetSym,
                          contextSummary: delegateTurn.id === "demo-1" ? "" : (delegateTurn.answer || "").slice(0, 2400),
                          executionMode: "sandbox",
                          origin: "chat_manual",
                        });
                        const roleName = getRolePreset(res.role_preset || rolePreset).name;
                        const botName = chosen?.name || res.bot_name || roleName;
                        setDelegateDone({ agent_url: res.agent_url, bot_name: botName });
                        setDispatchBanner({ botName, roleName, agentUrl: res.agent_url });
                      } catch (err) {
                        setDelegateError(err instanceof Error ? err.message : String(err));
                      } finally {
                        setDelegateBusy(false);
                      }
                    }}
                    style={{ padding: "6px 16px", borderRadius: 999, border: "1px solid #4f46e5", background: "#4f46e5", color: "#fff", fontSize: 12.5, fontWeight: 600 }}
                  >
                    {delegateBusy ? "派单中…" : "后台静默派发执行"}
                  </button>
                </div>
              </>
            )}
          </motion.div>
        </div>
      )}

      {errorToast && (
        <div className={s.errorToast} role="alert" aria-live="assertive">
          <div className={s.errorToastBody}>
            <div className={s.errorToastTitle}>提问连接异常</div>
            <div className={s.errorToastMsg}>{errorToast.message}</div>
          </div>
          <div className={s.errorToastActions}>
            <button
              type="button"
              className={s.errorRetryBtn}
              onClick={() => {
                const { question, lens: retryLens, turnId: retryTurnId } = errorToast;
                setErrorToast(null);
                ask(question, { lens: retryLens, replaceTurnId: retryTurnId });
              }}
            >
              {isEn ? "Retry Now" : "立即重试"}
            </button>
            <button
              type="button"
              className={s.errorDismissBtn}
              aria-label="关闭错误提示"
              onClick={() => setErrorToast(null)}
            >
              <IconX size={13} />
            </button>
          </div>
        </div>
      )}

      {dispatchBanner && (
        <div
          role="status"
          style={{
            position: "fixed",
            right: 20,
            bottom: 20,
            zIndex: 88,
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "10px 14px",
            borderRadius: 999,
            border: "1px solid rgba(199, 210, 254, 0.95)",
            background: "rgba(255, 255, 255, 0.96)",
            backdropFilter: "blur(14px)",
            boxShadow: "0 12px 32px -4px rgba(15, 23, 42, 0.16)",
            fontSize: 12.5,
            color: "#0f172a",
          }}
        >
          <span style={{ color: "#4f46e5", fontWeight: 700 }}>
            ✓ 已派给「{dispatchBanner.botName}」后台执行
          </span>
          <Link
            href={dispatchBanner.agentUrl}
            style={{ color: "#4f46e5", fontWeight: 700, textDecoration: "none" }}
          >
            去围观 →
          </Link>
          <button
            type="button"
            aria-label="关闭通知"
            onClick={() => setDispatchBanner(null)}
            style={{ border: 0, background: "transparent", color: "#64748b", fontSize: 13, cursor: "pointer", padding: "0 2px" }}
          >
            ×
          </button>
        </div>
      )}

      <ChatOnboardingTour ready={ready} forceOpen={showTour} onClose={() => setShowTour(false)} />
    </main>
  );
}

function LiveEvidenceInspector({
  turn,
  focusedCitation,
  deskHref,
  activeSymbol,
  hasSymbol,
  onToggleWatchlist,
  mutatingWatchCode,
  isEn = false,
  onOpenSourceReader,
}: {
  turn?: Turn;
  focusedCitation?: number;
  deskHref: string;
  activeSymbol?: string;
  hasSymbol?: (code?: string | null) => boolean;
  onToggleWatchlist?: (code: string) => void;
  mutatingWatchCode?: string | null;
  isEn?: boolean;
  onOpenSourceReader: (citationNumber: number) => void;
}) {
  const metrics = turn?.metrics;
  const sources = turn?.sources ?? [];
  const evidence = turn?.result?.evidence ?? [];
  const gaps = turn?.result?.data_gaps ?? [];
  const dir = fmt.sign(metrics?.change_pct);
  const mcapText = formatMarketCap(metrics?.market_cap, metrics?.currency, isEn);
  const volText = formatVolumeMetric(metrics?.volume, metrics?.stock_code, isEn);
  const amtText = formatAmountMetric(metrics?.amount, metrics?.currency, isEn);
  const monitorCode = metrics?.stock_code ?? activeSymbol;

  return (
    <>
      {turn?.streaming && (
        <div className={s.searchLiveBanner} role="status">
          <IconSparkles size={13} className={s.sparkleSpin} />
          <span className={s.shimmerText}>
            {sources.length > 0
              ? isEn
                ? `${sources.length} sources ready, gathering more…`
                : `已就绪 ${sources.length} 份资料，持续补充中…`
              : turn.progress || (isEn ? "Fetching live quotes and news in parallel…" : "正在并行抓取行情与资讯…")}
          </span>
        </div>
      )}

      {metrics && (
        <div className={s.metricsCard}>
          <div className={s.metricsHead}>
            <div>
              <strong>{localizeStockName(metrics.stock_code ?? monitorCode, metrics.stock_name ?? metrics.stock_code, isEn)}</strong>
              <span>{[metrics.provider, metrics.as_of].filter(Boolean).join(" · ")}</span>
            </div>
            <div className={s.metricsActions}>
              {monitorCode && onToggleWatchlist && (
                <button
                  type="button"
                  className={s.linkBtn}
                  disabled={mutatingWatchCode === monitorCode}
                  onClick={() => onToggleWatchlist(monitorCode)}
                >
                  {hasSymbol?.(monitorCode) ? (isEn ? "★ Watchlisted" : "★ 已自选") : (isEn ? "☆ Watchlist" : "☆ 加自选")}
                </button>
              )}
              <Link href={isEn ? `${deskHref}${deskHref.includes("?") ? "&" : "?"}lang=en` : deskHref} className={s.linkBtn}>{isEn ? "Chart →" : "K 线 →"}</Link>
              {monitorCode && (
                <Link href={`/watch?symbol=${encodeURIComponent(monitorCode)}${isEn ? "&lang=en" : ""}`} className={s.linkBtn}>
                  {isEn ? "+ Watch" : "+ 盯盘"}
                </Link>
              )}
            </div>
          </div>
          <dl className={s.metricsGrid}>
            {metrics.price != null && (
              <div className={s.metricTile}><dt>{isEn ? "Last" : "最新价"} ({metrics.currency || "—"})</dt><dd data-dir={dir}>{fmt.num(metrics.price)}</dd></div>
            )}
            {metrics.change_pct != null && (
              <div className={s.metricTile}><dt>{isEn ? "Change" : "涨跌幅"}</dt><dd data-dir={dir}>{fmt.pct(metrics.change_pct)}</dd></div>
            )}
            {volText && <div className={s.metricTile}><dt>{isEn ? "Volume" : "成交量"}</dt><dd>{volText}</dd></div>}
            {amtText && <div className={s.metricTile}><dt>{isEn ? "Turnover" : "成交额"}</dt><dd>{amtText}</dd></div>}
            {metrics.turnover_ratio != null && metrics.turnover_ratio > 0 && (
              <div className={s.metricTile}><dt>{isEn ? "Turnover Rate" : "换手率"}</dt><dd>{metrics.turnover_ratio.toFixed(2)}%</dd></div>
            )}
            {metrics.pe != null && <div className={s.metricTile}><dt>PE (TTM)</dt><dd>{metrics.pe.toFixed(2)}x</dd></div>}
            {metrics.pb != null && <div className={s.metricTile}><dt>PB</dt><dd>{metrics.pb.toFixed(2)}x</dd></div>}
            {mcapText && <div className={s.metricTile}><dt>{isEn ? "Market Cap" : "总市值"}</dt><dd>{mcapText}</dd></div>}
            {metrics.rsi != null && <div className={s.metricTile}><dt>RSI</dt><dd>{metrics.rsi.toFixed(1)}</dd></div>}
          </dl>
        </div>
      )}

      {sources.length === 0 && evidence.length === 0 ? (
        turn?.streaming ? (
          <div className={s.sourceRowList}>
            {[0, 1, 2].map((idx) => (
              <div key={idx} className={s.sourceRowSkeleton}>
                <span className={`${s.skeletonLine} ${idx % 2 === 0 ? s.skeletonW85 : s.skeletonW70}`} />
                <span className={`${s.skeletonLine} ${s.skeletonW60}`} />
              </div>
            ))}
          </div>
        ) : (
          <div className={s.sourceEmptyBox}>
            {isEn
              ? "Live quotes, filings, and web sources appear here automatically after asking. Click inline [1] badges to inspect passages, or open Studio above to generate briefs & tables."
              : "提问后将自动拉取行情快照、财报摘录与全网资讯，点击回答中的 [1] 引文即可在此定位核对；完成后可前往顶部「Studio 工坊」生成简报、脑图或对比表。"}
          </div>
        )
      ) : (
        <div className={s.evidenceList}>
          {sources.length > 0
            ? sources.map((src, idx) => {
                const num = Number(src.n) || idx + 1;
                const fresh = sourceFreshnessInfo(src, isEn);
                const extUrl = src.url && /^https?:\/\//i.test(src.url) ? src.url : null;
                return (
                  <div
                    key={src.id}
                    role="button"
                    tabIndex={0}
                    className={s.evidenceCard}
                    data-citation={num}
                    data-active={focusedCitation === num ? "true" : undefined}
                    onClick={() => onOpenSourceReader(num)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenSourceReader(num);
                      }
                    }}
                  >
                    <div className={s.evidenceCardTop}>
                      <span className={s.evidenceMetaCompact}>
                        <span className={s.sourceNumBadge}>{num}</span>
                        <span className={s.sourceKindTag}>{kindLabel(src.kind, isEn)}</span>
                        {fresh && (
                          <span className={s.freshnessTag} data-fresh={fresh.tone}>
                            {fresh.label}
                          </span>
                        )}
                        <span>{[src.source, src.data_as_of].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span className={s.evidenceTopRight}>
                        {extUrl && (
                          <a
                            href={extUrl}
                            target="_blank"
                            rel="noreferrer"
                            className={s.evidenceExtIcon}
                            title={isEn ? "Open source page" : "新标签打开原网页"}
                            aria-label={isEn ? `Open ${src.title}` : `新标签打开 ${src.title}`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <IconExternalLink size={12} />
                          </a>
                        )}
                        <span className={s.evidenceOpenBtn}>{isEn ? "Read →" : "原文 →"}</span>
                      </span>
                    </div>
                    <div className={s.evidenceTitleClamp}>{src.title}</div>
                    <div className={s.evidencePreviewClamp}>{src.excerpt || src.content}</div>
                  </div>
                );
              })
            : evidence.map((ev, idx) => {
                const num = ev.source_number ?? idx + 1;
                const text = ev.excerpts?.map((ex) => Object.values(ex).join(" · ")).join("\n") || "";
                const extUrl = ev.url && /^https?:\/\//i.test(ev.url) ? ev.url : null;
                return (
                  <div
                    key={ev.id}
                    role="button"
                    tabIndex={0}
                    className={s.evidenceCard}
                    data-citation={num}
                    data-active={focusedCitation === num ? "true" : undefined}
                    onClick={() => onOpenSourceReader(num)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenSourceReader(num);
                      }
                    }}
                  >
                    <div className={s.evidenceCardTop}>
                      <span className={s.evidenceMetaCompact}>
                        <span className={s.sourceNumBadge}>{num}</span>
                        <span>{[ev.source, ev.data_as_of].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span className={s.evidenceTopRight}>
                        {extUrl && (
                          <a
                            href={extUrl}
                            target="_blank"
                            rel="noreferrer"
                            className={s.evidenceExtIcon}
                            title={isEn ? "Open source page" : "新标签打开原网页"}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <IconExternalLink size={12} />
                          </a>
                        )}
                        <span className={s.evidenceOpenBtn}>{isEn ? "Read →" : "原文 →"}</span>
                      </span>
                    </div>
                    <div className={s.evidenceTitleClamp}>{ev.title || ev.source}</div>
                    <div className={s.evidencePreviewClamp}>{text || ev.source}</div>
                  </div>
                );
              })}
        </div>
      )}

      {gaps.length > 0 && (
        <div className={s.gapsBox}>
          <h3>{isEn ? "Data Gaps" : "数据缺口"}</h3>
          <ul>{gaps.map((gap, index) => <li key={index}>{gap}</li>)}</ul>
        </div>
      )}
    </>
  );
}
