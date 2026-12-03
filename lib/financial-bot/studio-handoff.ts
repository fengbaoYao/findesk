import type { SandboxFile, SourceEvidence } from "@/lib/financial-bot/types";

const CHAT_SESSIONS_KEY = "findesk:chat:sessions:v1";

export type AgentStudioHandoffInput = {
  taskId?: string | null;
  title?: string;
  query: string;
  answer: string;
  symbol?: string | null;
  evidence?: SourceEvidence[];
  sandboxFiles?: SandboxFile[];
};

/** Persist an Agent run as a Studio-ready turn in local chat sessions and return the target URL. */
export function prepareAgentStudioHandoff(
  input: AgentStudioHandoffInput,
  isEn = false,
): string {
  const safeTaskKey = (input.taskId || `adhoc-${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9_-]/g, "");
  const sessionId = `agent-handoff-${safeTaskKey}`;
  const turnId = `agent-turn-${safeTaskKey}`;
  const questionText = (input.query || input.title || (isEn ? "Personal-Agent Sandbox Output" : "Personal-Agent 沙箱分析结果")).trim();

  const fileList = (input.sandboxFiles ?? []).filter((f) => f?.name);
  const artifactFooter =
    fileList.length > 0
      ? `\n\n### ${isEn ? "Sandbox Artifacts" : "沙箱产物文件"}\n${fileList
          .map((f) => `- \`${f.name}\` (${f.mime || "file"})`)
          .join("\n")}`
      : "";

  const answerText = `${(input.answer || "").trim()}${artifactFooter}`.trim() || questionText;
  const cleanTitle = (input.title || questionText).slice(0, 38);

  const sessionRecord = {
    id: sessionId,
    title: cleanTitle,
    updatedAt: new Date().toISOString(),
    symbol: input.symbol || undefined,
    turns: [
      {
        id: turnId,
        question: questionText,
        answer: answerText,
        symbol: input.symbol || undefined,
        result: {
          evidence: (input.evidence ?? []).map((ev, idx) => ({
            source_number: (ev as SourceEvidence & { source_number?: number | null }).source_number ?? idx + 1,
            title: ev.title || ev.source,
            source: ev.source,
            url: ev.url || null,
            data_as_of: ev.data_as_of || null,
            excerpts: ev.excerpts ?? [],
          })),
        },
      },
    ],
  };

  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(CHAT_SESSIONS_KEY);
      const parsed = raw ? (JSON.parse(raw) as Array<{ id?: string }>) : [];
      const existing = Array.isArray(parsed) ? parsed.filter((item) => item?.id !== sessionId) : [];
      window.localStorage.setItem(CHAT_SESSIONS_KEY, JSON.stringify([sessionRecord, ...existing].slice(0, 20)));
    } catch {
      /* Storage optional; fall back cleanly. */
    }
  }

  return `/chat/studio?session=${encodeURIComponent(sessionId)}&turn=${encodeURIComponent(turnId)}${isEn ? "&lang=en" : ""}`;
}
