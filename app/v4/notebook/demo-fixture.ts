import type { Candidate, Detail, Message, NotebookApi, Source } from "@/lib/notebook-api";

export const DEMO_QUESTION = "腾讯 2024 年年度与第三季度的收入分别是多少？";
const storageKey = "findesk.notebook.demo.v1";
const items = [
  { id: "annual", title: "腾讯 2024 年度业绩", date: "2025-03-19", site_name: "腾讯投资者关系", url: "https://example.org/findesk-demo/tencent-2024", locator: "年度业绩 · 收入摘要", excerpt: "2024 年全年收入为人民币 6,603 亿元。", status: "ready" },
  { id: "q3", title: "腾讯 2024 年第三季度业绩", date: "2024-11-13", site_name: "腾讯投资者关系", url: "https://example.org/findesk-demo/tencent-q3-2024", locator: "第三季度业绩 · 收入摘要", excerpt: "2024 年第三季度收入为人民币 1,672 亿元。", status: "ready" },
  { id: "q2", title: "腾讯 2024 年第二季度业绩", date: "2024-08-14", site_name: "腾讯投资者关系", url: "https://example.org/findesk-demo/tencent-q2-2024", locator: "第二季度业绩 · 收入摘要", excerpt: "2024 年第二季度收入为人民币 1,611 亿元。", status: "partial", gaps: ["附注与分部明细未纳入此样本。"] },
  { id: "appendix", title: "财报附注索引（失败样本）", site_name: "演示资料库", url: "https://example.org/findesk-demo/appendix", locator: "", excerpt: "用于演示网页可发现但正文无法读取的状态。", status: "unavailable", gaps: ["演示样本未提供正文。"] },
] satisfies (Source & { date?: string; site_name: string; locator: string })[];

function fixtureSource(item: (typeof items)[number]): Source {
  return { id: item.id, title: item.title, url: item.url, status: item.status, gaps: item.gaps,
    excerpt: item.status === "unavailable" ? undefined : item.excerpt,
    content: item.status === "unavailable" ? undefined : `演示摘录 · 非实时\n\n${item.locator}\n\n${item.excerpt}` };
}

export function demoSeed(): Detail {
  return {
    notebook: { id: "tencent", title: "腾讯财报研究", description: "对照不同报告期间的披露口径，核对数字与原文。", selected_source_ids: ["annual"] },
    sources: [fixtureSource(items[0])], messages: [], notes: [],
  };
}

function read(): Detail[] {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) return JSON.parse(saved);
  } catch { /* Fall back to the built-in sample. */ }
  return [demoSeed()];
}

function write(entries: Detail[]) {
  try { localStorage.setItem(storageKey, JSON.stringify(entries)); }
  catch { throw new Error("无法写入本地演示数据，请检查浏览器存储设置。"); }
}

function find(entries: Detail[], id: string) {
  const entry = entries.find(({ notebook }) => notebook.id === id);
  if (!entry) throw new Error("找不到该演示笔记本。");
  return entry;
}

function wait(signal: AbortSignal, ms: number) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export function publicDemoSources(): Source[] {
  return items.map(fixtureSource);
}

export function makeAnswer(query: string, sources: Source[], ids: string[]) {
  const available = items.filter((item) => ids.includes(item.id) && sources.some((s) => s.id === item.id && s.status !== "unavailable"));
  const periods = [
    { id: "annual", label: "2024 年全年收入", match: /全年|年度|年报|annual|full.year/i },
    { id: "q3", label: "2024 年第三季度收入", match: /第三季|三季度|Q3/i },
    { id: "q2", label: "2024 年第二季度收入", match: /第二季|二季度|Q2/i },
  ];
  const requested = periods.filter(({ match }) => match.test(query));
  const unsupported = /成本|利润|净利|毛利|资本开支|员工|现金流|分部|股息|预测|实时|最新|上半年|下半年|[一四1234]月份|第?[一四]季|第?[14]季|\b(?:Q[14]|H[12])\b/i.test(query);
  const years = query.match(/(?<!\d)\d{4}(?!\d)/g) ?? [];
  if (!/腾讯|\btencent\b/i.test(query) || !/收入|营收|\brevenues?\b/i.test(query) || !requested.length || unsupported || years.some((year) => year !== "2024")) {
    return {
      content: `**演示回答 · 非实时**\n\n演示资料仅覆盖腾讯 2024 年的全年、第二季度和第三季度收入。可试试「${DEMO_QUESTION}」；其他公司、期间或指标请在真实模式中导入对应资料。`,
      citations: [],
    };
  }
  const evidence = available.filter(({ id }) => requested.some((period) => period.id === id));
  const citations = evidence.map((item, index) => ({ n: index + 1, source_id: item.id, title: item.title, quote: item.excerpt, locator: item.locator }));
  const missing = requested.filter(({ id }) => !available.some((item) => item.id === id)).map(({ label }) => label);
  const paragraphs = ["**演示回答 · 非实时**", ...evidence.map((item, index) => `- 腾讯：${item.excerpt} [${index + 1}]`)];
  if (missing.length) paragraphs.push(`**已选来源未覆盖**：${missing.join("、")}。可查找补充来源，导入并勾选后重新回答。`);
  if (evidence.length > 1 && evidence.some(({ id }) => id === "annual")) paragraphs.push("全年与单季的统计期间不同，不能直接作为同比增速比较。");
  return { content: paragraphs.join("\n\n"), citations };
}

export const demoNotebookApi: NotebookApi = {
  async list(signal) {
    signal.throwIfAborted();
    return { notebooks: read().map(({ notebook, sources }) => ({ ...notebook, source_count: sources.length })) };
  },
  async create(title, signal) {
    signal.throwIfAborted();
    const notebook = { id: crypto.randomUUID(), title, selected_source_ids: [] };
    write([...read(), { notebook, sources: [], messages: [], notes: [] }]);
    return { notebook };
  },
  async detail(id, signal) { signal.throwIfAborted(); return find(read(), id); },
  async patch(id, fields, signal) {
    signal.throwIfAborted();
    const entries = read();
    const entry = find(entries, id);
    Object.assign(entry.notebook, fields);
    write(entries);
    return { notebook: entry.notebook };
  },
  async remove(id, signal) { signal.throwIfAborted(); write(read().filter(({ notebook }) => notebook.id !== id)); },
  async search(_id, query, mode, signal) {
    await wait(signal, mode === "deep" ? 420 : 180);
    const ordered = [...items].sort((a, b) => rank(b.id, query) - rank(a.id, query));
    const candidates: Candidate[] = (/腾讯|tencent|财报|收入|季度|年报|附注|Q[234]/i.test(query) ? ordered : [])
      .slice(0, mode === "deep" ? 4 : 2).map(({ title, url, excerpt, date, site_name }) => ({ title, url, snippet: excerpt, date, site_name }));
    return { candidates, warnings: candidates.length ? undefined : ["演示资料库仅覆盖腾讯 2024 年财报样本。"] };
  },
  async importSources(id, requested, signal) {
    await wait(signal, 320);
    const entries = read();
    const entry = find(entries, id);
    const sources = requested.map(({ url, title }) => {
      const existing = entry.sources.find((source) => source.url === url);
      const fixture = items.find((item) => item.url === url);
      return existing ?? (fixture ? fixtureSource(fixture) : { id: crypto.randomUUID(), url, title: title || url, status: "unavailable" as const, gaps: ["演示模式仅读取内置样本。"] });
    });
    entry.sources = [...new Map([...entry.sources, ...sources].map((source) => [source.id, source])).values()];
    write(entries);
    return { sources };
  },
  async source(id, sid, signal) {
    await wait(signal, 120);
    const source = find(read(), id).sources.find((entry) => entry.id === sid);
    if (!source) throw new Error("来源已移除。");
    return { source };
  },
  async removeSource(id, sid, signal) {
    signal.throwIfAborted();
    const entries = read();
    const entry = find(entries, id);
    entry.sources = entry.sources.filter(({ id }) => id !== sid);
    entry.notebook.selected_source_ids = entry.notebook.selected_source_ids?.filter((selected) => selected !== sid);
    write(entries);
  },
  async stream(id, { query, source_ids, request_id }, emit, signal) {
    signal.throwIfAborted();
    const entry = find(read(), id);
    const previous = entry.messages.find((message) => message.id === request_id);
    if (previous) { emit({ type: "done", message: previous }); return; }
    const answer = makeAnswer(query, entry.sources, source_ids);
    emit({ type: "progress", message: "正在整理本轮勾选的演示资料…" });
    await wait(signal, 300);
    for (const text of answer.content.match(/[^\n]{1,12}|\n/g) ?? []) {
      await wait(signal, 35);
      emit({ type: "delta", text });
    }
    emit({ type: "citations", citations: answer.citations });
    const message: Message = { ...answer, id: request_id, role: "assistant", status: "completed" };
    const entries = read();
    const stored = find(entries, id);
    stored.messages.push({ id: `question-${request_id}`, role: "user", content: query }, message);
    write(entries);
    emit({ type: "done", message });
  },
  async save(id, mid, signal) {
    signal.throwIfAborted();
    const entries = read();
    const entry = find(entries, id);
    const existing = entry.notes.find(({ message_id }) => message_id === mid);
    if (existing) return { note: existing };
    const index = entry.messages.findIndex(({ id }) => id === mid);
    if (index < 0) throw new Error("找不到已完成的回答。");
    const { content, citations } = entry.messages[index];
    const note = { id: crypto.randomUUID(), title: entry.messages[index - 1]?.content.slice(0, 48) || "研究笔记", content, citations, message_id: mid };
    entry.notes.unshift(note);
    write(entries);
    return { note };
  },
};

function rank(id: string, query: string) {
  if (id === "q3" && /第三季|三季度|Q3/i.test(query)) return 3;
  if (id === "q2" && /第二季|二季度|Q2/i.test(query)) return 3;
  if (id === "appendix" && /附注/.test(query)) return 3;
  return id === "annual" ? 2 : id === "q3" ? 1 : 0;
}
