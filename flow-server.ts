import { judgeRequest, archiveRequest, judge, archive } from "./flow-final.ts";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { done, type Project } from "./core.ts";
import { summary, type Round } from "./round.ts";
import { roundFile } from "./round-store.mjs";
import { stepRequest, auditOne } from "./flow-ai.ts";
import { members, isStale, type Batch, type Ledger } from "./flow.ts";

export const command = z.discriminatedUnion("op", [
  judgeRequest,
  archiveRequest,
  stepRequest,
  z.object({
    op: z.literal("close"),
    scope: z.string().max(30),
    revs: z.array(z.number().int().nonnegative()),
    prior: z.uuid().nullable(),
  }),
  z.object({
    op: z.literal("reopen"),
    id: z.uuid(),
    sequence: z.number().int().nonnegative(),
  }),
]);
const locks = new Set<string>();
export function fail(message: string, status = 409): never {
  throw Object.assign(Error(message), { status });
}
function directory(pid: string) {
  const root =
    process.env.DESK_TEST === "1"
      ? ".temp/qa-" + Number(process.env.DESK_PORT)
      : "pipeline-data";
  return resolve(root, "workflow", pid);
}
function passes(pid: string, p: Project) {
  const f = roundFile(pid);
  const rounds: Round[] = existsSync(f)
    ? JSON.parse(readFileSync(f, "utf8"))
    : [];
  return [...new Set(p.frames.map((f) => f.split))].flatMap((scope) =>
    rounds.flatMap((r) => {
      const rows = r.rows.filter((row) => p.frames[row.i]?.split === scope);
      if (!rows.length) return [];
      const s = summary(rows);
      return [
        {
          id: r.id,
          name: r.kind,
          scope,
          checked: s.count,
          total: rows.length,
          open: !!s.left,
        },
      ];
    }),
  );
}
function readRuns(dir: string): Batch[] {
  const file = resolve(dir, "runs.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
}
function writeRuns(dir: string, runs: Batch[]) {
  mkdirSync(dir, { recursive: true });
  const tmp = resolve(dir, randomUUID() + ".tmp");
  writeFileSync(tmp, JSON.stringify(runs), { flag: "wx", flush: true });
  renameSync(tmp, resolve(dir, "runs.json"));
}
export function canStartRound(pid: string, scopes: string[]) {
  return (
    !locks.has(pid) &&
    !readRuns(directory(pid)).some((b) => !b.closed && scopes.includes(b.scope))
  );
}
async function payload(req: IncomingMessage) {
  if (req.headers["content-type"] !== "application/json")
    fail("请发送 JSON", 415);
  let n = 0;
  const chunks: Buffer[] = [];
  for await (const b of req) {
    n += b.length;
    if (n > 4000000) fail("请求过大", 413);
    chunks.push(b);
  }
  return command.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}
export async function readProject(api: string, pid: string) {
  const r = await fetch("http://" + api + "/api/projects/" + pid, {
    signal: AbortSignal.timeout(12000),
    redirect: "error",
  });
  if (!r.ok) fail("原审核项目不可用", 502);
  return (await r.json()) as Project;
}
export async function handleFlow(
  req: IncomingMessage,
  res: ServerResponse,
  project: string,
  api: string,
) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  let held = false;
  try {
    const pid = z.uuid().parse(project),
      dir = directory(pid);
    const cmd = req.method === "POST" ? await payload(req) : null;
    if (cmd) {
      if (locks.has(pid)) fail("另一项操作正在保存，请稍后刷新");
      locks.add(pid);
      held = true;
    }
    const p = await readProject(api, pid);
    const state: Ledger = { runs: readRuns(dir), passes: passes(pid, p) };
    const save = () => writeRuns(dir, state.runs);
    if (cmd?.op === "close") {
      const ids = members(p.frames, cmd.scope);
      const prior = state.runs.find((r) => r.scope === cmd.scope && !r.closed);
      if ((prior?.id ?? null) !== cmd.prior || prior)
        fail("该范围已有流程，请刷新或先重新开启专项复核");
      if (
        !ids.length ||
        ids.length !== cmd.revs.length ||
        ids.some(
          (i, j) => !done(p.frames[i]) || p.frames[i].rev !== cmd.revs[j],
        )
      )
        fail("首轮未完成或版本已变化，请刷新核对");
      const rounds = state.passes.filter((r) => r.scope === cmd.scope);
      if (rounds.some((r) => r.open)) fail("请先完成进行中的专项复核");
      state.runs.unshift({
        id: randomUUID(),
        scope: cmd.scope,
        created: new Date().toISOString(),
        sequence: 1,
        roundIds: rounds.map((r) => r.id),
        rows: ids.map((i) => ({
          i,
          rev: p.frames[i].rev,
          items: p.frames[i].state.items,
        })),
      });
      save();
    } else if (cmd) {
      const batch = state.runs.find((r) => r.id === cmd.id && !r.closed);
      if (!batch || batch.sequence !== cmd.sequence)
        fail("流程版本已变化，请刷新后重试");
      if (cmd.op === "judge" || cmd.op === "archive") {
        if (isStale(batch, p.frames, state.passes))
          fail("项目或专项清单已更新，请先核对上游快照");
        if (batch.final) fail("最终版本已锁定，请重新开启新的复核流程");
        try {
          if (cmd.op === "judge") judge(batch, p, cmd);
          else archive(batch, p);
        } catch (e) {
          fail(
            e instanceof Error && /^[\u4e00-\u9fa5]/.test(e.message)
              ? e.message
              : "终审操作无效",
            400,
          );
        }
        batch.sequence++;
        save();
        if (cmd.op === "judge") {
          const row = batch.rows.find((t) => t.i === cmd.i)!;
          res.end(
            JSON.stringify({
              v: row.judgments![cmd.k],
              sequence: batch.sequence,
            }),
          );
          return;
        }
      }
      if (cmd.op === "audit") {
        if (isStale(batch, p.frames, state.passes))
          fail("标注或专项清单有变化，需重新结束专项复核");
        try {
          await auditOne(cmd, batch, p, api);
        } catch (e) {
          fail(
            e instanceof Error && /^[\u4e00-\u9fa5]/.test(e.message)
              ? e.message
              : "请核对模型配置",
            400,
          );
        }
        batch.sequence++;
        save();
        res.end(
          JSON.stringify({
            id: batch.id,
            sequence: batch.sequence,
            config: batch.config,
            audit: batch.rows.find((r) => r.i === cmd.i)!.audit,
          }),
        );
        return;
      }
      if (cmd.op === "reopen") {
        batch.closed = new Date().toISOString();
        batch.sequence++;
        save();
      }
    }
    res.end(JSON.stringify(state));
  } catch (e: any) {
    const bad = e instanceof z.ZodError || e instanceof SyntaxError;
    res.statusCode = e.status || (bad ? 400 : 503);
    res.end(
      JSON.stringify({
        error: e.status
          ? e.message
          : bad
            ? "流程参数或数据格式异常"
            : "流程暂不可用，请检查本地服务和存储",
      }),
    );
  } finally {
    if (held) locks.delete(project);
  }
}
