import type {
  CrossVerificationData,
  ResearchMeta,
  ResearchPlan,
  ResearchStatus,
  SourceItem,
  TimelineNode,
} from "@/types/deep-research";

export const RESEARCH_TASKS_KEY = "findesk:deep-research:tasks:v1";
export const MAX_RESEARCH_TASKS = 15;

export type StoredResearchTask = {
  id: string;
  query: string;
  status: ResearchStatus;
  createdAt: string;
  updatedAt: string;
  watchlistSymbols: string[];
  portfolioNote: string;
  plan: ResearchPlan | null;
  timeline: TimelineNode[];
  crossVerification: CrossVerificationData | null;
  sourcesMap: Record<number, SourceItem>;
  reportMarkdown: string;
  followUps: string[];
  meta: ResearchMeta | null;
  errorMessage: string | null;
};

type StorageLike = {
  getItem: (key: string) => string | null;
  setItem?: (key: string, value: string) => void;
};

function resolveStorage(custom?: StorageLike | null): StorageLike | null {
  if (custom) return custom;
  if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  return null;
}

export function createResearchTaskId(): string {
  return `dr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function loadResearchTasks(customStorage?: StorageLike | null): StoredResearchTask[] {
  const store = resolveStorage(customStorage);
  if (!store) return [];
  try {
    const raw = store.getItem(RESEARCH_TASKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredResearchTask =>
        Boolean(item) && typeof item === "object" && typeof item.id === "string" && typeof item.query === "string",
    );
  } catch {
    return [];
  }
}

export function getResearchTask(
  id: string,
  customStorage?: StorageLike | null,
): StoredResearchTask | null {
  if (!id) return null;
  return loadResearchTasks(customStorage).find((t) => t.id === id) ?? null;
}

export function upsertResearchTask(
  task: StoredResearchTask,
  customStorage?: StorageLike | null,
): StoredResearchTask[] {
  const existing = loadResearchTasks(customStorage).filter((item) => item.id !== task.id);
  const next = [task, ...existing].slice(0, MAX_RESEARCH_TASKS);
  const store = resolveStorage(customStorage);
  try {
    store?.setItem?.(RESEARCH_TASKS_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage quota errors */
  }
  return next;
}

export function removeResearchTask(
  id: string,
  customStorage?: StorageLike | null,
): StoredResearchTask[] {
  const next = loadResearchTasks(customStorage).filter((item) => item.id !== id);
  const store = resolveStorage(customStorage);
  try {
    store?.setItem?.(RESEARCH_TASKS_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage quota errors */
  }
  return next;
}
