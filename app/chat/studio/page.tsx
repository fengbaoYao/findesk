import type { Metadata } from "next";
import { StudioPageClient } from "@/components/studio/studio-page-client";

export const metadata: Metadata = {
  title: "FinDesk · Studio 工坊",
  description: "把研究回答一键加工为思维导图、可排序同业对比表、简报与幻灯片大纲",
};

export default async function ChatStudioPage({
  searchParams,
}: {
  searchParams: Promise<{
    demo?: string | string[];
    session?: string | string[];
    turn?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const demo = (Array.isArray(params.demo) ? params.demo[0] : params.demo) === "1";
  const session = Array.isArray(params.session) ? params.session[0] : params.session;
  const turn = Array.isArray(params.turn) ? params.turn[0] : params.turn;
  return <StudioPageClient demo={demo} initialSessionId={session} initialTurnId={turn} />;
}
