import { Database, FileText, Lock, ShieldCheck } from "lucide-react";
import type { LandingLanguage } from "@/lib/landing-copy";

export function NlmPrivacySection({ language }: { language: LandingLanguage }) {
  const isZh = language === "zh";

  return (
    <section id="privacy" className="bg-slate-50/55 px-6 py-20 backdrop-blur-sm md:px-10 lg:px-16">
      <div className="mx-auto max-w-4xl text-center">
        <h2 className="mb-6 text-3xl font-normal tracking-tight text-gray-950 md:text-5xl">
          {isZh
            ? "查算放手跑，改删必确认，绝不给交易指令"
            : "Autonomous checks, confirmed edits & zero trade commands"}
        </h2>

        <p className="mx-auto mb-10 max-w-3xl text-base leading-relaxed text-gray-500 md:text-xl">
          {isZh
            ? "投研场景高度开放且动态复杂，硬编码强拦截容易误伤高频正常操作；因此通过清晰的 agent.md Prompt 契约实现「柔性治理」：资料检索、沙箱跑数与盯盘分析自主执行，写入长期偏好或删除规则前二次确认，绝不越界给出买卖下单指令。"
            : "Instead of brittle hard-coded blocks, FinDesk uses an explicit agent.md contract: retrieval and sandbox analysis run autonomously, stateful preference/alert edits require confirmation, and trading orders are strictly off-limits."}
        </p>

        <div className="flex justify-center">
          <div className="relative flex h-72 w-72 items-center justify-center md:h-88 md:w-88">
            <div className="absolute h-72 w-72 rounded-full border border-gray-200/70 md:h-88 md:w-88" />
            <div className="absolute h-56 w-56 rounded-full border border-gray-200/80 md:h-68 md:w-68" />
            <div className="absolute h-40 w-40 rounded-full border border-gray-200 md:h-48 md:w-48" />

            <div className="relative z-10 flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-blue-600 shadow-lg">
              <Lock className="h-9 w-9 text-white" />
            </div>

            <div className="absolute top-6 right-10 flex h-10 w-10 items-center justify-center rounded-full border border-blue-100 bg-blue-50 shadow-xs">
              <FileText className="h-4.5 w-4.5 text-blue-600" />
            </div>
            <div className="absolute bottom-5 left-1/2 flex h-10 w-10 -translate-x-1/2 items-center justify-center rounded-full border border-emerald-100 bg-emerald-50 shadow-xs">
              <Database className="h-4.5 w-4.5 text-emerald-600" />
            </div>
            <div className="absolute top-1/2 left-4 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-indigo-100 bg-indigo-50 shadow-xs">
              <ShieldCheck className="h-4.5 w-4.5 text-indigo-600" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
