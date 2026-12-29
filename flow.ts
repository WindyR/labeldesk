import { done, type Frame, type Decision } from "./core.ts";
export type FrozenRow = { i: number; rev: number; items: Decision[] };
export type Batch = {
  id: string;
  scope: string;
  created: string;
  rows: FrozenRow[];
  roundIds: string[];
  sequence: number;
  closed?: string;
};
export type PassInfo = {
  id: string;
  name: string;
  scope: string;
  checked: number;
  total: number;
  open: boolean;
};
export type Ledger = { runs: Batch[]; passes: PassInfo[] };
export type Flag = "done" | "active" | "waiting" | "pending" | "error";
export type Step = { label: string; note: string; flag: Flag };
export function members(frames: Frame[], scope: string) {
  return frames.flatMap((f, i) => (f.split === scope ? [i] : []));
}
export function mismatch(b: Batch, frames: Frame[]) {
  const ids = members(frames, b.scope);
  return (
    ids.length !== b.rows.length ||
    b.rows.some((row, n) => ids[n] !== row.i || frames[row.i]?.rev !== row.rev)
  );
}
export function timeline(
  frames: Frame[],
  scope: string,
  b: Batch | undefined,
  passes: PassInfo[],
  inRound = false,
): Step[] {
  const list = members(frames, scope).map((i) => frames[i]);
  const n = list.length,
    imported = list.filter(
      (f) => f.archive || f.original.length || f.state.ai || done(f),
    ).length;
  const reviewed = list.filter(done).length,
    ok = reviewed === n && !!n;
  const wasImported = list.some((f) => f.original.length || f.archive);
  const fresh = b && !mismatch(b, frames);
  const open = passes.some((p) => p.open);
  const pending = "pending";
  const steps: Step[] = [
    {
      label: wasImported ? "已有标注" : "AI 初标",
      note: imported + "/" + n,
      flag: imported === n ? "done" : "active",
    },
    {
      label: "人工审核",
      note: reviewed + "/" + n,
      flag: ok ? "done" : reviewed || imported === n ? "active" : pending,
    },
    {
      label: "专项复核",
      note:
        b && !fresh
          ? "标注已变"
          : fresh
            ? "已结束"
            : open || inRound
              ? "进行中"
              : ok
                ? "待结束"
                : "待审核",
      flag:
        b && !fresh
          ? "error"
          : fresh
            ? "done"
            : inRound || open
              ? "active"
              : ok
                ? "waiting"
                : pending,
    },
    {
      label: "AI 复核",
      note: fresh ? "待启动" : "未开始",
      flag: fresh ? "waiting" : pending,
    },
    { label: "人工终审", note: "未开始", flag: pending },
    { label: "完成", note: "未归档", flag: pending },
  ];
  return steps;
}
