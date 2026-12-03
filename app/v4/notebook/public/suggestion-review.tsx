import { useCallback, useEffect, useRef, useState } from "react";
import { safeLink } from "@/lib/notebook-api";
import { publicNotebookApi, type PublicSuggestion, type SuggestionAction } from "@/lib/public-notebook-api";
import s from "../notebook.module.css";

type Props = { token: string; onPublished: () => Promise<void> };

export function PublicSuggestionReview({ token, onPublished }: Props) {
  const [rows, setRows] = useState<PublicSuggestion[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const operation = useRef<AbortController | null>(null);

  const run = useCallback(async (action: (signal: AbortSignal) => Promise<void>) => {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "暂时无法审核来源，请重试。");
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }, []);

  const load = useCallback(() => run(async (signal) => {
    const { suggestions } = await publicNotebookApi.suggestions(token, signal);
    if (!signal.aborted) setRows(suggestions);
  }), [run, token]);

  useEffect(() => {
    void load();
    return () => {
      operation.current?.abort();
      operation.current = null;
    };
  }, [load]);

  function moderate(id: string, action: SuggestionAction) {
    void run(async (signal) => {
      const { status } = await publicNotebookApi.moderateSuggestion(id, action, token, signal);
      if (signal.aborted) return;
      if (status !== "approved" && status !== "rejected") throw new Error("审核服务没有返回处理结果，请刷新列表后重试。");
      setRows((current) => current?.map((row) => row.id === id ? { ...row, status } : row));
      setNotice(status === "approved" ? "已批准来源建议。" : "已驳回来源建议。");
      if (status === "approved") await onPublished();
    });
  }

  return <section className={s.library} aria-labelledby="public-review-title">
    <div className={s.sectionLabel}>
      <h3 id="public-review-title">来源建议审核</h3>
      <button className={s.textButton} type="button" disabled={busy} onClick={() => void load()}>刷新审核列表</button>
    </div>
    {busy && <p className={s.notice} role="status">正在处理审核请求…</p>}
    {error && <p className={s.error} role="alert">{error}</p>}
    {notice && <p className={s.notice} role="status">{notice}</p>}
    {rows?.length === 0 && !busy && !error && <p className={s.muted}>暂无待审核建议。</p>}
    {rows?.map((row) => {
      const link = safeLink(row.url);
      return <article className={s.sourceCard} key={row.id}>
        <strong>{row.title || row.url}</strong>
        {link && <a href={link} target="_blank" rel="noreferrer">{new URL(link).hostname}</a>}
        <span className={s.sourceStatus}>{row.status === "pending" ? "待审核" : row.status === "approved" ? "已批准" : "已驳回"}</span>
        {row.status === "pending" && <div className={s.sourceActions}>
          <button className={s.textButton} type="button" disabled={busy} onClick={() => moderate(row.id, "approve")}>批准并发布</button>
          <button className={s.textButton} type="button" disabled={busy} onClick={() => moderate(row.id, "reject")}>驳回</button>
        </div>}
      </article>;
    })}
  </section>;
}
