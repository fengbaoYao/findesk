"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { ProductNav } from "@/components/product-nav";
import { ChatStudioPanel, type ChatStudioTurnInput } from "@/components/studio/chat-studio-panel";
import { SaveKnowledgeModal, type KnowledgeSeedDraft } from "@/components/studio/save-knowledge-modal";
import { deriveSessionTitle } from "@/lib/chat-bot/session-title";
import { DEMO_ANSWER, DEMO_DATE, DEMO_EVIDENCE, DEMO_QUESTION, TENCENT } from "@/lib/findesk-v3";

type StoredTurn = {
  id: string;
  question: string;
  answer: string;
  symbol?: string;
  streaming?: boolean;
  sources?: Array<{ n: number; title: string; source: string; data_as_of?: string | null; excerpt: string; content: string; url?: string | null }>;
  result?: { evidence?: Array<{ source_number?: number | null; title?: string | null; source: string; data_as_of?: string | null; url?: string | null; excerpts?: Record<string, string>[] }> } | null;
};

type StoredSession = {
  id: string;
  title: string;
  updatedAt: string;
  symbol?: string;
  turns: StoredTurn[];
};

const SESSIONS_KEY = "findesk:chat:sessions:v1";

const DEMO_TURN_INPUT: ChatStudioTurnInput = {
  id: "demo-1",
  question: DEMO_QUESTION,
  answer: DEMO_ANSWER,
  symbol: TENCENT.code,
  citations: DEMO_EVIDENCE.map((ev, idx) => ({
    n: idx + 1,
    title: ev.label,
    locator: DEMO_DATE,
    quote: ev.detail,
    url: ev.url,
  })),
};

export function StudioPageClient({
  demo = false,
  initialSessionId,
  initialTurnId,
}: {
  demo?: boolean;
  initialSessionId?: string;
  initialTurnId?: string;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [sessions, setSessions] = useState<StoredSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>(initialSessionId || "");
  const [selectedTurnId, setSelectedTurnId] = useState<string | undefined>(initialTurnId);
  const [saveDraft, setSaveDraft] = useState<KnowledgeSeedDraft | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!demo) {
      try {
        const raw = localStorage.getItem(SESSIONS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as StoredSession[];
          if (Array.isArray(parsed)) {
            setSessions(parsed);
            const matched = (initialSessionId && parsed.find((x) => x.id === initialSessionId)) || parsed[0];
            if (matched) {
              setActiveSessionId(matched.id);
              const targetTurn =
                (initialTurnId && matched.turns.find((t) => t.id === initialTurnId)) ||
                matched.turns.filter((t) => t.answer?.trim()).at(-1);
              setSelectedTurnId(targetTurn?.id);
            }
          }
        }
      } catch {
        /* optional */
      }
    }
    setReady(true);
  }, [demo, initialSessionId, initialTurnId]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? sessions[0],
    [sessions, activeSessionId],
  );

  const studioTurns: ChatStudioTurnInput[] = useMemo(() => {
    if (demo) return [DEMO_TURN_INPUT];
    const sourceTurns = activeSession?.turns ?? [];
    return sourceTurns
      .filter((t) => !t.streaming && Boolean(t.answer?.trim()))
      .map((t) => ({
        id: t.id,
        question: t.question,
        answer: t.answer,
        symbol: t.symbol ?? activeSession?.symbol,
        citations: (t.sources ?? []).length
          ? (t.sources ?? []).map((src) => ({
              n: src.n,
              title: src.title,
              locator: [src.source, src.data_as_of].filter(Boolean).join(" · "),
              quote: src.excerpt || src.content.slice(0, 200),
              url: src.url,
            }))
          : (t.result?.evidence ?? []).map((ev, idx) => ({
              n: ev.source_number ?? idx + 1,
              title: ev.title || ev.source,
              locator: [ev.source, ev.data_as_of].filter(Boolean).join(" · "),
              quote: ev.excerpts?.[0] ? Object.values(ev.excerpts[0]).join(" · ").slice(0, 180) : ev.source,
              url: ev.url,
            })),
      }));
  }, [demo, activeSession]);

  return (
    <div className="flex min-h-full flex-col">
      <ProductNav
        active="studio"
        subtitle={
          demo
            ? (isEn ? "Demo Mode · Static Snapshot" : "示例体验模式 · 非实时")
            : (isEn ? "Research Studio" : "研究整理工坊")
        }
        rightSlot={
          <Link
            href={demo ? `/chat/studio${isEn ? "?lang=en" : ""}` : `/chat/studio?demo=1${isEn ? "&lang=en" : ""}`}
            title={isEn ? "Preview Studio formats with sample Tencent research" : "使用预置的腾讯研究示例体验各类产出，不会修改你的真实记录"}
            className="rounded-full border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:text-emerald-700"
          >
            {demo ? (isEn ? "Exit Demo" : "退出示例，看我的记录") : (isEn ? "Try Demo Data" : "用示例数据试试")}
          </Link>
        }
      />

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-4 py-5 md:px-6">
        {demo && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/90 bg-amber-50/90 px-4 py-2 text-xs text-amber-900">
            <span>
              {isEn
                ? `Studio local demo mode (based on 341.00 HKD snapshot · ${DEMO_DATE}).`
                : `当前为 Studio 本地演示模式（基于 341.00 HKD 演示快照 · ${DEMO_DATE} 生成，非实时行情）。`}
            </span>
            <Link href={isEn ? "/chat?lang=en" : "/chat"} className="font-semibold text-emerald-700 underline-offset-2 hover:underline">
              {isEn ? "Start Live Research →" : "去 Chat-Bot 发起真实研究 →"}
            </Link>
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
          <aside className="min-w-0 overflow-hidden rounded-2xl border border-slate-200/80 bg-white/75 p-4 shadow-[0_2px_12px_-2px_rgba(15,23,42,0.05)] backdrop-blur-md">
            <div className="flex items-center justify-between gap-2 pb-3">
              <h1 className="text-sm font-semibold text-slate-900">
                {isEn ? "Select Q&A Turn" : "选择要加工的问答"}
              </h1>
              <Link href={isEn ? "/chat?lang=en" : "/chat"} className="text-xs font-semibold text-emerald-700 hover:underline">
                {isEn ? "Back to Chat →" : "回问答 →"}
              </Link>
            </div>

            {demo ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900">
                <div className="font-semibold">{DEMO_QUESTION}</div>
                <div className="mt-1 text-[11px] text-emerald-700">演示会话 · {DEMO_DATE}</div>
              </div>
            ) : !ready ? (
              <div className="text-xs text-slate-500">正在读取会话记录…</div>
            ) : sessions.length === 0 ? (
              <div className="space-y-3 rounded-xl border border-dashed border-slate-200 p-4 text-xs leading-relaxed text-slate-500">
                <p>暂无已保存的研究会话。请先在 Chat-Bot 发起一次研究提问，再回到 Studio 生成思维导图、对比表与简报。</p>
                <div className="flex flex-wrap gap-2">
                  <Link href="/chat" className="rounded-full bg-emerald-600 px-3 py-1 font-semibold text-white">
                    去提问
                  </Link>
                  <Link href="/chat/studio?demo=1" className="rounded-full border border-slate-200 bg-white px-3 py-1 font-semibold text-slate-700">
                    看演示
                  </Link>
                </div>
              </div>
            ) : (
              <div className="grid gap-2">
                {sessions.map((sess) => {
                  const selected = sess.id === activeSession?.id;
                  const completedTurns = (sess.turns ?? []).filter((t) => t.answer?.trim());
                  const completedCount = completedTurns.length;
                  const displayTitle = deriveSessionTitle(sess.turns ?? [], sess.title);
                  const latestSym = completedTurns.at(-1)?.symbol ?? sess.symbol;
                  return (
                    <button
                      key={sess.id}
                      type="button"
                      onClick={() => {
                        setActiveSessionId(sess.id);
                        setSelectedTurnId(completedTurns.at(-1)?.id);
                      }}
                      className={`w-full min-w-0 rounded-xl border p-2.5 text-left transition-colors ${
                        selected
                          ? "border-emerald-300 bg-emerald-50/80 text-emerald-950 shadow-sm"
                          : "border-slate-200/80 bg-white/80 text-slate-700 hover:border-emerald-200"
                      }`}
                    >
                      <div className="truncate text-xs font-semibold">{displayTitle}</div>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span>{isEn ? `${completedCount} turns` : `${completedCount} 轮可加工问答`}</span>
                        {latestSym && (
                          <span className="rounded-full border border-emerald-200/80 bg-white/90 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-emerald-700">
                            {latestSym}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          <section className="min-w-0 rounded-2xl border border-slate-200/80 bg-white/75 p-5 shadow-[0_2px_12px_-2px_rgba(15,23,42,0.05)] backdrop-blur-md">
            <ChatStudioPanel
              demo={demo}
              turns={studioTurns}
              selectedTurnId={selectedTurnId}
              onSelectTurnId={(tid) => setSelectedTurnId(tid)}
              onSaveToKnowledge={(draft) => setSaveDraft(draft)}
              onOpenSchedule={() => router.push("/watch")}
            />
          </section>
        </div>
      </main>

      {saveDraft && (
        <SaveKnowledgeModal
          draft={saveDraft}
          onClose={() => setSaveDraft(null)}
        />
      )}
    </div>
  );
}
