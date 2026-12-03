"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArtifactBody,
  FormatIcon,
  isStudioAiFormat,
  isValidStudioPayload,
  ReadoutPlayer,
  STUDIO_FORMATS,
  studioArtifactToMarkdown,
  type OnOpenStudioCitation,
  type StudioAiFormat,
  type StudioCitationItem,
  type StudioFormatId,
} from "./artifact-renderer";
import type { KnowledgeSeedDraft } from "./save-knowledge-modal";
import { HandoffMonitorsModal, type MonitorHandoffSource } from "./handoff-monitors-modal";
import { tableContentToCsv, type TableArtifactContent } from "./peer-table-view";
import { buildTimestampedFilename, triggerTextDownload } from "@/lib/browser-download";
import { IconBell, IconBookmark, IconCheck, IconChevronDown, IconChevronRight, IconDownload, IconRefresh, IconX } from "./icons";
import t from "./studio.module.css";

export type ChatStudioTurnInput = {
  id: string;
  question: string;
  answer: string;
  symbol?: string;
  citations: StudioCitationItem[];
};

export type StoredStudioArtifact = {
  id: string;
  turnId: string;
  format: StudioAiFormat;
  title: string;
  content: Record<string, unknown>;
  createdAt: string;
};

const STUDIO_CACHE_KEY = "findesk:chat:studio:v1";

const DEMO_ARTIFACTS: Partial<Record<StudioAiFormat, Record<string, unknown>>> = {
  brief: {
    verdict: "腾讯控股（00700.HK）演示快照（截至 2026-11-26）PE（TTM）为 11.23 倍、PB 2.16 倍，RSI 为 27.9 进入短线超卖区，仍位于 MA20 与 MA60 下方。[1][2]",
    catalysts: ["需核对最近四个季度归母净利润与视频号/AI 业务贡献 [3]"],
    risks: ["技术面处于中短期均线下方，企稳信号尚未确认 [2]"],
    key_metrics: [
      { label: "样本报价 (2026-11-26)", value: "341.00 HKD", citation: 1 },
      { label: "PE (TTM)", value: "11.23x", citation: 1 },
      { label: "RSI", value: "27.9", citation: 2 },
    ],
    gaps: ["缺少近五年历史 PE 分位与分部营收原始披露"],
  },
  map: {
    root: "腾讯控股估值核验脉络",
    branches: [
      {
        name: "估值与报价快照",
        tag: "11.23x PE",
        citation: 1,
        children: [
          { label: "样本报价 341.00 HKD", detail: "演示快照 · 2026-11-26", citation: 1 },
          { label: "缺失历史 PE 分位序列", detail: "需补全 5 年历史倍数对比", citation: 1 },
        ],
      },
      {
        name: "技术面状态",
        tag: "超卖待企稳",
        citation: 2,
        children: [
          { label: "RSI 27.9 进入超卖区", citation: 2 },
          { label: "股价低于 MA20 与 MA60", detail: "需观察放量站回均线", citation: 2 },
        ],
      },
    ],
  },
  infographic: {
    headline: "腾讯控股演示指标概览（快照 2026-11-26）",
    kpis: [
      { label: "样本报价 (2026-11-26)", value: "341.00 HKD", tone: "neutral", citation: 1 },
      { label: "PE (TTM)", value: "11.23x", tone: "neutral", citation: 1 },
      { label: "RSI (14)", value: "27.9", delta: "短线超卖", tone: "down", citation: 2 },
    ],
    groups: [],
    caveat: "演示快照（2026-11-26）未包含可同口径对比的多期财报序列，请以实时研究为准。",
  },
  table: {
    title: "腾讯控股演示估值与技术指标对比",
    columns: [
      { key: "metric", label: "指标维度", align: "left" },
      { key: "current", label: "演示快照 (2026-11-26)", align: "right" },
      { key: "note", label: "观察重点", align: "left" },
    ],
    rows: [
      { metric: "现价 (HKD)", current: "341.00", note: "仍处于 MA20/MA60 下方 [2]" },
      { metric: "PE (TTM)", current: "11.23x", note: "需补全 5 年历史分位 [1]" },
      { metric: "RSI (14)", current: "27.9", note: "进入超卖区待企稳 [2]" },
    ],
    footnote: "演示快照 · 2026-11-26，仅作结构化表格交互与 CSV 导出演示。",
  },
};

export function ChatStudioPanel({
  demo,
  turns,
  selectedTurnId,
  onSelectTurnId,
  onOpenCitation,
  onSaveToKnowledge,
  onOpenSchedule,
}: {
  demo: boolean;
  turns: ChatStudioTurnInput[];
  selectedTurnId?: string;
  onSelectTurnId?: (turnId: string) => void;
  onOpenCitation?: OnOpenStudioCitation;
  onSaveToKnowledge: (draft: KnowledgeSeedDraft) => void;
  onOpenSchedule?: () => void;
}) {
  const [artifacts, setArtifacts] = useState<StoredStudioArtifact[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [readoutTurnId, setReadoutTurnId] = useState<string>();
  const [generating, setGenerating] = useState<StudioAiFormat>();
  const [notice, setNotice] = useState("");
  const [exportToast, setExportToast] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [customInstructions, setCustomInstructions] = useState("");
  const [handoffSource, setHandoffSource] = useState<MonitorHandoffSource | null>(null);
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STUDIO_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredStudioArtifact[];
        if (Array.isArray(parsed)) setArtifacts(parsed.slice(0, 40));
      }
    } catch {
      /* ignore */
    }
  }, []);

  function persist(next: StoredStudioArtifact[]) {
    setArtifacts(next);
    try {
      localStorage.setItem(STUDIO_CACHE_KEY, JSON.stringify(next.slice(0, 40)));
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    if (!exportToast) return;
    const timer = window.setTimeout(() => setExportToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [exportToast]);

  const orderedTurns = useMemo(() => [...turns].reverse(), [turns]);
  const selected = orderedTurns.find((item) => item.id === selectedTurnId) ?? orderedTurns[0];
  const current = artifacts.find((item) => item.id === activeId);
  const currentTurn = current ? orderedTurns.find((item) => item.id === current.turnId) : undefined;

  async function runGenerate(turn: ChatStudioTurnInput, format: StudioAiFormat, force = false) {
    if (generating) return;
    if (!force) {
      const existing = artifacts.find((a) => a.turnId === turn.id && a.format === format && isValidStudioPayload(format, a.content));
      if (existing) {
        setActiveId(existing.id);
        return;
      }
    }

    const fmtLabel = STUDIO_FORMATS.find((f) => f.id === format)?.label ?? format;
    if (demo) {
      const fixture = DEMO_ARTIFACTS[format];
      if (!fixture) {
        setNotice(`演示模式下暂内置「研究简报」「思维导图」「信息图」样本；完整 8 种格式请在实时模式下生成。`);
        return;
      }
      const saved: StoredStudioArtifact = {
        id: `demo-${turn.id}-${format}`,
        turnId: turn.id,
        format,
        title: `${fmtLabel} · ${turn.question.slice(0, 32)}`,
        content: fixture,
        createdAt: new Date().toISOString(),
      };
      persist([saved, ...artifacts.filter((x) => !(x.turnId === turn.id && x.format === format))]);
      setActiveId(saved.id);
      setNotice("");
      return;
    }

    setGenerating(format);
    setNotice("");
    try {
      const res = await fetch("/api/chat/studio/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: turn.question,
          answer: turn.answer,
          format,
          citations: turn.citations,
          instructions: customInstructions.trim(),
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        artifact?: { id: string; format: StudioAiFormat; title: string; content: Record<string, unknown>; created_at: string };
        detail?: string;
      };
      if (!res.ok || !payload.artifact) {
        throw new Error(payload.detail || `生成失败 (${res.status})`);
      }
      const saved: StoredStudioArtifact = {
        id: payload.artifact.id,
        turnId: turn.id,
        format: payload.artifact.format,
        title: payload.artifact.title,
        content: payload.artifact.content,
        createdAt: payload.artifact.created_at,
      };
      persist([saved, ...artifacts.filter((x) => !(x.turnId === turn.id && x.format === format))]);
      setActiveId(saved.id);
    } catch (err) {
      setNotice(`${fmtLabel}生成失败：${err instanceof Error ? err.message : "请重试"}`);
    } finally {
      setGenerating(undefined);
    }
  }

  function handleFormatClick(fmt: StudioFormatId) {
    if (!selected) return;
    if (fmt === "readout") {
      setActiveId(undefined);
      setReadoutTurnId(selected.id);
      return;
    }
    void runGenerate(selected, fmt, false);
  }

  function downloadMd(item: StoredStudioArtifact, turn: ChatStudioTurnInput | undefined) {
    const label = STUDIO_FORMATS.find((f) => f.id === item.format)?.label ?? item.format;
    try {
      const text = studioArtifactToMarkdown(
        turn?.question ?? item.title,
        item.format,
        label,
        item.content,
        turn?.answer ?? "",
        turn?.citations ?? [],
      );
      const filename = buildTimestampedFilename(`findesk-${label}`, "md");
      const saved = triggerTextDownload(text, "text/markdown;charset=utf-8", filename);
      setExportToast({ tone: "success", text: `已导出 ${label}：${saved}` });
    } catch (err) {
      setExportToast({
        tone: "error",
        text: `导出 Markdown 失败：${err instanceof Error ? err.message : "请重试"}`,
      });
    }
  }

  function downloadCsv(item: StoredStudioArtifact) {
    if (item.format !== "table" || !isValidStudioPayload("table", item.content)) {
      setExportToast({ tone: "error", text: "当前对比表格数据不完整，无法导出 CSV" });
      return;
    }
    try {
      const csv = tableContentToCsv(item.content as unknown as TableArtifactContent);
      const filename = buildTimestampedFilename("findesk-对比表格", "csv");
      const saved = triggerTextDownload(csv, "text/csv;charset=utf-8", filename);
      setExportToast({ tone: "success", text: `已导出 CSV：${saved}` });
    } catch (err) {
      setExportToast({
        tone: "error",
        text: `导出 CSV 失败：${err instanceof Error ? err.message : "请重试"}`,
      });
    }
  }

  function downloadJson(item: StoredStudioArtifact) {
    const label = STUDIO_FORMATS.find((f) => f.id === item.format)?.label ?? item.format;
    try {
      const jsonText = JSON.stringify(item.content, null, 2);
      const filename = buildTimestampedFilename(`findesk-${label}`, "json");
      const saved = triggerTextDownload(jsonText, "application/json;charset=utf-8", filename);
      setExportToast({ tone: "success", text: `已导出 JSON：${saved}` });
    } catch (err) {
      setExportToast({
        tone: "error",
        text: `导出 JSON 失败：${err instanceof Error ? err.message : "请重试"}`,
      });
    }
  }

  const renderExportToast = () =>
    exportToast && typeof document !== "undefined"
      ? createPortal(
          <div className={t.exportToast} data-tone={exportToast.tone} role="status" aria-live="polite">
            <span className={t.exportToastText}>
              {exportToast.tone === "success" && <IconCheck size={14} />}
              <span>{exportToast.text}</span>
            </span>
            <button
              type="button"
              className={t.exportToastClose}
              aria-label="关闭导出提示"
              onClick={() => setExportToast(null)}
            >
              <IconX size={12} />
            </button>
          </div>,
          document.body,
        )
      : null;

  const readoutTurn = readoutTurnId ? orderedTurns.find((item) => item.id === readoutTurnId) : undefined;
  if (readoutTurn) {
    return <ReadoutPlayer question={readoutTurn.question} answer={readoutTurn.answer} onClose={() => setReadoutTurnId(undefined)} />;
  }

  if (current && isStudioAiFormat(current.format)) {
    const label = STUDIO_FORMATS.find((f) => f.id === current.format)?.label ?? current.format;
    const mdText = studioArtifactToMarkdown(
      currentTurn?.question ?? current.title,
      current.format,
      label,
      current.content,
      currentTurn?.answer ?? "",
      currentTurn?.citations ?? [],
    );
    return (
      <div className={t.studio}>
        <div className={t.actions}>
          <button type="button" className={t.ghostBtn} onClick={() => setActiveId(undefined)}>← 返回工坊</button>
          <div className={t.detailActions}>
            <button
              type="button"
              className={t.outlineBtn}
              title="保存到 Personal-Agent 个人笔记库，后续研究可随时引用"
              onClick={() =>
                onSaveToKnowledge({
                  title: current.title,
                  kind: `studio_${current.format}` as KnowledgeSeedDraft["kind"],
                  content: mdText,
                  summary: `${label}：${currentTurn?.question ?? current.title}`,
                  symbol: currentTurn?.symbol,
                  tags: ["Studio", label],
                  structured: current.content,
                  source_refs: (currentTurn?.citations ?? []).map((c) => ({ ...c })),
                })
              }
            >
              <IconBookmark size={12} /> 保存到我的笔记
            </button>
            <button
              type="button"
              className={t.outlineBtn}
              onClick={() =>
                setHandoffSource({
                  title: current.title,
                  content: mdText,
                  symbol: currentTurn?.symbol,
                  format: current.format,
                  structured: current.content,
                })
              }
            >
              <IconBell size={12} /> 提炼为盯盘任务
            </button>
            <button type="button" className={t.ghostBtn} onClick={() => downloadMd(current, currentTurn)}>
              <IconDownload size={13} /> 导出 MD
            </button>
            {current.format === "table" && (
              <button type="button" className={t.ghostBtn} onClick={() => downloadCsv(current)}>
                <IconDownload size={13} /> 导出 CSV
              </button>
            )}
            {(current.format === "map" || current.format === "table" || current.format === "cards" || current.format === "quiz") && (
              <button type="button" className={t.ghostBtn} onClick={() => downloadJson(current)}>
                <IconDownload size={13} /> JSON
              </button>
            )}
            {currentTurn && (
              <button
                type="button"
                className={t.ghostBtn}
                disabled={Boolean(generating)}
                onClick={() => void runGenerate(currentTurn, current.format, true)}
              >
                <IconRefresh size={13} /> {generating === current.format ? "重新生成中…" : "重新生成"}
              </button>
            )}
          </div>
        </div>
        {notice && <p className={t.notice} role="status">{notice}</p>}
        <div className={t.detailHead}>
          <span className={t.detailFormatTag}><FormatIcon format={current.format} /> {label}</span>
          <h3>{current.title}</h3>
        </div>
        {currentTurn && <p className={t.question}>问：{currentTurn.question}</p>}
        <ArtifactBody
          format={current.format}
          content={current.content}
          citations={currentTurn?.citations ?? []}
          onOpenCitation={onOpenCitation}
        />
        {handoffSource && (
          <HandoffMonitorsModal
            source={handoffSource}
            onClose={() => setHandoffSource(null)}
            onOpenSchedule={onOpenSchedule}
          />
        )}
        {renderExportToast()}
      </div>
    );
  }

  const recommendedFormats = STUDIO_FORMATS.filter((f) => f.group === "recommended");
  const extraFormats = STUDIO_FORMATS.filter((f) => f.group !== "recommended");
  const turnArtifacts = selected ? artifacts.filter((a) => a.turnId === selected.id) : [];
  const hasMoreGenerated = extraFormats.some((f) => turnArtifacts.some((a) => a.format === f.id));

  const renderCard = (fmt: typeof STUDIO_FORMATS[number]) => {
    const existing = selected && isStudioAiFormat(fmt.id)
      ? artifacts.find((a) => a.turnId === selected.id && a.format === fmt.id && isValidStudioPayload(fmt.id, a.content))
      : undefined;
    const isGen = generating === fmt.id;
    return (
      <button
        key={fmt.id}
        type="button"
        className={t.formatCard}
        data-tone={fmt.tone}
        data-done={existing ? "true" : undefined}
        disabled={!selected || (Boolean(generating) && fmt.id !== "readout")}
        onClick={() => handleFormatClick(fmt.id)}
      >
        <div className={t.formatHead}>
          <span className={t.formatTitle}>
            <span className={t.formatIcon}><FormatIcon format={fmt.id} /></span>
            <strong>{fmt.label}</strong>
          </span>
          {(isGen || existing) ? (
            <span className={t.formatBadge}>{isGen ? "生成中" : "可查看"}</span>
          ) : fmt.recommended ? (
            <span className={t.recBadge}>推荐</span>
          ) : null}
        </div>
        <small>{fmt.description}</small>
      </button>
    );
  };

  return (
    <div className={t.studio}>
      <div className={t.topBar}>
        <span className={t.topHint}>选一种常用产出格式，把刚才的问答整理成可直接分享、导出或盯盘的成果</span>
      </div>

      {notice && <p className={t.notice} role="status">{notice}</p>}

      {orderedTurns.length > 0 ? (
        <>
          <div className={t.turnPickerCard}>
            <label className={t.turnPicker}>
              <div className={t.turnPickerHeader}>
                <span className={t.turnPickerLabel}>基于哪轮回答生成</span>
                <div className={t.turnPickerBadges}>
                  <span className={t.turnActiveBadge}>
                    当前选中 · 第 {Math.max(1, orderedTurns.findIndex((x) => x.id === selected?.id) + 1)}/{orderedTurns.length} 轮
                  </span>
                  {selected?.symbol && (
                    <span className={t.turnSymbolBadge}>{selected.symbol}</span>
                  )}
                </div>
              </div>
              <div className={t.selectWrap}>
                <select
                  value={selected?.id ?? ""}
                  onChange={(e) => onSelectTurnId?.(e.target.value)}
                >
                  {orderedTurns.map((turn, idx) => (
                    <option key={turn.id} value={turn.id}>
                      #{idx + 1}{turn.symbol ? ` [${turn.symbol}]` : ""} · {turn.question}
                    </option>
                  ))}
                </select>
                <IconChevronDown size={14} className={t.selectArrow} />
              </div>
            </label>
            {selected?.answer && (
              <p className={t.turnAnswerPreview}>
                {selected.answer.replace(/[#*`>\n]+/g, " ").trim().slice(0, 140)}
              </p>
            )}
          </div>
          {!demo && (
            <label className={t.turnPicker}>
              <span className={t.turnPickerLabel}>补充你的关注重点（可选）</span>
              <input
                className={t.instructionsInput}
                value={customInstructions}
                maxLength={200}
                onChange={(e) => setCustomInstructions(e.target.value)}
                placeholder="如：重点对比毛利率、资本开支与回购强度"
              />
            </label>
          )}
        </>
      ) : (
        <p className={t.muted}>先在左侧完成一轮提问，即可在此一键生成研究简报、对比表格、思维导图或汇报提纲。</p>
      )}

      <div className={t.formatGroup}>
        <div className={t.groupLabel}>常用推荐 · 快速提炼成果</div>
        <div className={t.formats}>{recommendedFormats.map(renderCard)}</div>
      </div>

      <div className={t.formatGroup}>
        <button
          type="button"
          className={t.moreToggleBtn}
          aria-expanded={moreToolsOpen || hasMoreGenerated}
          onClick={() => setMoreToolsOpen((v) => !v)}
        >
          <span>更多加工格式（演示大纲 / 深度备忘录 / 信息图 / 复习卡片等 {extraFormats.length} 种）</span>
          <IconChevronDown
            size={14}
            style={{
              transform: moreToolsOpen || hasMoreGenerated ? "rotate(180deg)" : undefined,
              transition: "transform 0.16s ease",
            }}
          />
        </button>
        {(moreToolsOpen || hasMoreGenerated) && (
          <div className={t.formats}>{extraFormats.map(renderCard)}</div>
        )}
      </div>

      {turnArtifacts.length > 0 && (
        <section className={t.saved}>
          <div className={t.savedHead}>
            <h3>本轮已生成产物</h3>
            <span className={t.countBadge}>{turnArtifacts.length}</span>
          </div>
          {turnArtifacts.map((item) => {
            const label = STUDIO_FORMATS.find((f) => f.id === item.format)?.label ?? item.format;
            return (
              <button key={item.id} type="button" className={t.savedItem} onClick={() => setActiveId(item.id)}>
                <span className={t.formatIcon}><FormatIcon format={item.format} /></span>
                <div className={t.savedMeta}>
                  <strong>{label}</strong>
                  <small>{item.title}</small>
                </div>
                <IconChevronRight size={13} className={t.savedArrow} />
              </button>
            );
          })}
        </section>
      )}
      {renderExportToast()}
    </div>
  );
}
