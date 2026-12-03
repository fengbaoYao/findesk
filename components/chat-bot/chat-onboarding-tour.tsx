"use client";

import { SpotlightTour, type SpotlightStep } from "@/components/spotlight-tour";

export const CHAT_ONBOARDING_KEY = "findesk:chat:onboarding:v3";

const TOUR_STEPS: SpotlightStep[] = [
  {
    id: "composer",
    selector: "[data-chat-tour='composer']",
    preferredPlacement: "top",
    padding: 6,
    badgeLabel: "极速提问入口",
    title: "在这里输入股票代码或研究问题",
    body: "支持美股、A 股、港股代码或自然语言提问，空输入按 Enter 可确认后发送示例。数秒内并行拉取最新行情、估值分位与精选资讯。",
  },
  {
    id: "mode-lens",
    selector: "[data-chat-tour='mode-lens']",
    preferredPlacement: "top",
    padding: 8,
    badgeLabel: "多空视角切换",
    title: "提问前随时预设买方多头、做空排雷或宏观风控立场",
    body: "同一标的可用不同投研立场对比分析，快速排查增长催化与财务风险（体系化长篇专题研究请切换顶部「深度研报」）。",
  },
  {
    id: "sources-bar",
    selector: "[data-chat-tour='sources-bar']",
    preferredPlacement: "bottom",
    padding: 6,
    badgeLabel: "实证溯源",
    title: "每条数据均绑定出处，点这里展开全部来源",
    body: "点击可展开本轮回答引用的行情、公告与全网资讯列表，或直接点击正文里的 [1][2] 绿色角标，在原页弹出原文核对器。",
  },
  {
    id: "turn-actions",
    selector: "[data-chat-tour='turn-actions']",
    preferredPlacement: "top",
    padding: 8,
    badgeLabel: "后续落地动作",
    title: "答完不用重问，一键加工简报、换立场或派单 Agent",
    body: "可直达 Studio 加工成对比表或简报、用不同立场重答交叉验证，或在「更多」中一键存入个人知识库、静默派给 Personal-Agent 对应专职角色后台执行。",
  },
  {
    id: "chat-tools",
    selector: "[data-chat-tour='chat-tools']",
    preferredPlacement: "bottom",
    padding: 8,
    badgeLabel: "内置看板与工具",
    title: "随时切换 K 线看板或调用 Chat-Bot 附属工具",
    body: "这里集成了与当前标的联动的「K线看板」，点开「工具 ▾」即可直达 Studio 工坊、7×24 定时盯盘与 200 页研报拆解演示。",
  },
];

export function ChatOnboardingTour({
  ready = true,
  forceOpen,
  onClose,
}: {
  ready?: boolean;
  forceOpen?: boolean;
  onClose?: () => void;
}) {
  return (
    <SpotlightTour
      steps={TOUR_STEPS}
      storageKey={CHAT_ONBOARDING_KEY}
      tone="emerald"
      ariaLabel="Chat-Bot 引导遮罩"
      finishLabel="开始提问"
      ready={ready}
      forceOpen={forceOpen}
      minDesktopWidth={1024}
      onClose={onClose}
    />
  );
}
