import test from "node:test";
import assert from "node:assert/strict";
import { initial, type Frame } from "../core.ts";
import { mismatch, members, timeline, type Batch } from "../flow.ts";
const frames = ["train", "test", "train"].map(
  (split, i) =>
    ({
      name: "sample" + i,
      split,
      original: [],
      state: { ...initial([]), whole: true },
      rev: 1,
    }) as unknown as Frame,
);
const b: Batch = {
  id: "a",
  scope: "train",
  sequence: 1,
  created: "",
  roundIds: [],
  rows: [0, 2].map((i) => ({ i, rev: 1, items: [] })),
};
test("划分隔离、人工完成不自动结束专项、快照失效", () => {
  assert.deepEqual(members(frames, "test"), [1]);
  assert.equal(timeline(frames, "train", undefined, [])[2].flag, "waiting");
  assert.equal(timeline(frames, "train", b, [])[2].flag, "done");
  const newer = structuredClone(frames);
  newer[1].rev++;
  assert.ok(!mismatch(b, newer));
  newer[0].rev++;
  assert.equal(timeline(newer, "train", b, [])[2].flag, "error");
});

import { parseReview, modelURL } from "../flow-ai.ts";
import { isStale } from "../flow.ts";
test("快照后补建的专项使原流程过期", () =>
  assert.ok(
    isStale(b, frames, [
      { id: "r", scope: "train", name: "", open: false, total: 1, checked: 1 },
    ]),
  ));
test("本机范围、错误索引、越界、缺失字段不能交给终审", () => {
  const cfg = {
    url: "https://example.org/v1",
    model: "mock",
    scale: "unit" as const,
    rules: "",
  };
  assert.throws(() => modelURL(cfg, true));
  assert.equal(
    modelURL({ ...cfg, url: "http://127.0.0.1:8000/v1" }, true).hostname,
    "127.0.0.1",
  );
  const issue = {
    type: "框位",
    index: 2,
    action: "change",
    reason: "合成",
    risk: "low",
    bb: [0, 0, 0.5, 0.5],
  };
  const parse = (q: unknown) =>
    parseReview(
      { issues: [q] },
      { ...frames[0], w: 200, h: 100 },
      ["擦伤"],
      cfg,
      [2],
    );
  assert.deepEqual(parse(issue)[0].bb, [0, 0, 100, 50]);
  for (const q of [
    { index: 1 },
    { index: 0 },
    { c: "未知" },
    { bb: [0, 0, 1.1, 1] },
    { action: "add" },
    { reason: "" },
  ])
    assert.throws(() => parse({ ...issue, ...q }));
});
