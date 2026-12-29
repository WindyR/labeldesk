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

import { archive, judge } from "../flow-final.ts";
import type { Project } from "../core.ts";

test("无疑问也需手动归档，抽查修订保留历史并与原标注隔离", () => {
  const batch = structuredClone(b);
  const p = {
    frames: frames.map((f) => ({ ...f, w: 100, h: 100 })),
    classes: ["擦伤"],
  } as unknown as Project;
  const prior = structuredClone(p.frames);
  assert.throws(() => archive(batch, p));
  for (const row of batch.rows) row.audit = { concerns: [] };
  assert.equal(timeline(p.frames, "train", batch, [])[5].flag, "waiting");
  const cmd = {
    id: batch.id,
    sequence: 1,
    op: "judge" as const,
    i: 0,
    k: -1,
    choice: "manual" as const,
  };
  assert.throws(() =>
    judge(batch, p, {
      ...cmd,
      patch: { action: "add", index: 0, c: "擦伤", bb: [0, 0, 110, 100] },
    }),
  );
  assert.equal(batch.rows[0].trail?.length ?? 0, 0);
  judge(batch, p, { ...cmd, choice: "keep" });
  judge(batch, p, {
    ...cmd,
    patch: { action: "add", index: 0, c: "擦伤", bb: [0, 0, 80, 90] },
  });
  assert.equal(batch.rows[0].trail?.length, 2);
  archive(batch, p);
  assert.equal(batch.final?.rows[0].items.length, 1);
  assert.deepEqual(p.frames, prior);
  assert.throws(() => judge(batch, p, { ...cmd, choice: "keep" }));
  assert.throws(() => archive(batch, p));
});
