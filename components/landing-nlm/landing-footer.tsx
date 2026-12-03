import Link from "next/link";
import type { LandingLanguage } from "@/lib/landing-copy";

export function NlmLandingFooter({ language }: { language: LandingLanguage }) {
  const isZh = language === "zh";
  const otherLang = isZh ? "en" : "zh";
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-slate-200/80 bg-white/75 px-6 py-10 backdrop-blur-md">
      <div className="mx-auto flex w-full max-w-6xl flex-col items-start justify-between gap-5 md:flex-row md:items-center">
        <div className="flex flex-col gap-1">
          <Link href={`/landing?lang=${language}`} className="flex items-center gap-2 text-base font-semibold text-slate-950">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-600 text-[10px] font-bold text-white">
              FD
            </span>
            <span>FinDesk</span>
          </Link>
          <p className="text-xs text-slate-500">
            {isZh ? "仅供个人投资研究参考，不构成任何投资建议。" : "For research and informational purposes only. Not investment advice."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-sm text-slate-600">
          <Link href={`/chat?lang=${language}`} className="hover:text-emerald-700">
            Chat-Bot
          </Link>
          <Link href="/research" className="hover:text-indigo-700">
            {isZh ? "深度研报" : "Deep Research"}
          </Link>
          <Link href={`/agent?lang=${language}`} className="hover:text-indigo-700">
            Personal-Agent
          </Link>
          <Link href={`/chat/desk?lang=${language}`} className="hover:text-emerald-700">
            {isZh ? "K线看板" : "K-Line Desk"}
          </Link>
          <Link href="/chat/studio" className="hover:text-emerald-700">
            {isZh ? "Studio 工坊" : "Studio"}
          </Link>
          <Link href="/watch" className="hover:text-emerald-700">
            {isZh ? "定时盯盘" : "Watch"}
          </Link>
          <Link href={`/landing?lang=${otherLang}`} className="hover:text-slate-950">
            {isZh ? "English" : "中文"}
          </Link>
          <span className="text-slate-400">© {year} FinDesk</span>
        </div>
      </div>
    </footer>
  );
}
