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
