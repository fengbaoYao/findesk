import assert from "node:assert/strict";
import test from "node:test";
import { deriveSessionTitle } from "../lib/chat-bot/session-title.ts";

test("single turn keeps first question as session title", () => {
  const title = deriveSessionTitle([{ question: "腾讯控股（00700.HK）最新股价、市盈率和技术面怎么样？" }]);
  assert.equal(title, "腾讯控股（00700.HK）最新股价、市盈率和技术面怎么样？");
});

test("switching from Tencent to Moutai vs Wuliangye updates session title", () => {
  const title = deriveSessionTitle([
    { question: "腾讯现在估值怎么样？", targets: [{ code: "00700.HK", name: "腾讯控股" }] },
    { question: "对比贵州茅台和五粮液的估值与毛利率差异", targets: [{ code: "sh600519", name: "贵州茅台" }, { code: "sz000858", name: "五粮液" }] },
  ]);
  assert.equal(title, "对比贵州茅台和五粮液的估值与毛利率差异");
});

test("follow-up question with pronoun or same entity preserves active title", () => {
  const title = deriveSessionTitle([
    { question: "对比贵州茅台和五粮液最新财报表现" },
    { question: "那它们的渠道库存和分红率怎么看？" },
  ]);
  assert.equal(title, "对比贵州茅台和五粮液最新财报表现");
});

test("switching to standalone macro/sector topic updates session title", () => {
  const title = deriveSessionTitle([
    { question: "腾讯Q3有哪些主要风险？", targets: [{ code: "00700.HK", name: "腾讯控股" }] },
    { question: "今天A股和港股有哪些领涨板块与宏观催化？" },
  ]);
  assert.equal(title, "今天A股和港股有哪些领涨板块与宏观催化？");
});

test("switching across symbols tracked only via turn.symbol updates session title", () => {
  const title = deriveSessionTitle([
    { question: "宁德时代基本面怎么样", symbol: "sz300750" },
    { question: "看看苹果最近财报和估值", symbol: "US.AAPL" },
  ]);
  assert.equal(title, "看看苹果最近财报和估值");
});
