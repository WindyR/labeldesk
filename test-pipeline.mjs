import { mkdirSync } from "node:fs";
mkdirSync(".temp", { recursive: true });
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { createServer } from "node:http";
let calls = 0,
  blind = 0,
  reviewed = 0;
const fake = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const parts = JSON.parse(body).messages[0].content,
    text = parts[0].text;
  assert.equal(parts.length, 3);
  assert.ok(parts[2].image_url.url.startsWith("data:image/"));
  const independent = text.includes("独立对整图预标注");
  calls++;
  let output;
  if (independent) {
    blind++;
    assert.ok(!text.includes("人工有效框"));
    assert.ok(!text.includes("已有框："));
    if (blind === 1) await sleep(650);
    output = {
      objects: [
        {
          c: "擦伤",
          bb: [140, 211, 204, 317],
          risk: "high",
          reason: "独立候选",
        },
      ],
      issues: [],
    };
  } else {
    assert.ok(text.includes("人工有效框") && text.includes("独立候选"));
    if (calls === 2) {
      res.writeHead(503);
      return res.end("synthetic");
    }
    const issues =
      [
        [
          { type: "类别", index: 1, action: "change", c: "裂纹" },
          { type: "重复", index: 2, action: "remove" },
        ],
        [
          {
            type: "漏标",
            index: 0,
            action: "add",
            c: "擦伤",
            bb: [140, 211, 204, 317],
          },
        ],
        [{ type: "框位", index: 1, action: "check" }],
        [{ type: "误标", index: 1, action: "remove" }],
      ][reviewed++] || [];
    output = {
      issues: issues.map((q) => ({
        ...q,
        risk: "high",
        reason: "合成复核意见",
      })),
    };
  }
  res.end(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(output) } }],
    }),
  );
});
await new Promise((resolve) => fake.listen(0, "127.0.0.1", resolve));
const endpoint = "http://127.0.0.1:" + fake.address().port + "/v1";
const port = 40000 + Math.floor(6000 * Math.random()) * 2;
const root = "http://127.0.0.1:" + port,
  ui = "http://127.0.0.1:" + (port + 1);
assert.ok(!existsSync(".temp/qa-" + port));
const start = (file) =>
  spawn(process.execPath, [file], {
    env: { ...process.env, DESK_PORT: String(port), DESK_TEST: "1" },
    windowsHide: true,
    stdio: "inherit",
  });
async function waitFor(p, url) {
  for (let i = 0; i < 50; i++) {
    assert.equal(p.exitCode, null);
    await sleep(100);
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1200) })).ok) return;
    } catch {}
  }
  throw Error("QA service unavailable");
}
const script = ".temp/pipeline-" + port + ".mjs";
const code = readFileSync("frontend.mjs", "utf8")
  .replace("./round-store.mjs", "../round-store.mjs")
  .replace("./flow-server.ts", "../flow-server.ts")
  .replaceAll("4182", String(port))
  .replaceAll("4195", String(port + 1))
  .replace(
    "if (!(await version())) {",
    'if (!(await version())) { throw Error("QA backend unavailable");',
  );
writeFileSync(script, code, { flag: "wx" });
const back = start("server.ts");
let front, browser;
try {
  await waitFor(back, root + "/api/health");
  front = start(script);
  await waitFor(front, ui + "/edition");
  const get = async (s) =>
    (
      await fetch(ui + "/api/" + s, { signal: AbortSignal.timeout(3000) })
    ).json();
  assert.equal(
    (
      await fetch(ui + "/api/projects", {
        method: "POST",
        body: "{}",
        signal: AbortSignal.timeout(3000),
      })
    ).status,
    403,
  );
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const p = await browser.newPage({
    viewport: { width: 1366, height: 768 },
    hasTouch: true,
  });
  const errors = [];
  p.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  p.on("dialog", (d) => d.accept());
  p.setDefaultTimeout(5000);
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  const pick = (label) => p.locator("#category").selectOption({ label });
  const saved = async () => {
    await p.waitForTimeout(200);
    await p.locator(".savestate").filter({ hasText: "本机已保存" }).waitFor();
  };
  await p.goto(ui);
  await click("新建项目或体验演示");
  await click("创建合成演示项目");

  await p.locator(".pipeline").waitFor();
  const [project] = await get("projects"),
    path = "projects/" + project.id,
    flow = "flow/" + project.id;
  const post = async (route, v) =>
    fetch(ui + "/api/" + route, {
      method: "POST",
      headers: { "content-type": "application/json", "x-desk": "1" },
      body: JSON.stringify(v),
      signal: AbortSignal.timeout(7000),
    });
  const before = await get(path);
  const finish = {
    op: "close",
    scope: before.frames[0].split,
    prior: null,
    revs: before.frames.map((f) => f.rev),
  };
  assert.equal((await post(flow, finish)).status, 409);
  for (const [i, f] of before.frames.entries()) {
    f.state.items.forEach((b) => (b.act = "keep"));
    f.state.whole = true;
    assert.equal(
      (
        await post(path + "/" + i, {
          state: f.state,
          rev: f.rev,
          action: "合成首轮审核",
        })
      ).status,
      200,
    );
  }
  const snapshot = await get(path);
  await p.reload();
  await p.locator(".laneStep").nth(1).waitFor();
  const stage = async (k) => p.locator(".laneStep").nth(k).tap();
  for (const [width, height] of [
    [1024, 640],
    [1180, 820],
    [768, 1024],
    [1366, 768],
  ]) {
    await p.setViewportSize({ width, height });
    await sleep(200);
    const m = await p.evaluate(() => {
      const q = (s) => document.querySelector(s);
      return {
        w: document.documentElement.scrollWidth - innerWidth,
        h: q(".finish").getBoundingClientRect().bottom - innerHeight,
        cut: [...document.querySelectorAll(".laneStep")].some(
          (e) => e.scrollWidth > e.clientWidth + 2 || e.offsetHeight < 44,
        ),
        canvas: q(".canvases").offsetHeight,
      };
    });
    console.log(width, height, m);
    assert.ok(m.w < 2 && m.h < 2 && !m.cut && m.canvas >= 190);
  }
  await p.screenshot({ path: ".temp/overview.png" });
  await stage(2);
  await click("结束专项复核并保存快照");
  await p.waitForFunction(() =>
    document
      .querySelector(".laneStep:nth-of-type(3)")
      ?.classList.contains("done"),
  );
  assert.equal((await get(flow)).runs.length, 1);
  await p.locator('[title="关闭流程"]').click();
  await stage(2);
  await click("重新开启专项复核");
  await p.getByText("结束专项复核并保存快照", { exact: true }).waitFor();
  await click("结束专项复核并保存快照");
  await p.waitForFunction(() =>
    document
      .querySelector(".laneStep:nth-of-type(3)")
      ?.classList.contains("done"),
  );
  const result = await get(flow);
  assert.equal(result.runs.length, 2);
  assert.ok(result.runs[1].closed);
  assert.deepEqual(
    result.runs[0].rows[0].items,
    snapshot.frames[0].state.items,
  );
  console.log(
    "PASS close/reopen, immutable snapshots, stage gates, tablet layout",
  );
  const capturedRun = result.runs[0];
  const step = {
    op: "audit",
    id: capturedRun.id,
    sequence: capturedRun.sequence,
    i: 0,
    config: { url: endpoint, model: "demo", scale: "pixel", rules: "" },
    key: "",
    consent: false,
  };
  assert.equal((await post(flow, step)).status, 400);
  assert.equal(calls, 0);
  const banner = p.locator(".auditGrid");
  await banner.locator('input[type="url"]').fill(endpoint);
  await banner.locator('input[placeholder="模型 ID"]').fill("demo");
  await banner.locator('input[type="password"]').fill("SYNTHETIC_SECRET_ONLY");
  const permit = () => banner.locator('input[type="checkbox"]').check();
  await permit();
  await click("全面复核");
  await click("暂停复核");
  await p.getByText("已暂停，进度已保存").waitFor();
  assert.equal(calls, 1);
  await p.reload();
  await stage(3);
  await permit();
  await click("先复核一组");
  await p.getByText("仅重试失败组", { exact: true }).waitFor();
  assert.equal(calls, 2);
  assert.equal(blind, 1);
  await permit();
  await click("仅重试失败组");
  await p.getByText("本次处理结束", { exact: true }).waitFor();
  assert.equal(calls, 3);
  await permit();
  await click("继续复核");
  await p.getByText("已完成所有图组").waitFor({ timeout: 20000 });
  const completed = (await get(flow)).runs[0];
  assert.equal(completed.rows.filter((r) => r.audit?.concerns).length, 8);
  assert.equal(calls, 17);
  assert.equal(blind, 8);
  assert.equal(reviewed, 8);
  assert.ok(!JSON.stringify(completed).includes("SYNTHETIC_SECRET_ONLY"));
  assert.equal(
    (await post(flow, { ...step, consent: true, sequence: completed.sequence }))
      .status,
    400,
  );
  assert.equal(calls, 17);
  await p.screenshot({ path: ".temp/audit.png" });
  console.log(
    "PASS explicit consent, blind then compare, pause, refresh, retry failures only, no duplicate successful calls, no secret stored",
  );
  // Next phase
  assert.deepEqual((await get(path)).frames, snapshot.frames);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  front?.kill();
  back.kill();
  fake.closeAllConnections();
  fake.close();
}
