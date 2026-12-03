"use client";

import { SpotlightTour, type SpotlightStep } from "@/components/spotlight-tour";

export const RESEARCH_ONBOARDING_KEY = "findesk:research:onboarding:v3";

const TOUR_STEPS: SpotlightStep[] = [
  {
    id: "badge",
    selector: "[data-research-tour='badge']",
    preferredPlacement: "bottom",
    padding: 8,
    badgeLabel: "自主研报引擎",
    title: "把复杂研究课题交给「自主研报智能体」",
    body: "抛出专题后，系统不会仓促单轮作答，而是先自动规划研报大纲与中英文检索词，再分批查阅数十篇一手财报、公告与行业资料并自主查漏补缺，最终交付结构化长文研报。",
  },
  {
    id: "search-form",
    selector: "[data-research-tour='search-form']",
    preferredPlacement: "bottom",
    padding: 8,
    badgeLabel: "下达课题与关联持仓",
    title: "输入研究课题，并按需手动勾选自选 / 持仓标的",
    body: "提交后智能体将抽取多家机构观点、执行多空交叉验证与双重置信度打分；下方还可手动勾选自选股或输入持仓标的，在报告末尾生成专属联动解读。",
  },
  {
    id: "examples",
    selector: "[data-research-tour='examples']",
    preferredPlacement: "top",
    padding: 8,
    badgeLabel: "典型研究范式",
    title: "点击任意示例卡片，观摩完整研究链路",
    body: "涵盖个股深研、产业周期与中美竞品对比。运行过程中可实时展开「研究大纲」与阅读时间线，透明追踪每一轮检索与核验动作。",
  },
  {
    id: "pipeline-toggle",
    selector: "[data-research-tour='pipeline-toggle']",
    preferredPlacement: "top",
    padding: 8,
    badgeLabel: "工作原理图解与沉淀",
    title: "展开工作原理图解，成文后还能一键入库与盯盘",
    body: "点击可展开「自主深度研报工作原理图」，直观查看从大纲拆解、多轮反思追搜到溯源成文的完整闭环；报告交付后每句均带 [id] 原始链接，支持一键存入知识库或转设盯盘。",
  },
];

export function ResearchOnboardingTour({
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
      storageKey={RESEARCH_ONBOARDING_KEY}
      tone="amber"
      ariaLabel="深度研报引导遮罩"
      finishLabel="开始深研"
      ready={ready}
      forceOpen={forceOpen}
      minDesktopWidth={1024}
      onClose={onClose}
    />
  );
}
