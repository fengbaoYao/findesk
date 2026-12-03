"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { ProductNavActive } from "./product-nav";

export type CorePillar = "chat" | "research" | "agent";

export type WorkspaceNavOverrides = {
  pathname: string;
  active?: ProductNavActive;
  subtitle?: string;
  chatHref?: string;
  researchHref?: string;
  deskHref?: string;
  studioHref?: string;
  watchHref?: string;
  agentHref?: string;
  notebookHref?: string;
};

type WorkspaceNavContextValue = {
  overrides: WorkspaceNavOverrides | null;
  setOverrides: (next: WorkspaceNavOverrides) => void;
  rightSlotEl: HTMLDivElement | null;
  setRightSlotEl: (el: HTMLDivElement | null) => void;
};

const WorkspaceNavContext = createContext<WorkspaceNavContextValue | null>(null);

export function deriveActiveFromPathname(pathname: string): ProductNavActive {
  if (pathname === "/research" || pathname.startsWith("/research/")) return "research";
  if (pathname === "/agent" || pathname.startsWith("/agent/")) return "agent";
  if (pathname.startsWith("/v4/notebook/public")) return "notebook";
  if (pathname.startsWith("/chat/desk")) return "desk";
  if (pathname.startsWith("/chat/studio")) return "studio";
  if (pathname === "/watch" || pathname.startsWith("/watch/")) return "watch";
  if (pathname === "/portfolio" || pathname.startsWith("/portfolio/")) return "portfolio";
  if (pathname === "/guide" || pathname.startsWith("/guide/")) return "guide";
  return "chat";
}

export function getCorePillar(active: ProductNavActive): CorePillar {
  if (active === "research") return "research";
  if (active === "agent" || active === "notebook") return "agent";
  return "chat";
}

export function WorkspaceNavProvider({ children }: { children: ReactNode }) {
  const [overrides, setOverridesState] = useState<WorkspaceNavOverrides | null>(null);
  const [rightSlotEl, setRightSlotEl] = useState<HTMLDivElement | null>(null);

  const setOverrides = useCallback((next: WorkspaceNavOverrides) => {
    setOverridesState((prev) => {
      if (
        prev &&
        prev.pathname === next.pathname &&
        prev.active === next.active &&
        prev.subtitle === next.subtitle &&
        prev.chatHref === next.chatHref &&
        prev.researchHref === next.researchHref &&
        prev.deskHref === next.deskHref &&
        prev.studioHref === next.studioHref &&
        prev.watchHref === next.watchHref &&
        prev.agentHref === next.agentHref &&
        prev.notebookHref === next.notebookHref
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({ overrides, setOverrides, rightSlotEl, setRightSlotEl }),
    [overrides, setOverrides, rightSlotEl],
  );

  return <WorkspaceNavContext.Provider value={value}>{children}</WorkspaceNavContext.Provider>;
}

export function useWorkspaceNav() {
  return useContext(WorkspaceNavContext);
}
