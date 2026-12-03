"use client";

import { FormEvent, useEffect, useState } from "react";
import { ArrowRight, BookOpenText, RotateCcw, Search, Square } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { ResearchStatus } from "@/types/deep-research";

interface SearchHeaderProps {
  query: string;
  status: ResearchStatus;
  onSubmit: (query: string) => void;
  onStop: () => void;
  onReset: () => void;
}

export function SearchHeader({
  query,
  status,
  onSubmit,
  onStop,
  onReset,
}: SearchHeaderProps) {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [input, setInput] = useState(query);
  const isRunning = status === "running";

  useEffect(() => {
    setInput(query);
  }, [query]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isRunning) return;
    if (input.trim()) {
      onSubmit(input.trim());
    }
  };

  return (
    <div className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2.5 sm:px-6">
        <button
          type="button"
          onClick={onReset}
          className="flex shrink-0 items-center gap-2 rounded-xl px-2 py-1 text-left transition hover:bg-slate-100"
          title="返回深度研报引导页"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-amber-600 to-amber-500 text-white shadow-sm">
            <BookOpenText className="h-4 w-4" />
          </span>
          <div className="hidden sm:block">
            <div className="flex items-center gap-1.5 text-sm font-semibold tracking-tight text-slate-900">
              <span>{isEn ? "Deep Research Desk" : "深度研报工作台"}</span>
              <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200/80">
                Deep Research
              </span>
            </div>
            <div className="text-[11px] text-slate-500">
              {isEn ? "Outline · Multi-round search · Cross-check · Citations" : "拟定大纲 · 多轮精读 · 反思补漏 · 原文溯源"}
            </div>
          </div>
        </button>

        <form onSubmit={handleSubmit} className="relative flex flex-1 items-center">
          <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isRunning}
            placeholder={
              isEn
                ? "Enter a company, sector theme, or complex investment question..."
                : "输入公司名、行业主线或复杂投研课题，委托 Deep Research 智能体研究..."
            }
            className="w-full rounded-full border border-slate-200 bg-slate-50/90 py-2 pl-10 pr-28 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-amber-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-amber-100/80 disabled:cursor-not-allowed disabled:opacity-75"
          />

          <div className="absolute right-1.5 flex items-center gap-1.5">
            {isRunning ? (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-3.5 py-1.5 text-xs font-medium text-rose-600 ring-1 ring-rose-200 transition hover:bg-rose-100"
              >
                <Square className="h-3 w-3 fill-current" />
                {isEn ? "Stop" : "停止生成"}
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {isEn ? "Run" : "启动研报"}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </form>

        {!isRunning && (
          <button
            type="button"
            onClick={onReset}
            className="hidden shrink-0 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 md:inline-flex"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {isEn ? "New Report" : "新研报"}
          </button>
        )}
      </div>
    </div>
  );
}
