import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_RESEARCH_TASKS,
  createResearchTaskId,
  getResearchTask,
  loadResearchTasks,
  removeResearchTask,
  upsertResearchTask,
} from "../lib/deep-research-storage.ts";

function makeMemoryStorage() {
  const data = new Map();
  return {
    getItem(key) {
      return data.get(key) ?? null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

function makeTask(id, query = "腾讯控股估值分析") {
  const now = new Date().toISOString();
  return {
    id,
    query,
    status: "completed",
    createdAt: now,
    updatedAt: now,
    watchlistSymbols: ["00700.HK"],
    portfolioNote: "",
    plan: { goal: "goal", outline: ["a"], queries: ["q"] },
    timeline: [],
    crossVerification: null,
    sourcesMap: {},
    reportMarkdown: "# Report",
    followUps: [],
    meta: { totalSources: 3, elapsedSeconds: 12 },
    errorMessage: null,
  };
}

test("createResearchTaskId produces distinct dr- prefixed IDs", () => {
  const a = createResearchTaskId();
  const b = createResearchTaskId();
  assert.ok(a.startsWith("dr-"));
  assert.notEqual(a, b);
});

test("upsertResearchTask persists, retrieves, updates order, and enforces cap", () => {
  const store = makeMemoryStorage();
  for (let i = 0; i < MAX_RESEARCH_TASKS + 4; i += 1) {
    upsertResearchTask(makeTask(`dr-${i}`, `课题 ${i}`), store);
  }
  const list = loadResearchTasks(store);
  assert.equal(list.length, MAX_RESEARCH_TASKS);
  assert.equal(list[0].id, `dr-${MAX_RESEARCH_TASKS + 3}`);
  assert.equal(getResearchTask(`dr-${MAX_RESEARCH_TASKS + 2}`, store)?.query, `课题 ${MAX_RESEARCH_TASKS + 2}`);
});

test("removeResearchTask deletes target entry without affecting siblings", () => {
  const store = makeMemoryStorage();
  upsertResearchTask(makeTask("dr-1", "一"), store);
  upsertResearchTask(makeTask("dr-2", "二"), store);
  const after = removeResearchTask("dr-1", store);
  assert.equal(after.length, 1);
  assert.equal(after[0].id, "dr-2");
  assert.equal(getResearchTask("dr-1", store), null);
});
