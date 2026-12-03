import assert from "node:assert/strict";
import test from "node:test";
import { demoNotebookApi, DEMO_QUESTION } from "../app/v4/notebook/demo-fixture.ts";
import { buildPublicExamples } from "../lib/public-notebook-examples.ts";

const signal = new AbortController().signal;

async function ask(query, source_ids = ["annual"]) {
  let message;
  await demoNotebookApi.stream("tencent", { query, source_ids, request_id: crypto.randomUUID() }, (event) => {
    if (event.type === "done") message = event.message;
  }, signal);
  assert.ok(message);
  return message;
}

test("demo answers only use samples that cover the company, metric and period", async () => {
  const data = new Map();
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) },
  });
  try {
    const unsupported = await Promise.all([
      ask("阿里巴巴 2024 年度收入是多少？"),
      ask("腾讯 2024 年第一季度收入是多少？"),
      ask("腾讯 2023 年度收入是多少？"),
    ]);
    for (const message of unsupported) {
      assert.deepEqual(message.citations, []);
      assert.match(message.content, /演示资料仅覆盖腾讯 2024 年/);
      assert.doesNotMatch(message.content, /6,603/);
    }

    const annual = await ask(DEMO_QUESTION);
    assert.match(annual.content, /人民币 6,603 亿元/);
    assert.match(annual.content, /已选来源未覆盖.*第三季度/);
    assert.deepEqual(annual.citations.map(({ source_id }) => source_id), ["annual"]);

    const { candidates } = await demoNotebookApi.search("tencent", DEMO_QUESTION, "deep", signal);
    await demoNotebookApi.importSources("tencent", candidates, signal);
    const quarters = await ask("腾讯 2024 年第二季度和第三季度收入是多少？", ["q2", "q3"]);
    assert.match(quarters.content, /人民币 1,611 亿元/);
    assert.match(quarters.content, /人民币 1,672 亿元/);
    assert.doesNotMatch(quarters.content, /全年与单季/);
    assert.deepEqual(quarters.citations.map(({ source_id }) => source_id).sort(), ["q2", "q3"]);
  } finally {
    if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
    else delete globalThis.localStorage;
  }
});

test("buildPublicExamples adapts to arbitrary non-Tencent sources as well as Tencent 2024", () => {
  assert.deepEqual(buildPublicExamples([], false), []);
  assert.equal(buildPublicExamples([], true, DEMO_QUESTION)[0]?.query, DEMO_QUESTION);

  const tencent2024 = [
    { id: "1", title: "腾讯 2024 年第二季度业绩" },
    { id: "2", title: "腾讯 2024 年第三季度业绩" },
    { id: "3", title: "腾讯 2024 年第四季度及全年业绩" },
  ];
  assert.deepEqual(
    buildPublicExamples(tencent2024, false).map((item) => item.label),
    ["查全年营收", "算季度环比", "看业务表现"],
  );

  const mixed = [...tencent2024, { id: "4", title: "腾讯 2025 年营收增长14%" }];
  assert.equal(buildPublicExamples(mixed, false).at(-1)?.label, "跨资料对比");

  const singleCustom = [{ id: "5", title: "宁德时代 2025 年半年报摘要" }];
  const singleExamples = buildPublicExamples(singleCustom, false);
  assert.equal(singleExamples.length, 2);
  assert.match(singleExamples[0].query, /宁德时代/);

  const multiCustom = [
    { id: "5", title: "宁德时代 2025 年半年报摘要" },
    { id: "6", title: "比亚迪 2025 年半年报摘要" },
  ];
  const multiExamples = buildPublicExamples(multiCustom, false);
  assert.equal(multiExamples.length, 3);
  assert.match(multiExamples[0].query, /2 份资料/);
});
