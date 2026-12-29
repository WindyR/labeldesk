import {mkdirSync} from "node:fs";
mkdirSync(".temp",{recursive:true});
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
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
  const p=await browser.newPage({viewport:{width:1366,height:768},hasTouch:true});
 const errors=[];p.on("pageerror",e=>{console.error(e.message);errors.push(e.message)});p.on("dialog",d=>d.accept())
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
  const [project]=await get("projects"), path="projects/"+project.id,flow="flow/"+project.id;
  const post=async (route,v)=>fetch(ui+"/api/"+route,{method:"POST",headers:{"content-type":"application/json","x-desk":"1"},body:JSON.stringify(v),signal:AbortSignal.timeout(7000)});
  const before=await get(path);
  const finish={op:"close",scope:before.frames[0].split,prior:null,revs:before.frames.map(f=>f.rev)}
  assert.equal((await post(flow,finish)).status,409)
  for(const [i,f] of before.frames.entries()){
   f.state.items.forEach(b=>b.act="keep");f.state.whole=true;
   assert.equal((await post(path+"/"+i,{state:f.state,rev:f.rev,action:"合成首轮审核"})).status,200);
  }
  const snapshot=await get(path);
  await p.reload();await p.locator(".laneStep").nth(1).waitFor();
  const stage=async k=>p.locator(".laneStep").nth(k).tap();
  for(const [width,height] of [[1024,640],[1180,820],[768,1024],[1366,768]]){
    await p.setViewportSize({width,height});await sleep(200);
    const m=await p.evaluate(()=>{const q=s=>document.querySelector(s);return {w:document.documentElement.scrollWidth-innerWidth,h:q('.finish').getBoundingClientRect().bottom-innerHeight,cut:[...document.querySelectorAll('.laneStep')].some(e=>e.scrollWidth>e.clientWidth+2||e.offsetHeight<44),canvas:q('.canvases').offsetHeight}});
    console.log(width,height,m);assert.ok(m.w<2&&m.h<2&&!m.cut&&m.canvas>=190);
  }
  await p.screenshot({path:".temp/overview.png"});
  await stage(2);await click("结束专项复核并保存快照");await p.waitForFunction(()=>document.querySelector(".laneStep:nth-of-type(3)")?.classList.contains("done"));
  assert.equal((await get(flow)).runs.length,1)
  await p.locator('[title="关闭流程"]').click();
  await stage(2);await click("重新开启专项复核");await p.getByText("结束专项复核并保存快照",{exact:true}).waitFor();
  await click("结束专项复核并保存快照");await p.waitForFunction(()=>document.querySelector(".laneStep:nth-of-type(3)")?.classList.contains("done"));
  const result=await get(flow);
  assert.equal(result.runs.length,2);assert.ok(result.runs[1].closed);assert.deepEqual(result.runs[0].rows[0].items,snapshot.frames[0].state.items);
  console.log("PASS close/reopen, immutable snapshots, stage gates, tablet layout");
  // Next phase
  assert.deepEqual((await get(path)).frames,snapshot.frames);
  assert.deepEqual(errors,[]);
}finally{await browser?.close();front?.kill();back.kill()}
