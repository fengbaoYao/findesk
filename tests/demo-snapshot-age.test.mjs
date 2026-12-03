import test from "node:test";
import assert from "node:assert/strict";
import {
  demoSnapshotDaysAgo,
  formatDemoSnapshotAge,
  formatDemoSnapshotShortAge,
} from "../lib/findesk-v3.ts";

test("demoSnapshotDaysAgo computes exact Shanghai calendar day delta", () => {
  const nov28 = new Date("2026-11-28T19:20:00+08:00");
  assert.equal(demoSnapshotDaysAgo("2026-11-26", nov28), 2);
  assert.equal(demoSnapshotDaysAgo("2026-11-28", nov28), 0);
  assert.equal(formatDemoSnapshotAge("zh", "2026-11-26", nov28), "距今 2 天");
  assert.equal(formatDemoSnapshotAge("en", "2026-11-26", nov28), "2 days ago");
  assert.equal(formatDemoSnapshotShortAge("zh", "2026-11-26", nov28), "2 天前");
  assert.equal(formatDemoSnapshotShortAge("en", "2026-11-26", nov28), "2d ago");
});
