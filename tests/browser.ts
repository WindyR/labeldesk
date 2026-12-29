import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { once } from "node:events";
import { unzipSync } from "fflate";
const port = 24000 + Math.floor(Math.random() * 14000),
  url = "http://127.0.0.1:" + port;
const temp = resolve(".temp", "qa-" + port);
if (existsSync(temp)) throw Error("qa port in use");
let service: ReturnType<typeof spawn>;
async function launch() {
  service = spawn(process.execPath, ["server.ts"], {
    env: { ...process.env, DESK_PORT: String(port), DESK_TEST: "1" },
    stdio: "inherit",
    windowsHide: true,
  });
  for (let i = 0; i < 60; i++) {
    await wait(100);
    if (service.exitCode !== null) throw Error("server failed");
    if (
      await fetch(url + "/api/health")
        .then((r) => r.ok)
        .catch(() => false)
    )
      return;
  }
  throw Error("start failed");
}
async function stop() {
  if (service && service.exitCode === null) {
    const closed = once(service, "exit");
    service.kill();
    await closed;
  }
}
let calls = 0;
const mock = createServer(async (req, res) => {
  let data = "";
  for await (const b of req) data += b;
  const content = JSON.parse(data).messages[0].content;
  assert(content[1].image_url.url.startsWith("data:image/"));
  assert.equal(req.url, "/v1/chat/completions");
  calls++;
  if (calls === 3) await wait(800);
  const result = {
    objects: [
      {
        bb: [100, 200, 300, 400],
        c: "划伤",
        reason: "模拟图像区域",
        risk: "high",
      },
    ],
    issues: [{ index: 0, reason: "参考边界", risk: "medium" }],
  };
  res.end(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(result) } }],
    }),
  );
});
mock.listen(0, "127.0.0.1");
await once(mock, "listening");
const mockPort = (mock.address() as any).port;
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--disable-background-networking"],
});
try {
  await launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  page.setDefaultTimeout(5500);
  const errs: string[] = [];
  page.on("pageerror", (e) => {
    console.log("browser error", e);
    errs.push(e.message);
  });
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning")
      console.log(m.text().slice(0, 200));
  });
  page.on("dialog", (d) => void d.accept());
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const click = async (name: string) => btn(name).click();
  const title = (s: string) => page.locator('[title="' + s + '"]').click();
  const saved = async () => {
    await page.waitForTimeout(380);
    await page
      .locator(".savestate")
      .filter({ hasText: "本机已保存" })
      .waitFor();
  };
  await page.goto(url);
  await click("新建项目或体验演示");
  await click("创建合成演示项目");
  await page.locator(".sample.active").waitFor();
  await saved();
  assert.equal(await page.locator(".canvas").count(), 2);
  await page.screenshot({ path: ".temp/desk.png" });
  await click("保留原标");
  await page.locator(".summaryRow").filter({ hasText: "#2" }).waitFor();
  await page.locator(".boxNumbers button").first().click();
  await click("备注");
  await page.getByPlaceholder("记录修订依据或疑问").fill("test memo");
  await saved();
  await click("完成");
  await page.locator(".mainTitle h2").click();
  await page.keyboard.press("ArrowRight");
  await page.locator("h2").filter({ hasText: "demo_002" }).waitFor();
  await click("当前框");
  const svg = page.locator(".canvas svg");
  await wait(200);
  assert.equal(
    await svg.first().getAttribute("viewBox"),
    await svg.last().getAttribute("viewBox"),
  );
  await click("整图");
  await click("重画当前框");
  const rect = (await svg.last().boundingBox())!;
  await page.mouse.move(rect.x + rect.width * 0.3, rect.y + rect.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(
    rect.x + rect.width * 0.55,
    rect.y + rect.height * 0.65,
    { steps: 5 },
  );
  await page.mouse.up();
  await btn("确认重画").waitFor();
  await page.getByText(/草稿已暂存/).waitFor();
  await stop();
  await launch();
  await page.reload();
  await btn("确认重画").waitFor();
  assert.equal(await page.locator("h2").first().innerText(), "demo_002");
  await click("确认重画");
  await click("确认整图并进入下一幅");
  await page.locator(".mainTitle h2").filter({ hasText: "demo_003" }).waitFor();
  await title("上一图");
  await page.locator(".mainTitle h2").filter({ hasText: "demo_002" }).waitFor();
  await saved();
  await click("历史");
  await page
    .getByText(/确认修订/)
    .first()
    .waitFor();
  await page.route(
    "**/history/*",
    async (route) => {
      await wait(550);
      await route.continue();
    },
    { times: 1 },
  );
  await btn("恢复此版").first().click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ArrowRight");
  assert(
    await page.locator("main").evaluate((el) => (el as HTMLElement).inert),
  );
  assert(await page.locator(".dialog").isVisible());
  await page.locator(".dialog").waitFor({ state: "hidden" });
  assert.equal(await page.locator(".mainTitle h2").innerText(), "demo_002");
  console.log("PASS delayed history request locked to original frame");
  await saved();
  await click("历史");
  await page
    .getByText(/恢复至版本/)
    .first()
    .waitFor();
  await title("关闭");
  await click("AI 工作台");
  await page
    .getByPlaceholder(/服务地址/)
    .fill("http://127.0.0.1:" + mockPort + "/v1");
  await page.getByPlaceholder("服务商提供的模型名称").fill("mock-local");
  await page.locator(".dialog select").nth(1).selectOption("1000");
  await click("保存配置");
  await click("运行 1 组 · 发送前确认");
  await page.getByText(/已完成 · 已保存/).waitFor();
  await title("关闭");
  assert.equal(calls, 1);
  const projects = (await fetch(url + "/api/projects").then((r) =>
    r.json(),
  )) as any;
  const get = () =>
    fetch(url + "/api/projects/" + projects[0].id).then((r) =>
      r.json(),
    ) as Promise<any>;
  const data = await get();
  assert.equal(data.frames[0].state.items[0].memo, "test memo");
  const f = data.frames[1];
  assert.deepEqual(f.state.ai.objects[0].bb, [64, 168, 192, 336]);
  assert.equal(f.state.whole, false);
  assert.equal(f.state.items.at(-1).act, "todo");
  const post = async (body: any, origin = url) =>
    fetch(url + "/api/projects/" + projects[0].id + "/1", {
      method: "POST",
      headers: { "content-type": "application/json", "x-desk": "1", origin },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await post({ rev: 0, state: f.state, action: "stale" })).status,
    409,
  );
  assert.equal((await post({}, "https://invalid.local")).status, 403);
  const invalid = structuredClone(f.state);
  invalid.items[0].bb = [0, 0, 8000, 50];
  assert.equal(
    (await post({ rev: f.rev, state: invalid, action: "bad" })).status,
    400,
  );
  console.log(
    "PASS paired drawing, metadata, restart, draft, history, mock AI, normalized geometry, 409, 403, bounds",
  );
  await click("AI 工作台");
  await page.locator(".dialog select").first().selectOption("0");
  await page.locator(".dialog select").last().selectOption("batch");
  await click("运行 7 组 · 发送前确认");
  await page.getByText(/已保存 1 \/ 7/).waitFor();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  assert(
    await page.locator("header").evaluate((el) => (el as HTMLElement).inert),
  );
  assert(
    await page.locator("main").evaluate((el) => (el as HTMLElement).inert),
  );
  assert(await page.locator(".dialog").isVisible());
  console.log(
    "PASS batch task prevents Tab and Escape from switching projects",
  );
  await click("暂停任务");
  await page
    .locator(".dialog")
    .getByText(/已暂停/)
    .waitFor();
  await click("运行 6 组 · 发送前确认");
  await page.getByText("已完成 · 已保存 6 / 6").waitFor();
  await title("关闭");
  const batch = await get();
  assert(batch.frames.every((r: any) => r.state.ai));
  assert(batch.frames[7].state.items[0].act === "todo");
  await click("AI 工作台");
  await page.locator(".dialog select").first().selectOption("0");
  await page.locator(".dialog select").nth(2).selectOption("review");
  await click("运行 1 组 · 发送前确认");
  await page.getByText("已完成 · 已保存 1 / 1").waitFor();
  await title("关闭");
  assert.equal((await get()).frames[1].state.ai.mode, "review");
  console.log(
    "PASS history restore, batch pause, resume skips completed AI tasks, review, empty image prelabel",
  );
  const dir = resolve(temp, "sample");
  mkdirSync(dir);
  writeFileSync(
    dir + "/plate.jpg",
    readFileSync(temp + "/media/" + f.images[0].hash),
  );
  writeFileSync(
    dir + "/plate.json",
    JSON.stringify({
      imageWidth: 640,
      imageHeight: 840,
      shapes: [
        {
          label: "缺陷",
          shape_type: "rectangle",
          points: [
            [100, 100],
            [250, 270],
          ],
        },
      ],
    }),
  );
  await title("创建项目");
  await page.locator("input[webkitdirectory]").setInputFiles(dir);
  await click("创建并打开");
  await page.locator("h2").filter({ hasText: "plate" }).waitFor();
  await click("保留原标");
  await click("确认整图并完成");
  await saved();
  await click("导出");
  for (const fmt of ["LABELME", "YOLO", "COCO"]) {
    const pending = page.waitForEvent("download");
    await click(fmt + " · ZIP");
    const download = await pending;
    const files = unzipSync(readFileSync(await download.path()));
    assert(Object.keys(files).length > 0);
  }
  await title("关闭");
  await page.setViewportSize({ width: 1200, height: 720 });
  await page.screenshot({ path: ".temp/single.png" });
  assert.deepEqual(errs, []);
  console.log(
    "PASS folder import, completed image, three label exports, clean browser console",
  );
} finally {
  await browser.close();
  await stop();
  mock.close();
}
