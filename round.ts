import { done, type Frame } from "./core.ts";
export type Scope = "both" | "current" | "original";
export const scopes = {
  both: "原始及审核后类别",
  current: "审核后类别",
  original: "原始类别",
} as const;
export type Hit = { i: number; ks: number[]; rev: number };
export type Entry = Hit & {
  added?: boolean;
  snapshot?: { rev: number; items: Frame["state"]["items"] };
  marks: Record<number, { rev: number; at: string; edited: boolean }>;
};
export type Round = {
  id: string;
  kind: string;
  split: string;
  scope: Scope;
  context: string;
  created: string;
  version: number;
  rows: Entry[];
  at: [number, number];
};
export function targets(f: Frame, kind: string, scope: Scope) {
  if (!kind || !done(f)) return [];
  return f.state.items.flatMap((item, k) => {
    const original = f.original[k]?.c === kind;
    const active = item.act !== "remove" && item.c === kind;
    return (scope !== "current" && original) || (scope !== "original" && active)
      ? [k]
      : [];
  });
}
export const finished = (row: Entry) => row.ks.every((k) => !!row.marks[k]);
export const modified = (row: Entry) =>
  !!row.added || row.ks.some((k) => row.marks[k]?.edited);
export function summary(rows: Entry[]) {
  const count = rows.filter(finished).length;
  const changed = rows.filter((r) => finished(r) && modified(r)).length;
  return {
    count,
    changed,
    clean: count - changed,
    left: rows.length - count,
    boxes: rows.reduce((n, r) => n + r.ks.length, 0),
    checked: rows.reduce((n, r) => n + Object.keys(r.marks).length, 0),
  };
}
// Entries keep indices from the original project. An addition is appended and a removal is a tombstone.
export function nextTarget(
  rows: Entry[],
  i: number,
  k: number,
  same = true,
): [number, number] | undefined {
  const a = rows.findIndex((r) => r.i === i);
  if (a < 0) return;
  const row = rows[a];
  if (same) {
    const next =
      row.ks.find((n) => n > k && !row.marks[n]) ??
      row.ks.find((n) => !row.marks[n]);
    if (next !== undefined) return [i, next];
  }
  for (let d = 1; d < rows.length; d++) {
    const r = rows[(a + d) % rows.length],
      key = r.ks.find((n) => !r.marks[n]);
    if (key !== undefined) return [r.i, key];
  }
}
