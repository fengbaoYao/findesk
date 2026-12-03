export type PublicExample = { label: string; query: string };

type ExampleSource = { id: string; title: string };

const tencentExamples: readonly (PublicExample & { periods: readonly string[] })[] = [
  { label: "查全年营收", query: "腾讯 2024 年全年营收是多少？请标注币种、单位和来源。", periods: ["全年"] },
  { label: "算季度环比", query: "腾讯 2024 年第二、第三季度的营收各是多少？请用同一币种和单位计算第三季度环比，列出公式和来源。", periods: ["第二季度", "第三季度"] },
  { label: "看业务表现", query: "腾讯 2024 年第三季度哪些业务推动了营收增长？请列出财报中可核对的指标，并指出资料缺口。", periods: ["第三季度"] },
];

function shortTitle(title: string, limit = 22) {
  const clean = title.trim().replace(/\s+/g, " ");
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit - 1)}…`;
}

export function buildPublicExamples(selectedSources: readonly ExampleSource[], demo: boolean, demoQuestion = ""): PublicExample[] {
  if (demo) return [{ label: "对照全年与第三季度", query: demoQuestion }];
  if (!selectedSources.length) return [];

  const tencent2024 = selectedSources.filter(({ title }) => /腾讯.*2024/.test(title));
  const matchedTencent = tencentExamples
    .filter(({ periods }) => periods.every((period) => tencent2024.some(({ title }) => title.includes(period))))
    .map(({ label, query }) => ({ label, query }));
  const hasOtherSources = tencent2024.length < selectedSources.length;

  if (matchedTencent.length && !hasOtherSources) return matchedTencent;
  if (matchedTencent.length && hasOtherSources) {
    return [
      ...matchedTencent.slice(0, 2),
      {
        label: "跨资料对比",
        query: `请对比已选 ${selectedSources.length} 份资料中的核心数据与变化，注明各自报告期、单位和来源。`,
      },
    ];
  }

  if (selectedSources.length === 1) {
    const title = shortTitle(selectedSources[0].title);
    return [
      { label: "提炼核心结论", query: `请概括「${title}」的核心数据、关键指标与主要结论，并标注来源位置。` },
      { label: "风险与缺口", query: `「${title}」提到了哪些风险、限制条件或未覆盖的资料缺口？` },
    ];
  }

  return [
    {
      label: "对比核心指标",
      query: `请对比当前已选 ${selectedSources.length} 份资料的核心数据与结论，指出一致与差异之处并标注出处。`,
    },
    {
      label: "梳理关键变化",
      query: "综合已选资料，梳理主要业务或指标变化，列出可核对的事实与引用。",
    },
    {
      label: "核查资料缺口",
      query: "结合当前已选资料，还有哪些关键信息未覆盖或需要补充验证？",
    },
  ];
}
