export type SessionTitleTurn = {
  question: string;
  symbol?: string;
  targets?: Array<{ code: string; name: string }>;
};

const EXPLICIT_CODE_RE = /\b(?:\d{5}\.HK|(?:sh|sz|bj)\d{6}|\d{6}\.(?:SH|SZ|BJ)|US\.[A-Z][A-Z0-9.-]{0,10})\b/gi;

const COMPANY_ALIASES: ReadonlyArray<readonly [string, string]> = [
  ["腾讯控股", "00700.HK"],
  ["腾讯", "00700.HK"],
  ["贵州茅台", "SH600519"],
  ["茅台", "SH600519"],
  ["五粮液", "SZ000858"],
  ["阿里巴巴", "09988.HK"],
  ["阿里", "09988.HK"],
  ["美团", "03690.HK"],
  ["小米集团", "01810.HK"],
  ["小米", "01810.HK"],
  ["比亚迪", "SZ002594"],
  ["宁德时代", "SZ300750"],
  ["招商银行", "SH600036"],
  ["招行", "SH600036"],
  ["中国平安", "SH601318"],
  ["中芯国际", "SH688981"],
  ["寒武纪", "SH688256"],
  ["工业富联", "SH601138"],
  ["京东", "09618.HK"],
  ["网易", "09999.HK"],
  ["快手", "01024.HK"],
  ["百度", "09888.HK"],
  ["泡泡玛特", "09992.HK"],
  ["港交所", "00388.HK"],
  ["英伟达", "US.NVDA"],
  ["NVIDIA", "US.NVDA"],
  ["苹果", "US.AAPL"],
  ["APPLE", "US.AAPL"],
  ["微软", "US.MSFT"],
  ["MICROSOFT", "US.MSFT"],
  ["特斯拉", "US.TSLA"],
  ["TESLA", "US.TSLA"],
  ["谷歌", "US.GOOGL"],
  ["GOOGLE", "US.GOOGL"],
  ["亚马逊", "US.AMZN"],
  ["AMAZON", "US.AMZN"],
  ["META", "US.META"],
  ["博通", "US.AVGO"],
  ["台积电", "US.TSM"],
];

const CONTINUATION_RE =
  /^(?:那|那么|还有|另外|继续|再|进一步|详细|展开|具体|为什么|为何|怎么看|怎么样|值得买|能买吗|风险呢|估值呢|财报呢|业绩呢|走势呢|技术面呢|它|这只|该股|两者|二者|它们|上面|刚才)/i;

const BROAD_TOPIC_RE =
  /(?:大盘|板块|热点|领涨|宏观|行业|美联储|利率|汇率|黄金|原油|国债|半导体|算力|固态电池|新能源|消费|医药|银行|白酒|AI|大模型|港股|A股|美股|财报季|政策)/i;

function normalizeCodeToken(raw: string): string {
  const token = raw.trim().toUpperCase();
  const cnSuffix = token.match(/^(\d{6})\.(SH|SZ|BJ)$/);
  if (cnSuffix) {
    return `${cnSuffix[2]}${cnSuffix[1]}`;
  }
  return token;
}

export function extractTurnEntities(turn: SessionTitleTurn): Set<string> {
  const entities = new Set<string>();
  for (const tgt of turn.targets ?? []) {
    if (tgt?.code) entities.add(normalizeCodeToken(tgt.code));
  }
  if (turn.symbol && turn.symbol.trim()) {
    entities.add(normalizeCodeToken(turn.symbol));
  }

  const q = turn.question || "";
  EXPLICIT_CODE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = EXPLICIT_CODE_RE.exec(q)) !== null) {
    entities.add(normalizeCodeToken(match[0]));
  }

  const qUpper = q.toUpperCase();
  for (const [alias, code] of COMPANY_ALIASES) {
    if (/^[A-Z0-9.]+$/.test(alias)) {
      const wordRe = new RegExp(`\\b${alias.replace(".", "\\.")}\\b`);
      if (wordRe.test(qUpper)) entities.add(code);
    } else if (q.includes(alias)) {
      entities.add(code);
    }
  }

  return entities;
}

function sameEntitySet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

export function deriveSessionTitle(turns: SessionTitleTurn[], fallback = "新对话"): string {
  const validTurns = turns.filter((t) => Boolean(t.question && t.question.trim()));
  if (validTurns.length === 0) return fallback;

  const first = validTurns[0];
  let title = first.question.trim().slice(0, 36);
  let activeEntities = extractTurnEntities(first);

  for (let i = 1; i < validTurns.length; i += 1) {
    const cur = validTurns[i];
    const q = cur.question.trim();
    const nextEntities = extractTurnEntities(cur);

    if (nextEntities.size > 0) {
      if (!sameEntitySet(nextEntities, activeEntities)) {
        title = q.slice(0, 36);
        activeEntities = nextEntities;
      }
      continue;
    }

    if (q.length >= 8 && !CONTINUATION_RE.test(q) && BROAD_TOPIC_RE.test(q)) {
      title = q.slice(0, 36);
      activeEntities = new Set();
    }
  }

  return title || fallback;
}
