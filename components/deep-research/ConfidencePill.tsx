"use client";

import { ShieldAlert, ShieldCheck, ShieldHalf } from "lucide-react";
import { ConfidenceBadge, ConfidenceLevel } from "@/types/deep-research";

const LEVEL_STYLES: Record<
  ConfidenceLevel,
  { label: string; badgeClass: string; Icon: typeof ShieldCheck }
> = {
  high: {
    label: "高置信度",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
    Icon: ShieldCheck,
  },
  medium: {
    label: "中置信度",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
    Icon: ShieldHalf,
  },
  low: {
    label: "低置信度",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
    Icon: ShieldAlert,
  },
};

export function ConfidencePill({
  confidence,
  compact = false,
  showRationale = false,
}: {
  confidence: ConfidenceBadge;
  compact?: boolean;
  showRationale?: boolean;
}) {
  const meta = LEVEL_STYLES[confidence.level] || LEVEL_STYLES.medium;
  const Icon = meta.Icon;

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <span
        title={confidence.rationale}
        className={`inline-flex items-center gap-1.5 rounded-full border font-semibold ${meta.badgeClass} ${
          compact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs"
        }`}
      >
        <Icon className={compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"} />
        <span>{meta.label}</span>
        <span className="font-mono text-[10.5px] opacity-85">{confidence.score}</span>
        {confidence.corroborating_sources > 0 && !compact && (
          <span className="text-[11px] font-medium opacity-80">
            · {confidence.corroborating_sources} 独立信源
          </span>
        )}
      </span>
      {showRationale && confidence.rationale && (
        <span className="text-[11px] leading-snug text-slate-500">{confidence.rationale}</span>
      )}
    </div>
  );
}
