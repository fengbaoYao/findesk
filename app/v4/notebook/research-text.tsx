import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Root, PhrasingContent } from "mdast";
import { safeLink, type Citation, type Note, type Source } from "@/lib/notebook-api";
import s from "./notebook.module.css";

export type OpenCitation = (citation: Citation, trigger: HTMLButtonElement, displayNumber?: number) => void;

function markCitations(markers: ReadonlyMap<string, Citation>) {
  return () => (tree: Root) => {
    function walk(node: { type: string; children?: unknown[] }) {
      if (!node.children || ["link", "linkReference", "image", "imageReference"].includes(node.type)) return;
      node.children = node.children.flatMap((child) => {
        const current = child as { type: string; value?: string; children?: unknown[] };
        if (current.type !== "text" || !current.value) { walk(current); return [child]; }
        const parts: PhrasingContent[] = [];
        let cursor = 0;
        for (const match of current.value.matchAll(/\[(\d+)\]/g)) {
          if (!markers.has(match[1])) continue;
          if (match.index > cursor) parts.push({ type: "text", value: current.value.slice(cursor, match.index) });
          parts.push({ type: "link", url: `findesk-citation:${match[1]}`, children: [{ type: "text", value: match[0] }], data: { hProperties: { dataNotebookCitation: match[1] } } });
          cursor = match.index + match[0].length;
        }
        if (cursor < current.value.length) parts.push({ type: "text", value: current.value.slice(cursor) });
        return parts;
      });
    }
    walk(tree);
  };
}

type CitationCtx = {
  markers: ReadonlyMap<string, Citation>;
  displayNumbers: ReadonlyMap<string, number>;
  activeKey?: string;
  open: OpenCitation;
};

const CitationContext = createContext<CitationCtx | null>(null);

function CitationButton({ citation }: { citation: Citation }) {
  const context = useContext(CitationContext);
  const display = context?.displayNumbers.get(String(citation.n)) ?? citation.n;
  const active = context?.activeKey === `${citation.source_id}:${citation.n}`;
  const snippet = citation.quote ? citation.quote.replace(/\s+/g, " ").trim().slice(0, 110) : "";
  return (
    <span className={s.citationWrap}>
      <button
        className={s.citation}
        data-active={active ? "true" : undefined}
        type="button"
        aria-label={`引文 ${display}：${citation.title}`}
        onClick={(event) => context?.open(citation, event.currentTarget, display)}
      >
        {display}
      </button>
      {citation.title && (
        <span className={s.citationTip} role="tooltip">
          <strong>{citation.title}</strong>
          {citation.locator && <small>{citation.locator}</small>}
          {snippet && <span>{snippet}{citation.quote && citation.quote.length > 110 ? "…" : ""}</span>}
        </span>
      )}
    </span>
  );
}

const markdownComponents: Components = {
  a: function ResearchLink({ href, node, children }) {
    const context = useContext(CitationContext);
    const marker = node?.properties.dataNotebookCitation;
    const citation = typeof marker === "string" ? context?.markers.get(marker) : undefined;
    if (citation) return <CitationButton citation={citation} />;
    return href ? <a href={href} target="_blank" rel="noopener noreferrer">{children} ↗</a> : <span>{children}</span>;
  },
  img: ({ alt }) => alt ? <span>{alt}</span> : null,
  input: () => null,
};

export function ResearchText({
  content,
  citations = [],
  open,
  renumber = false,
  activeKey,
}: {
  content: string;
  citations?: Citation[];
  open: OpenCitation;
  renumber?: boolean;
  activeKey?: string;
}) {
  const { markers, displayNumbers, standalone } = useMemo(() => {
    const map = new Map(citations.map((citation) => [String(citation.n), citation]));
    const inlineOrder: string[] = [];
    const inlineSet = new Set<string>();
    for (const match of content.matchAll(/\[(\d+)\]/g)) {
      const key = match[1];
      if (map.has(key) && !inlineSet.has(key)) {
        inlineSet.add(key);
        inlineOrder.push(key);
      }
    }
    const extra = citations.filter(({ n }) => !inlineSet.has(String(n)));
    const numbers = new Map<string, number>();
    if (renumber) {
      let seq = 1;
      for (const key of inlineOrder) numbers.set(key, seq++);
      for (const item of extra) numbers.set(String(item.n), seq++);
    }
    return { markers: map, displayNumbers: numbers, standalone: extra };
  }, [citations, content, renumber]);

  const plugins = useMemo(() => [remarkGfm, markCitations(markers)], [markers]);

  return (
    <CitationContext.Provider value={{ markers, displayNumbers, activeKey, open }}>
      <div className={s.researchText}>
        <Markdown
          skipHtml
          remarkPlugins={plugins}
          urlTransform={(url, _key, node) => node.properties.dataNotebookCitation ? url : safeLink(url) ?? ""}
          components={markdownComponents}
        >
          {content}
        </Markdown>
        {!!standalone.length && (
          <div className={s.referenceList} aria-label="相关引文">
            {standalone.map((citation) => (
              <span key={`${citation.n}-${citation.source_id}`} className={s.referenceItem}>
                <CitationButton citation={citation} /> {citation.title}
              </span>
            ))}
          </div>
        )}
      </div>
    </CitationContext.Provider>
  );
}

export function EvidencePanel({
  citation,
  displayNumber,
  source,
  error,
  removed,
  demo,
  retry,
}: {
  citation: Citation;
  displayNumber?: number;
  source?: Source;
  error?: string;
  removed?: boolean;
  demo: boolean;
  retry: () => void;
}) {
  const mark = useRef<HTMLElement>(null);
  const body = source?.content || source?.excerpt || "";
  const quote = citation.quote;
  const position = quote ? body.indexOf(quote) : -1;
  const link = safeLink(source?.url || citation.url);
  useEffect(() => { mark.current?.scrollIntoView({ block: "center" }); }, [body, position]);
  const badgeNum = displayNumber ?? citation.n;

  return (
    <article className={s.evidence}>
      {citation.n > 0 && (
        <p className={s.byline}>
          引文 {badgeNum}
          {displayNumber !== undefined && displayNumber !== citation.n ? ` · 片段 #${citation.n}` : ""}
        </p>
      )}
      <h3>{source?.title ?? citation.title}</h3>
      {removed ? (
        <p className={s.warning}>来源已移除，原文已下线。</p>
      ) : error ? (
        <>
          <p className={s.error} role="alert">证据读取失败 · {error}</p>
          <button className={s.outlineButton} onClick={retry}>重试读取证据</button>
        </>
      ) : !source ? (
        <p className={s.notice} role="status">正在打开来源正文…</p>
      ) : (
        <>
          {citation.n > 0 && <p className={s.locator}>{citation.locator || "未提供段落或页码定位"}</p>}
          {source.fetched_at && <p className={s.muted}>收录时间：{source.fetched_at}</p>}
          {source.gaps?.map((gap, index) => <p key={index} className={s.warning}>{gap}</p>)}
          {source.status === "unavailable" ? (
            <p className={s.warning}>获取失败，暂无可显示的正文。</p>
          ) : (
            <>
              {quote && <blockquote><p>{quote}</p></blockquote>}
              {quote && position < 0 && <p className={s.warning}>未在返回正文中匹配到该摘录，请核对原始来源。</p>}
              {body ? (
                <div className={s.sourceText} aria-label={source.content ? "来源正文" : "来源摘要"}>
                  {quote && position >= 0 ? (
                    <>{body.slice(0, position)}<mark ref={mark}>{quote}</mark>{body.slice(position + quote.length)}</>
                  ) : body}
                </div>
              ) : (
                <p className={s.muted}>该来源未返回可显示的正文或摘要。</p>
              )}
            </>
          )}
          {link && !demo && <a className={s.sourceOriginLink} href={link} target="_blank" rel="noopener noreferrer">打开原链接 ↗</a>}
          {demo && <p className={s.muted}>演示摘录 · 非实时</p>}
        </>
      )}
    </article>
  );
}

export function StudioNotes({ notes, note, select, open }: { notes: Note[]; note?: Note; select: (note?: Note) => void; open: OpenCitation }) {
  return (
    <div className={s.notes}>
      {note ? (
        <article className={s.note}>
          <button className={s.textButton} onClick={() => select()}>← 返回研究笔记</button>
          <p className={s.byline}>研究笔记 · 只读</p>
          <h3>{note.title}</h3>
          <ResearchText content={note.content} citations={note.citations} open={open} />
        </article>
      ) : (
        <>
          <h3>研究笔记</h3>
          {!notes.length ? (
            <div className={s.emptyNotes}>
              <span aria-hidden="true">¶</span>
              <p>还没有笔记</p>
              <small>在对话中将完成的回答保存到这里，便于回查结论和引文。</small>
            </div>
          ) : (
            notes.map((item) => (
              <button key={item.id} className={s.noteCard} onClick={() => select(item)}>
                <strong>{item.title}</strong>
                <small>{item.citations?.length ?? 0} 条引文 <span aria-hidden="true">↗</span></small>
              </button>
            ))
          )}
        </>
      )}
    </div>
  );
}
