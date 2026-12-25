// Stands in for `ffmpeg`, `ffprobe` and Chrome while a render is recorded: it writes down what it was asked and passes
// everything on. One program under three names, built with `bun build --compile`, so it works for an implementation in
// any language that takes FFmpeg from PATH and Chrome from CHROME.
// SPEC_TAP_OUT: folder for the notes. SPEC_TAP_FFMPEG, SPEC_TAP_CHROME: the folders of the real programs.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import hook from "./page-hook.js" with { type: "text" };

const name = basename(process.execPath).replace(/\.exe$/i, "").toLowerCase();
const args = process.argv.slice(2);
const notes = join(process.env.SPEC_TAP_OUT, `${Date.now()}-${process.pid}-${name}.jsonl`);
const note = (line) => appendFileSync(notes, `${JSON.stringify(line)}\n`);

// The format and the samples only: libsndfile also writes the time of day into a WAV (its PEAK chunk).
const samples = (path) => {
  const bytes = readFileSync(path), sum = createHash("sha256");
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = bytes.toString("latin1", at, at + 4), size = bytes.readUInt32LE(at + 4);
    if (id === "fmt " || id === "data") sum.update(id).update(bytes.subarray(at + 8, at + 8 + size));
    at += 8 + size + (size % 2);
  }
  return sum.digest("hex");
};

const media = () => {
  const call = { program: name, args, cwd: process.cwd(), read: {} };
  // What the arguments only point at decides the result as much as they do.
  args.forEach((arg, i) => {
    if (/^-\/|_script$/.test(arg) || (arg === "-i" && args[i - 3] === "-safe")) {
      if (existsSync(args[i + 1])) call.read[args[i + 1]] = readFileSync(args[i + 1], "utf8");
    }
  });
  const done = spawnSync(join(process.env.SPEC_TAP_FFMPEG, `${name}.exe`), args, { stdio: "inherit", windowsHide: true });
  call.exit = done.status;
  call.sounds = {};
  for (const arg of args)
    if (/\.wav$/i.test(arg) && existsSync(arg) && statSync(arg).isFile())
      call.sounds[arg] = samples(arg);
  note(call);
  process.exit(done.status ?? 1);
};

const chrome = async () => {
  const url = args.at(-1);
  if (!/^http:/.test(url)) {
    const done = spawnSync(join(process.env.SPEC_TAP_CHROME, "chrome-headless-shell.exe"), args, { stdio: "inherit", windowsHide: true });
    process.exit(done.status ?? 1);
  }
  note({ program: "chrome", args });
  const child = spawn(
    join(process.env.SPEC_TAP_CHROME, "chrome-headless-shell.exe"),
    [...args.slice(0, -1), "--remote-debugging-port=0", "--remote-allow-origins=*", "about:blank"],
    { stdio: ["ignore", "ignore", "pipe"], windowsHide: true },
  );
  child.on("exit", (code) => process.exit(code ?? 1));
  const address = await new Promise((found) => {
    let head = "";
    child.stderr.on("data", (bytes) => {
      process.stderr.write(bytes);
      if (head === null) return;
      head += bytes;
      const at = /DevTools listening on (ws:\S+)/.exec(head)?.[1];
      if (at) {
        head = null;
        found(at);
      }
    });
  });
  const socket = new WebSocket(address);
  await new Promise((open, fail) => { socket.onopen = open; socket.onerror = fail; });
  let ids = 0;
  const waiting = new Map();
  const send = (method, params = {}, sessionId) =>
    new Promise((ok, fail) => {
      waiting.set(++ids, { ok, fail });
      socket.send(JSON.stringify({ id: ids, method, params, sessionId }));
    });
  socket.onmessage = ({ data }) => {
    const said = JSON.parse(data);
    if (said.id) {
      const { ok, fail } = waiting.get(said.id);
      waiting.delete(said.id);
      if (said.error) fail(new Error(said.error.message));
      else ok(said.result);
    } else if (said.method === "Runtime.bindingCalled") {
      const line = JSON.parse(said.params.payload);
      if (line.close) send("Browser.close").catch(() => {});
      else note(line);
    }
  };
  const { product } = await send("Browser.getVersion");
  note({ version: product });
  const { targetInfos } = await send("Target.getTargets");
  const page = targetInfos.find((target) => target.type === "page").targetId;
  const { sessionId } = await send("Target.attachToTarget", { targetId: page, flatten: true });
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);
  await send("Runtime.addBinding", { name: "specTap" }, sessionId);
  await send("Page.addScriptToEvaluateOnNewDocument", { source: hook }, sessionId);
  await send("Page.navigate", { url }, sessionId);
};

if (name === "ffmpeg" || name === "ffprobe") media();
else await chrome();
