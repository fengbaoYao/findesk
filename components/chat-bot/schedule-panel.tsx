"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useLanguage } from "@/components/language-provider";
import { AgentAoraAvatar } from "@/components/aora/agent-aora-avatar";
import { getRolePreset, resolveBotAppearance } from "@/lib/aora/personas";
import { useWatchlistWithPrices } from "@/lib/chat-bot/watchlist";
import {
  createMonitor,
  deleteMonitor,
  listBots,
  listMonitors,
  muteMonitor,
  previewDigest,
  runMonitorNow,
  sendDigestNow,
  testBotNotification,
  updateBot,
  updateMonitor,
  type BotMonitor,
  type BotProfile,
  type DigestPreview,
} from "@/lib/financial-bot/client";

const CONDITION_LABELS: Record<string, string> = {
  price: "价格涨跌幅 (%)",
  announcement: "公司公告",
  earnings: "财报 / 业绩",
  report: "自选日报",
};

type WatchTemplate = {
  id: string;
  label: string;
  desc: string;
  condition: "price" | "announcement" | "earnings" | "report";
  direction: "up" | "down" | "both";
  threshold: string;
  intervalMinutes: string;
  nameSuffix: string;
};

const WATCH_TEMPLATES: WatchTemplate[] = [
  {
    id: "drop5",
    label: "大跌预警 (-5%)",
    desc: "单日跌幅达 5% 触发",
    condition: "price",
    direction: "down",
    threshold: "5",
    intervalMinutes: "15",
    nameSuffix: "大跌 5% 预警",
  },
  {
    id: "surge5",
    label: "异动拉升 (+5%)",
    desc: "单日涨幅达 5% 触发",
    condition: "price",
    direction: "up",
    threshold: "5",
    intervalMinutes: "15",
    nameSuffix: "异动拉升 +5%",
  },
  {
    id: "swing3",
    label: "日内波动 (±3%)",
    desc: "双向波动超 3% 提醒",
    condition: "price",
    direction: "both",
    threshold: "3",
    intervalMinutes: "15",
    nameSuffix: "日内波动 ±3%",
  },
  {
    id: "ann",
    label: "公司重大公告",
    desc: "交易所新公告自动排查",
    condition: "announcement",
    direction: "both",
    threshold: "1",
    intervalMinutes: "60",
    nameSuffix: "重大公告监控",
  },
  {
    id: "earnings",
    label: "财报/业绩提醒",
    desc: "业绩披露前瞻与跟踪",
    condition: "earnings",
    direction: "both",
    threshold: "1",
    intervalMinutes: "1440",
    nameSuffix: "财报窗口追踪",
  },
  {
    id: "daily",
    label: "每日收盘速览",
    desc: "每日收盘总结联动沙箱",
    condition: "report",
    direction: "both",
    threshold: "1",
    intervalMinutes: "1440",
    nameSuffix: "每日收盘速览",
  },
];

const FREQUENCY_OPTIONS = [
  { value: "15", label: "盘中实时 · 每 15 分钟", shortLabel: "每 15 分钟" },
  { value: "60", label: "每小时巡检 · 60 分钟", shortLabel: "每小时" },
  { value: "240", label: "半日巡检 · 240 分钟", shortLabel: "每 4 小时" },
  { value: "1440", label: "每日收盘 · 1440 分钟", shortLabel: "每日一次" },
];

function formatIntervalLabel(minutes: number): string {
  const match = FREQUENCY_OPTIONS.find((opt) => Number(opt.value) === Number(minutes));
  return match ? match.shortLabel : `每 ${minutes} 分钟`;
}

export function SchedulePanel({
  initialSymbol,
  onClearInitialSymbol,
  compactHeader = false,
}: {
  initialSymbol?: string;
  onClearInitialSymbol?: () => void;
  compactHeader?: boolean;
}) {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const { items: watchlistItems } = useWatchlistWithPrices();
  const [bots, setBots] = useState<BotProfile[]>([]);
  const [monitors, setMonitors] = useState<BotMonitor[]>([]);
  const [showCreate, setShowCreate] = useState(Boolean(initialSymbol));
  const [showChannels, setShowChannels] = useState(false);
  const [digestMenuOpen, setDigestMenuOpen] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [symbol, setSymbol] = useState(initialSymbol || "");
  const [name, setName] = useState(initialSymbol ? `${initialSymbol} 定时监控` : "");
  const [condition, setCondition] = useState<"price" | "announcement" | "earnings" | "report">("price");
  const [threshold, setThreshold] = useState("3");
  const [direction, setDirection] = useState<"up" | "down" | "both">("both");
  const [intervalMinutes, setIntervalMinutes] = useState("15");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("swing3");
  const [autoDispatch, setAutoDispatch] = useState(true);
  const [targetBotId, setTargetBotId] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [notificationEmail, setNotificationEmail] = useState("");
  const [digestMode, setDigestMode] = useState<"immediate" | "daily" | "twice_daily">("daily");
  const [morningDigestHour, setMorningDigestHour] = useState("08:30");
  const [digestHour, setDigestHour] = useState("17:30");
  const [channelSaving, setChannelSaving] = useState(false);
  const [channelTesting, setChannelTesting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [unconfiguredPrompt, setUnconfiguredPrompt] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<BotMonitor | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [undoToast, setUndoToast] = useState<{ monitor: BotMonitor } | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [digest, setDigest] = useState<DigestPreview | null>(null);
  const [runOutcome, setRunOutcome] = useState<
    Record<string, { triggered: boolean; summary: string; taskId?: string | null; sessionId?: string | null; botId?: string | null }>
  >({});

  const loadAll = useCallback(async () => {
    try {
      const [bRes, mRes] = await Promise.all([listBots(), listMonitors()]);
      setBots(bRes.bots);
      setMonitors(mRes.monitors);
      const sentinelBot = bRes.bots.find((b) => b.role_preset === "sentinel") ?? bRes.bots[0];
      setTargetBotId((cur) => cur || sentinelBot?.id || "");
    } catch {
      // Backend might be offline in demo mode; show graceful message
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!digestMenuOpen && !openMenuId) return;
    function onDocDown(e: MouseEvent) {
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-watch-popover='true']")) {
        setDigestMenuOpen(false);
        setOpenMenuId(null);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setDigestMenuOpen(false);
        setOpenMenuId(null);
      }
    }
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [digestMenuOpen, openMenuId]);

  useEffect(() => {
    if (!pendingDelete) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !deleting) setPendingDelete(null);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [pendingDelete, deleting]);

  useEffect(() => {
    if (!undoToast) return;
    const timer = window.setTimeout(() => setUndoToast(null), 8000);
    return () => window.clearTimeout(timer);
  }, [undoToast]);

  useEffect(() => {
    if (!initialSymbol) return;
    setShowCreate(true);
    setSymbol(initialSymbol);
    setName(`${initialSymbol} 定时监控`);
  }, [initialSymbol]);

  const ownerBotId = targetBotId || bots[0]?.id || "";
  const activeBot = bots.find((b) => b.id === ownerBotId) ?? bots[0];
  const hasPushChannel = Boolean(activeBot?.webhook_configured || activeBot?.notification_email?.trim());

  useEffect(() => {
    if (!activeBot) return;
    setWebhookUrl("");
    setNotificationEmail(activeBot.notification_email || "");
    setDigestMode((activeBot.digest_mode as "immediate" | "daily" | "twice_daily") || "daily");
    setMorningDigestHour(activeBot.morning_digest_hour || "08:30");
    setDigestHour(activeBot.digest_hour || "17:30");
  }, [activeBot]);

  function applyWatchTemplate(tpl: WatchTemplate, targetSymbol?: string) {
    const chosenSym = (targetSymbol || symbol || watchlistItems[0]?.code || "00700.HK").trim();
    setSelectedTemplateId(tpl.id);
    setCondition(tpl.condition);
    setDirection(tpl.direction);
    setThreshold(tpl.threshold);
    setIntervalMinutes(tpl.intervalMinutes);
    if (!symbol.trim() && chosenSym) {
      setSymbol(chosenSym);
    }
    setName(`${chosenSym} ${tpl.nameSuffix}`);
    setShowCreate(true);
  }

  async function confirmDeleteMonitor() {
    if (!pendingDelete || deleting) return;
    const target = pendingDelete;
    setDeleting(true);
    try {
      await deleteMonitor(target.id);
      setPendingDelete(null);
      await loadAll();
      setUndoToast({ monitor: target });
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  }

  async function undoDeleteMonitor() {
    if (!undoToast || undoBusy) return;
    const m = undoToast.monitor;
    setUndoBusy(true);
    try {
      await createMonitor({
        botId: m.bot_id || ownerBotId,
        targetBotId: m.target_bot_id || m.bot_id || ownerBotId,
        name: m.name,
        symbol: m.symbol,
        condition: (m.condition as "price" | "announcement" | "earnings" | "report") || "price",
        threshold: Math.max(0.1, Number(m.threshold) || 3),
        direction: (m.direction as "up" | "down" | "both") || "both",
        intervalMinutes: Math.max(5, Number(m.interval_minutes) || 15),
        autoDispatchAgent: Boolean(m.auto_dispatch_agent),
      });
      setUndoToast(null);
      await loadAll();
      setNotice(isEn ? `Restored rule "${m.name}".` : `已恢复规则「${m.name}」。`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setUndoBusy(false);
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setFormError(null);
    if (!symbol.trim()) {
      setFormError(isEn ? "Please enter a stock ticker (e.g. 00700.HK)." : "请填写标的代码（如 00700.HK / US.NVDA）");
      return;
    }
    if (!name.trim()) {
      setFormError(isEn ? "Please enter a rule name." : "请填写定时任务名称");
      return;
    }
    if (!ownerBotId) {
      setFormError(isEn ? "Loading agent profiles, please try again." : "正在加载助手列表，请稍后重试");
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await createMonitor({
        botId: ownerBotId,
        targetBotId: targetBotId || ownerBotId,
        name: name.trim(),
        symbol: symbol.trim().toUpperCase(),
        condition,
        threshold: Math.max(0.1, Number(threshold) || 3),
        direction,
        intervalMinutes: Math.max(5, Number(intervalMinutes) || 15),
        autoDispatchAgent: autoDispatch,
      });
      await loadAll();
      setShowCreate(false);
      setSymbol("");
      setName("");
      onClearInitialSymbol?.();
      setNotice(autoDispatch ? "已添加定时任务，触发后将自动派单至 Personal-Agent 沙箱执行。" : "已添加定时监控规则。");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleRunNow(m: BotMonitor) {
    setBusyId(m.id);
    setNotice(null);
    try {
      const res = await runMonitorNow(m.id);
      setRunOutcome((prev) => ({
        ...prev,
        [m.id]: {
          triggered: res.triggered,
          summary: res.error ? `检测异常：${res.error}` : res.summary,
          taskId: res.dispatched_task_id,
          sessionId: res.dispatched_session_id,
          botId: res.dispatched_bot_id,
        },
      }));
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDigestPreview() {
    if (!ownerBotId) return;
    try {
      const res = await previewDigest(ownerBotId);
      setDigest(res.digest);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDigestSend() {
    if (!ownerBotId) return;
    setUnconfiguredPrompt(false);
    try {
      const res = await sendDigestNow(ownerBotId);
      setDigest(res.digest);
      if (res.configured) {
        setNotice(isEn ? "Digest sent to your configured push channels." : "早/晚报已发送至配置的推送通道。");
      } else {
        setUnconfiguredPrompt(true);
        setNotice(
          isEn
            ? "Digest generated, but no Webhook or Email channel is configured yet."
            : "早/晚报内容已生成（尚未配置 Webhook / 通知邮箱，仅限站内查看）。",
        );
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleSaveChannels(e: FormEvent) {
    e.preventDefault();
    if (!ownerBotId || channelSaving) return;
    setChannelSaving(true);
    setNotice(null);
    setUnconfiguredPrompt(false);
    try {
      await updateBot(ownerBotId, {
        ...(webhookUrl.trim() ? { webhookUrl: webhookUrl.trim() } : {}),
        notificationEmail: notificationEmail.trim(),
        digestMode,
        morningDigestHour: morningDigestHour.trim() || "08:30",
        digestHour: digestHour.trim() || "17:30",
      });
      await loadAll();
      setNotice(isEn ? "Push channel settings saved." : "推送通道与早晚报时间已保存。");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setChannelSaving(false);
    }
  }

  async function handleTestChannel() {
    if (!ownerBotId || channelTesting) return;
    setChannelTesting(true);
    setNotice(null);
    setUnconfiguredPrompt(false);
    try {
      // Persist any unsaved channel fields first so test reflects current form inputs
      await updateBot(ownerBotId, {
        ...(webhookUrl.trim() ? { webhookUrl: webhookUrl.trim() } : {}),
        notificationEmail: notificationEmail.trim(),
        digestMode,
        morningDigestHour: morningDigestHour.trim() || "08:30",
        digestHour: digestHour.trim() || "17:30",
      });
      const res = await testBotNotification(ownerBotId);
      await loadAll();
      if (!res.configured) {
        setNotice(isEn ? "Please enter a Webhook URL or Email before testing." : "请先填写飞书/企微 Webhook 或通知邮箱后再测试发送。");
      } else {
        const channels: string[] = [];
        if (res.webhook) channels.push("Webhook");
        if (res.email) channels.push(isEn ? "Email" : "邮箱");
        setNotice(
          channels.length > 0
            ? isEn
              ? `Test notification sent via: ${channels.join(", ")}`
              : `测试通知已触发：${channels.join(" + ")} 成功接收`
            : isEn
              ? "Channels saved, but test delivery reported unreachable (check URL/SMTP)."
              : "通道已保存，但测试送达返回失败，请检查 Webhook 地址或邮箱配置。",
        );
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setChannelTesting(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div
        style={{
          padding: compactHeader ? "8px 12px" : 12,
          borderRadius: 12,
          border: "1px solid rgba(226, 232, 240, 0.85)",
          background: "#f8fafc",
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {compactHeader ? (
            <span style={{ fontSize: 12.5, fontWeight: 600, color: "#475569" }}>
              {isEn ? (
                <>Active Rules: <strong style={{ color: "#0f172a" }}>{monitors.length}</strong></>
              ) : (
                <>当前监控规则 <strong style={{ color: "#0f172a" }}>{monitors.length}</strong> 条</>
              )}
            </span>
          ) : (
            <div>
              <strong style={{ fontSize: 13.5, color: "#0f172a" }}>
                {isEn ? "Scheduled Watch & Auto-Dispatch" : "定时盯盘 & 自动派发任务中心"}
              </strong>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}>
                {isEn
                  ? "Triggered alerts automatically dispatch Personal-Agent sandbox follow-ups and notify your channels."
                  : "定时任务命中后，可自动推送到 Personal-Agent 隔离沙箱深度执行并通知结果。"}
              </p>
            </div>
          )}

          <div style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span
              style={{
                padding: "3px 9px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 600,
                background: hasPushChannel ? "#ecfdf5" : "#fffbeb",
                color: hasPushChannel ? "#047857" : "#b45309",
                border: hasPushChannel ? "1px solid rgba(167, 243, 208, 0.9)" : "1px solid rgba(253, 230, 138, 0.9)",
              }}
            >
              {hasPushChannel
                ? isEn
                  ? "Push Channel Ready"
                  : "外发通道已就绪"
                : isEn
                  ? "In-App Only"
                  : "未配置外发通道"}
            </span>
            <button
              type="button"
              aria-expanded={showChannels}
              onClick={() => setShowChannels((v) => !v)}
              style={{
                padding: "5px 11px",
                borderRadius: 999,
                border: "1px solid rgba(203, 213, 225, 0.9)",
                background: showChannels ? "#ecfdf5" : "#fff",
                color: showChannels ? "#047857" : "#334155",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {isEn ? "Push Channels" : "推送通道设置"}
            </button>
            <div style={{ position: "relative" }} data-watch-popover="true">
              <button
                type="button"
                aria-expanded={digestMenuOpen}
                onClick={() => setDigestMenuOpen((v) => !v)}
                style={{
                  padding: "5px 11px",
                  borderRadius: 999,
                  border: "1px solid rgba(226, 232, 240, 0.9)",
                  background: "#fff",
                  color: "#475569",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                {isEn ? "Digests ▾" : "早晚报 ▾"}
              </button>
              {digestMenuOpen && (
                <div
                  role="menu"
                  style={{
                    position: "absolute",
                    top: "calc(100% + 6px)",
                    right: 0,
                    minWidth: 164,
                    padding: 5,
                    borderRadius: 12,
                    border: "1px solid rgba(203, 213, 225, 0.9)",
                    background: "rgba(255, 255, 255, 0.98)",
                    boxShadow: "0 12px 28px rgba(15, 23, 42, 0.12)",
                    display: "grid",
                    gap: 3,
                    zIndex: 40,
                  }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!ownerBotId}
                    onClick={() => {
                      setDigestMenuOpen(false);
                      void handleDigestPreview();
                    }}
                    style={{ padding: "6px 10px", borderRadius: 8, border: 0, background: "transparent", textAlign: "left", fontSize: 12, color: "#0f172a", cursor: "pointer" }}
                  >
                    {isEn ? "Preview Digest" : "预览今日早/晚报"}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!ownerBotId}
                    onClick={() => {
                      setDigestMenuOpen(false);
                      void handleDigestSend();
                    }}
                    style={{ padding: "6px 10px", borderRadius: 8, border: 0, background: "transparent", textAlign: "left", fontSize: 12, color: "#047857", fontWeight: 600, cursor: "pointer" }}
                  >
                    {isEn ? "Send Digest Now" : "立即推送早/晚报"}
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              style={{
                padding: "5px 12px",
                borderRadius: 999,
                border: "1px solid #059669",
                background: "#059669",
                color: "#fff",
                fontSize: 12,
                fontWeight: 600,
                whiteSpace: "nowrap",
              }}
            >
              {showCreate ? (isEn ? "Hide Form" : "收起表单") : (isEn ? "+ New Rule" : "+ 新建定时任务")}
            </button>
          </div>
        </div>

        {digest && (
          <pre
            style={{
              margin: 0,
              padding: 9,
              borderRadius: 10,
              background: "#fff",
              border: "1px solid rgba(226, 232, 240, 0.85)",
              fontSize: 11.5,
              color: "#0f172a",
              whiteSpace: "pre-wrap",
              maxHeight: 160,
              overflowY: "auto",
            }}
          >
            {digest.title}
            {"\n"}
            {digest.body}
          </pre>
        )}
      </div>

      {notice && (
        <div
          role="status"
          style={{
            padding: "8px 11px",
            borderRadius: 10,
            background: "#ecfdf5",
            border: "1px solid rgba(167, 243, 208, 0.9)",
            color: "#047857",
            fontSize: 12,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <span>{notice}</span>
          {unconfiguredPrompt && (
            <button
              type="button"
              onClick={() => {
                setShowChannels(true);
                setUnconfiguredPrompt(false);
              }}
              style={{
                padding: "3px 10px",
                borderRadius: 999,
                border: "1px solid #059669",
                background: "#fff",
                color: "#047857",
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {isEn ? "Configure Now →" : "去配置推送通道 →"}
            </button>
          )}
        </div>
      )}

      {showChannels && (
        <form
          onSubmit={handleSaveChannels}
          style={{
            padding: 13,
            borderRadius: 12,
            border: "1px solid rgba(199, 210, 254, 0.95)",
            background: "#ffffff",
            boxShadow: "0 2px 12px -2px rgba(15, 23, 42, 0.05)",
            display: "grid",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div>
              <strong style={{ fontSize: 13, color: "#0f172a" }}>
                {isEn ? "Push Notification Channels & Digest Schedule" : "外部推送通道与早晚报设置"}
              </strong>
              <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
                {isEn
                  ? "Configure Feishu / WeCom / Slack Webhook or Email to receive triggered alerts and digests outside the app."
                  : "绑定飞书 / 企业微信 / Slack Webhook 或通知邮箱，盯盘触发与每日早晚报将同步推送至对应通道。"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowChannels(false)}
              style={{ border: 0, background: "transparent", color: "#64748b", fontSize: 12, cursor: "pointer" }}
            >
              {isEn ? "Close" : "收起"}
            </button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ fontSize: 11.5, color: "#475569", display: "grid", gap: 3 }}>
              <span>{isEn ? "Webhook URL (Feishu / WeCom / Slack)" : "Webhook 机器人地址（飞书 / 企微 / Slack）"}</span>
              <input
                type="url"
                aria-label={isEn ? "Webhook URL" : "Webhook 地址"}
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder={
                  activeBot?.webhook_configured
                    ? isEn
                      ? "Configured (enter new URL to replace)"
                      : "已绑定 Webhook（输入新地址可更新）"
                    : "https://open.feishu.cn/open-apis/bot/v2/hook/..."
                }
                style={{ padding: "6px 9px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", color: "#0f172a", fontSize: 12.5 }}
              />
            </label>
            <label style={{ fontSize: 11.5, color: "#475569", display: "grid", gap: 3 }}>
              <span>{isEn ? "Notification Email" : "接收告警邮箱"}</span>
              <input
                type="email"
                aria-label={isEn ? "Notification Email" : "接收告警邮箱"}
                value={notificationEmail}
                onChange={(e) => setNotificationEmail(e.target.value)}
                placeholder="research@example.com"
                style={{ padding: "6px 9px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", color: "#0f172a", fontSize: 12.5 }}
              />
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr", gap: 8 }}>
            <label style={{ fontSize: 11.5, color: "#475569", display: "grid", gap: 3 }}>
              <span>{isEn ? "Digest Cadence" : "早晚报推送模式"}</span>
              <select
                aria-label={isEn ? "Digest Cadence" : "早晚报推送模式"}
                value={digestMode}
                onChange={(e) => setDigestMode(e.target.value as typeof digestMode)}
                style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", background: "#fff", color: "#0f172a", fontSize: 12.5 }}
              >
                <option value="immediate">{isEn ? "Alerts only (Immediate)" : "仅异动即时推送（不发定期简报）"}</option>
                <option value="daily">{isEn ? "Daily Evening Digest" : "每日晚报汇总推送"}</option>
                <option value="twice_daily">{isEn ? "Morning & Evening Digests" : "早报 + 晚报双时段推送"}</option>
              </select>
            </label>
            <label style={{ fontSize: 11.5, color: "#475569", display: "grid", gap: 3 }}>
              <span>{isEn ? "Morning Hour" : "早报时间"}</span>
              <input
                type="time"
                aria-label={isEn ? "Morning Hour" : "早报时间"}
                value={morningDigestHour}
                onChange={(e) => setMorningDigestHour(e.target.value)}
                disabled={digestMode !== "twice_daily"}
                style={{ padding: "5px 8px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", color: "#0f172a", fontSize: 12.5 }}
              />
            </label>
            <label style={{ fontSize: 11.5, color: "#475569", display: "grid", gap: 3 }}>
              <span>{isEn ? "Evening Hour" : "晚报时间"}</span>
              <input
                type="time"
                aria-label={isEn ? "Evening Hour" : "晚报时间"}
                value={digestHour}
                onChange={(e) => setDigestHour(e.target.value)}
                disabled={digestMode === "immediate"}
                style={{ padding: "5px 8px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", color: "#0f172a", fontSize: 12.5 }}
              />
            </label>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              type="submit"
              disabled={channelSaving || !ownerBotId}
              style={{ padding: "5px 14px", borderRadius: 999, border: "1px solid #059669", background: "#059669", color: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
            >
              {channelSaving ? (isEn ? "Saving…" : "保存中…") : isEn ? "Save Channels" : "保存通道配置"}
            </button>
            <button
              type="button"
              disabled={channelTesting || !ownerBotId}
              onClick={() => void handleTestChannel()}
              style={{ padding: "5px 14px", borderRadius: 999, border: "1px solid rgba(99, 102, 241, 0.4)", background: "#eef2ff", color: "#4338ca", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
            >
              {channelTesting ? (isEn ? "Testing…" : "发送测试中…") : isEn ? "Send Test Notification" : "发送测试通知"}
            </button>
          </div>
        </form>
      )}

      {showCreate && (
        <form
          noValidate
          onSubmit={handleCreate}
          style={{
            padding: 12,
            borderRadius: 12,
            border: "1px solid rgba(167, 243, 208, 0.9)",
            background: "#ffffff",
            boxShadow: "0 2px 12px -2px rgba(15, 23, 42, 0.05), 0 1px 3px 0 rgba(15, 23, 42, 0.03)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: "#475569", marginBottom: 6 }}>
              {isEn ? "Quick Alert Templates (1-click prefill)" : "常用盯盘模板（点击一键填充）"}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 6 }}>
              {WATCH_TEMPLATES.map((tpl) => {
                const active = selectedTemplateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyWatchTemplate(tpl)}
                    style={{
                      padding: "7px 9px",
                      borderRadius: 10,
                      border: active ? "1px solid #059669" : "1px solid rgba(226, 232, 240, 0.95)",
                      background: active ? "#ecfdf5" : "#f8fafc",
                      textAlign: "left",
                      cursor: "pointer",
                      display: "grid",
                      gap: 2,
                    }}
                  >
                    <strong style={{ fontSize: 12, color: active ? "#047857" : "#0f172a" }}>{tpl.label}</strong>
                    <small style={{ fontSize: 10.5, color: "#64748b" }}>{tpl.desc}</small>
                  </button>
                );
              })}
            </div>
          </div>

          {formError && (
            <div
              role="alert"
              style={{
                padding: "7px 10px",
                borderRadius: 8,
                border: "1px solid #fda4af",
                background: "#fff1f2",
                color: "#be123c",
                fontSize: 12,
                fontWeight: 500,
              }}
            >
              {formError}
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ fontSize: 11.5, color: "#475569", display: "flex", flexDirection: "column", gap: 3 }}>
              {isEn ? "Ticker" : "标的代码"}
              <input
                aria-label={isEn ? "Rule ticker" : "定时标的代码"}
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                placeholder="00700.HK / US.NVDA"
                required
                style={{ padding: "6px 9px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", color: "#0f172a" }}
              />
              {watchlistItems.length > 0 && (
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 2 }}>
                  {watchlistItems.slice(0, 6).map((w) => (
                    <button
                      key={w.code}
                      type="button"
                      onClick={() => {
                        setSymbol(w.code);
                        if (!name.trim()) setName(`${w.name || w.code} 定时监控`);
                      }}
                      style={{
                        padding: "1px 7px",
                        borderRadius: 999,
                        border: "1px solid rgba(203, 213, 225, 0.85)",
                        background: "#f8fafc",
                        color: "#475569",
                        fontSize: 10.5,
                        cursor: "pointer",
                      }}
                    >
                      {w.name || w.code}
                    </button>
                  ))}
                </div>
              )}
            </label>
            <label style={{ fontSize: 11.5, color: "#475569", display: "flex", flexDirection: "column", gap: 3 }}>
              {isEn ? "Rule Name" : "任务名称"}
              <input
                aria-label={isEn ? "Rule name" : "定时任务名称"}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isEn ? "Tencent price drop alert" : "腾讯异动自动化核查"}
                required
                style={{ padding: "6px 9px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", color: "#0f172a" }}
              />
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
            <label style={{ fontSize: 11.5, color: "#475569", display: "flex", flexDirection: "column", gap: 3 }}>
              {isEn ? "Condition" : "维度"}
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value as typeof condition)}
                style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", background: "#fff", color: "#0f172a" }}
              >
                <option value="price">{isEn ? "Price Change %" : "价格涨跌幅"}</option>
                <option value="announcement">{isEn ? "Filings & Announcements" : "公司公告"}</option>
                <option value="earnings">{isEn ? "Earnings Calendar" : "财报日历"}</option>
                <option value="report">{isEn ? "Daily Digest" : "自选日报"}</option>
              </select>
            </label>
            <label style={{ fontSize: 11.5, color: "#475569", display: "flex", flexDirection: "column", gap: 3 }}>
              {isEn ? "Direction" : "方向"}
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as typeof direction)}
                style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", background: "#fff", color: "#0f172a" }}
              >
                <option value="both">{isEn ? "Both" : "双向"}</option>
                <option value="up">{isEn ? "Up" : "上涨"}</option>
                <option value="down">{isEn ? "Down" : "下跌"}</option>
              </select>
            </label>
            <label style={{ fontSize: 11.5, color: "#475569", display: "flex", flexDirection: "column", gap: 3 }}>
              {isEn ? "Threshold (%)" : "阈值 (%)"}
              <input
                type="number"
                step="0.1"
                min="0.1"
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                style={{ padding: "6px 9px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", color: "#0f172a" }}
              />
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: 8 }}>
            <label style={{ fontSize: 11.5, color: "#475569", display: "flex", flexDirection: "column", gap: 3 }}>
              {isEn ? "Frequency" : "巡检频率"}
              <select
                aria-label={isEn ? "Check frequency" : "巡检频率"}
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(e.target.value)}
                style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", background: "#fff", color: "#0f172a" }}
              >
                {FREQUENCY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 11.5, color: "#475569", display: "flex", flexDirection: "column", gap: 3 }}>
              {isEn ? "Target Personal-Agent Role" : "派发目标 Personal-Agent 角色"}
              <select
                aria-label={isEn ? "Target agent role" : "派发目标角色"}
                value={targetBotId}
                onChange={(e) => setTargetBotId(e.target.value)}
                style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid rgba(203, 213, 225, 0.9)", background: "#fff", color: "#0f172a" }}
              >
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {getRolePreset(b.role_preset).name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#0f172a" }}>
            <input type="checkbox" checked={autoDispatch} onChange={(e) => setAutoDispatch(e.target.checked)} style={{ accentColor: "#4f46e5" }} />
            <span>{isEn ? "Auto-dispatch to Personal-Agent sandbox on trigger" : "命中条件后自动派发给 Personal-Agent 启动沙箱研究"}</span>
          </label>

          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="submit"
              disabled={saving || !ownerBotId}
              style={{
                padding: "5px 14px",
                borderRadius: 999,
                border: "1px solid #059669",
                background: "#059669",
                color: "#fff",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {saving ? (isEn ? "Saving…" : "保存中…") : (isEn ? "Create Rule" : "确认创建")}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowCreate(false);
                onClearInitialSymbol?.();
              }}
              style={{ padding: "5px 12px", borderRadius: 999, border: "1px solid rgba(226, 232, 240, 0.9)", background: "#fff", color: "#475569", fontSize: 12 }}
            >
              {isEn ? "Cancel" : "取消"}
            </button>
          </div>
        </form>
      )}

      {monitors.length === 0 ? (
        <div
          style={{
            padding: 18,
            borderRadius: 12,
            border: "1px dashed rgba(203, 213, 225, 0.9)",
            textAlign: "center",
            color: "#64748b",
            fontSize: 12.5,
            display: "grid",
            gap: 10,
          }}
        >
          <span>暂无定时任务。可从下方模板快速开始，或点击右上角「+ 新建定时任务」自定义配置。</span>
          <div style={{ display: "flex", justifyContent: "center", gap: 6, flexWrap: "wrap" }}>
            {WATCH_TEMPLATES.slice(0, 4).map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => applyWatchTemplate(tpl)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 999,
                  border: "1px solid rgba(167, 243, 208, 0.95)",
                  background: "#ecfdf5",
                  color: "#047857",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                + {tpl.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        monitors.map((m) => {
          const outcome = runOutcome[m.id];
          const targetBot = bots.find((b) => b.id === (m.target_bot_id || m.bot_id)) ?? bots[0];
          const look = resolveBotAppearance(targetBot);
          return (
            <div
              key={m.id}
              style={{
                padding: 12,
                borderRadius: 12,
                border: "1px solid rgba(226, 232, 240, 0.85)",
                background: "#fff",
                boxShadow: "0 2px 12px -2px rgba(15, 23, 42, 0.05), 0 1px 3px 0 rgba(15, 23, 42, 0.03)",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                  {targetBot && (
                    <AgentAoraAvatar
                      preset={look.castId}
                      shape={look.shape}
                      color={look.color}
                      face={look.face}
                      nose={look.nose}
                      style={look.style}
                      variant={look.variant}
                      size={30}
                      halo
                      seed={targetBot.id}
                    />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#0f172a" }}>{m.name}</div>
                    <div style={{ fontSize: 11.5, color: "#64748b", display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <span>{m.symbol}</span>
                      <span>· {CONDITION_LABELS[m.condition] || m.condition}</span>
                      <span>· {m.threshold}% ({m.direction})</span>
                      <span>· {formatIntervalLabel(m.interval_minutes)}</span>
                    </div>
                  </div>
                </div>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: m.status === "active" ? "#ecfdf5" : "#fffbeb",
                    color: m.status === "active" ? "#047857" : "#b45309",
                  }}
                >
                  {m.status === "active" ? (isEn ? "Active" : "巡检中") : (isEn ? "Paused" : "已暂停")}
                </span>
              </div>

              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 11 }}>
                {m.auto_dispatch_agent && (
                  <span style={{ padding: "1px 8px", borderRadius: 999, background: "#eef2ff", color: "#4338ca", fontWeight: 600 }}>
                    命中自动派发 → {targetBot?.name || "Personal-Agent"}
                  </span>
                )}
              </div>

              {outcome && (
                <div
                  style={{
                    padding: "6px 8px",
                    borderRadius: 8,
                    background: outcome.triggered ? "#fffbeb" : "#f8fafc",
                    border: "1px solid rgba(226, 232, 240, 0.85)",
                    fontSize: 12,
                  }}
                >
                  <div>{outcome.summary}</div>
                  {outcome.taskId && (
                    <Link
                      href={`/agent?bot=${encodeURIComponent(outcome.botId || "")}&session=${encodeURIComponent(outcome.sessionId || "")}&tab=sandbox`}
                      style={{ color: "#4f46e5", fontWeight: 600, fontSize: 12, textDecoration: "none", display: "inline-block", marginTop: 4 }}
                    >
                      已自动派发沙箱任务，前往 Personal-Agent 查看 →
                    </Link>
                  )}
                </div>
              )}

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  disabled={busyId === m.id}
                  onClick={() => handleRunNow(m)}
                  style={{ padding: "4px 11px", borderRadius: 8, border: "1px solid rgba(167, 243, 208, 0.9)", background: "#ecfdf5", color: "#047857", fontSize: 11.5, fontWeight: 600 }}
                >
                  {busyId === m.id ? (isEn ? "Checking…" : "检测中…") : (isEn ? "Run Now" : "立即检测")}
                </button>
                <div style={{ position: "relative" }} data-watch-popover="true">
                  <button
                    type="button"
                    disabled={busyId === m.id}
                    aria-expanded={openMenuId === m.id}
                    onClick={() => setOpenMenuId((cur) => (cur === m.id ? null : m.id))}
                    style={{ padding: "4px 10px", borderRadius: 8, border: "1px solid rgba(226, 232, 240, 0.9)", background: "#fff", color: "#475569", fontSize: 11.5, fontWeight: 500 }}
                  >
                    {isEn ? "Manage ▾" : "管理 ▾"}
                  </button>
                  {openMenuId === m.id && (
                    <div
                      role="menu"
                      style={{
                        position: "absolute",
                        top: "calc(100% + 5px)",
                        left: 0,
                        minWidth: 148,
                        padding: 5,
                        borderRadius: 11,
                        border: "1px solid rgba(203, 213, 225, 0.9)",
                        background: "rgba(255, 255, 255, 0.98)",
                        boxShadow: "0 12px 28px rgba(15, 23, 42, 0.12)",
                        display: "grid",
                        gap: 2,
                        zIndex: 40,
                      }}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenuId(null);
                          void updateMonitor(m.id, { auto_dispatch_agent: !m.auto_dispatch_agent }).then(loadAll);
                        }}
                        style={{ padding: "6px 9px", borderRadius: 7, border: 0, background: "transparent", textAlign: "left", fontSize: 12, color: "#0f172a", cursor: "pointer" }}
                      >
                        {m.auto_dispatch_agent ? "关闭自动派单" : "开启自动派单"}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenuId(null);
                          void updateMonitor(m.id, { status: m.status === "active" ? "paused" : "active" }).then(loadAll);
                        }}
                        style={{ padding: "6px 9px", borderRadius: 7, border: 0, background: "transparent", textAlign: "left", fontSize: 12, color: "#0f172a", cursor: "pointer" }}
                      >
                        {m.status === "active" ? "暂停监控" : "恢复监控"}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenuId(null);
                          void muteMonitor(m.id, 1440).then(loadAll);
                        }}
                        style={{ padding: "6px 9px", borderRadius: 7, border: 0, background: "transparent", textAlign: "left", fontSize: 12, color: "#475569", cursor: "pointer" }}
                      >
                        静音 24 小时
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenuId(null);
                          setPendingDelete(m);
                        }}
                        style={{ padding: "6px 9px", borderRadius: 7, border: 0, background: "transparent", textAlign: "left", fontSize: 12, color: "#be123c", fontWeight: 600, cursor: "pointer" }}
                      >
                        {isEn ? "Delete rule" : "删除规则"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })
      )}

      {pendingDelete && typeof document !== "undefined" && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="watch-delete-dialog-title"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 120,
            background: "rgba(15, 23, 42, 0.42)",
            backdropFilter: "blur(4px)",
            display: "grid",
            placeItems: "center",
            padding: 16,
          }}
          onClick={() => { if (!deleting) setPendingDelete(null); }}
        >
          <div
            style={{
              width: "min(420px, 100%)",
              borderRadius: 16,
              border: "1px solid rgba(226, 232, 240, 0.95)",
              background: "#fff",
              padding: 20,
              boxShadow: "0 20px 50px rgba(15, 23, 42, 0.22)",
              display: "grid",
              gap: 12,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="watch-delete-dialog-title" style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
              {isEn ? "Delete Watch Rule?" : "确认删除定时盯盘规则？"}
            </h2>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: "#475569" }}>
              {isEn
                ? `Delete "${pendingDelete.name}" (${pendingDelete.symbol})? Automated monitoring for this rule will stop.`
                : `确定删除规则「${pendingDelete.name}」（${pendingDelete.symbol}）？删除后将立即停止自动巡检。`}
            </p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setPendingDelete(null)}
                style={{ padding: "6px 14px", borderRadius: 999, border: "1px solid rgba(203, 213, 225, 0.95)", background: "#fff", color: "#475569", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
              >
                {isEn ? "Cancel" : "取消"}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDeleteMonitor()}
                style={{ padding: "6px 14px", borderRadius: 999, border: "1px solid #be123c", background: "#be123c", color: "#fff", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
              >
                {deleting ? (isEn ? "Deleting…" : "删除中…") : (isEn ? "Confirm Delete" : "确认删除")}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {undoToast && typeof document !== "undefined" && createPortal(
        <div
          role="status"
          aria-live="polite"
          style={{
            position: "fixed",
            right: 20,
            bottom: 20,
            zIndex: 110,
            maxWidth: "min(440px, calc(100vw - 28px))",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "10px 14px",
            borderRadius: 999,
            border: "1px solid rgba(203, 213, 225, 0.95)",
            background: "rgba(15, 23, 42, 0.94)",
            color: "#f8fafc",
            fontSize: 12.5,
            fontWeight: 500,
            boxShadow: "0 12px 30px rgba(15, 23, 42, 0.25)",
          }}
        >
          <span>
            {isEn
              ? `Deleted "${undoToast.monitor.name}"`
              : `已删除规则「${undoToast.monitor.name}」`}
          </span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              disabled={undoBusy}
              onClick={() => void undoDeleteMonitor()}
              style={{
                padding: "4px 10px",
                borderRadius: 999,
                border: "1px solid #34d399",
                background: "#059669",
                color: "#fff",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {undoBusy ? (isEn ? "Restoring…" : "撤销中…") : (isEn ? "Undo" : "撤销删除")}
            </button>
            <button
              type="button"
              aria-label={isEn ? "Dismiss" : "关闭提示"}
              onClick={() => setUndoToast(null)}
              style={{
                padding: "2px 6px",
                borderRadius: 999,
                border: 0,
                background: "transparent",
                color: "#cbd5e1",
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              ×
            </button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
