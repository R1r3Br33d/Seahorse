#!/usr/bin/env node
// Drive the Seahorse web app: start the server, open it in headless Chromium,
// run the commands read from stdin (one per line), then shut everything down.
//
// The AI model is a stand-in served by this script, and HOME is a new temporary
// folder, so a run needs no Ollama or API key and never touches ~/.seahorse.
"use strict";

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { spawn } = require("child_process");
const { chromium } = require("playwright");

const REPO = path.resolve(__dirname, "../../..");
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), "seahorse-shots");
const REPLY = "Stand-in reply: **the driver heard you.**";

function startModel() {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", d => (raw += d));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      const json = (code, data) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
      };
      if (req.url === "/api/tags") {
        return json(200, { models: ["seahorse:latest", "llama3.1:8b"].map(name => ({ name, model: name, size: 4.7e9 })) });
      }
      if (req.url === "/api/show") return json(200, { model_info: { "llama.context_length": 8192 } });
      if (req.url === "/api/chat") {
        const content = body.format === "json" ? "{}" : REPLY;
        res.writeHead(200, { "Content-Type": "application/x-ndjson" });
        res.write(JSON.stringify({ message: { content }, done: false }) + "\n");
        return res.end(JSON.stringify({ done: true, done_reason: "stop" }) + "\n");
      }
      json(404, { error: "model not found" });
    });
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

function startApp(modelUrl) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "seahorse-home-"));
  const env = { ...process.env, HOME: home, OLLAMA_URL: modelUrl, PYTHONDONTWRITEBYTECODE: "1" };
  delete env.ANTHROPIC_API_KEY;
  delete env.LOCAL_MODEL;
  const app = spawn("python3", ["seahorse_app.py", "--no-window", "--local"], { cwd: REPO, env });
  let log = "";
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error("server did not start:\n" + log)), 30000);
    const onData = d => {
      log += d;
      const m = log.match(/running at (http:\S+)/);
      if (m) { clearTimeout(timer); ok({ app, url: m[1], home }); }
    };
    app.stdout.on("data", onData);
    app.stderr.on("data", onData);
    app.on("exit", code => fail(new Error(`server exited (${code}):\n${log}`)));
  });
}

async function idle(page) {
  const end = Date.now() + 60000;
  await page.waitForTimeout(100);
  while (await page.evaluate("busy")) {
    if (Date.now() > end) throw new Error("the app was still busy after 60s");
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(200);
}

async function run(page, line) {
  const [cmd, ...rest] = line.split(" ");
  const arg = rest.join(" ");
  switch (cmd) {
    case "tab":
      await page.click(`.tab[data-view="${arg}"]`);
      await page.waitForSelector(`#view-${arg}.active`);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(400);
      return;
    case "send": {
      await page.fill("#input", arg);
      await page.press("#input", "Enter");
      await idle(page);
      const out = arg.startsWith("/") ? ".cmd-out" : ".msg-bot .bot-body";
      console.log(await page.locator(out).last().innerText({ timeout: 5000 }));
      return;
    }
    case "click":
      await page.click(arg, { timeout: 5000 });
      await page.waitForTimeout(300);
      return;
    case "fill":
      return page.fill(rest[0], rest.slice(1).join(" "), { timeout: 5000 });
    case "text":
      console.log(await page.locator(arg).first().innerText({ timeout: 5000 }));
      return;
    case "eval":
      console.log(JSON.stringify(await page.evaluate(arg)));
      return;
    case "size":
      await page.setViewportSize({ width: Number(rest[0]), height: Number(rest[1]) });
      await page.waitForTimeout(300);
      return;
    case "overflow": {
      const extra = await page.evaluate("document.documentElement.scrollWidth - window.innerWidth");
      console.log(extra > 0 ? `page scrolls sideways by ${extra}px` : "no sideways scroll");
      return;
    }
    case "ss": {
      const file = path.join(SHOTS, `${arg}.png`);
      await page.screenshot({ path: file });
      console.log(file);
      return;
    }
    default:
      throw new Error("unknown command: " + cmd);
  }
}

async function main() {
  const lines = [];
  for await (const l of readline.createInterface({ input: process.stdin })) {
    if (l.trim() && !l.startsWith("#")) lines.push(l.trim());
  }
  fs.mkdirSync(SHOTS, { recursive: true });
  const model = await startModel();
  let app, browser;
  const errors = [];
  try {
    app = await startApp(`http://127.0.0.1:${model.address().port}`);
    browser = await chromium.launch();
    const page = await browser.newPage({
      viewport: { width: 1280, height: 860 }, deviceScaleFactor: Number(process.env.SCALE || 1),
    });
    page.on("pageerror", e => errors.push("page error: " + e.message));
    page.on("console", m => m.type() === "error" && errors.push("console: " + m.text()));
    await page.goto(app.url, { waitUntil: "networkidle" });
    await page.waitForSelector("#checks .check-label");
    for (const line of lines) {
      console.log("> " + line);
      await run(page, line);
    }
  } catch (e) {
    errors.push(e.message);
  } finally {
    if (browser) await browser.close();
    if (app && app.app.exitCode === null) {
      const gone = new Promise(ok => app.app.once("exit", ok));
      app.app.kill("SIGINT");
      const timer = setTimeout(() => app.app.kill("SIGKILL"), 20000);
      await gone;
      clearTimeout(timer);
    }
    if (app) fs.rmSync(app.home, { recursive: true, force: true });
    model.close();
  }
  console.log(errors.length ? "ERRORS:\n" + errors.join("\n") : "OK: no page errors");
  process.exit(errors.length ? 1 : 0);
}

main();
