"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  BotApiError,
  confirmCandidate,
  createMemory,
  deleteAllMemories,
  deleteMemory,
  dismissCandidate,
  getMemoryVersions,
  patchMemory,
} from "@/lib/financial-bot/client";
import type { MemoryCandidate, MemoryItem, MemoryResponse, MemoryVersion } from "@/lib/financial-bot/types";
import s from "./personal-agent.module.css";

const KIND_LABELS: Record<MemoryItem["kind"], string> = {
  confirmed_viewpoint: "核心观点",
  preference: "研究偏好",
  watch_object: "自选标的",
  holding: "持仓背景",
  research_question: "跟踪问题",
};

function makeIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function MemoryPanel({
  botId,
  memoryData,
  onReload,
  onNotice,
  onError,
}: {
  botId: string;
  memoryData: MemoryResponse | null;
  onReload: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [kindFilter, setKindFilter] = useState<"all" | MemoryItem["kind"]>("all");
  const [showAdd, setShowAdd] = useState(false);
  const [newKind, setNewKind] = useState<MemoryItem["kind"]>("confirmed_viewpoint");
  const [newText, setNewText] = useState("");
  const [newSource, setNewSource] = useState("");
  const [saving, setSaving] = useState(false);

  const [candidateDrafts, setCandidateDrafts] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [versionsById, setVersionsById] = useState<Record<string, MemoryVersion[]>>({});
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const memories = useMemo(() => memoryData?.memories ?? [], [memoryData]);
  const candidates = useMemo(() => memoryData?.pending_candidates ?? [], [memoryData]);
  const filtered = useMemo(
    () => (kindFilter === "all" ? memories : memories.filter((m) => m.kind === kindFilter)),
    [memories, kindFilter],
  );

  async function handleCreateMemory(e: FormEvent) {
    e.preventDefault();
    if (!newText.trim() || saving) return;
    setSaving(true);
    try {
      await createMemory({
        kind: newKind,
        text: newText.trim(),
        sourceText: newSource.trim() || undefined,
        botId: botId || undefined,
      });
      setNewText("");
      setNewSource("");
      setShowAdd(false);
      await onReload();
      onNotice("已录入长期记忆，后续问答会自动召回参考");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmCandidate(c: MemoryCandidate) {
    setBusyId(c.id);
    const finalText = (candidateDrafts[c.id] ?? c.proposed_text).trim();
    try {
      await confirmCandidate(c.id, {
        expectedVersion: c.version,
        finalText: finalText || c.proposed_text,
        idempotencyKey: makeIdempotencyKey("cand-confirm"),
      });
      await onReload();
      onNotice("已确认加入长期记忆");
    } catch (err) {
      if (err instanceof BotApiError && err.status === 409) {
        onError("候选记忆版本已被更新，已刷新最新列表，请重试。");
        await onReload();
      } else {
        onError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDismissCandidate(c: MemoryCandidate) {
    setBusyId(c.id);
    try {
      await dismissCandidate(c.id, {
        expectedVersion: c.version,
        idempotencyKey: makeIdempotencyKey("cand-dismiss"),
      });
      await onReload();
    } catch (err) {
      if (err instanceof BotApiError && err.status === 409) {
        await onReload();
      }
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveEdit(m: MemoryItem) {
    if (!editText.trim()) return;
    setBusyId(m.id);
    try {
      await patchMemory(m.id, { expectedVersion: m.version, text: editText.trim() });
      setEditingId(null);
      await onReload();
      onNotice("已更新长期记忆");
    } catch (err) {
      if (err instanceof BotApiError && err.status === 409) {
        onError("该记忆刚刚在别处被修改，已为您刷新最新版本。");
        await onReload();
      } else {
        onError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleVersions(memoryId: string) {
    if (versionsById[memoryId]) {
      setVersionsById((prev) => {
        const next = { ...prev };
        delete next[memoryId];
        return next;
      });
      return;
    }
    try {
      const res = await getMemoryVersions(memoryId);
      setVersionsById((prev) => ({ ...prev, [memoryId]: res.versions }));
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDeleteOne(memoryId: string) {
    setBusyId(memoryId);
    try {
      await deleteMemory(memoryId, makeIdempotencyKey("mem-del"));
      await onReload();
      onNotice("已提交分层删除，审计记录已更新");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteAll() {
    setSaving(true);
    try {
      await deleteAllMemories(makeIdempotencyKey("mem-del-all"));
      setConfirmClearAll(false);
      await onReload();
      onNotice("已执行全部长期记忆分层清理");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const latestDeletion = memoryData?.latest_deletion;

  return (
    <div className={s.panelBody}>
      <div className={s.panelToolbar}>
        <span className={s.sectionLabel}>长期记忆 ({memories.length})</span>
        <div className={s.railActions}>
          <button
            type="button"
            className={s.primaryBtn}
            style={{ padding: "4px 10px", fontSize: 12 }}
            onClick={() => setShowAdd((v) => !v)}
          >
            {showAdd ? "收起" : "+ 手动录入"}
          </button>
          {memories.length > 0 && !confirmClearAll && (
            <button type="button" className={s.smallBtn} onClick={() => setConfirmClearAll(true)}>
              清空
            </button>
          )}
        </div>
      </div>

      {confirmClearAll && (
        <div className={s.approvalBox}>
          <span>确认删除当前全部 {memories.length} 条长期记忆并记录分层审计？</span>
          <div className={s.railActions}>
            <button type="button" className={s.dangerBtn} disabled={saving} onClick={handleDeleteAll}>
              确认全删
            </button>
            <button type="button" className={s.smallBtn} onClick={() => setConfirmClearAll(false)}>
              取消
            </button>
          </div>
        </div>
      )}

      {showAdd && (
        <form className={s.formCard} onSubmit={handleCreateMemory}>
          <div className={s.field}>
            <label htmlFor="mem-kind">记忆类别</label>
            <select id="mem-kind" value={newKind} onChange={(e) => setNewKind(e.target.value as MemoryItem["kind"])}>
              <option value="confirmed_viewpoint">核心观点（投资判断/框架）</option>
              <option value="preference">研究偏好（口径/指标习惯）</option>
              <option value="watch_object">自选标的（关注催化/风险）</option>
              <option value="holding">持仓背景（持仓/成本约束）</option>
              <option value="research_question">跟踪问题（待验证课题）</option>
            </select>
          </div>
          <div className={s.field}>
            <label htmlFor="mem-text">记忆内容</label>
            <textarea
              id="mem-text"
              rows={3}
              value={newText}
              placeholder="如：我看重港股互联网公司自由现金流收益率与回购注销比例，不看调整前纯利润。"
              onChange={(e) => setNewText(e.target.value)}
              required
            />
          </div>
          <div className={s.field}>
            <label htmlFor="mem-src">依据或出处（可选）</label>
            <input
              id="mem-src"
              value={newSource}
              placeholder="如 2026Q2 复盘"
              onChange={(e) => setNewSource(e.target.value)}
            />
          </div>
          <div className={s.itemActions}>
            <button type="submit" className={s.primaryBtn} disabled={saving || !newText.trim()}>
              {saving ? "保存中…" : "写入记忆"}
            </button>
            <button type="button" className={s.smallBtn} onClick={() => setShowAdd(false)}>取消</button>
          </div>
        </form>
      )}

      {candidates.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className={s.sectionLabel}>待确认候选记忆 ({candidates.length})</span>
          {candidates.map((c) => (
            <div key={c.id} className={s.formCard}>
              <div className={s.itemHead}>
                <span className={s.badge} data-tone="warn">待你确认</span>
                <span className={s.itemMeta}>v{c.version}</span>
              </div>
              {c.rationale && <div className={s.itemMeta}>{c.rationale}</div>}
              <textarea
                rows={2}
                value={candidateDrafts[c.id] ?? c.proposed_text}
                onChange={(e) => setCandidateDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))}
                style={{ width: "100%", padding: 7, borderRadius: 8, border: "1px solid var(--border-strong)", fontSize: 12.5 }}
              />
              <div className={s.itemActions}>
                <button
                  type="button"
                  className={s.primaryBtn}
                  style={{ padding: "4px 10px", fontSize: 12 }}
                  disabled={busyId === c.id}
                  onClick={() => handleConfirmCandidate(c)}
                >
                  确认入库
                </button>
                <button
                  type="button"
                  className={s.smallBtn}
                  disabled={busyId === c.id}
                  onClick={() => handleDismissCandidate(c)}
                >
                  忽略
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className={s.filterPills}>
        {(["all", "confirmed_viewpoint", "preference", "watch_object", "holding", "research_question"] as const).map((k) => (
          <button
            key={k}
            type="button"
            className={s.smallBtn}
            data-active={kindFilter === k ? "true" : undefined}
            onClick={() => setKindFilter(k)}
          >
            {k === "all" ? "全部" : KIND_LABELS[k]}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className={s.emptySmall}>暂无已确认记忆。提问或手动录入后，这里会成为助手的持久背景。</div>
      ) : (
        filtered.map((m) => (
          <div key={m.id} className={s.itemCard}>
            <div className={s.itemHead}>
              <span className={s.badge} data-tone="good">{KIND_LABELS[m.kind] || m.kind}</span>
              <span className={s.itemMeta}>v{m.version}</span>
            </div>

            {editingId === m.id ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <textarea
                  rows={3}
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  style={{ width: "100%", padding: 7, borderRadius: 8, border: "1px solid var(--indigo)", fontSize: 12.5 }}
                />
                <div className={s.itemActions}>
                  <button type="button" className={s.primaryBtn} style={{ padding: "4px 10px", fontSize: 12 }} disabled={busyId === m.id} onClick={() => handleSaveEdit(m)}>
                    保存新版本
                  </button>
                  <button type="button" className={s.smallBtn} onClick={() => setEditingId(null)}>取消</button>
                </div>
              </div>
            ) : (
              <p className={s.itemBody}>{m.text}</p>
            )}

            {m.source_text && <div className={s.itemMeta}>依据：{m.source_text}</div>}

            <div className={s.itemActions}>
              <button
                type="button"
                className={s.smallBtn}
                onClick={() => {
                  setEditingId(m.id);
                  setEditText(m.text);
                }}
              >
                编辑
              </button>
              <button type="button" className={s.smallBtn} onClick={() => handleToggleVersions(m.id)}>
                {versionsById[m.id] ? "收起历史" : "版本历史"}
              </button>
              <button
                type="button"
                className={s.dangerBtn}
                style={{ padding: "3px 8px", fontSize: 11.5 }}
                disabled={busyId === m.id}
                onClick={() => handleDeleteOne(m.id)}
              >
                删除
              </button>
            </div>

            {versionsById[m.id] && (
              <div style={{ borderTop: "1px dashed var(--border-strong)", paddingTop: 6, fontSize: 11.5, color: "var(--subtle)", display: "flex", flexDirection: "column", gap: 4 }}>
                {versionsById[m.id].map((v) => (
                  <div key={v.version}>
                    <strong>v{v.version}</strong> · {v.text}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))
      )}

      {latestDeletion && (
        <div className={s.itemCard}>
          <div className={s.itemHead}>
            <span className={s.itemTitle}>最近删除审计</span>
            <span className={s.badge} data-tone={latestDeletion.status === "completed" ? "good" : "warn"}>
              {latestDeletion.status}
            </span>
          </div>
          <div className={s.filterPills}>
            {Object.entries(latestDeletion.layers || {}).map(([layer, info]) => (
              <span key={layer} className={s.badge} data-tone={info.status === "verified" || info.status === "cleared" ? "good" : "warn"}>
                {layer}: {info.status}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
