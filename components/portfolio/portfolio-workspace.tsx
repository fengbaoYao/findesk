"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useLanguage } from "@/components/language-provider";
import { ProductNav } from "@/components/product-nav";
import {
  createPortfolioPosition,
  deletePortfolioPosition,
  getPortfolioAnalysis,
  listPortfolioPositions,
  updatePortfolioPosition,
} from "@/lib/api";
import { notifyWatchlistUpdated, useWatchlistWithPrices } from "@/lib/chat-bot/watchlist";
import { localizeStockName } from "@/lib/findesk-v3";
import type { PortfolioAnalysisResponse, PortfolioPosition } from "@/lib/types";
import { fmt, v2api, type SearchResult } from "@/lib/v2/api";
import s from "./portfolio-workspace.module.css";

const POPULAR_PICKS = [
  { code: "00700.HK", name: "腾讯控股" },
  { code: "600519.SH", name: "贵州茅台" },
  { code: "US.NVDA", name: "英伟达" },
  { code: "US.AAPL", name: "苹果" },
];

export function PortfolioWorkspace() {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const {
    items: watchlist,
    prices,
    loading: watchlistLoading,
    hasSymbol,
    addSymbol,
    removeSymbol,
    mutatingCode,
  } = useWatchlistWithPrices();

  const [positions, setPositions] = useState<PortfolioPosition[]>([]);
  const [analysis, setAnalysis] = useState<PortfolioAnalysisResponse | null>(null);
  const [loadingPos, setLoadingPos] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Watchlist search/add state
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  // Holding form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [stockCode, setStockCode] = useState("");
  const [stockName, setStockName] = useState("");
  const [costPrice, setCostPrice] = useState("");
  const [quantity, setQuantity] = useState("");
  const [savingPos, setSavingPos] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const loadPortfolio = useCallback(async () => {
    setLoadingPos(true);
    try {
      const list = await listPortfolioPositions();
      setPositions(Array.isArray(list) ? list : []);
      if (Array.isArray(list) && list.length > 0) {
        getPortfolioAnalysis({ language: isEn ? "en-US" : "zh-CN" })
          .then((res) => setAnalysis(res))
          .catch(() => setAnalysis(null));
      } else {
        setAnalysis(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingPos(false);
    }
  }, [isEn]);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      v2api
        .search(trimmed, 6)
        .then((rows) => {
          if (alive) setSearchResults(rows);
        })
        .catch(() => {
          if (alive) setSearchResults([]);
        })
        .finally(() => {
          if (alive) setSearching(false);
        });
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  async function handleAddWatchlist(rawCode: string) {
    const code = rawCode.trim();
    if (!code) return;
    setError(null);
    setNotice(null);
    try {
      await addSymbol(code);
      setQuery("");
      setSearchResults([]);
      setNotice(isEn ? `Added ${code} to watchlist.` : `已将 ${code} 加入自选股。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : isEn ? "Failed to add ticker." : "添加自选失败，请确认代码格式（如 600519.SH / 00700.HK / US.NVDA）");
    }
  }

  async function handleRemoveWatchlist(code: string) {
    setError(null);
    setNotice(null);
    try {
      await removeSymbol(code);
      setNotice(isEn ? `Removed ${code} from watchlist.` : `已将 ${code} 移出自选股。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function openNewPosition(prefill?: { code: string; name: string }) {
    setEditingId(null);
    setStockCode(prefill?.code || "");
    setStockName(prefill?.name || "");
    setCostPrice("");
    setQuantity("");
    setError(null);
    setFormOpen(true);
  }

  function openEditPosition(pos: PortfolioPosition) {
    setEditingId(pos.id ?? null);
    setStockCode(pos.stock_code);
    setStockName(pos.stock_name);
    setCostPrice(String(pos.cost_price));
    setQuantity(String(pos.quantity));
    setError(null);
    setFormOpen(true);
  }

  async function handleSavePosition(e: FormEvent) {
    e.preventDefault();
    if (savingPos) return;
    setError(null);
    setNotice(null);

    const code = stockCode.trim().toUpperCase();
    const name = stockName.trim() || code;
    const cost = Number(costPrice);
    const qty = Number(quantity);

    if (!code) {
      setError(isEn ? "Please enter a ticker symbol." : "请填写持仓标的代码（如 00700.HK / 600519.SH）");
      return;
    }
    if (!Number.isFinite(cost) || cost <= 0) {
      setError(isEn ? "Please enter a valid positive cost price." : "请输入有效的持仓成本价（大于 0）");
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setError(isEn ? "Please enter a valid positive share quantity." : "请输入有效的持股数量（大于 0）");
      return;
    }

    setSavingPos(true);
    try {
      const payload: PortfolioPosition = {
        stock_code: code,
        stock_name: name,
        cost_price: cost,
        quantity: qty,
      };
      if (editingId != null) {
        await updatePortfolioPosition(editingId, payload);
        setNotice(isEn ? `Updated holding ${name} (${code}).` : `已更新持仓：${name}（${code}）。`);
      } else {
        await createPortfolioPosition(payload);
        setNotice(isEn ? `Added holding ${name} (${code}).` : `已录入持仓：${name}（${code}）。`);
      }
      setFormOpen(false);
      setEditingId(null);
      notifyWatchlistUpdated();
      await loadPortfolio();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingPos(false);
    }
  }

  async function handleDeletePosition(id: number) {
    setError(null);
    setNotice(null);
    try {
      await deletePortfolioPosition(id);
      setConfirmDeleteId(null);
      notifyWatchlistUpdated();
      setNotice(isEn ? "Deleted holding." : "已删除该持仓记录。");
      await loadPortfolio();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const analysisByPosId = useMemo(() => {
    const map = new Map<number, PortfolioAnalysisResponse["positions"][number]>();
    for (const row of analysis?.positions ?? []) {
      if (row.position.id != null) map.set(row.position.id, row);
    }
    return map;
  }, [analysis]);

  const fallbackTotalCost = useMemo(
    () => positions.reduce((acc, p) => acc + p.cost_price * p.quantity, 0),
    [positions],
  );

  const totalCost = analysis?.total_cost ?? fallbackTotalCost;
  const totalMarketValue = analysis?.total_market_value ?? fallbackTotalCost;
  const totalPnl = analysis?.total_pnl ?? 0;
  const totalPnlPct = analysis?.total_pnl_pct ?? 0;
  const pnlDir = fmt.sign(totalPnl);

  return (
    <div className={s.shell}>
      <ProductNav active="portfolio" />
      <main className={s.layout}>
        <section className={s.hero}>
          <div>
            <h1 className={s.heroTitle}>
              {isEn ? "Watchlist & Portfolio" : "我的自选与持仓"}
            </h1>
            <p className={s.heroSub}>
              {isEn
                ? "Unified stock pool and holdings across Chat-Bot, Chart Desk, Watch Alerts, and Deep Research."
                : "全站统一的股票池与持仓账本：实时同步至 K 线看板、定时盯盘与深度研报关联解读。"}
            </p>
          </div>
          <div className={s.heroActions}>
            <button type="button" className={s.btnPrimary} onClick={() => openNewPosition()}>
              {isEn ? "+ Add Holding" : "+ 录入持仓"}
            </button>
            <Link href={isEn ? "/research?lang=en" : "/research"} className={s.btnGhost}>
              {isEn ? "Analyze in Deep Research →" : "带持仓做深度研报 →"}
            </Link>
            <Link href={isEn ? "/watch?lang=en" : "/watch"} className={s.btnGhost}>
              {isEn ? "Watch Alerts →" : "去配置盯盘 →"}
            </Link>
          </div>
        </section>

        {notice && <div className={s.noticeBox} role="status">{notice}</div>}
        {error && <div className={s.errorBox} role="alert">{error}</div>}

        <section className={s.summaryStrip} aria-label={isEn ? "Portfolio Summary" : "持仓概览"}>
          <div className={s.statCard}>
            <span>{isEn ? "Watchlist Stocks" : "自选关注数"}</span>
            <strong>{watchlist.length}</strong>
            <small>{isEn ? "Synced with Chat & Desk" : "与 Chat / K线 / 研报同步"}</small>
          </div>
          <div className={s.statCard}>
            <span>{isEn ? "Tracked Holdings" : "已录入持仓"}</span>
            <strong>{positions.length}</strong>
            <small>{analysis?.concentration_risk || (positions.length ? (isEn ? "Live monitoring active" : "已纳入风险与收益核算") : isEn ? "No positions yet" : "暂未录入持仓")}</small>
          </div>
          <div className={s.statCard}>
            <span>{isEn ? "Total Cost / Market Value" : "持仓总成本 / 市值"}</span>
            <strong>{positions.length ? fmt.num(totalMarketValue, 0) : "—"}</strong>
            <small>{positions.length ? `${isEn ? "Cost" : "成本"} ${fmt.num(totalCost, 0)} ${analysis?.currency || ""}` : isEn ? "Add holdings to compute" : "录入持仓后自动估值"}</small>
          </div>
          <div className={s.statCard}>
            <span>{isEn ? "Unrealized P&L" : "浮动盈亏"}</span>
            <strong className={positions.length && pnlDir === "up" ? s.up : positions.length && pnlDir === "down" ? s.down : undefined}>
              {positions.length ? `${totalPnl >= 0 ? "+" : ""}${fmt.num(totalPnl, 0)} (${fmt.pct(totalPnlPct, 2)})` : "—"}
            </strong>
            <small>{analysis?.technical_risk || (isEn ? "Mixed currency note if multi-market" : "多市场持仓按各自标的价格核算")}</small>
          </div>
        </section>

        <section className={s.twoCol}>
          {/* Left: Watchlist */}
          <div className={s.card}>
            <div className={s.cardHead}>
              <h2>{isEn ? `My Watchlist (${watchlist.length})` : `自选股票池 (${watchlist.length})`}</h2>
              <span style={{ fontSize: 12, color: "#64748b" }}>
                {isEn ? "Quick add by name or ticker" : "支持名称或代码添加"}
              </span>
            </div>

            <form
              className={s.searchBar}
              onSubmit={(e) => {
                e.preventDefault();
                const first = searchResults[0]?.stock_code ?? searchResults[0]?.code;
                void handleAddWatchlist(first || query);
              }}
            >
              <input
                className={s.input}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isEn ? "Ticker or name (e.g. 600519.SH, US.NVDA)…" : "输入股票名称或代码（如 600519.SH / 00700.HK）…"}
                aria-label={isEn ? "Search stock to add to watchlist" : "搜索添加自选股"}
              />
              <button
                type="submit"
                className={s.btnPrimary}
                disabled={!query.trim() || mutatingCode !== null}
              >
                {isEn ? "Add" : "加入自选"}
              </button>

              {query.trim() && (searching || searchResults.length > 0) && (
                <div className={s.searchPopover} role="listbox">
                  {searching && searchResults.length === 0 ? (
                    <div style={{ padding: "8px 12px", fontSize: 12, color: "#64748b" }}>
                      {isEn ? "Searching…" : "正在检索…"}
                    </div>
                  ) : (
                    searchResults.map((r, i) => {
                      const code = r.stock_code ?? r.code ?? "";
                      const stockTitle = localizeStockName(code, r.stock_name ?? r.name ?? code, isEn);
                      if (!code) return null;
                      return (
                        <button
                          key={`${code}-${i}`}
                          type="button"
                          className={s.searchOption}
                          onClick={() => void handleAddWatchlist(code)}
                        >
                          <span>{stockTitle}</span>
                          <span className={s.codeTag}>{code}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </form>

            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span style={{ fontSize: 11.5, color: "#64748b" }}>{isEn ? "Popular:" : "常用标的："}</span>
              {POPULAR_PICKS.map((pick) => {
                const added = hasSymbol(pick.code);
                const pickLabel = localizeStockName(pick.code, pick.name, isEn);
                return (
                  <button
                    key={pick.code}
                    type="button"
                    className={s.tinyBtn}
                    disabled={added || mutatingCode === pick.code}
                    onClick={() => void handleAddWatchlist(pick.code)}
                  >
                    {added ? `✓ ${pickLabel}` : `+ ${pickLabel}`}
                  </button>
                );
              })}
            </div>

            {watchlistLoading && watchlist.length === 0 ? (
              <div style={{ padding: "20px 0", textAlign: "center", color: "#64748b", fontSize: 13 }}>
                {isEn ? "Loading watchlist…" : "正在加载自选股…"}
              </div>
            ) : watchlist.length === 0 ? (
              <div style={{ padding: "20px 12px", textAlign: "center", borderRadius: 12, border: "1px dashed rgba(203,213,225,0.9)", color: "#64748b", fontSize: 13 }}>
                {isEn ? "Your watchlist is empty. Add tickers above or click ★ in Chat / Desk." : "暂无自选股，可从上方搜索添加，或在 Chat / K 线看板点击「☆ 加自选」。"}
              </div>
            ) : (
              <div className={s.rowList}>
                {watchlist.map((item) => {
                  const px = prices[item.code];
                  const dir = fmt.sign(px?.pct);
                  const displayName = localizeStockName(item.code, item.name, isEn);
                  return (
                    <div key={item.code} className={s.itemRow}>
                      <div className={s.itemMeta}>
                        <div className={s.itemTitle}>
                          <strong>{displayName}</strong>
                          <span className={s.codeTag}>{item.code}</span>
                        </div>
                        <div style={{ fontSize: 12, color: "#64748b" }}>
                          {px?.price != null ? (
                            <>
                              {isEn ? "Last" : "现价"} <strong>{fmt.num(px.price)}</strong>{" "}
                              {px.pct != null && (
                                <span className={dir === "up" ? s.up : dir === "down" ? s.down : undefined}>
                                  {fmt.pct(px.pct)}
                                </span>
                              )}
                            </>
                          ) : (
                            <span>{isEn ? "Quote synced on click" : "点击下方工具查看实时行情"}</span>
                          )}
                        </div>
                      </div>

                      <div className={s.itemActions}>
                        <button
                          type="button"
                          className={s.tinyBtn}
                          onClick={() => openNewPosition({ code: item.code, name: item.name || item.code })}
                        >
                          {isEn ? "+ Holding" : "录持仓"}
                        </button>
                        <Link href={`/chat/desk?symbol=${encodeURIComponent(item.code)}${isEn ? "&lang=en" : ""}`} className={s.tinyBtn}>
                          {isEn ? "Desk" : "K线"}
                        </Link>
                        <Link href={`/watch?symbol=${encodeURIComponent(item.code)}${isEn ? "&lang=en" : ""}`} className={s.tinyBtn}>
                          {isEn ? "Watch" : "盯盘"}
                        </Link>
                        <Link href={`/chat?symbol=${encodeURIComponent(item.code)}${isEn ? "&lang=en" : ""}`} className={s.tinyBtn}>
                          {isEn ? "Ask" : "问答"}
                        </Link>
                        <button
                          type="button"
                          className={`${s.tinyBtn} ${s.tinyDanger}`}
                          disabled={mutatingCode === item.code}
                          onClick={() => void handleRemoveWatchlist(item.code)}
                        >
                          {isEn ? "Remove" : "移除"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Portfolio Positions */}
          <div className={s.card}>
            <div className={s.cardHead}>
              <h2>{isEn ? `Portfolio Holdings (${positions.length})` : `我的持仓明细 (${positions.length})`}</h2>
              <button type="button" className={s.btnGhost} onClick={() => (formOpen ? setFormOpen(false) : openNewPosition())}>
                {formOpen ? (isEn ? "Close Form" : "收起表单") : isEn ? "+ Add Position" : "+ 新增持仓"}
              </button>
            </div>

            {formOpen && (
              <form className={s.formCard} noValidate onSubmit={handleSavePosition}>
                <strong style={{ fontSize: 13 }}>
                  {editingId != null ? (isEn ? "Edit Holding" : "编辑持仓记录") : isEn ? "Add Holding" : "录入新持仓"}
                </strong>
                <div className={s.formGrid}>
                  <label className={s.labelCol}>
                    <span>{isEn ? "Ticker Symbol" : "标的代码"}</span>
                    <input
                      aria-label={isEn ? "Holding symbol" : "持仓标的代码"}
                      className={s.input}
                      value={stockCode}
                      onChange={(e) => setStockCode(e.target.value)}
                      placeholder="00700.HK / 600519.SH"
                    />
                  </label>
                  <label className={s.labelCol}>
                    <span>{isEn ? "Stock Name" : "股票名称"}</span>
                    <input
                      aria-label={isEn ? "Holding name" : "持仓股票名称"}
                      className={s.input}
                      value={stockName}
                      onChange={(e) => setStockName(e.target.value)}
                      placeholder="腾讯控股 / 贵州茅台"
                    />
                  </label>
                  <label className={s.labelCol}>
                    <span>{isEn ? "Cost Price" : "持仓成本价"}</span>
                    <input
                      aria-label={isEn ? "Cost price" : "持仓成本价"}
                      type="number"
                      step="0.01"
                      min="0.001"
                      className={s.input}
                      value={costPrice}
                      onChange={(e) => setCostPrice(e.target.value)}
                      placeholder="380.00"
                    />
                  </label>
                  <label className={s.labelCol}>
                    <span>{isEn ? "Quantity (Shares)" : "持有股数"}</span>
                    <input
                      aria-label={isEn ? "Quantity" : "持有股数"}
                      type="number"
                      step="1"
                      min="0.01"
                      className={s.input}
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      placeholder="100"
                    />
                  </label>
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 2 }}>
                  <button type="submit" className={s.btnPrimary} disabled={savingPos}>
                    {savingPos ? (isEn ? "Saving…" : "保存中…") : editingId != null ? (isEn ? "Save Changes" : "保存修改") : (isEn ? "Save Holding" : "确认录入")}
                  </button>
                  <button type="button" className={s.btnGhost} onClick={() => setFormOpen(false)}>
                    {isEn ? "Cancel" : "取消"}
                  </button>
                </div>
              </form>
            )}

            {loadingPos && positions.length === 0 ? (
              <div style={{ padding: "20px 0", textAlign: "center", color: "#64748b", fontSize: 13 }}>
                {isEn ? "Loading portfolio…" : "正在加载持仓组合…"}
              </div>
            ) : positions.length === 0 ? (
              <div style={{ padding: "24px 14px", textAlign: "center", borderRadius: 12, border: "1px dashed rgba(203,213,225,0.9)", color: "#64748b", fontSize: 13, display: "grid", gap: 8 }}>
                <span>
                  {isEn
                    ? "No holdings recorded yet. Record your cost price and shares so Deep Research & Agent can tailor insights."
                    : "暂未录入任何持仓。录入成本价与持股数后，系统将自动计算浮盈亏并同步至「深度研报 · 关联持仓解读」。"}
                </span>
                <button type="button" className={s.btnPrimary} style={{ justifySelf: "center" }} onClick={() => openNewPosition()}>
                  {isEn ? "+ Add First Holding" : "+ 录入第一笔持仓"}
                </button>
              </div>
            ) : (
              <div className={s.rowList}>
                {positions.map((pos) => {
                  const detail = pos.id != null ? analysisByPosId.get(pos.id) : undefined;
                  const rowPnl = detail?.pnl;
                  const rowPnlPct = detail?.pnl_pct;
                  const rowDir = fmt.sign(rowPnl);
                  return (
                    <div key={pos.id ?? `${pos.stock_code}-${pos.cost_price}`} className={s.itemRow}>
                      <div className={s.itemMeta}>
                        <div className={s.itemTitle}>
                          <strong>{localizeStockName(pos.stock_code, pos.stock_name, isEn)}</strong>
                          <span className={s.codeTag}>{pos.stock_code}</span>
                          {detail?.signal_summary?.overall_signal && (
                            <span style={{ fontSize: 11, color: "#047857", background: "#ecfdf5", padding: "1px 7px", borderRadius: 999, fontWeight: 600 }}>
                              {detail.signal_summary.overall_signal}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 12, color: "#475569", display: "flex", gap: 10, flexWrap: "wrap" }}>
                          <span>{isEn ? "Qty" : "数量"}: <strong>{pos.quantity}</strong></span>
                          <span>{isEn ? "Cost" : "成本"}: <strong>{fmt.num(pos.cost_price, 2)}</strong></span>
                          {detail?.current_price != null && (
                            <span>{isEn ? "Current" : "现价"}: <strong>{fmt.num(detail.current_price, 2)}</strong></span>
                          )}
                          {rowPnl != null && rowPnlPct != null && (
                            <span className={rowDir === "up" ? s.up : rowDir === "down" ? s.down : undefined}>
                              {rowPnl >= 0 ? "+" : ""}{fmt.num(rowPnl, 0)} ({fmt.pct(rowPnlPct, 2)})
                            </span>
                          )}
                        </div>
                      </div>

                      <div className={s.itemActions}>
                        <Link href={`/chat/desk?symbol=${encodeURIComponent(pos.stock_code)}`} className={s.tinyBtn}>
                          {isEn ? "Desk" : "K线"}
                        </Link>
                        <Link
                          href={`/research?q=${encodeURIComponent(`结合持仓成本 ${pos.cost_price} 深度评估 ${pos.stock_name}（${pos.stock_code}）`)}&symbol=${encodeURIComponent(pos.stock_code)}`}
                          className={s.tinyBtn}
                        >
                          {isEn ? "Research" : "深研"}
                        </Link>
                        <button type="button" className={s.tinyBtn} onClick={() => openEditPosition(pos)}>
                          {isEn ? "Edit" : "编辑"}
                        </button>
                        {pos.id != null && (
                          confirmDeleteId === pos.id ? (
                            <>
                              <button
                                type="button"
                                className={`${s.tinyBtn} ${s.tinyDanger}`}
                                onClick={() => void handleDeletePosition(pos.id!)}
                              >
                                {isEn ? "Confirm" : "确认删除"}
                              </button>
                              <button
                                type="button"
                                className={s.tinyBtn}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                {isEn ? "Cancel" : "取消"}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className={`${s.tinyBtn} ${s.tinyDanger}`}
                              onClick={() => setConfirmDeleteId(pos.id!)}
                            >
                              {isEn ? "Delete" : "删除"}
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
