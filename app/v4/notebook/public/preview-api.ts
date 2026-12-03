import type { Item, Message, SearchMode, Source, StreamEvent } from "@/lib/notebook-api";
import { NotebookError } from "@/lib/notebook-api";
import type { PublicArtifact, PublicDetail, PublicGuide, PublicUsage } from "@/lib/public-notebook-api";
import { DEMO_QUESTION, demoNotebookApi, makeAnswer, publicDemoSources } from "../demo-fixture";

const sample = publicDemoSources();
const sources: Source[] = sample
  .filter(({ id }) => id !== "appendix" && id !== "q2")
  .map((item) => ({ ...item, origin: "local" as const, site_name: "腾讯投资者关系" }));
const demoWebHits: Source[] = [
  {
    id: "demo-web-1",
    title: "腾讯控股 2024 年全年及 Q4 业绩点评：视频号与 AI 驱动广告高增",
    url: "https://example.org/findesk-demo/web-tencent-ai",
    status: "ready",
    kind: "web",
    origin: "web",
    site_name: "证券时报",
    published_at: "2025-03-20",
    excerpt: "2024 年全年营收 6,603 亿元（+8% YoY），营销服务收入同比增长 20%，AI 大模型投入加码。",
    content: "演示联网检索正文：腾讯 2024 年全年总营收人民币 6,603 亿元，同比增长 8%；AI 赋能广告精准投放与视频号商业化加速。",
  },
  {
    id: "demo-web-2",
    title: "港股科技财报追踪：腾讯 2024 年 Q3 与全年收入口径拆解",
    url: "https://example.org/findesk-demo/web-tencent-q3",
    status: "ready",
    kind: "web",
    origin: "web",
    site_name: "财联社",
    published_at: "2025-03-19",
    excerpt: "Q3 单季收入 1,672 亿元人民币，全年实现稳健增长。",
    content: "演示联网检索正文：2024 年第三季度收入为人民币 1,672 亿元，全年为人民币 6,603 亿元。",
  },
];
const example = makeAnswer(DEMO_QUESTION, sources, sources.map(({ id }) => id));
const initialMessages: Message[] = [
  { id: "demo-question", role: "user", content: DEMO_QUESTION },
  {
    id: "demo-answer",
    role: "assistant",
    status: "completed",
    search_queries: ["腾讯 2024 年全年营收", "腾讯 2024 Q3 财报增长"],
    search_source_ids: demoWebHits.map((s) => s.id),
    ...example,
  },
];
const historyKey = "findesk:public-notebook:demo-history:v1";
const suggestions = new Set<string>();
const previewArtifacts = new Map<string, PublicArtifact>();
let memory = initialMessages;

function buildDemoArtifact(turnId: string, format: string): PublicArtifact {
  const created_at = new Date().toISOString();
  const id = `${format}:${turnId}`;
  const title = DEMO_QUESTION.slice(0, 60);
  switch (format) {
    case "brief":
      return {
        id, turn_id: turnId, format, title, created_at,
        content: {
          verdict: "腾讯 2024 年全年总营收达 6,603 亿元（+8% YoY），AI 驱动的广告业务成为核心增长引擎 [1][2]。",
          catalysts: [
            "营销服务收入同比增长 20%，AI 精准投放与视频号商业化持续放量 [1]",
            "Q3 单季收入 1,672 亿元保持稳健，高毛利业务占比提升 [2]",
          ],
          risks: [
            "宏观消费复苏斜率与游戏新游排期节奏仍可能带来季度波动 [1]",
          ],
          key_metrics: [
            { label: "全年总营收", value: "6,603 亿元", citation: 1 },
            { label: "全年营收同比", value: "+8%", citation: 1 },
            { label: "营销服务同比", value: "+20%", citation: 1 },
            { label: "Q3 单季营收", value: "1,672 亿元", citation: 2 },
          ],
          gaps: ["当前演示来源未包含分红与回购具体金额明细"],
        },
      };
    case "outline":
      return {
        id, turn_id: turnId, format, title, created_at,
        content: {
          claims: [
            { claim: "2024 年全年总营收达到人民币 6,603 亿元，同比增长 8%", status: "multi", citations: [1, 2], note: "全年总营收在两份来源中均获印证" },
            { claim: "营销服务收入同比增长 20%，主要受视频号与 AI 广告技术驱动", status: "single", citations: [1], note: "仅证券时报业绩点评摘录提及分部增速" },
            { claim: "2024 年 Q3 单季营收为人民币 1,672 亿元", status: "single", citations: [2], note: "来自财联社 Q3 与全年口径拆解" },
            { claim: "AI 资本开支与未来季度利润率指引细节", status: "gap", citations: [], note: "现有来源缺少具体 CapEx 绝对值，需补充完整年报" },
          ],
        },
      };
    case "map":
      return {
        id, turn_id: turnId, format, title, created_at,
        content: {
          root: "腾讯 2024 业绩拆解",
          branches: [
            {
              name: "总盘收入规模",
              tag: "稳健增长",
              citation: 1,
              children: [
                { label: "全年营收 6,603 亿元", detail: "同比增长 8%，全年表现稳健", citation: 1 },
                { label: "Q3 单季 1,672 亿元", detail: "季度收入口径衔接顺畅", citation: 2 },
              ],
            },
            {
              name: "核心增长引擎",
              tag: "AI + 视频号",
              citation: 1,
              children: [
                { label: "营销服务同比 +20%", detail: "AI 赋能精准投放提升广告转化率", citation: 1 },
                { label: "AI 大模型投入加码", detail: "持续强化商业化与产品协同", citation: 1 },
              ],
            },
          ],
        },
      };
    case "infographic":
      return {
        id, turn_id: turnId, format, title, created_at,
        content: {
          headline: "腾讯 2024 营收与核心增速对比",
          kpis: [
            { label: "全年总营收", value: "6,603 亿元", delta: "+8% YoY", tone: "up", citation: 1 },
            { label: "Q3 单季营收", value: "1,672 亿元", delta: "单季口径", tone: "neutral", citation: 2 },
            { label: "营销服务增速", value: "+20%", delta: "领先大盘", tone: "up", citation: 1 },
          ],
          groups: [
            {
              title: "营收规模口径对比",
              unit: "亿元",
              items: [
                { label: "2024 全年总营收", value: 6603, display: "6,603 亿元", citation: 1 },
                { label: "2024 Q3 单季营收", value: 1672, display: "1,672 亿元", citation: 2 },
              ],
            },
            {
              title: "年度同比增速对比",
              unit: "%",
              items: [
                { label: "营销服务收入增速", value: 20, display: "+20%", citation: 1 },
                { label: "集团总营收增速", value: 8, display: "+8%", citation: 1 },
              ],
            },
          ],
          caveat: "全年营收与 Q3 单季营收属不同时间维度，已拆分为独立对比组。",
        },
      };
    case "slides":
      return {
        id, turn_id: turnId, format, title, created_at,
        content: {
          deck_title: "腾讯控股 2024 业绩与 AI 驱动复盘",
          slides: [
            {
              title: "核心经营概览",
              takeaway: "全年总营收 6,603 亿元同比增长 8%，基本盘稳健 [1][2]",
              bullets: ["2024 全年总营收达人民币 6,603 亿元 [1]", "Q3 单季实现营收 1,672 亿元 [2]"],
              speaker_note: "先交代全年收入体量与 Q3 单季基数，建立整体尺度感。",
              citations: [1, 2],
            },
            {
              title: "广告与 AI 商业化",
              takeaway: "营销服务同比增长 20%，AI 精准投放与视频号成最大增量 [1]",
              bullets: ["营销服务增速显著高于集团整体 8% 增速 [1]", "AI 大模型投入正在向商业变现转化 [1]"],
              speaker_note: "重点突出 +20% 广告增速背后的视频号与算法提效逻辑。",
              citations: [1],
            },
          ],
        },
      };
    case "cards":
      return {
        id, turn_id: turnId, format, title, created_at,
        content: {
          cards: [
            { front: "腾讯 2024 年全年总营收及同比增速是多少？", back: "全年总营收 6,603 亿元，同比增长 8%。", evidence: "2024 年全年营收 6,603 亿元（+8% YoY）。", citation: 1 },
            { front: "2024 年营销服务收入增速及核心驱动因素？", back: "同比增长 20%，由视频号商业化与 AI 赋能广告精准投放驱动。", evidence: "营销服务收入同比增长 20%，AI 大模型投入加码。", citation: 1 },
            { front: "腾讯 2024 年 Q3 单季营收是多少？", back: "人民币 1,672 亿元。", evidence: "2024 年第三季度收入为人民币 1,672 亿元。", citation: 2 },
          ],
        },
      };
    case "quiz":
      return {
        id, turn_id: turnId, format, title, created_at,
        content: {
          questions: [
            {
              question: "根据财报摘录，腾讯 2024 年全年营销服务收入同比增速为多少？",
              options: ["8%", "12%", "20%", "25%"],
              answer_index: 2,
              explanation: "引文 [1] 明确指出 2024 年营销服务收入同比增长 20%，整体营收同比增长 8%。",
              citation: 1,
            },
            {
              question: "腾讯 2024 年第三季度单季营收与全年总营收分别是多少？",
              options: ["1,672 亿元 / 6,603 亿元", "1,500 亿元 / 6,200 亿元", "1,850 亿元 / 7,100 亿元", "1,420 亿元 / 5,980 亿元"],
              answer_index: 0,
              explanation: "引文 [2] 明确给出 Q3 单季 1,672 亿元，全年 6,603 亿元。",
              citation: 2,
            },
          ],
        },
      };
    default:
      return {
        id, turn_id: turnId, format: "report", title, created_at,
        content: {
          summary: "腾讯 2024 年全年实现总营收 6,603 亿元，同比增长 8% [1]，其中 Q3 单季收入 1,672 亿元 [2]；营销服务同比高增 20%，AI 与视频号商业化构成核心亮点 [1]。",
          sections: [
            { heading: "一、整体营收规模与季度节奏", body: "2024 年全年总营收达人民币 6,603 亿元（+8% YoY）[1]，其中第三季度单季收入为 1,672 亿元 [2]，整体增速平稳。" },
            { heading: "二、AI 赋能与营销服务高增", body: "营销服务收入同比增长 20%，视频号商业化加速叠加 AI 大模型对广告投放精度的提升，成为拉动收入与毛利结构改善的关键动力 [1]。" },
          ],
          findings: [
            "全年总营收 6,603 亿元（+8% YoY），Q3 单季 1,672 亿元 [1][2]",
            "营销服务同比 +20%，AI 技术与视频号生态共振 [1]",
          ],
          conclusion: "集团核心现金流与高毛利广告业务延续稳健扩张，后续可重点跟踪 AI 资本开支回报与利润率兑现。",
        },
      };
  }
}

function history(): Message[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(historyKey) ?? "null");
    if (Array.isArray(saved) && saved.every((value) => value && typeof value.content === "string" && typeof value.id === "string")) return saved;
  } catch { /* The page still works in memory. */ }
  return memory;
}

function saveHistory(messages: Message[]) {
  memory = messages;
  try { sessionStorage.setItem(historyKey, JSON.stringify(messages)); }
  catch { /* The page still works in memory. */ }
}

export const publicPreviewApi = {
  async detail(signal: AbortSignal): Promise<PublicDetail> {
    signal.throwIfAborted();
    return { notebook: { id: "public-preview", title: "腾讯财报研究" }, sources: [...demoWebHits, ...sources], messages: history(), notes: [] };
  },
  async source(id: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const source = [...sources, ...demoWebHits].find((item) => item.id === id);
    if (!source) throw new NotebookError("演示资料不存在。", 404);
    return { source };
  },
  async stream(query: string, requestId: string, sourceIds: readonly string[], emit: (event: StreamEvent) => void, signal: AbortSignal, webSearch = true) {
    signal.throwIfAborted();
    const messages = history();
    const existing = messages.find(({ id }) => id === requestId);
    if (existing) { emit({ type: "done", message: existing }); return; }
    const waitMs = (ms: number) => new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
      const onAbort = () => { clearTimeout(t); reject(signal.reason); };
      signal.addEventListener("abort", onAbort, { once: true });
    });
    let queries: string[] = [];
    if (webSearch) {
      emit({ type: "progress", message: "正在拆解提问意图…" });
      await waitMs(140);
      queries = [`${query.slice(0, 28)} 财报数据`, `${query.slice(0, 24)} 最新口径`];
      emit({ type: "intent", queries, message: `已拆分为 ${queries.length} 个检索方向，正在调用 DeepSeek 联网搜索…` });
      await waitMs(80);
      for (const webSrc of demoWebHits) {
        emit({ type: "source", source: webSrc });
      }
    }
    const answer = makeAnswer(query, sources, [...sourceIds]);
    const message: Message = {
      ...answer,
      id: requestId,
      role: "assistant",
      status: "completed",
      ...(webSearch ? { search_queries: queries, search_source_ids: demoWebHits.map((s) => s.id), token_saved: 1280 } : {}),
    };
    emit({ type: "progress", message: "已向量召回高相关证据片段，正在生成回答…", message_id: requestId });
    emit({ type: "delta", text: answer.content });
    emit({ type: "citations", citations: answer.citations });
    saveHistory([...messages, { id: `question-${requestId}`, role: "user", content: query }, message].slice(-40));
    emit({ type: "done", message });
    emit({ type: "suggest", questions: ["第三季度营收环比如何？", "增长主要由哪些业务驱动？", "资料中还有哪些口径缺口？"] });
  },
  async promoteSource(id: string, signal: AbortSignal): Promise<{ source: Source }> {
    signal.throwIfAborted();
    const found = demoWebHits.find((item) => item.id === id) ?? sources.find((item) => item.id === id);
    if (!found) throw new NotebookError("演示来源不存在。", 404);
    const promoted: Source = { ...found, origin: "local" };
    if (!sources.some((s) => s.id === promoted.id)) sources.unshift(promoted);
    return { source: promoted };
  },
  discover(query: string, mode: SearchMode, signal: AbortSignal) {
    return demoNotebookApi.search("tencent", query, mode, signal);
  },
  async submitSuggestions(items: Item[], signal: AbortSignal) {
    signal.throwIfAborted();
    let submitted = 0;
    for (const { url } of items) {
      if (suggestions.has(url) || sources.some((source) => source.url === url)) continue;
      suggestions.add(url);
      submitted += 1;
    }
    return { submitted };
  },
  async importSource(url: string, _title: string | undefined, signal: AbortSignal): Promise<{ source: Source }> {
    signal.throwIfAborted();
    throw new NotebookError("演示模式不支持导入新链接。", 400);
  },
  async importFile(_file: File, _title: string | undefined, signal: AbortSignal): Promise<{ source: Source }> {
    signal.throwIfAborted();
    throw new NotebookError("演示模式不支持文件导入。", 400);
  },
  async createNote(title: string, content: string, _sessionId: string | undefined, signal: AbortSignal): Promise<{ note: Source }> {
    signal.throwIfAborted();
    const note: Source = { id: `note-${crypto.randomUUID()}`, title, url: "", status: "ready", kind: "note", excerpt: content.slice(0, 400) };
    sources.unshift(note);
    return { note };
  },
  async updateNote(id: string, title: string | undefined, content: string | undefined, signal: AbortSignal): Promise<{ note: Source }> {
    signal.throwIfAborted();
    const note = sources.find((source) => source.id === id);
    if (!note) throw new NotebookError("演示笔记不存在。", 404);
    if (title) note.title = title;
    if (content) note.excerpt = content.slice(0, 400);
    return { note };
  },
  async deleteNote(id: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const index = sources.findIndex((source) => source.id === id);
    if (index >= 0) sources.splice(index, 1);
  },
  async artifacts(signal: AbortSignal): Promise<{ artifacts: PublicArtifact[] }> {
    signal.throwIfAborted();
    return { artifacts: [...previewArtifacts.values()] };
  },
  async saveArtifact(turnId: string, format: string, title: string, content: object, _sessionId: string | undefined, signal: AbortSignal): Promise<{ artifact: PublicArtifact }> {
    signal.throwIfAborted();
    const row: PublicArtifact = { id: `${format}:${turnId}`, turn_id: turnId, format, title, content, created_at: new Date().toISOString() };
    previewArtifacts.set(row.id, row);
    return { artifact: row };
  },
  async sourceGuide(id: string, signal: AbortSignal): Promise<{ guide: PublicGuide }> {
    signal.throwIfAborted();
    const source = [...sources, ...demoWebHits].find((item) => item.id === id);
    if (!source) throw new NotebookError("演示资料不存在。", 404);
    if (source.kind === "note") {
      return { guide: { kind: "note", title: source.title, summary: source.excerpt ?? "", topics: [] } };
    }
    return { guide: { summary: "演示资料：腾讯 2024 年财报摘录与业务分部数据。", topics: ["腾讯控股", "2024 财报", "营收构成"] } };
  },
  async retrySource(id: string, signal: AbortSignal): Promise<{ source: Source }> {
    signal.throwIfAborted();
    const source = sources.find((item) => item.id === id);
    if (!source || source.status !== "unavailable") throw new NotebookError("该来源不需要重试。", 409);
    source.status = "ready";
    return { source };
  },
  async generateArtifact(turnId: string, format: string, _sessionId: string | undefined, signal: AbortSignal, force = false): Promise<{ artifact: PublicArtifact }> {
    signal.throwIfAborted();
    const key = `${format}:${turnId}`;
    const existing = previewArtifacts.get(key);
    if (existing && !force) return { artifact: existing };
    const artifact = buildDemoArtifact(turnId, format);
    previewArtifacts.set(key, artifact);
    return { artifact };
  },
  async usage(signal: AbortSignal): Promise<PublicUsage> {
    signal.throwIfAborted();
    return { chat_used: 3, chat_limit: 30, fetch_used: 2, fetch_limit: 40 };
  },
};
