"use client";

import { useCallback, useEffect, useState } from "react";
import { updateWorkspaceWatchlist } from "@/lib/api";
import { v2api, type WatchItem } from "@/lib/v2/api";

export const WATCHLIST_SYNC_EVENT = "findesk:watchlist-updated";

export function notifyWatchlistUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(WATCHLIST_SYNC_EVENT));
  }
}

export function normalizeWatchSymbol(raw: string): string {
  const s = (raw || "").trim().toUpperCase();
  if (!s) return "";
  if (/^SH(\d{6})$/.test(s)) return `${s.slice(2)}.SH`;
  if (/^SZ(\d{6})$/.test(s)) return `${s.slice(2)}.SZ`;
  if (/^BJ(\d{6})$/.test(s)) return `${s.slice(2)}.BJ`;
  if (/^\d{6}\.SS$/.test(s)) return `${s.slice(0, 6)}.SH`;
  if (/^\d{5}\.HK$/.test(s)) return s;
  if (/^0\d{4}$/.test(s)) return `${s}.HK`;
  if (/^\d{6}$/.test(s)) {
    return s.startsWith("6") || s.startsWith("9") ? `${s}.SH` : `${s}.SZ`;
  }
  return s;
}

export function sameWatchSymbol(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return normalizeWatchSymbol(a) === normalizeWatchSymbol(b);
}

export function useWatchlistWithPrices() {
  const [items, setItems] = useState<WatchItem[]>([]);
  const [prices, setPrices] = useState<Record<string, { price?: number; pct?: number }>>({});
  const [loading, setLoading] = useState(true);
  const [mutatingCode, setMutatingCode] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const wl = await v2api.watchlist();
      const list = wl.items ?? [];
      setItems(list);
      if (list.length > 0) {
        try {
          const map = await v2api.quotes(list.map((it) => it.code), "zh-CN", true);
          const next: Record<string, { price?: number; pct?: number }> = {};
          for (const [code, q] of Object.entries(map)) {
            if (q && q.price != null) next[code] = { price: q.price, pct: q.pct };
          }
          setPrices(next);
        } catch {
          /* rail keeps names without prices */
        }
      } else {
        setPrices({});
      }
    } catch {
      /* offline — keep last state */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onSync = () => {
      void loadAll();
    };
    window.addEventListener(WATCHLIST_SYNC_EVENT, onSync);
    return () => window.removeEventListener(WATCHLIST_SYNC_EVENT, onSync);
  }, [loadAll]);

  const hasSymbol = useCallback(
    (code?: string | null) => {
      if (!code) return false;
      return items.some((it) => sameWatchSymbol(it.code, code));
    },
    [items],
  );

  const addSymbol = useCallback(
    async (code: string) => {
      const trimmed = (code || "").trim();
      if (!trimmed) return null;
      setMutatingCode(trimmed);
      try {
        const res = await updateWorkspaceWatchlist("add", trimmed);
        setItems(res.items ?? []);
        notifyWatchlistUpdated();
        void loadAll();
        return res;
      } finally {
        setMutatingCode(null);
      }
    },
    [loadAll],
  );

  const removeSymbol = useCallback(
    async (code: string) => {
      const trimmed = (code || "").trim();
      if (!trimmed) return null;
      const existing = items.find((it) => sameWatchSymbol(it.code, trimmed));
      const targetCode = existing?.code ?? trimmed;
      setMutatingCode(trimmed);
      try {
        const res = await updateWorkspaceWatchlist("remove", targetCode);
        setItems(res.items ?? []);
        notifyWatchlistUpdated();
        void loadAll();
        return res;
      } finally {
        setMutatingCode(null);
      }
    },
    [items, loadAll],
  );

  const toggleSymbol = useCallback(
    async (code: string) => {
      if (!code) return null;
      if (hasSymbol(code)) {
        return removeSymbol(code);
      }
      return addSymbol(code);
    },
    [hasSymbol, addSymbol, removeSymbol],
  );

  return {
    items,
    prices,
    loading,
    mutatingCode,
    refresh: loadAll,
    hasSymbol,
    addSymbol,
    removeSymbol,
    toggleSymbol,
  };
}
