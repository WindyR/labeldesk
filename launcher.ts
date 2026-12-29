import { spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { existsSync } from "node:fs";
const address = "http://127.0.0.1:4192";
if (!existsSync("node_modules/fastify") || !existsSync("dist/index.html"))
  throw Error("Missing application files. See README.md.");
async function alive() {
  try {
    const r = await fetch(address + "/edition", {
      signal: AbortSignal.timeout(1200),
      redirect: "error",
    });
    return r.ok && ((await r.json()) as any).edition === "IR742-v6.6";
  } catch {
    return false;
  }
}
async function open() {
  console.log(
    "Open " +
      address +
      " in your browser. Keep the server window open. Press Ctrl+C to stop.",
  );
  if (process.platform === "win32" && !process.argv.includes("--no-browser")) {
    const ps = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-Command",
        "Start-Process -FilePath 'http://127.0.0.1:4192/#touch'",
      ],
      { windowsHide: true, stdio: "ignore" },
    );
    ps.on("error", () => console.log(address));
  }
}
if (await alive()) await open();
else {
  const child = spawn(
    process.execPath,
    ["--disable-warning=ExperimentalWarning", "frontend.mjs"],
    {
      stdio: "inherit",
      windowsHide: true,
      env: { ...process.env, DESK_PORT: "4182", DESK_TEST: "0" },
    },
  );
  process.on("SIGINT", () => child.kill("SIGINT"));
  for (let i = 0; i < 50; i++) {
    await wait(150);
    if (child.exitCode !== null)
      throw Error("Server failed to start. Check ports 4182 and 4192.");
    if (await alive()) {
      await open();
      break;
    }
  }
}
