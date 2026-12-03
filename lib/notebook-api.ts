import { createClient } from "@/utils/supabase/client";

export type SearchMode = "quick" | "deep";
export type Candidate = { title: string; url: string; snippet: string; site_name?: string; date?: string; authority?: string | number };
export type Source = {
  id: string; title: string; url: string; status: "ready" | "partial" | "unavailable";
  content?: string; excerpt?: string; gaps?: string[]; fetched_at?: string;
  kind?: "web" | "paste" | "file" | "youtube" | "note";
  origin?: "local" | "web";
  site_name?: string;
  site_icon?: string;
  published_at?: string;
  rerank_score?: number;
  cached?: boolean;
};
export type Citation = { n: number; source_id: string; title: string; url?: string; quote?: string; locator?: string };
export type Message = {
  id: string; role: string; content: string; citations?: Citation[]; status?: string;
  search_queries?: string[]; search_source_ids?: string[]; token_saved?: number;
};
export type Note = { id: string; title: string; content: string; citations?: Citation[]; message_id?: string };
export type Notebook = {
  id: string; title: string; description?: string; status?: string; source_count?: number;
  vector_chunk_count?: number; updated_at?: string; selected_source_ids?: string[];
};
export type Detail = { notebook: Notebook; sources: Source[]; messages: Message[]; notes: Note[] };
export type Patch = Partial<Pick<Notebook, "title" | "status" | "selected_source_ids">>;
export type Item = { url: string; title?: string };
export type Question = { query: string; source_ids: string[]; request_id: string };
export type StreamEvent =
  | { type: "progress"; message: string; message_id?: string }
  | { type: "intent"; queries: string[]; message?: string }
  | { type: "source"; source: Source }
  | { type: "delta"; text: string }
  | { type: "citations"; citations: Citation[] }
  | { type: "suggest"; questions: string[] }
  | { type: "done"; message: Message };
export type NotebookApi = {
  list(signal: AbortSignal): Promise<{ notebooks: Notebook[] }>;
  create(title: string, signal: AbortSignal): Promise<{ notebook: Notebook }>;
  detail(id: string, signal: AbortSignal): Promise<Detail>;
  patch(id: string, fields: Patch, signal: AbortSignal): Promise<{ notebook: Notebook }>;
  remove(id: string, signal: AbortSignal): Promise<void>;
  search(id: string, query: string, mode: SearchMode, signal: AbortSignal): Promise<{ candidates: Candidate[]; warnings?: string[] }>;
  importSources(id: string, items: Item[], signal: AbortSignal): Promise<{ sources: Source[] }>;
  source(id: string, sid: string, signal: AbortSignal): Promise<{ source: Source }>;
  removeSource(id: string, sid: string, signal: AbortSignal): Promise<void>;
  stream(id: string, question: Question, onEvent: (event: StreamEvent) => void, signal: AbortSignal): Promise<void>;
  save(id: string, mid: string, signal: AbortSignal): Promise<{ note: Note }>;
};

export function safeLink(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url.href;
  } catch { /* Ignore malformed and relative URLs. */ }
}

export class NotebookError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function response(path: string, signal: AbortSignal, method = "GET", body?: unknown) {
  const headers = new Headers({ Accept: path.endsWith("/stream") ? "text/event-stream" : "application/json" });
  try {
    const { data } = await createClient().auth.getSession();
    if (data.session?.access_token) headers.set("Authorization", `Bearer ${data.session.access_token}`);
  } catch { /* Local setups may omit Supabase. The API enforces access. */ }
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const res = await fetch(`/api/notebooks${path}`, { signal, method, headers, cache: "no-store", body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    const detail = payload?.detail ?? payload?.message;
    const message = typeof detail === "string" && detail !== "Not Found" ? detail : undefined;
    const fallback: Record<number, string> = {
      401: "请登录后打开笔记本。", 402: "问答额度不足。", 403: "当前账号没有访问权限。",
      404: "找不到该笔记本资源，或服务尚未接入。", 429: "请求过于频繁，请稍后重试。",
      502: "无法连接笔记本服务。", 503: "笔记本服务暂时不可用。", 504: "笔记本服务响应超时。",
    };
    throw new NotebookError(res.status >= 500 ? fallback[res.status] || "笔记本服务出错。" : message || fallback[res.status] || `请求失败（${res.status}）。`, res.status);
  }
  return res;
}

async function json<T>(path: string, signal: AbortSignal, method?: string, body?: unknown): Promise<T> {
  return (await response(path, signal, method, body)).json();
}

export async function consumeNotebookStream(res: Response, emit: (event: StreamEvent) => void, signal: AbortSignal) {
  if (!res.body || !res.headers.get("content-type")?.includes("text/event-stream")) throw new Error("笔记本服务未返回回答流。");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let type = "";
  let data: string[] = [];
  let done = false;
  function line(value: string) {
    if (value.startsWith("event:")) type = value.slice(6).trim();
    else if (value.startsWith("data:")) data.push(value.slice(5).replace(/^ /, ""));
    else if (!value) {
      if (data.length && (!done || type === "suggest") && ["progress", "intent", "source", "delta", "citations", "suggest", "done", "error"].includes(type)) {
        const payload = JSON.parse(data.join("\n"));
        signal.throwIfAborted();
        switch (type) {
          case "error": throw new Error(payload.message || "回答生成失败。");
          case "progress":
            emit({ type, message: payload.message, ...(typeof payload.message_id === "string" && { message_id: payload.message_id }) });
            break;
          case "intent":
            if (Array.isArray(payload.queries)) {
              emit({ type, queries: payload.queries.filter((q: unknown): q is string => typeof q === "string"), message: payload.message });
            }
            break;
          case "source":
            if (payload.source && typeof payload.source.id === "string") {
              emit({ type, source: payload.source });
            }
            break;
          case "delta": emit({ type, text: payload.text }); break;
          case "citations": emit({ type, citations: payload.citations }); break;
          case "suggest":
            if (Array.isArray(payload.questions)) {
              const questions = payload.questions.filter((item: unknown): item is string => typeof item === "string" && Boolean(item.trim()));
              if (questions.length) emit({ type, questions: questions.slice(0, 3) });
            }
            break;
          case "done":
            if (!payload.message?.id || payload.message.role !== "assistant" || typeof payload.message.content !== "string") {
              throw new Error("回答流缺少完整的结束消息。");
            }
            emit({ type, message: payload.message });
            done = true;
        }
      }
      type = "";
      data = [];
    }
  }
  try {
    // Follow-up suggestions may arrive after the completed answer.
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
      let newline: RegExpExecArray | null;
      // Wait for the next chunk when a trailing CR could be the start of CRLF.
      while ((newline = /\r\n|\n|\r(?!$)/.exec(buffer))) {
        line(buffer.slice(0, newline.index));
        buffer = buffer.slice(newline.index + newline[0].length);
      }
      if (chunk.done) {
        if (buffer) line(buffer.replace(/\r$/, ""));
        line("");
        break;
      }
    }
    if (!done) throw new Error("回答流提前结束，请重试。");
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const path = (id: string) => `/${encodeURIComponent(id)}`;
const sourcePath = (id: string, sid: string) => `${path(id)}/sources/${encodeURIComponent(sid)}`;
export const liveNotebookApi: NotebookApi = {
  list: (signal) => json("", signal),
  create: (title, signal) => json("", signal, "POST", { title }),
  detail: (id, signal) => json(path(id), signal),
  patch: (id, fields, signal) => json(path(id), signal, "PATCH", fields),
  async remove(id, signal) { await response(path(id), signal, "DELETE"); },
  search: (id, query, mode, signal) => json(`${path(id)}/sources/search`, signal, "POST", { query, mode }),
  importSources: (id, items, signal) => json(`${path(id)}/sources`, signal, "POST", { items }),
  source: (id, sid, signal) => json(sourcePath(id, sid), signal),
  async removeSource(id, sid, signal) { await response(sourcePath(id, sid), signal, "DELETE"); },
  async stream(id, question, emit, signal) {
    await consumeNotebookStream(await response(`${path(id)}/messages/stream`, signal, "POST", question), emit, signal);
  },
  save: (id, message_id, signal) => json(`${path(id)}/notes`, signal, "POST", { message_id }),
};
