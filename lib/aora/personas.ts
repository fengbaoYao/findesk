import {
  CAST,
  castMember,
  getSwatchHex,
  type CastId,
  type CharacterPreset,
  type CharacterState,
  type ColorId,
  type FaceStyle,
  type NoseId,
  type ShapeId,
  type StyleId,
  type StyleVariant,
} from "@aora-bot/engine";
import type { AvatarConfig, TaskStatus } from "@/lib/financial-bot/types";

export type RolePresetId = "executor" | "researcher" | "quant" | "sentinel" | "editor";

export type RoleAnimationStyle = "orbit" | "scan" | "bars" | "radar" | "pulse";

export type AgentRolePreset = {
  id: RolePresetId;
  name: string;
  tagline: string;
  exampleHint: string;
  description: string;
  instructions: string;
  accent: string;
  softBg: string;
  borderGlow: string;
  workBadge: string;
  animStyle: RoleAnimationStyle;
  quickTasks: Array<{ tag: string; title: string; prompt: string }>;
  avatar: {
    preset: CastId;
    shape: ShapeId;
    color: ColorId;
    face: FaceStyle;
    nose?: NoseId | null;
    style: StyleId;
    variant: StyleVariant;
  };
  outputStyle: "concise" | "standard" | "detailed";
  capabilities: {
    web: boolean;
    filings: boolean;
    market: boolean;
    news: boolean;
    portfolio: boolean;
    watchlist: boolean;
  };
};

export const ROLE_PRESET_ORDER: readonly RolePresetId[] = [
  "executor",
  "researcher",
  "quant",
  "sentinel",
  "editor",
];

export const AGENT_ROLE_PRESETS: AgentRolePreset[] = [
  {
    id: "executor",
    name: "沙箱执行官",
    tagline: "综合长程任务编排",
    exampleHint: "例：制定季度跟踪计划 · 多步骤综合核查",
    description: "在隔离沙箱内拆解长程研究目标、统筹多工具协作并实时播报执行进展。",
    instructions:
      "你是一名拥有隔离沙箱工作区的个人金融执行官。处理复杂或长程任务时分步推进，每步主动用对话口吻告诉用户你在做什么、处于什么状态；遇到策略口径或范围不明确时，主动提出清晰问题等待用户确认后再继续。",
    accent: "#2563EB",
    softBg: "rgba(239, 246, 255, 0.92)",
    borderGlow: "rgba(37, 99, 235, 0.32)",
    workBadge: "沙箱执行中",
    animStyle: "orbit",
    quickTasks: [
      {
        tag: "多步编排",
        title: "先定口径再拆解腾讯全年表现",
        prompt: "请先向我确认分析周期与研究视角，再在隔离沙箱内拉取 00700.HK 行情并生成多维度分析报告与趋势图",
      },
      {
        tag: "沙箱任务",
        title: "制定英伟达季度跟踪执行计划",
        prompt: "在沙箱工作区为 US.NVDA 梳理一套季度跟踪检查清单，输出 Markdown 文档与近期走势图",
      },
      {
        tag: "跨库联动",
        title: "结合记忆约束评估当前自选焦点",
        prompt: "读取我的长期记忆与最近研究结论，生成本周沙箱研究优先级列表",
      },
    ],
    avatar: {
      preset: "mochi",
      shape: "mochi",
      color: "blue",
      face: "cute",
      style: "vector",
      variant: "soft",
    },
    outputStyle: "standard",
    capabilities: { web: true, filings: true, market: true, news: true, portfolio: true, watchlist: true },
  },
  {
    id: "researcher",
    name: "首席研究员",
    tagline: "深度公司与财报拆解",
    exampleHint: "例：财报三表穿透 · 竞争格局与估值分歧",
    description: "专注深度公司拆解、财报三表穿透、竞争格局对比与估值分歧核验。",
    instructions:
      "你是一名严谨的首席公司研究员。先核验标的身份与最新周期数据，再交叉比对公告、财报与全网线索，明确标注数据来源与缺失缺口，必要时反问用户确认研究重点。",
    accent: "#EA580C",
    softBg: "rgba(255, 247, 237, 0.94)",
    borderGlow: "rgba(234, 88, 12, 0.30)",
    workBadge: "深度拆解中",
    animStyle: "scan",
    quickTasks: [
      {
        tag: "财报穿透",
        title: "拆解腾讯 AI 投入与利润率剪刀差",
        prompt: "穿透核查 00700.HK 最新财报披露与资本开支节奏，结合知识库笔记输出深度研究备忘录与证据缺口清单",
      },
      {
        tag: "竞争对比",
        title: "梳理美股算力链关键分歧点",
        prompt: "对比 US.NVDA 与云厂商自研 ASIC 的毛利率变化和出货预期分歧，标注可靠出处",
      },
      {
        tag: "估值锚定",
        title: "评估茅台估值区间与安全边际",
        prompt: "核验 600519.SH 当前估值水平、批价预期与现金流回报，列出反转条件",
      },
    ],
    avatar: {
      preset: "rusty",
      shape: "fox",
      color: "orange",
      face: "cute",
      style: "vector",
      variant: "soft",
    },
    outputStyle: "detailed",
    capabilities: { web: true, filings: true, market: true, news: true, portfolio: false, watchlist: false },
  },
  {
    id: "quant",
    name: "量化分析师",
    tagline: "Python 回测与统计图表",
    exampleHint: "例：用 Python 画近 1 年股价趋势图 / 计算回撤",
    description: "调取历史量价在沙箱编写 Python 分析脚本，测算回撤波动并输出可视化图表。",
    instructions:
      "你是一名量化数据分析师。优先在沙箱工作区用真实 Python 代码对历史行情做量化统计、回测与相关性分析，生成 CSV 与可视化图表产物，再总结可读结论。",
    accent: "#0891B2",
    softBg: "rgba(236, 254, 255, 0.94)",
    borderGlow: "rgba(8, 145, 178, 0.32)",
    workBadge: "回测计算中",
    animStyle: "bars",
    quickTasks: [
      {
        tag: "回撤测算",
        title: "算腾讯近 90 日波动率与最大回撤",
        prompt: "请在隔离沙箱编写 Python 脚本拉取 00700.HK 近 90 个交易日行情，计算年化波动率、最大回撤与均线偏离度并绘制趋势图 PNG",
      },
      {
        tag: "美股量化",
        title: "苹果近 1 年收益与回撤双图输出",
        prompt: "在沙箱中拉取 US.AAPL 近 250 日量价，用 Python 跑收益分位、夏普估算与回撤图",
      },
      {
        tag: "均线信号",
        title: "检验英伟达均线多空排列统计",
        prompt: "对 US.NVDA 近 120 日数据在沙箱运行 Python 脚本，统计 MA5/MA20 交叉收益分布并导出 CSV",
      },
    ],
    avatar: {
      preset: "beep",
      shape: "bot",
      color: "cyan",
      face: "screen",
      style: "vector",
      variant: "soft",
    },
    outputStyle: "standard",
    capabilities: { web: false, filings: true, market: true, news: false, portfolio: true, watchlist: true },
  },
  {
    id: "sentinel",
    name: "异动哨兵",
    tagline: "盯盘事件接警排查",
    exampleHint: "例：排查突发行情异动 · 公告与舆情核查",
    description: "专门承接定时盯盘告警与突发异动事件，快速核查涨跌诱因与最新公告。",
    instructions:
      "你是一名事件驱动异动哨兵。收到监控告警派单后，迅速核查涨跌幅诱因、最新交易所公告与舆情变化，快速分辨是实质基本面变化还是短期噪音。",
    accent: "#7C3AED",
    softBg: "rgba(245, 243, 255, 0.94)",
    borderGlow: "rgba(124, 58, 237, 0.30)",
    workBadge: "异动排查中",
    animStyle: "radar",
    quickTasks: [
      {
        tag: "告警排雷",
        title: "排查腾讯近期波动是否为公告催化",
        prompt: "作为异动哨兵，立即核查 00700.HK 近 5 日走势异动、最新港交所公告与市场舆情，区分实质催化与情绪噪音",
      },
      {
        tag: "事件核查",
        title: "检索苹果突发监管与供应链传闻",
        prompt: "快速扫描 US.AAPL 最新新闻与监管动态，判断是否存在需要调整盯盘阈值的实质风险",
      },
      {
        tag: "财报预警",
        title: "检查近期自选股重大财报窗口",
        prompt: "排查我当前关注标的近期财报发布日与可能引发高波动的催化日历",
      },
    ],
    avatar: {
      preset: "orbi",
      shape: "planet",
      color: "violet",
      face: "brow",
      style: "vector",
      variant: "soft",
    },
    outputStyle: "concise",
    capabilities: { web: true, filings: true, market: true, news: true, portfolio: false, watchlist: true },
  },
  {
    id: "editor",
    name: "晨晚报主编",
    tagline: "复盘简报与知识沉淀",
    exampleHint: "例：汇总自选收盘复盘 · 结合笔记出早晚报",
    description: "梳理自选股重点异动、历史记忆约束与个人知识库笔记，编撰高效复盘简报。",
    instructions:
      "你是一名精炼的投资简报主编。结合用户的长期记忆偏好与个人知识库积累，按重要性提炼复盘结论与下一步待确认事项，言简意赅。",
    accent: "#059669",
    softBg: "rgba(236, 253, 245, 0.94)",
    borderGlow: "rgba(5, 150, 105, 0.30)",
    workBadge: "编撰简报中",
    animStyle: "pulse",
    quickTasks: [
      {
        tag: "知识复盘",
        title: "汇总知识库与持仓约束本周行动单",
        prompt: "梳理我长期记忆与知识库里的持仓约束和核心笔记，生成精炼的本周投研复盘简报与待核验清单",
      },
      {
        tag: "自选简报",
        title: "输出港美核心自选收盘一句话综述",
        prompt: "聚合 00700.HK 与 US.AAPL 最新行情变化与前期笔记要点，生成 300 字以内投研晚报摘要",
      },
      {
        tag: "沉淀整理",
        title: "盘点知识库缺口与下一步研究主题",
        prompt: "对照我已保存的研究笔记，指出最值得补充的反向风险证据与下阶段选题",
      },
    ],
    avatar: {
      preset: "dot",
      shape: "circle",
      color: "cream",
      face: "capsule",
      style: "vector",
      variant: "soft",
    },
    outputStyle: "concise",
    capabilities: { web: true, filings: true, market: true, news: true, portfolio: true, watchlist: true },
  },
];

export const AORA_FEATURED_CAST_IDS: readonly CastId[] = [
  "mochi",
  "dot",
  "beep",
  "rusty",
  "orbi",
  "pip",
  "miso",
  "waddle",
  "nimbo",
  "twinkle",
  "lumi",
  "gemma",
  "hop",
  "bruno",
  "chirp",
  "boba",
  "jelly",
  "chime",
];

export const AORA_ALL_CAST: readonly CharacterPreset[] = CAST;

export const AORA_STYLE_OPTIONS: Array<{ id: StyleId; label: string }> = [
  { id: "vector", label: "矢量渲染" },
  { id: "pixel", label: "像素点阵" },
  { id: "kaomoji", label: "颜文字" },
  { id: "ascii", label: "ASCII 字符" },
];

export const AORA_VARIANT_OPTIONS: Record<string, Array<{ id: StyleVariant; label: string }>> = {
  vector: [
    { id: "soft", label: "柔和立体" },
    { id: "solid", label: "经典实心" },
    { id: "sticker", label: "贴纸描边" },
    { id: "glass", label: "玻璃拟态" },
    { id: "paper", label: "立体剪纸" },
    { id: "outline", label: "极简线稿" },
    { id: "riso", label: "孔版印刷" },
    { id: "watercolor", label: "水彩渲染" },
    { id: "crayon", label: "蜡笔笔触" },
    { id: "neon", label: "霓虹发光" },
  ],
  pixel: [
    { id: "crisp", label: "清晰像素" },
    { id: "dot", label: "圆点像素" },
    { id: "block", label: "方块像素" },
  ],
  kaomoji: [
    { id: "plain", label: "纯净颜文字" },
    { id: "bubble", label: "对话气泡" },
  ],
  ascii: [
    { id: "ansi", label: "彩色 ANSI" },
    { id: "mono", label: "单色字符" },
    { id: "crt", label: "CRT 终端" },
  ],
};

export function defaultVariantForStyle(styleId: string): StyleVariant {
  return AORA_VARIANT_OPTIONS[styleId]?.[0]?.id ?? "soft";
}

export function getRolePreset(presetId?: string | null): AgentRolePreset {
  return AGENT_ROLE_PRESETS.find((r) => r.id === presetId) ?? AGENT_ROLE_PRESETS[0];
}

export function resolveBotAppearance(bot?: {
  id?: string;
  role_preset?: string | null;
  avatar_config?: AvatarConfig | null;
} | null): {
  preset: AgentRolePreset;
  castId?: CastId;
  shape: ShapeId;
  color: ColorId;
  face: FaceStyle;
  nose: NoseId | null;
  style: StyleId;
  variant: StyleVariant;
  accent: string;
} {
  const preset = getRolePreset(bot?.role_preset);
  const cfg = bot?.avatar_config;
  const castId = (cfg?.preset ?? (cfg?.shape ? undefined : preset.avatar.preset)) as CastId | undefined;
  const officialMember = castId ? castMember(castId) : undefined;

  const shape = (cfg?.shape || officialMember?.shape || preset.avatar.shape) as ShapeId;
  const color = (cfg?.color || officialMember?.color || preset.avatar.color) as ColorId;
  const face = (cfg?.face || officialMember?.face || preset.avatar.face) as FaceStyle;
  const nose = (cfg?.nose !== undefined ? cfg.nose : officialMember?.nose ?? preset.avatar.nose ?? null) as NoseId | null;
  const style = (cfg?.style || preset.avatar.style || "vector") as StyleId;
  const variant = (cfg?.variant || preset.avatar.variant || defaultVariantForStyle(style)) as StyleVariant;

  const swatchHex = color === "cream" || color === "ivory" ? preset.accent : getSwatchHex(color);
  const accent = officialMember?.accent && color !== "cream"
    ? officialMember.accent
    : swatchHex || preset.accent;

  return {
    preset,
    castId,
    shape,
    color,
    face,
    nose,
    style,
    variant,
    accent,
  };
}

export function mapTaskPhaseToAoraState(opts: {
  status?: TaskStatus | null;
  activity?: string | null;
  streamingText?: string | null;
}): { state: CharacterState; statusText: string } {
  const act = (opts.activity || "").toLowerCase();
  if (opts.status === "waiting_user") {
    return { state: "waiting", statusText: "正在等待你的对话确认…" };
  }
  if (opts.status === "failed" || opts.status === "unknown") {
    return { state: "confused", statusText: "任务遇到异常，等待重试或调整" };
  }
  if (opts.status === "completed") {
    return { state: "happy", statusText: "任务执行完成" };
  }
  if (opts.status === "queued" || opts.status === "running") {
    if (act.includes("search") || act.includes("fetch")) {
      return { state: "searching", statusText: "正在检索行情与公开证据…" };
    }
    if (act.includes("code") || act.includes("python") || act.includes("run_python")) {
      return { state: "working", statusText: "正在沙箱中运行分析脚本…" };
    }
    if (act.includes("write") || opts.streamingText) {
      return { state: "writing", statusText: "正在撰写分析总结与报告…" };
    }
    return { state: "thinking", statusText: "正在沙箱中思考拆解步骤…" };
  }
  return { state: "idle", statusText: "待命中，随时接受任务或 Chat-Bot 派单" };
}

export function recommendRolePresetForTask(text: string, origin?: "quant" | "sentinel" | "researcher" | "editor" | "executor"): RolePresetId {
  if (origin) return origin;
  const q = (text || "").toLowerCase();
  if (/盯盘|告警|异动|监控|哨兵|突发|公告|预警/.test(q)) return "sentinel";
  if (/回测|python|波动率|回撤|量化|图表|png|相关性|均线|统计/.test(q)) return "quant";
  if (/早报|晚报|简报|复盘|行动清单|知识库|总结|持仓约束/.test(q)) return "editor";
  if (/财报|深度|估值|竞争格局|拆解|研报|营收|毛利|基本面/.test(q)) return "researcher";
  return "executor";
}

export function buildDelegatedPromptForRole(rolePreset: string | null | undefined, question: string, symbol?: string | null): string {
  const targetSym = symbol || "相关标的";
  const q = question.slice(0, 72);
  switch (rolePreset) {
    case "quant":
      return `【量化验证任务】基于 Chat-Bot 对「${q}」的研究，请勿重复回答原问题，直接在沙箱编写 Python 脚本拉取 ${targetSym} 近 90 日历史行情，计算年化波动率、最大回撤与均线偏离度并输出趋势图 PNG 与 CSV。`;
    case "researcher":
      return `【深度财报与基本面核查】基于 Chat-Bot 对「${q}」的结论，深入交叉比对 ${targetSym} 最新财报披露、行业竞争格局与估值分歧，标明来源与数据缺口并沉淀研究备忘录。`;
    case "sentinel":
      return `【异动与事件排查】围绕「${q}」涉及的 ${targetSym}，立即核查近 5 个交易日突发波动、最新交易所公告与舆情催化，判断属于实质基本面变化还是短期噪音。`;
    case "editor":
      return `【复盘简报与知识沉淀】结合我的长期记忆与笔记偏好，将「${q}」核心发现整理为结构紧凑的复盘简报、风险边界与后续盯盘建议。`;
    default:
      return `【沙箱长程执行】基于 Chat-Bot 对「${q}」的结论（请勿重复提问或复述原回答），在隔离沙箱拆解后续验证步骤，拉取 ${targetSym} 历史数据、跑统计分析并生成可执行监控阈值。`;
  }
}
