"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { MindMapFlow } from "./mindmap-flow";
import { PeerTableView, type TableArtifactContent } from "./peer-table-view";
import { VisualInfographicPoster } from "./visual-infographic";
import {
  getSharedSingleCitation,
  normalizeCitationNumbers,
  normalizeStudioInlineCitations,
} from "../../lib/studio-citations";
import {
  IconBarChart,
  IconCheck,
  IconChevronDown,
  IconFileText,
  IconHelpCircle,
  IconLayers,
  IconNetwork,
  IconPause,
  IconPen,
  IconPlay,
  IconPresentation,
  IconShieldCheck,
  IconSparkles,
  IconStop,
  IconTable,
} from "./icons";
import t from "./studio.module.css";

export type StudioCitationItem = {
  n: number;
  title: string;
  locator?: string;
  quote?: string;
  url?: string | null;
};

export type StudioFormatId =
  | "brief"
  | "outline"
  | "report"
  | "map"
  | "table"
  | "infographic"
  | "slides"
  | "cards"
  | "quiz"
  | "readout";

export type StudioAiFormat = Exclude<StudioFormatId, "readout">;

export const STUDIO_FORMATS = [
  { id: "brief", label: "研究简报", description: "1 分钟看懂结论、利好与风险", group: "recommended", tone: "sage", recommended: true },
  { id: "table", label: "对比表格", description: "整理关键指标，支持排序与导出", group: "recommended", tone: "warm", recommended: true },
  { id: "map", label: "思维导图", description: "一张图理清公司逻辑与重点", group: "recommended", tone: "sage", recommended: true },
  { id: "outline", label: "证据核验", description: "逐条核对出处，标出缺口", group: "deep", tone: "sage", recommended: false },
  { id: "report", label: "深度报告", description: "结构完整的长篇研究报告", group: "deep", tone: "warm", recommended: false },
  { id: "infographic", label: "信息图", description: "提炼核心数字生成可视化看板", group: "deep", tone: "warm", recommended: false },
  { id: "slides", label: "演示提纲", description: "拆成可汇报的 PPT 要点大纲", group: "deep", tone: "sage", recommended: false },
  { id: "cards", label: "复习卡片", description: "翻面卡片，记忆关键数据与逻辑", group: "more", tone: "sage", recommended: false },
  { id: "quiz", label: "数字测验", description: "几道选择题，自测关键数据记忆", group: "more", tone: "warm", recommended: false },
  { id: "readout", label: "朗读回答", description: "语音朗读全文，通勤时收听", group: "more", tone: "sage", recommended: false },
] as const;

export type BriefContent = {
  verdict: string;
  catalysts?: string[];
  risks?: string[];
  key_metrics?: { label: string; value: string; citation?: number | null }[];
  gaps?: string[];
};

export type OutlineContent = {
  claims: { claim: string; status: "multi" | "single" | "gap"; citations?: number[]; note?: string }[];
};

export type ReportContent = {
  summary: string;
  sections: { heading: string; body: string }[];
  findings?: string[];
  conclusion?: string;
};

export type MapContent = {
  root: string;
  branches: {
    name: string;
    tag?: string;
    citation?: number | null;
    children: { label: string; detail?: string; citation?: number | null }[];
  }[];
};

export type InfographicContent = {
  headline: string;
  kpis?: { label: string; value: string; delta?: string; tone?: "up" | "down" | "neutral"; citation?: number | null }[];
  groups?: {
    title: string;
    unit?: string;
    items: { label: string; value: number; display?: string; citation?: number | null }[];
  }[];
  caveat?: string;
};

export type SlidesContent = {
  deck_title?: string;
  slides: {
    title: string;
    takeaway?: string;
    bullets?: string[];
    speaker_note?: string;
    citations?: number[];
  }[];
};

export type CardsContent = {
  cards: { front: string; back: string; evidence?: string; citation?: number | null }[];
};

export type QuizContent = {
  questions: {
    question: string;
    options: string[];
    answer_index: number;
    explanation?: string;
    citation?: number | null;
  }[];
};

export type TableContent = TableArtifactContent;

export type OnOpenStudioCitation = (n: number) => void;

const AI_FORMAT_SET = new Set<string>(["brief", "outline", "report", "map", "table", "infographic", "slides", "cards", "quiz"]);

export function isStudioAiFormat(format: string): format is StudioAiFormat {
  return AI_FORMAT_SET.has(format);
}

export function isValidStudioPayload(format: string, content: unknown): boolean {
  if (!content || typeof content !== "object") return false;
  const c = content as Record<string, unknown>;
  switch (format) {
    case "brief":
      return typeof c.verdict === "string" && c.verdict.trim().length > 0;
    case "outline":
      return Array.isArray(c.claims) && c.claims.length > 0;
    case "report":
      return typeof c.summary === "string" && Array.isArray(c.sections) && c.sections.length > 0;
    case "map":
      return typeof c.root === "string" && Array.isArray(c.branches) && c.branches.length > 0;
    case "infographic":
      return typeof c.headline === "string" && c.headline.trim().length > 0;
    case "slides":
      return Array.isArray(c.slides) && c.slides.length > 0;
    case "cards":
      return Array.isArray(c.cards) && c.cards.length > 0;
    case "quiz":
      return Array.isArray(c.questions) && c.questions.length > 0;
    case "table":
      return Array.isArray(c.columns) && c.columns.length >= 2 && Array.isArray(c.rows) && c.rows.length > 0;
    default:
      return false;
  }
}

export function FormatIcon({ format }: { format: string }) {
  switch (format) {
    case "brief": return <IconFileText size={14} />;
    case "outline": return <IconShieldCheck size={14} />;
    case "map": return <IconNetwork size={14} />;
    case "table": return <IconTable size={14} />;
    case "report": return <IconSparkles size={14} />;
    case "infographic": return <IconBarChart size={14} />;
    case "cards": return <IconLayers size={14} />;
    case "quiz": return <IconHelpCircle size={14} />;
    case "slides": return <IconPresentation size={14} />;
    default: return <IconPen size={14} />;
  }
}

export function studioArtifactToMarkdown(
  question: string,
  format: StudioAiFormat,
  label: string,
  content: Record<string, unknown> | undefined,
  fallbackAnswer = "",
  citations: StudioCitationItem[] = [],
): string {
  const norm = (value: unknown) => normalizeStudioInlineCitations(String(value ?? ""));
  const parts: string[] = [`# ${label} · ${question}`];
  if (format === "brief" && isValidStudioPayload("brief", content)) {
    const b = content as unknown as BriefContent;
    parts.push(`## 核心判断\n\n${norm(b.verdict)}`);
    if (b.key_metrics?.length) parts.push(`## 关键指标\n\n${b.key_metrics.map((m) => `- **${m.label}**：${norm(m.value)}`).join("\n")}`);
    if (b.catalysts?.length) parts.push(`## 利好催化\n\n${b.catalysts.map((x) => `- ${norm(x)}`).join("\n")}`);
    if (b.risks?.length) parts.push(`## 风险与分歧\n\n${b.risks.map((x) => `- ${norm(x)}`).join("\n")}`);
    if (b.gaps?.length) parts.push(`## 待核查缺口\n\n${b.gaps.map((x) => `- ${norm(x)}`).join("\n")}`);
  } else if (format === "report" && isValidStudioPayload("report", content)) {
    const r = content as unknown as ReportContent;
    parts.push(`## 执行摘要\n\n${norm(r.summary)}`);
    for (const sec of r.sections) parts.push(`## ${norm(sec.heading)}\n\n${norm(sec.body)}`);
    if (r.findings?.length) parts.push(`## 核心要点\n\n${r.findings.map((x) => `- ${norm(x)}`).join("\n")}`);
    if (r.conclusion) parts.push(`## 研究结论\n\n${norm(r.conclusion)}`);
  } else if (format === "outline" && isValidStudioPayload("outline", content)) {
    const o = content as unknown as OutlineContent;
    parts.push(
      o.claims
        .map((c) => {
          const cites = normalizeCitationNumbers(c.citations).map((n) => `[${n}]`).join("");
          return `- [${c.status}] ${norm(c.claim)}${cites ? ` ${cites}` : ""}${c.note ? `（${norm(c.note)}）` : ""}`;
        })
        .join("\n"),
    );
  } else if (format === "map" && isValidStudioPayload("map", content)) {
    const m = content as unknown as MapContent;
    parts.push(`## ${norm(m.root)}\n\n` + m.branches.map((b) => `### ${norm(b.name)}\n` + b.children.map((ch) => `- **${norm(ch.label)}**${ch.detail ? `：${norm(ch.detail)}` : ""}`).join("\n")).join("\n\n"));
  } else if (format === "infographic" && isValidStudioPayload("infographic", content)) {
    const inf = content as unknown as InfographicContent;
    parts.push(`## ${norm(inf.headline)}`);
    if (inf.kpis?.length) parts.push(inf.kpis.map((k) => `- **${k.label}**：${k.value}${k.delta ? ` (${k.delta})` : ""}`).join("\n"));
    for (const g of inf.groups ?? []) parts.push(`### ${g.title}\n` + g.items.map((it) => `- ${it.label}：${it.display ?? it.value}`).join("\n"));
    if (inf.caveat) parts.push(`> 口径说明：${norm(inf.caveat)}`);
  } else if (format === "slides" && isValidStudioPayload("slides", content)) {
    const sl = content as unknown as SlidesContent;
    parts.push(sl.slides.map((item, i) => {
      const cites = normalizeCitationNumbers(item.citations).map((n) => `[${n}]`).join("");
      return `## Slide ${i + 1}：${norm(item.title)}${cites ? ` ${cites}` : ""}\n${item.takeaway ? `**${norm(item.takeaway)}**\n` : ""}${(item.bullets ?? []).map((b) => `- ${norm(b)}`).join("\n")}`;
    }).join("\n\n"));
  } else if (format === "table" && isValidStudioPayload("table", content)) {
    const tb = content as unknown as TableContent;
    const escapeMdCell = (val: unknown) =>
      (val == null || val === "" ? "—" : norm(val))
        .replace(/\r?\n/g, "<br/>")
        .replace(/\|/g, "\\|");
    const header = `| ${tb.columns.map((c) => escapeMdCell(c.label)).join(" | ")} |`;
    const sep = `| ${tb.columns.map((c) => (c.align === "right" ? "---:" : "---")).join(" | ")} |`;
    const rows = tb.rows
      .map((r) => `| ${tb.columns.map((c) => escapeMdCell(r?.[c.key])).join(" | ")} |`)
      .join("\n");
    parts.push(`## ${norm(tb.title || label)}\n\n${header}\n${sep}\n${rows}${tb.footnote ? `\n\n> 口径说明：${norm(tb.footnote)}` : ""}`);
  } else if (fallbackAnswer) {
    parts.push(norm(fallbackAnswer));
  } else if (content) {
    parts.push("```json\n" + JSON.stringify(content, null, 2) + "\n```");
  }
  if (citations.length > 0) {
    parts.push(`## 引文出处\n\n` + citations.map((c) => `- [${c.n}] ${c.title}${c.url ? ` (${c.url})` : ""}`).join("\n"));
  }
  return parts.join("\n\n");
}

function CitationChip({
  n,
  citations,
  onOpenCitation,
}: {
  n?: number | null;
  citations: StudioCitationItem[];
  onOpenCitation?: OnOpenStudioCitation;
}) {
  if (!n) return null;
  const target = citations.find((c) => c.n === n);
  if (!target && !onOpenCitation) return null;
  return (
    <button
      type="button"
      className={t.citeChip}
      title={target ? `${target.title}${target.locator ? ` · ${target.locator}` : ""}` : `引文 [${n}]`}
      onClick={() => onOpenCitation?.(n)}
    >
      [{n}]
    </button>
  );
}

function StudioRichText({ text }: { text: string }) {
  const normalized = normalizeStudioInlineCitations(text);
  return (
    <div className={t.richBody}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{normalized}</ReactMarkdown>
    </div>
  );
}

export function ArtifactBody({
  format,
  content,
  citations = [],
  onOpenCitation,
}: {
  format: StudioAiFormat;
  content?: Record<string, unknown>;
  citations?: StudioCitationItem[];
  onOpenCitation?: OnOpenStudioCitation;
}) {
  if (!content || !isValidStudioPayload(format, content)) {
    return <p className={t.muted}>结构化内容格式暂不可预览。</p>;
  }
  switch (format) {
    case "brief": {
      const b = content as unknown as BriefContent;
      const sharedMetricCite = getSharedSingleCitation((b.key_metrics ?? []).map((m) => m.citation));
      return (
        <div className={t.briefView}>
          <div className={t.verdictBox}>
            <span className={t.sectionMicro}>核心判断</span>
            <StudioRichText text={b.verdict} />
          </div>
          {(b.key_metrics?.length ?? 0) > 0 && (
            <div className={t.subBlock}>
              <div className={t.subBlockHead}>
                <span className={t.sectionMicro}>关键指标</span>
                {sharedMetricCite != null && (
                  <span className={t.sharedCiteHint}>
                    数据来源
                    <CitationChip n={sharedMetricCite} citations={citations} onOpenCitation={onOpenCitation} />
                  </span>
                )}
              </div>
              <div className={t.kpiMiniGrid}>
                {b.key_metrics!.map((m, idx) => (
                  <div key={idx} className={t.kpiMiniCard}>
                    <div className={t.kpiMiniHead}>
                      <span>{m.label}</span>
                      {sharedMetricCite == null && (
                        <CitationChip n={m.citation} citations={citations} onOpenCitation={onOpenCitation} />
                      )}
                    </div>
                    <strong>{m.value}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}
          {(b.catalysts?.length ?? 0) > 0 && (
            <div className={t.signalBox} data-tone="up">
              <span className={t.sectionMicro}>利好催化</span>
              <ul>{b.catalysts!.map((item, idx) => <li key={idx}><StudioRichText text={item} /></li>)}</ul>
            </div>
          )}
          {(b.risks?.length ?? 0) > 0 && (
            <div className={t.signalBox} data-tone="risk">
              <span className={t.sectionMicro}>风险与分歧</span>
              <ul>{b.risks!.map((item, idx) => <li key={idx}><StudioRichText text={item} /></li>)}</ul>
            </div>
          )}
          {(b.gaps?.length ?? 0) > 0 && (
            <div className={t.signalBox} data-tone="gap">
              <span className={t.sectionMicro}>待核查缺口</span>
              <ul>{b.gaps!.map((item, idx) => <li key={idx}>{normalizeStudioInlineCitations(item)}</li>)}</ul>
            </div>
          )}
        </div>
      );
    }
    case "outline":
      return <OutlineView content={content as unknown as OutlineContent} citations={citations} onOpenCitation={onOpenCitation} />;
    case "report": {
      const r = content as unknown as ReportContent;
      return (
        <div className={t.report}>
          {r.summary && <div className={t.verdictBox}><span className={t.sectionMicro}>执行摘要</span><StudioRichText text={r.summary} /></div>}
          {r.sections.map((section, idx) => (
            <section key={idx} className={t.reportSection}>
              <h4>{section.heading}</h4>
              <StudioRichText text={section.body} />
            </section>
          ))}
          {(r.findings?.length ?? 0) > 0 && (
            <div className={t.reportFindings}>
              <h4>核心要点</h4>
              <ul>{r.findings!.map((item, idx) => <li key={idx}><StudioRichText text={item} /></li>)}</ul>
            </div>
          )}
          {r.conclusion && <div className={t.reportConclusion}><h4>研究结论</h4><StudioRichText text={r.conclusion} /></div>}
        </div>
      );
    }
    case "map":
      return <MindMapView content={content as unknown as MapContent} citations={citations} onOpenCitation={onOpenCitation} />;
    case "table":
      return <PeerTableView content={content as unknown as TableContent} />;
    case "infographic":
      return <InfographicView content={content as unknown as InfographicContent} citations={citations} onOpenCitation={onOpenCitation} />;
    case "slides":
      return <SlidesView content={content as unknown as SlidesContent} citations={citations} onOpenCitation={onOpenCitation} />;
    case "cards":
      return <CardsView content={content as unknown as CardsContent} citations={citations} onOpenCitation={onOpenCitation} />;
    case "quiz":
      return <QuizView content={content as unknown as QuizContent} citations={citations} onOpenCitation={onOpenCitation} />;
  }
}

function OutlineView({ content, citations, onOpenCitation }: { content: OutlineContent; citations: StudioCitationItem[]; onOpenCitation?: OnOpenStudioCitation }) {
  const counts = useMemo(() => {
    const res = { multi: 0, single: 0, gap: 0 };
    for (const c of content.claims) res[c.status] = (res[c.status] ?? 0) + 1;
    return res;
  }, [content.claims]);
  const meta = { multi: "多源印证", single: "单源佐证", gap: "信息缺口" } as const;
  return (
    <div className={t.outlineView}>
      <div className={t.verifySummary}>
        <span className={t.verifyStat} data-tone="multi">多源 {counts.multi}</span>
        <span className={t.verifyStat} data-tone="single">单源 {counts.single}</span>
        <span className={t.verifyStat} data-tone="gap">缺口 {counts.gap}</span>
      </div>
      <div className={t.claimList}>
        {content.claims.map((item, idx) => (
          <div key={idx} className={t.claimCard}>
            <div className={t.claimHead}>
              <span className={t.claimBadge} data-status={item.status}>{meta[item.status] ?? "单源佐证"}</span>
              <div className={t.claimCites}>
                {normalizeCitationNumbers(item.citations).map((n) => (
                  <CitationChip key={n} n={n} citations={citations} onOpenCitation={onOpenCitation} />
                ))}
              </div>
            </div>
            <p className={t.claimText}>{normalizeStudioInlineCitations(item.claim)}</p>
            {item.note && <small className={t.claimNote}>{normalizeStudioInlineCitations(item.note)}</small>}
          </div>
        ))}
      </div>
    </div>
  );
}

function MindMapView({ content, citations, onOpenCitation }: { content: MapContent; citations: StudioCitationItem[]; onOpenCitation?: OnOpenStudioCitation }) {
  const [viewMode, setViewMode] = useState<"canvas" | "list">("canvas");
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  return (
    <div className={t.mapTree}>
      <div className={t.mapModeBar}>
        <div className={t.modalTabSwitch} role="tablist" aria-label="思维导图视图">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "canvas"}
            className={t.modalTabBtn}
            onClick={() => setViewMode("canvas")}
          >
            脑图画布
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "list"}
            className={t.modalTabBtn}
            onClick={() => setViewMode("list")}
          >
            大纲列表
          </button>
        </div>
      </div>

      {viewMode === "canvas" ? (
        <MindMapFlow content={content} citations={citations} onOpenCitation={onOpenCitation} />
      ) : (
        <>
          <div className={t.mapRoot}><IconNetwork size={14} /><strong>{content.root}</strong></div>
          <div className={t.mapBranches}>
            {content.branches.map((branch, bIdx) => {
              const isCollapsed = Boolean(collapsed[bIdx]);
              const sharedBranchCite = getSharedSingleCitation(
                branch.children.map((child) => child.citation ?? branch.citation),
              );
              return (
                <div key={bIdx} className={t.mapBranch}>
                  <button type="button" className={t.mapBranchBtn} aria-expanded={!isCollapsed} onClick={() => setCollapsed((p) => ({ ...p, [bIdx]: !isCollapsed }))}>
                    <span className={t.mapBranchLeft}>
                      <IconChevronDown size={13} className={isCollapsed ? t.chevronClosed : undefined} />
                      <strong>{normalizeStudioInlineCitations(branch.name)}</strong>
                      {branch.tag && <span className={t.mapTag}>{branch.tag}</span>}
                    </span>
                    <span className={t.mapBranchCount}>{branch.children.length}</span>
                  </button>
                  {!isCollapsed && (
                    <>
                      {sharedBranchCite != null && (
                        <div className={t.mapSharedCite}>
                          数据来源
                          <CitationChip n={sharedBranchCite} citations={citations} onOpenCitation={onOpenCitation} />
                        </div>
                      )}
                      <ul className={t.mapChildren}>
                        {branch.children.map((child, cIdx) => (
                          <li key={cIdx} className={t.mapNode}>
                            <div className={t.mapNodeHead}>
                              <span>{normalizeStudioInlineCitations(child.label)}</span>
                              {sharedBranchCite == null && (
                                <CitationChip n={child.citation ?? branch.citation} citations={citations} onOpenCitation={onOpenCitation} />
                              )}
                            </div>
                            {child.detail && <small>{normalizeStudioInlineCitations(child.detail)}</small>}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function InfographicView({ content, citations, onOpenCitation }: { content: InfographicContent; citations: StudioCitationItem[]; onOpenCitation?: OnOpenStudioCitation }) {
  const sharedKpiCite = getSharedSingleCitation((content.kpis ?? []).map((k) => k.citation));
  return (
    <div className={t.infographicWrap}>
      <VisualInfographicPoster content={content} />
      <div className={t.infoHeadline}>{normalizeStudioInlineCitations(content.headline)}</div>
      {(content.kpis?.length ?? 0) > 0 && (
        <div className={t.subBlock}>
          {sharedKpiCite != null && (
            <div className={t.subBlockHead}>
              <span className={t.sectionMicro}>核心指标</span>
              <span className={t.sharedCiteHint}>
                数据来源
                <CitationChip n={sharedKpiCite} citations={citations} onOpenCitation={onOpenCitation} />
              </span>
            </div>
          )}
          <div className={t.kpiMiniGrid}>
            {content.kpis!.map((kpi, idx) => (
              <div key={idx} className={t.kpiMiniCard}>
                <div className={t.kpiMiniHead}>
                  <span>{kpi.label}</span>
                  {sharedKpiCite == null && (
                    <CitationChip n={kpi.citation} citations={citations} onOpenCitation={onOpenCitation} />
                  )}
                </div>
                <strong>{kpi.value}</strong>
                {kpi.delta && <small className={t.kpiDelta} data-tone={kpi.tone ?? "neutral"}>{kpi.delta}</small>}
              </div>
            ))}
          </div>
        </div>
      )}
      {(content.groups ?? []).map((group, gIdx) => {
        const maxAbs = Math.max(...group.items.map((item) => Math.abs(item.value)), 1);
        const sharedGroupCite = getSharedSingleCitation(group.items.map((item) => item.citation));
        return (
          <div key={gIdx} className={t.infoGroup}>
            <div className={t.infoGroupHead}>
              <strong>{group.title}</strong>
              {(group.unit || sharedGroupCite != null) && (
                <span className={t.infoGroupMeta}>
                  {group.unit && <span className={t.unitPill}>单位：{group.unit}</span>}
                  {sharedGroupCite != null && (
                    <span className={t.sharedCiteHint}>
                      来源
                      <CitationChip n={sharedGroupCite} citations={citations} onOpenCitation={onOpenCitation} />
                    </span>
                  )}
                </span>
              )}
            </div>
            <div className={t.barList}>
              {group.items.map((item, iIdx) => {
                const pct = Math.max(6, Math.min(100, (Math.abs(item.value) / maxAbs) * 100));
                const negative = item.value < 0;
                return (
                  <div key={iIdx} className={t.barRow}>
                    <div className={t.barLabelRow}>
                      <span className={t.barLabel}>{item.label}</span>
                      <span className={t.barValueGroup}>
                        <strong className={negative ? t.negValue : undefined}>{item.display ?? `${item.value}${group.unit ?? ""}`}</strong>
                        {sharedGroupCite == null && (
                          <CitationChip n={item.citation} citations={citations} onOpenCitation={onOpenCitation} />
                        )}
                      </span>
                    </div>
                    <div className={t.barTrack}><div className={t.barFill} data-neg={negative ? "true" : undefined} style={{ width: `${pct}%` }} /></div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {content.caveat && <p className={t.infoCaveat}>口径说明：{normalizeStudioInlineCitations(content.caveat)}</p>}
    </div>
  );
}

function SlidesView({ content, citations, onOpenCitation }: { content: SlidesContent; citations: StudioCitationItem[]; onOpenCitation?: OnOpenStudioCitation }) {
  const [index, setIndex] = useState(0);
  const [showNotes, setShowNotes] = useState(false);
  const total = content.slides.length;
  const slide = content.slides[Math.min(index, total - 1)];
  return (
    <div className={t.slidesWrap}>
      {content.deck_title && <div className={t.deckTitle}>{content.deck_title}</div>}
      <div className={t.slideStepBar}>
        {content.slides.map((item, idx) => (
          <button key={idx} type="button" className={t.slideDot} data-active={idx === index ? "true" : undefined} title={item.title} onClick={() => setIndex(idx)}>{idx + 1}</button>
        ))}
      </div>
      <div className={t.slideStage}>
        <div className={t.slideStageHead}>
          <span className={t.slideBadge}>SLIDE {String(index + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}</span>
          <div className={t.claimCites}>
            {normalizeCitationNumbers(slide.citations).map((n) => (
              <CitationChip key={n} n={n} citations={citations} onOpenCitation={onOpenCitation} />
            ))}
          </div>
        </div>
        <h4 className={t.slideTitle}>{normalizeStudioInlineCitations(slide.title)}</h4>
        {slide.takeaway && <div className={t.slideTakeaway}><StudioRichText text={slide.takeaway} /></div>}
        {(slide.bullets?.length ?? 0) > 0 && <ul className={t.slideBullets}>{slide.bullets!.map((b, idx) => <li key={idx}><StudioRichText text={b} /></li>)}</ul>}
        {slide.speaker_note && (
          <div className={t.speakerWrap}>
            <button type="button" className={t.speakerToggle} onClick={() => setShowNotes((v) => !v)}>{showNotes ? "收起演讲备注" : "展开演讲备注"}</button>
            {showNotes && <p className={t.speakerNote}>{normalizeStudioInlineCitations(slide.speaker_note)}</p>}
          </div>
        )}
      </div>
      <div className={t.pageControls}>
        <button type="button" className={t.outlineBtn} disabled={index === 0} onClick={() => setIndex(index - 1)}>上一页</button>
        <span>{index + 1} / {total}</span>
        <button type="button" className={t.outlineBtn} disabled={index + 1 >= total} onClick={() => setIndex(index + 1)}>下一页</button>
      </div>
    </div>
  );
}

function CardsView({ content, citations, onOpenCitation }: { content: CardsContent; citations: StudioCitationItem[]; onOpenCitation?: OnOpenStudioCitation }) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [mastered, setMastered] = useState<Record<number, "known" | "review">>({});
  const total = content.cards.length;
  const card = content.cards[Math.min(index, total - 1)];
  const knownCount = Object.values(mastered).filter((v) => v === "known").length;
  function move(next: number) { setIndex(Math.max(0, Math.min(total - 1, next))); setFlipped(false); }
  return (
    <div className={t.cardsWrap}>
      <div className={t.cardsProgress}><span>第 {index + 1} / {total} 张</span><span>已掌握 {knownCount}/{total}</span></div>
      <button type="button" className={t.flashcard} data-flipped={flipped ? "true" : undefined} onClick={() => setFlipped((v) => !v)}>
        <span className={t.flashcardSide}>{flipped ? "答案与依据（点击翻回）" : "思考问题（点击翻面）"}</span>
        <strong className={t.flashcardMain}>{normalizeStudioInlineCitations(flipped ? card.back : card.front)}</strong>
        {flipped && card.evidence && <p className={t.flashcardEvidence}>原文：{normalizeStudioInlineCitations(card.evidence)}</p>}
      </button>
      <div className={t.flashcardTools}>
        <CitationChip n={card.citation} citations={citations} onOpenCitation={onOpenCitation} />
        <div className={t.masterButtons}>
          <button type="button" className={t.masterBtn} data-active={mastered[index] === "review" ? "review" : undefined} onClick={() => { setMastered((p) => ({ ...p, [index]: "review" })); if (index + 1 < total) move(index + 1); }}>再巩固</button>
          <button type="button" className={t.masterBtn} data-active={mastered[index] === "known" ? "known" : undefined} onClick={() => { setMastered((p) => ({ ...p, [index]: "known" })); if (index + 1 < total) move(index + 1); }}><IconCheck size={12} /> 已掌握</button>
        </div>
      </div>
      <div className={t.pageControls}>
        <button type="button" className={t.outlineBtn} disabled={index === 0} onClick={() => move(index - 1)}>上一张</button>
        <button type="button" className={t.outlineBtn} disabled={index + 1 >= total} onClick={() => move(index + 1)}>下一张</button>
      </div>
    </div>
  );
}

function QuizView({ content, citations, onOpenCitation }: { content: QuizContent; citations: StudioCitationItem[]; onOpenCitation?: OnOpenStudioCitation }) {
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [index, setIndex] = useState(0);
  const total = content.questions.length;
  const q = content.questions[Math.min(index, total - 1)];
  const chosen = answers[index];
  const answered = chosen !== undefined;
  const correctCount = content.questions.reduce((acc, item, i) => acc + (answers[i] === item.answer_index ? 1 : 0), 0);
  const finishedCount = Object.keys(answers).length;
  return (
    <div className={t.quizWrap}>
      <div className={t.cardsProgress}><span>第 {index + 1} / {total} 题</span><span>得分 {correctCount}/{finishedCount || total}</span></div>
      <div className={t.studyCard}>
        <h4 className={t.quizQuestion}>{normalizeStudioInlineCitations(q.question)}</h4>
        <div className={t.quizOptions}>
          {q.options.map((opt, oIdx) => {
            let state: "correct" | "wrong" | undefined;
            if (answered) {
              if (oIdx === q.answer_index) state = "correct";
              else if (oIdx === chosen) state = "wrong";
            }
            return (
              <button key={oIdx} type="button" className={t.quizOption} data-state={state} disabled={answered} onClick={() => setAnswers((p) => ({ ...p, [index]: oIdx }))}>
                <span className={t.quizKey}>{String.fromCharCode(65 + oIdx)}</span>
                <span>{normalizeStudioInlineCitations(opt)}</span>
              </button>
            );
          })}
        </div>
        {answered && (
          <div className={t.quizFeedback} data-ok={chosen === q.answer_index ? "true" : "false"}>
            <div className={t.quizFeedbackHead}>
              <strong>{chosen === q.answer_index ? "回答正确" : `正确答案：${String.fromCharCode(65 + q.answer_index)}`}</strong>
              <CitationChip n={q.citation} citations={citations} onOpenCitation={onOpenCitation} />
            </div>
            {q.explanation && <p>{normalizeStudioInlineCitations(q.explanation)}</p>}
          </div>
        )}
      </div>
      <div className={t.pageControls}>
        <button type="button" className={t.outlineBtn} disabled={index === 0} onClick={() => setIndex(index - 1)}>上一题</button>
        {finishedCount === total ? <button type="button" className={t.ghostBtn} onClick={() => { setAnswers({}); setIndex(0); }}>重新测验</button> : <span />}
        <button type="button" className={t.outlineBtn} disabled={index + 1 >= total} onClick={() => setIndex(index + 1)}>下一题</button>
      </div>
    </div>
  );
}

export function ReadoutPlayer({
  question,
  answer,
  onClose,
}: {
  question: string;
  answer: string;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<"idle" | "playing" | "paused">("idle");
  const [rate, setRate] = useState(1);
  const [partIndex, setPartIndex] = useState(0);
  const [notice, setNotice] = useState("");
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const parts = useMemo(() => {
    const cleanText = answer.replace(/\[\d+\]/g, "").replace(/[`#*>|]/g, " ").replace(/\s+/g, " ").trim();
    const matched = cleanText.match(/[^。！？；;\n]{1,180}[。！？；;]?/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
    return matched.length ? matched : cleanText ? [cleanText] : [];
  }, [answer]);

  useEffect(() => () => {
    utteranceRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }, [answer]);

  function stopPlayback() {
    utteranceRef.current = null;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setStatus("idle");
    setPartIndex(0);
  }

  function speakFrom(startIdx: number, playbackRate = rate) {
    if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
      setNotice("当前浏览器不支持语音合成朗读。");
      return;
    }
    if (!parts.length) return;
    const engine = window.speechSynthesis;
    engine.cancel();
    setNotice("");
    const allVoices = engine.getVoices();
    const isZh = /[\u3400-\u9fff]/.test(parts[0]);
    const prefix = isZh ? "zh" : "en";
    const voice = allVoices.find((v) => v.localService && v.lang.toLowerCase().startsWith(prefix)) ?? allVoices.find((v) => v.lang.toLowerCase().startsWith(prefix)) ?? allVoices[0];

    const runStep = (idx: number) => {
      if (idx >= parts.length) { utteranceRef.current = null; setStatus("idle"); setPartIndex(0); return; }
      setPartIndex(idx);
      const speech = new SpeechSynthesisUtterance(parts[idx]);
      if (voice) { speech.voice = voice; speech.lang = voice.lang; } else { speech.lang = isZh ? "zh-CN" : "en-US"; }
      speech.rate = playbackRate;
      speech.onend = () => { if (utteranceRef.current === speech) runStep(idx + 1); };
      speech.onerror = () => { if (utteranceRef.current === speech) { utteranceRef.current = null; setStatus("idle"); } };
      utteranceRef.current = speech;
      engine.speak(speech);
    };
    setStatus("playing");
    runStep(startIdx);
  }

  return (
    <div className={t.studio}>
      <div className={t.actions}>
        <button type="button" className={t.ghostBtn} onClick={() => { stopPlayback(); onClose(); }}>← 返回 Studio</button>
        <div className={t.speedGroup}>
          {[0.85, 1, 1.25, 1.5].map((r) => (
            <button key={r} type="button" className={t.speedBtn} data-active={rate === r ? "true" : undefined} onClick={() => { setRate(r); if (status === "playing") speakFrom(partIndex, r); }}>{r}x</button>
          ))}
        </div>
      </div>
      <h3>语音播报</h3>
      <p className={t.question}>{question}</p>
      <div className={t.audioCard}>
        <div className={t.audioControls}>
          <button type="button" className={t.primaryBtn} onClick={() => {
            if (status === "idle") speakFrom(partIndex);
            else if (status === "playing") { window.speechSynthesis.pause(); setStatus("paused"); }
            else { window.speechSynthesis.resume(); setStatus("playing"); }
          }}>
            {status === "playing" ? <><IconPause size={13} /> 暂停</> : <><IconPlay size={13} /> {status === "paused" ? "继续" : "开始朗读"}</>}
          </button>
          {status !== "idle" && <button type="button" className={t.outlineBtn} onClick={stopPlayback}><IconStop size={12} /> 停止</button>}
          <span className={t.audioProgress}>{parts.length ? `${partIndex + 1} / ${parts.length} 段` : "无内容"}</span>
        </div>
        {notice && <p role="status" className={t.notice}>{notice}</p>}
        <div className={t.audioTranscript}>
          {parts.map((seg, idx) => (
            <button key={idx} type="button" className={t.audioSegment} data-active={status !== "idle" && idx === partIndex ? "true" : undefined} onClick={() => speakFrom(idx)}>{seg}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
