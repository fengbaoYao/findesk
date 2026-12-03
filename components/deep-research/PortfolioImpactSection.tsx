"use client";

import { ArrowUpRight, Briefcase, Radar } from "lucide-react";
import { PortfolioImpactItem, SourceItem } from "@/types/deep-research";
import { CitationBadge } from "./CitationBadge";
import { ConfidencePill } from "./ConfidencePill";

interface PortfolioImpactSectionProps {
  items: PortfolioImpactItem[];
  sourcesMap: Record<number, SourceItem>;
  researchQuery?: string;
  onDispatchToAgent?: (role: "sentinel" | "researcher", prompt: string) => void;
}

const RELATION_LABEL: Record<PortfolioImpactItem["relation"], string> = {
  direct: "直接研究标的",
  supply_chain: "产业链上下游",
  competitor: "同业竞争对手",
  macro_sector: "板块/宏观联动",
  watch: "自选观察联动",
};

const IMPACT_STYLE: Record<PortfolioImpactItem["impact"], { label: string; cls: string }> = {
  positive: { label: "偏利好", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  neutral: { label: "中性观望", cls: "bg-slate-100 text-slate-700 ring-slate-200" },
  negative: { label: "偏利空 / 承压", cls: "bg-rose-50 text-rose-700 ring-rose-200" },
  mixed: { label: "多空交织", cls: "bg-amber-50 text-amber-800 ring-amber-200" },
};

export function PortfolioImpactSection({
  items,
  sourcesMap,
  researchQuery,
  onDispatchToAgent,
}: PortfolioImpactSectionProps) {
  if (!items || items.length === 0) return null;

  return (
    <section
      aria-label="关联持仓与自选股深度解读"
      className="mt-8 rounded-2xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/45 via-white to-amber-50/35 p-5"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
            <Briefcase className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900">关联持仓 / 自选股深度解读</h3>
            <p className="text-[11px] text-slate-500">
              基于本次勾选标的与多机构交叉验证结论生成，支持一键派发给 Personal-Agent 跟踪
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {items.map((item) => {
          const imp = IMPACT_STYLE[item.impact] || IMPACT_STYLE.neutral;
          const relLabel = RELATION_LABEL[item.relation] || RELATION_LABEL.watch;
          return (
            <div
              key={item.symbol}
              className="flex flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-bold text-slate-900">{item.symbol}</span>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      {relLabel}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${imp.cls}`}>
                      {imp.label}
                    </span>
                  </div>
                  <ConfidencePill confidence={item.confidence} compact />
                </div>

                <p className="mt-2.5 text-xs leading-relaxed text-slate-700">
                  {item.summary}
                  {item.source_ids.map((sid) => (
                    <CitationBadge key={`pi-${item.symbol}-${sid}`} id={sid} source={sourcesMap[sid]} />
                  ))}
                </p>

                {item.confidence.rationale && (
                  <p className="mt-1.5 text-[11px] text-slate-400">{item.confidence.rationale}</p>
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                <div className="text-xs font-medium text-indigo-900">
                  策略建议：{item.action_hint}
                </div>
                {onDispatchToAgent && (
                  <button
                    type="button"
                    onClick={() =>
                      onDispatchToAgent(
                        "sentinel",
                        `围绕我勾选的自选/持仓标的「${item.symbol}」（结合深度研报《${researchQuery || item.symbol}》）设置跟踪观察：\n- 传导判断：${item.summary}\n- 建议跟踪动作：${item.action_hint}\n请结合最新行情与公告持续盯盘监控，并在达到关键变化阈值时提醒我。`,
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100"
                  >
                    <Radar className="h-3 w-3" />
                    <span>派发给 Agent 跟踪</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
