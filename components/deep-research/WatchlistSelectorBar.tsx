"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Briefcase, Check, ChevronDown, Plus, X } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { getWorkspaceWatchlist, listPortfolioPositions } from "@/lib/api";
import { normalizeWatchSymbol, WATCHLIST_SYNC_EVENT } from "@/lib/chat-bot/watchlist";
import type { PortfolioPosition, WatchlistItem } from "@/lib/types";

interface WatchlistSelectorBarProps {
  selectedSymbols: string[];
  onChangeSymbols: (next: string[]) => void;
  portfolioNote: string;
  onChangeNote: (next: string) => void;
  disabled?: boolean;
  compact?: boolean;
}

function normalizeSymbolKey(raw: string): string {
  const m = raw.match(/\(([^)]+)\)/);
  return normalizeWatchSymbol(m ? m[1] : raw);
}

export function WatchlistSelectorBar({
  selectedSymbols,
  onChangeSymbols,
  portfolioNote,
  onChangeNote,
  disabled = false,
  compact = false,
}: WatchlistSelectorBarProps) {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [holdings, setHoldings] = useState<PortfolioPosition[]>([]);
  const [customInput, setCustomInput] = useState("");
  const [noteOpen, setNoteOpen] = useState(Boolean(portfolioNote.trim()));

  const loadCandidates = useCallback(() => {
    let alive = true;
    Promise.all([
      getWorkspaceWatchlist().catch(() => null),
      listPortfolioPositions().catch(() => [] as PortfolioPosition[]),
    ]).then(([snap, posList]) => {
      if (!alive) return;
      if (Array.isArray(snap?.items)) {
        setWatchlist(snap.items);
      }
      if (Array.isArray(posList)) {
        setHoldings(posList);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const cancel = loadCandidates();
    if (typeof window === "undefined") return cancel;
    const onSync = () => {
      loadCandidates();
    };
    window.addEventListener(WATCHLIST_SYNC_EVENT, onSync);
    return () => {
      cancel();
      window.removeEventListener(WATCHLIST_SYNC_EVENT, onSync);
    };
  }, [loadCandidates]);

  const holdingKeySet = useMemo(
    () => new Set(holdings.map((h) => normalizeSymbolKey(h.stock_code))),
    [holdings],
  );

  const mergedCandidates = useMemo(() => {
    const list: Array<{ code: string; name: string; isHolding: boolean }> = [];
    const seen = new Set<string>();
    for (const h of holdings) {
      const key = normalizeSymbolKey(h.stock_code);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push({ code: h.stock_code, name: h.stock_name || h.stock_code, isHolding: true });
    }
    for (const w of watchlist) {
      const key = normalizeSymbolKey(w.code);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push({ code: w.code, name: w.name || w.code, isHolding: holdingKeySet.has(key) });
    }
    return list;
  }, [holdings, watchlist, holdingKeySet]);

  const selectedKeys = new Set(selectedSymbols.map(normalizeSymbolKey));

  const toggleCandidate = (label: string, code: string) => {
    if (disabled) return;
    const targetKey = normalizeSymbolKey(code || label);
    const exists = selectedSymbols.some((s) => normalizeSymbolKey(s) === targetKey);
    if (exists) {
      onChangeSymbols(selectedSymbols.filter((s) => normalizeSymbolKey(s) !== targetKey));
    } else {
      onChangeSymbols([...selectedSymbols, label]);
    }
  };

  const handleAddCustom = () => {
    if (disabled) return;
    const trimmed = customInput.trim();
    if (!trimmed) return;
    const targetKey = normalizeSymbolKey(trimmed);
    if (!selectedSymbols.some((s) => normalizeSymbolKey(s) === targetKey)) {
      onChangeSymbols([...selectedSymbols, trimmed]);
    }
    setCustomInput("");
  };

  const customOnlySymbols = selectedSymbols.filter((sym) => {
    const key = normalizeSymbolKey(sym);
    return !mergedCandidates.some((w) => normalizeSymbolKey(w.code) === key);
  });

  return (
    <div
      data-research-tour="watchlist-selector"
      className={`rounded-2xl border border-amber-200/80 bg-white/90 text-left shadow-soft ${
        compact ? "px-3.5 py-2.5" : "mx-auto mt-4 max-w-2xl px-4 py-3"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
          <span className="flex h-5 w-5 items-center justify-center rounded-md bg-amber-50 text-amber-700">
            <Briefcase className="h-3.5 w-3.5" />
          </span>
          <span>{isEn ? "Linked Holdings / Watchlist" : "关联持仓 / 自选解读"}</span>
          <span className="font-normal text-slate-500">
            {selectedSymbols.length > 0
              ? (isEn ? `${selectedSymbols.length} selected` : `已勾选 ${selectedSymbols.length} 个标的`)
              : (isEn ? "Synced from portfolio · select to contextualize report" : "已自动同步自选与持仓 · 勾选后生成联动解读")}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <Link href={isEn ? "/portfolio?lang=en" : "/portfolio"} className="text-[11px] font-medium text-slate-500 hover:text-amber-700">
            {isEn ? "Manage Portfolio →" : "管理自选/持仓 →"}
          </Link>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setNoteOpen((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[11px] font-medium text-amber-700 hover:text-amber-900 disabled:opacity-50"
          >
            <span>
              {noteOpen
                ? (isEn ? "Hide position note" : "收起仓位备注")
                : (isEn ? "Add position / preference note" : "补充持仓/偏好备注")}
            </span>
            <ChevronDown className={`h-3 w-3 transition-transform ${noteOpen ? "rotate-180" : ""}`} />
          </button>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {mergedCandidates.map((item) => {
          const label = item.name ? `${item.name} (${item.code})` : item.code;
          const active = selectedKeys.has(normalizeSymbolKey(item.code));
          return (
            <button
              key={item.code}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => toggleCandidate(label, item.code)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                active
                  ? "border-amber-500 bg-amber-50 text-amber-900 shadow-sm"
                  : "border-slate-200 bg-slate-50/80 text-slate-600 hover:border-amber-300 hover:bg-amber-50/40"
              } disabled:cursor-not-allowed disabled:opacity-60`}
            >
              {active && <Check className="h-3 w-3 text-amber-600" />}
              {item.isHolding && (
                <span className="rounded bg-amber-100 px-1 py-0.2 text-[10px] font-semibold text-amber-800">
                  {isEn ? "Holding" : "持仓"}
                </span>
              )}
              <span>{item.name || item.code}</span>
              <span className="font-mono text-[10.5px] opacity-70">{item.code}</span>
            </button>
          );
        })}

        {customOnlySymbols.map((sym) => (
          <button
            key={sym}
            type="button"
            disabled={disabled}
            aria-pressed="true"
            onClick={() => toggleCandidate(sym, sym)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-amber-500 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 shadow-sm transition hover:bg-amber-100 disabled:opacity-60"
            title={isEn ? "Click to remove custom symbol" : "点击移除该手动输入标的"}
          >
            <Check className="h-3 w-3 text-amber-600" />
            <span>{sym}</span>
            <X className="h-3 w-3 text-amber-700" />
          </button>
        ))}

        <div className="inline-flex items-center rounded-full border border-dashed border-slate-300 bg-white pl-2.5 pr-1 py-0.5 focus-within:border-amber-400">
          <input
            type="text"
            value={customInput}
            disabled={disabled}
            onChange={(e) => setCustomInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddCustom();
              }
            }}
            placeholder={isEn ? "+ Add ticker or name" : "+ 手动输入代码/名称"}
            className="w-32 border-0 bg-transparent text-xs text-slate-800 placeholder:text-slate-400 outline-none"
          />
          <button
            type="button"
            disabled={disabled || !customInput.trim()}
            onClick={handleAddCustom}
            aria-label={isEn ? "Add symbol" : "添加关联标的"}
            title={isEn ? "Add symbol" : "添加关联标的"}
            className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border-0 bg-amber-100 text-amber-800 transition hover:bg-amber-200 disabled:cursor-default disabled:bg-slate-100 disabled:text-slate-400"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      </div>

      {noteOpen && (
        <div className="mt-2.5 border-t border-slate-100 pt-2.5">
          <input
            type="text"
            value={portfolioNote}
            disabled={disabled}
            onChange={(e) => onChangeNote(e.target.value)}
            maxLength={500}
            placeholder={
              isEn
                ? "e.g., 30% Tencent weight; focus on CapEx ROI and cloud margin impact"
                : "例如：腾讯重仓 30%、关注英伟达对港股互联网 Capex 回报与 AI 云利润率传导"
            }
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 outline-none focus:border-amber-400 focus:bg-white"
          />
        </div>
      )}
    </div>
  );
}
