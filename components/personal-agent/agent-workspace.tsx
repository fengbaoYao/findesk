"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLanguage } from "@/components/language-provider";
import { ProductNav } from "@/components/product-nav";
import { isCurrentBotResponse } from "@/lib/financial-bot/bot-switch-scope";
import {
  createThread,
  deleteSession,
  listBots,
  listKnowledge,
  listNotifications,
  listSessions,
  getMemories,
  patchThread,
  type BotNotification,
  type BotProfile,
  type BotSessionSummary,
} from "@/lib/financial-bot/client";
import type { BotTask, KnowledgeItem, MemoryResponse, SandboxFile } from "@/lib/financial-bot/types";
import { ConversationPane } from "./conversation-pane";
import { KnowledgePanel } from "./knowledge-panel";
import { LeftSidebar, type InspectorTab } from "./left-sidebar";
import { MemoryPanel } from "./memory-panel";
import s from "./personal-agent.module.css";
import { PromptStudioModal } from "./prompt-studio-modal";
import { SandboxPanel } from "./sandbox-panel";
import { AgentOnboardingTour } from "./agent-onboarding-tour";

const VALID_TABS = new Set<InspectorTab>(["sandbox", "memory", "knowledge"]);

export function AgentWorkspace() {
  const searchParams = useSearchParams();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const initialTab = searchParams.get("tab") as InspectorTab | null;
  const initialBotParam = searchParams.get("bot") || "";
  const initialRoleParam = (searchParams.get("role") || "").trim().toLowerCase();
  const initialSessionParam = searchParams.get("session") || "";
  const initialQuery = searchParams.get("q") || "";

  const [bots, setBots] = useState<BotProfile[]>([]);
  const [activeBotId, setActiveBotId] = useState<string>("");
  const [sessions, setSessions] = useState<BotSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  const [notifications, setNotifications] = useState<BotNotification[]>([]);
  const [memoryData, setMemoryData] = useState<MemoryResponse | null>(null);
  const [knowledgeItems, setKnowledgeItems] = useState<KnowledgeItem[]>([]);
  const [activeTask, setActiveTask] = useState<BotTask | null>(null);
  const [inspectedTask, setInspectedTask] = useState<BotTask | null>(null);
  const [runningActivity, setRunningActivity] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<InspectorTab>(() =>
    initialTab && VALID_TABS.has(initialTab) ? initialTab : "sandbox",
  );
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() => Boolean(initialTab));
  const [mobilePane, setMobilePane] = useState<"threads" | "chat" | "inspector">(() =>
    initialTab && VALID_TABS.has(initialTab) && initialTab !== "sandbox" ? "inspector" : "chat",
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 960px)");
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const [prefillPrompt, setPrefillPrompt] = useState<string | null>(initialQuery || null);
  const [externalStreamTask, setExternalStreamTask] = useState<BotTask | null>(null);
  const [selectedKnowledgeIds, setSelectedKnowledgeIds] = useState<string[]>([]);

  const toggleKnowledgeSelection = useCallback((id: string) => {
    setSelectedKnowledgeIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  }, []);

  const [studioMode, setStudioMode] = useState<null | { bot: BotProfile }>(null);
  const [showTour, setShowTour] = useState(false);
  const [toast, setToast] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [activeLiveState, setActiveLiveState] = useState<{
    status: BotTask["status"] | null;
    activity?: string | null;
    query?: string | null;
  } | null>(null);

  const activeBotIdRef = useRef(activeBotId);
  const botsRef = useRef(bots);
  const lastActiveTaskIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeBotIdRef.current = activeBotId;
    botsRef.current = bots;
  }, [activeBotId, bots]);

  const showNotice = useCallback((text: string) => {
    setToast({ tone: "info", text });
  }, []);

  const showError = useCallback((text: string) => {
    setToast({ tone: "error", text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const loadBotBundle = useCallback(async (botId: string, preferredSessionId?: string | null) => {
    if (!botId) return;
    const botObj = botsRef.current.find((b) => b.id === botId);
    const [sessRes, notifRes, memRes, kbRes] = await Promise.all([
      listSessions(botId, 40),
      listNotifications(botId, false, 30),
      getMemories(botId, Boolean(botObj?.is_default)),
      listKnowledge({ botId, limit: 80 }),
    ]);
    if (!isCurrentBotResponse(botId, activeBotIdRef.current)) return;

    setNotifications(notifRes.notifications);
    setMemoryData(memRes);
    setKnowledgeItems(kbRes.items);

    let nextSessions = sessRes.sessions;
    if (nextSessions.length === 0) {
      const created = await createThread({ botId, title: "沙箱主会话" });
      if (!isCurrentBotResponse(botId, activeBotIdRef.current)) return;
      nextSessions = [
        {
          id: created.session.session_id,
          bot_id: botId,
          title: created.session.title,
          task_count: 0,
          updated_at: created.session.updated_at,
        },
      ];
    }
    setSessions(nextSessions);
    setActiveSessionId((cur) => {
      if (preferredSessionId && nextSessions.some((x) => x.id === preferredSessionId)) return preferredSessionId;
      if (initialSessionParam && nextSessions.some((x) => x.id === initialSessionParam)) return initialSessionParam;
      if (cur && nextSessions.some((x) => x.id === cur)) return cur;
      return nextSessions[0]?.id ?? null;
    });
  }, [initialSessionParam]);

  useEffect(() => {
    let alive = true;
    listBots()
      .then((botRes) => {
        if (!alive) return;
        setBots(botRes.bots);
        const preferredById = initialBotParam ? botRes.bots.find((b) => b.id === initialBotParam) : null;
        const preferredByRole = initialRoleParam
          ? botRes.bots.find((b) => (b.role_preset || "").trim().toLowerCase() === initialRoleParam)
          : null;
        const def = preferredById ?? preferredByRole ?? botRes.bots.find((b) => b.is_default) ?? botRes.bots[0];
        if (def) {
          activeBotIdRef.current = def.id;
          setActiveBotId(def.id);
        }
      })
      .catch((err) => {
        if (alive) showError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [initialBotParam, initialRoleParam, showError]);

  useEffect(() => {
    if (!activeBotId) return;
    void loadBotBundle(activeBotId, initialSessionParam || undefined).catch((err) => {
      showError(err instanceof Error ? err.message : String(err));
    });
  }, [activeBotId, initialSessionParam, loadBotBundle, showError]);

  const activeBot = useMemo(
    () => bots.find((b) => b.id === activeBotId) ?? bots[0] ?? null,
    [bots, activeBotId],
  );
  const activeSession = useMemo(
    () => sessions.find((item) => item.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  const sandboxTargetTask = inspectedTask ?? activeTask;
  const pendingCandidateCount = memoryData?.pending_candidates?.length ?? 0;
  const sandboxFileCount = useMemo(() => {
    const raw = (sandboxTargetTask?.result?.meta as { sandbox_files?: SandboxFile[] } | undefined)?.sandbox_files;
    return Array.isArray(raw) ? raw.length : 0;
  }, [sandboxTargetTask]);

  useEffect(() => {
    const hasAnyRunning =
      activeLiveState?.status === "running" ||
      activeLiveState?.status === "queued" ||
      bots.some((b) => b.active_task_status === "running" || b.active_task_status === "queued");
    const intervalMs = hasAnyRunning ? 3200 : 9000;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      listBots()
        .then((res) => setBots(res.bots))
        .catch(() => {});
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [bots, activeLiveState?.status]);

  const handleActiveTaskChange = useCallback((task: BotTask | null, activity?: string | null) => {
    setActiveTask((prev) =>
      prev?.id === task?.id && prev?.status === task?.status && prev?.updated_at === task?.updated_at
        ? prev
        : task,
    );
    const prevId = lastActiveTaskIdRef.current;
    if (
      task?.id !== prevId &&
      (task?.status === "running" || task?.status === "queued" || !prevId || !task)
    ) {
      setInspectedTask(null);
    } else if (task) {
      setInspectedTask((cur) => (cur && cur.id === task.id ? task : cur));
    }
    lastActiveTaskIdRef.current = task?.id ?? null;

    const nextActivity = activity ?? null;
    setRunningActivity((prev) => (prev === nextActivity ? prev : nextActivity));
    setActiveLiveState(
      task
        ? {
            status: task.status,
            activity: nextActivity,
            query: task.query,
          }
        : null,
    );
  }, []);

  const handleClearKnowledgeIds = useCallback(() => setSelectedKnowledgeIds([]), []);
  const handleConsumePrefill = useCallback(() => setPrefillPrompt(null), []);
  const handleAfterTurn = useCallback(() => loadBotBundle(activeBotIdRef.current), [loadBotBundle]);
  const handleOpenSandboxTab = useCallback((task?: BotTask | null, fallbackTaskId?: string | null) => {
    if (task) {
      setInspectedTask(task);
    } else if (fallbackTaskId) {
      setInspectedTask({
        id: fallbackTaskId,
        query: "沙箱任务产物",
        status: "completed",
        execution_mode: "sandbox",
      } as BotTask);
    }
    setActiveTab("sandbox");
    setInspectorOpen(true);
    setMobilePane("inspector");
  }, []);
  const handleOpenKnowledgeTab = useCallback(() => {
    setActiveTab("knowledge");
    setInspectorOpen(true);
    setMobilePane("inspector");
  }, []);
  const handleSwitchToQuant = useCallback(
    (prefillText?: string) => {
      const quantBot = bots.find((b) => b.role_preset === "quant");
      if (!quantBot) return;
      activeBotIdRef.current = quantBot.id;
      setActiveBotId(quantBot.id);
      setActiveSessionId(null);
      setActiveTask(null);
      setInspectedTask(null);
      setInspectorOpen(false);
      if (prefillText?.trim()) {
        setPrefillPrompt(prefillText.trim());
      }
      setMobilePane("chat");
      showNotice(`已切换至「${quantBot.name}」，可直接点击开始执行`);
    },
    [bots, showNotice],
  );

  async function handleSelectBot(nextBotId: string) {
    activeBotIdRef.current = nextBotId;
    setActiveBotId(nextBotId);
    setActiveSessionId(null);
    setActiveTask(null);
    setInspectedTask(null);
    setInspectorOpen(false);
  }

  async function handleCreateSession() {
    if (!activeBotId) return;
    try {
      const res = await createThread({ botId: activeBotId, title: "新沙箱任务" });
      setActiveTask(null);
      setInspectedTask(null);
      setInspectorOpen(false);
      await loadBotBundle(activeBotId, res.session.session_id);
      setMobilePane("chat");
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handlePinSession(item: BotSessionSummary) {
    try {
      await patchThread(item.id, { pinned: !item.pinned });
      await loadBotBundle(activeBotId);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRenameSession(item: BotSessionSummary, title: string) {
    try {
      await patchThread(item.id, { title });
      await loadBotBundle(activeBotId);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleArchiveSession(item: BotSessionSummary) {
    try {
      await patchThread(item.id, { archived: !item.archived });
      await loadBotBundle(activeBotId);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDeleteSession(item: BotSessionSummary) {
    try {
      await deleteSession(item.id);
      if (activeSessionId === item.id) setActiveSessionId(null);
      await loadBotBundle(activeBotId);
      showNotice("已删除对话");
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className={s.agentShell}>
      <ProductNav
        active="agent"
        rightSlot={
          !isMobileViewport ? (
            <div className={s.topActions}>
              <button
                type="button"
                className={s.smallBtn}
                onClick={() => setShowTour(true)}
                title={isEn ? "View Personal-Agent onboarding tour" : "查看 Personal-Agent 新手引导"}
              >
                {isEn ? "Guide" : "新手引导"}
              </button>
              <button
                type="button"
                className={s.smallBtn}
                data-agent-tour="inspector-btn"
                data-active={inspectorOpen ? "true" : undefined}
                onClick={() => setInspectorOpen((v) => !v)}
              >
                {isEn ? "Workspace" : "工作区面板"}
                {(sandboxFileCount > 0 || pendingCandidateCount > 0) && (
                  <span className={s.badge} data-tone="indigo">
                    {sandboxFileCount + pendingCandidateCount}
                  </span>
                )}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className={s.smallBtn}
              onClick={() => setShowTour(true)}
            >
              {isEn ? "Guide" : "引导"}
            </button>
          )
        }
      />

      {toast && (
        <div className={s.toastBar} data-tone={toast.tone} role="status">
          <span>{toast.text}</span>
          <button type="button" className={s.smallBtn} onClick={() => setToast(null)}>关闭</button>
        </div>
      )}

      {isMobileViewport && (
        <div className={s.mobileTabs} role="tablist" aria-label="手机端视图切换">
          <button type="button" className={s.mobileTabBtn} data-active={mobilePane === "threads" ? "true" : undefined} onClick={() => setMobilePane("threads")}>
            角色团队
          </button>
          <button type="button" className={s.mobileTabBtn} data-active={mobilePane === "chat" ? "true" : undefined} onClick={() => setMobilePane("chat")}>
            当前对话
          </button>
          <button
            type="button"
            className={s.mobileTabBtn}
            data-agent-tour="inspector-btn"
            data-active={mobilePane === "inspector" ? "true" : undefined}
            onClick={() => setMobilePane("inspector")}
          >
            工作区 ({activeTab === "sandbox" ? sandboxFileCount : activeTab === "memory" ? pendingCandidateCount : knowledgeItems.length})
          </button>
        </div>
      )}

      <main className={s.workspace} data-inspector={inspectorOpen ? "open" : "closed"}>
        <LeftSidebar
          bots={bots}
          activeBotId={activeBotId}
          activeLiveState={activeLiveState}
          mobileHidden={mobilePane !== "threads"}
          onSelectBot={handleSelectBot}
          onCustomizeBot={(targetBot) => setStudioMode({ bot: targetBot })}
        />

        <ConversationPane
          bot={activeBot}
          session={activeSession}
          sessions={sessions}
          activeSessionId={activeSessionId}
          externalStreamTask={externalStreamTask}
          prefillPrompt={prefillPrompt}
          knowledgeItems={knowledgeItems}
          selectedKnowledgeIds={selectedKnowledgeIds}
          onToggleKnowledgeId={toggleKnowledgeSelection}
          onClearKnowledgeIds={handleClearKnowledgeIds}
          mobileHidden={mobilePane !== "chat"}
          onConsumePrefill={handleConsumePrefill}
          onAfterTurn={handleAfterTurn}
          onActiveTaskChange={handleActiveTaskChange}
          onNotice={showNotice}
          onError={showError}
          onOpenBotSettings={() => activeBot && setStudioMode({ bot: activeBot })}
          onOpenSandboxTab={handleOpenSandboxTab}
          onOpenKnowledgeTab={handleOpenKnowledgeTab}
          onSwitchToQuant={handleSwitchToQuant}
          onSelectSession={(sid) => {
            if (sid !== activeSessionId) {
              setActiveTask(null);
              setInspectedTask(null);
            }
            setActiveSessionId(sid);
          }}
          onCreateSession={handleCreateSession}
          onPinSession={handlePinSession}
          onRenameSession={handleRenameSession}
          onArchiveSession={handleArchiveSession}
          onDeleteSession={handleDeleteSession}
        />

        {(inspectorOpen || mobilePane === "inspector") && (
        <aside
          className={`${s.panelCard} ${s.inspectorPanel}`}
          data-mobile-hidden={mobilePane !== "inspector" ? "true" : undefined}
          aria-label="右侧沙箱与知识面板"
        >
          <div className={s.tabHeader} role="tablist" aria-label={isEn ? "Agent tools" : "个人助手工具选项卡"}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "sandbox"}
              className={s.tabBtn}
              data-active={activeTab === "sandbox" ? "true" : undefined}
              onClick={() => setActiveTab("sandbox")}
            >
              <span>{isEn ? "Sandbox" : "沙箱产物"}</span>
              {sandboxFileCount > 0 && <span className={s.tabCount}>{sandboxFileCount}</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "memory"}
              className={s.tabBtn}
              data-active={activeTab === "memory" ? "true" : undefined}
              onClick={() => setActiveTab("memory")}
            >
              <span>{isEn ? "Memory" : "长期记忆"}</span>
              {pendingCandidateCount > 0 && <span className={s.tabCount}>{pendingCandidateCount}</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "knowledge"}
              className={s.tabBtn}
              data-active={activeTab === "knowledge" ? "true" : undefined}
              onClick={() => setActiveTab("knowledge")}
            >
              <span>{isEn ? "Knowledge" : "知识库"}</span>
            </button>
          </div>

          {activeTab === "sandbox" && (
            <SandboxPanel
              bot={activeBot}
              activeTask={sandboxTargetTask}
              runningActivity={runningActivity}
              notifications={notifications}
              onReload={() => loadBotBundle(activeBotId)}
              onAnalyzeStarted={({ task, sessionId, botId }) => {
                if (botId !== activeBotId) {
                  activeBotIdRef.current = botId;
                  setActiveBotId(botId);
                }
                if (sessionId) setActiveSessionId(sessionId);
                setExternalStreamTask(task);
                setMobilePane("chat");
              }}
              onNotice={showNotice}
              onError={showError}
            />
          )}

          {activeTab === "memory" && (
            <MemoryPanel
              botId={activeBotId}
              memoryData={memoryData}
              onReload={() => loadBotBundle(activeBotId)}
              onNotice={showNotice}
              onError={showError}
            />
          )}

          {activeTab === "knowledge" && (
            <KnowledgePanel
              botId={activeBotId}
              items={knowledgeItems}
              selectedIds={selectedKnowledgeIds}
              onToggleSelectId={toggleKnowledgeSelection}
              onClearSelection={() => setSelectedKnowledgeIds([])}
              onReload={() => loadBotBundle(activeBotId)}
              onAskFromKnowledge={(prompt) => {
                setPrefillPrompt(prompt);
                setMobilePane("chat");
              }}
              onNotice={showNotice}
              onError={showError}
            />
          )}
        </aside>
        )}
      </main>

      {studioMode && (
        <PromptStudioModal
          bot={studioMode.bot}
          onClose={() => setStudioMode(null)}
          onSaved={async (saved) => {
            const list = await listBots();
            setBots(list.bots);
            activeBotIdRef.current = saved.id;
            setActiveBotId(saved.id);
            setStudioMode(null);
            showNotice(`已保存「${saved.name}」的形象与工作描述`);
          }}
          onNotice={showNotice}
          onError={showError}
        />
      )}

      <AgentOnboardingTour
        ready={bots.length > 0 && !isMobileViewport}
        forceOpen={showTour}
        onClose={() => setShowTour(false)}
      />
    </div>
  );
}
