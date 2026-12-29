import { z } from "zod";
import {
  type Decision,
  type Rect,
  type Project,
  copy,
  validRect,
  verify,
  done,
} from "./core.ts";
import { type Batch, type FrozenRow, type Concern, metrics } from "./flow.ts";

export type Amendment = {
  action: "change" | "add" | "remove";
  index: number;
  c?: string;
  bb?: Rect;
};
export type Verdict = {
  choice: "keep" | "accept" | "manual";
  patch?: Amendment;
  at: string;
};
const bb = z.tuple([z.number(), z.number(), z.number(), z.number()]);
const base = z.object({ id: z.uuid(), sequence: z.number().int().positive() });
export const judgeRequest = base.extend({
  op: z.literal("judge"),
  i: z.number().int().min(0),
  k: z.number().int().min(-1),
  choice: z.enum(["keep", "accept", "manual"]),
  patch: z
    .object({
      action: z.enum(["change", "add", "remove"]),
      index: z.number().int().min(0),
      c: z.string().max(100).optional(),
      bb: bb.optional(),
    })
    .optional(),
});
export const archiveRequest = base.extend({
  op: z.literal("archive"),
  confirm: z.literal(true),
});
export function suggested(q: Concern): Amendment | undefined {
  if (q.action === "check") return;
  return { action: q.action, index: q.index, c: q.c, bb: q.bb };
}
export function choices(row: FrozenRow) {
  return row.judgments ?? {};
}
export function resolveItems(row: FrozenRow, except?: number): Decision[] {
  const list = copy(row.items),
    touched = new Set<number>();
  for (const [key, v] of Object.entries(choices(row))) {
    if (Number(key) === except || !v.patch) continue;
    const a = v.patch;
    if (a.action === "add") {
      if (a.index !== 0 || !a.c || !a.bb) throw Error("新增需要选择类别并画框");
      list.push({
        c: a.c,
        bb: copy(a.bb),
        act: "change",
        memo: "",
        origin: "new",
        ref: -1,
      });
    } else {
      const b = list[a.index - 1];
      if (
        !row.items[a.index - 1] ||
        !b ||
        row.items[a.index - 1].act === "remove"
      )
        throw Error("目标框不可用");
      if (touched.has(a.index))
        throw Error("其他疑问已修改该框，请先回看该项决定");
      touched.add(a.index);
      if (a.action === "remove") b.act = "remove";
      else {
        if (!a.c && !a.bb) throw Error("请输入修订内容");
        if (a.c) b.c = a.c;
        if (a.bb) b.bb = copy(a.bb);
        b.act = "change";
      }
    }
  }
  return list;
}
function canonical(row: FrozenRow, frame: Project["frames"][number]) {
  const items = resolveItems(row);
  items.forEach((item, k) => {
    const original = frame.original[k];
    if (original && item.act === "remove") {
      item.bb = copy(original.bb);
      item.c = original.c;
    }
  });
  return items;
}
export function judge(b: Batch, p: Project, cmd: z.infer<typeof judgeRequest>) {
  if (b.final || metrics(b).left) throw Error("本轮尚未复核完毕或已归档");
  const row = b.rows.find((t) => t.i === cmd.i),
    questions = row?.audit?.concerns;
  if (
    !row ||
    !questions ||
    (questions.length ? !questions[cmd.k] : cmd.k !== -1)
  )
    throw Error("终审目标不存在");
  let patch = cmd.patch;
  if (cmd.choice === "accept") {
    const q = questions[cmd.k];
    if (!q || q.action === "check") throw Error("只有核查提示，无法直接采纳");
    patch = suggested(q);
  } else if (cmd.choice === "keep") patch = undefined;
  else if (!patch) throw Error("手动修订内容为空");
  const f = p.frames[row.i];
  if (
    (patch?.bb && !validRect(patch.bb, f.w, f.h)) ||
    (patch?.c !== undefined && !p.classes.includes(patch.c))
  )
    throw Error("终审类别或框位无效");
  const next = {
    ...row.judgments,
    [cmd.k]: { choice: cmd.choice, patch, at: new Date().toISOString() },
  };
  const items = canonical({ ...row, judgments: next }, f);
  if (items.length > 3000) throw Error("框数超出上限");
  verify({ ...f, state: { ...f.state, items } }, p.classes);
  row.judgments = next;
  (row.trail ??= []).push({ k: cmd.k, ...next[cmd.k] });
}
export function archive(b: Batch, p: Project) {
  if (b.final || metrics(b).left) throw Error("本轮未完成或已归档");
  if (b.rows.some((r) => r.audit!.concerns!.some((_, k) => !r.judgments?.[k])))
    throw Error("请先完成全部疑问的终审");
  const result = b.rows.map((row) => {
    const f = p.frames[row.i],
      items = canonical(row, f);
    if (!done(f)) throw Error("首轮状态已变化");
    verify({ ...f, state: { ...f.state, items } }, p.classes);
    return { i: row.i, name: f.name, items };
  });
  b.final = { at: new Date().toISOString(), rows: result };
}
