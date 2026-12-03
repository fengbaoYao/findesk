import type { Metadata } from "next";
import { Suspense } from "react";
import { AgentWorkspace } from "@/components/personal-agent/agent-workspace";

export const metadata: Metadata = {
  title: "FinDesk · Personal-Agent 个人金融助手",
  description: "长期记忆、个人研究知识库、主动盯盘与早晚报多渠道推送",
};

export default function AgentPage() {
  return (
    <Suspense fallback={null}>
      <AgentWorkspace />
    </Suspense>
  );
}
