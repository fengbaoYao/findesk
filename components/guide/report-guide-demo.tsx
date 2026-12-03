"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Compass,
  FileText,
  GripVertical,
  Layers,
  Lock,
  Search,
  Sparkles,
  Terminal,
  UploadCloud,
} from "lucide-react";
import { DeepResearchModal } from "@/components/studio/deep-research-modal";
import { ProductNav } from "@/components/product-nav";
import { createKnowledge, uploadKnowledgeReport } from "@/lib/financial-bot/client";

type ParsedDemoResult = {
  title: string;
  filename: string;
  pageCount: number;
  chunkCount: number;
  symbol: string | null;
  tags: string[];
  summary: string;
  keyPoints: string[];
  suggestedQuestions: string[];
  sections: Array<{ title: string; page_start: number; page_end: number; highlight: string }>;
  isRealUpload: boolean;
  savedItemId?: string;
};

const SAMPLE_204P_REPORT: ParsedDemoResult = {
  title: "2026 全球 AI 算力芯片、云厂商 CAPEX 与液冷供应链深度研究报告",
  filename: "2026_Global_AI_Compute_CAPEX_DeepDive_204p.pdf",
  pageCount: 204,
  chunkCount: 148,
  symbol: "US.NVDA",
  tags: ["AI算力", "204页深研", "CAPEX", "毛利率口径", "液冷供应链", "US.NVDA"],
  summary:
    "本报告系统拆解 2026 年北美四大云厂商资本开支结构、下一代 GPU 机柜放量节奏、75% 毛利率稳态边界以及自研 ASIC 替代曲线，结论指出短期交付瓶颈由 CoWoS 与供电转向系统级液冷调试与网络互联。",
  keyPoints: [
    "【CAPEX 结构变化】全球头部云厂商 AI 基础设施支出同比增长 34%，其中推理侧算力占比首次升至 46%（P19–P52）。",
    "【盈利与毛利边界】新一代平台爬坡期若良率波动 2%，整季综合毛利率可能短期承压 120–180 bps（P53–P88）。",
    "【自研 ASIC 与护城河】云厂商自研芯片主要分流标准化内部推理负载，通用训练与多云商业生态仍依赖 CUDA 软件栈（P89–P134）。",
    "【供应链二阶受益】单机柜热设计功耗突破 120kW 后，CDU 与冷板价值量较风冷时代提升 3.8 倍（P135–P180）。",
    "【核心证伪信号】重点盯防四大云厂商单季折旧增速连续两季高于云业务营收增速 ≥10 pct（P181–P204）。",
  ],
  suggestedQuestions: [
    "仅依据这份 204 页研报，新一代机柜爬坡对毛利率短期冲击的敏感度测算口径是什么？",
    "自研 ASIC 替代率如果超预期，最先冲击哪部分营收而不是整条产品线？",
    "第 181–204 页提出的「折旧与云营收背离」证伪条件适合设置什么定时盯盘指标？",
    "请提取报告第 135–180 页的液冷核心环节玩家，整理成可排序同业对比表。",
  ],
  sections: [
    { title: "第一章：执行摘要与 2026 全球算力供需全景", page_start: 1, page_end: 18, highlight: "核心结论前置：算力总支出增速与结构性瓶颈转移。" },
    { title: "第二章：四大云厂商 CAPEX 拆分与 ROI 回收模型", page_start: 19, page_end: 52, highlight: "微软、谷歌、Meta、亚马逊单季折旧与云收入增速剪刀差模型。" },
    { title: "第三章：GPU 平台演进与 75% 毛利率敏感性分析", page_start: 53, page_end: 88, highlight: "良率、HBM 成本与整机柜交付周期对单季毛利率的影响矩阵。" },
    { title: "第四章：CUDA 生态壁垒与云厂商自研 ASIC 边界", page_start: 89, page_end: 134, highlight: "内部推理卸载比例测算及第三方 ISV 迁移成本调研。" },
    { title: "第五章：120kW 液冷供应链、高速铜缆与光模块升级", page_start: 135, page_end: 180, highlight: "单机柜热管理 BOM 拆分与海外/A 股供应链份额比对。" },
    { title: "第六章：估值情景压力测试与核心论点证伪清单", page_start: 181, page_end: 204, highlight: "牛/中/熊三档 PE 估值锚定及 5 个高优先级监控信号。" },
  ],
  isRealUpload: false,
};

const PARSE_STAGES = [
  "1/4 读取 PDF 目录树与 204 页分页边界…",
  "2/4 执行章节切分与 148 个语义块去噪…",
  "3/4 自动提炼来源导读摘要与关联标的/标签…",
  "4/4 生成 4 条高价值关键追问与引用定位…",
];

const N2_DEMO_SOURCES = [
  {
    id: "src-204p",
    title: "2026 全球 AI 算力芯片深度研报（204 页）",
    kind: "研报文档",
    symbol: "US.NVDA",
    excerpt: "第 53–88 页测算显示：新平台爬坡期良率若低于预期 2%，综合毛利率短期波动 120–180 bps [1]。",
  },
  {
    id: "src-short",
    title: "做空排雷笔记：云厂商折旧增速与自由现金流压力",
    kind: "证据核验",
    symbol: "US.MSFT",
    excerpt: "四大云厂商未来四个季度折旧摊销增速预计达 28%，需警惕 CAPEX 放缓触发的估值重估 [2]。",
  },
  {
    id: "src-monitor",
    title: "港股 SaaS 估值快照（无关横向资料示例）",
    kind: "研究简报",
    symbol: "00700.HK",
    excerpt: "腾讯控股样本 PE 为 11.23x（快照 2026-11-26），视频号广告稳健增长 [3]。",
  },
];

export function ReportGuideDemo() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [dragHover, setDragHover] = useState(false);
  const [parsingStageIdx, setParsingStageIdx] = useState<number>(-1);
  const [parsedResult, setParsedResult] = useState<ParsedDemoResult | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [savingToKb, setSavingToKb] = useState(false);
  const [savedSuccessId, setSavedSuccessId] = useState<string | null>(null);

  const [n2Checked, setN2Checked] = useState<string[]>(["src-204p", "src-short"]);
  const [n2PreviewAnswer, setN2PreviewAnswer] = useState<string>(
    "点击下方「试着按当前勾选范围提问」即可体验：助手将严格只基于你勾选的来源作答，并屏蔽未勾选的无关资料。",
  );

  const [showDeepResearch, setShowDeepResearch] = useState(false);

  async function runSampleParseAnimation() {
    setUploadError("");
    setSavedSuccessId(null);
    setParsedResult(null);
    for (let i = 0; i < PARSE_STAGES.length; i += 1) {
      setParsingStageIdx(i);
      await new Promise((resolve) => window.setTimeout(resolve, 360));
    }
    setParsingStageIdx(-1);
    setParsedResult(SAMPLE_204P_REPORT);
  }

  async function handleRealFileUpload(file: File) {
    setUploadError("");
    setSavedSuccessId(null);
    setParsedResult(null);
    setParsingStageIdx(0);
    try {
      const res = await uploadKnowledgeReport(file);
      const guide = res.guide as {
        page_count?: number;
        chunk_count?: number;
        summary?: string;
        key_points?: string[];
        suggested_questions?: string[];
        sections?: Array<{ title: string; page_start: number; page_end: number; highlight: string }>;
      };
      setParsingStageIdx(-1);
      setParsedResult({
        title: res.item.title,
        filename: file.name,
        pageCount: Number(guide.page_count ?? 1),
        chunkCount: Number(guide.chunk_count ?? 1),
        symbol: res.item.symbol ?? null,
        tags: res.item.tags ?? [],
        summary: guide.summary || res.item.summary,
        keyPoints: guide.key_points ?? [],
        suggestedQuestions: guide.suggested_questions ?? [],
        sections: guide.sections ?? [],
        isRealUpload: true,
        savedItemId: res.item.id,
      });
      setSavedSuccessId(res.item.id);
    } catch (err) {
      setParsingStageIdx(-1);
      setUploadError(err instanceof Error ? err.message : "上传解析失败");
    }
  }

  function handleDropzoneDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragHover(false);
    const sampleFlag = e.dataTransfer.getData("text/findesk-sample");
    if (sampleFlag === "204p") {
      void runSampleParseAnimation();
      return;
    }
    const realFile = e.dataTransfer.files?.[0];
    if (realFile) {
      void handleRealFileUpload(realFile);
    }
  }

  async function handleSaveDemoToKb(questionToAsk?: string) {
    if (!parsedResult || savingToKb) return;
    if (parsedResult.savedItemId) {
      const target = questionToAsk
        ? `/agent?tab=knowledge&q=${encodeURIComponent(questionToAsk)}`
        : "/agent?tab=knowledge";
      router.push(target);
      return;
    }
    setSavingToKb(true);
    try {
      const secLines = parsedResult.sections
        .map((s) => `- **P${s.page_start}-P${s.page_end} · ${s.title}**：${s.highlight}`)
        .join("\n");
      const kpLines = parsedResult.keyPoints.map((k) => `- ${k}`).join("\n");
      const qLines = parsedResult.suggestedQuestions.map((q) => `- ${q}`).join("\n");
      const content = `## 来源导读摘要（${parsedResult.pageCount} 页）\n\n${parsedResult.summary}\n\n### 核心研判要点\n${kpLines}\n\n### 章节拆解导航\n${secLines}\n\n### 推荐关键追问\n${qLines}`;
      const res = await createKnowledge({
        title: parsedResult.title,
        kind: "uploaded_report",
        content,
        summary: parsedResult.summary,
        symbol: parsedResult.symbol,
        tags: parsedResult.tags,
        structured: {
          kind: "uploaded_report",
          filename: parsedResult.filename,
          page_count: parsedResult.pageCount,
          chunk_count: parsedResult.chunkCount,
          key_points: parsedResult.keyPoints,
          suggested_questions: parsedResult.suggestedQuestions,
          sections: parsedResult.sections,
        },
        sourceRefs: parsedResult.sections.map((sec, idx) => ({
          n: idx + 1,
          title: `${parsedResult.title} · ${sec.title}`,
          locator: `P${sec.page_start}-P${sec.page_end}`,
          quote: sec.highlight,
        })),
      });
      setSavedSuccessId(res.item.id);
      const target = questionToAsk
        ? `/agent?tab=knowledge&q=${encodeURIComponent(questionToAsk)}`
        : "/agent?tab=knowledge";
      router.push(target);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "写入知识库失败");
    } finally {
      setSavingToKb(false);
    }
  }

  function simulateN2Ask() {
    const active = N2_DEMO_SOURCES.filter((s) => n2Checked.includes(s.id));
    if (active.length === 0) {
      setN2PreviewAnswer("当前未勾选任何来源（0 份）：Personal-Agent 将自动检索全部知识库 + 实时工具，适合发散式开放提问。");
      return;
    }
    const cited = active.map((s, idx) => `[${idx + 1}] 《${s.title}》：${s.excerpt}`).join("\n");
    const excludedCount = N2_DEMO_SOURCES.length - active.length;
    setN2PreviewAnswer(
      `【已严格锁定 ${active.length} 份来源作答（已屏蔽其余 ${excludedCount} 份无关笔记）】\n` +
        cited +
        `\n\n综合判断：核心焦点集中于所选资料中的毛利率口径敏感度与折旧增速验证，未混入未勾选标的的噪音。`,
    );
  }

  return (
    <div className="min-h-full bg-transparent text-gray-950">
      <ProductNav active="guide" subtitle="研报拆解演示" />

      <main className="mx-auto max-w-7xl space-y-16 px-6 py-12 md:px-10">
        {/* Hero */}
        <section className="mx-auto max-w-4xl text-center">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3.5 py-1 text-xs font-semibold text-indigo-700">
            <BookOpen className="h-3.5 w-3.5" />
            <span>交互式新手指引 · 200 页重型研报秒级入库实战</span>
          </div>
          <h1 className="text-4xl font-medium tracking-tight text-slate-900 md:text-5xl">
            拖入一份{" "}
            <span className="text-indigo-600">
              200 页深度研报
            </span>
            ，走完 FinDesk 全闭环
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-slate-600">
            把左侧预先准备好的 204 页行业深度 PDF 拖拽到右侧上传区（或直接拖入本地真实 PDF/TXT/MD 研报），体验自动章节拆解、来源导读摘要、定向来源锁定与 FinDesk 深度研报联动。
          </p>
        </section>

        {/* Module 1: Drag & Drop 200p Report */}
        <section className="rounded-3xl border border-slate-200/85 bg-white/75 p-6 backdrop-blur-md md:p-8">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="text-xs font-bold tracking-wider text-indigo-600">STEP 01 · 长研报解析与来源导读</span>
              <h2 className="mt-1 text-2xl font-semibold text-slate-900">拖拽上传 200 页研报 → 自动拆解章节、导读与追问</h2>
            </div>
            <button
              type="button"
              onClick={() => void runSampleParseAnimation()}
              className="inline-flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              一键模拟拖入 204 页研报
            </button>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left Draggable Sample Area */}
            <div className="space-y-4 lg:col-span-4">
              <div className="text-xs font-semibold text-gray-500">示例区（按住下方卡片拖入右侧虚线框）</div>

              <div
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/findesk-sample", "204p");
                  e.dataTransfer.effectAllowed = "copy";
                }}
                className="cursor-grab rounded-2xl border-2 border-indigo-200 bg-white p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-indigo-400 hover:shadow-md active:cursor-grabbing"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                    <FileText className="h-5 w-5" />
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 text-[11px] font-medium text-gray-600">
                    <GripVertical className="h-3 w-3" /> 可拖拽样本
                  </span>
                </div>

                <h3 className="mt-3.5 text-sm font-semibold leading-snug text-gray-950">
                  {SAMPLE_204P_REPORT.title}.pdf
                </h3>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-gray-500">
                  <span className="rounded-md bg-gray-100 px-2 py-0.5 font-medium text-gray-700">204 页</span>
                  <span className="rounded-md bg-gray-100 px-2 py-0.5">18.6 MB</span>
                  <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">预设标的 US.NVDA</span>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-gray-500">
                  涵盖云厂商 CAPEX 模型、GPU 毛利率敏感度矩阵、自研 ASIC 替代曲线与 120kW 液冷供应链深度拆分。
                </p>
              </div>

              <div className="rounded-2xl border border-gray-200 bg-white p-4 text-xs leading-relaxed text-gray-600">
                <strong className="text-gray-900">已有自己的 200 页真实 PDF 研报？</strong>
                <p className="mt-1">
                  你也可以直接把电脑里的真实 `.pdf` / `.txt` / `.md` 文件拖入右侧虚线框，系统会走真实后端 `pypdf` 分页提取与 LLM 导读入库接口。
                </p>
              </div>
            </div>

            {/* Right Dropzone & Parse Output */}
            <div className="space-y-4 lg:col-span-8">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragHover(true);
                }}
                onDragLeave={() => setDragHover(false)}
                onDrop={handleDropzoneDrop}
                className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-7 text-center transition-colors ${
                  dragHover ? "border-blue-500 bg-blue-50/70" : "border-gray-300 bg-white"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.txt,.md"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleRealFileUpload(f);
                    e.target.value = "";
                  }}
                />
                <UploadCloud className={`h-9 w-9 ${dragHover ? "text-blue-600" : "text-gray-400"}`} />
                <div className="mt-2.5 text-sm font-semibold text-gray-900">
                  {parsingStageIdx >= 0
                    ? PARSE_STAGES[parsingStageIdx]
                    : "将左侧「204 页研报卡片」拖拽至此，或拖入本地真实 PDF / TXT / MD"}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-full border border-gray-200 bg-white px-4 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 cursor-pointer"
                  >
                    选择本地真实文件上传解析
                  </button>
                  <button
                    type="button"
                    onClick={() => void runSampleParseAnimation()}
                    className="rounded-full border border-indigo-200 bg-indigo-50 px-4 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                  >
                    直接演示 204 页研报拆解
                  </button>
                </div>
                {uploadError && <p className="mt-2 text-xs text-rose-600">{uploadError}</p>}
              </div>

              {parsedResult && (
                <div className="space-y-5 rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 pb-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {parsedResult.isRealUpload ? "真实文件解析已入库" : "204 页研报拆解完成"}
                        </span>
                        {parsedResult.symbol && (
                          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                            标的 {parsedResult.symbol}
                          </span>
                        )}
                        <span className="text-xs text-gray-500">
                          {parsedResult.pageCount} 页 · {parsedResult.chunkCount} 个语义检索块
                        </span>
                      </div>
                      <h3 className="mt-2 text-lg font-semibold text-gray-950">{parsedResult.title}</h3>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {parsedResult.tags.map((t) => (
                          <span key={t} className="rounded-full border border-gray-200 bg-gray-50 px-2.5 py-0.5 text-xs text-gray-700">
                            #{t}
                          </span>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={savingToKb}
                      onClick={() => void handleSaveDemoToKb()}
                      className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                    >
                      {savedSuccessId
                        ? "已入库 · 前往 Personal-Agent 查看 →"
                        : savingToKb
                          ? "入库中…"
                          : "一键沉淀到知识库并在 Agent 中使用 →"}
                    </button>
                  </div>

                  {/* Summary */}
                  <div className="rounded-xl border border-gray-100 bg-gray-50 p-4">
                    <div className="text-xs font-bold text-gray-500">来源导读摘要</div>
                    <p className="mt-1.5 text-sm leading-relaxed text-gray-800">{parsedResult.summary}</p>
                    {parsedResult.keyPoints.length > 0 && (
                      <ul className="mt-3 space-y-1.5 pl-4 text-xs leading-relaxed text-gray-700">
                        {parsedResult.keyPoints.map((kp, i) => (
                          <li key={i}>{kp}</li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Sections Split */}
                  {parsedResult.sections.length > 0 && (
                    <div>
                      <div className="mb-2.5 text-xs font-bold text-gray-500">章节拆分导航（页码级锚点）</div>
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        {parsedResult.sections.map((sec, idx) => (
                          <div key={idx} className="rounded-xl border border-gray-200 bg-white p-3">
                            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-gray-900">
                              <span className="truncate">{sec.title}</span>
                              <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10.5px] font-mono text-gray-600">
                                P{sec.page_start}–P{sec.page_end}
                              </span>
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-gray-500">{sec.highlight}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Suggested Questions */}
                  {parsedResult.suggestedQuestions.length > 0 && (
                    <div>
                      <div className="mb-2 text-xs font-bold text-gray-500">
                        推荐关键追问（点击将自动写入知识库并带入 Personal-Agent 提问）
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {parsedResult.suggestedQuestions.map((q, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => void handleSaveDemoToKb(q)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50/70 px-3.5 py-1.5 text-left text-xs font-medium text-blue-800 hover:bg-blue-100 cursor-pointer"
                          >
                            <span>{q}</span>
                            <ArrowRight className="h-3 w-3 flex-shrink-0" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Module 2: Scoped Source Selection Guide */}
        <section className="rounded-3xl border border-slate-200/85 bg-white/80 p-6 backdrop-blur-md md:p-8">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="text-xs font-bold tracking-wider text-indigo-600">STEP 02 · 定向勾选指定来源精准问答</span>
              <h2 className="mt-1 text-2xl font-semibold text-slate-900">按勾选来源聚焦作答，拒绝跨文档串台</h2>
            </div>
            <Link
              href="/agent?tab=knowledge"
              className="rounded-full border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:border-indigo-300 hover:text-indigo-700"
            >
              前往知识库实战 →
            </Link>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>模拟知识库来源清单（勾选/取消勾选试试效果）</span>
                <span className="font-semibold text-indigo-700">已勾选 {n2Checked.length} / {N2_DEMO_SOURCES.length} 份</span>
              </div>
              {N2_DEMO_SOURCES.map((src) => {
                const checked = n2Checked.includes(src.id);
                return (
                  <label
                    key={src.id}
                    className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition-colors ${
                      checked ? "border-indigo-400 bg-indigo-50/50" : "border-slate-200 bg-white"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setN2Checked((cur) => (cur.includes(src.id) ? cur.filter((x) => x !== src.id) : [...cur, src.id]))
                      }
                      className="mt-1 h-4 w-4 accent-indigo-600"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{src.title}</span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600">
                          {src.kind}
                        </span>
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
                          {src.symbol}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">{src.excerpt}</p>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="flex flex-col justify-between space-y-4 rounded-2xl border border-slate-200 bg-slate-50/75 p-5">
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <Lock className="h-4 w-4 text-indigo-600" />
                  <span>Personal-Agent 定向精读 3 步走：</span>
                </div>
                <ol className="space-y-1.5 pl-5 text-xs leading-relaxed text-slate-600">
                  <li>在 `/agent` 页点击右上角「工作区面板」→ 切换到「知识库」标签。</li>
                  <li>勾选想要参与本次论证的研报或笔记，对话框上方会立即出现「定向来源 (N)」锁定条。</li>
                  <li>发送提问或点击「缺口诊断」，自动检查还缺哪一块投研拼图（做空排雷 / 对比表 / 盯盘规则）。</li>
                </ol>
              </div>

              <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">定向检索响应模拟</span>
                  <button
                    type="button"
                    onClick={simulateN2Ask}
                    className="rounded-full bg-indigo-600 px-3.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                  >
                    按当前勾选范围提问
                  </button>
                </div>
                <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">{n2PreviewAnswer}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Module 3: FinDesk Deep Research Guide */}
        <section className="rounded-3xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/80 via-white to-slate-50 p-6 text-slate-900 md:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-white px-3 py-0.5 text-xs font-semibold text-indigo-700">
                <Compass className="h-3.5 w-3.5" />
                <span>STEP 03 · FinDesk 深度研报联动</span>
              </div>
              <h2 className="mt-2 text-2xl font-semibold text-slate-900">外部文献缺失？一键补齐「深度研报」并沉淀入库</h2>
            </div>
            <Link
              href="/research"
              className="inline-flex items-center gap-2 rounded-full bg-indigo-600 px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              <Search className="h-3.5 w-3.5" />
              前往深度研报工作台 →
            </Link>
          </div>

          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Terminal className="h-4 w-4 text-indigo-600" />
                <span>1. 规划双语研究大纲</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                提交标的或行业课题后，系统先拆解子主题大纲与双语检索词，而非单轮直接作答。
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Search className="h-4 w-4 text-indigo-600" />
                <span>2. 并发抓取与反思补漏</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                并行抓包公告、财报与全网线索；若核心论据有缺口，自动触发最多 3 轮反思追搜。
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Layers className="h-4 w-4 text-emerald-600" />
                <span>3. 一键入库 + 定向追问</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                生成带精确 `[id]` 角标溯源的长文研报后，可直接写入 Personal-Agent 知识库参与下一轮定向精读或盯盘。
              </p>
            </div>
          </div>
        </section>
      </main>

      {showDeepResearch && (
        <DeepResearchModal
          defaultSymbol="US.NVDA"
          defaultQuery="英伟达 Blackwell 放量与云厂商 CAPEX 持续性深度调研"
          onClose={() => setShowDeepResearch(false)}
          onImported={() => {
            setShowDeepResearch(false);
            router.push("/agent?tab=knowledge");
          }}
        />
      )}
    </div>
  );
}
