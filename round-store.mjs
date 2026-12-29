import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { resolve } from "node:path";
import { settled } from "./core.ts";
import { z } from "zod";
import { finished, nextTarget, targets } from "./round.ts";

const n = z.number().int().min(0).max(1000000);
const command = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("start"),
    kind: z.string().min(1).max(100),
    scope: z.enum(["both", "original", "current"]),
    split: z.string().max(255),
    context: z.string().max(512),
    rows: z.array(z.object({ i: n, ks: z.array(n).min(1), rev: n })).min(1),
  }),
  z.object({
    op: z.literal("mark"),
    requestId: z.uuid(),
    id: z.uuid(),
    version: n,
    i: n,
    k: n,
    rev: n,
    edited: z.boolean(),
    added: z.boolean(),
  }),
]);
const fail = (status, message) => {
  throw Object.assign(Error(message), { status });
};
async function payload(req) {
  if (req.headers["content-type"] !== "application/json")
    fail(415, "请求格式错误");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4000000) fail(413, "清单过大");
    chunks.push(chunk);
  }
  return command.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}
export function roundFile(pid) {
  const root =
    process.env.DESK_TEST === "1"
      ? ".temp/qa-" + Number(process.env.DESK_PORT)
      : existsSync("../ir742_desk_v66/review-data/rounds/" + pid + ".json")
        ? "../ir742_desk_v66/review-data"
        : "review-data";
  return resolve(root, "rounds", pid + ".json");
}
export async function handleRounds(req, res, project, api, canStartRound) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const send = (x) => res.end(JSON.stringify(x));
  try {
    const pid = z.uuid().parse(project);
    const file = roundFile(pid),
      root = resolve(file, "..");
    const read = () =>
      existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
    const get = async (suffix) => {
      const reply = await fetch(
        "http://" + api + "/api/projects/" + pid + suffix,
        { signal: AbortSignal.timeout(8000), redirect: "error" },
      );
      if (!reply.ok) fail(502, "暂时无法核对原审核记录，请稍后重试");
      return reply.json();
    };
    if (req.method === "GET") return send(read());
    const cmd = await payload(req);
    const conflict = () => fail(409, "记录已有变化，请刷新后从专项复核继续");
    let created, approved, history;
    if (cmd.op === "start") {
      const p = await get("");
      const used = new Set();
      for (const r of cmd.rows) {
        const f = p.frames[r.i];
        if (
          !f ||
          used.has(r.i) ||
          f.rev !== r.rev ||
          (cmd.split && cmd.split !== f.split) ||
          JSON.stringify(targets(f, cmd.kind, cmd.scope)) !==
            JSON.stringify(r.ks)
        )
          conflict();
        used.add(r.i);
      }
      if (
        !canStartRound(
          pid,
          cmd.rows.map((r) => p.frames[r.i].split),
        )
      )
        fail(409, "请先在流程栏重新开启相应的专项复核");
      created = {
        id: randomUUID(),
        version: 0,
        created: new Date().toISOString(),
        kind: cmd.kind,
        context: cmd.context,
        scope: cmd.scope,
        split: cmd.split,
        rows: cmd.rows.map((r) => ({ ...r, marks: {} })),
        at: [cmd.rows[0].i, cmd.rows[0].ks[0]],
      };
    } else {
      const base = "/" + cmd.i + "/history";
      history = await get(base);
      if (history[0]?.rev !== cmd.rev) conflict();
      const state = await get(base + "/" + cmd.rev);
      if (
        !state.whole ||
        state.draft ||
        !state.items.every(settled) ||
        !state.items[cmd.k]
      )
        conflict();
      approved = { rev: cmd.rev, items: state.items };
    }
    // Do not yield between reading the revision and atomically replacing the project file.
    const rounds = read();
    let round = created;
    if (created) rounds.unshift(created);
    else {
      round = rounds.find((r) => r.id === cmd.id);
      if (round?.lastRequest === cmd.requestId) return send(round);
      if (!round || round.version !== cmd.version || round.rows.every(finished))
        conflict();
      round.lastRequest = cmd.requestId;
      const row = round.rows.find((r) => r.i === cmd.i);
      if (!row || !row.ks.includes(cmd.k) || cmd.rev < row.rev) conflict();
      if (row.ks.some((k) => !approved.items[k])) conflict();
      row.snapshot = approved;
      const corrected = history.some(
        (h) =>
          h.rev > row.rev &&
          h.action?.startsWith("专项复核 " + round.id.slice(0, 8) + " · "),
      );
      if (cmd.added) row.added = true;
      else
        row.marks[cmd.k] = {
          rev: cmd.rev,
          at: new Date().toISOString(),
          edited: corrected || cmd.edited || !!row.marks[cmd.k]?.edited,
        };
      round.version++;
      round.at = cmd.added
        ? [cmd.i, cmd.k]
        : (nextTarget(round.rows, cmd.i, cmd.k) ?? [cmd.i, cmd.k]);
    }
    mkdirSync(root, { recursive: true });
    const tmp = file + "." + randomUUID() + ".tmp";
    writeFileSync(tmp, JSON.stringify(rounds), { flag: "wx", flush: true });
    renameSync(tmp, file);
    return send(round);
  } catch (err) {
    const bad = err instanceof SyntaxError || err instanceof z.ZodError;
    res.statusCode = err.status || (bad ? 400 : 503);
    return send({
      error: err.status
        ? err.message
        : bad
          ? "复核记录格式异常，未写入"
          : "复核服务暂不可用，未确认进度，请重试",
    });
  }
}
