import Link from "next/link";
import { ProductNav } from "@/components/product-nav";

export default function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <ProductNav active="chat" />
      <main className="flex flex-1 items-center justify-center px-6 py-16">
        <section className="w-full max-w-lg rounded-2xl border border-slate-200/80 bg-white/75 p-8 text-center shadow-[0_12px_32px_-4px_rgba(15,23,42,0.10)] backdrop-blur-md">
          <span className="inline-flex rounded-full border border-indigo-200/80 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            404 · 页面不存在
          </span>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-slate-900">
            找不到你要访问的页面
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
            你访问的地址可能已移动、拼写有误或尚未启用。可以选择返回首页，或直接进入核心投研工作区。
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/landing"
              className="rounded-full bg-emerald-600 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700"
            >
              返回 FinDesk 首页
            </Link>
            <Link
              href="/chat"
              className="rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100"
            >
              进入 Chat-Bot
            </Link>
            <Link
              href="/agent"
              className="rounded-full border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100"
            >
              进入 Personal-Agent
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
