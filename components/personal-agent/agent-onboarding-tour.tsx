"use client";

import { SpotlightTour, type SpotlightStep } from "@/components/spotlight-tour";

export const AGENT_ONBOARDING_KEY = "findesk:agent:onboarding:v1";

const TOUR_STEPS: SpotlightStep[] = [
  {
    id: "roster",
    selector: "[data-agent-tour='roster']",
    preferredPlacement: "right",
    padding: 6,
    badgeLabel: "专属投研团队",
    title: "5 位专职预置角色，点卡片切换对话",
    body: "左侧固定预置沙箱执行官、首席研究员、量化分析师、异动哨兵与晨晚报主编。Chat-Bot 或盯盘派发任务给任一角色时，对应卡片会在后台运行期间实时发光并展示专属动效。",
  },
  {
    id: "customize-role",
    selector: "[data-agent-tour='customize-role']",
    preferredPlacement: "right",
    padding: 8,
    badgeLabel: "形象与职责定制",
    title: "点击这里「定制」，换形象并改写工作内容",
    body: "可从 71 款 Aora 外观与 4 种画风中自由切换角色形象，还能改写它的「工作内容描述」——保存后会自动融入该角色的内置 Prompt，真实改变分析侧重。",
  },
  {
    id: "composer",
    selector: "[data-agent-tour='composer']",
    preferredPlacement: "top",
    padding: 6,
    badgeLabel: "任务输入与知识锁定",
    title: "在这里下达任务，或按需切换执行模式",
    body: "默认在隔离沙箱写 Python 回测、画图并实时播报；也可切换「快速问答」，或点击右上「+ 限定知识库范围」仅围绕勾选的研报与笔记回答。",
  },
  {
    id: "history",
    selector: "[data-agent-tour='history']",
    preferredPlacement: "bottom",
    padding: 8,
    badgeLabel: "对话历史与新线程",
    title: "从这里查看当前角色的历史记录或新开对话",
    body: "每位角色保持独立持续对话流。点击「历史记录」可快速回溯、置顶或重命名过往任务，点「+ 新对话」立即开启新研究线程。",
  },
  {
    id: "inspector-btn",
    selector: "[data-agent-tour='inspector-btn']",
    preferredPlacement: "bottom",
    padding: 8,
    badgeLabel: "右侧工作区面板",
    title: "点这里展开沙箱产物、长期记忆与个人知识库",
    body: "可查看并下载 Python 生成的走势图 PNG / CSV 文件，确认或管理长期记忆约束，或上传 200 页 PDF 研报沉淀至专属知识库。",
  },
];

export function AgentOnboardingTour({
  ready,
  forceOpen,
  onClose,
}: {
  ready: boolean;
  forceOpen?: boolean;
  onClose?: () => void;
}) {
  return (
    <SpotlightTour
      steps={TOUR_STEPS}
      storageKey={AGENT_ONBOARDING_KEY}
      tone="indigo"
      ariaLabel="Personal-Agent 引导遮罩"
      finishLabel="开始体验"
      ready={ready}
      forceOpen={forceOpen}
      onClose={onClose}
    />
  );
}
