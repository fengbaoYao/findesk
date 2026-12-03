"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useLanguage } from "@/components/language-provider";
import { ProductNav } from "@/components/product-nav";
import { sameWatchSymbol, useWatchlistWithPrices } from "@/lib/chat-bot/watchlist";
import tencentChart from "@/lib/chat-bot/tencent-chart.json";
import {
  DEMO_DATE,
  DEMO_EVIDENCE,
  DEMO_METRICS,
  DEMO_PRICE,
  TENCENT,
  formatDemoSnapshotAge,
  localizeStockName,
  parseStockCode,
} from "@/lib/findesk-v3";
import {
  v2api,
  fmt,
  type Hotspot,
  type NewsItem,
  type PeHistory,
  type SearchResult,
  type StockAnalysis,
  type Valuation,
} from "@/lib/v2/api";
import s from "./stock-desk.module.css";

const KChart = dynamic(
  () => import("./kchart").then((m) => m.KChart),
  { ssr: false, loading: () => <div style={{ height: 320, background: "#f1f5f9", borderRadius: 10 }} /> },
);

type SectionStatus = "loading" | "ready" | "error";

type SectionOptions = {
  timeoutMs?: number;
  delayMs?: number;
  retries?: number;
};

function useSection<T>(
  key: string | undefined,
  load: (k: string, signal: AbortSignal) => Promise<T>,
  optsOrTimeout: number | SectionOptions = 10000,
) {
  const timeoutMs = typeof optsOrTimeout === "number" ? optsOrTimeout : (optsOrTimeout.timeoutMs ?? 10000);
  const delayMs = typeof optsOrTimeout === "number" ? 0 : (optsOrTimeout.delayMs ?? 0);
  const retries = typeof optsOrTimeout === "number" ? 0 : (optsOrTimeout.retries ?? 0);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ key: string; status: SectionStatus; data?: T; error?: string }>();
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!key) return;
    let active = true;
    let delayTimer: number | undefined;
    let activeCtrl: AbortController | null = null;
    let activeTimeout: number | undefined;

    setState({ key, status: "loading" });

    const attemptLoad = (remainingRetries: number) => {
      if (!active) return;
      const ctrl = new AbortController();
      activeCtrl = ctrl;
      let timedOut = false;
      activeTimeout = window.setTimeout(() => {
        timedOut = true;
        ctrl.abort();
        if (!active) return;
        if (remainingRetries > 0) {
          attemptLoad(remainingRetries - 1);
        } else {
          setState({ key, status: "error", error: "数据拉取超时，请点击重试" });
        }
      }, timeoutMs);

      load(key, ctrl.signal).then(
        (data) => {
          window.clearTimeout(activeTimeout);
          if (active) setState({ key, status: "ready", data });
        },
        (err) => {
          window.clearTimeout(activeTimeout);
          if (!active || timedOut || (err instanceof Error && err.name === "AbortError")) return;
          if (remainingRetries > 0) {
            window.setTimeout(() => attemptLoad(remainingRetries - 1), 220);
            return;
          }
          setState({
            key,
            status: "error",
            error: err instanceof Error ? err.message : "数据拉取失败",
          });
        },
      );
    };

    if (delayMs > 0) {
      delayTimer = window.setTimeout(() => attemptLoad(retries), delayMs);
    } else {
      attemptLoad(retries);
    }

    return () => {
      active = false;
      if (delayTimer) window.clearTimeout(delayTimer);
      if (activeTimeout) window.clearTimeout(activeTimeout);
      activeCtrl?.abort();
    };
  }, [key, load, tick, timeoutMs, delayMs, retries]);
  if (state && state.key === key) {
    return { ...state, reload };
  }
  return { status: "loading" as const, data: undefined, error: undefined, reload };
}

function resolveLooseSymbolInput(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const direct = parseStockCode(trimmed);
  if (direct) return direct;
  if (/^[A-Za-z]{1,5}$/.test(trimmed)) return `US.${trimmed.toUpperCase()}`;
  if (/^\d{5}$/.test(trimmed)) return `${trimmed}.HK`;
  return undefined;
}

const QUICK_SYMBOLS = [
  { code: "00700.HK", name: "腾讯控股" },
  { code: "US.AAPL", name: "苹果" },
  { code: "US.NVDA", name: "英伟达" },
  { code: "sh600519", name: "贵州茅台" },
];

const loadQuote = async (code: string, signal: AbortSignal) =>
  (await v2api.quotes([code], "zh-CN", true, signal))[code];
const loadAnalysis = (code: string, signal: AbortSignal) => v2api.analysis(code, "zh-CN", signal);
const loadStockNews = (code: string, signal: AbortSignal) => v2api.stockNews(code, 8, signal);
const loadValuation = (code: string, signal: AbortSignal) => v2api.workValuation(code, signal);
const loadPeHistory = (code: string, signal: AbortSignal) => v2api.workPeHistory(code, signal);
const loadHotspots = (_k: string, signal: AbortSignal) => v2api.hotspots(signal);
const loadGlobalNews = (_k: string, signal: AbortSignal) => v2api.globalNews(10, signal);

export function StockDesk({ demo, initialSymbol = "00700.HK" }: { demo: boolean; initialSymbol?: string }) {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const { items, prices, hasSymbol, toggleSymbol, mutatingCode } = useWatchlistWithPrices();
  const [active, setActive] = useState(initialSymbol);
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const searchSeqRef = useRef(0);

  useEffect(() => {
    setActive(initialSymbol);
  }, [initialSymbol]);

  const liveCode = demo ? undefined : active;
  const marketKey = demo ? undefined : "market";
  const quoteSection = useSection(liveCode, loadQuote, { timeoutMs: 12000 });
  const analysisSection = useSection(liveCode, loadAnalysis, { timeoutMs: 25000, retries: 1 });
  const valuationSection = useSection(liveCode, loadValuation, { timeoutMs: 14000 });
  const peSection = useSection(
    liveCode && /^(sh|sz|bj)\d{6}$/i.test(liveCode) ? liveCode : undefined,
    loadPeHistory,
    { timeoutMs: 14000 },
  );
  const stockNewsSection = useSection(liveCode, loadStockNews, { timeoutMs: 13000, delayMs: 180 });
  const hotspotSection = useSection(marketKey, loadHotspots, { timeoutMs: 12000, delayMs: 220 });
  const newsSection = useSection(marketKey, loadGlobalNews, { timeoutMs: 12000, delayMs: 260 });
  const demoAge = formatDemoSnapshotAge(isEn ? "en" : "zh", DEMO_DATE);

  useEffect(() => {
    const q = search.trim();
    const seq = ++searchSeqRef.current;
    if (!q || demo) {
      setSearchResults([]);
      setSearching(false);
      setHighlightIdx(0);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = setTimeout(() => {
      v2api
        .search(q, 6)
        .then((rows) => {
          if (!alive || searchSeqRef.current !== seq) return;
          setSearchResults(rows);
          setHighlightIdx(0);
          setSearching(false);
        })
        .catch(() => {
          if (!alive || searchSeqRef.current !== seq) return;
          setSearchResults([]);
          setSearching(false);
        });
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [search, demo]);

  function selectSymbol(rawCode: string) {
    const code = rawCode.trim();
    if (!code) return;
    searchSeqRef.current += 1;
    setActive(code);
    setSearch("");
    setSearchResults([]);
    setDropdownOpen(false);
    setSearching(false);
    setHighlightIdx(0);
    if (typeof window !== "undefined") {
      const nextParams = new URLSearchParams({ symbol: code });
      if (isEn) nextParams.set("lang", "en");
      const nextUrl = `/chat/desk?${nextParams.toString()}`;
      window.history.replaceState(null, "", nextUrl);
    }
  }

  async function commitSearch() {
    const q = search.trim();
    if (!q) return;
    const target = searchResults[highlightIdx] ?? searchResults[0];
    const picked = target?.stock_code ?? target?.code;
    if (typeof picked === "string" && picked) {
      selectSymbol(picked);
      return;
    }
    try {
      const rows = await v2api.search(q, 1);
      const firstCode = rows[0]?.stock_code ?? rows[0]?.code;
      if (typeof firstCode === "string" && firstCode) {
        selectSymbol(firstCode);
        return;
      }
    } catch {
      /* fallback to loose code parser */
    }
    const parsed = resolveLooseSymbolInput(q);
    if (parsed) selectSymbol(parsed);
  }

  function handleSearchSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void commitSearch();
  }

  function handleSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      setSearch("");
      setSearchResults([]);
      setDropdownOpen(false);
      return;
    }
    if (e.key === "ArrowDown" && searchResults.length > 0) {
      e.preventDefault();
      setHighlightIdx((i) => (i + 1) % searchResults.length);
      return;
    }
    if (e.key === "ArrowUp" && searchResults.length > 0) {
      e.preventDefault();
      setHighlightIdx((i) => (i - 1 + searchResults.length) % searchResults.length);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      void commitSearch();
    }
  }

  const chatParams = new URLSearchParams({ symbol: active });
  if (isEn) chatParams.set("lang", "en");
  const chatHref = `/chat?${chatParams.toString()}`;

  if (demo) {
    return (
      <div className={s.deskShell}>
        <ProductNav
          active="desk"
          subtitle={`演示快照 · ${DEMO_DATE}`}
          chatHref="/chat"
          deskHref="/chat/desk?demo=1"
          rightSlot={<Link href="/chat/desk" className={s.actionPill}>切换实时看板</Link>}
        />
        <div className={s.layout}>
          <main className={s.main}>
            <section className={s.card}>
              <div className={s.hero}>
                <div>
                  <div className={s.heroTitle}>
                    <h1>{TENCENT.name}</h1>
                    <span className={s.heroPrice}>{DEMO_PRICE}</span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        padding: "2px 8px",
                        borderRadius: 999,
                        background: "#fffbeb",
                        color: "#b45309",
                        border: "1px solid rgba(253, 230, 138, 0.9)",
                      }}
                    >
                      演示快照 · {DEMO_DATE}
                    </span>
                  </div>
                  <p className={s.heroSub}>
                    {TENCENT.code} ·{" "}
                    {isEn
                      ? `Local demo snapshot (${DEMO_DATE}, ${demoAge}; switch to live desk top-right)`
                      : `本地演示快照（截至 ${DEMO_DATE} · ${demoAge}，切换右上「切换实时看板」获取最新数据）`}
                  </p>
                </div>
                <div className={s.heroActions}>
                  <Link href="/chat" className={`${s.actionPill} ${s.actionPillPrimary}`}>去 Chat-Bot 提问 →</Link>
                  <Link
                    href={`/research?q=${encodeURIComponent("腾讯控股（00700.HK）最新基本面估值与 AI 商业化深度研报")}&symbol=${encodeURIComponent(TENCENT.code)}`}
                    className={s.actionPill}
                  >
                    生成深度研报 →
                  </Link>
                  <Link href={`/watch?symbol=${encodeURIComponent(TENCENT.code)}`} className={s.actionPill}>设为定时盯盘</Link>
                </div>
              </div>
            </section>
            <section className={s.statsGrid}>
              {DEMO_METRICS.map((m) => (
                <div className={s.statTile} key={m.label}><span>{m.label}</span><strong>{m.value}</strong></div>
              ))}
            </section>
            <section className={s.card}>
              <div className={s.cardHead}><h2>近 20 个交易日 K 线走势 <small>{DEMO_DATE}</small></h2></div>
              <KChart key="demo-chart" data={tencentChart} height={280} showMA={false} />
            </section>
            <section className={s.card}>
              <div className={s.cardHead}><h2>演示研究依据</h2></div>
              <div className={s.newsList}>
                {DEMO_EVIDENCE.map((ev) => (
                  <div key={ev.label} className={s.hotspotCard}>
                    <strong>{ev.label}</strong>
                    <span style={{ fontSize: 13, color: "#526072" }}>{ev.detail}</span>
                  </div>
                ))}
              </div>
            </section>
          </main>
        </div>
      </div>
    );
  }

  const analysis: StockAnalysis | null = analysisSection.data ?? null;
  const fast = quoteSection.data;
  const q = fast?.price != null
    ? { ...analysis?.quote, current_price: fast.price, change_pct: fast.pct ?? analysis?.quote?.change_pct, timestamp: fast.timestamp ?? analysis?.quote?.timestamp }
    : analysis?.quote;
  const rawStockName = analysis?.stock_name || items.find((i) => sameWatchSymbol(i.code, active))?.name || active;
  const stockName = localizeStockName(active, rawStockName, isEn);
  const ti = analysis?.technical_indicators ?? {};
  const dir = fmt.sign(q?.change_pct);
  const valuation: Valuation | null | undefined = valuationSection.data;
  const peHistory: PeHistory | null | undefined = peSection.data;
  const stockNews: NewsItem[] = stockNewsSection.data ?? [];
  const hotspots: Hotspot[] = hotspotSection.data ?? [];
  const globalNews: NewsItem[] = newsSection.data ?? [];

  // Unified 52-week range: prefer unified valuation 52w calendar bounds (shared with Chat-Bot),
  // falling back to trailing 250 trading days only when valuation bounds are absent.
  const yearBars = (analysis?.chart_series ?? []).slice(-250);
  const barHighs = yearBars.map((p) => p.high ?? p.close).filter((c): c is number => c != null);
  const barLows = yearBars.map((p) => p.low ?? p.close).filter((c): c is number => c != null);
  const baseHi52 = valuation?.high_52w ?? (barHighs.length ? Math.max(...barHighs) : null);
  const baseLo52 = valuation?.low_52w ?? (barLows.length ? Math.min(...barLows) : null);
  const hi52 = baseHi52 != null
    ? (typeof q?.high_price === "number" && q.high_price > 0 ? Math.max(baseHi52, q.high_price) : baseHi52)
    : null;
  const lo52 = baseLo52 != null
    ? (typeof q?.low_price === "number" && q.low_price > 0 ? Math.min(baseLo52, q.low_price) : baseLo52)
    : null;
  const range52Basis = valuation?.high_52w != null
    ? (isEn ? "52-week calendar range" : (valuation.range_52w_basis || "52周日历年区间"))
    : isEn
      ? `Last ${yearBars.length} trading days`
      : `近 ${yearBars.length} 个交易日`;
  const pos52 = hi52 != null && lo52 != null && q?.current_price != null && hi52 !== lo52
    ? Math.max(0, Math.min(100, ((q.current_price - lo52) / (hi52 - lo52)) * 100))
    : null;

  const valLoading = valuationSection.status === "loading" && !valuation;
  const quickChips = [
    ...items.map((it) => ({ code: it.code, name: localizeStockName(it.code, it.name, isEn) })),
    ...QUICK_SYMBOLS.filter((qs) => !items.some((it) => sameWatchSymbol(it.code, qs.code))).map((qs) => ({
      code: qs.code,
      name: localizeStockName(qs.code, qs.name, isEn),
    })),
  ];

  return (
    <div className={s.deskShell}>
      <ProductNav
        active="desk"
        chatHref={chatHref}
        deskHref={`/chat/desk?symbol=${encodeURIComponent(active)}${isEn ? "&lang=en" : ""}`}
        rightSlot={
          <Link href={isEn ? "/chat/desk?demo=1&lang=en" : "/chat/desk?demo=1"} className={s.actionPill}>
            {isEn ? "View Demo Snapshot" : "查看演示快照"}
          </Link>
        }
      />
      <div className={s.layout}>
        <section className={s.instrumentBar} aria-label={isEn ? "Ticker search and switch" : "标的搜索与快速切换"}>
          <div className={s.searchWrap}>
            <form className={s.searchForm} onSubmit={handleSearchSubmit}>
              <input
                className={s.searchInput}
                value={search}
                aria-label={isEn ? "Search stock name or ticker" : "搜索股票名称或代码"}
                onFocus={() => { if (search.trim()) setDropdownOpen(true); }}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearch(val);
                  setDropdownOpen(Boolean(val.trim()));
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={isEn ? "Search stock name or ticker (Enter)…" : "搜股票名称或代码（回车切换）…"}
              />
              {search.trim() && (
                <button type="submit" className={s.searchSubmitBtn}>
                  {isEn ? "Go" : "切换"}
                </button>
              )}
            </form>
            {dropdownOpen && search.trim() && (
              <div className={s.searchResults} role="listbox" aria-label="搜索结果建议">
                {searching && searchResults.length === 0 ? (
                  <div style={{ padding: "8px 10px", fontSize: 12, color: "#64748b" }}>正在搜索…</div>
                ) : searchResults.length > 0 ? (
                  searchResults.map((r, i) => {
                    const code = r.stock_code ?? r.code ?? "";
                    return (
                      <button
                        key={`${code}-${i}`}
                        type="button"
                        role="option"
                        aria-selected={i === highlightIdx}
                        data-highlighted={i === highlightIdx ? "true" : undefined}
                        className={s.searchBtn}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          if (typeof code === "string" && code) selectSymbol(code);
                        }}
                        onClick={() => {
                          if (typeof code === "string" && code) selectSymbol(code);
                        }}
                      >
                        <span>{r.stock_name ?? r.name}</span>
                        <span style={{ color: "#64748b" }}>{code}</span>
                      </button>
                    );
                  })
                ) : (
                  <div style={{ padding: "8px 10px", fontSize: 12, color: "#64748b" }}>
                    未找到匹配标的（支持代码如 US.AAPL / 00700.HK / sh600519）
                  </div>
                )}
              </div>
            )}
          </div>

          <div className={s.watchList} aria-label="常用标的一键切换">
            {quickChips.map((it) => {
              const px = prices[it.code];
              const pDir = fmt.sign(px?.pct);
              return (
                <button
                  key={it.code}
                  type="button"
                  className={s.watchItem}
                  data-active={sameWatchSymbol(active, it.code) ? "true" : undefined}
                  onClick={() => selectSymbol(it.code)}
                >
                  <span className={s.watchName}>{it.name}</span>
                  {px?.price != null && (
                    <span className={s.watchMeta}>
                      <span>{fmt.num(px.price)}</span>
                      {px?.pct != null && <span className={pDir === "up" ? s.up : pDir === "down" ? s.down : ""}>{fmt.pct(px.pct, 1)}</span>}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        <main className={s.main}>
          <section className={s.card}>
            <div className={s.hero}>
              <div>
                <div className={s.heroTitle}>
                  <h1>{stockName}</h1>
                  {q?.current_price != null && (
                    <>
                      <span className={s.heroPrice}>{fmt.num(q.current_price)}</span>
                      <span className={`${s.heroPct} ${dir === "up" ? s.up : dir === "down" ? s.down : ""}`}>{fmt.pct(q.change_pct)}</span>
                    </>
                  )}
                </div>
                <p className={s.heroSub}>
                  {active} ·{" "}
                  {q
                    ? isEn
                      ? `Updated ${fmt.time(q.timestamp)}`
                      : `更新 ${fmt.time(q.timestamp)}`
                    : quoteSection.status === "loading" || analysisSection.status === "loading"
                      ? isEn
                        ? `Loading live quote for ${active}…`
                        : `正在加载 ${active} 行情…`
                      : isEn
                        ? "Quote unavailable"
                        : "暂无行情"}{" "}
                  · {isEn ? "For research only" : "不构成投资建议"}
                </p>
              </div>
              <div className={s.heroActions}>
                <button
                  type="button"
                  className={s.actionPill}
                  aria-pressed={hasSymbol(active)}
                  disabled={mutatingCode === active}
                  onClick={() => void toggleSymbol(active)}
                  style={
                    hasSymbol(active)
                      ? { borderColor: "rgba(245, 158, 11, 0.45)", background: "#fffbeb", color: "#b45309" }
                      : undefined
                  }
                >
                  {hasSymbol(active) ? (isEn ? "★ Watchlisted" : "★ 已加自选") : isEn ? "☆ Add Watchlist" : "☆ 加自选"}
                </button>
                <Link href={chatHref} className={`${s.actionPill} ${s.actionPillPrimary}`}>
                  {isEn ? "Ask Chat-Bot →" : "去 Chat-Bot 提问 →"}
                </Link>
                <Link
                  href={`/research?q=${encodeURIComponent(`${stockName}（${active}）最新基本面估值与竞争格局深度研报`)}&symbol=${encodeURIComponent(active)}&autorun=1${isEn ? "&lang=en" : ""}`}
                  className={s.actionPill}
                >
                  {isEn ? "Deep Research →" : "生成深度研报 →"}
                </Link>
                <Link href={`/watch?symbol=${encodeURIComponent(active)}${isEn ? "&lang=en" : ""}`} className={s.actionPill}>
                  {isEn ? "Set Watch Alert" : "设为定时盯盘"}
                </Link>
              </div>
            </div>
          </section>

          <section className={s.statsGrid}>
            <div className={s.statTile}><span>{isEn ? "Open" : "今开"}</span><strong>{fmt.num(q?.open_price)}</strong><small>{isEn ? "High" : "高"} {fmt.num(q?.high_price)}</small></div>
            <div className={s.statTile}><span>{isEn ? "Low / Amp" : "最低 / 振幅"}</span><strong>{fmt.num(q?.low_price)}</strong><small>{isEn ? "Amp" : "振幅"} {fmt.num(q?.amplitude_pct, 1)}%</small></div>
            <div className={s.statTile}><span>{isEn ? "Volume" : "成交量"}</span><strong>{fmt.compact(q?.volume, isEn ? "en" : "zh")}</strong><small>{isEn ? "shares" : "股"}</small></div>
            <div className={s.statTile}><span>RSI</span><strong>{fmt.num(ti.RSI, 1)}</strong><small>{ti.RSI == null ? "—" : ti.RSI > 70 ? (isEn ? "Overbought" : "超买") : ti.RSI < 30 ? (isEn ? "Oversold" : "超卖") : (isEn ? "Neutral" : "中性")}</small></div>
            <div className={s.statTile}><span>MACD</span><strong>{fmt.num(ti.MACD, 2)}</strong><small>DIF {fmt.num(ti.DIF, 2)}</small></div>
          </section>

          <section className={s.splitGrid}>
            <div className={s.card}>
              <div className={s.cardHead}>
                <h2>
                  {isEn ? "Daily K-Line" : "日 K 线走势"}{" "}
                  <small>{active}（{isEn ? `${analysis?.chart_series?.length ?? 0} bars` : `共 ${analysis?.chart_series?.length ?? 0} 根`}）</small>
                </h2>
                {analysis?.signal_summary?.overall_signal && (
                  <span
                    className={s.badge}
                    title={
                      isEn
                        ? `Composite Technical Signal: ${analysis.signal_summary.overall_signal} (${analysis.signal_summary.overall_score}/5)`
                        : `综合技术信号：${analysis.signal_summary.overall_signal}（评分 ${analysis.signal_summary.overall_score}/5，1-5分制）`
                    }
                  >
                    {analysis.signal_summary.overall_signal}
                    {analysis.signal_summary.overall_score != null ? ` · ${analysis.signal_summary.overall_score}/5` : ""}
                  </span>
                )}
              </div>
              {analysisSection.status === "loading" ? (
                <div style={{ height: 320, background: "#f1f5f9", borderRadius: 10, display: "grid", placeItems: "center", color: "#64748b", fontSize: 13 }}>
                  {isEn ? `Loading K-line & technical indicators for ${active}…` : `正在加载 ${active} K 线与技术指标…`}
                </div>
              ) : analysisSection.status === "error" ? (
                <div style={{ height: 320, background: "#f8fafc", borderRadius: 10, display: "grid", placeItems: "center", gap: 10, color: "#64748b", fontSize: 13 }}>
                  <div style={{ textAlign: "center", display: "grid", gap: 8 }}>
                    <span>{analysisSection.error || (isEn ? `Failed to load chart for ${active}` : `加载 ${active} K 线超时或失败`)}</span>
                    <button type="button" className={s.actionPill} onClick={analysisSection.reload} style={{ justifySelf: "center" }}>
                      {isEn ? "Retry Chart" : "重试加载 K 线"}
                    </button>
                  </div>
                </div>
              ) : analysis?.chart_series?.length ? (
                <KChart key={active} data={analysis.chart_series} height={320} />
              ) : (
                <div style={{ height: 320, display: "grid", placeItems: "center", gap: 10, color: "#526072", textAlign: "center" }}>
                  <div style={{ display: "grid", gap: 8 }}>
                    <span>{isEn ? `No K-line series available for ${active}` : `暂无 ${active} K 线数据`}</span>
                    <button type="button" className={s.actionPill} onClick={analysisSection.reload} style={{ justifySelf: "center" }}>
                      {isEn ? "Retry Chart" : "重试加载 K 线"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className={s.card}>
              <div className={s.cardHead}><h2>{isEn ? "Moving Averages & Technicals" : "均线与技术速读"}</h2></div>
              <div>
                {(["MA5", "MA10", "MA20", "MA60"] as const).map((k) => {
                  const v = ti[k];
                  const above = v != null && q?.current_price != null && q.current_price >= v;
                  return (
                    <div key={k} className={s.maRow}>
                      <span>{k}</span>
                      <strong>{fmt.num(v)}</strong>
                      <span className={s.badge}>
                        {v == null || q?.current_price == null
                          ? "—"
                          : above
                            ? isEn
                              ? "Above MA"
                              : "价在线上"
                            : isEn
                              ? "Below MA"
                              : "价在线下"}
                      </span>
                    </div>
                  );
                })}
              </div>
              {(analysis?.technical_commentary ?? []).length > 0 && (
                <ul style={{ marginTop: 12, paddingLeft: 18, fontSize: 13, color: "#334155", display: "grid", gap: 6 }}>
                  {analysis!.technical_commentary!.slice(0, 4).map((c, idx) => <li key={idx}>{c}</li>)}
                </ul>
              )}
            </div>
          </section>

          <section className={s.card}>
            <div className={s.cardHead}>
              <h2>
                {isEn ? "Valuation Snapshot" : "估值快照"}{" "}
                <small>
                  {valuation?.provider ??
                    (valLoading
                      ? isEn
                        ? "Syncing…"
                        : "同步中…"
                      : valuationSection.status === "error"
                        ? isEn
                          ? "Sync timed out"
                          : "拉取超时"
                        : "")}
                </small>
              </h2>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                {valuationSection.status === "error" && (
                  <button type="button" className={s.actionPill} onClick={valuationSection.reload}>
                    {isEn ? "Retry" : "重试"}
                  </button>
                )}
                <small>{valuation?.as_of ? valuation.as_of.slice(0, 10) : ""}</small>
              </div>
            </div>
            <div className={s.statsGrid} style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
              <div className={s.statTile}><span>{isEn ? "P/E (TTM)" : "市盈率 PE"}</span><strong>{valLoading ? "…" : valuation?.pe != null ? fmt.num(valuation.pe, 2) : "—"}</strong></div>
              <div className={s.statTile}><span>{isEn ? "P/B" : "市净率 PB"}</span><strong>{valLoading ? "…" : valuation?.pb != null ? fmt.num(valuation.pb, 2) : "—"}</strong></div>
              <div className={s.statTile}><span>{isEn ? "P/S" : "市销率 PS"}</span><strong>{valLoading ? "…" : valuation?.ps != null ? fmt.num(valuation.ps, 2) : "—"}</strong></div>
              <div className={s.statTile}><span>{isEn ? "Market Cap" : "总市值"}</span><strong>{valLoading ? "…" : valuation?.market_cap && valuation.market_cap > 0 ? fmt.compact(valuation.market_cap, isEn ? "en" : "zh") : "—"}</strong></div>
            </div>
            {peHistory?.percentile != null && (
              <p style={{ marginTop: 10, fontSize: 12.5, color: "#526072" }}>
                {isEn ? (
                  <>
                    {peHistory.years ?? 5}-Year Historical PE Percentile: <strong>{peHistory.percentile.toFixed(0)}th</strong> (range {peHistory.min?.toFixed(1)} ~ {peHistory.max?.toFixed(1)})
                  </>
                ) : (
                  <>
                    A 股近 {peHistory.years ?? 5} 年 PE 历史分位：<strong>第 {peHistory.percentile.toFixed(0)} 分位</strong>（区间 {peHistory.min?.toFixed(1)} ~ {peHistory.max?.toFixed(1)}）
                  </>
                )}
              </p>
            )}
          </section>

          {pos52 != null && lo52 != null && hi52 != null && q?.current_price != null && (
            <section className={s.card}>
              <div className={s.cardHead}>
                <h2>{isEn ? "52-Week Range" : "52 周价格位置"} <small>{range52Basis}</small></h2>
                <small>{isEn ? `${pos52.toFixed(0)}th percentile` : `第 ${pos52.toFixed(0)} 分位`}</small>
              </div>
              <div className={s.rangeTrack}><div className={s.rangeThumb} style={{ left: `calc(${pos52}% - 7px)` }} /></div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#526072" }}>
                <span>{isEn ? "Low" : "低"} {lo52.toFixed(2)}</span>
                <strong>{isEn ? "Last" : "现价"} {q.current_price.toFixed(2)}</strong>
                <span>{isEn ? "High" : "高"} {hi52.toFixed(2)}</span>
              </div>
            </section>
          )}

          <section className={s.splitGrid}>
            <div className={s.card}>
              <div className={s.cardHead}><h2>{isEn ? "Market Hotspots" : "市场热点"} <small>{isEn ? "Click stock to switch" : "点击关联股切换"}</small></h2></div>
              <div className={s.hotspotGrid}>
                {hotspots.slice(0, 6).map((h, i) => (
                  <div key={i} className={s.hotspotCard}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <strong>{h.topic_name}</strong>
                      <span className={s.badge}>{isEn ? "Heat" : "热度"} {fmt.num(h.heat_score, 0)}</span>
                    </div>
                    <p style={{ margin: 0, fontSize: 12.5, color: "#526072" }}>{h.ai_summary ?? h.reason}</p>
                    {h.related_stocks && h.related_stocks.length > 0 && (
                      <div className={s.chipRow}>
                        {h.related_stocks.slice(0, 4).map((st, idx) => (
                          <button key={idx} type="button" className={s.stockChip} onClick={() => selectSymbol(st.stock_code)}>
                            {localizeStockName(st.stock_code, st.stock_name, isEn)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {hotspots.length === 0 && (
                  <div style={{ fontSize: 13, color: "#64748b", display: "grid", gap: 8, padding: "12px 0" }}>
                    <span>
                      {hotspotSection.status === "loading"
                        ? isEn
                          ? "Fetching market hotspots…"
                          : "正在拉取今日盘面热点…"
                        : hotspotSection.status === "error"
                          ? isEn
                            ? "Market hotspot feed timed out or is temporarily unavailable."
                            : "盘面热点拉取超时或暂不可用，请点击重试。"
                          : isEn
                            ? "No cached market hotspots right now."
                            : "当前时段暂无本地盘面热点缓存，可刷新重试或前往 Chat-Bot 实时检索今日主线。"}
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      {hotspotSection.status !== "loading" && (
                        <button type="button" className={s.actionPill} onClick={hotspotSection.reload}>
                          {hotspotSection.status === "error" ? (isEn ? "Retry" : "重试") : isEn ? "Refresh" : "刷新"}
                        </button>
                      )}
                      <Link href={isEn ? "/chat?lang=en" : "/chat"} style={{ color: "#047857", fontWeight: 600, textDecoration: "none" }}>
                        {isEn ? "Ask Chat-Bot →" : "去 Chat-Bot 查今日热点 →"}
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className={s.card}>
              <div className={s.cardHead}>
                <h2>
                  {stockNews.length
                    ? isEn
                      ? `${stockName} News`
                      : `${stockName} 资讯`
                    : isEn
                      ? "Global Live Headlines"
                      : "全局实时快讯"}
                </h2>
              </div>
              <div className={s.newsList}>
                {(stockNews.length ? stockNews : globalNews).slice(0, 8).map((n, idx) => (
                  <div key={idx} className={s.newsItem}>
                    <time>{fmt.time(n.published_at)}</time>
                    <div>{n.url && /^https?:\/\//i.test(n.url) ? <a href={n.url} target="_blank" rel="noreferrer">{n.title}</a> : n.title}</div>
                  </div>
                ))}
                {stockNews.length === 0 && globalNews.length === 0 && (
                  <div style={{ fontSize: 13, color: "#64748b", display: "grid", gap: 8, padding: "12px 0" }}>
                    <span>
                      {stockNewsSection.status === "loading" || newsSection.status === "loading"
                        ? isEn
                          ? `Fetching latest news for ${stockName}…`
                          : `正在获取 ${stockName} 最新资讯…`
                        : stockNewsSection.status === "error" || newsSection.status === "error"
                          ? isEn
                            ? "News feed timed out or failed to load."
                            : "实时快讯拉取超时或暂不可用，可点击重试或去 Chat-Bot 全网检索。"
                          : isEn
                            ? `No live headlines for ${stockName} right now.`
                            : `暂无 ${stockName} 实时快讯，可刷新重试或前往 Chat-Bot 并行全网检索。`}
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      {stockNewsSection.status !== "loading" && newsSection.status !== "loading" && (
                        <button
                          type="button"
                          className={s.actionPill}
                          onClick={() => {
                            stockNewsSection.reload();
                            newsSection.reload();
                          }}
                        >
                          {stockNewsSection.status === "error" || newsSection.status === "error"
                            ? isEn
                              ? "Retry"
                              : "重试"
                            : isEn
                              ? "Refresh"
                              : "刷新"}
                        </button>
                      )}
                      <Link href={chatHref} style={{ color: "#047857", fontWeight: 600, textDecoration: "none" }}>
                        {isEn ? `Search ${stockName} in Chat-Bot →` : `去 Chat-Bot 搜 ${stockName} 资讯 →`}
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
