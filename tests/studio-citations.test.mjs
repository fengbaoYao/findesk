import assert from "node:assert/strict";
import test from "node:test";
import {
  getSharedSingleCitation,
  normalizeCitationNumbers,
  normalizeStudioInlineCitations,
} from "../lib/studio-citations.ts";

test("normalizeStudioInlineCitations deduplicates repeated adjacent markers", () => {
  assert.equal(normalizeStudioInlineCitations("当前PE处于历史低位[8][8][8][8][8][8]。"), "当前PE处于历史低位[8]。");
  assert.equal(normalizeStudioInlineCitations("估值分位[8] [8] 处于低位"), "估值分位[8] 处于低位");
  assert.equal(normalizeStudioInlineCitations("参考研报[8, 8]与[8、8]"), "参考研报[8]与[8]");
});

test("normalizeStudioInlineCitations sorts mixed clusters ascending and keeps Markdown links", () => {
  assert.equal(
    normalizeStudioInlineCitations("盈利承压[5][2][5]，详见[1](https://example.com)与[5, 2, 5][1]"),
    "盈利承压[2][5]，详见[1](https://example.com)与[1][2][5]",
  );
  assert.equal(
    normalizeStudioInlineCitations("估值处于低位[8]；股息率1.55%[8]"),
    "估值处于低位[8]；股息率1.55%[8]",
  );
});

test("normalizeCitationNumbers filters invalid entries and returns ascending unique integers", () => {
  assert.deepEqual(normalizeCitationNumbers([5, 2, 5, null, undefined, 0, -1, 1]), [1, 2, 5]);
  assert.deepEqual(normalizeCitationNumbers(undefined), []);
});

test("getSharedSingleCitation hoists only when 2+ items share one exact citation", () => {
  assert.equal(getSharedSingleCitation([8, 8, 8, 8, 8, 8]), 8);
  assert.equal(getSharedSingleCitation([8]), null);
  assert.equal(getSharedSingleCitation([8, 2, 8]), null);
  assert.equal(getSharedSingleCitation([8, null]), null);
  assert.equal(getSharedSingleCitation([]), null);
});
