import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { safeLink, type Candidate, type SearchMode, type Source } from "@/lib/notebook-api";
import { publicNotebookApi } from "@/lib/public-notebook-api";
import { IconSearch, IconUpload } from "./icons";
import s from "../notebook.module.css";
import p from "./public.module.css";
import { publicPreviewApi } from "./preview-api";

const maxSuggestions = 24;

type Props = {
  enabled: boolean;
  demo: boolean;
  sources: Source[];
  input: RefObject<HTMLInputElement | null>;
  query: string;
  setQuery: (query: string) => void;
  sessionId?: string;
  onImported?: () => void;
};

const acceptedFileTypes = ".pdf,.txt,.md,.markdown";
type DiscoveryTab = "search" | "link" | "text";

export function PublicSourceDiscovery({ enabled, demo, sources, input, query, setQuery, sessionId, onImported }: Props) {
  const api = demo ? publicPreviewApi : publicNotebookApi;
  const [tab, setTab] = useState<DiscoveryTab>("search");
  const [mode, setMode] = useState<SearchMode>("quick");
  const [result, setResult] = useState<{ query: string; candidates: Candidate[]; warnings: string[] }>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [submitted, setSubmitted] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"search" | "submit" | "import" | "file" | "text">();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [manualUrl, setManualUrl] = useState("");
  const [importUrl, setImportUrl] = useState("");
  const [importTitle, setImportTitle] = useState("");
  const [textTitle, setTextTitle] = useState("");
  const [textContent, setTextContent] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const operation = useRef<AbortController | null>(null);
  const published = new Set(sources.filter(({ status }) => status !== "unavailable").map((source) => safeLink(source.url)));
  const items = result?.candidates.filter(({ url }) => selected.has(url) && !published.has(url)) ?? [];

  useEffect(() => () => operation.current?.abort(), []);

  useEffect(() => {
    if (query.trim()) setTab("search");
  }, [query]);

  async function importNow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const link = safeLink(importUrl.trim());
    if (!enabled || !link || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy("import");
    setFeedback(undefined);
    try {
      const { source } = await api.importSource(link, importTitle.trim() || undefined, controller.signal);
      if (controller.signal.aborted) return;
      setImportUrl("");
      setImportTitle("");
      setFeedback({ text: `已导入「${source.title}」，正文就绪后可用于问答。` });
      onImported?.();
    } catch (error) {
      if (!controller.signal.aborted) setFeedback({ text: error instanceof Error ? error.message : "暂时无法导入该链接，请重试。", error: true });
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  async function importFile(event: FormEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (!enabled || !file || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy("file");
    setFeedback(undefined);
    try {
      const { source } = await api.importFile(file, importTitle.trim() || undefined, controller.signal);
      if (controller.signal.aborted) return;
      setFeedback({ text: `已导入「${source.title}」，正文就绪后可用于问答。` });
      onImported?.();
    } catch (error) {
      if (!controller.signal.aborted) setFeedback({ text: error instanceof Error ? error.message : "暂时无法导入该文件，请重试。", error: true });
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function importText(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = textContent.trim();
    if (!enabled || demo || !content || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy("text");
    setFeedback(undefined);
    try {
      const { note } = await publicNotebookApi.importText(textTitle.trim() || "粘贴文本", content, sessionId, controller.signal);
      if (controller.signal.aborted) return;
      setTextTitle("");
      setTextContent("");
      setFeedback({ text: `已将「${note.title}」保存为笔记。` });
      onImported?.();
    } catch (error) {
      if (!controller.signal.aborted) setFeedback({ text: error instanceof Error ? error.message : "暂时无法导入文本，请重试。", error: true });
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = query.replaceAll("\0", "").trim();
    if (!enabled || !text || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy("search");
    setFeedback(undefined);
    setResult(undefined);
    setSelected(new Set());
    try {
      const { candidates, warnings } = await api.discover(text, mode, controller.signal);
      if (controller.signal.aborted) return;
      const links = new Map<string, Candidate>();
      for (const candidate of candidates) {
        const url = safeLink(candidate.url);
        if (url && url.length <= 2048 && !links.has(url)) links.set(url, { ...candidate, url });
      }
      setResult({ query: text, candidates: [...links.values()], warnings: warnings ?? [] });
    } catch (error) {
      if (!controller.signal.aborted) setFeedback({ text: error instanceof Error ? error.message : "暂时无法搜索来源，请重试。", error: true });
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>, candidates: { url: string; title?: string }[]) {
    event.preventDefault();
    if (!enabled || !candidates.length || candidates.length > maxSuggestions || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy("submit");
    setFeedback(undefined);
    try {
      const { submitted: count } = await api.submitSuggestions(candidates.map(({ url, title }) => ({
        url, ...(title?.trim() && { title: title.trim().slice(0, 300) }),
      })), controller.signal);
      if (controller.signal.aborted) return;
      const urls = candidates.map(({ url }) => url);
      setSubmitted((current) => new Set([...current, ...urls]));
      setSelected((current) => new Set([...current].filter((url) => !urls.includes(url))));
      setManualUrl((current) => urls.includes(current.trim()) ? "" : current);
      setFeedback({ text: count ? (demo ? `演示提交了 ${count} 条建议。` : `已提交 ${count} 条来源建议，等待管理员审核。发布后才会用于问答。`) : "没有新增建议。这些链接可能已提交或已收录。" });
    } catch (error) {
      if (!controller.signal.aborted) setFeedback({ text: error instanceof Error ? error.message : "暂时无法提交建议，请重试。", error: true });
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  return (
    <section className={p.discoveryWrap} aria-labelledby="public-discovery-title">
      {!demo && (
        <div className={p.subTabs} role="group" aria-label="添加方式">
          <button type="button" aria-pressed={tab === "search"} onClick={() => setTab("search")}>全网搜索</button>
          <button type="button" aria-pressed={tab === "link"} onClick={() => setTab("link")}>链接 / 文件</button>
          <button type="button" aria-pressed={tab === "text"} onClick={() => setTab("text")}>粘贴正文</button>
        </div>
      )}

      {!demo && tab === "link" && (
        <>
          <form className={p.formCard} onSubmit={importNow} aria-labelledby="public-import-title">
            <label id="public-import-title" htmlFor="public-import-url">导入网页或 PDF 链接</label>
            <input id="public-import-url" type="url" required maxLength={2048} placeholder="https://…" value={importUrl} onChange={(event) => setImportUrl(event.target.value)} />
            <label htmlFor="public-import-link-title">标题（可选）</label>
            <input id="public-import-link-title" maxLength={200} value={importTitle} onChange={(event) => setImportTitle(event.target.value)} placeholder="留空则自动识别" />
            <button className={p.primaryBtn} disabled={!enabled || Boolean(busy) || !safeLink(importUrl.trim())}>{busy === "import" ? "正在导入…" : "立即导入"}</button>
            <p className={s.muted}>链接直接抓取进库，请只导入公开资料。</p>
          </form>

          <div className={p.formCard} aria-label="导入文件">
            <label className={p.fileDropLabel} htmlFor="public-import-file">
              <IconUpload size={18} />
              <strong>{busy === "file" ? "正在上传并解析…" : "选择本地文件"}</strong>
              <small>支持 PDF / TXT / MD，最大 5MB</small>
            </label>
            <input className={p.srOnly} id="public-import-file" ref={fileInput} type="file" accept={acceptedFileTypes} disabled={!enabled || Boolean(busy)} onChange={(event) => void importFile(event)} />
          </div>
        </>
      )}

      {!demo && tab === "text" && (
        <form className={p.formCard} onSubmit={importText} aria-label="导入纯文本">
          <label htmlFor="public-import-text-title">标题（可选）</label>
          <input id="public-import-text-title" maxLength={120} value={textTitle} onChange={(event) => setTextTitle(event.target.value)} placeholder="如：腾讯业绩电话会纪要" />
          <label htmlFor="public-import-text">粘贴正文（最多 8,000 字）</label>
          <textarea id="public-import-text" rows={6} required maxLength={8000} value={textContent} onChange={(event) => setTextContent(event.target.value)} placeholder="粘贴研报摘录、公告段落或笔记内容…" />
          <button className={p.primaryBtn} disabled={!enabled || Boolean(busy) || !textContent.trim()}>{busy === "text" ? "正在导入…" : "保存为来源"}</button>
        </form>
      )}

      {(demo || tab === "search") && (
        <>
          <form className={p.formCard} onSubmit={search}>
            <label id="public-discovery-title" htmlFor="public-discovery-query">搜索公开资料</label>
            <input id="public-discovery-query" ref={input} maxLength={4000} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="输入主题、公司或财报期间" />
            <fieldset className={p.modeRow} disabled={!enabled || Boolean(busy)}>
              <legend className={p.srOnly}>搜索方式</legend>
              <label><input type="radio" name="public-search-mode" checked={mode === "quick"} onChange={() => setMode("quick")} />快速搜索</label>
              <label><input type="radio" name="public-search-mode" checked={mode === "deep"} onChange={() => setMode("deep")} />深度搜索</label>
            </fieldset>
            <button className={p.primaryBtn} disabled={!enabled || Boolean(busy) || !query.trim()}>
              <IconSearch size={14} /> 搜索来源
            </button>
            <p className={s.muted}>候选来源可提交审核，发布后才会计入问答。</p>
          </form>

          <details className={s.publicManualSuggestion}>
            <summary>提交已有链接审核</summary>
            <form className={p.formCard} style={{ marginTop: 8 }} onSubmit={(event) => void submit(event, [{ url: manualUrl.trim() }])}>
              <label htmlFor="public-suggestion-url">来源链接</label>
              <input id="public-suggestion-url" type="url" required maxLength={2048} placeholder="https://…" value={manualUrl} onChange={(event) => setManualUrl(event.target.value)} />
              <button className={p.outlineBtn} disabled={!enabled || Boolean(busy) || !safeLink(manualUrl.trim())}>提交链接审核</button>
            </form>
          </details>
        </>
      )}

      {busy && busy !== "file" && busy !== "text" && (
        <p className={s.notice} role="status">
          {busy === "search" ? (mode === "deep" ? "正在深度搜索来源…" : "正在快速搜索来源…") : busy === "import" ? "正在抓取并导入链接…" : "正在提交来源建议…"}
        </p>
      )}
      {feedback && <p className={feedback.error ? s.error : s.notice} role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}

      {result && (
        <form className={s.candidates} onSubmit={(event) => void submit(event, items)} aria-labelledby="public-candidate-title">
          <div className={s.sectionLabel}><h3 id="public-candidate-title">候选来源</h3><span role="status">{result.candidates.length} 条</span></div>
          {result.query !== query.trim() && <p className={s.muted}>上次搜索：{result.query}</p>}
          {result.warnings.map((warning, index) => <p className={s.warning} role="status" key={index}>{warning}</p>)}
          {!result.candidates.length && <p className={s.muted}>未找到可显示的候选来源。可以修改关键词后再试。</p>}
          {result.candidates.map((candidate) => {
            const isPublished = published.has(candidate.url);
            const wasSubmitted = submitted.has(candidate.url);
            const checked = selected.has(candidate.url) && !isPublished;
            return (
              <article className={s.candidate} key={candidate.url}>
                <label>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!enabled || Boolean(busy) || isPublished || wasSubmitted || (!checked && items.length >= maxSuggestions)}
                    onChange={(event) => {
                      const next = new Set(selected);
                      if (event.target.checked) next.add(candidate.url);
                      else next.delete(candidate.url);
                      setSelected(next);
                    }}
                  />
                  {candidate.title || candidate.url}
                </label>
                {demo ? <small>{candidate.site_name ?? "演示资料"}</small> : <a href={candidate.url} target="_blank" rel="noreferrer">{candidate.site_name || new URL(candidate.url).hostname}</a>}
                {candidate.snippet && <p>{candidate.snippet}</p>}
                {candidate.date && <small>{candidate.date}</small>}
                {isPublished ? <span className={s.sourceStatus}>已发布</span> : wasSubmitted && <span className={s.muted}>已处理提交</span>}
              </article>
            );
          })}
          {items.length >= maxSuggestions && <p className={s.muted} role="status">每次最多提交 {maxSuggestions} 条建议。</p>}
          {result.candidates.length > 0 && (
            <button className={p.outlineBtn} disabled={!enabled || Boolean(busy) || !items.length}>
              提交审核{items.length ? `（${items.length}）` : ""}
            </button>
          )}
        </form>
      )}
    </section>
  );
}
