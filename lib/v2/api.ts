// v2 data layer — typed access to the existing Financial Bot backend.
// All calls go through the same-origin /api proxy (app/api/[...path]) so no
// CORS or CSP changes are needed. Backend: FastAPI on the HK server.

import type { AgentHistoryTurn, MarketRegimeResponse, PortfolioPosition, StockAnalysisResponse } from "@/lib/types";

export function readStringField(value: unknown, key: string): string | undefined {
  if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) return;
  const field: unknown = Reflect.get(value, key);
  return typeof field === "string" ? field : undefined;
}

export type WatchItem = { code: string; name: string };
export type Quote = {
  stock_name: string; stock_code: string; current_price: number;
  change: number; change_pct: number; open_price?: number;
  high_price?: number; low_price?: number; volume?: number;
  amplitude_pct?: number; timestamp?: string;
};
export type ChartPoint = {
  date: string; open: number | null; high: number | null;
  low: number | null; close: number | null; volume?: number | null;
};
export type StockAnalysis = {
  stock_name: string; stock_code: string; market: string;
  quote: Quote;
  technical_indicators?: Record<string, number | null>;
  fundamentals?: Record<string, unknown>;
  chart_series?: ChartPoint[];
  signal_summary?: StockAnalysisResponse["signal_summary"];
  technical_commentary?: string[];
  news?: NewsItem[];
  data_gaps?: string[];
};
export type NewsItem = {
  id?: string; title: string; summary?: string; source?: string;
  published_at?: string; category?: string; url?: string; relation_type?: string;
};
export type Hotspot = {
  topic_name: string; heat_score: number; reason?: string;
  related_stocks?: { stock_name: string; stock_code: string; reason?: string }[];
  trend_direction?: string; ai_summary?: string; source?: string;
};
export type SearchResult = {
  stock_name?: string; name?: string; stock_code?: string; code?: string;
  market?: string; [k: string]: unknown;
};
export type Valuation = {
  pe?: number | null; pb?: number | null; ps?: number | null;
  market_cap?: number | null; thscode?: string; as_of?: string;
  provider?: string; currency?: string | null;
  high_52w?: number | null; low_52w?: number | null;
  range_52w_basis?: string | null;
};
export type PeHistory = {
  percentile?: number; min?: number; max?: number; years?: number;
  points?: { date: string; value: number }[];
  indicator?: string; thscode?: string; provider?: string;
};

class ApiError extends Error {
  constructor(path: string, readonly status: number) {
    super(`${path} → ${status}`);
  }
}

async function get<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/${path}`, { cache: "no-store", ...init });
  if (!res.ok) throw new ApiError(path, res.status);
  return res.json() as Promise<T>;
}

export type WorkBundle = {
  analysis?: StockAnalysis;
  news?: NewsItem[];
  hotspots?: Hotspot[];
  global_news?: NewsItem[];
  valuation?: Valuation;
  pe_history?: PeHistory;
};

const pendingLegacyBundles = new Map<string, Promise<WorkBundle>>();

async function workFundamentals<K extends "valuation" | "pe_history">(
  code: string, field: K, endpoint: string, signal?: AbortSignal,
): Promise<NonNullable<WorkBundle[K]> | null> {
  const stock = `stocks/${encodeURIComponent(code)}`;
  const combinedSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
    : AbortSignal.timeout(20000);
  try {
    return await get<NonNullable<WorkBundle[K]> | null>(`${stock}/${endpoint}`, { signal: combinedSignal });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) throw error;
    // A deployment with the existing backend may only offer work-bundle.
    let bundle = pendingLegacyBundles.get(code);
    if (!bundle) {
      bundle = get<WorkBundle>(`${stock}/work-bundle?language=zh-CN`, { signal: AbortSignal.timeout(20000) })
        .finally(() => pendingLegacyBundles.delete(code));
      pendingLegacyBundles.set(code, bundle);
    }
    return (await bundle)[field] ?? null;
  }
}

export const v2api = {
  watchlist: () => get<{ initialized: boolean; items: WatchItem[] }>("workspace/watchlist"),
  analysis: (code: string, lang = "zh-CN", signal?: AbortSignal) =>
    get<StockAnalysis>(`stocks/${encodeURIComponent(code)}/analysis?include_ai=false&language=${lang}`, signal ? { signal } : undefined),
  search: (q: string, limit = 8) =>
    get<SearchResult[]>(`stocks/search?q=${encodeURIComponent(q)}&limit=${limit}`),
  hotspots: (signal?: AbortSignal) => get<Hotspot[]>("hotspots", signal ? { signal } : undefined),
  marketRegime: () => get<MarketRegimeResponse>("market-regime"),
  globalNews: (limit = 12, signal?: AbortSignal) =>
    get<NewsItem[]>(`news/global?limit=${limit}`, signal ? { signal } : undefined),
  stockNews: (code: string, limit = 8, signal?: AbortSignal) =>
    get<NewsItem[]>(`stocks/${encodeURIComponent(code)}/news?limit=${limit}`, signal ? { signal } : undefined),
  portfolio: () => get<PortfolioPosition[]>("portfolio"),
  workValuation: (code: string, signal?: AbortSignal) => workFundamentals(code, "valuation", "work-valuation", signal),
  workPeHistory: (code: string, signal?: AbortSignal) => workFundamentals(code, "pe_history", "work-pe-history", signal),
  // Lightweight batch price — sub-second provider quotes (iFinD for HK/CN,
  // yfinance for US), NOT the heavy analysis pipeline. For fast first paint.
  quotes: async (codes: string[], lang = "zh-CN", fastOnly = false, signal?: AbortSignal) => {
    const reqSignal =
      signal && fastOnly
        ? AbortSignal.any([signal, AbortSignal.timeout(12000)])
        : signal ?? (fastOnly ? AbortSignal.timeout(12000) : undefined);
    const d = await get<{ quotes: Record<string, { price?: number; change_pct?: number; change?: number; timestamp?: string } | null> }>(
      `stocks/quotes?codes=${encodeURIComponent(codes.join(","))}&language=${lang}${fastOnly ? "&fast_only=true" : ""}`,
      reqSignal ? { signal: reqSignal } : undefined,
    );
    const out: Record<string, { price?: number; pct?: number; change?: number; timestamp?: string } | null> = {};
    for (const [k, q] of Object.entries(d?.quotes ?? {})) {
      out[k] = q ? { price: q.price, pct: q.change_pct, change: q.change, timestamp: q.timestamp } : null;
    }
    return out;
  },
  // One-shot aggregate — the work desk's whole page in a single round-trip
  // (backend pulls analysis + news + hotspots + global news in parallel).
  workBundle: (code: string, lang = "zh-CN") =>
    get<WorkBundle>(
      `stocks/${encodeURIComponent(code)}/work-bundle?language=${lang}`,
    ),
};

/* ---------- agent streaming ---------- */
export type AgentEvent = {
  kind: string; stage?: string; progress_pct?: number; message?: string;
  meta?: unknown; payload?: AgentResult | null;
};
export type ResearchStep = {
  tool?: string; status?: string; endpoint?: string;
  evidence_count?: number; retrieved_at?: string; finding?: string;
  data_gaps?: string[]; [k: string]: unknown;
};
export type AgentEvidence = {
  id: string; source_number?: number | null; source: string; url?: string | null;
  title?: string | null; retrieved_at: string; data_as_of?: string | null;
  provider_endpoint?: string | null; currency?: string | null;
  excerpts?: Record<string, string>[];
};
export type AgentResult = {
  intent?: string; summary?: string; actions?: string[];
  citations?: unknown[]; payload?: unknown; research_steps?: ResearchStep[];
  evidence?: AgentEvidence[]; data_gaps?: string[];
};

export type StreamHandlers = {
  onEvent?: (e: AgentEvent) => void;
  onToken?: (delta: string) => void;
  onDone?: (result: AgentResult | null) => void;
  onError?: (msg: string) => void;
};

export async function streamAgentQuery(
  query: string,
  handlers: StreamHandlers,
  opts: { history?: AgentHistoryTurn[]; researchMode?: string; language?: string; signal?: AbortSignal } = {},
): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/agent/query/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({
        query,
        history: opts.history ?? [],
        research_mode: opts.researchMode ?? "quick",
        language: opts.language ?? "zh-CN",
      }),
      signal: opts.signal,
      cache: "no-store",
    });
  } catch (error) {
    const message = error instanceof Error || error instanceof DOMException ? error.message : readStringField(error, "message");
    handlers.onError?.(message ?? "网络请求失败");
    return;
  }
  if (!res.ok || !res.body) {
    handlers.onError?.(`服务返回 ${res.status}`);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let final: AgentResult | null = null;
  const flush = (block: string) => {
    const dataLines = block.split("\n").filter((l) => l.startsWith("data:"));
    for (const dl of dataLines) {
      const json = dl.slice(5).trim();
      if (!json) continue;
      let ev: AgentEvent;
      try { ev = JSON.parse(json); } catch { continue; }
      handlers.onEvent?.(ev);
      if (ev.kind === "token") {
        const delta = readStringField(ev.meta, "delta") ?? ev.message ?? "";
        if (delta) handlers.onToken?.(delta);
      } else if (ev.kind === "result") {
        final = ev.payload ?? null;
      } else if (ev.kind === "error") {
        handlers.onError?.(ev.message || "研究出错");
      }
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        flush(buf.slice(0, idx));
        buf = buf.slice(idx + 2);
      }
    }
    if (buf.trim()) flush(buf);
  } catch (error) {
    const name = error instanceof Error || error instanceof DOMException ? error.name : readStringField(error, "name");
    if (name !== "AbortError") {
      const message = error instanceof Error || error instanceof DOMException ? error.message : readStringField(error, "message");
      handlers.onError?.(message ?? "流中断");
    }
    return;
  }
  handlers.onDone?.(final);
}

/* ---------- V3 fast streaming bot ---------- */
export type V3BotSource = {
  id: string;
  n: number;
  kind: "quote" | "analysis" | "valuation" | "news" | "hotspot" | "web" | "sec" | "ifind";
  title: string;
  source: string;
  url?: string | null;
  data_as_of?: string | null;
  retrieved_at: string;
  currency?: string | null;
  freshness?: "today" | "recent" | "older" | "stale" | "undated";
  age_days?: number | null;
  excerpt: string;
  content: string;
};

export type V3BotMetrics = {
  stock_name?: string;
  stock_code?: string;
  price?: number | null;
  change?: number | null;
  change_pct?: number | null;
  volume?: number | null;
  amount?: number | null;
  turnover_ratio?: number | null;
  pe?: number | null;
  pb?: number | null;
  market_cap?: number | null;
  rsi?: number | null;
  ma20?: number | null;
  ma60?: number | null;
  currency?: string | null;
  as_of?: string | null;
  provider?: string | null;
};

export type V3BotPlanStep = {
  id: string;
  lane: string;
  title: string;
  detail: string;
  status: "running" | "done" | "empty" | "unavailable";
  count?: number;
};

export type V3BotResult = AgentResult & {
  metrics?: V3BotMetrics | null;
  sources?: V3BotSource[];
};

export type V3BotStreamHandlers = {
  onIntent?: (data: {
    queries: string[];
    lanes: string[];
    plan?: V3BotPlanStep[];
    targets: { code: string; name: string }[];
    message?: string;
  }) => void;
  onStepUpdate?: (data: { lane: string; status: V3BotPlanStep["status"]; count?: number }) => void;
  onSource?: (source: V3BotSource) => void;
  onProgress?: (data: { message?: string; metrics?: V3BotMetrics | null }) => void;
  onDelta?: (text: string) => void;
  onSuggest?: (questions: string[]) => void;
  onDone?: (result: V3BotResult | null) => void;
  onError?: (msg: string) => void;
};

export type AnalystLens = "default" | "buy_side" | "short_seller" | "macro_risk";

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function streamV3BotQuery(
  query: string,
  handlers: V3BotStreamHandlers,
  opts: {
    activeSymbol?: string;
    history?: AgentHistoryTurn[];
    sessionId?: string;
    language?: string;
    lens?: AnalystLens;
    signal?: AbortSignal;
  } = {},
): Promise<void> {
  const payloadBody = JSON.stringify({
    query,
    active_symbol: opts.activeSymbol || null,
    history: opts.history ?? [],
    session_id: opts.sessionId || null,
    language: opts.language ?? "zh-CN",
    lens: opts.lens ?? "default",
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let res: Response;
    try {
      res = await fetch("/api/v3/bot/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: payloadBody,
        signal: opts.signal,
        cache: "no-store",
      });
    } catch (error) {
      const name = error instanceof Error || error instanceof DOMException ? error.name : readStringField(error, "name");
      if (name === "AbortError" || opts.signal?.aborted) return;
      if (attempt === 0) {
        await sleepMs(450, opts.signal);
        if (opts.signal?.aborted) return;
        continue;
      }
      const message = error instanceof Error || error instanceof DOMException ? error.message : readStringField(error, "message");
      const hint = message && !/failed to fetch/i.test(message) ? `（${message}）` : "";
      handlers.onError?.(`与研究服务的网络连接暂时中断${hint}（已自动重试 1 次），请点击「立即重试」重新发起。`);
      return;
    }

    if (!res.ok || !res.body) {
      if (attempt === 0 && (res.status === 502 || res.status === 503 || res.status === 504)) {
        await sleepMs(450, opts.signal);
        if (opts.signal?.aborted) return;
        continue;
      }
      handlers.onError?.(`研究服务暂时不可用（HTTP ${res.status}），请点击「立即重试」。`);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let final: V3BotResult | null = null;
    let failed = false;
    let receivedAnyDelta = false;
    let doneEmitted = false;

    const dispatch = (block: string) => {
      const lines = block.split("\n");
      let eventName = "";
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      for (const raw of dataLines) {
        if (!raw) continue;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          continue;
        }
        const kind = (typeof parsed.kind === "string" ? parsed.kind : eventName) || "";
        if (kind === "intent") {
          handlers.onIntent?.({
            queries: Array.isArray(parsed.queries) ? (parsed.queries as string[]) : [],
            lanes: Array.isArray(parsed.lanes) ? (parsed.lanes as string[]) : [],
            plan: Array.isArray(parsed.plan) ? (parsed.plan as V3BotPlanStep[]) : undefined,
            targets: Array.isArray(parsed.targets) ? (parsed.targets as { code: string; name: string }[]) : [],
            message: typeof parsed.message === "string" ? parsed.message : undefined,
          });
        } else if (kind === "step_update" && typeof parsed.lane === "string") {
          handlers.onStepUpdate?.({
            lane: parsed.lane,
            status: (typeof parsed.status === "string" ? parsed.status : "done") as V3BotPlanStep["status"],
            count: typeof parsed.count === "number" ? parsed.count : undefined,
          });
        } else if (kind === "source" && parsed.source && typeof parsed.source === "object") {
          handlers.onSource?.(parsed.source as V3BotSource);
        } else if (kind === "progress") {
          handlers.onProgress?.({
            message: typeof parsed.message === "string" ? parsed.message : undefined,
            metrics: (parsed.metrics as V3BotMetrics | null | undefined) ?? undefined,
          });
        } else if (kind === "delta" && typeof parsed.text === "string" && parsed.text) {
          receivedAnyDelta = true;
          handlers.onDelta?.(parsed.text);
        } else if (kind === "result" && parsed.payload && typeof parsed.payload === "object") {
          final = parsed.payload as V3BotResult;
          if (!doneEmitted && !failed) {
            doneEmitted = true;
            handlers.onDone?.(final);
          }
        } else if (kind === "suggest" && Array.isArray(parsed.questions)) {
          handlers.onSuggest?.(parsed.questions as string[]);
        } else if (kind === "error") {
          failed = true;
          handlers.onError?.(typeof parsed.message === "string" ? parsed.message : "研究请求失败，请重试");
        }
      }
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          dispatch(buf.slice(0, idx));
          buf = buf.slice(idx + 2);
        }
      }
      if (buf.trim()) dispatch(buf);
    } catch (error) {
      const name = error instanceof Error || error instanceof DOMException ? error.name : readStringField(error, "name");
      if (name === "AbortError" || opts.signal?.aborted) return;
      if (!receivedAnyDelta && attempt === 0) {
        await sleepMs(450, opts.signal);
        if (opts.signal?.aborted) return;
        continue;
      }
      const msg = receivedAnyDelta
        ? "研究结果流中途断开，已为你保留已输出内容；可点击「立即重试」重新获取完整回答。"
        : "研究结果流连接中断，请点击「立即重试」重新获取。";
      handlers.onError?.(msg);
      return;
    }

    if (!failed && !doneEmitted) {
      if (!receivedAnyDelta && !final) {
        if (attempt === 0) {
          await sleepMs(450, opts.signal);
          if (opts.signal?.aborted) return;
          continue;
        }
        handlers.onError?.("研究结果流未正常返回内容，请点击「立即重试」重新发起。");
        return;
      }
      doneEmitted = true;
      handlers.onDone?.(final);
    }
    return;
  }
}

export type KnowledgeSuggestResponse = {
  worthy: boolean;
  category: string;
  reason: string;
  draft: {
    title: string;
    summary: string;
    content: string;
    tags: string[];
  } | null;
};

export async function suggestKnowledgeSave(payload: {
  query: string;
  answer: string;
  symbol?: string;
  sources?: Array<{ n: number; title: string; source: string; excerpt?: string }>;
  force?: boolean;
}): Promise<KnowledgeSuggestResponse> {
  const res = await fetch("/api/v3/bot/knowledge-suggest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: payload.query,
      answer: payload.answer,
      symbol: payload.symbol || null,
      sources: payload.sources ?? [],
      force: Boolean(payload.force),
    }),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`提炼失败 (${res.status})`);
  }
  return (await res.json()) as KnowledgeSuggestResponse;
}

/* ---------- formatting helpers ---------- */
export const fmt = {
  pct: (n?: number | null, digits = 2) =>
    n == null ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(digits)}%`,
  num: (n?: number | null, digits = 2) =>
    n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits }),
  compact: (n?: number | null, lang: "zh" | "en" = "zh") => {
    if (n == null) return "—";
    const a = Math.abs(n);
    if (lang === "en") {
      if (a >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
      if (a >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
      if (a >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
      if (a >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
      return n.toLocaleString("en-US");
    }
    if (a >= 1e12) return (n / 1e12).toFixed(2) + "万亿";
    if (a >= 1e8) return (n / 1e8).toFixed(2) + "亿";
    if (a >= 1e4) return (n / 1e4).toFixed(1) + "万";
    return n.toLocaleString();
  },
  sign: (n?: number | null) => (n == null ? "" : n > 0 ? "up" : n < 0 ? "down" : ""),
  time: (iso?: string) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(+d)) return iso.slice(5, 16);
    return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  },
};
