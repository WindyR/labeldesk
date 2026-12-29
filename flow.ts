import type { Verdict } from "./flow-final.ts";
import { done, type AI, type Rect, type Frame, type Decision } from "./core.ts";
export type FrozenRow = {
  i: number;
  rev: number;
  items: Decision[];
  audit?: AuditResult;
  judgments?: Record<number, Verdict>;
  trail?: (Verdict & { k: number })[];
};
export type Batch = {
  id: string;
  scope: string;
  created: string;
  rows: FrozenRow[];
  roundIds: string[];
  sequence: number;
  closed?: string;
  config?: ModelSpec;
  final?: {
    at: string;
    rows: { i: number; name: string; items: Decision[] }[];
  };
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
export function isStale(b: Batch, frames: Frame[], passes: PassInfo[]) {
  const current = passes.filter((r) => r.scope === b.scope);
  return (
    mismatch(b, frames) ||
    current.length !== b.roundIds.length ||
    current.some((p) => p.open || !b.roundIds.includes(p.id))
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
  const fresh = b && !isStale(b, frames, passes);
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
  if (b && fresh) {
    const m = metrics(b);
    steps[3] = {
      label: "AI 复核",
      note: m.failed ? m.failed + " 失败" : m.ok + "/" + m.total,
      flag: m.left === 0 ? "done" : m.failed ? "error" : "waiting",
    };
    if (!m.left) {
      const stats = completion(b);
      steps[4] = {
        label: "人工终审",
        note: m.issues ? stats.done + "/" + m.issues : "无疑问",
        flag: b.final || !stats.remaining ? "done" : "active",
      };
      steps[5] = {
        label: "完成",
        note: b.final ? "已归档" : stats.remaining ? "未归档" : "待确认",
        flag: b.final ? "done" : stats.remaining ? "pending" : "waiting",
      };
    }
  }
  return steps;
}
export type Concern = {
  type: "类别" | "漏标" | "误标" | "框位" | "重复" | "一致性" | "其他";
  index: number;
  risk: "high" | "medium" | "low";
  reason: string;
  action: "check" | "change" | "remove" | "add";
  c?: string;
  bb?: Rect;
};
export type ModelSpec = {
  url: string;
  model: string;
  rules: string;
  scale: "unit" | "pixel" | "1000";
};
export type AuditResult = {
  blind?: AI;
  concerns?: Concern[];
  stamp?: string;
  error?: string;
};
export function metrics(b: Batch) {
  const ok = b.rows.filter((r) => r.audit?.concerns);
  const failed = b.rows.filter((r) => r.audit?.error);
  const questions = ok.filter((r) => r.audit!.concerns!.length);
  const left = b.rows.length - ok.length;
  return {
    ok: ok.length,
    failed: failed.length,
    flagged: questions.length,
    clear: ok.length - questions.length,
    total: b.rows.length,
    left,
    issues: questions.reduce((n, r) => n + r.audit!.concerns!.length, 0),
    calls: b.rows.reduce(
      (n, r) => n + (r.audit?.concerns ? 0 : r.audit?.blind ? 1 : 2),
      0,
    ),
  };
}

export function completion(batch: Batch) {
  let done = 0,
    remaining = 0,
    sampled = 0,
    accepted = 0,
    kept = 0,
    manual = 0;
  for (const row of batch.rows) {
    if (row.judgments?.[-1]) sampled++;
    row.audit?.concerns?.forEach((q, k) => {
      const result = row.judgments?.[k];
      if (!result) {
        remaining++;
        return;
      }
      done++;
      if (result.choice === "accept") accepted++;
      else if (result.choice === "keep") kept++;
      else manual++;
    });
  }
  return { done, remaining, sampled, accepted, kept, manual };
}
