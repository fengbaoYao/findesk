"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Globe, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LandingLanguage } from "@/lib/landing-copy";

export function NlmLandingHeader({ language }: { language: LandingLanguage }) {
  const isZh = language === "zh";
  const otherLang = isZh ? "en" : "zh";
  const chatHref = `/chat?lang=${language}`;
  const researchHref = `/research`;
  const agentHref = `/agent?lang=${language}`;
  const deskHref = `/chat/desk?lang=${language}`;
  const studioHref = `/chat/studio`;

  const [menuOpen, setMenuOpen] = useState(false);
  const [productsOpen, setProductsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!productsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setProductsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProductsOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [productsOpen]);

  const anchors = [
    { href: "#features", label: isZh ? "核心设计" : "Architecture" },
    { href: "#privacy", label: isZh ? "权限与安全" : "Guardrails" },
    { href: "#use-cases", label: isZh ? "三大板块" : "Modules" },
  ];

  const products = [
    { href: chatHref, name: "Chat-bot", badge: isZh ? "几秒级" : "Real-time", desc: isZh ? "即时问答 · K线看板 · 自选持仓同屏核验" : "Q&A, K-line Desk & Portfolio Context" },
    { href: researchHref, name: isZh ? "深度研报" : "Deep Research", badge: isZh ? "3–5 分钟" : "3–5 min", desc: isZh ? "白盒取证 · 关联持仓 · 交付工坊留角标" : "Multi-Round Cited Reports & Studio" },
    { href: agentHref, name: "Personal-Agent", desc: isZh ? "沙箱助理 · 定时盯盘 · Python 算账出表" : "Sandbox Python Runner & Price Alerts" },
    { href: deskHref, name: isZh ? "K线看板" : "K-Line Desk", desc: isZh ? "自选快捷切换 · 行情与估值指标一览" : "Charts, Multiples & Watchlist Bar" },
    { href: studioHref, name: isZh ? "Studio 交付工坊" : "Studio Workspace", desc: isZh ? "锁定引用对话 · 导出简报与同业对比表" : "Cited Briefs & Comparison Tables" },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/75 px-6 py-3.5 backdrop-blur-md">
      <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4">
        <Link href={`/landing?lang=${language}`} className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-xs font-bold tracking-tight text-white shadow-sm">
            FD
          </span>
          <span className="text-lg font-semibold tracking-tight text-slate-900">FinDesk</span>
        </Link>

        <div className="flex items-center gap-4">
          <nav className="hidden items-center gap-4 md:flex" aria-label={isZh ? "页面导航" : "Page navigation"}>
            <div className="relative" ref={dropdownRef}>
              <button
                type="button"
                aria-expanded={productsOpen}
                aria-haspopup="menu"
                onClick={() => setProductsOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-300/90 bg-slate-900/[0.04] px-3.5 py-1.5 text-sm font-semibold text-slate-900 transition-colors hover:border-emerald-400 hover:text-emerald-700"
              >
                <span>{isZh ? "产品" : "Products"}</span>
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${productsOpen ? "rotate-180" : ""}`} />
              </button>

              {productsOpen && (
                <div
                  role="menu"
                  aria-label={isZh ? "FinDesk 产品入口" : "FinDesk products"}
                  className="absolute left-0 top-full z-50 mt-2 w-80 rounded-2xl border border-slate-200/90 bg-white/95 p-2 shadow-xl backdrop-blur-md"
                >
                  <div className="px-3 py-1 text-[11px] font-medium text-slate-400">
                    {isZh ? "三大核心板块与工具入口" : "Three core modules & tools"}
                  </div>
                  {products.map((prod) => (
                    <Link
                      key={prod.href}
                      href={prod.href}
                      role="menuitem"
                      onClick={() => setProductsOpen(false)}
                      className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition-colors hover:bg-emerald-50/70"
                    >
                      <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-slate-900">
                        <span>{prod.name}</span>
                        {prod.badge && (
                          <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                            {prod.badge}
                          </span>
                        )}
                      </span>
                      <span className="truncate text-[11px] text-slate-500">{prod.desc}</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <span className="h-3.5 w-px bg-slate-200" aria-hidden="true" />

            <div className="flex items-center gap-3.5">
              {anchors.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="text-xs font-normal text-slate-400 transition-colors hover:text-slate-700"
                >
                  {item.label}
                </a>
              ))}
            </div>
          </nav>

          <div className="flex items-center gap-2">
            <Link
              href={`/landing?lang=${otherLang}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-white hover:text-slate-950"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{isZh ? "EN" : "中文"}</span>
            </Link>

            <Button asChild size="default" className="bg-emerald-600 !text-white hover:bg-emerald-700">
              <Link href={chatHref}>
                <span className="text-white">{isZh ? "进入工作台" : "Launch FinDesk"}</span>
              </Link>
            </Button>

            <button
              type="button"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white/85 text-slate-800 md:hidden"
              aria-expanded={menuOpen}
              aria-label={isZh ? (menuOpen ? "关闭菜单" : "打开菜单") : (menuOpen ? "Close menu" : "Open menu")}
              onClick={() => setMenuOpen((v) => !v)}
            >
              {menuOpen ? <X className="h-4 w-4" aria-hidden="true" /> : <Menu className="h-4 w-4" aria-hidden="true" />}
              <span className="sr-only">{isZh ? (menuOpen ? "关闭菜单" : "打开菜单") : (menuOpen ? "Close menu" : "Open menu")}</span>
            </button>
          </div>
        </div>
      </div>

      {menuOpen && (
        <nav
          className="mx-auto mt-3 grid max-w-7xl gap-2 rounded-2xl border border-slate-200/80 bg-white/95 p-3 shadow-lg backdrop-blur-md md:hidden"
          aria-label={isZh ? "移动端导航" : "Mobile navigation"}
        >
          <div className="px-2 pt-1 text-[11px] font-semibold tracking-wide text-slate-500">
            {isZh ? "产品" : "Products"}
          </div>
          {products.map((prod) => (
            <Link
              key={prod.href}
              href={prod.href}
              className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-sm font-medium text-slate-800"
              onClick={() => setMenuOpen(false)}
            >
              <span className="inline-flex items-center gap-1.5">
                <span>{prod.name}</span>
                {prod.badge && (
                  <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                    {prod.badge}
                  </span>
                )}
              </span>
              <span className="text-xs font-normal text-slate-500">{prod.desc}</span>
            </Link>
          ))}
          <div className="mt-1 border-t border-slate-100 pt-2">
            {anchors.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="block rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:bg-slate-50 hover:text-slate-700"
                onClick={() => setMenuOpen(false)}
              >
                {item.label}
              </a>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}
