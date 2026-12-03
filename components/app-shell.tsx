"use client";

import {
  createContext,
  PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { motion } from "framer-motion";
import { usePathname, useSearchParams } from "next/navigation";
import { PersistentWorkspaceHeader } from "@/components/product-nav";
import { WorkspaceNavProvider } from "@/components/workspace-nav-context";

type AppShellContextValue = {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  isMobile: boolean;
  sidebarWidth: number;
  setSidebarWidth: (width: number) => void;
  isResizing: boolean;
  startResize: (event: ReactPointerEvent<HTMLButtonElement>) => void;
};

const AppShellContext = createContext<AppShellContextValue | null>(null);

function clampSidebarWidth(nextWidth: number) {
  if (typeof window === "undefined") {
    return nextWidth;
  }
  const maxWidth = Math.min(640, Math.max(360, window.innerWidth - 96));
  return Math.min(maxWidth, Math.max(360, nextWidth));
}

export function AppShellProvider({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(420);
  const [isResizing, setIsResizing] = useState(false);
  const resizeStateRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 640px)");

    const applyMode = () => {
      const mobile = mediaQuery.matches;
      setIsMobile(mobile);
      setSidebarOpen(!mobile);
    };

    applyMode();
    mediaQuery.addEventListener("change", applyMode);
    return () => mediaQuery.removeEventListener("change", applyMode);
  }, []);

  useEffect(() => {
    if (isMobile) {
      setIsResizing(false);
    }
  }, [isMobile]);

  function toggleSidebar() {
    setSidebarOpen((open) => !open);
  }

  function startResize(event: ReactPointerEvent<HTMLButtonElement>) {
    if (isMobile || !sidebarOpen) {
      return;
    }
    event.preventDefault();
    resizeStateRef.current = {
      startX: event.clientX,
      startWidth: sidebarWidth,
    };
    setIsResizing(true);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const state = resizeStateRef.current;
      if (!state) {
        return;
      }
      const delta = moveEvent.clientX - state.startX;
      setSidebarWidth(clampSidebarWidth(state.startWidth - delta));
    };

    const handlePointerUp = () => {
      resizeStateRef.current = null;
      setIsResizing(false);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
  }

  const value = useMemo(
    () => ({
      sidebarOpen,
      toggleSidebar,
      isMobile,
      sidebarWidth,
      setSidebarWidth: (width: number) => setSidebarWidth(clampSidebarWidth(width)),
      isResizing,
      startResize,
    }),
    [isMobile, isResizing, sidebarOpen, sidebarWidth],
  );

  return <AppShellContext.Provider value={value}>{children}</AppShellContext.Provider>;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const isLanding = pathname === "/" || pathname === "/landing";
  const isJournalArticle = pathname.startsWith("/journal/");
  const isEditorialPage = isLanding || isJournalArticle;
  const isWorkspace =
    pathname === "/chat" ||
    pathname.startsWith("/chat/") ||
    pathname === "/agent" ||
    pathname.startsWith("/agent/") ||
    pathname === "/research" ||
    pathname.startsWith("/research/") ||
    pathname === "/watch" ||
    pathname.startsWith("/watch/") ||
    pathname === "/guide" ||
    pathname.startsWith("/guide/") ||
    pathname.startsWith("/v4/notebook/public");
  const isPreviewCapture = searchParams.get("preview") === "1";

  if (isWorkspace && !isPreviewCapture) {
    return (
      <WorkspaceNavProvider>
        <div className="app-shell no-sidebar workspace-route workspace-with-persistent-nav">
          <PersistentWorkspaceHeader />
          <div className="main-content workspace-stage">
            <motion.div
              key={pathname}
              initial={{ opacity: 0.92, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="workspace-stage-inner"
            >
              {children}
            </motion.div>
          </div>
        </div>
      </WorkspaceNavProvider>
    );
  }

  return (
    <div className={`app-shell ${isEditorialPage ? "landing-shell" : "no-sidebar"} ${isWorkspace && !isPreviewCapture ? "workspace-route" : ""}`}>
      <div className="main-content">{children}</div>
    </div>
  );
}
