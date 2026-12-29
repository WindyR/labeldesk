import {mkdirSync} from "node:fs";
mkdirSync(".temp",{recursive:true});
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const port = 28000 + Math.floor(6000 * Math.random()) * 2;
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
const script = ".temp/flow-" + port + ".mjs";
const code = readFileSync("frontend.mjs", "utf8")
  .replace("./round-store.mjs","../round-store.mjs")
  .replace("./flow-server.ts","../flow-server.ts")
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
  const p = await browser.newPage({ viewport: { width: 1280, height: 720 } });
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
  const at = async (num) =>
    p
      .locator(".mainTitle h2")
      .filter({ hasText: "demo_00" + num })
      .waitFor();
  const heading = async (name) =>
    p.locator(".boxTray strong").filter({ hasText: name }).waitFor();
  await at(1);
  const [project] = await get("projects");
  const data = async () => get("projects/" + project.id);
  const state = async (n) => (await data()).frames[n - 1].state;
  const btn = (name) => p.getByRole("button", { name, exact: true });
  const choose = (i) =>
    p
      .locator(".boxNumbers button")
      .nth(i - 1)
      .click();
  const queue = (value) => p.getByLabel("审核队列").selectOption(value);
  const full = () => p.locator(".canvas svg").first().getAttribute("viewBox");
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  assert.equal(await p.locator(".finish input").count(), 0);
  await p.route(
    "**/projects/" + project.id + "/0",
    async (route) => {
      await sleep(400);
      await route.continue();
    },
    { times: 1 },
  );
  await click("保留原标");
  await sleep(80);
  assert.match(await p.locator(".summaryRow").innerText(), /#1/);
  await saved();
  await at(1);
  assert.deepEqual(
    (await state(1)).items.map((b) => b.act),
    ["keep", "todo"],
  );
  assert.equal((await state(1)).whole, false);
  assert.equal(await btn("定位待判框").count(), 0);
  assert.equal(await btn("下一个待判框").count(), 0);
  assert.match(await p.locator(".summaryRow").innerText(), /#2/);
  assert.notEqual(await full(), "0 0 640 840");
  assert.equal(await btn("暂不能判").count(), 0);
  // Seed a previous-version decision in the isolated demo only.
  const old = (await data()).frames[0];
  old.state.items[1].act = "unsure";
  const response = await fetch(ui + "/api/projects/" + project.id + "/0", {
    method: "POST",
    headers: { "x-desk": "1", "content-type": "application/json" },
    body: JSON.stringify({
      rev: old.rev,
      action: "旧版存疑",
      state: old.state,
    }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  await p.reload();
  await at(1);
  await heading("存疑复核");
  await click("下一幅图");
  await at(2);
  assert.equal((await state(1)).whole, false);
  assert.equal((await state(1)).items[1].act, "unsure");
  await queue("defer");
  await at(1);
  await choose(2);
  await click("保留原标");
  await heading("整图检查");
  await saved();
  assert.equal(await full(), "0 0 640 840");
  assert.equal((await state(1)).whole, false);
  await p.reload();
  await at(1);
  await heading("整图检查");
  await p.getByText("重置筛选").click();
  await choose(1);
  const before = await state(1);
  const val = (await p.locator("#category option").allTextContents()).find(
    (v) => v !== before.items[0].c,
  );
  const verifyInline = async (label) => {
    const names = await p.locator(".finish button").allInnerTexts();
    assert.deepEqual(
      names.map((t) => t.trim()),
      ["上一幅图", "下一幅图"],
    );
    assert.equal(
      await p.locator(".classRow + .draftActions button").count(),
      2,
    );
    assert.equal(
      await p.locator(".draftActions button").first().innerText(),
      label,
    );
    assert.equal(
      await p.locator(".draftActions button").last().innerText(),
      "取消",
    );
  };
  const roundTrip = async (label, target) => {
    await verifyInline(label);
    const draft = await state(1);
    assert.equal(draft.draft.target, target);
    assert.deepEqual(draft.items, before.items);
    await click("下一幅图");
    await at(2);
    assert.deepEqual(await state(1), draft);
    await click("上一幅图");
    await at(1);
    await verifyInline(label);
    assert.equal(await p.locator("#category").inputValue(), draft.draft.c);
    assert.equal(
      (await p.locator(".canvas svg rect[pointer-events=none]").count()) >= 2,
      true,
    );
  };
  await pick(val);
  await p.getByText(/草稿已暂存/).waitFor();
  await roundTrip("确认改类", 0);
  await p.reload();
  await click("取消");
  await saved();
  assert.deepEqual(await state(1), before);
  await heading("整图检查");
  await choose(1);
  const dragBox = async () => {
    const r = await p.locator(".canvas svg").first().boundingBox();
    await p.mouse.move(r.x + r.width * 0.26, r.y + r.height * 0.25);
    await p.mouse.down();
    await p.mouse.move(r.x + r.width * 0.5, r.y + r.height * 0.53, {
      steps: 4,
    });
    await p.mouse.up();
    await p.getByText(/草稿已暂存/).waitFor();
  };
  await click("重画当前框");
  await verifyInline("确认重画");
  assert.ok(await btn("确认重画").isDisabled());
  await dragBox();
  await roundTrip("确认重画", 0);
  await click("取消");
  await saved();
  assert.deepEqual(await state(1), before);
  await choose(1);
  await click("新增框");
  await verifyInline("确认新增");
  assert.ok(await btn("确认新增").isDisabled());
  await pick(val);
  await click("画新增框");
  await dragBox();
  await roundTrip("确认新增", -1);
  await click("取消");
  await saved();
  assert.deepEqual(await state(1), before);
  console.log(
    "PASS inline confirmation, navigation, draft recovery and cancel for class/redraw/add",
  );
  await choose(1);
  await pick(val);
  await click("确认改类");
  await heading("整图检查");
  await saved();
  assert.equal((await state(1)).items[0].c, val);
  assert.equal((await state(1)).whole, false);
  await p.locator(".sceneTools").getByText("新增框").click();
  assert.equal(await p.locator("#category").inputValue(), "");
  await pick(before.items[0].c);
  await click("画新增框");
  const r = await p.locator(".canvas svg").first().boundingBox();
  await p.mouse.move(r.x + r.width * 0.25, r.y + r.height * 0.25);
  await p.mouse.down();
  await p.mouse.move(r.x + r.width * 0.45, r.y + r.height * 0.46, { steps: 4 });
  await p.mouse.up();
  await p.getByText(/草稿已暂存/).waitFor();
  await p.reload();
  await click("确认新增");
  await heading("整图检查");
  await saved();
  const end = await state(1);
  assert.equal(end.items.length, 3);
  assert.equal(end.whole, false);
  assert.equal(end.draft, null);
  assert.equal(await full(), "0 0 640 840");
  const finish = "确认整图并进入下一幅";
  const sum = () =>
    p
      .locator(".levels progress")
      .evaluateAll((els) => els.reduce((s, e) => s + e.value, 0));
  assert.equal(await sum(), 0);
  await click(finish);
  await at(2);
  assert.equal(await sum(), 1);
  assert.ok((await state(1)).whole);
  await p.getByTitle("上一图").click();
  await at(1);
  await click("重新审核");
  await saved();
  assert.equal((await state(1)).whole, false);
  assert.deepEqual((await state(1)).items, end.items);
  assert.equal(await sum(), 0);
  await click("返回整图检查");
  await click(finish);
  await at(2);
  console.log(
    "PASS: auto-focus next pending on keep, unsure, resume, overview, draft cancel/reload, revision, new box, whole confirmation and reopen",
  );
  await click("下一幅图");
  await at(3);
  assert.equal(await full(), "0 0 640 840");
  assert.equal((await state(2)).items[0].act, "todo");
  assert.equal((await state(2)).whole, false);
  await queue("open");
  await at(2);
  await click("下一幅图");
  await at(3);
  await click("保留原标");
  await saved();
  await heading("整图检查");
  await at(3);
  assert.equal((await state(3)).items.length, 1);
  assert.equal((await state(3)).whole, false);
  console.log(
    "PASS single box remains on the same image without whole confirmation",
  );
  await p.route(
    "**/projects/" + project.id + "/2",
    async (route) => {
      await sleep(500);
      await route.continue();
    },
    { times: 1 },
  );
  await click(finish);
  await sleep(125);
  assert.equal(await p.locator(".mainTitle h2").innerText(), "demo_003");
  await at(4);
  assert.ok((await state(3)).whole);
  assert.equal(await p.locator(".sample").count(), 6);
  await p.getByTitle("审核偏好").click();
  assert.equal(await p.getByText("判定后自动定位下一个待判框").count(), 0);
  await p.getByText("恢复整图检查时自动隐藏标框").click();
  await click("完成");
  await p.route(
    "**/projects/" + project.id + "/3",
    (route) => route.fulfill({ status: 409, json: { error: "模拟保留失败" } }),
    { times: 1 },
  );
  await click("保留原标");
  await p.locator(".banner").waitFor();
  assert.match(await p.locator(".summaryRow").innerText(), /#1/);
  assert.equal((await state(4)).items[0].act, "todo");
  await click("重试保存");
  await saved();
  await click("保留原标");
  await saved();
  assert.match(await p.locator(".summaryRow").innerText(), /#2/);
  await click("保留原标");
  await heading("整图检查");
  await p.locator(".sceneTools").getByText("显示标框").waitFor();
  await saved();
  await at(4);
  assert.equal((await state(4)).whole, false);
  assert.deepEqual(
    (await state(4)).items.map((b) => b.act),
    ["keep", "keep"],
  );
  console.log(
    "PASS failed keep stays, next box after save, final box never changes image",
  );
  await queue("all");
  await at(2);
  await click("保留原标");
  await click(finish);
  await at(4);
  assert.equal((await state(4)).whole, false);
  await queue("unlabeled");
  await at(8);
  await click("确认无缺陷并完成");
  assert.ok(await btn("下一幅图").isDisabled());
  await saved();
  assert.ok((await state(8)).whole);
  await at(8);
  await queue("open");
  await at(4);
  await choose(1);
  await heading("逐框回看");
  await p.route(
    "**/projects/" + project.id + "/3",
    (r) => r.fulfill({ status: 409, json: { error: "模拟冲突" } }),
    { times: 1 },
  );
  await click(finish);
  await p.locator(".banner").waitFor();
  assert.equal(await p.locator(".mainTitle h2").innerText(), "demo_004");
  assert.equal((await state(4)).whole, false);
  await heading("逐框回看");
  await click("重试保存");
  await saved();
  assert.equal((await state(4)).whole, true);
  await heading("审核完成");
  // demo_005 has just one box, and demo_001 now has three.
  const remove = async (accept = true) => {
    p.once("dialog", (d) => (accept ? d.accept() : d.dismiss()));
    await click("撤框");
  };
  await queue("all");
  await at(5);
  await remove(false);
  await saved();
  assert.equal((await state(5)).items[0].act, "todo");
  await remove();
  await saved();
  await at(5);
  await heading("整图检查");
  assert.equal((await state(5)).whole, false);
  assert.equal((await state(5)).items[0].act, "remove");
  await choose(1);
  assert.equal(
    (await p.locator(".flowButtons .primary").innerText()).trim(),
    "确认无缺陷并进入下一幅",
  );
  await p.locator(".sample").filter({ hasText: "demo_001" }).click();
  await at(1);
  await click("重新审核");
  await saved();
  const clear = async (n) => {
    await choose(n);
    p.once("dialog", (d) => d.accept());
    await click("清除决定");
    await saved();
  };
  await clear(1);
  await clear(3);
  await choose(1);
  await p.route(
    "**/projects/" + project.id + "/0",
    (r) => r.fulfill({ status: 409, json: { error: "模拟撤框保存冲突" } }),
    { times: 1 },
  );
  await remove();
  await p.locator(".banner").waitFor();
  assert.match(await p.locator(".summaryRow").innerText(), /#1/);
  assert.equal((await state(1)).items[0].act, "todo");
  await click("重试保存");
  await saved();
  await clear(1);
  await p.route(
    "**/projects/" + project.id + "/0",
    async (r) => {
      await sleep(430);
      await r.continue();
    },
    { times: 1 },
  );
  await remove();
  await sleep(85);
  assert.match(await p.locator(".summaryRow").innerText(), /#1/);
  await saved();
  assert.match(await p.locator(".summaryRow").innerText(), /#3/);
  assert.equal((await state(1)).items[0].act, "remove");
  await remove();
  await saved();
  await at(1);
  await heading("整图检查");
  assert.equal((await state(1)).whole, false);
  console.log(
    "PASS removal cancel, single, conflict, delay, skip decided, final stays",
  );
  // Re-inspecting an already decided box must not skip whole-image approval.
  await p.locator(".sample").filter({ hasText: "demo_004" }).click();
  await at(4);
  await click("重新审核");
  await saved();
  for (const i of [1, 2]) {
    await choose(i);
    await pick("裂纹");
    await click("确认改类");
    await saved();
  }
  await heading("整图检查");
  const edited = await state(4);
  assert.deepEqual(edited.items.map((b) => b.act), ["change", "change"]);
  assert.equal(edited.whole, false);
  await choose(1);
  await heading("逐框回看");
  const primary = p.locator(".flowButtons .primary");
  assert.equal((await primary.innerText()).trim(), finish);
  await p.locator(".strip button").nth(1).click();
  assert.equal(await full(), "0 0 640 840");
  assert.equal((await primary.innerText()).trim(), finish);
  await p.locator(".canvas svg").first().locator("g.pick > rect").first().click();
  await heading("逐框回看");
  assert.equal(
    await p.locator(".boxNumbers button").first().getAttribute("aria-current"),
    "true",
  );
  assert.equal((await primary.innerText()).trim(), finish);
  assert.deepEqual(await state(4), edited);
  const initialCount = await sum();
  await p.route(
    "**/projects/" + project.id + "/3",
    async (route) => {
      await sleep(500);
      await route.continue();
    },
    { times: 1 },
  );
  await primary.click();
  await sleep(90);
  assert.equal(await p.locator(".mainTitle h2").innerText(), "demo_004");
  assert.equal((await state(4)).whole, false);
  await at(5);
  assert.deepEqual(await state(4), { ...edited, whole: true });
  assert.equal(await sum(), initialCount + 1);
  console.log("PASS both edits retained and image confirmed before navigation");
  assert.deepEqual(errors, []);
  console.log(
    "PASS: skip, filter order, delayed save, preferences, completed skipped, no boxes, single image, save conflict stays",
  );
} finally {
  await browser?.close();
  front?.kill();
  back.kill();
}
