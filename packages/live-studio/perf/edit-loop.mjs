import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { join, resolve } from "node:path";

import { attachChildToKillOnExit, killProcessTree } from "../src/kill-process.mjs";
import { launchBrowser } from "./cdp.mjs";
import { prepareFixture, STUDIO_ROOT } from "./fixture.mjs";
import { summarize } from "./stats.mjs";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
if (args.includes("--help") || args.includes("-h")) {
  console.log(`Usage: bun packages/live-studio/perf/edit-loop.mjs [options]
  --edits N            Film edits to time after the first load (default 3)
  --studio <checkout>  Time another checkout's src/live.mjs on this fixture (A/B against a base worktree).
                       The fixture's built page is deleted first, so one checkout never boots the other's page
  --film <name>        Film under films/ in the main repo to copy as the fixture (default empty-pot)
  --file <rel>         Fixture file to edit (default src/props.ts for empty-pot, src/world.ts otherwise)
Prints JSON: per edit rebuildMs (save → new page html), reloadMs (reload → window.__readyAt),
wire KB and TBT of the reload. Wall times swing with machine load: interleave A/B runs, compare medians.`);
  process.exit(0);
}
const edits = Number(flag("--edits", 3));
if (!Number.isInteger(edits) || edits < 1) {
  console.error(`--edits wants a whole number of edits, got "${flag("--edits")}"`);
  process.exit(2);
}
const studioArg = flag("--studio");
if (args.includes("--studio") && (!studioArg || studioArg.startsWith("--"))) {
  console.error("--studio wants the path of a checkout");
  process.exit(2);
}
const studio = studioArg ? join(resolve(studioArg), "packages/live-studio") : STUDIO_ROOT;
if (!existsSync(join(studio, "src/live.mjs"))) {
  console.error(`${studio} has no src/live.mjs`);
  process.exit(2);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const filmName = flag("--film", "empty-pot");
const fixture = prepareFixture({ film: filmName });
rmSync(join(fixture.projectDir, "node_modules/.vite/live-studio-page"), {
  recursive: true,
  force: true,
});
const target = join(
  fixture.projectDir,
  flag("--file", filmName === "empty-pot" ? "src/props.ts" : "src/world.ts"),
);
const original = readFileSync(target, "utf8");
const port = await new Promise((done) => {
  const s = net.createServer();
  s.listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => done(p));
  });
});
const proc = spawn(process.execPath, [join(studio, "src/live.mjs"), String(port)], {
  cwd: fixture.projectDir,
  env: fixture.env,
  stdio: ["ignore", "pipe", "pipe"],
});
if (proc.pid) attachChildToKillOnExit(proc.pid);
const restoreTarget = () => {
  try {
    if (readFileSync(target, "utf8") !== original) writeFileSync(target, original);
  } catch {
    try {
      writeFileSync(target, original);
    } catch {}
  }
};
const killServer = () => {
  if (proc.exitCode === null && proc.signalCode === null) {
    if (proc.pid) killProcessTree(proc.pid, () => proc.kill());
    else {
      try {
        proc.kill();
      } catch {}
    }
  }
};
const cleanupSync = () => {
  restoreTarget();
  killServer();
};
const detachHandlers = () => {
  process.off("exit", cleanupSync);
  process.off("SIGINT", onSigInt);
  process.off("SIGTERM", onSigTerm);
};
const onSigInt = () => {
  process.off("SIGINT", onSigInt);
  cleanupSync();
  if (process.listenerCount("SIGINT") === 0) process.exit(130);
};
const onSigTerm = () => {
  process.off("SIGTERM", onSigTerm);
  cleanupSync();
  if (process.listenerCount("SIGTERM") === 0) process.exit(143);
};
process.on("exit", cleanupSync);
process.on("SIGINT", onSigInt);
process.on("SIGTERM", onSigTerm);
let logs = "";
proc.stdout.on("data", (d) => (logs += d));
proc.stderr.on("data", (d) => (logs += d));
const url = `http://127.0.0.1:${port}/`;
const buildTag = async () => {
  try {
    const html = await (await fetch(url)).text();
    return /name="live-build" content="([^"]*)"/.exec(html)?.[1] ?? null;
  } catch {
    return null;
  }
};
const until = async (check, limitMs, what) => {
  const t0 = performance.now();
  for (;;) {
    if (await check()) return performance.now() - t0;
    if (performance.now() - t0 > limitMs)
      throw new Error(`${what} took over ${limitMs} ms\n${logs.slice(-2000)}`);
    await sleep(25);
  }
};

let br;
const pageErrors = [];
try {
  await until(async () => Boolean(await buildTag()), 180_000, "studio boot");
  br = await launchBrowser(fixture.chromePath);
  br.on("Runtime.exceptionThrown", ({ exceptionDetails: e }) =>
    pageErrors.push(e?.exception?.description ?? e?.text ?? "unknown page error"),
  );
  await br.send("Network.setCacheDisabled", { cacheDisabled: false });
  const ready = async () => {
    try {
      return await br.evaluate("Boolean(window.__readyAt)");
    } catch {
      return false;
    }
  };
  await br.send("Page.navigate", { url });
  const firstLoadMs = await until(ready, 120_000, "first load");
  await sleep(3000);
  const runs = [];
  for (let i = 0; i < edits; i++) {
    const before = await buildTag(),
      stamp = Date.now();
    writeFileSync(target, `${original}\nglobalThis.__perfEdit = ${stamp};\n`);
    const rebuildMs = await until(
      async () => {
        const tag = await buildTag();
        return tag && tag !== before;
      },
      120_000,
      "rebuild",
    );
    br.resetNetwork();
    const oldPage = await br.evaluate("performance.timeOrigin");
    const t0 = performance.now();
    await br.send("Page.reload", { ignoreCache: false });
    await until(
      async () => {
        try {
          return await br.evaluate(
            `performance.timeOrigin !== ${oldPage} && Boolean(window.__readyAt)`,
          );
        } catch {
          return false;
        }
      },
      120_000,
      "reload",
    );
    const reloadMs = performance.now() - t0;
    await until(
      async () => (await br.evaluate("globalThis.__perfEdit").catch(() => null)) === stamp,
      30_000,
      "the edit reaching the reloaded page",
    );
    const wire = br.summarizeNetwork();
    const obs = await br.evaluate("window.__PERF_OBS__?.snapshot?.() ?? null").catch(() => null);
    runs.push({
      rebuildMs: Math.round(rebuildMs),
      reloadMs: Math.round(reloadMs),
      wireKB: wire.wireKB,
      jsWireKB: wire.jsWireKB,
      tbtMs: obs?.tbtMs ?? null,
      maxLongTaskMs: obs?.maxLongTaskMs ?? null,
    });
    await sleep(2500);
  }
  if (pageErrors.length) throw new Error(`The page threw:\n${pageErrors.join("\n")}`);
  console.log(
    JSON.stringify({
      studio,
      firstLoadMs: Math.round(firstLoadMs),
      rebuildMs: summarize(runs.map((r) => r.rebuildMs)),
      reloadMs: summarize(runs.map((r) => r.reloadMs)),
      runs,
    }),
  );
} finally {
  detachHandlers();
  restoreTarget();
  await br?.close();
  killServer();
}
process.exit(0);
