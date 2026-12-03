import { consumeNotebookStream, NotebookError, type Candidate, type Detail, type Item, type SearchMode, type Source, type StreamEvent } from "./notebook-api";

export type SuggestionAction = "approve" | "reject";
export type SuggestionDecision = "approved" | "rejected";
export type PublicSuggestion = { id: string; url: string; title?: string | null; status: "pending" | SuggestionDecision };
export type PublicArtifact = { id: string; turn_id?: string | null; format: string; title: string; content: object; created_at: string };
export type PublicGuide = { kind?: string; title?: string; summary: string; topics: string[] };
export type PublicUsage = { chat_used: number; chat_limit: number; fetch_used: number; fetch_limit: number };

export const PUBLIC_HISTORY_KEY = "findesk:public-notebook:history:v1";
export const PUBLIC_SCOPE_KEY = "findesk:public-notebook:scope:v1";
export const PUBLIC_SESSION_KEY = "findesk:public-notebook:session:v1";
export const PUBLIC_FEEDBACK_KEY = "findesk:public-notebook:feedback:v1";

export function publicSessionId(): string | undefined {
  try {
    let id = localStorage.getItem(PUBLIC_SESSION_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(PUBLIC_SESSION_KEY, id);
    }
    return id;
  } catch { /* Storage may be unavailable. */ }
}

export function readPublicFeedback(): Record<string, "up" | "down"> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PUBLIC_FEEDBACK_KEY) ?? "{}");
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      return Object.fromEntries(Object.entries(stored)
        .filter((entry): entry is [string, "up" | "down"] => entry[1] === "up" || entry[1] === "down"));
    }
  } catch { /* Storage may be unavailable. */ }
  return {};
}

export function writePublicFeedback(id: string, value?: "up" | "down") {
  try {
    const feedback = readPublicFeedback();
    if (value) feedback[id] = value;
    else delete feedback[id];
    localStorage.setItem(PUBLIC_FEEDBACK_KEY, JSON.stringify(feedback));
  } catch { /* Storage may be unavailable. */ }
}

export function readPublicScope(): string[] | undefined {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(PUBLIC_SCOPE_KEY) ?? "null");
    if (Array.isArray(ids)) return [...new Set(ids.filter((id): id is string => typeof id === "string"))];
  } catch { /* Storage may be unavailable. */ }
}

export function writePublicScope(ids?: string[]) {
  try {
    if (ids) localStorage.setItem(PUBLIC_SCOPE_KEY, JSON.stringify(ids));
    else localStorage.removeItem(PUBLIC_SCOPE_KEY);
  } catch { /* Storage may be unavailable. */ }
}

export type PublicMessage = Detail["messages"][number] & { progress?: string };
export type PublicDetail = Omit<Detail, "messages"> & { messages: PublicMessage[] };

export function publicAccessRevoked(error: unknown) {
  return error instanceof NotebookError && [401, 403, 404, 410].includes(error.status);
}

async function request(path: string, signal: AbortSignal, method = "GET", body?: unknown, token?: string) {
  const headers = new Headers({ Accept: path.endsWith("/stream") ? "text/event-stream" : "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(`/api/public-notebook${path}`, {
    signal, method, headers, cache: "no-store", body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const detail = payload?.detail ?? payload?.message;
    throw new NotebookError(typeof detail === "string" ? detail : `请求失败（${response.status}）。`, response.status);
  }
  return response;
}

export const publicNotebookApi = {
  async detail(signal: AbortSignal): Promise<PublicDetail> {
    return (await request("", signal)).json();
  },
  async source(id: string, signal: AbortSignal): Promise<{ source: Source }> {
    return (await request(`/sources/${encodeURIComponent(id)}`, signal)).json();
  },
  async stream(query: string, requestId: string, sourceIds: readonly string[], emit: (event: StreamEvent) => void, signal: AbortSignal, webSearch = true) {
    const response = await request("/messages/stream", signal, "POST", { query, request_id: requestId, source_ids: sourceIds, web_search: webSearch });
    await consumeNotebookStream(response, emit, signal);
  },
  async promoteSource(id: string, signal: AbortSignal): Promise<{ source: Source }> {
    return (await request(`/sources/${encodeURIComponent(id)}/promote`, signal, "POST", {})).json();
  },
  async discover(query: string, mode: SearchMode, signal: AbortSignal): Promise<{ candidates: Candidate[]; warnings?: string[] }> {
    return (await request("/discover", signal, "POST", { query, mode })).json();
  },
  async submitSuggestions(items: Item[], signal: AbortSignal): Promise<{ submitted: number }> {
    return (await request("/suggestions", signal, "POST", { items })).json();
  },
  async admin(token: string, signal: AbortSignal): Promise<{ authorized: boolean }> {
    return (await request("/admin", signal, "GET", undefined, token)).json();
  },
  async suggestions(token: string, signal: AbortSignal): Promise<{ suggestions: PublicSuggestion[] }> {
    return (await request("/admin/suggestions", signal, "GET", undefined, token)).json();
  },
  async moderateSuggestion(id: string, action: SuggestionAction, token: string, signal: AbortSignal): Promise<{ status: SuggestionDecision }> {
    return (await request(`/admin/suggestions/${encodeURIComponent(id)}`, signal, "POST", { action }, token)).json();
  },
  async importSources(items: Item[], token: string, signal: AbortSignal): Promise<{ sources: Source[] }> {
    return (await request("/admin/sources", signal, "POST", { items }, token)).json();
  },
  async importSource(url: string, title: string | undefined, signal: AbortSignal): Promise<{ source: Source }> {
    return (await request("/import", signal, "POST", { url, title })).json();
  },
  async importFile(file: File, title: string | undefined, signal: AbortSignal): Promise<{ source: Source }> {
    const form = new FormData();
    form.append("file", file);
    if (title) form.append("title", title);
    const response = await fetch("/api/public-notebook/import/file", {
      signal, method: "POST", body: form, cache: "no-store",
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      const detail = payload?.detail ?? payload?.message;
      throw new NotebookError(typeof detail === "string" ? detail : `上传失败（${response.status}）。`, response.status);
    }
    return response.json();
  },
  async importText(title: string, content: string, sessionId: string | undefined, signal: AbortSignal): Promise<{ note: Source }> {
    return (await request("/import/text", signal, "POST", { title, content, session_id: sessionId })).json();
  },
  async createNote(title: string, content: string, sessionId: string | undefined, signal: AbortSignal): Promise<{ note: Source }> {
    return (await request("/notes", signal, "POST", { title, content, session_id: sessionId })).json();
  },
  async updateNote(id: string, title: string | undefined, content: string | undefined, signal: AbortSignal): Promise<{ note: Source }> {
    return (await request(`/notes/${encodeURIComponent(id)}`, signal, "PATCH", { title, content })).json();
  },
  async deleteNote(id: string, signal: AbortSignal) {
    await request(`/notes/${encodeURIComponent(id)}`, signal, "DELETE");
  },
  async artifacts(signal: AbortSignal): Promise<{ artifacts: PublicArtifact[] }> {
    return (await request("/artifacts", signal)).json();
  },
  async saveArtifact(turnId: string, format: string, title: string, content: object, sessionId: string | undefined, signal: AbortSignal): Promise<{ artifact: PublicArtifact }> {
    return (await request("/artifacts", signal, "POST", { turn_id: turnId, format, title, content, session_id: sessionId })).json();
  },
  async remove(kind: "sources" | "messages", id: string, token: string, signal: AbortSignal) {
    await request(`/admin/${kind}/${encodeURIComponent(id)}`, signal, "DELETE", undefined, token);
  },
  async sourceGuide(id: string, signal: AbortSignal): Promise<{ guide: PublicGuide }> {
    return (await request(`/sources/${encodeURIComponent(id)}/guide`, signal)).json();
  },
  async retrySource(id: string, signal: AbortSignal): Promise<{ source: Source }> {
    return (await request(`/sources/${encodeURIComponent(id)}/retry`, signal, "POST")).json();
  },
  async generateArtifact(turnId: string, format: string, sessionId: string | undefined, signal: AbortSignal, force = false): Promise<{ artifact: PublicArtifact }> {
    return (await request("/artifacts/generate", signal, "POST", { turn_id: turnId, format, session_id: sessionId, ...(force ? { force: true } : {}) })).json();
  },
  async usage(signal: AbortSignal): Promise<PublicUsage> {
    return (await request("/usage", signal)).json();
  },
};

export function readPublicHistory(): PublicDetail | undefined {
  try {
    const cached = JSON.parse(localStorage.getItem(PUBLIC_HISTORY_KEY) ?? "null");
    if (typeof cached?.notebook?.title === "string" && Array.isArray(cached.messages) &&
      cached.messages.every((row: PublicMessage) => typeof row?.id === "string" && typeof row.content === "string" && typeof row.role === "string")) {
      const cachedSources = Array.isArray(cached.sources)
        ? cached.sources.filter((item: Source) => typeof item?.id === "string" && typeof item.title === "string")
        : [];
      return { notebook: cached.notebook, messages: cached.messages, sources: cachedSources, notes: [] };
    }
  } catch { /* Public history is optional. */ }
}

export function writePublicHistory(detail?: PublicDetail) {
  try {
    if (detail) {
      localStorage.setItem(PUBLIC_HISTORY_KEY, JSON.stringify({
        notebook: detail.notebook,
        messages: detail.messages,
        sources: detail.sources.slice(-40).map((item) => ({
          id: item.id,
          title: item.title,
          url: item.url,
          status: item.status,
          excerpt: item.excerpt,
          kind: item.kind,
          origin: item.origin,
          site_name: item.site_name,
          site_icon: item.site_icon,
          published_at: item.published_at,
        })),
      }));
    } else localStorage.removeItem(PUBLIC_HISTORY_KEY);
  } catch { /* Storage may be unavailable. */ }
}

export function pendingPublicMessage(message: PublicMessage) {
  return message.status === "streaming" || message.status === "pending" || message.status === "queued" || message.status === "running";
}
