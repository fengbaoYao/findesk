"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { motion } from "framer-motion";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { suggestKnowledgeSave } from "@/lib/v2/api";
import { IconBookmark, IconCheck, IconSparkles, IconX } from "./icons";
import t from "./studio.module.css";

export type KnowledgeSeedDraft = {
  title: string;
  kind:
    | "qa_note"
    | "studio_brief"
    | "studio_report"
    | "studio_map"
    | "studio_infographic"
    | "studio_outline"
    | "studio_slides"
    | "studio_cards"
    | "studio_quiz"
    | "studio_table"
    | "deep_research"
    | "manual_note";
  content: string;
  summary?: string;
  symbol?: string;
  tags?: string[];
  structured?: Record<string, unknown> | null;
  source_refs?: Array<Record<string, unknown>>;
};

export function SaveKnowledgeModal({
  draft,
  autoReason,
  autoCategory,
  sourceQuery,
  sourceAnswer,
  onDisableAutoSuggest,
  onClose,
  onSaved,
}: {
  draft: KnowledgeSeedDraft;
  autoReason?: string;
  autoCategory?: string;
  sourceQuery?: string;
  sourceAnswer?: string;
  onDisableAutoSuggest?: () => void;
  onClose: () => void;
  onSaved?: (item: { id: string; title: string }) => void;
}) {
  const [title, setTitle] = useState(draft.title);
  const [symbol, setSymbol] = useState(draft.symbol ?? "");
  const [tags, setTags] = useState<string[]>(() => (draft.tags ?? []).filter(Boolean).slice(0, 8));
  const [tagDraft, setTagDraft] = useState("");
  const [summary, setSummary] = useState(draft.summary ?? "");
  const [content, setContent] = useState(draft.content);
  const [contentTab, setContentTab] = useState<"edit" | "preview">("edit");
  const [botId, setBotId] = useState("");
  const [bots, setBots] = useState<Array<{ id: string; name: string }>>([]);
  const [alsoMemory, setAlsoMemory] = useState(false);
  const [refining, setRefining] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedItem, setSavedItem] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/bots", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { bots?: Array<{ id: string; name: string }> } | null) => {
        if (!alive || !data?.bots?.length) return;
        setBots(data.bots);
        setBotId(data.bots[0].id);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  function addTagsFromInput(raw: string) {
    const incoming = raw
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!incoming.length) return;
    setTags((cur) => {
      const merged = [...cur];
      for (const item of incoming) {
        if (!merged.includes(item) && merged.length < 10) {
          merged.push(item);
        }
      }
      return merged;
    });
    setTagDraft("");
  }

  function handleTagKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === "," || e.key === "，") {
      e.preventDefault();
      addTagsFromInput(tagDraft);
    }
  }

  async function handleAiRefine() {
    if (refining) return;
    setRefining(true);
    setError("");
    try {
      const res = await suggestKnowledgeSave({
        query: sourceQuery || title || draft.title,
        answer: sourceAnswer || content || draft.content,
        symbol: symbol || undefined,
        force: true,
      });
      if (res.draft) {
        setTitle(res.draft.title);
        setSummary(res.draft.summary);
        setContent(res.draft.content);
        if (res.draft.tags.length > 0) {
          setTags(res.draft.tags.slice(0, 8));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI 提炼失败，请稍后重试");
    } finally {
      setRefining(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || !content.trim() || saving) return;
    setSaving(true);
    setError("");
    const finalTags = tagDraft.trim()
      ? Array.from(new Set([...tags, ...tagDraft.split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean)])).slice(0, 12)
      : tags;
    try {
      const res = await fetch("/api/knowledge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          kind: draft.kind,
          content: content.trim(),
          summary: summary.trim(),
          symbol: symbol.trim() || null,
          tags: finalTags,
          structured: draft.structured ?? null,
          source_refs: draft.source_refs ?? [],
          bot_id: botId || null,
          also_add_memory: alsoMemory,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as { item?: { id: string; title: string }; detail?: string };
      if (!res.ok || !payload.item) {
        throw new Error(payload.detail || `保存失败 (${res.status})`);
      }
      setSavedItem(payload.item);
      onSaved?.(payload.item);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      setSaving(false);
    }
  }

  const refCount = draft.source_refs?.length ?? 0;

  return (
    <div className={t.modalOverlay} role="dialog" aria-modal="true" aria-label="沉淀到个人知识库">
      <motion.div
        className={t.modalCard}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: "easeOut" }}
      >
        <div className={t.modalHeader}>
          <div className={t.modalBrand}>
            <span className={t.modalEmblem}>
              <IconBookmark size={16} />
            </span>
            <div>
              <h3>{autoReason ? "发现高价值投研结论，建议沉淀入库" : "沉淀到个人知识库"}</h3>
              <p>保存后将纳入 Personal-Agent 向量/索引库，跨会话自动检索参考</p>
            </div>
          </div>
          <button type="button" className={t.ghostBtn} onClick={onClose} aria-label="关闭">
            <IconX size={16} />
          </button>
        </div>

        {autoReason && !savedItem && (
          <div className={t.aiSuggestBanner}>
            <span className={t.aiSuggestTag}>
              <IconSparkles size={12} /> {autoCategory || "AI 推荐沉淀"}
            </span>
            <span>{autoReason}</span>
          </div>
        )}

        {savedItem ? (
          <div className={t.successBanner}>
            <div>
              <strong><IconCheck size={14} /> 已成功入库：《{savedItem.title}》</strong>
              <p style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.55 }}>
                这篇研究纪要已写入 Personal-Agent 知识库；后续提问相关标的或主题时会自动召回引用。
              </p>
            </div>
            <div className={t.modalFooter}>
              <button type="button" className={t.outlineBtn} onClick={onClose}>留在 Chat-Bot</button>
              <Link href="/agent?tab=knowledge" className={t.primaryBtn} style={{ textDecoration: "none" }}>
                前往 Personal-Agent 查看 →
              </Link>
            </div>
          </div>
        ) : (
          <form className={t.modalForm} onSubmit={handleSubmit}>
            {error && <p className={t.notice} role="alert">{error}</p>}

            <div className={t.titleBar}>
              <div className={t.field} style={{ flex: 1 }}>
                <label htmlFor="sk-title">笔记标题</label>
                <input
                  id="sk-title"
                  value={title}
                  maxLength={200}
                  placeholder="提炼一句清晰的研判主题"
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </div>
              <button
                type="button"
                className={t.aiRefineBtn}
                disabled={refining}
                onClick={handleAiRefine}
                title="调用大模型重新提炼更精炼的标题、标签、核心结论和结构化笔记"
              >
                <IconSparkles size={13} />
                {refining ? "提炼中…" : "AI 精炼整理"}
              </button>
            </div>

            <div className={t.fieldRow}>
              <div className={t.field}>
                <label htmlFor="sk-symbol">关联标的（可选）</label>
                <input
                  id="sk-symbol"
                  value={symbol}
                  maxLength={40}
                  placeholder="如 00700.HK / US.NVDA"
                  onChange={(e) => setSymbol(e.target.value)}
                />
              </div>
              <div className={t.field}>
                <label htmlFor="sk-bot">归属个人助手</label>
                <select id="sk-bot" value={botId} onChange={(e) => setBotId(e.target.value)}>
                  {bots.length === 0 ? <option value="">默认研究助手</option> : bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
            </div>

            <div className={t.field}>
              <div className={t.fieldHeadRow}>
                <label htmlFor="sk-tags-input">研究标签</label>
                {refCount > 0 && <span className={t.refCounter}>已附带 {refCount} 条可追溯来源</span>}
              </div>
              <div className={t.tagEditor}>
                {tags.map((tag) => (
                  <span key={tag} className={t.tagChip}>
                    <span>#{tag}</span>
                    <button
                      type="button"
                      className={t.tagChipDel}
                      aria-label={`移除标签 ${tag}`}
                      onClick={() => setTags((cur) => cur.filter((item) => item !== tag))}
                    >
                      ×
                    </button>
                  </span>
                ))}
                <input
                  id="sk-tags-input"
                  className={t.tagInlineInput}
                  value={tagDraft}
                  placeholder="+ 输入标签按回车添加"
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={handleTagKeyDown}
                  onBlur={() => addTagsFromInput(tagDraft)}
                />
              </div>
            </div>

            <div className={t.summaryCard}>
              <label htmlFor="sk-summary">一句话核心结论（用于快速召回预览）</label>
              <textarea
                id="sk-summary"
                rows={2}
                value={summary}
                maxLength={500}
                placeholder="提炼最重要的数据结论或观点判断…"
                onChange={(e) => setSummary(e.target.value)}
              />
            </div>

            <div className={t.field}>
              <div className={t.fieldHeadRow}>
                <label htmlFor="sk-content">结构化笔记正文</label>
                <div className={t.modalTabSwitch} role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={contentTab === "edit"}
                    className={t.modalTabBtn}
                    onClick={() => setContentTab("edit")}
                  >
                    编辑 Markdown
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={contentTab === "preview"}
                    className={t.modalTabBtn}
                    onClick={() => setContentTab("preview")}
                  >
                    排版预览
                  </button>
                </div>
              </div>
              {contentTab === "edit" ? (
                <textarea
                  id="sk-content"
                  rows={6}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  required
                />
              ) : (
                <div className={t.markdownPreviewBox}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{content || "*暂无内容*"}</ReactMarkdown>
                </div>
              )}
            </div>

            <label className={t.checkRow}>
              <input type="checkbox" checked={alsoMemory} onChange={(e) => setAlsoMemory(e.target.checked)} />
              <span>同时写入「已确认观点」到长期记忆（影响助手默认背景）</span>
            </label>

            <div className={t.modalFooterSplit}>
              <div>
                {autoReason && onDisableAutoSuggest && (
                  <button
                    type="button"
                    className={t.subtleTextBtn}
                    onClick={() => {
                      onDisableAutoSuggest();
                      onClose();
                    }}
                  >
                    本会话不再自动提醒
                  </button>
                )}
              </div>
              <div className={t.modalFooter}>
                <button type="button" className={t.outlineBtn} onClick={onClose}>
                  {autoReason ? "暂不保存" : "取消"}
                </button>
                <button type="submit" className={t.primaryBtn} disabled={saving || !title.trim() || !content.trim()}>
                  {saving ? "保存中…" : "确认沉淀入库"}
                </button>
              </div>
            </div>
          </form>
        )}
      </motion.div>
    </div>
  );
}
