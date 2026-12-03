"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/language-provider";
import { mapTaskPhaseToAoraState } from "@/lib/aora/personas";
import {
  analyzeNotification,
  downloadSandboxFile,
  listSandboxFiles,
  type BotNotification,
  type BotProfile,
} from "@/lib/financial-bot/client";
import { prepareAgentStudioHandoff } from "@/lib/financial-bot/studio-handoff";
import type { BotTask, SandboxFile } from "@/lib/financial-bot/types";
import s from "./personal-agent.module.css";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function shortTime(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function SandboxPanel({
  bot,
  activeTask,
  runningActivity,
  notifications,
  onReload,
  onAnalyzeStarted,
  onNotice,
  onError,
}: {
  bot: BotProfile | null;
  activeTask: BotTask | null;
  runningActivity?: string | null;
  notifications: BotNotification[];
  onReload: () => Promise<void>;
  onAnalyzeStarted: (payload: { task: BotTask; sessionId?: string; botId: string }) => void;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [files, setFiles] = useState<SandboxFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [expandedFile, setExpandedFile] = useState<string | null>(null);
  const [downloadingFile, setDownloadingFile] = useState<string | null>(null);
  const [busyNotifId, setBusyNotifId] = useState<string | null>(null);

  const taskId = activeTask?.id ?? null;
  const taskStatus = activeTask?.status ?? null;
  const latestTaskIdRef = useRef<string | null>(taskId);
  latestTaskIdRef.current = taskId;

  const refreshFiles = useCallback(async () => {
    const requestedTaskId = taskId;
    if (!requestedTaskId) {
      setFiles([]);
      return;
    }
    setLoadingFiles(true);
    try {
      const res = await listSandboxFiles(requestedTaskId);
      if (latestTaskIdRef.current !== requestedTaskId) return;
      setFiles(res.files);
    } catch {
      if (latestTaskIdRef.current !== requestedTaskId) return;
      setFiles([]);
    } finally {
      if (latestTaskIdRef.current === requestedTaskId) {
        setLoadingFiles(false);
      }
    }
  }, [taskId]);

  useEffect(() => {
    setFiles([]);
    setExpandedFile(null);
    void refreshFiles();
    if (taskId && (taskStatus === "running" || taskStatus === "queued")) {
      const timer = window.setInterval(() => {
        void refreshFiles();
      }, 2200);
      return () => window.clearInterval(timer);
    }
    return undefined;
  }, [taskId, taskStatus, refreshFiles]);

  async function handleDownloadFile(file: SandboxFile) {
    if (!taskId || downloadingFile === file.name) return;
    setDownloadingFile(file.name);
    try {
      const savedName = await downloadSandboxFile(taskId, file);
      onNotice(`已开始下载：${savedName}`);
    } catch (err) {
      onError(`下载失败（${file.name}）：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDownloadingFile(null);
    }
  }

  void bot;
  const aora = mapTaskPhaseToAoraState({
    status: taskStatus,
    activity: runningActivity,
  });

  async function handleAnalyzeDispatch(n: BotNotification) {
    setBusyNotifId(n.id);
    try {
      const res = await analyzeNotification(n.id, false);
      await onReload();
      onAnalyzeStarted({ task: res.task, sessionId: res.session_id, botId: res.bot_id });
      onNotice("已在 Personal-Agent 沙箱中接手该派单");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyNotifId(null);
    }
  }

  return (
    <div className={s.panelBody}>
      <div className={s.sandboxStatusStrip}>
        <div className={s.sandboxStatusHead}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
            <span
              className={s.statusDot}
              data-warn={taskStatus === "waiting_user" || taskStatus === "failed" ? "true" : undefined}
            />
            <span className={s.itemTitle} style={{ fontSize: 12.5 }}>{aora.statusText}</span>
          </div>
          {taskId && (
            <button type="button" className={s.smallBtn} onClick={() => void refreshFiles()} disabled={loadingFiles}>
              {loadingFiles ? "刷新中…" : "刷新产物"}
            </button>
          )}
        </div>
        {activeTask && (
          <div className={s.itemMeta}>
            <span
              title={activeTask.query}
              style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 220 }}
            >
              {activeTask.query}
            </span>
            <span className={s.badge} data-tone={taskStatus === "completed" ? "good" : taskStatus === "waiting_user" ? "warn" : "indigo"}>
              {activeTask.execution_mode === "sandbox" ? "隔离沙箱" : "标准研究"} · {taskStatus}
            </span>
          </div>
        )}
      </div>

      <div className={s.panelToolbar}>
        <span className={s.sectionLabel}>{isEn ? `Sandbox Files (${files.length})` : `沙箱工作区文件 (${files.length})`}</span>
        {activeTask && activeTask.result?.summary && (
          <button
            type="button"
            className={s.smallBtn}
            data-active="true"
            onClick={() => {
              const url = prepareAgentStudioHandoff(
                {
                  taskId: activeTask.id,
                  title: activeTask.query.slice(0, 48),
                  query: activeTask.query,
                  answer: activeTask.result?.summary || activeTask.query,
                  symbol: activeTask.result?.identity?.stock_code || "",
                  evidence: activeTask.result?.evidence,
                  sandboxFiles: files,
                },
                isEn,
              );
              router.push(url);
            }}
          >
            {isEn ? "Send to Studio →" : "送到 Studio →"}
          </button>
        )}
      </div>

      {!taskId ? (
        <div className={s.emptySmall}>发起一个「沙箱执行」任务后，此处将实时展示助手编写的 Python 脚本、数据 CSV 与图表产物。</div>
      ) : files.length === 0 ? (
        <div className={s.emptySmall}>当前任务暂无生成文件（或仍处于初始阶段）。</div>
      ) : (
        files.map((file) => {
          const isOpen = expandedFile === file.name;
          return (
            <div key={file.name} className={s.sandboxFileCard}>
              <div className={s.itemHead}>
                <div>
                  <div className={s.itemTitle}>{file.name}</div>
                  <div className={s.itemMeta}>
                    <span>{file.mime}</span>
                    <span>· {formatBytes(file.size)}</span>
                  </div>
                </div>
                <div className={s.railActions}>
                  {file.preview_text && !file.is_image && (
                    <button
                      type="button"
                      className={s.smallBtn}
                      onClick={() => setExpandedFile(isOpen ? null : file.name)}
                    >
                      {isOpen ? "收起" : "预览"}
                    </button>
                  )}
                  <button
                    type="button"
                    className={s.smallBtn}
                    disabled={downloadingFile === file.name}
                    onClick={() => void handleDownloadFile(file)}
                  >
                    {downloadingFile === file.name ? "下载中…" : "下载"}
                  </button>
                </div>
              </div>

              {file.is_image && (
                <a
                  href={file.download_url}
                  target="_blank"
                  rel="noreferrer"
                  title="点击新标签查看高清原图"
                  style={{ display: "block", borderRadius: 9, overflow: "hidden", border: "1px solid var(--border)", background: "#fff" }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={file.download_url}
                    alt={file.name}
                    style={{ display: "block", width: "100%", height: "auto", maxHeight: 340, objectFit: "contain" }}
                  />
                </a>
              )}

              {isOpen && file.preview_text && (
                <pre className={s.promptPreview} style={{ maxHeight: 200 }}>
                  {file.preview_text}
                </pre>
              )}
            </div>
          );
        })
      )}

      {notifications.length > 0 && (
        <>
          <div className={s.panelToolbar} style={{ marginTop: 4 }}>
            <span className={s.sectionLabel}>来自 Chat-Bot 定时触发 / 提醒 ({notifications.length})</span>
          </div>
          {notifications.slice(0, 8).map((n) => (
            <div key={n.id} className={s.itemCard} data-unread={n.status === "unread" ? "true" : undefined}>
              <div className={s.itemHead}>
                <span className={s.itemTitle}>{n.title}</span>
                <span
                  className={s.badge}
                  data-tone={
                    n.severity === "critical" || n.status === "unread"
                      ? "warn"
                      : n.severity === "warning"
                        ? "indigo"
                        : "good"
                  }
                >
                  {n.severity === "critical"
                    ? "逻辑证伪预警"
                    : n.severity === "warning"
                      ? "逻辑强化"
                      : n.status === "unread"
                        ? "待处理"
                        : "已阅"}
                </span>
              </div>
              <p className={s.itemBody}>{n.body.slice(0, 140)}</p>
              <div className={s.itemActions}>
                <span className={s.itemMeta}>{shortTime(n.created_at)}</span>
                <button
                  type="button"
                  className={s.smallBtn}
                  data-active="true"
                  disabled={busyNotifId === n.id}
                  onClick={() => handleAnalyzeDispatch(n)}
                >
                  {busyNotifId === n.id ? "启动中…" : "用沙箱深查 →"}
                </button>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
