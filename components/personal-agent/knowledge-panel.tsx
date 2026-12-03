"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArtifactBody,
  isStudioAiFormat,
  isValidStudioPayload,
  type StudioCitationItem,
} from "@/components/studio/artifact-renderer";
import { HandoffMonitorsModal, type MonitorHandoffSource } from "@/components/studio/handoff-monitors-modal";
import {
  createKnowledge,
  deleteKnowledge,
  suggestKnowledgeNextSteps,
  updateKnowledge,
  uploadKnowledgeReport,
  type KnowledgeGapDiagnosis,
} from "@/lib/financial-bot/client";
import type { KnowledgeItem } from "@/lib/financial-bot/types";
import s from "./personal-agent.module.css";

const KIND_LABELS: Record<string, string> = {
  qa_note: "研究问答",
  manual_note: "手工笔记",
  uploaded_report: "研报文档",
  deep_research: "Deep Research",
  studio_brief: "研究简报",
  studio_outline: "证据核验",
  studio_report: "深度报告",
  studio_map: "思维导图",
  studio_infographic: "信息图",
  studio_slides: "演示提纲",
  studio_cards: "复习卡片",
  studio_quiz: "数字测验",
  studio_table: "对比表格",
};

function studioFormatFromKind(kind: string): string {
  return kind.startsWith("studio_") ? kind.slice(7) : kind;
}

function toStudioCitations(refs: Array<Record<string, unknown>>): StudioCitationItem[] {
  return refs.map((ref, idx) => ({
    n: typeof ref.n === "number" ? ref.n : idx + 1,
    title: typeof ref.title === "string" ? ref.title : typeof ref.source === "string" ? ref.source : `来源 ${idx + 1}`,
    locator: typeof ref.locator === "string" ? ref.locator : undefined,
    quote: typeof ref.quote === "string" ? ref.quote : undefined,
    url: typeof ref.url === "string" ? ref.url : null,
  }));
}

type GuideSection = {
  title?: string;
  page_start?: number;
  page_end?: number;
  highlight?: string;
};

export function KnowledgePanel({
  botId,
  items,
  selectedIds = [],
  onToggleSelectId,
  onClearSelection,
  onReload,
  onAskFromKnowledge,
  onNotice,
  onError,
}: {
  botId: string;
  items: KnowledgeItem[];
  selectedIds?: string[];
  onToggleSelectId?: (id: string) => void;
  onClearSelection?: () => void;
  onReload: (q?: string) => Promise<void>;
  onAskFromKnowledge: (prompt: string) => void;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "uploaded_report" | "deep_research" | "studio" | "qa_note" | "manual_note">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [symbol, setSymbol] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);

  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [showScopeGuide, setShowScopeGuide] = useState(false);
  const [gapLoading, setGapLoading] = useState(false);
  const [gapDiagnosis, setGapDiagnosis] = useState<KnowledgeGapDiagnosis | null>(null);

  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [editContent, setEditContent] = useState("");
  const [handoffSource, setHandoffSource] = useState<MonitorHandoffSource | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (kindFilter === "studio" && !item.kind.startsWith("studio_")) return false;
      if (kindFilter === "uploaded_report" && item.kind !== "uploaded_report") return false;
      if (kindFilter === "deep_research" && item.kind !== "deep_research") return false;
      if (kindFilter === "qa_note" && item.kind !== "qa_note") return false;
      if (kindFilter === "manual_note" && item.kind !== "manual_note") return false;
      if (!q) return true;
      const hay = `${item.title} ${item.summary} ${item.symbol || ""} ${(item.tags || []).join(" ")} ${item.content}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, query, kindFilter]);

  const selected = useMemo(
    () => items.find((i) => i.id === selectedId) ?? null,
    [items, selectedId],
  );

  async function processUploadedFile(file: File) {
    if (uploading) return;
    setUploading(true);
    setUploadStage(`正在读取并解析《${file.name}》页码与章节…`);
    try {
      const res = await uploadKnowledgeReport(file, {
        symbol: symbol.trim() || undefined,
        botId: botId || undefined,
      });
      await onReload();
      setSelectedId(res.item.id);
      onNotice(`已解析《${res.item.title}》并生成来源导读与关键追问`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      setUploadStage("");
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processUploadedFile(file);
  }

  async function handleRunGapDiagnosis() {
    if (gapLoading) return;
    setGapLoading(true);
    try {
      const diag = await suggestKnowledgeNextSteps({
        botId: botId || undefined,
        knowledgeIds: selectedIds.length > 0 ? selectedIds : undefined,
      });
      setGapDiagnosis(diag);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setGapLoading(false);
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !content.trim() || saving) return;
    setSaving(true);
    try {
      const tags = tagsText.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean).slice(0, 12);
      const res = await createKnowledge({
        title: title.trim(),
        kind: "manual_note",
        content: content.trim(),
        summary: content.trim().slice(0, 140),
        symbol: symbol.trim().toUpperCase() || null,
        tags,
        botId: botId || null,
      });
      setShowCreate(false);
      setTitle("");
      setSymbol("");
      setTagsText("");
      setContent("");
      setSelectedId(res.item.id);
      await onReload();
      onNotice("已保存到个人研究知识库");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveEdit(item: KnowledgeItem) {
    if (!editTitle.trim() || !editContent.trim() || saving) return;
    setSaving(true);
    try {
      await updateKnowledge(item.id, {
        title: editTitle.trim(),
        summary: editSummary.trim(),
        content: editContent.trim(),
      });
      setEditing(false);
      await onReload();
      onNotice("已更新知识库笔记");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(item: KnowledgeItem) {
    setSaving(true);
    try {
      await deleteKnowledge(item.id);
      if (selectedId === item.id) setSelectedId(null);
      if (selectedIds.includes(item.id)) onToggleSelectId?.(item.id);
      await onReload();
      onNotice(`已删除笔记《${item.title}》`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const studioFmt = selected ? studioFormatFromKind(selected.kind) : "";
  const canRenderStudio = Boolean(
    selected &&
      selected.structured &&
      isStudioAiFormat(studioFmt) &&
      isValidStudioPayload(studioFmt, selected.structured),
  );
  const selectedGuide =
    selected && selected.structured && (selected.kind === "uploaded_report" || selected.kind === "deep_research")
      ? (selected.structured as {
          page_count?: number;
          chunk_count?: number;
          key_points?: string[];
          suggested_questions?: string[];
          sections?: GuideSection[];
        })
      : null;

  return (
    <div className={s.panelBody}>
      <div className={s.panelToolbar}>
        <span className={s.sectionLabel}>个人知识库 ({items.length})</span>
        <div className={s.railActions}>
          <button
            type="button"
            className={s.smallBtn}
            data-active="true"
            title="启动 6 阶段全网多轮检索深度研报引擎（非普通深度思考）"
            onClick={() => {
              const params = new URLSearchParams({ bot: botId });
              if (symbol.trim()) params.set("symbol", symbol.trim());
              router.push(`/research?${params.toString()}`);
            }}
          >
            深度研报（非深度思考）
          </button>
          <button
            type="button"
            className={s.primaryBtn}
            style={{ padding: "4px 10px", fontSize: 12 }}
            onClick={() => setShowCreate((v) => !v)}
          >
            {showCreate ? "收起" : "+ 新建笔记"}
          </button>
        </div>
      </div>

      {/* N1: 研报 / 财报拖拽上传区 */}
      <div
        className={s.uploadDropzone}
        data-drag={dragActive ? "true" : undefined}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.txt,.md"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void processUploadedFile(f);
            e.target.value = "";
          }}
        />
        <div className={s.itemHead}>
          <strong>{uploading ? uploadStage : "拖拽或上传 PDF / TXT / MD 研报或财报"}</strong>
          <button
            type="button"
            className={s.smallBtn}
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? "解析中…" : "选择文件"}
          </button>
        </div>
        <div className={s.uploadSubRow}>
          <span>自动解析章节并生成「来源导读摘要 + 关键追问 + 标的/标签」</span>
          <Link href="/guide" style={{ color: "var(--indigo)", fontWeight: 600 }}>
            200 页研报演示引导 →
          </Link>
        </div>
      </div>

      {/* N2: 勾选指定来源定向问答栏 + N4 研究缺口诊断 */}
      <div className={s.scopeStatusCard}>
        <div className={s.itemHead}>
          <span className={s.itemTitle} style={{ fontSize: 12 }}>
            {selectedIds.length > 0
              ? `已锁定 ${selectedIds.length} 份定向来源参与回答`
              : "定向来源问答：未勾选（自动检索全部知识库）"}
          </span>
          <div className={s.railActions}>
            {selectedIds.length > 0 && onClearSelection && (
              <button type="button" className={s.smallBtn} onClick={onClearSelection}>
                清空
              </button>
            )}
            <button type="button" className={s.smallBtn} onClick={() => setShowScopeGuide((v) => !v)}>
              {showScopeGuide ? "收起指引" : "? 使用指引"}
            </button>
            <button type="button" className={s.smallBtn} data-active="true" disabled={gapLoading} onClick={handleRunGapDiagnosis}>
              {gapLoading ? "诊断中…" : "缺口诊断 (N4)"}
            </button>
          </div>
        </div>
        {showScopeGuide && (
          <p className={s.itemBody} style={{ marginTop: 4 }}>
            勾选下方任意研报或笔记前的复选框后，Personal-Agent 对话时将<strong>严格优先基于所选文档</strong>回答并标注来源，避免长文研究与无关笔记串台；配合「缺口诊断 (N4)」可一键补全排雷、对比表与盯盘闭环。
          </p>
        )}
      </div>

      {gapDiagnosis && (
        <div className={s.gapCard}>
          <div className={s.itemHead}>
            <strong>
              研究完备度诊断 {gapDiagnosis.symbol ? `· ${gapDiagnosis.symbol}` : ""}
            </strong>
            <span className={s.badge} data-tone={gapDiagnosis.coverage_score >= 80 ? "good" : "warn"}>
              覆盖度 {gapDiagnosis.coverage_score}%
            </span>
          </div>
          <div className={s.gapProgressTrack}>
            <div className={s.gapProgressFill} style={{ width: `${gapDiagnosis.coverage_score}%` }} />
          </div>
          {gapDiagnosis.gaps.length > 0 && (
            <div className={s.itemMeta}>
              <span>缺失维度：</span>
              {gapDiagnosis.gaps.map((g) => (
                <span key={g} className={s.badge} data-tone="warn">{g}</span>
              ))}
            </div>
          )}
          <div style={{ display: "grid", gap: 6 }}>
            {gapDiagnosis.suggestions.map((sug) => (
              <div key={sug.id} className={s.gapSuggestionRow}>
                <div style={{ minWidth: 0 }}>
                  <div className={s.itemTitle} style={{ fontSize: 12 }}>
                    <span className={s.badge} data-tone="indigo" style={{ marginRight: 5 }}>{sug.badge}</span>
                    {sug.title}
                  </div>
                  <small className={s.mutedText}>{sug.reason}</small>
                </div>
                <button
                  type="button"
                  className={s.smallBtn}
                  data-active="true"
                  onClick={() => {
                    if (sug.action_type === "ask_agent" && sug.prompt) {
                      onAskFromKnowledge(sug.prompt);
                    } else if (sug.action_type === "deep_research") {
                      const params = new URLSearchParams({ bot: botId });
                      if (sug.prompt) params.set("q", sug.prompt);
                      if (symbol.trim()) params.set("symbol", symbol.trim());
                      router.push(`/research?${params.toString()}`);
                    } else if (sug.action_type === "upload_report") {
                      fileInputRef.current?.click();
                    } else if (sug.action_type === "handoff_monitor" && items[0]) {
                      setHandoffSource({
                        title: items[0].title,
                        content: items[0].content,
                        symbol: items[0].symbol || undefined,
                        format: items[0].kind,
                        structured: items[0].structured ?? null,
                      });
                    }
                  }}
                >
                  立即执行 →
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <input
        className={s.searchInput}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="按标题、标的或标签检索沉淀…"
        aria-label="搜索个人知识库"
      />

      <div className={s.filterPills}>
        {(
          [
            ["all", "全部"],
            ["uploaded_report", "研报文档"],
            ["deep_research", "Deep Research"],
            ["studio", "Studio 产物"],
            ["qa_note", "研究问答"],
            ["manual_note", "手工笔记"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={s.smallBtn}
            data-active={kindFilter === key ? "true" : undefined}
            onClick={() => setKindFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {showCreate && (
        <form className={s.formCard} onSubmit={handleCreate}>
          <div className={s.field}>
            <label htmlFor="kb-title">笔记标题</label>
            <input id="kb-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="如：腾讯视频号商业化跟踪要点" required />
          </div>
          <div className={s.formRow}>
            <div className={s.field}>
              <label htmlFor="kb-sym">关联标的（可选）</label>
              <input id="kb-sym" value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="00700.HK" />
            </div>
            <div className={s.field}>
              <label htmlFor="kb-tags">标签（逗号分隔）</label>
              <input id="kb-tags" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="广告, 回购" />
            </div>
          </div>
          <div className={s.field}>
            <label htmlFor="kb-body">研究结论与依据</label>
            <textarea id="kb-body" rows={4} value={content} onChange={(e) => setContent(e.target.value)} required />
          </div>
          <div className={s.itemActions}>
            <button type="submit" className={s.primaryBtn} disabled={saving || !title.trim() || !content.trim()}>
              {saving ? "保存中…" : "保存笔记"}
            </button>
            <button type="button" className={s.smallBtn} onClick={() => setShowCreate(false)}>取消</button>
          </div>
        </form>
      )}

      {selected ? (
        <div className={s.drawerCard}>
          <div className={s.itemHead}>
            <button type="button" className={s.smallBtn} onClick={() => { setSelectedId(null); setEditing(false); }}>
              ← 返回列表
            </button>
            <div className={s.railActions}>
              {onToggleSelectId && (
                <button
                  type="button"
                  className={s.smallBtn}
                  data-active={selectedIds.includes(selected.id) ? "true" : undefined}
                  onClick={() => onToggleSelectId(selected.id)}
                >
                  {selectedIds.includes(selected.id) ? "✓ 已选为定向来源" : "勾选为定向来源"}
                </button>
              )}
              <button
                type="button"
                className={s.smallBtn}
                onClick={() => {
                  setEditing((v) => !v);
                  setEditTitle(selected.title);
                  setEditSummary(selected.summary || "");
                  setEditContent(selected.content);
                }}
              >
                {editing ? "取消编辑" : "编辑"}
              </button>
              <button type="button" className={s.dangerBtn} style={{ padding: "3px 8px", fontSize: 11.5 }} disabled={saving} onClick={() => handleDelete(selected)}>
                删除
              </button>
            </div>
          </div>

          {editing ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <input className={s.searchInput} value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
              <input className={s.searchInput} value={editSummary} onChange={(e) => setEditSummary(e.target.value)} placeholder="核心摘要" />
              <textarea
                rows={6}
                value={editContent}
                onChange={(e) => setEditContent(e.target.value)}
                style={{ width: "100%", padding: 8, borderRadius: 8, border: "1px solid var(--border-strong)", fontSize: 12.5 }}
              />
              <button type="button" className={s.primaryBtn} disabled={saving} onClick={() => handleSaveEdit(selected)}>
                保存修改
              </button>
            </div>
          ) : (
            <>
              <div>
                <div className={s.itemTitle} style={{ fontSize: 15 }}>{selected.title}</div>
                <div className={s.itemMeta} style={{ marginTop: 4 }}>
                  <span className={s.badge} data-tone="indigo">{KIND_LABELS[selected.kind] || selected.kind}</span>
                  {selected.symbol && <span className={s.badge} data-tone="good">{selected.symbol}</span>}
                  {selected.tags.map((tag) => <span key={tag} className={s.badge}>#{tag}</span>)}
                </div>
              </div>

              {selectedGuide && (
                <div className={s.sourceGuideBox}>
                  {selectedGuide.page_count && (
                    <div className={s.itemMeta}>
                      <span>页数：{selectedGuide.page_count} 页</span>
                      {selectedGuide.chunk_count && <span>· 切分块：{selectedGuide.chunk_count}</span>}
                    </div>
                  )}
                  {(selectedGuide.suggested_questions?.length ?? 0) > 0 && (
                    <div>
                      <div className={s.sectionLabel} style={{ marginBottom: 5 }}>关键追问（点击直接提问）</div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                        {selectedGuide.suggested_questions!.map((q, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className={s.smallBtn}
                            onClick={() => {
                              if (!selectedIds.includes(selected.id)) onToggleSelectId?.(selected.id);
                              onAskFromKnowledge(q);
                            }}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {canRenderStudio && selected.structured ? (
                <ArtifactBody
                  format={studioFmt as Parameters<typeof ArtifactBody>[0]["format"]}
                  content={selected.structured}
                  citations={toStudioCitations(selected.source_refs || [])}
                />
              ) : (
                <div className={s.markdownBody}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{selected.content}</ReactMarkdown>
                </div>
              )}

              <div className={s.itemActions}>
                <button
                  type="button"
                  className={s.primaryBtn}
                  onClick={() => {
                    if (!selectedIds.includes(selected.id)) onToggleSelectId?.(selected.id);
                    onAskFromKnowledge(
                      `基于我个人知识库中的《${selected.title}》${selected.symbol ? `（${selected.symbol}）` : ""}，请结合最新市场与财报数据做进一步跟踪分析：`,
                    );
                  }}
                >
                  锁定来源并追问 →
                </button>
                <button
                  type="button"
                  className={s.smallBtn}
                  onClick={() =>
                    setHandoffSource({
                      title: selected.title,
                      content: selected.content,
                      symbol: selected.symbol || undefined,
                      format: selected.kind,
                      structured: selected.structured ?? null,
                    })
                  }
                >
                  提炼为盯盘任务
                </button>
              </div>
            </>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className={s.emptySmall}>
          知识库暂无匹配内容。你可以直接在上方拖拽上传 PDF/TXT 研报、运行 Google Deep Research，或在 Chat-Bot 中生成 Studio 卡片后点击「保存到笔记」。
        </div>
      ) : (
        filtered.map((item) => {
          const isChecked = selectedIds.includes(item.id);
          return (
            <div key={item.id} className={s.itemCard} data-selected={isChecked ? "true" : undefined}>
              <div className={s.itemHead}>
                <div style={{ display: "flex", alignItems: "center", gap: 7, flex: 1, minWidth: 0 }}>
                  {onToggleSelectId && (
                    <input
                      type="checkbox"
                      checked={isChecked}
                      aria-label={`勾选来源 ${item.title}`}
                      onChange={() => onToggleSelectId(item.id)}
                    />
                  )}
                  <button
                    type="button"
                    style={{ border: "none", background: "transparent", padding: 0, textAlign: "left", flex: 1, minWidth: 0 }}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <div className={s.itemTitle}>{item.title}</div>
                  </button>
                </div>
                <span className={s.badge} data-tone="indigo">{KIND_LABELS[item.kind] || item.kind}</span>
              </div>
              <div className={s.itemMeta}>
                {item.symbol && <span className={s.badge} data-tone="good">{item.symbol}</span>}
                {item.tags.slice(0, 4).map((tag) => <span key={tag} className={s.badge}>#{tag}</span>)}
              </div>
              {(item.summary || item.content) && (
                <p className={s.itemBody}>{(item.summary || item.content).slice(0, 140)}</p>
              )}
              <div className={s.itemActions}>
                <button type="button" className={s.smallBtn} data-active="true" onClick={() => setSelectedId(item.id)}>
                  导读与详情
                </button>
                <button
                  type="button"
                  className={s.smallBtn}
                  onClick={() => {
                    if (!isChecked) onToggleSelectId?.(item.id);
                    onAskFromKnowledge(
                      `严格结合所选资料《${item.title}》${item.symbol ? `（${item.symbol}）` : ""}，请帮我分析核心论点与风险：`,
                    );
                  }}
                >
                  锁定追问
                </button>
              </div>
            </div>
          );
        })
      )}

      {handoffSource && (
        <HandoffMonitorsModal
          source={handoffSource}
          onClose={() => setHandoffSource(null)}
          onCreated={(cnt) => onNotice(`已将《${handoffSource.title}》拆解并激活 ${cnt} 条持续盯盘规则`)}
        />
      )}
    </div>
  );
}
