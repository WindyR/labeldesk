import test from "node:test";
import assert from "node:assert/strict";
import { initial, type Frame } from "../core.ts";
import { summary, targets, nextTarget, type Entry } from "../round.ts";

test("按框求并集，覆盖改入、改出、撤框与新增，同一框只计一次", () => {
  const original = ["擦伤", "擦伤", "裂纹", "擦伤", "裂纹"].map((c) => ({
    c,
    bb: [1, 1, 8, 8] as [number, number, number, number],
  }));
  const state = initial(original);
  state.whole = true;
  state.items.forEach((b) => (b.act = "keep"));
  state.items[1].act = "remove";
  Object.assign(state.items[2], { act: "change", c: "擦伤" });
  Object.assign(state.items[3], { act: "change", c: "裂纹" });
  state.items.push({
    ...state.items[0],
    origin: "new",
    ref: -1,
    act: "change",
  });
  const f = { original, state } as Frame;
  assert.deepEqual(targets(f, "擦伤", "original"), [0, 1, 3]);
  assert.deepEqual(targets(f, "擦伤", "current"), [0, 2, 5]);
  assert.deepEqual(targets(f, "擦伤", "both"), [0, 1, 2, 3, 5]);
  state.whole = false;
  assert.deepEqual(targets(f, "擦伤", "both"), []);
  state.whole = true;
  state.draft = { ...original[0], target: 0 };
  assert.deepEqual(targets(f, "擦伤", "both"), []);
});
test("先核本图剩余框，再找跳过的图，末框停留，部分完成不计整组", () => {
  const rows: Entry[] = [
    { i: 5, ks: [0], rev: 1, marks: {} },
    { i: 2, ks: [1, 4], rev: 2, marks: {} },
  ];
  const mark = { rev: 2, at: "2026-12-28", edited: false };
  rows[1].marks[4] = mark;
  assert.deepEqual(nextTarget(rows, 2, 4), [2, 1]);
  assert.equal(summary(rows).count, 0);
  rows[1].marks[1] = { ...mark, edited: true };
  assert.deepEqual(nextTarget(rows, 2, 1), [5, 0]);
  assert.equal(summary(rows).changed, 1);
  rows[0].marks[0] = mark;
  assert.equal(nextTarget(rows, 5, 0), undefined);
  assert.deepEqual(summary(rows), {
    count: 2,
    changed: 1,
    clean: 1,
    left: 0,
    boxes: 3,
    checked: 3,
  });
});
