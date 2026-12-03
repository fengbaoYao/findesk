export const TENCENT = { code: "00700.HK", name: "腾讯控股" };
export const DEMO_QUESTION = "腾讯现在估值怎么样？";
export const DEMO_FOLLOW_UP = "还需要核对哪些财报数据？";
export const DEMO_DATE = "2026-11-26";
export const DEMO_PRICE = "341.00 HKD";
export const DEMO_PE = "11.23 倍";
export const DEMO_PB = "2.16 倍";
export const DEMO_RSI = "27.9";
export const TENCENT_REPORTS = "https://www.tencent.com/zh-cn/investors/financial-reports/";

const SHANGHAI_DATE_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function demoSnapshotDaysAgo(demoDate = DEMO_DATE, now = new Date()): number {
  const todayIso = SHANGHAI_DATE_FMT.format(now);
  const [ty, tm, td] = todayIso.split("-").map(Number);
  const [dy, dm, dd] = demoDate.slice(0, 10).split("-").map(Number);
  if (![ty, tm, td, dy, dm, dd].every(Number.isFinite)) return 0;
  const diffDays = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(dy, dm - 1, dd)) / 86_400_000);
  return Math.max(0, diffDays);
}

export function formatDemoSnapshotAge(lang: "zh" | "en", demoDate = DEMO_DATE, now = new Date()): string {
  const days = demoSnapshotDaysAgo(demoDate, now);
  if (lang === "en") {
    if (days === 0) return "today";
    if (days === 1) return "1 day ago";
    return `${days} days ago`;
  }
  if (days === 0) return "今日";
  return `距今 ${days} 天`;
}

export function formatDemoSnapshotShortAge(lang: "zh" | "en", demoDate = DEMO_DATE, now = new Date()): string {
  const days = demoSnapshotDaysAgo(demoDate, now);
  if (lang === "en") {
    return days === 0 ? "today" : `${days}d ago`;
  }
  return days === 0 ? "今日" : `${days} 天前`;
}

export const DEMO_METRICS = [
  { label: `样本报价 (${DEMO_DATE})`, value: DEMO_PRICE },
  { label: "PE（TTM）", value: DEMO_PE },
  { label: "PB", value: DEMO_PB },
  { label: "RSI", value: DEMO_RSI },
];

export const DEMO_EVIDENCE = [
  { label: `[1] 行情与估值 · 演示快照 ${DEMO_DATE}`, detail: `样本报价 ${DEMO_PRICE}（+1.07%），PE（TTM）${DEMO_PE}，PB ${DEMO_PB}。来自 FinDesk 本地演示快照（截至 ${DEMO_DATE}）。` },
  { label: `[2] 技术指标 · 演示快照 ${DEMO_DATE}`, detail: `RSI ${DEMO_RSI}（短线超卖），52 周区间 333.00 – 639.00 HKD，样本股价低于 MA20 与 MA60。` },
  { label: "[3] 财报原文", detail: "腾讯投资者关系财务报告入口。演示快照未附原始财报数值，实时提问将并行拉取最新公告。", url: TENCENT_REPORTS },
];

export const DEMO_ANSWER = `**演示快照（截至 ${DEMO_DATE}）：市盈率 ${DEMO_PE}、PB ${DEMO_PB}，当前处于近一年低位区间。**\n\n- **数据** · 样本报价 ${DEMO_PRICE}（+1.07%），PE（TTM）${DEMO_PE}，PB ${DEMO_PB}。[1]\n- **解读** · RSI 为 ${DEMO_RSI} 已进入短线超卖区，股价仍位于 MA20/MA60 下方，52 周区间为 333.00–639.00 HKD。[2]\n- **说明** · 以上为 ${DEMO_DATE} 演示快照，输入任意问题即可切换为同花顺 / Yahoo 实时并行检索。[3]`;

export function demoFollowUp(question: string, previousQuestion: string) {
  if (/财报|核对|盈利|净利|现金流/.test(question)) {
    return `接着上一问「${previousQuestion}」，先查腾讯最近四个季度的归母净利润、一次性损益和经营现金流。复核 PE（当前快照 ${DEMO_PE}）时，确认每股盈利口径和价格日期一致。样本没有这些财报数值，可打开 [3] 核对原文。`;
  }
  if (/技术|趋势|均线|RSI/i.test(question)) {
    return `接着上一问「${previousQuestion}」，样本（${DEMO_DATE}）RSI 为 ${DEMO_RSI}，股价低于 MA20 和 MA60。[2] 要验证趋势变化，需要同口径的复权 K 线。`;
  }
  return `当前对话中的标的是腾讯控股（00700.HK，演示快照 ${DEMO_DATE} · ${DEMO_PRICE}）。这个问题所需的最新动态数据，请在实时研究中直接提问获取。`;
}

export function deskPath(mode: "bot" | "work", demo: boolean, symbol?: string) {
  const params = new URLSearchParams();
  if (demo) params.set("demo", "1");
  if (symbol) params.set("symbol", symbol);
  return `/v3/${mode}${params.size ? `?${params}` : ""}`;
}

export function parseStockCode(value?: string) {
  const code = value?.trim();
  if (!code) return undefined;
  const cnSuffix = code.match(/^(\d{6})\.(SH|SZ|BJ)$/i);
  if (cnSuffix) {
    return `${cnSuffix[2].toLowerCase()}${cnSuffix[1]}`;
  }
  return /^(?:\d{5}\.HK|(?:sh|sz|bj)\d{6}|US\.[A-Z][A-Z0-9.-]{0,11})$/i.test(code) ? code : undefined;
}

const EN_STOCK_NAMES: Record<string, string> = {
  "00700.HK": "Tencent",
  "SH600519": "Kweichow Moutai",
  "SZ300750": "CATL",
  "SZ000858": "Wuliangye",
  "US.AAPL": "Apple",
  "US.NVDA": "NVIDIA",
  "US.MSFT": "Microsoft",
  "US.TSLA": "Tesla",
  "US.GOOGL": "Alphabet",
  "US.AMZN": "Amazon",
  "US.META": "Meta",
  "US.AVGO": "Broadcom",
  "US.TSM": "TSMC",
  "09988.HK": "Alibaba",
  "03690.HK": "Meituan",
  "01810.HK": "Xiaomi",
  "SZ002594": "BYD",
  "SH600036": "China Merchants Bank",
  "SH601318": "Ping An",
  "SH688981": "SMIC",
  "SH688256": "Cambricon",
  "SH601138": "Foxconn Industrial",
  "09618.HK": "JD.com",
  "09999.HK": "NetEase",
  "01024.HK": "Kuaishou",
  "09888.HK": "Baidu",
  "09992.HK": "Pop Mart",
  "00388.HK": "HKEX",
};

export function localizeStockName(
  code?: string | null,
  rawName?: string | null,
  isEn = false,
): string {
  const fallback = (rawName || code || "").trim();
  if (!isEn) return fallback;
  const norm = parseStockCode(code || undefined);
  const key = (norm || code || "").trim().toUpperCase();
  const mapped = EN_STOCK_NAMES[key];
  if (mapped) return mapped;
  if (rawName && !/[\u4e00-\u9fff]/.test(rawName)) {
    return rawName.trim();
  }
  return (norm || code || fallback).trim();
}
