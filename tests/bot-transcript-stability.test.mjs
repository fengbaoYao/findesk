import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isTranscriptNearBottom, scrollTranscriptToBottom } from "../lib/bot-transcript-scroll.ts";

const pane = readFileSync(new URL("../components/personal-agent/conversation-pane.tsx", import.meta.url), "utf8");

test("transcript updates do not force readers away from their current position", () => {
  const start = pane.indexOf("const scheduleScrollToBottom = useCallback(() => {");
  assert.notEqual(start, -1, "transcript scroll callback exists");
  const end = pane.indexOf("waitingTask?.id,\n  ]);", start);
  assert.notEqual(end, -1, "transcript scroll effect dependencies exist");
  const effect = pane.slice(start, end);
  assert.match(effect, /scrollTranscriptToBottom\(el, shouldFollowTranscriptRef\.current\)/, "scrolling is gated by whether the reader is following the bottom");
  assert.doesNotMatch(effect, /el\.scrollTop\s*=\s*el\.scrollHeight/, "unconditional bottom jumps are removed");
  assert.match(pane, /onWheel=\{\(e\) => \{[\s\S]*shouldFollowTranscriptRef\.current = false;/, "upward wheel immediately releases follow lock");
  assert.match(pane, /onScroll=\{\(event\) => \{[\s\S]*shouldFollowTranscriptRef\.current = nearBottom;/, "manual scrolling updates the follow state");
});

test("reader stays at their current position during stream updates", () => {
  const transcript = { scrollTop: 180, scrollHeight: 1200, clientHeight: 600 };
  assert.equal(isTranscriptNearBottom(transcript), false);
  assert.equal(scrollTranscriptToBottom(transcript, false), false);
  assert.equal(transcript.scrollTop, 180);
});

test("a reader already at the bottom continues following new messages", () => {
  const transcript = { scrollTop: 530, scrollHeight: 1200, clientHeight: 600 };
  assert.equal(isTranscriptNearBottom(transcript), true);
  assert.equal(scrollTranscriptToBottom(transcript, true), true);
  assert.equal(transcript.scrollTop, 1200);
});
