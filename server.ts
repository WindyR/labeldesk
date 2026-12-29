import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { imageSize } from "image-size";
import { z } from "zod";
import {
  frame,
  hash,
  project,
  review,
  cursor,
  verify,
  type Frame,
} from "./core.ts";
import { infer, request } from "./model.ts";

const port = Number(process.env.DESK_PORT || 4182);
const sourceFiles =
  process.env.DESK_TEST === "1" || process.env.DESK_STANDALONE === "1"
    ? new Map<string, string>()
    : (await import("./source.mjs")).lookup;
const host = "127.0.0.1:" + port;
const base =
  process.env.DESK_TEST === "1"
    ? resolve(".temp", "qa-" + port)
    : resolve("data");
const media = join(base, "media");
mkdirSync(media, { recursive: true });
const db = new DatabaseSync(join(base, "desk.sqlite"));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT NOT NULL, config TEXT NOT NULL, cursor TEXT, updated INTEGER);
CREATE TABLE IF NOT EXISTS frames(pid TEXT REFERENCES projects(id),idx INTEGER, meta TEXT NOT NULL, state TEXT NOT NULL, rev INTEGER NOT NULL,PRIMARY KEY(pid,idx));
CREATE TABLE IF NOT EXISTS history(pid TEXT,idx INTEGER,rev INTEGER,action TEXT,stamp TEXT,state TEXT NOT NULL, PRIMARY KEY(pid,idx,rev),FOREIGN KEY(pid,idx) REFERENCES frames(pid,idx));
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,w INTEGER,h INTEGER,mime TEXT);`);
function transaction<T>(fn: () => T) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
const today = new Date().toISOString().slice(0, 10);
const dest = join(base, "backup-" + today + ".sqlite");
if (!existsSync(dest) && db.prepare("select id from projects limit 1").get())
  db.prepare("VACUUM INTO ?").run(dest);
const app = Fastify({
  logger: false,
  bodyLimit: 64 * 1024 * 1024,
  requestTimeout: 120000,
});
app.addHook("onRequest", async (req, reply) => {
  reply
    .header("X-Content-Type-Options", "nosniff")
    .header("Cache-Control", "no-store")
    .header("Referrer-Policy", "no-referrer")
    .header(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
    );
  if (
    req.headers.host !== host ||
    (req.headers.origin && req.headers.origin !== "http://" + host) ||
    req.headers["sec-fetch-site"] === "cross-site" ||
    (req.method !== "GET" && req.headers["x-desk"] !== "1")
  )
    return reply.code(403).send({ error: "请从本机审核台访问" });
});
class Conflict extends Error {}
app.setErrorHandler((e: Error, req, reply) => {
  const status = e instanceof Conflict ? 409 : 400;
  const message =
    e instanceof z.ZodError
      ? "数据格式错误 · " + e.issues[0]?.path.join(".")
      : e.message;
  reply.code(status).send({
    error: /^[\u4e00-\u9fa5]/.test(message)
      ? message.slice(0, 220)
      : "请求无效或本地保存失败，请检查磁盘和输入",
  });
});
for (const file of [
  "index.html",
  ...readdirSync("dist/assets").map((s) => "assets/" + s),
]) {
  const body = readFileSync(join("dist", file));
  app.get(file === "index.html" ? "/" : "/" + file, async (_, r) =>
    r
      .type(
        file.endsWith(".js")
          ? "application/javascript"
          : file.endsWith(".css")
            ? "text/css"
            : "text/html; charset=utf-8",
      )
      .send(body),
  );
}
app.get("/api/health", async () => ({
  app: "CXR LabelDesk",
  version: 1,
  edition: "IR742-v3",
}));
app.addContentTypeParser(
  "application/octet-stream",
  { parseAs: "buffer" },
  (_req, body, done) => done(null, body),
);
const meta = db.prepare("select * from files where id=?");
app.post("/api/media", async (req) => {
  const bytes = req.body as Buffer;
  if (!Buffer.isBuffer(bytes)) throw Error("图像格式错误");
  const id = createHash("sha256").update(bytes).digest("hex");
  const { width: w, height: h, type, orientation } = imageSize(bytes);
  if (
    !type ||
    !["jpg", "png", "webp"].includes(type) ||
    (orientation && orientation !== 1) ||
    w * h > 150000000
  )
    throw Error("仅支持方向正常的 JPG、PNG、WebP，最多 1.5 亿像素");
  const path = join(media, id);
  if (!existsSync(path))
    writeFileSync(path, bytes, { flag: "wx", flush: true });
  else if (createHash("sha256").update(readFileSync(path)).digest("hex") !== id)
    throw Error("已有缓存内容异常，停止导入");
  db.prepare("INSERT OR IGNORE INTO files VALUES(?,?,?,?)").run(
    id,
    w,
    h,
    "image/" + (type === "jpg" ? "jpeg" : type),
  );
  return { hash: id, w, h };
});
function readImage(id: string) {
  const src = sourceFiles.get(hash.parse(id));
  const row = src ? { mime: "image/jpeg" } : meta.get(id);
  if (!row) throw Error("图像不存在");
  const bytes = readFileSync(src ?? join(media, id));
  if (createHash("sha256").update(bytes).digest("hex") !== id)
    throw Error("图片内容与导入时不一致");
  return { type: String(row.mime), bytes };
}
app.get("/api/media/:id", async (req, r) => {
  const { type, bytes } = readImage((req.params as any).id);
  return r.type(type).send(bytes);
});
const getProject = (id: string) => {
  const row = db
    .prepare("select * from projects where id=?")
    .get(z.uuid().parse(id));
  if (!row) throw Error("项目不存在");
  return {
    id,
    ...JSON.parse(String(row.config)),
    cursor: row.cursor ? JSON.parse(String(row.cursor)) : null,
  };
};
const unpack = (r: any): Frame => ({
  ...JSON.parse(r.meta),
  state: JSON.parse(r.state),
  rev: r.rev,
});
const getFrame = (pid: string, i: number) => {
  const r = db
    .prepare("select * from frames where pid=? and idx=?")
    .get(pid, i);
  if (!r) throw Error("样本不存在");
  return unpack(r);
};
const log = db.prepare("INSERT INTO history VALUES(?,?,?,?,?,?)");
const insert = db.prepare("INSERT INTO frames VALUES(?,?,?,?,0)");
app.get("/api/projects", async () =>
  db
    .prepare(
      "select id,name,updated from projects order by updated desc,rowid desc",
    )
    .all(),
);
app.post("/api/projects", async (req) => {
  const { frames, ...config } = project.parse(req.body);
  const pid = randomUUID(),
    names = new Set<string>();
  transaction(() => {
    db.prepare("INSERT INTO projects VALUES(?,?,?,NULL,?)").run(
      pid,
      config.name,
      JSON.stringify(config),
      Date.now(),
    );
    frames.forEach((f, i) => {
      if (names.has(f.name) || f.images.length !== config.views.length)
        throw Error("重复图名或通道数量错误 · " + f.name);
      names.add(f.name);
      for (const im of f.images) {
        if (sourceFiles.has(im.hash)) {
          if (!existsSync(sourceFiles.get(im.hash)!))
            throw Error("缺少原图 · " + f.name);
          continue;
        }
        const m = meta.get(im.hash);
        if (
          !m ||
          m.w !== f.w ||
          m.h !== f.h ||
          !existsSync(join(media, im.hash))
        )
          throw Error("图像缺失或尺寸不匹配 · " + f.name);
      }
      verify(f, config.classes);
      const { state, rev, ...info } = f,
        s = JSON.stringify(state);
      insert.run(pid, i, JSON.stringify(info), s);
      log.run(pid, i, 0, "导入项目", new Date().toISOString(), s);
    });
  });
  return { id: pid };
});
app.get("/api/projects/:pid", async (req) => {
  const { pid } = req.params as any;
  return {
    ...getProject(pid),
    frames: db
      .prepare("select * from frames where pid=? order by idx")
      .all(pid)
      .map(unpack),
  };
});
app.post("/api/projects/:pid/cursor", async (req) => {
  const { pid } = req.params as any,
    c = cursor.parse(req.body);
  getFrame(pid, c.i);
  db.prepare("update projects set cursor=?,updated=? where id=?").run(
    JSON.stringify(c),
    Date.now(),
    pid,
  );
  return { ok: true };
});
const path = "/api/projects/:pid/:i";
function locate(p: any) {
  const { pid, i } = z
    .object({ pid: z.uuid(), i: z.coerce.number().int().nonnegative() })
    .parse(p);
  return { pid, i, f: getFrame(pid, i), project: getProject(pid) };
}
app.get(path + "/history", async (req) => {
  const { pid, i } = locate(req.params);
  return db
    .prepare(
      "select rev,action,stamp from history where pid=? and idx=? order by rev desc",
    )
    .all(pid, i);
});
app.get(path + "/history/:revision", async (req) => {
  const { pid, i } = locate(req.params);
  const row = db
    .prepare("select state from history where pid=? and idx=? and rev=?")
    .get(pid, i, Number((req.params as any).revision));
  if (!row) throw Error("版本不存在");
  return JSON.parse(String(row.state));
});
app.post(path, async (req) => {
  const { pid, i, f, project } = locate(req.params);
  const body = z
    .object({
      rev: z.number().int(),
      action: z.string().min(1).max(100),
      state: review,
    })
    .parse(req.body);
  const state = JSON.stringify(body.state);
  verify({ ...f, state: body.state }, project.classes);
  const stamp = new Date().toISOString();
  return transaction(() => {
    const result = db
      .prepare(
        "update frames set state=?,rev=rev+1 where pid=? and idx=? and rev=?",
      )
      .run(state, pid, i, body.rev);
    if (!result.changes)
      throw new Conflict(
        "其他窗口已修改该图，已阻止覆盖。请下载当前草稿后刷新。",
      );
    log.run(pid, i, body.rev + 1, body.action, stamp, state);
    db.prepare("update projects set updated=? where id=?").run(Date.now(), pid);
    return { rev: body.rev + 1, stamp };
  });
});
app.post(path + "/infer", async (req, reply) => {
  const { f, project } = locate(req.params);
  if (f.archive || f.images.some((im) => sourceFiles.has(im.hash)))
    return reply.code(403).send({ error: "历史复看仅限本机，已禁用模型发图" });
  const cfg = request.parse(req.body);
  if (cfg.rev !== f.rev) throw new Conflict("样本已变化，请刷新后再调用");
  const images = f.images.map((im) => {
    const { type, bytes } = readImage(im.hash);
    return "data:" + type + ";base64," + bytes.toString("base64");
  });
  if (images.reduce((s, v) => s + v.length, 0) > 40 * 1024 * 1024)
    throw Error("图像请求超过 40 MB，请使用更小的图片");
  const stop = new AbortController();
  reply.raw.once("close", () => stop.abort());
  return infer(cfg, project, f, images, stop.signal);
});
app.addHook("onClose", async () => db.close());
process.once("SIGINT", () => void app.close());
process.once("SIGTERM", () => void app.close());
await app.listen({ host: "127.0.0.1", port });
console.log("CXR LabelDesk http://" + host);
