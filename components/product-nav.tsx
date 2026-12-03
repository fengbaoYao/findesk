"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LayoutGroup, motion } from "framer-motion";
import { useEffect, useRef, useState, useTransition, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLanguage } from "@/components/language-provider";
import {
  deriveActiveFromPathname,
  getCorePillar,
  useWorkspaceNav,
  type CorePillar,
} from "./workspace-nav-context";
import s from "./product-nav.module.css";

function appendLangParam(href: string, locale: "zh" | "en"): string {
  if (locale !== "en") return href;
  if (!href.startsWith("/")) return href;
  const [pathAndQuery, hash] = href.split("#");
  const [path, query] = pathAndQuery.split("?");
  const params = new URLSearchParams(query || "");
  if (!params.has("lang")) params.set("lang", "en");
  const qs = params.toString();
  return `${path}${qs ? `?${qs}` : ""}${hash ? `#${hash}` : ""}`;
}

export type ProductNavActive = "chat" | "research" | "desk" | "studio" | "watch" | "portfolio" | "agent" | "notebook" | "guide";

type PillarConfig = {
  id: CorePillar;
  title: string;
  tagline: string;
  href: string;
};

type HeaderViewProps = {
  active: ProductNavActive;
  chatHref: string;
  researchHref: string;
  deskHref: string;
  studioHref: string;
  watchHref: string;
  agentHref: string;
  rightSlot?: ReactNode;
  rightSlotHostRef?: (el: HTMLDivElement | null) => void;
};

function ProductNavHeader({
  active,
  chatHref,
  researchHref,
  deskHref,
  studioHref,
  watchHref,
  agentHref,
  rightSlot,
  rightSlotHostRef,
}: HeaderViewProps) {
  const router = useRouter();
  const { locale, setLocale } = useLanguage();
  const isEn = locale === "en";
  const [menuOpen, setMenuOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement | null>(null);
  const [isPending, startTransition] = useTransition();
  const [pendingPillar, setPendingPillar] = useState<CorePillar | null>(null);

  const currentPillar = getCorePillar(active);
  const visualPillar: CorePillar = pendingPillar ?? currentPillar;
  const visualHeaderProduct: ProductNavActive = pendingPillar ?? active;

  useEffect(() => {
    router.prefetch("/chat");
    router.prefetch("/research");
    router.prefetch("/agent");
    router.prefetch("/portfolio");
    router.prefetch("/chat/desk");
    router.prefetch("/watch");
    router.prefetch("/chat/studio");
  }, [router]);

  useEffect(() => {
    if (!toolsOpen) return;
    function onDocClick(e: globalThis.MouseEvent) {
      if (toolsRef.current && !toolsRef.current.contains(e.target as Node)) {
        setToolsOpen(false);
      }
    }
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") setToolsOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [toolsOpen]);

  useEffect(() => {
    if (!isPending && pendingPillar && pendingPillar === currentPillar) {
      setPendingPillar(null);
    } else if (!isPending && pendingPillar) {
      const t = window.setTimeout(() => setPendingPillar(null), 120);
      return () => window.clearTimeout(t);
    }
  }, [isPending, currentPillar, pendingPillar]);

  const localizedChatHref = appendLangParam(chatHref, locale);
  const localizedResearchHref = appendLangParam(researchHref, locale);
  const localizedAgentHref = appendLangParam(agentHref, locale);
  const localizedPortfolioHref = appendLangParam("/portfolio", locale);
  const localizedDeskHref = appendLangParam(deskHref, locale);
  const localizedStudioHref = appendLangParam(studioHref, locale);
  const localizedWatchHref = appendLangParam(watchHref, locale);
  const localizedGuideHref = appendLangParam("/guide", locale);
  const localizedLandingHref = appendLangParam("/landing", locale);

  const pillars: PillarConfig[] = [
    { id: "chat", title: "Chat-Bot", tagline: isEn ? "Instant Q&A" : "即时问答", href: localizedChatHref },
    { id: "research", title: isEn ? "Deep Research" : "深度研报", tagline: isEn ? "Autonomous" : "自主深研", href: localizedResearchHref },
    { id: "agent", title: "Personal-Agent", tagline: isEn ? "Sandbox & Memory" : "沙箱记忆", href: localizedAgentHref },
  ];

  const chatToolItems: Array<{ id: ProductNavActive; label: string; desc: string; href: string }> = [
    { id: "portfolio", label: isEn ? "Portfolio & Watchlist" : "我的自选与持仓", desc: isEn ? "Watchlist & holdings P&L" : "自选股票池与持仓盈亏管理", href: localizedPortfolioHref },
    { id: "desk", label: isEn ? "Chart Desk" : "K线看板", desc: isEn ? "Charts & valuation" : "多周期行情、PE分位与热点", href: localizedDeskHref },
    { id: "watch", label: isEn ? "Watch Alerts" : "定时盯盘", desc: isEn ? "Price alerts & digests" : "股价异动监控与早晚报推送", href: localizedWatchHref },
    { id: "studio", label: isEn ? "Studio" : "Studio 工坊", desc: isEn ? "Briefs / maps / tables" : "问答转研究简报 / 导图 / 表格", href: localizedStudioHref },
    { id: "guide", label: isEn ? "Report Guide" : "研报拆解", desc: isEn ? "200-page report guide" : "长研报定位与核心拆解", href: localizedGuideHref },
  ];
  const isToolActive = chatToolItems.some((item) => item.id === active);

  function handlePillarClick(event: MouseEvent<HTMLAnchorElement>, item: PillarConfig) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if (item.id === currentPillar && !pendingPillar) {
      return;
    }
    event.preventDefault();
    setPendingPillar(item.id);
    startTransition(() => {
      router.push(item.href);
    });
  }

  return (
    <header className={s.topbar} data-product={visualHeaderProduct}>
      <div className={s.brandGroup}>
        <Link href={localizedLandingHref} className={s.brandLogo} title={isEn ? "Back to FinDesk Home" : "返回 FinDesk 首页"}>
          <span className={s.brandMark}>FD</span>
          <span className={s.brandWord}>
            Fin<span>Desk</span>
          </span>
        </Link>
        <span className={s.brandDivider} aria-hidden="true" />

        <LayoutGroup id="findesk-top-pillars">
          <nav className={s.productSwitch} aria-label={isEn ? "Core workspaces" : "核心工作区切换"}>
            {pillars.map((item) => {
              const isSelected = visualPillar === item.id;
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  prefetch
                  className={s.switchItem}
                  data-tone={item.id}
                  aria-current={currentPillar === item.id ? "page" : undefined}
                  data-active={isSelected ? "true" : undefined}
                  onClick={(e) => handlePillarClick(e, item)}
                >
                  {isSelected && (
                    <motion.span
                      layoutId="findesk-liquid-glass-pill"
                      className={s.liquidGlassPill}
                      data-tone={item.id}
                      data-pending={isPending ? "true" : undefined}
                      transition={{ type: "spring", stiffness: 360, damping: 27, mass: 0.85 }}
                      aria-hidden="true"
                    />
                  )}
                  <span className={s.switchContent}>
                    <span className={s.switchDot} data-tone={item.id} />
                    <span className={s.switchCopy}>
                      <strong>{item.title}</strong>
                      <small>{item.tagline}</small>
                    </span>
                  </span>
                </Link>
              );
            })}
          </nav>
        </LayoutGroup>

        <div className={s.toolsMenuWrap} ref={toolsRef}>
          <button
            type="button"
            className={s.toolsMenuBtn}
            data-active={isToolActive ? "true" : undefined}
            aria-expanded={toolsOpen}
            aria-haspopup="menu"
            onClick={() => setToolsOpen((v) => !v)}
          >
            <span>{isEn ? "Tools ▾" : "工具 ▾"}</span>
          </button>
          {toolsOpen && (
            <div className={s.toolsPopover} role="menu" aria-label={isEn ? "Workspace Tools" : "快捷投研工具"}>
              <div className={s.toolsPopoverHead}>{isEn ? "Workspace Tools" : "高频投研工具"}</div>
              {chatToolItems.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  role="menuitem"
                  className={s.toolsPopoverItem}
                  data-active={active === item.id ? "true" : undefined}
                  onClick={() => setToolsOpen(false)}
                >
                  <strong>{item.label}</strong>
                  <small>{item.desc}</small>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className={s.rightSlot}>
        {rightSlotHostRef ? <div ref={rightSlotHostRef} className={s.rightSlotHost} /> : rightSlot}
        <button
          type="button"
          className={s.langToggleBtn}
          aria-label={isEn ? "Switch to Chinese" : "切换到英文界面"}
          onClick={() => setLocale(isEn ? "zh" : "en")}
        >
          {isEn ? "中文" : "EN"}
        </button>
        <button
          type="button"
          className={s.mobileMenuBtn}
          aria-expanded={menuOpen}
          aria-label={menuOpen ? (isEn ? "Close menu" : "关闭菜单") : (isEn ? "Open menu" : "打开菜单")}
          onClick={() => setMenuOpen((v) => !v)}
        >
          <span aria-hidden="true">{menuOpen ? "✕" : "☰"}</span>
          <span className={s.srOnly}>{menuOpen ? (isEn ? "Close menu" : "关闭菜单") : (isEn ? "Open menu" : "打开菜单")}</span>
        </button>
      </div>

      {menuOpen && (
        <nav className={s.mobileDrawer} aria-label={isEn ? "Mobile Navigation" : "移动端全站导航"}>
          <div className={s.mobileGroupLabel}>{isEn ? "Core Workspaces" : "核心工作区"}</div>
          <Link href={localizedChatHref} className={s.mobileLink} data-active={active === "chat" ? "true" : undefined} onClick={() => setMenuOpen(false)}>
            <span>{isEn ? "Chat-Bot · Instant Q&A" : "Chat-Bot · 即时问答"}</span>
            <small>{isEn ? "Live quotes & cited answers" : "实时行情与多视角溯源"}</small>
          </Link>
          <Link href={localizedResearchHref} className={s.mobileLink} data-active={active === "research" ? "true" : undefined} onClick={() => setMenuOpen(false)}>
            <span>{isEn ? "Deep Research · Autonomous" : "深度研报 · 自主深研"}</span>
            <small>{isEn ? "Multi-round cited reports" : "多轮联网精读与引用报告"}</small>
          </Link>
          <Link href={localizedAgentHref} className={s.mobileLink} data-active={active === "agent" ? "true" : undefined} onClick={() => setMenuOpen(false)}>
            <span>{isEn ? "Personal-Agent · Sandbox & Memory" : "Personal-Agent · 沙箱与记忆"}</span>
            <small>{isEn ? "Python sandbox & knowledge" : "Python 沙箱与知识库"}</small>
          </Link>

          <div className={s.mobileGroupLabel}>{isEn ? "Tools & Add-ons" : "Chat-Bot 附属工具"}</div>
          {chatToolItems.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              className={s.mobileLink}
              data-active={active === item.id ? "true" : undefined}
              onClick={() => setMenuOpen(false)}
            >
              <span>{item.label}</span>
              <small>{item.desc}</small>
            </Link>
          ))}
          <Link href={localizedLandingHref} className={s.mobileLink} onClick={() => setMenuOpen(false)}>
            <span>{isEn ? "Home" : "返回首页"}</span>
            <small>{isEn ? "Overview & walkthrough" : "产品介绍与引导"}</small>
          </Link>
        </nav>
      )}
    </header>
  );
}

export function PersistentWorkspaceHeader() {
  const pathname = usePathname() || "/chat";
  const ctx = useWorkspaceNav();
  const derivedActive = deriveActiveFromPathname(pathname);
  const matchingOverrides = ctx?.overrides && ctx.overrides.pathname === pathname ? ctx.overrides : null;

  return (
    <ProductNavHeader
      active={matchingOverrides?.active ?? derivedActive}
      chatHref={matchingOverrides?.chatHref ?? "/chat"}
      researchHref={matchingOverrides?.researchHref ?? "/research"}
      deskHref={matchingOverrides?.deskHref ?? "/chat/desk"}
      studioHref={matchingOverrides?.studioHref ?? "/chat/studio"}
      watchHref={matchingOverrides?.watchHref ?? "/watch"}
      agentHref={matchingOverrides?.agentHref ?? "/agent"}
      rightSlotHostRef={ctx?.setRightSlotEl}
    />
  );
}

export function ProductNav({
  active,
  subtitle,
  rightSlot,
  chatHref = "/chat",
  researchHref = "/research",
  deskHref = "/chat/desk",
  studioHref = "/chat/studio",
  watchHref = "/watch",
  agentHref = "/agent",
  notebookHref = "/v4/notebook/public",
}: {
  active: ProductNavActive;
  subtitle?: string;
  rightSlot?: ReactNode;
  chatHref?: string;
  researchHref?: string;
  deskHref?: string;
  studioHref?: string;
  watchHref?: string;
  agentHref?: string;
  notebookHref?: string;
}) {
  const pathname = usePathname() || "/chat";
  const ctx = useWorkspaceNav();
  const setOverrides = ctx?.setOverrides;

  useEffect(() => {
    if (!setOverrides) return;
    setOverrides({
      pathname,
      active,
      subtitle,
      chatHref,
      researchHref,
      deskHref,
      studioHref,
      watchHref,
      agentHref,
      notebookHref,
    });
  }, [
    setOverrides,
    pathname,
    active,
    subtitle,
    chatHref,
    researchHref,
    deskHref,
    studioHref,
    watchHref,
    agentHref,
    notebookHref,
  ]);

  if (ctx) {
    if (!rightSlot || !ctx.rightSlotEl) return null;
    return createPortal(rightSlot, ctx.rightSlotEl);
  }

  return (
    <ProductNavHeader
      active={active}
      chatHref={chatHref}
      researchHref={researchHref}
      deskHref={deskHref}
      studioHref={studioHref}
      watchHref={watchHref}
      agentHref={agentHref}
      rightSlot={rightSlot}
    />
  );
}
