import { handleFlow, canStartRound } from "./flow-server.ts";
import { handleRounds } from "./round-store.mjs";
import { createServer, request } from "node:http";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
const host = "127.0.0.1:4195";
const api = "127.0.0.1:4182";
const version = async () => {
  try {
    const r = await fetch("http://" + api + "/api/health", {
      signal: AbortSignal.timeout(1200),
      redirect: "error",
    });
    return r.ok && (await r.json()).edition === "IR742-v3";
  } catch {
    return false;
  }
};
let child;
if (!(await version())) {
  if (process.argv.includes("--existing-only"))
    throw Error("Existing IR742 backend unavailable");
  const shared = existsSync("../ir742_desk_v3/server.ts");
  const cwd = shared ? resolve("../ir742_desk_v3") : process.cwd();
  child = spawn(process.execPath, ["server.ts"], {
    cwd,
    env: {
      ...process.env,
      DESK_PORT: "4182",
      DESK_TEST: "0",
      DESK_STANDALONE: shared ? "0" : "1",
    },
    windowsHide: true,
    stdio: "inherit",
  });
  for (let i = 0; i < 50 && child.exitCode === null; i++) {
    await delay(150);
    if (await version()) break;
  }
  if (!(await version())) {
    child.kill();
    throw Error("IR742 backend unavailable on 4182");
  }
}
const assets = new Map([
  ["/", "index.html"],
  ...readdirSync("dist/assets")
    .filter((x) => /^[\w.-]+\.(css|js)$/.test(x))
    .map((x) => ["/assets/" + x, "assets/" + x]),
]);
const server = createServer((req, res) => {
  const path = req.url;
  const reject = (code) => {
    if (res.headersSent) return res.destroy();
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "本机审核服务不可用，请检查启动窗口" }));
  };
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
  );
  if (
    req.headers.host !== host ||
    (req.headers.origin && req.headers.origin !== "http://" + host) ||
    req.headers["sec-fetch-site"] === "cross-site" ||
    !["GET", "POST"].includes(req.method) ||
    (req.method === "POST" && req.headers["x-desk"] !== "1")
  )
    return reject(403);
  const flow = /^\/api\/flow\/([a-f0-9-]{36})$/.exec(path);
  if (flow) return void handleFlow(req, res, flow[1], api);
  const rounds = /^\/api\/rounds\/([a-f0-9-]{36})$/.exec(path);
  if (rounds) return void handleRounds(req, res, rounds[1], api, canStartRound);
  if (req.method === "GET" && path === "/edition") {
    res.setHeader("Content-Type", "application/json");
    return res.end('{"edition":"IR742-v6.8"}');
  }
  if (req.method === "GET" && assets.has(path)) {
    try {
      const file = assets.get(path);
      res.setHeader(
        "Content-Type",
        file.endsWith(".js")
          ? "application/javascript"
          : file.endsWith(".css")
            ? "text/css"
            : "text/html; charset=utf-8",
      );
      if (file === "index.html")
        return res.end(
          readFileSync("dist/index.html", "utf8").replace(
            "<head>",
            '<head><meta name="desk-flow" content="1">',
          ),
        );
      return res.end(readFileSync("dist/" + file));
    } catch {
      return reject(404);
    }
  }
  if (
    !/^\/api\/(?:health|media(?:\/[a-f0-9]{64})?|projects(?:\/[a-f0-9-]{36}(?:\/(?:cursor|\d+(?:\/(?:infer|history(?:\/\d+)?))?))?)?)$/.test(
      path,
    )
  )
    return reject(404);
  const headers = { "x-desk": "1" };
  if (req.method === "POST") {
    const type = req.headers["content-type"];
    if (!["application/json", "application/octet-stream"].includes(type))
      return reject(415);
    headers["content-type"] = type;
  }
  const upstream = request(
    {
      hostname: "127.0.0.1",
      port: 4182,
      path,
      method: req.method,
      headers,
      timeout: 105000,
    },
    (incoming) => {
      res.writeHead(incoming.statusCode, {
        "content-type": incoming.headers["content-type"] || "application/json",
      });
      incoming.on("error", () => res.destroy());
      incoming.pipe(res);
    },
  );
  upstream.on("timeout", () => upstream.destroy());
  upstream.on("error", () => reject(502));
  res.on("close", () => {
    if (!res.writableEnded) upstream.destroy();
  });
  req.pipe(upstream);
});
server.on("error", (e) => {
  child?.kill();
  throw e;
});
server.listen(4195, "127.0.0.1", () =>
  console.log("LabelDesk V6.8 http://" + host),
);
for (const sig of ["SIGINT", "SIGTERM"])
  process.once(sig, () => {
    server.close();
    child?.kill();
  });
