import { z } from "zod";
z.config({ jitless: true });
export const hash = z.string().regex(/^[a-f0-9]{64}$/);
const label = z.string().trim().min(1).max(100);
const text = z.string().max(8000);
const bb = z.tuple([z.number(), z.number(), z.number(), z.number()]);
export const box = z.object({ c: label, bb });
export const suggestion = box.extend({
  reason: z.string().min(1).max(1200),
  risk: z.enum(["high", "medium", "low"]),
});
export const output = z.object({
  objects: z.array(suggestion).max(300),
  issues: z
    .array(
      z.object({
        index: z.number().int().nonnegative(),
        reason: z.string().min(1).max(1200),
        risk: z.enum(["high", "medium", "low"]),
      }),
    )
    .max(300),
});
export const prediction = output.extend({
  model: label,
  provider: z.string().max(512).optional(),
  at: z.string().max(50),
  mode: z.enum(["detect", "review"]),
  prompt: text,
  scale: z.enum(["pixel", "1000", "unit"]),
});
const status = z.enum(["todo", "keep", "change", "remove", "unsure"]);
export const decision = box.extend({
  act: status,
  memo: text,
  origin: z.enum(["original", "new", "ai"]),
  ref: z.number().int().min(-1),
});
export const review = z.object({
  items: z.array(decision).max(3000),
  memo: text,
  whole: z.boolean(),
  draft: box.extend({ target: z.number().int().min(-1) }).nullable(),
  ai: prediction.nullable(),
});
const dimension = z.number().int().positive().max(100000);
const image = z.object({
  hash,
  name: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^/\\:*?"<>|\x00-\x1f]+$/),
});
const archive = z.object({
  manifest: z.string().max(100),
  cells: z
    .array(
      z.object({
        key: label,
        detail: z.array(text).max(20),
        notes: z.array(text).max(100),
        fresh: text,
        tags: z.array(text).max(50),
      }),
    )
    .max(2000),
  context: z.array(text).max(25),
  extras: z.array(text).max(100),
  observations: z.array(text).max(300),
});
export const frame = z.object({
  archive: archive.optional(),
  name: z
    .string()
    .min(1)
    .max(400)
    .regex(/^[^/\\:*?"<>|\x00-\x1f]+$/),
  w: dimension,
  h: dimension,
  images: z.array(image).min(1).max(6),
  regions: z.array(bb).max(300).optional(),
  original: z.array(box).max(2000),
  state: review,
  tags: z.array(z.string().max(240)).max(150),
  notes: text,
  split: z.string().max(30),
  priority: z.number().int().min(1).max(3).nullable(),
  rev: z.number().int().nonnegative(),
});
const distinct = (a: string[]) => new Set(a).size === a.length;
export const project = z.object({
  name: label,
  classes: z.array(label).min(1).max(300).refine(distinct),
  views: z.array(label).min(1).max(6).refine(distinct),
  frames: z.array(frame).min(1).max(30000),
  rules: text,
});
export const profile = z.object({
  model: label,
  url: z.string().max(512),
  scale: z.enum(["pixel", "1000", "unit"]),
});
export const cursor = z.object({
  i: z.number().int().nonnegative(),
  k: z.number().int().nonnegative(),
  filter: z.string().max(30),
  search: z.string().max(200),
  split: z.string().max(30),
  kind: z.string().max(100),
  view: bb.nullable(),
  blind: z.boolean(),
  hidden: z.boolean(),
});
export type Cursor = z.infer<typeof cursor>;
export type Frame = z.infer<typeof frame>;
export type Project = z.infer<typeof project>;
export type State = z.infer<typeof review>;
export type Decision = z.infer<typeof decision>;
export type Box = z.infer<typeof box>;
export type Rect = Box["bb"];
export type AI = z.infer<typeof prediction>;
export type Profile = z.infer<typeof profile>;
export const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
export const initial = (original: Box[]): State => ({
  items: original.map((b, ref) => ({
    ...b,
    ref,
    act: "todo",
    origin: "original",
    memo: "",
  })),
  memo: "",
  draft: null,
  whole: false,
  ai: null,
});
export function validRect([x, y, r, b]: Rect, w: number, h: number) {
  return x >= 0 && y >= 0 && r > x && b > y && r <= w && b <= h;
}
export function verify(f: Frame, classes: string[]) {
  const { items, draft, ai } = f.state;
  if (
    f.archive &&
    (f.archive.cells.length !== f.original.length ||
      f.archive.cells.some((v, i) => v.key !== f.name + "#" + i) ||
      f.archive.observations.length !== (f.regions?.length ?? 0))
  )
    throw Error("历史初筛与原框或观察区不匹配");
  if (f.regions?.some((b) => !validRect(b, f.w, f.h)))
    throw Error("观察区越界");
  if (items.length < f.original.length) throw Error("原框缺失");
  for (const b of [
    ...f.original,
    ...items,
    ...(draft ? [draft] : []),
    ...(ai?.objects || []),
  ]) {
    if (!validRect(b.bb, f.w, f.h) || !classes.includes(b.c))
      throw Error("框坐标或类别不合法 · " + f.name);
  }
  items.forEach((b, i) => {
    const src = f.original[i];
    if (src) {
      if (
        b.origin !== "original" ||
        b.ref !== i ||
        (b.act !== "change" &&
          (b.c !== src.c || b.bb.some((n, j) => n !== src.bb[j])))
      )
        throw Error("原框绑定不符");
    } else if (b.origin === "original") throw Error("来源错误");
  });
  if (draft && draft.target >= items.length) throw Error("草稿目标不存在");
  if (ai?.issues.some((s) => s.index > items.length))
    throw Error("模型引用不存在的原框");
}
export const settled = (b: Decision) =>
  ["keep", "change", "remove"].includes(b.act);
export const done = (f: Frame) =>
  f.state.whole && !f.state.draft && f.state.items.every(settled);
export function overlap(a: Rect, b: Rect) {
  const area = (r: Rect) => (r[2] - r[0]) * (r[3] - r[1]);
  const s =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  return s / (area(a) + area(b) - s);
}
export function risk(f: Frame) {
  const flags = new Set(f.tags);
  let level = f.priority ?? 3;
  function flag(t: string, n: number) {
    flags.add(t);
    level = Math.min(level, n);
  }
  const ai = f.state.ai;
  if (f.state.items.some((x) => x.act === "unsure")) flag("人工存疑", 1);
  for (const issue of ai?.issues || [])
    flag(
      "模型疑点",
      issue.risk === "high" ? 1 : issue.risk === "medium" ? 2 : 3,
    );
  for (const a of ai?.objects || []) {
    let score = 0,
      match: Box | undefined;
    for (const b of f.original) {
      const s = overlap(a.bb, b.bb);
      if (s > score) {
        score = s;
        match = b;
      }
    }
    if (!match || score < 0.15)
      flag(
        f.original.length ? "疑似漏标" : "待核预标",
        f.original.length || a.risk === "high" ? 1 : 2,
      );
    else if (match.c !== a.c) flag("类别冲突", 1);
    else if (score < 0.6) flag("边界复看", 2);
    if (a.risk === "high") flag("高风险提示", 1);
    else if (a.risk === "medium") flag("模型提示", 2);
  }
  f.original.forEach(({ bb }, i) => {
    const [x, y, r, b] = bb;
    if (x <= 1 || y <= 1 || r >= f.w - 1 || b >= f.h - 1) flag("贴边", 2);
    if (Math.min(r - x, b - y) < 6) flag("微小框", 2);
    for (let j = 0; j < i; j++)
      if (overlap(f.original[j].bb, bb) > 0.8) {
        flag("疑似重复", 1);
        break;
      }
  });
  return { level, tags: [...flags] };
}
