"use client";

import { Children, Fragment, ReactNode, cloneElement, isValidElement, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AnimatePresence, motion } from "framer-motion";
import { buildTimestampedFilename, triggerTextDownload } from "@/lib/browser-download";
import {
  ArrowUpRight,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  MessageSquarePlus,
} from "lucide-react";
import { CrossVerificationData, ResearchMeta, SourceItem } from "@/types/deep-research";
import { useLanguage } from "@/components/language-provider";
import { CitationBadge } from "./CitationBadge";
import { CrossVerificationPanel } from "./CrossVerificationPanel";
import { PortfolioImpactSection } from "./PortfolioImpactSection";

interface ReportViewProps {
  query?: string;
  markdown: string;
  reportThinking: string;
  isSynthesizing: boolean;
  crossVerification?: CrossVerificationData | null;
  sourcesMap: Record<number, SourceItem>;
  sourceList: SourceItem[];
  meta: ResearchMeta | null;
  followUps: string[];
  isRunning?: boolean;
  extraActions?: ReactNode;
  onFollowUpClick?: (question: string) => void;
  onAskInChat?: (question: string) => void;
  onDispatchToAgent?: (role: "sentinel" | "researcher", prompt: string) => void;
}

const CITATION_GROUP_RE = /\[(\d+(?:\s*,\s*\d+)*)\]/g;

function extractReferencedIds(md: string): Set<number> {
  const ids = new Set<number>();
  if (!md) return ids;
  const re = new RegExp(CITATION_GROUP_RE.source, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(md)) !== null) {
    for (const part of match[1].split(",")) {
      const n = Number(part.trim());
      if (Number.isInteger(n) && n > 0) ids.add(n);
    }
  }
  return ids;
}

function renderTextWithCitations(
  text: string,
  sourcesMap: Record<number, SourceItem>,
): ReactNode {
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  CITATION_GROUP_RE.lastIndex = 0;
  while ((match = CITATION_GROUP_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }

    const ids = match[1]
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);

    ids.forEach((id, idx) => {
      parts.push(
        <CitationBadge
          key={`cit-${match!.index}-${id}-${idx}`}
          id={id}
          source={sourcesMap[id]}
        />,
      );
    });

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts.length === 0 ? text : parts;
}

function injectCitations(
  children: ReactNode,
  sourcesMap: Record<number, SourceItem>,
): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === "string") {
      return <Fragment>{renderTextWithCitations(child, sourcesMap)}</Fragment>;
    }
    if (isValidElement<{ children?: ReactNode }>(child)) {
      const tagType = child.type;
      if (tagType === "code" || tagType === "pre" || tagType === "a") {
        return child;
      }
      if (child.props && child.props.children !== undefined) {
        return cloneElement(child, {
          ...child.props,
          children: injectCitations(child.props.children, sourcesMap),
        });
      }
    }
    return child;
  });
}

function ReferenceRow({ source }: { source: SourceItem }) {
  const [imgError, setImgError] = useState(false);
  let hostname = source.url;
  try {
    hostname = new URL(source.url).hostname.replace(/^www\./, "");
  } catch {
    // keep raw url
  }

  return (
    <a
      href={source.url}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex items-start gap-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 transition hover:border-amber-200 hover:bg-white hover:shadow-sm"
    >
      <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-xs font-semibold text-amber-800">
        {source.id}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-xs text-slate-500">
          {source.site_icon && !imgError ? (
            <img
              src={source.site_icon}
              alt=""
              onError={() => setImgError(true)}
              className="h-3.5 w-3.5 shrink-0 rounded-sm object-contain"
            />
          ) : (
            <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          )}
          <span className="truncate font-medium">{source.site_name || hostname}</span>
          <span>·</span>
          <span>相关度 {(source.score ?? 0).toFixed(2)}</span>
        </div>
        <h4 className="mt-1 text-sm font-medium text-slate-900 group-hover:text-amber-800">
          {source.title || source.url}
        </h4>
        {source.snippet && (
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-600">{source.snippet}</p>
        )}
      </div>
      <ExternalLink className="mt-1 h-4 w-4 shrink-0 text-slate-300 transition group-hover:text-amber-600" />
    </a>
  );
}

export function ReportView({
  query,
  markdown,
  reportThinking,
  isSynthesizing,
  crossVerification,
  sourcesMap,
  sourceList,
  meta,
  followUps,
  isRunning = false,
  extraActions,
  onFollowUpClick,
  onAskInChat,
  onDispatchToAgent,
}: ReportViewProps) {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [copied, setCopied] = useState(false);
  const [downloadToast, setDownloadToast] = useState<string | null>(null);
  const [thinkingExpanded, setThinkingExpanded] = useState(true);
  const [userToggledThinking, setUserToggledThinking] = useState(false);
  const thinkingBodyRef = useRef<HTMLDivElement | null>(null);

  const displayedSources = useMemo(() => {
    if (isSynthesizing || !markdown) return sourceList;
    const referenced = extractReferencedIds(markdown);
    if (referenced.size === 0) return sourceList;
    const filtered = sourceList.filter((src) => referenced.has(src.id));
    return filtered.length > 0 ? filtered : sourceList;
  }, [isSynthesizing, markdown, sourceList]);

  useEffect(() => {
    if (!markdown && reportThinking && !userToggledThinking) {
      setThinkingExpanded(true);
    }
    if (markdown && !userToggledThinking) {
      setThinkingExpanded(false);
    }
  }, [markdown, reportThinking, userToggledThinking]);

  useEffect(() => {
    if (!markdown && isSynthesizing) {
      setUserToggledThinking(false);
    }
  }, [isSynthesizing, markdown]);

  useEffect(() => {
    if (thinkingExpanded && !markdown && thinkingBodyRef.current) {
      thinkingBodyRef.current.scrollTop = thinkingBodyRef.current.scrollHeight;
    }
  }, [reportThinking, thinkingExpanded, markdown]);

  useEffect(() => {
    if (!downloadToast) return;
    const timer = window.setTimeout(() => setDownloadToast(null), 3800);
    return () => window.clearTimeout(timer);
  }, [downloadToast]);

  if (!markdown && !reportThinking && !isSynthesizing && !crossVerification) {
    return null;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleDownload = () => {
    const cleanBody = markdown
      .replace(/\n+#{1,3}\s*(?:参考来源|参考文献|参考资料|References|Sources)\b[\s\S]*$/i, "")
      .trimEnd();
    const refsSection =
      displayedSources.length > 0
        ? `\n\n## 参考来源\n\n` +
          displayedSources
            .map((src) => `- [${src.id}] ${src.title || src.url}${src.url ? ` (${src.url})` : ""}`)
            .join("\n")
        : "";
    const exportText = `${cleanBody}${refsSection}\n`;
    const filename = buildTimestampedFilename("deep-research-report", "md");
    const saved = triggerTextDownload(exportText, "text/markdown;charset=utf-8", filename);
    setDownloadToast(`已导出深度研报：${saved}`);
  };

  const components: Components = {
    p: ({ children }) => <p>{injectCitations(children, sourcesMap)}</p>,
    li: ({ children }) => <li>{injectCitations(children, sourcesMap)}</li>,
    td: ({ children }) => <td>{injectCitations(children, sourcesMap)}</td>,
    th: ({ children }) => <th>{injectCitations(children, sourcesMap)}</th>,
    blockquote: ({ children }) => <blockquote>{injectCitations(children, sourcesMap)}</blockquote>,
    h1: ({ children }) => <h1>{injectCitations(children, sourcesMap)}</h1>,
    h2: ({ children, ...props }) => {
      const text = Children.toArray(children).join("");
      const slug = text
        .toLowerCase()
        .replace(/[^\w\u4e00-\u9fa5]+/g, "-")
        .replace(/^-|-$/g, "");
      return (
        <h2 id={slug || undefined} {...props}>
          {injectCitations(children, sourcesMap)}
        </h2>
      );
    },
    h3: ({ children }) => <h3>{injectCitations(children, sourcesMap)}</h3>,
  };

  return (
    <article className="rounded-2xl border border-slate-200/90 bg-white shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
            <FileText className="h-4 w-4" />
          </span>
          <div>
            <span className="text-sm font-semibold text-slate-900">深度研究报告</span>
            {meta && (
              <span className="ml-2.5 text-xs text-slate-500">
                共引用 {meta.totalSources} 篇来源 · 耗时 {meta.elapsedSeconds}s
              </span>
            )}
          </div>
        </div>

        {markdown && (
          <div className="flex flex-wrap items-center gap-2">
            {extraActions}
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  复制 Markdown
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              导出 .md
            </button>
          </div>
        )}
      </div>

      <div className="px-6 py-6 sm:px-8 sm:py-8">
        {reportThinking && (
          <div className="mb-6 rounded-xl border border-amber-200/80 bg-amber-50/40">
            <button
              type="button"
              onClick={() => {
                setUserToggledThinking(true);
                setThinkingExpanded((prev) => !prev);
              }}
              className="flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left transition hover:bg-amber-50/70"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                  <Brain className={`h-3.5 w-3.5 ${isSynthesizing && !markdown ? "animate-pulse" : ""}`} />
                </span>
                <span className="text-xs font-semibold text-slate-800">
                  {isSynthesizing && !markdown ? "证据整合与口径核验中..." : "已完成证据整合与口径核验"}
                </span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-500 ring-1 ring-slate-200/80">
                  {reportThinking.length} 字
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                {thinkingExpanded ? (
                  <>
                    收起
                    <ChevronUp className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    展开
                    <ChevronDown className="h-3.5 w-3.5" />
                  </>
                )}
              </span>
            </button>

            <AnimatePresence initial={false}>
              {thinkingExpanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.22 }}
                  className="overflow-hidden"
                >
                  <div
                    ref={thinkingBodyRef}
                    className="max-h-64 overflow-y-auto whitespace-pre-wrap border-t border-slate-200/70 px-4 py-3 font-mono text-xs leading-relaxed text-slate-600"
                  >
                    {reportThinking}
                    {isSynthesizing && !markdown && (
                      <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse bg-amber-500 align-middle" />
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {crossVerification && (
          <CrossVerificationPanel
            data={crossVerification}
            sourcesMap={sourcesMap}
            onDispatchToAgent={onDispatchToAgent}
          />
        )}

        {!markdown && isSynthesizing ? (
          <div className="flex items-center gap-2.5 py-2 text-sm text-slate-500">
            <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-amber-600" />
            {reportThinking ? "正在校准权威口径，即将输出研报正文..." : "正在组织全量证据并流式撰写深度研报..."}
          </div>
        ) : markdown ? (
          <div className="markdown-body">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
              {markdown}
            </ReactMarkdown>
            {isSynthesizing && (
              <span className="ml-1 inline-block h-4 w-2 animate-pulse rounded-sm bg-amber-600 align-middle" />
            )}
          </div>
        ) : null}

        {crossVerification && crossVerification.portfolio_impacts.length > 0 && !isSynthesizing && (
          <PortfolioImpactSection
            items={crossVerification.portfolio_impacts}
            sourcesMap={sourcesMap}
            researchQuery={query}
            onDispatchToAgent={onDispatchToAgent}
          />
        )}

        {followUps.length > 0 && !isSynthesizing && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: "easeOut" }}
            className="mt-10 rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50/70 via-white to-orange-50/50 p-5"
          >
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-600 text-white shadow-sm">
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{isEn ? "Key Follow-ups" : "关键追问"}</h3>
                  <p className="text-[11px] text-slate-500">
                    {isEn
                      ? "Send a follow-up to Chat-Bot with this report's context, or launch another 3–5 min Deep Research."
                      : "可带研报上下文去 Chat-Bot 秒速追问，或另起一轮 3–5 分钟深度研报"}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              {followUps.map((question, idx) => (
                <motion.div
                  key={question}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, delay: idx * 0.06 }}
                  className="flex flex-col justify-between gap-2.5 rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-sm sm:flex-row sm:items-center"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-amber-50 text-[11px] font-semibold text-amber-800">
                      {idx + 1}
                    </span>
                    <span className="text-sm font-medium text-slate-800">
                      {question}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {onAskInChat && (
                      <button
                        type="button"
                        onClick={() => onAskInChat(question)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100"
                      >
                        <span>{isEn ? "Ask in Chat →" : "带去 Chat 快问 →"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => onFollowUpClick?.(question)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs font-medium text-amber-800 transition hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <span>{isEn ? "New Deep Research" : "再开深度研报"}</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </motion.div>
              ))}
            </div>
          </motion.div>
        )}

        {displayedSources.length > 0 && !isSynthesizing && (
          <div className="mt-10 border-t border-slate-200 pt-7">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">参考来源</h3>
              <span className="text-xs text-slate-500">共引用 {displayedSources.length} 篇来源</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {displayedSources.map((src) => (
                <ReferenceRow key={src.id} source={src} />
              ))}
            </div>
          </div>
        )}
      </div>

      {downloadToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-5 bottom-5 z-50 inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 shadow-lg"
        >
          <Check className="h-3.5 w-3.5 text-emerald-600" />
          <span>{downloadToast}</span>
        </div>
      )}
    </article>
  );
}
