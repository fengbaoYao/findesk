"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { safeLink, type Citation, type Message, type Source } from "@/lib/notebook-api";
import { ResearchText, type OpenCitation } from "../research-text";
import {
  IconBarChart,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconFileText,
  IconHelpCircle,
  IconLayers,
  IconNetwork,
  IconPause,
  IconPen,
  IconPlay,
  IconPlus,
  IconPresentation,
  IconRefresh,
  IconShieldCheck,
  IconSparkles,
  IconStop,
  IconVolume,
} from "./icons";
import s from "../notebook.module.css";
import p from "./public.module.css";
import t from "./studio.module.css";

const formats = [
  { id: "brief", label: "研究简报", description: "1分钟判断与催化", group: "analysis", tone: "sage" },
  { id: "outline", label: "证据核验", description: "多源交叉事实核查", group: "analysis", tone: "sage" },
  { id: "report", label: "深度报告", description: "结构化长文报告", group: "analysis", tone: "warm" },
  { id: "map", label: "思维导图", description: "层级主题脉络树", group: "analysis", tone: "sage" },
  { id: "infographic", label: "信息图", description: "同口径量化看板", group: "analysis", tone: "warm" },
  { id: "slides", label: "演示提纲", description: "可汇报幻灯片", group: "analysis", tone: "sage" },
  { id: "cards", label: "复习卡片", description: "翻面记忆与原文", group: "study", tone: "sage" },
  { id: "quiz", label: "数字测验", description: "4选1口径测验", group: "study", tone: "warm" },
  { id: "readout", label: "朗读回答", description: "分段语音播报", group: "study", tone: "sage" },
  { id: "note", label: "个人笔记", description: "摘录沉淀入库", group: "study", tone: "warm" },
] as const;

type Format = typeof formats[number]["id"];
type AiFormat = Exclude<Format, "readout" | "note">;

type BriefContent = {
  verdict: string;
  catalysts?: string[];
  risks?: string[];
  key_metrics?: { label: string; value: string; citation?: number | null }[];
  gaps?: string[];
};

type OutlineContent = {
  claims: { claim: string; status: "multi" | "single" | "gap"; citations?: number[]; note?: string }[];
};

type ReportContent = {
  summary: string;
  sections: { heading: string; body: string }[];
  findings?: string[];
  conclusion?: string;
};

type MapContent = {
  root: string;
  branches: {
    name: string;
    tag?: string;
    citation?: number | null;
    children: { label: string; detail?: string; citation?: number | null }[];
  }[];
};

type InfographicContent = {
  headline: string;
  kpis?: { label: string; value: string; delta?: string; tone?: "up" | "down" | "neutral"; citation?: number | null }[];
  groups?: {
    title: string;
    unit?: string;
    items: { label: string; value: number; display?: string; citation?: number | null }[];
  }[];
  caveat?: string;
};

type SlidesContent = {
  deck_title?: string;
  slides: {
    title: string;
    takeaway?: string;
    bullets?: string[];
    speaker_note?: string;
    citations?: number[];
  }[];
};

type CardsContent = {
  cards: { front: string; back: string; evidence?: string; citation?: number | null }[];
};

type QuizContent = {
  questions: {
    question: string;
    options: string[];
    answer_index: number;
    explanation?: string;
    citation?: number | null;
  }[];
};

type SharedArtifact = {
  id: string;
  turnId: string;
  format: string;
  title: string;
  content?: Record<string, unknown>;
};

export type StudioTurn = { question: string; message: Message };

type Props = {
  demo: boolean;
  api: {
    artifacts(signal: AbortSignal): Promise<{ artifacts: { id: string; turn_id?: string | null; format: string; title: string; content: object }[] }>;
    generateArtifact(turnId: string, format: string, sessionId: string | undefined, signal: AbortSignal, force?: boolean): Promise<{ artifact: { id: string; turn_id?: string | null; format: string; title: string; content: object } }>;
    createNote?(title: string, content: string, sessionId: string | undefined, signal: AbortSignal): Promise<{ note: Source }>;
  };
  sessionId?: string;
  notes?: { id: string; title: string; excerpt?: string }[];
  turns: StudioTurn[];
  requestedId?: string;
  openCitation: OpenCitation;
  onNoteCreated?: (note: Source) => void;
};

const AI_FORMATS = new Set<string>(["brief", "outline", "report", "map", "infographic", "slides", "cards", "quiz"]);

function isAiFormat(format: string): format is AiFormat {
  return AI_FORMATS.has(format);
}

function isValidStructuredPayload(format: string, content: unknown): boolean {
  if (!content || typeof content !== "object") return false;
  const c = content as Record<string, unknown>;
  switch (format) {
    case "brief":
      return typeof c.verdict === "string" && c.verdict.trim().length > 0
        && (Boolean((c.catalysts as unknown[] | undefined)?.length)
          || Boolean((c.risks as unknown[] | undefined)?.length)
          || Boolean((c.key_metrics as unknown[] | undefined)?.length));
    case "outline":
      return Array.isArray(c.claims) && c.claims.length > 0;
    case "report":
      return typeof c.summary === "string" && c.summary.trim().length > 0 && Array.isArray(c.sections) && c.sections.length > 0;
    case "map":
      return typeof c.root === "string" && c.root.trim().length > 0 && Array.isArray(c.branches) && c.branches.length > 0;
    case "infographic":
      return typeof c.headline === "string" && c.headline.trim().length > 0
        && (Boolean((c.kpis as unknown[] | undefined)?.length)
          || Boolean((c.groups as unknown[] | undefined)?.length)
          || (typeof c.caveat === "string" && c.caveat.trim().length > 0));
    case "slides":
      return Array.isArray(c.slides) && c.slides.length > 0;
    case "cards":
      return Array.isArray(c.cards) && c.cards.length > 0;
    case "quiz":
      return Array.isArray(c.questions) && c.questions.length > 0;
    default:
      return false;
  }
}

function stripFormatPrefix(title: string, label?: string): string {
  const cleaned = title.replace(/^(?:研究简报|证据提纲|证据核验|深度报告|思维导图|信息图|数据对比图|演示提纲|演示文稿|复习卡片|数字测验|口径测验)\s*[·•\-:]\s*/, "").trim();
  if (label && cleaned === label) return title;
  return cleaned || title;
}

function FormatIcon({ format }: { format: string }) {
  switch (format) {
    case "brief": return <IconFileText size={14} />;
    case "outline": return <IconShieldCheck size={14} />;
    case "map": return <IconNetwork size={14} />;
    case "report": return <IconSparkles size={14} />;
    case "infographic": return <IconBarChart size={14} />;
    case "cards": return <IconLayers size={14} />;
    case "quiz": return <IconHelpCircle size={14} />;
    case "slides": return <IconPresentation size={14} />;
    case "readout": return <IconVolume size={14} />;
    default: return <IconPen size={14} />;
  }
}

export function studioTurns(messages: Message[]): StudioTurn[] {
  return messages.flatMap((message, index) => {
    const previous = messages[index - 1];
    return message.role === "assistant" && message.status === "completed" && message.content && previous?.role === "user"
      ? [{ question: previous.content, message }] : [];
  }).reverse();
}

function downloadArtifactMarkdown(turn: StudioTurn, format: AiFormat, label: string, content: Record<string, unknown> | undefined) {
  const parts: string[] = [`# ${label} · ${turn.question}`];
  if (format === "brief" && isValidStructuredPayload("brief", content)) {
    const b = content as unknown as BriefContent;
    parts.push(`## 核心判断\n\n${b.verdict}`);
    if (b.key_metrics?.length) {
      parts.push(`## 关键指标\n\n${b.key_metrics.map((m) => `- **${m.label}**：${m.value}`).join("\n")}`);
    }
    if (b.catalysts?.length) parts.push(`## 催化与亮点\n\n${b.catalysts.map((item) => `- ${item}`).join("\n")}`);
    if (b.risks?.length) parts.push(`## 风险与分歧\n\n${b.risks.map((item) => `- ${item}`).join("\n")}`);
    if (b.gaps?.length) parts.push(`## 待核查缺口\n\n${b.gaps.map((item) => `- ${item}`).join("\n")}`);
  } else if (format === "report" && isValidStructuredPayload("report", content)) {
    const r = content as unknown as ReportContent;
    parts.push(`## 摘要\n\n${r.summary}`);
    for (const sec of r.sections) parts.push(`## ${sec.heading}\n\n${sec.body}`);
    if (r.findings?.length) parts.push(`## 核心要点\n\n${r.findings.map((item) => `- ${item}`).join("\n")}`);
    if (r.conclusion) parts.push(`## 结论\n\n${r.conclusion}`);
  } else {
    parts.push(turn.message.content);
  }
  const refs = (turn.message.citations ?? []).map((citation) => {
    const link = safeLink(citation.url);
    return [`- [${citation.n}] ${citation.title}`, citation.locator, citation.quote, link].filter(Boolean).join("\n  ");
  }).join("\n");
  if (refs) parts.push(`## 引文出处\n\n${refs}`);
  const text = parts.join("\n\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `findesk-${label}.md`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ── Shared Citation Chip ─────────────────────────────────────────────────

function CitationChip({
  n,
  citations,
  openCitation,
}: {
  n?: number | null;
  citations: Citation[];
  openCitation: OpenCitation;
}) {
  if (!n) return null;
  const target = citations.find((c) => c.n === n);
  if (!target) return null;
  return (
    <button
      type="button"
      className={t.citeChip}
      title={`${target.title}${target.locator ? ` · ${target.locator}` : ""}`}
      onClick={(event) => openCitation(target, event.currentTarget, n)}
    >
      [{n}]
    </button>
  );
}

// ── 1. Brief View (1 分钟决策简报) ──────────────────────────────────────

function BriefView({ content, citations, openCitation }: { content: BriefContent; citations: Citation[]; openCitation: OpenCitation }) {
  return (
    <div className={t.briefView}>
      <div className={t.verdictBox}>
        <span className={t.sectionMicro}>核心判断</span>
        <div className={t.richBody}>
          <ResearchText content={content.verdict} citations={citations} open={openCitation} />
        </div>
      </div>

      {(content.key_metrics?.length ?? 0) > 0 && (
        <div className={t.subBlock}>
          <span className={t.sectionMicro}>关键指标</span>
          <div className={t.kpiMiniGrid}>
            {content.key_metrics!.map((m, idx) => (
              <div key={idx} className={t.kpiMiniCard}>
                <div className={t.kpiMiniHead}>
                  <span>{m.label}</span>
                  <CitationChip n={m.citation} citations={citations} openCitation={openCitation} />
                </div>
                <strong>{m.value}</strong>
              </div>
            ))}
          </div>
        </div>
      )}

      {(content.catalysts?.length ?? 0) > 0 && (
        <div className={t.signalBox} data-tone="up">
          <span className={t.sectionMicro}>利好催化</span>
          <ul>
            {content.catalysts!.map((item, idx) => (
              <li key={idx}><ResearchText content={item} citations={citations} open={openCitation} /></li>
            ))}
          </ul>
        </div>
      )}

      {(content.risks?.length ?? 0) > 0 && (
        <div className={t.signalBox} data-tone="risk">
          <span className={t.sectionMicro}>风险与分歧</span>
          <ul>
            {content.risks!.map((item, idx) => (
              <li key={idx}><ResearchText content={item} citations={citations} open={openCitation} /></li>
            ))}
          </ul>
        </div>
      )}

      {(content.gaps?.length ?? 0) > 0 && (
        <div className={t.signalBox} data-tone="gap">
          <span className={t.sectionMicro}>待核查缺口</span>
          <ul>
            {content.gaps!.map((item, idx) => <li key={idx}>{item}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

// ── 2. Outline View (多源事实核验) ───────────────────────────────────────

function OutlineView({ content, citations, openCitation }: { content: OutlineContent; citations: Citation[]; openCitation: OpenCitation }) {
  const counts = useMemo(() => {
    const res = { multi: 0, single: 0, gap: 0 };
    for (const c of content.claims) res[c.status] = (res[c.status] ?? 0) + 1;
    return res;
  }, [content.claims]);

  const statusMeta = {
    multi: { label: "多源印证", tone: "multi" },
    single: { label: "单源佐证", tone: "single" },
    gap: { label: "信息缺口", tone: "gap" },
  } as const;

  return (
    <div className={t.outlineView}>
      <div className={t.verifySummary}>
        <span className={t.verifyStat} data-tone="multi">多源 {counts.multi}</span>
        <span className={t.verifyStat} data-tone="single">单源 {counts.single}</span>
        <span className={t.verifyStat} data-tone="gap">缺口 {counts.gap}</span>
      </div>

      <div className={t.claimList}>
        {content.claims.map((item, idx) => {
          const meta = statusMeta[item.status] ?? statusMeta.single;
          return (
            <div key={idx} className={t.claimCard} data-status={meta.tone}>
              <div className={t.claimHead}>
                <span className={t.claimBadge} data-status={meta.tone}>{meta.label}</span>
                <div className={t.claimCites}>
                  {(item.citations ?? []).map((n) => (
                    <CitationChip key={n} n={n} citations={citations} openCitation={openCitation} />
                  ))}
                </div>
              </div>
              <p className={t.claimText}>{item.claim}</p>
              {item.note && <small className={t.claimNote}>{item.note}</small>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── 3. Report View (深度报告) ────────────────────────────────────────────

function ReportView({ content, citations, openCitation }: { content: ReportContent; citations: Citation[]; openCitation: OpenCitation }) {
  return (
    <div className={t.report}>
      {content.summary && (
        <div className={t.verdictBox}>
          <span className={t.sectionMicro}>执行摘要</span>
          <div className={t.richBody}>
            <ResearchText content={content.summary} citations={citations} open={openCitation} />
          </div>
        </div>
      )}
      {content.sections.map((section, index) => (
        <section key={index} className={t.reportSection}>
          <h4>{section.heading}</h4>
          <div className={t.richBody}>
            <ResearchText content={section.body} citations={citations} open={openCitation} />
          </div>
        </section>
      ))}
      {(content.findings?.length ?? 0) > 0 && (
        <div className={t.reportFindings}>
          <h4>核心要点</h4>
          <ul>
            {content.findings!.map((item, index) => (
              <li key={index}><ResearchText content={item} citations={citations} open={openCitation} /></li>
            ))}
          </ul>
        </div>
      )}
      {content.conclusion && (
        <div className={t.reportConclusion}>
          <h4>研究结论</h4>
          <div className={t.richBody}>
            <ResearchText content={content.conclusion} citations={citations} open={openCitation} />
          </div>
        </div>
      )}
    </div>
  );
}

// ── 4. MindMap View (层级主题脉络树) ────────────────────────────────────

function MindMapView({ content, citations, openCitation }: { content: MapContent; citations: Citation[]; openCitation: OpenCitation }) {
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  return (
    <div className={t.mapTree}>
      <div className={t.mapRoot}>
        <IconNetwork size={14} />
        <strong>{content.root}</strong>
      </div>
      <div className={t.mapBranches}>
        {content.branches.map((branch, bIdx) => {
          const isCollapsed = Boolean(collapsed[bIdx]);
          return (
            <div key={bIdx} className={t.mapBranch}>
              <button
                type="button"
                className={t.mapBranchBtn}
                aria-expanded={!isCollapsed}
                onClick={() => setCollapsed((prev) => ({ ...prev, [bIdx]: !isCollapsed }))}
              >
                <span className={t.mapBranchLeft}>
                  <IconChevronDown size={13} className={isCollapsed ? t.chevronClosed : undefined} />
                  <strong>{branch.name}</strong>
                  {branch.tag && <span className={t.mapTag}>{branch.tag}</span>}
                </span>
                <span className={t.mapBranchCount}>{branch.children.length}</span>
              </button>
              {!isCollapsed && (
                <ul className={t.mapChildren}>
                  {branch.children.map((child, cIdx) => (
                    <li key={cIdx} className={t.mapNode}>
                      <div className={t.mapNodeHead}>
                        <span>{child.label}</span>
                        <CitationChip n={child.citation ?? branch.citation} citations={citations} openCitation={openCitation} />
                      </div>
                      {child.detail && <small>{child.detail}</small>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── 5. Infographic View (同口径量化看板) ─────────────────────────────────

function InfographicView({ content, citations, openCitation }: { content: InfographicContent; citations: Citation[]; openCitation: OpenCitation }) {
  return (
    <div className={t.infographicWrap}>
      <div className={t.infoHeadline}>{content.headline}</div>

      {(content.kpis?.length ?? 0) > 0 && (
        <div className={t.kpiMiniGrid}>
          {content.kpis!.map((kpi, idx) => (
            <div key={idx} className={t.kpiMiniCard} data-tone={kpi.tone ?? "neutral"}>
              <div className={t.kpiMiniHead}>
                <span>{kpi.label}</span>
                <CitationChip n={kpi.citation} citations={citations} openCitation={openCitation} />
              </div>
              <strong>{kpi.value}</strong>
              {kpi.delta && <small className={t.kpiDelta} data-tone={kpi.tone ?? "neutral"}>{kpi.delta}</small>}
            </div>
          ))}
        </div>
      )}

      {(content.groups ?? []).map((group, gIdx) => {
        const maxAbs = Math.max(...group.items.map((item) => Math.abs(item.value)), 1);
        return (
          <div key={gIdx} className={t.infoGroup}>
            <div className={t.infoGroupHead}>
              <strong>{group.title}</strong>
              {group.unit && <span className={t.unitPill}>单位：{group.unit}</span>}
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
                        <CitationChip n={item.citation} citations={citations} openCitation={openCitation} />
                      </span>
                    </div>
                    <div className={t.barTrack}>
                      <div className={t.barFill} data-neg={negative ? "true" : undefined} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {content.caveat && <p className={t.infoCaveat}>口径说明：{content.caveat}</p>}
    </div>
  );
}

// ── 6. Slides View (可汇报幻灯片) ────────────────────────────────────────

function SlidesView({ content, citations, openCitation }: { content: SlidesContent; citations: Citation[]; openCitation: OpenCitation }) {
  const [index, setIndex] = useState(0);
  const [showNotes, setShowNotes] = useState(false);
  const total = content.slides.length;
  const slide = content.slides[Math.min(index, total - 1)];

  return (
    <div className={t.slidesWrap}>
      {content.deck_title && <div className={t.deckTitle}>{content.deck_title}</div>}

      <div className={t.slideStepBar} role="tablist" aria-label="幻灯片页码">
        {content.slides.map((item, idx) => (
          <button
            key={idx}
            type="button"
            role="tab"
            aria-selected={idx === index}
            className={t.slideDot}
            data-active={idx === index ? "true" : undefined}
            title={item.title}
            onClick={() => setIndex(idx)}
          >
            {idx + 1}
          </button>
        ))}
      </div>

      <div className={t.slideStage}>
        <div className={t.slideStageHead}>
          <span className={t.slideBadge}>SLIDE {String(index + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}</span>
          <div className={t.claimCites}>
            {(slide.citations ?? []).map((n) => (
              <CitationChip key={n} n={n} citations={citations} openCitation={openCitation} />
            ))}
          </div>
        </div>
        <h4 className={t.slideTitle}>{slide.title}</h4>
        {slide.takeaway && (
          <div className={t.slideTakeaway}>
            <ResearchText content={slide.takeaway} citations={citations} open={openCitation} />
          </div>
        )}
        {(slide.bullets?.length ?? 0) > 0 && (
          <ul className={t.slideBullets}>
            {slide.bullets!.map((bullet, idx) => (
              <li key={idx}><ResearchText content={bullet} citations={citations} open={openCitation} /></li>
            ))}
          </ul>
        )}
        {slide.speaker_note && (
          <div className={t.speakerWrap}>
            <button type="button" className={t.speakerToggle} onClick={() => setShowNotes((v) => !v)}>
              {showNotes ? "收起演讲备注" : "展开演讲备注"}
            </button>
            {showNotes && <p className={t.speakerNote}>{slide.speaker_note}</p>}
          </div>
        )}
      </div>

      <div className={t.pageControls}>
        <button type="button" className={p.outlineBtn} disabled={index === 0} onClick={() => setIndex(index - 1)}>上一页</button>
        <span>{index + 1} / {total}</span>
        <button type="button" className={p.outlineBtn} disabled={index + 1 >= total} onClick={() => setIndex(index + 1)}>下一页</button>
      </div>
    </div>
  );
}

// ── 7. Flashcards View (互动翻面闪卡) ────────────────────────────────────

function CardsView({ content, citations, openCitation }: { content: CardsContent; citations: Citation[]; openCitation: OpenCitation }) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [mastered, setMastered] = useState<Record<number, "known" | "review">>({});
  const total = content.cards.length;
  const card = content.cards[Math.min(index, total - 1)];
  const knownCount = Object.values(mastered).filter((v) => v === "known").length;

  function move(next: number) {
    setIndex(Math.max(0, Math.min(total - 1, next)));
    setFlipped(false);
  }

  return (
    <div className={t.cardsWrap}>
      <div className={t.cardsProgress}>
        <span>第 {index + 1} / {total} 张</span>
        <span>已掌握 {knownCount}/{total}</span>
      </div>

      <button
        type="button"
        className={t.flashcard}
        data-flipped={flipped ? "true" : undefined}
        onClick={() => setFlipped((v) => !v)}
      >
        <span className={t.flashcardSide}>{flipped ? "答案与依据（点击翻回）" : "思考问题（点击翻面）"}</span>
        <strong className={t.flashcardMain}>{flipped ? card.back : card.front}</strong>
        {flipped && card.evidence && <p className={t.flashcardEvidence}>原文：{card.evidence}</p>}
      </button>

      <div className={t.flashcardTools}>
        <CitationChip n={card.citation} citations={citations} openCitation={openCitation} />
        <div className={t.masterButtons}>
          <button
            type="button"
            className={t.masterBtn}
            data-active={mastered[index] === "review" ? "review" : undefined}
            onClick={() => {
              setMastered((prev) => ({ ...prev, [index]: "review" }));
              if (index + 1 < total) move(index + 1);
            }}
          >
            再巩固
          </button>
          <button
            type="button"
            className={t.masterBtn}
            data-active={mastered[index] === "known" ? "known" : undefined}
            onClick={() => {
              setMastered((prev) => ({ ...prev, [index]: "known" }));
              if (index + 1 < total) move(index + 1);
            }}
          >
            <IconCheck size={12} /> 已掌握
          </button>
        </div>
      </div>

      <div className={t.pageControls}>
        <button type="button" className={p.outlineBtn} disabled={index === 0} onClick={() => move(index - 1)}>上一张</button>
        <button type="button" className={p.outlineBtn} disabled={index + 1 >= total} onClick={() => move(index + 1)}>下一张</button>
      </div>
    </div>
  );
}

// ── 8. Quiz View (4 选 1 互动口径测验) ───────────────────────────────────

function QuizView({ content, citations, openCitation }: { content: QuizContent; citations: Citation[]; openCitation: OpenCitation }) {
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
      <div className={t.cardsProgress}>
        <span>第 {index + 1} / {total} 题</span>
        <span>得分 {correctCount}/{finishedCount || total}</span>
      </div>

      <div className={t.studyCard}>
        <h4 className={t.quizQuestion}>{q.question}</h4>
        <div className={t.quizOptions}>
          {q.options.map((opt, oIdx) => {
            let state: "correct" | "wrong" | undefined;
            if (answered) {
              if (oIdx === q.answer_index) state = "correct";
              else if (oIdx === chosen) state = "wrong";
            }
            return (
              <button
                key={oIdx}
                type="button"
                className={t.quizOption}
                data-state={state}
                disabled={answered}
                onClick={() => setAnswers((prev) => ({ ...prev, [index]: oIdx }))}
              >
                <span className={t.quizKey}>{String.fromCharCode(65 + oIdx)}</span>
                <span>{opt}</span>
              </button>
            );
          })}
        </div>

        {answered && (
          <div className={t.quizFeedback} data-ok={chosen === q.answer_index ? "true" : "false"}>
            <div className={t.quizFeedbackHead}>
              <strong>{chosen === q.answer_index ? "回答正确" : `正确答案：${String.fromCharCode(65 + q.answer_index)}`}</strong>
              <CitationChip n={q.citation} citations={citations} openCitation={openCitation} />
            </div>
            {q.explanation && <p>{q.explanation}</p>}
          </div>
        )}
      </div>

      <div className={t.pageControls}>
        <button type="button" className={p.outlineBtn} disabled={index === 0} onClick={() => setIndex(index - 1)}>上一题</button>
        {finishedCount === total ? (
          <button type="button" className={p.ghostBtn} onClick={() => { setAnswers({}); setIndex(0); }}>重新测验</button>
        ) : (
          <span />
        )}
        <button type="button" className={p.outlineBtn} disabled={index + 1 >= total} onClick={() => setIndex(index + 1)}>下一题</button>
      </div>
    </div>
  );
}

// ── Inline Audio Player (朗读回答 — 不写入产物列表) ───────────────────────

function ReadoutPlayer({ turn, onClose }: { turn: StudioTurn; onClose: () => void }) {
  const [status, setStatus] = useState<"idle" | "playing" | "paused">("idle");
  const [rate, setRate] = useState(1);
  const [partIndex, setPartIndex] = useState(0);
  const [notice, setNotice] = useState("");
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const parts = useMemo(() => {
    const cleanText = turn.message.content
      .replace(/\[\d+\]/g, "")
      .replace(/[`#*>|]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const matched = cleanText.match(/[^。！？；;\n]{1,180}[。！？；;]?/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
    return matched.length ? matched : (cleanText ? [cleanText] : []);
  }, [turn.message.content]);

  useEffect(() => () => {
    utteranceRef.current = null;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, [turn.message.id]);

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
    if (!parts.length) {
      setNotice("这段回答没有可朗读的文本。");
      return;
    }
    const engine = window.speechSynthesis;
    engine.cancel();
    setNotice("");

    const allVoices = engine.getVoices();
    const isZh = /[\u3400-\u9fff]/.test(parts[0]);
    const prefix = isZh ? "zh" : "en";
    const voice = allVoices.find((v) => v.localService && v.lang.toLowerCase().startsWith(prefix))
      ?? allVoices.find((v) => v.lang.toLowerCase().startsWith(prefix))
      ?? allVoices[0];

    const runStep = (idx: number) => {
      if (idx >= parts.length) {
        utteranceRef.current = null;
        setStatus("idle");
        setPartIndex(0);
        return;
      }
      setPartIndex(idx);
      const speech = new SpeechSynthesisUtterance(parts[idx]);
      if (voice) {
        speech.voice = voice;
        speech.lang = voice.lang;
      } else {
        speech.lang = isZh ? "zh-CN" : "en-US";
      }
      speech.rate = playbackRate;
      speech.onend = () => {
        if (utteranceRef.current === speech) runStep(idx + 1);
      };
      speech.onerror = (event) => {
        if (utteranceRef.current !== speech) return;
        utteranceRef.current = null;
        setStatus("idle");
        if (event.error !== "interrupted" && event.error !== "canceled") {
          setNotice("设备未能启动语音朗读，请检查系统语音输出设置。");
        }
      };
      utteranceRef.current = speech;
      engine.speak(speech);
    };

    setStatus("playing");
    runStep(startIdx);
  }

  function togglePlayPause() {
    if (status === "idle") {
      speakFrom(partIndex);
      return;
    }
    const engine = window.speechSynthesis;
    if (status === "playing") {
      engine.pause();
      setStatus("paused");
    } else {
      engine.resume();
      setStatus("playing");
    }
  }

  return (
    <div className={t.studio}>
      <div className={t.actions}>
        <button type="button" className={p.ghostBtn} onClick={() => { stopPlayback(); onClose(); }}>← 返回 Studio</button>
        <div className={t.speedGroup} role="group" aria-label="朗读倍速">
          {[0.85, 1, 1.25, 1.5].map((r) => (
            <button
              key={r}
              type="button"
              className={t.speedBtn}
              data-active={rate === r ? "true" : undefined}
              onClick={() => {
                setRate(r);
                if (status === "playing") speakFrom(partIndex, r);
              }}
            >
              {r}x
            </button>
          ))}
        </div>
      </div>

      <h3>语音播报</h3>
      <p className={t.question}>{turn.question}</p>

      <div className={t.audioCard}>
        <div className={t.audioControls}>
          <button type="button" className={p.primaryBtn} onClick={togglePlayPause}>
            {status === "playing" ? <><IconPause size={13} /> 暂停</> : <><IconPlay size={13} /> {status === "paused" ? "继续" : "开始朗读"}</>}
          </button>
          {status !== "idle" && (
            <button type="button" className={p.outlineBtn} onClick={stopPlayback}>
              <IconStop size={12} /> 停止
            </button>
          )}
          <span className={t.audioProgress}>{parts.length ? `${partIndex + 1} / ${parts.length} 段` : "无内容"}</span>
        </div>

        {notice && <p role="status" className={s.notice}>{notice}</p>}

        <div className={t.audioTranscript}>
          {parts.map((seg, idx) => (
            <button
              key={idx}
              type="button"
              className={t.audioSegment}
              data-active={status !== "idle" && idx === partIndex ? "true" : undefined}
              onClick={() => speakFrom(idx)}
            >
              {seg}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Dispatcher ───────────────────────────────────────────────────────────

function ArtifactBody({
  turn,
  format,
  content,
  openCitation,
}: {
  turn: StudioTurn;
  format: AiFormat;
  content?: Record<string, unknown>;
  openCitation: OpenCitation;
}) {
  const citations = turn.message.citations ?? [];
  if (!content || !isValidStructuredPayload(format, content)) {
    return <p className={s.muted}>正在升级或准备结构化内容，如未自动刷新请点击右上角「重新生成」。</p>;
  }
  switch (format) {
    case "brief":
      return <BriefView content={content as unknown as BriefContent} citations={citations} openCitation={openCitation} />;
    case "outline":
      return <OutlineView content={content as unknown as OutlineContent} citations={citations} openCitation={openCitation} />;
    case "report":
      return <ReportView content={content as unknown as ReportContent} citations={citations} openCitation={openCitation} />;
    case "map":
      return <MindMapView content={content as unknown as MapContent} citations={citations} openCitation={openCitation} />;
    case "infographic":
      return <InfographicView content={content as unknown as InfographicContent} citations={citations} openCitation={openCitation} />;
    case "slides":
      return <SlidesView content={content as unknown as SlidesContent} citations={citations} openCitation={openCitation} />;
    case "cards":
      return <CardsView content={content as unknown as CardsContent} citations={citations} openCitation={openCitation} />;
    case "quiz":
      return <QuizView content={content as unknown as QuizContent} citations={citations} openCitation={openCitation} />;
  }
}

// ── Main Studio Component ────────────────────────────────────────────────

export function PublicNotebookStudio({ demo, api, sessionId, notes, turns, requestedId, openCitation, onNoteCreated }: Props) {
  const [shared, setShared] = useState<SharedArtifact[]>([]);
  const [choice, setChoice] = useState<string>();
  const [active, setActive] = useState<string>();
  const [readoutTurnId, setReadoutTurnId] = useState<string>();
  const [draft, setDraft] = useState<{ title: string; content: string }>();
  const [savingNote, setSavingNote] = useState(false);
  const [notice, setNotice] = useState("");
  const [generating, setGenerating] = useState<string>();
  const [showOtherTurns, setShowOtherTurns] = useState(false);
  const loads = useRef<AbortController | null>(null);
  const genAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    loads.current?.abort();
    const controller = new AbortController();
    loads.current = controller;
    api.artifacts(controller.signal).then(({ artifacts: rows }) => {
      if (controller.signal.aborted) return;
      setShared(rows.flatMap((row) => row.turn_id
        ? [{ id: row.id, turnId: row.turn_id, format: row.format, title: row.title, content: row.content as Record<string, unknown> }] : []));
    }).catch((error) => {
      if (!controller.signal.aborted && !demo) setNotice(`产物暂时无法同步：${error instanceof Error ? error.message : "请重试"}`);
    });
    return () => controller.abort();
  }, [api, demo, turns.length]);

  const selected = turns.find(({ message }) => message.id === (choice ?? requestedId)) ?? turns[0];
  const current = shared.find(({ id }) => id === active);
  const result = current && turns.find(({ message }) => message.id === current.turnId);
  const label = formats.find(({ id }) => id === current?.format)?.label;

  function upsertShared(row: { id: string; turn_id?: string | null; format: string; title: string; content: object }, fallbackTurnId: string) {
    const item: SharedArtifact = {
      id: row.id,
      turnId: row.turn_id ?? fallbackTurnId,
      format: row.format,
      title: row.title,
      content: row.content as Record<string, unknown>,
    };
    setShared((prev) => [item, ...prev.filter((entry) => entry.id !== item.id && !(entry.turnId === item.turnId && entry.format === item.format))]);
    return item;
  }

  function runGenerate(turnId: string, format: AiFormat, force = false) {
    if (generating) return;
    genAbort.current?.abort();
    const controller = new AbortController();
    genAbort.current = controller;
    setGenerating(format);
    setNotice("");
    const fmtLabel = formats.find(({ id }) => id === format)?.label ?? "产物";
    void api.generateArtifact(turnId, format, sessionId, controller.signal, force)
      .then(({ artifact }) => {
        if (controller.signal.aborted) return;
        const saved = upsertShared(artifact, turnId);
        setActive(saved.id);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setNotice(`${fmtLabel}暂时无法生成：${error instanceof Error ? error.message : "请重试"}`);
      })
      .finally(() => {
        if (genAbort.current === controller) genAbort.current = null;
        setGenerating(undefined);
      });
  }

  function handleFormatClick(format: Format) {
    if (!selected) return;
    const messageId = selected.message.id;
    if (format === "readout") {
      setActive(undefined);
      setDraft(undefined);
      setReadoutTurnId(messageId);
      return;
    }
    if (format === "note") {
      setReadoutTurnId(undefined);
      setActive(undefined);
      setDraft({ title: selected.question.slice(0, 80), content: `> ${selected.question}\n\n${selected.message.content}` });
      return;
    }
    const existing = shared.find((entry) => entry.turnId === messageId && entry.format === format);
    if (existing && isValidStructuredPayload(format, existing.content)) {
      setActive(existing.id);
      return;
    }
    runGenerate(messageId, format, false);
  }

  function openSavedArtifact(entry: SharedArtifact) {
    if (isAiFormat(entry.format) && !isValidStructuredPayload(entry.format, entry.content)) {
      runGenerate(entry.turnId, entry.format, false);
      return;
    }
    setActive(entry.id);
  }

  // Inline Readout Player View
  const readoutTurn = readoutTurnId ? turns.find(({ message }) => message.id === readoutTurnId) : undefined;
  if (readoutTurn) {
    return <ReadoutPlayer turn={readoutTurn} onClose={() => setReadoutTurnId(undefined)} />;
  }

  // Note Editor View
  if (draft) {
    return (
      <form
        className={t.studio}
        onSubmit={(event) => {
          event.preventDefault();
          const title = draft.title.trim();
          const body = draft.content.trim();
          if (!title || !body || savingNote) return;
          if (!api.createNote) {
            setNotice("当前模式暂不支持保存笔记。");
            return;
          }
          setSavingNote(true);
          setNotice("");
          void api.createNote(title, body, sessionId, new AbortController().signal)
            .then(({ note }) => {
              onNoteCreated?.(note);
              setDraft(undefined);
            })
            .catch((error) => setNotice(`笔记保存失败：${error instanceof Error ? error.message : "请重试"}`))
            .finally(() => setSavingNote(false));
        }}
      >
        <div className={t.actions}>
          <button type="button" className={p.ghostBtn} onClick={() => setDraft(undefined)}>← 返回 Studio</button>
        </div>
        {notice && <p role="status" className={s.notice}>{notice}</p>}
        <label className={t.turnPicker}>
          <span className={t.turnPickerLabel}>笔记标题</span>
          <input value={draft.title} maxLength={120} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
        </label>
        <label className={t.turnPicker}>
          <span className={t.turnPickerLabel}>笔记正文</span>
          <textarea rows={8} value={draft.content} maxLength={8000} onChange={(event) => setDraft({ ...draft, content: event.target.value })} />
        </label>
        <button type="submit" className={p.primaryBtn} disabled={savingNote || !draft.title.trim() || !draft.content.trim()}>
          {savingNote ? "保存中…" : "保存为研究笔记"}
        </button>
      </form>
    );
  }

  // Open AI Artifact View
  if (current && isAiFormat(current.format)) {
    const canExport = current.format === "brief" || current.format === "report";
    const isRegenerating = generating === current.format;
    return (
      <div className={t.studio}>
        <div className={t.actions}>
          <button type="button" className={p.ghostBtn} onClick={() => setActive(undefined)}>← 返回 Studio</button>
          <div className={t.detailActions}>
            {result && canExport && (
              <button
                type="button"
                className={p.ghostBtn}
                onClick={() => downloadArtifactMarkdown(result, current.format as AiFormat, label ?? "产物", current.content)}
              >
                <IconDownload size={13} /> 导出
              </button>
            )}
            <button
              type="button"
              className={p.ghostBtn}
              disabled={Boolean(generating)}
              onClick={() => runGenerate(current.turnId, current.format as AiFormat, true)}
            >
              <IconRefresh size={13} /> {isRegenerating ? "重生成中…" : "重新生成"}
            </button>
          </div>
        </div>
        {notice && <p role="status" className={s.notice}>{notice}</p>}
        <div className={t.detailHead}>
          <span className={t.detailFormatTag}><FormatIcon format={current.format} /> {label}</span>
          <h3>{stripFormatPrefix(current.title, label)}</h3>
        </div>
        {result ? (
          <>
            <p className={t.question}>问：{result.question}</p>
            <ArtifactBody
              key={`${active}:${JSON.stringify(current.content ?? {}).length}`}
              turn={result}
              format={current.format}
              content={current.content}
              openCitation={openCitation}
            />
          </>
        ) : (
          <p className={s.muted}>对应的问答记录已不可用。</p>
        )}
      </div>
    );
  }

  // Main Studio Grid
  const analysisFormats = formats.filter((item) => item.group === "analysis");
  const studyFormats = formats.filter((item) => item.group === "study");

  const validTurnIds = new Set(turns.map((item) => item.message.id));
  const availableArtifacts = shared.filter((entry) => isAiFormat(entry.format) && validTurnIds.has(entry.turnId));
  const currentTurnArtifacts = selected ? availableArtifacts.filter((entry) => entry.turnId === selected.message.id) : [];
  const otherTurnArtifacts = selected ? availableArtifacts.filter((entry) => entry.turnId !== selected.message.id) : availableArtifacts;

  const renderFormatCard = ({ id, label: fmtLabel, description, tone }: typeof formats[number]) => {
    const sharedEntry = selected && isAiFormat(id)
      ? shared.find((entry) => entry.turnId === selected.message.id && entry.format === id && isValidStructuredPayload(id, entry.content))
      : undefined;
    const isGenerating = generating === id;
    const disabled = !selected || (Boolean(generating) && id !== "readout" && id !== "note");
    return (
      <button
        key={id}
        type="button"
        className={t.formatCard}
        data-tone={tone}
        data-done={sharedEntry ? "true" : undefined}
        disabled={disabled}
        onClick={() => handleFormatClick(id)}
      >
        <div className={t.formatHead}>
          <span className={t.formatTitle}>
            <span className={t.formatIcon}><FormatIcon format={id} /></span>
            <strong>{fmtLabel}</strong>
          </span>
          {(isGenerating || sharedEntry) && (
            <span className={t.formatBadge}>{isGenerating ? "生成中" : "可查看"}</span>
          )}
        </div>
        <small>{description}</small>
      </button>
    );
  };

  return (
    <div className={t.studio}>
      <div className={t.topBar}>
        <span className={t.topHint}>研究工作台</span>
        <button
          type="button"
          className={p.ghostBtn}
          onClick={() => setDraft({ title: "", content: "" })}
        >
          <IconPlus size={13} /> 新建笔记
        </button>
      </div>

      {notice && <p role="status" className={s.notice}>{notice}</p>}

      {turns.length > 0 ? (
        <label className={t.turnPicker}>
          <span className={t.turnPickerLabel}>基于哪轮回答</span>
          <div className={t.selectWrap}>
            <select value={selected?.message.id} onChange={(event) => setChoice(event.target.value)}>
              {turns.map(({ message, question }) => <option key={message.id} value={message.id}>{question}</option>)}
            </select>
            <IconChevronDown size={14} className={t.selectArrow} />
          </div>
        </label>
      ) : (
        <p className={s.muted}>完成一轮问答后，可基于回答生成简报、核验、导图或测验。</p>
      )}

      <div className={t.formatGroup}>
        <div className={t.groupLabel}>分析与表达</div>
        <div className={t.formats}>{analysisFormats.map(renderFormatCard)}</div>
      </div>

      <div className={t.formatGroup}>
        <div className={t.groupLabel}>学习与沉淀</div>
        <div className={t.formats}>{studyFormats.map(renderFormatCard)}</div>
      </div>

      {availableArtifacts.length > 0 && (
        <section className={t.saved} aria-labelledby="public-studio-artifacts">
          <div className={t.savedHead}>
            <h3 id="public-studio-artifacts">
              {currentTurnArtifacts.length > 0 ? "本轮已生成" : "已生成产物"}
            </h3>
            <span className={p.countBadge}>{currentTurnArtifacts.length || availableArtifacts.length}</span>
          </div>

          {(currentTurnArtifacts.length > 0 ? currentTurnArtifacts : otherTurnArtifacts).map((entry) => {
            const fmtLabel = formats.find(({ id }) => id === entry.format)?.label ?? entry.format;
            const cleanTitle = stripFormatPrefix(entry.title, fmtLabel);
            const isLegacy = !isValidStructuredPayload(entry.format, entry.content);
            return (
              <button key={entry.id} type="button" className={t.savedItem} onClick={() => openSavedArtifact(entry)}>
                <span className={t.formatIcon}><FormatIcon format={entry.format} /></span>
                <div className={t.savedMeta}>
                  <strong>{fmtLabel}</strong>
                  <small>{isLegacy ? `${cleanTitle}（点击升级）` : cleanTitle}</small>
                </div>
                <IconChevronRight size={13} className={t.savedArrow} />
              </button>
            );
          })}

          {currentTurnArtifacts.length > 0 && otherTurnArtifacts.length > 0 && (
            <>
              <button
                type="button"
                className={t.otherTurnsToggle}
                aria-expanded={showOtherTurns}
                onClick={() => setShowOtherTurns((v) => !v)}
              >
                <span>其他问答产物 ({otherTurnArtifacts.length})</span>
                <IconChevronDown size={13} className={!showOtherTurns ? t.chevronClosed : undefined} />
              </button>
              {showOtherTurns && otherTurnArtifacts.map((entry) => {
                const fmtLabel = formats.find(({ id }) => id === entry.format)?.label ?? entry.format;
                const cleanTitle = stripFormatPrefix(entry.title, fmtLabel);
                return (
                  <button key={entry.id} type="button" className={t.savedItem} onClick={() => openSavedArtifact(entry)}>
                    <span className={t.formatIcon}><FormatIcon format={entry.format} /></span>
                    <div className={t.savedMeta}>
                      <strong>{fmtLabel}</strong>
                      <small>{cleanTitle}</small>
                    </div>
                    <IconChevronRight size={13} className={t.savedArrow} />
                  </button>
                );
              })}
            </>
          )}
        </section>
      )}

      {(notes?.length ?? 0) > 0 && (
        <section className={t.saved} aria-labelledby="public-studio-notes">
          <div className={t.savedHead}>
            <h3 id="public-studio-notes">研究笔记</h3>
            <span className={p.countBadge}>{notes!.length}</span>
          </div>
          {notes!.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={t.savedItem}
              onClick={(event) => openCitation({ n: 0, source_id: entry.id, title: entry.title, url: "" }, event.currentTarget)}
            >
              <span className={t.formatIcon}><IconPen size={14} /></span>
              <div className={t.savedMeta}>
                <strong>{entry.title}</strong>
                <small>{entry.excerpt ? entry.excerpt.replace(/\s+/g, " ") : "点击查看笔记正文"}</small>
              </div>
              <IconChevronRight size={13} className={t.savedArrow} />
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
