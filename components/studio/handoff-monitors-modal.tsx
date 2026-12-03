"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { createMonitor, listBots, type BotProfile } from "@/lib/financial-bot/client";
import { getRolePreset } from "@/lib/aora/personas";
import { IconBell, IconCheck, IconSparkles, IconX } from "./icons";
import t from "./studio.module.css";

export type MonitorHandoffSource = {
  title: string;
  content: string;
  symbol?: string;
  format?: string;
  structured?: Record<string, unknown> | null;
};

type MonitorDraftState = {
  key: string;
  selected: boolean;
  name: string;
  symbol: string;
  condition: "price" | "announcement" | "earnings" | "report";
  threshold: number;
  direction: "up" | "down" | "both";
  interval_minutes: number;
  targetBotId: string;
  rationale: string;
  auto_dispatch_agent: boolean;
};

const CONDITION_LABELS: Record<MonitorDraftState["condition"], string> = {
  price: "价格异动",
  announcement: "公告新闻",
  earnings: "财报提醒",
  report: "每日简报",
};

function FieldHelp({ text }: { text: string }) {
  return (
    <span className={t.helpBadgeWrap}>
      <button type="button" className={t.helpBadge} aria-label={text}>
        ?
      </button>
      <span className={t.helpTip} role="tooltip">
        {text}
      </span>
    </span>
  );
}

export function HandoffMonitorsModal({
  source,
  onClose,
  onOpenSchedule,
  onCreated,
}: {
  source: MonitorHandoffSource;
  onClose: () => void;
  onOpenSchedule?: () => void;
  onCreated?: (count: number) => void;
}) {
  const [bots, setBots] = useState<BotProfile[]>([]);
  const [drafts, setDrafts] = useState<MonitorDraftState[]>([]);
  const [extractSource, setExtractSource] = useState<"llm" | "fallback" | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [createdCount, setCreatedCount] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    Promise.all([
      listBots().catch(() => ({ bots: [] as BotProfile[] })),
      fetch("/api/chat/studio/handoff-monitors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: source.title,
          content: source.content,
          symbol: source.symbol || null,
          format: source.format || null,
          structured: source.structured ?? null,
        }),
      }).then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          drafts?: Array<{
            name: string;
            symbol: string;
            condition: "price" | "announcement" | "earnings" | "report";
            threshold: number;
            direction: "up" | "down" | "both";
            interval_minutes: number;
            recommended_role?: string;
            rationale?: string;
            auto_dispatch_agent?: boolean;
          }>;
          source?: "llm" | "fallback";
          detail?: string;
        };
        if (!res.ok || !Array.isArray(data.drafts)) {
          throw new Error(data.detail || `提炼草案失败 (${res.status})`);
        }
        return data;
      }),
    ])
      .then(([botRes, handoffRes]) => {
        if (!alive) return;
        const loadedBots = botRes.bots ?? [];
        setBots(loadedBots);
        setExtractSource(handoffRes.source ?? null);
        const mapped: MonitorDraftState[] = (handoffRes.drafts ?? []).map((item, idx) => {
          const matchedBot =
            loadedBots.find((b) => b.role_preset === item.recommended_role) ??
            loadedBots.find((b) => b.role_preset === "sentinel") ??
            loadedBots[0];
          return {
            key: `draft-${idx}`,
            selected: true,
            name: item.name,
            symbol: item.symbol,
            condition: item.condition,
            threshold: Number(item.threshold) || 3,
            direction: item.direction,
            interval_minutes: Number(item.interval_minutes) || 30,
            targetBotId: matchedBot?.id ?? "",
            rationale: item.rationale ?? "",
            auto_dispatch_agent: item.auto_dispatch_agent ?? true,
          };
        });
        setDrafts(mapped);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "无法生成跟踪任务草案");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [source]);

  function updateDraft(key: string, patch: Partial<MonitorDraftState>) {
    setDrafts((cur) => cur.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const chosen = drafts.filter((d) => d.selected && d.name.trim() && d.symbol.trim());
    if (chosen.length === 0 || submitting) return;
    if (bots.length === 0) {
      setError("尚未初始化个人助手实例，无法绑定监控规则。");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      let okCount = 0;
      for (const item of chosen) {
        const ownerBotId = item.targetBotId || bots[0].id;
        await createMonitor({
          botId: ownerBotId,
          targetBotId: ownerBotId,
          name: item.name.trim(),
          symbol: item.symbol.trim().toUpperCase(),
          condition: item.condition,
          threshold: Math.max(0.1, Math.min(100, Number(item.threshold) || 3)),
          direction: item.direction,
          intervalMinutes: Math.max(5, Math.min(1440, Number(item.interval_minutes) || 30)),
          autoDispatchAgent: item.auto_dispatch_agent,
        });
        okCount += 1;
      }
      setCreatedCount(okCount);
      onCreated?.(okCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "激活监控失败，请重试");
    } finally {
      setSubmitting(false);
    }
  }

  const selectedCount = drafts.filter((d) => d.selected).length;

  return (
    <div className={t.modalOverlay} role="dialog" aria-modal="true" aria-label="提炼为持续盯盘任务">
      <div className={t.modalCard}>
        <div className={t.modalHeader}>
          <div className={t.modalBrand}>
            <span className={t.modalEmblem}>
              <IconBell size={16} />
            </span>
            <div>
              <h3>提炼为自动盯盘任务</h3>
              <p>已根据你的研究内容自动拆出关注规则，核对条件后一键开启后台提醒</p>
            </div>
          </div>
          <button type="button" className={t.ghostBtn} onClick={onClose} aria-label="关闭">
            <IconX size={16} />
          </button>
        </div>

        {loading ? (
          <div className={t.handoffLoading}>
            <IconSparkles size={15} />
            <span>正在从研究结论中拆解关键阈值、公告监听与财报窗口…</span>
          </div>
        ) : createdCount !== null ? (
          <div className={t.successBanner}>
            <div>
              <strong><IconCheck size={14} /> 已成功激活 {createdCount} 条持续盯盘任务</strong>
              <p style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.55 }}>
                达到提醒条件后会自动通知你，并与个人笔记里的既有观点核对；开启自动复核的规则还会让 AI 在后台自动查明原因并出图。
              </p>
            </div>
            <div className={t.modalFooter}>
              <button type="button" className={t.outlineBtn} onClick={onClose}>留在当前页</button>
              {onOpenSchedule ? (
                <button
                  type="button"
                  className={t.primaryBtn}
                  onClick={() => {
                    onClose();
                    onOpenSchedule();
                  }}
                >
                  前往定时任务中心 →
                </button>
              ) : (
                <Link href="/chat?tab=schedule" className={t.primaryBtn} style={{ textDecoration: "none" }}>
                  前往定时任务中心 →
                </Link>
              )}
            </div>
          </div>
        ) : (
          <form className={t.modalForm} onSubmit={handleSubmit}>
            {error && <p className={t.notice} role="alert">{error}</p>}

            {extractSource && (
              <div className={t.aiSuggestBanner}>
                <span className={t.aiSuggestTag}>
                  <IconSparkles size={11} /> {extractSource === "llm" ? "AI 规划拆解" : "规则兜底拆解"}
                </span>
                <span>请核对标的代码、阈值与派发角色，可勾选一条或多条一并激活。</span>
              </div>
            )}

            <div className={t.handoffList}>
              {drafts.map((draft) => (
                <div key={draft.key} className={t.handoffCard} data-selected={draft.selected ? "true" : undefined}>
                  <div className={t.handoffCardHead}>
                    <label className={t.handoffCheckLabel}>
                      <input
                        type="checkbox"
                        checked={draft.selected}
                        onChange={(e) => updateDraft(draft.key, { selected: e.target.checked })}
                      />
                      <strong>{draft.name || "未命名规则"}</strong>
                    </label>
                    <span className={t.unitPill}>{CONDITION_LABELS[draft.condition] ?? draft.condition}</span>
                  </div>

                  {draft.rationale && <p className={t.handoffRationale}>{draft.rationale}</p>}

                  <div className={t.handoffGrid}>
                    <div className={t.field}>
                      <label>任务名称</label>
                      <input
                        value={draft.name}
                        onChange={(e) => updateDraft(draft.key, { name: e.target.value })}
                        required={draft.selected}
                      />
                    </div>
                    <div className={t.field}>
                      <label>标的代码</label>
                      <input
                        value={draft.symbol}
                        onChange={(e) => updateDraft(draft.key, { symbol: e.target.value })}
                        required={draft.selected}
                      />
                    </div>
                  </div>

                  <div className={t.handoffGrid3}>
                    <div className={t.field}>
                      <label className={t.fieldLabelRow}>
                        <span>监控维度</span>
                        <FieldHelp text="决定关注哪种变化：涨跌幅、公司公告、财报窗口或每日汇总。" />
                      </label>
                      <select
                        value={draft.condition}
                        onChange={(e) => updateDraft(draft.key, { condition: e.target.value as MonitorDraftState["condition"] })}
                      >
                        <option value="price">价格涨跌幅 (%)</option>
                        <option value="announcement">公告/新闻事件</option>
                        <option value="earnings">财报窗口 (天)</option>
                        <option value="report">自选日报</option>
                      </select>
                    </div>
                    <div className={t.field}>
                      <label className={t.fieldLabelRow}>
                        <span>{draft.condition === "earnings" ? "提前提醒天数" : "涨跌提醒阈值 (%)"}</span>
                        <FieldHelp
                          text={
                            draft.condition === "earnings"
                              ? "提前几天开始提醒（如填 7 表示财报发布前 7 天提醒）。"
                              : "股价涨跌超过多少百分比时发提醒（如填 3 表示涨跌 ±3%，常用 2%–5%）。"
                          }
                        />
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0.1"
                        max="100"
                        value={draft.threshold}
                        onChange={(e) => updateDraft(draft.key, { threshold: Number(e.target.value) })}
                      />
                      <span className={t.fieldHint}>
                        {draft.condition === "earnings" ? "例：填 7 表示提前 7 天" : "例：填 3 表示涨跌 ±3%"}
                      </span>
                    </div>
                    <div className={t.field}>
                      <label className={t.fieldLabelRow}>
                        <span>检查频率 (分钟)</span>
                        <FieldHelp text="系统每隔多少分钟自动查一次行情或公告。30 分 = 每半小时检查一次，范围 5–1440 分。" />
                      </label>
                      <input
                        type="number"
                        min="5"
                        max="1440"
                        value={draft.interval_minutes}
                        onChange={(e) => updateDraft(draft.key, { interval_minutes: Number(e.target.value) })}
                      />
                      <span className={t.fieldHint}>30 分 = 每半小时一次</span>
                    </div>
                  </div>

                  <div className={t.handoffGrid}>
                    <div className={t.field}>
                      <label className={t.fieldLabelRow}>
                        <span>负责自动复核的 AI 助手</span>
                        <FieldHelp text="达到提醒条件时，指派哪位 AI 助手帮你核实原因并总结变化。" />
                      </label>
                      <select
                        value={draft.targetBotId}
                        onChange={(e) => updateDraft(draft.key, { targetBotId: e.target.value })}
                      >
                        {bots.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} · {getRolePreset(b.role_preset).name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <label className={t.checkRow} style={{ alignSelf: "end", paddingBottom: 8 }}>
                      <input
                        type="checkbox"
                        checked={draft.auto_dispatch_agent}
                        onChange={(e) => updateDraft(draft.key, { auto_dispatch_agent: e.target.checked })}
                      />
                      <span>触发后让 AI 自动在后台复核出图</span>
                      <FieldHelp text="勾选后，一旦触发提醒会在独立安全环境自动查数画图，不访问你的本地电脑也不额外计费。" />
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <div className={t.modalFooter}>
              <button type="button" className={t.outlineBtn} onClick={onClose}>取消</button>
              <button type="submit" className={t.primaryBtn} disabled={submitting || selectedCount === 0}>
                {submitting ? "激活中…" : `批量激活 ${selectedCount} 条监控`}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
