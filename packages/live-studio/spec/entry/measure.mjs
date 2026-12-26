// What happens when a person enters Live Studio or lite: files, calls, workers, watchers, programs, sounds, graphics,
// long blocks of the main thread and memory, until it can be used and 30 seconds later.
//   bun measure.mjs <subject.json> --out <folder> [--seconds 480] [--visits 7]
// Four parts, kept in <folder>: for each server one deep part (everything noted, so its times are too long) and one plain part
// (only times). Exit code: 0 done, 1 failed, 10 the seconds are over: start it again to go on.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const here = import.meta.dirname, spec = resolve(here, "..");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const [subjectPath, ...rest] = process.argv.slice(2);
const option = (name, otherwise) => { const i = rest.indexOf(name); return i < 0 ? otherwise : rest[i + 1]; };
const out = resolve(option("--out")), seconds = Number(option("--seconds", 1e9)), visits = Number(option("--visits", 7));
const REST = 30_000;
const subject = json(subjectPath), marks = json(join(here, "marks.json")), { chrome } = json(join(spec, "video/tools.json"));
const began = performance.now();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
mkdirSync(out, { recursive: true });

const fill = (text) =>
  text.replace(/\{(root|film|spec|full|lite|PATH)\}/g, (_, key) =>
    ({ root: subject.root, film: subject.film, spec: subject.spec, PATH: process.env.PATH, ...subject.ports })[key]);
const env = { ...process.env };
for (const name of subject.unset) delete env[name];
for (const line of subject.env) {
  const at = line.indexOf("="), name = line.slice(0, at);
  for (const key of Object.keys(env)) if (key.toLowerCase() === name.toLowerCase()) delete env[key];
  env[name] = fill(line.slice(at + 1));
}
const run = (name, args, more = {}) => {
  const [program, ...words] = subject.commands.find((c) => c.name === name).argv.map(fill);
  // Not piped: the server that --detach leaves behind would hold the pipe open.
  const done = spawnSync(program, [...words, ...args], { cwd: subject.film, env: { ...env, ...more }, stdio: "ignore", windowsHide: true, timeout: 180_000 });
  if (done.status !== 0) throw new Error(`${name} ${args.join(" ")} ended with ${done.status}`);
};
const shell = (script) => {
  const done = spawnSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8", windowsHide: true, maxBuffer: 1 << 26 });
  return JSON.parse(done.stdout.trim() || "[]");
};
const tidy = (text) => {
  for (const [from, to] of [[subject.film, "<film>"], [subject.root, "<root>"], [subject.spec, "<spec>"]]) text = text.replaceAll(from, to);
  return text.replaceAll("\\", "/").replace(/[A-Z]:\/(?:[^/"\s]+\/)*([^/"\s]+\.exe)/gi, "$1").replace(/[A-Z]:\/Users\/[^"\s]*/gi, "<this computer>");
};
// The program listening on `port` and all it started, or those of `pid`, with memory in MB and processor seconds used.
const programs = (root) => {
  const from = root.port ? `(Get-NetTCPConnection -LocalPort ${root.port} -State Listen | Select-Object -First 1).OwningProcess` : root.pid;
  const all = shell(`$all = Get-CimInstance Win32_Process; $next = @(${from}); $out = @()
    while ($next.Count) { $now = @($all | Where-Object { $next -contains $_.ProcessId }); $out += $now; $ids = @($now | ForEach-Object ProcessId); $next = @($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object ProcessId) }
    ConvertTo-Json -Compress @($out | ForEach-Object { @{ pid = $_.ProcessId; name = $_.Name; line = $_.CommandLine; mb = [math]::Round($_.WorkingSetSize / 1MB); own = [math]::Round($_.PrivatePageCount / 1MB); cpu = ($_.UserModeTime + $_.KernelModeTime) / 1e7 } })`);
  return [all].flat().map((p) => ({ ...p, line: tidy(p.line ?? "").slice(0, 200) }));
};

// One Chrome with a profile of its own, driven over its own port.
const openBrowser = async (profile) => {
  mkdirSync(profile, { recursive: true });
  const child = spawn(join(chrome, "chrome-headless-shell.exe"), [`--user-data-dir=${profile}`, "--remote-debugging-port=0", "--use-gl=angle", "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader", "--no-first-run", "--window-size=1920,1080", "about:blank"], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  const address = await new Promise((done, fail) => {
    let said = "";
    child.stderr.on("data", (d) => { said += d; const at = said.match(/listening on (ws:\S+)/); if (at) done(at[1]); });
    child.once("exit", () => fail(new Error(`Chrome ended: ${said.slice(-300)}`)));
  });
  const socket = new WebSocket(address);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error("no connection to Chrome")); });
  let id = 0;
  const waiting = new Map(), hearing = new Set();
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (!m.id) { for (const hear of hearing) hear(m); return; }
    const { done, fail } = waiting.get(m.id) ?? {};
    waiting.delete(m.id);
    if (m.error) fail?.(new Error(m.error.message)); else done?.(m.result);
  };
  const call = (method, params = {}, sessionId) =>
    new Promise((done, fail) => { waiting.set(++id, { done, fail }); socket.send(JSON.stringify({ id, method, params, sessionId })); });
  return { pid: child.pid, call, hearing, close: async () => { const gone = new Promise((done) => child.once("exit", done)); await call("Browser.close").catch(() => {}); await gone; } };
};

const memory = (browser, port) => {
  const sum = (list, test) => { const some = list.filter(test); return { programs: some.length, mb: some.reduce((n, p) => n + p.mb, 0), own: some.reduce((n, p) => n + p.own, 0), cpu: some.reduce((n, p) => n + p.cpu, 0) }; };
  const web = programs({ pid: browser.pid }), server = programs({ port });
  return {
    page: sum(web, (p) => /--type=renderer/.test(p.line)), graphics: sum(web, (p) => /--type=gpu-process/.test(p.line)), browser: sum(web, (p) => !/--type=(renderer|gpu-process)/.test(p.line)),
    server: sum(server, (p) => p === server[0]), "server's programs": sum(server, (p) => p !== server[0]), lines: server.map((p) => ({ name: p.name, line: p.line, mb: p.mb, own: p.own })),
  };
};

// One visit in a new tab. `deep` notes everything; otherwise only the marks, long blocks and paints.
const visit = async (browser, server, deep) => {
  const { call, hearing } = browser, port = subject.ports[server];
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
  const page = (method, params) => call(method, params, sessionId);
  const requests = new Map();
  let start = null;
  const hear = ({ method, params: p, sessionId: from }) => {
    if (from !== sessionId) return;
    if (method === "Network.requestWillBeSent") {
      start ??= { mono: p.timestamp, wall: p.wallTime };
      const url = new URL(p.request.url);
      requests.set(p.requestId, { url: url.protocol === "http:" ? url.pathname + url.search.replace(/[?&]v=[\w-]+$/, "") : `${url.protocol}…`, method: p.request.method, type: p.type, priority: p.request.initialPriority, from: p.initiator.type, at: Math.round((p.timestamp - start.mono) * 1000) });
    }
    const one = requests.get(p?.requestId);
    if (!one) return;
    if (method === "Network.requestServedFromCache") one.cache = "memory";
    if (method === "Network.responseReceived") { one.status = p.response.status; one.packed = p.response.headers["content-encoding"]; if (p.response.fromDiskCache) one.cache = "disk"; }
    if (method === "Network.dataReceived") one.bytes = (one.bytes ?? 0) + p.dataLength;
    if (method === "Network.loadingFinished") { one.sent = p.encodedDataLength; one.ms = Math.round((p.timestamp - start.mono) * 1000) - one.at; }
    if (method === "Network.loadingFailed") one.failed = p.errorText;
  };
  hearing.add(hear);
  for (const kind of ["Page", "Network", "Runtime", "Performance"]) await page(`${kind}.enable`);
  await page("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await page("Emulation.setFocusEmulationEnabled", { enabled: true });
  const tests = Object.entries(marks[server]).map(([name, test]) => `${JSON.stringify(name)}: () => ${test}`).join(", ");
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `window.__entryMarks = { ${tests} }; window.__entryDeep = ${deep};\n${readFileSync(join(here, "page-notes.js"), "utf8")}` });
  if (deep) { await page("Profiler.enable"); await page("Profiler.setSamplingInterval", { interval: 1000 }); await page("Profiler.start"); }
  const value = async (expression) => (await page("Runtime.evaluate", { expression, returnByValue: true })).result.value;
  await page("Page.navigate", { url: `http://127.0.0.1:${port}/` });
  const waiting = performance.now();
  while (!(await value("!!window.__entry?.done").catch(() => false))) {
    if (performance.now() - waiting > 240_000) throw new Error(`${server}: not every mark was reached: ${JSON.stringify(await value("window.__entry?.marks"))}`);
    await sleep(100);
  }
  const profile = deep ? (await page("Profiler.stop")).profile : null;
  const usable = deep ? memory(browser, port) : null;
  let rest = null;
  if (deep) {
    await sleep(REST);
    const before = memory(browser, port), frames = await value("window.__entry.frames"), draws = await value("window.__entry.graphics.draws"), from = performance.now();
    await sleep(10_000);
    const after = memory(browser, port), took = (performance.now() - from) / 1000;
    const share = (part) => Math.round(((after[part].cpu - before[part].cpu) / took) * 1000) / 10;
    rest = {
      memory: after, "processor, percent of one thread": Object.fromEntries(["page", "graphics", "browser", "server", "server's programs"].map((p) => [p, share(p)])),
      "frames asked for in 10 s": (await value("window.__entry.frames")) - frames, "things drawn in 10 s": (await value("window.__entry.graphics.draws")) - draws,
    };
  } else await sleep(3000);
  const told = await value("({ ...window.__entry, graphicsBytes: window.__entry.graphicsBytes?.(), origin: performance.timeOrigin, elements: document.querySelectorAll('*').length, fonts: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family} ${f.style} ${f.unicodeRange.slice(0, 24)}`) })");
  const metrics = Object.fromEntries((await page("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  hearing.delete(hear);
  await call("Target.closeTarget", { targetId });
  if (profile) blame(told.long, profile, start.mono * 1e6 + (told.origin / 1000 - start.wall) * 1e6);
  return {
    marks: told.marks, paints: told.paints, long: told.long,
    ...(deep && {
      requests: [...requests.values()], workers: told.workers, audio: told.audio, decoded: told.decoded, streams: told.streams, contexts: told.contexts, graphics: { ...told.graphics, bytes: Math.round(told.graphicsBytes) },
      elements: told.elements, fonts: told.fonts, script: { heapMb: Math.round(metrics.JSHeapUsedSize / 1e5) / 10, scriptMs: Math.round(metrics.ScriptDuration * 1000), layoutMs: Math.round(metrics.LayoutDuration * 1000), styleMs: Math.round(metrics.RecalcStyleDuration * 1000) },
      usable, rest,
    }),
  };
};

// Which code ran during each long block: its files, and its functions with the most time of their own.
const blame = (long, profile, zero) => {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  let t = profile.startTime;
  const samples = profile.samples.map((id, i) => { t += profile.timeDeltas[i]; return { at: (t - zero) / 1000, ms: (profile.timeDeltas[i + 1] ?? 0) / 1000, node: nodes.get(id) }; });
  for (const block of long) {
    const files = {}, functions = {};
    for (const s of samples) {
      if (s.at < block.at || s.at > block.at + block.ms) continue;
      const { functionName, url } = s.node.callFrame, file = url ? basename(new URL(url).pathname) || "page" : functionName;
      files[file] = (files[file] ?? 0) + s.ms;
      functions[`${functionName || "(no name)"} in ${file}`] = (functions[`${functionName || "(no name)"} in ${file}`] ?? 0) + s.ms;
    }
    const most = (of) => Object.entries(of).sort((a, b) => b[1] - a[1]).slice(0, 5).filter(([, ms]) => ms >= 2).map(([name, ms]) => `${name} ${Math.round(ms)}`);
    Object.assign(block, { files: most(files), functions: most(functions) });
  }
};

const serve = async (server, noted, use) => {
  const prepared = spawnSync(join(spec, "player/player.exe"), ["prepare", "--spec", spec, "--subject", subjectPath], { cwd: spec, stdio: "inherit", windowsHide: true });
  if (prepared.status !== 0) throw new Error("the film was not prepared");
  await sleep(1500);
  const notes = join(out, `${server}-${Date.now()}.jsonl`);
  writeFileSync(notes, "");
  const from = Date.now();
  run(server, ["--detach"], noted ? { SPEC_ENTRY_NOTES: notes, BUN_OPTIONS: `--preload ${join(here, "server-notes.mjs").replaceAll("\\", "/")}` } : {});
  const started = Date.now() - from;
  try {
    const got = await use();
    const lines = readFileSync(notes, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    return { started, ...got, ...(noted && { server: lines.map((l) => JSON.parse(tidy(JSON.stringify({ ...l, at: l.at - from })))) }) };
  } finally { run(server, ["--stop"]); }
};

const parts = {};
for (const server of ["full", "lite"]) {
  parts[`${server}-deep`] = () => serve(server, true, async () => {
    // Before anybody opens the page: what the server costs by itself.
    await sleep(8000);
    const alone = programs({ port: subject.ports[server] });
    const browser = await openBrowser(join(out, `profile-${Date.now()}`));
    try {
      const from = Date.now();
      const first = await visit(browser, server, true), second = Date.now();
      return { alone, "first visit": first, "second visit": await visit(browser, server, true), "second visit began after": second - from };
    } finally { await browser.close(); }
  });
  parts[`${server}-plain`] = () => serve(server, false, async () => {
    await sleep(5000);
    const browser = await openBrowser(join(out, `profile-${Date.now()}`));
    try {
      const all = [];
      for (let i = 0; i <= visits; i++) all.push(await visit(browser, server, false));
      return { "first visit": all[0], visits: all.slice(1) };
    } finally { await browser.close(); }
  });
}
for (const [name, part] of Object.entries(parts)) {
  const file = join(out, `${name}.json`);
  if (existsSync(file)) continue;
  if (performance.now() - began > seconds * 1000) process.exit(10);
  try { writeFileSync(file, `${JSON.stringify(await part(), null, 1)}\n`); console.log(`${name} measured`); }
  catch (error) { console.log(`${name} FAILED: ${error.stack}`); process.exit(1); }
}
