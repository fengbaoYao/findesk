"use client";

import { useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  GitCompareArrows,
  Layers,
  Quote,
  Radar,
  Scale,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { CrossVerificationData, SourceItem } from "@/types/deep-research";
import { CitationBadge } from "./CitationBadge";
import { ConfidencePill } from "./ConfidencePill";

interface CrossVerificationPanelProps {
  data: CrossVerificationData;
  sourcesMap: Record<number, SourceItem>;
  onDispatchToAgent?: (role: "sentinel" | "researcher", prompt: string) => void;
}

const STANCE_LABEL: Record<string, { label: string; cls: string }> = {
  bullish: { label: "看多 / 乐观", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  neutral: { label: "中性 / 观望", cls: "bg-slate-100 text-slate-700 ring-slate-200" },
  bearish: { label: "看空 / 谨慎", cls: "bg-rose-50 text-rose-700 ring-rose-200" },
};

export function CrossVerificationPanel({
  data,
  sourcesMap,
  onDispatchToAgent,
}: CrossVerificationPanelProps) {
  const [claimsOpen, setClaimsOpen] = useState(false);

  return (
    <section
      aria-label="多家研报交叉验证与分歧矩阵"
      className="mb-7 rounded-2xl border border-amber-200/90 bg-gradient-to-br from-amber-50/55 via-white to-slate-50/70 p-5 shadow-soft"
    >
      {/* Header strip */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-amber-200/70 pb-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-600 text-white shadow-sm">
            <GitCompareArrows className="h-4.5 w-4.5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">多家研报交叉验证 · 分歧与置信度矩阵</h3>
              <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                规则 + 模型双校验
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              已交叉比对 <strong className="text-slate-900">{data.institution_count}</strong> 家机构/独立信源观点 · 提炼{" "}
              <strong className="text-slate-900">{data.consensus.length}</strong> 项共识 · 识别{" "}
              <strong className="text-slate-900">{data.divergences.length}</strong> 项核心多空分歧
            </p>
          </div>
        </div>

        <div className="flex flex-col items-end">
          <ConfidencePill confidence={data.overall_confidence} showRationale />
        </div>
      </div>

      {/* Core Divergences */}
      {data.divergences.length > 0 && (
        <div className="mt-4">
          <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <Scale className="h-3.5 w-3.5 text-amber-600" />
            核心多空分歧点呈现
          </div>
          <div className="space-y-3">
            {data.divergences.map((div) => (
              <div
                key={div.id}
                className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200/80">
                      {div.dimension}
                    </span>
                    <h4 className="text-sm font-semibold text-slate-900">{div.topic}</h4>
                  </div>
                  <div className="flex items-center gap-2">
                    <ConfidencePill confidence={div.confidence} compact />
                    {onDispatchToAgent && (
                      <button
                        type="button"
                        onClick={() =>
                          onDispatchToAgent(
                            "sentinel",
                            `请持续盯盘跟踪以下研报核心分歧「${div.topic}」：\n- 多空分歧点：${div.bull_side.institution}（${div.bull_side.view}）vs ${div.bear_side.institution}（${div.bear_side.view}）\n- 关键验证信号：${div.verification_signal}\n请在触发验证阈值或出现最新机构评级变动时第一时间提醒我。`,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100"
                      >
                        <Radar className="h-3 w-3" />
                        <span>派发给 Agent 盯盘跟踪</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Bull vs Bear side-by-side */}
                <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/45 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                        <TrendingUp className="h-3.5 w-3.5" />
                        {div.bull_side.institution}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700">
                        原文依据
                        <CitationBadge id={div.bull_side.source_id} source={sourcesMap[div.bull_side.source_id]} />
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-800">{div.bull_side.view}</p>
                    {div.bull_side.key_assumption && (
                      <p className="mt-1 text-[11px] text-emerald-800/90">
                        成立前提：{div.bull_side.key_assumption}
                      </p>
                    )}
                  </div>

                  <div className="rounded-xl border border-rose-200/80 bg-rose-50/45 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-800">
                        <TrendingDown className="h-3.5 w-3.5" />
                        {div.bear_side.institution}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-rose-700">
                        原文依据
                        <CitationBadge id={div.bear_side.source_id} source={sourcesMap[div.bear_side.source_id]} />
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-800">{div.bear_side.view}</p>
                    {div.bear_side.key_assumption && (
                      <p className="mt-1 text-[11px] text-rose-800/90">
                        压制/前提：{div.bear_side.key_assumption}
                      </p>
                    )}
                  </div>
                </div>

                {/* Verdict & Verification signal */}
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  <div>
                    <span className="font-semibold text-slate-900">交叉裁决：</span>
                    <span>{div.verdict}</span>
                    {div.confidence.rationale && (
                      <span className="ml-2 text-[11px] text-slate-500">（{div.confidence.rationale}）</span>
                    )}
                  </div>
                  <div className="text-[11px] font-medium text-amber-800">
                    验证信号：{div.verification_signal}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Consensus points */}
      {data.consensus.length > 0 && (
        <div className="mt-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <Layers className="h-3.5 w-3.5 text-emerald-600" />
            交叉印证共识要点
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {data.consensus.map((item, idx) => (
              <div
                key={`${item.topic}-${idx}`}
                className="rounded-xl border border-slate-200/85 bg-white p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-xs font-bold text-slate-900">{item.topic}</h4>
                  <ConfidencePill confidence={item.confidence} compact />
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  {item.summary}
                  {item.source_ids.map((sid) => (
                    <CitationBadge key={`cons-${idx}-${sid}`} id={sid} source={sourcesMap[sid]} />
                  ))}
                </p>
                {item.supporting_institutions.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {item.supporting_institutions.map((inst) => (
                      <span
                        key={inst}
                        className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600"
                      >
                        {inst}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Progressive disclosure: verbatim extracted institutional claims */}
      {data.viewpoints.length > 0 && (
        <div className="mt-4 border-t border-amber-200/60 pt-3">
          <button
            type="button"
            onClick={() => setClaimsOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 hover:text-amber-950"
          >
            <Quote className="h-3.5 w-3.5" />
            <span>
              {claimsOpen
                ? `收起 ${data.viewpoints.length} 条机构观点原文抽取`
                : `展开查看 ${data.viewpoints.length} 条机构观点原文抽取与出处`}
            </span>
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${claimsOpen ? "rotate-180" : ""}`} />
          </button>

          {claimsOpen && (
            <div className="mt-2.5 grid grid-cols-1 gap-2 md:grid-cols-2">
              {data.viewpoints.map((vp, idx) => {
                const st = STANCE_LABEL[vp.stance] || STANCE_LABEL.neutral;
                return (
                  <div
                    key={`${vp.institution}-${vp.source_id}-${idx}`}
                    className="rounded-xl border border-slate-200/80 bg-white p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{vp.institution}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${st.cls}`}>
                          {st.label}
                        </span>
                      </div>
                      <CitationBadge id={vp.source_id} source={sourcesMap[vp.source_id]} />
                    </div>
                    <p className="mt-1 font-medium text-slate-800">{vp.claim}</p>
                    {vp.quote && (
                      <p className="mt-1 border-l-2 border-amber-300 pl-2 text-[11px] italic text-slate-500">
                        “{vp.quote}”
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
