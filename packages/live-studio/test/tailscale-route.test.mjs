import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { STUDIO } from "../src/film.mjs";
import { nextServePort, waitForTailscaleInfo } from "../src/tailscale-route.mjs";

const LITE_BIN = fileURLToPath(new URL("../src/lite.mjs", import.meta.url));
const LIVE_BIN = fileURLToPath(new URL("../src/live.mjs", import.meta.url));

const getFreePort = () =>
  new Promise((done, fail) => {
    const srv = createServer();
    srv.once("error", fail);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => (err ? fail(err) : done(port)));
    });
  });

const cleanDirs = (...dirs) => {
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  }
};

const makeLiteFixture = () => {
  const dir = mkdtempSync(join(tmpdir(), "tailscale-lite-"));
  const entry = mkdtempSync(join(tmpdir(), "tailscale-lite-entry-"));
  const out = mkdtempSync(join(tmpdir(), "tailscale-lite-out-"));
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 5;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "ts-lite-film" }));
  writeFileSync(
    join(entry, "index.html"),
    '<!doctype html><html><head><title>Lite</title></head><body><div id="root">ok</div><script type="module" src="./main.ts"></script></body></html>',
  );
  writeFileSync(join(entry, "main.ts"), 'console.log("ok");\n');
  return { dir, entry, out };
};

const makeLiveFixture = () => {
  const dir = mkdtempSync(join(tmpdir(), "tailscale-live-"));
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  symlinkSync(
    resolve(STUDIO, "../film-stage"),
    join(dir, "node_modules/film-stage"),
    process.platform === "win32" ? "junction" : "dir",
  );
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "ts-live-film" }));
  return dir;
};

const writeFakeTailscale = (dir, mode, port) => {
  const script = join(dir, `fake-tailscale-${mode}.mjs`);
  if (mode === "delayed") {
    writeFileSync(
      script,
      [
        `const args = process.argv.slice(2);`,
        `await new Promise((r) => setTimeout(r, 250));`,
        `if (args[0] === "serve" && args[1] === "status") {`,
        `  console.log(JSON.stringify({ Web: { "pc.tail1.ts.net:8443": { Handlers: { "/": { Proxy: "http://127.0.0.1:${port}" } } } } }));`,
        `  process.exit(0);`,
        `}`,
        `process.exit(0);`,
      ].join("\n"),
    );
  } else {
    writeFileSync(script, "process.exit(1);\n");
  }
  return script;
};

test("a new route takes the lowest https port no other route holds", () => {
  const status = {
    TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true }, 8444: { HTTPS: true } },
    Web: {
      "pc.tail1.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:4000" } } },
      "pc.tail1.ts.net:8446": { Handlers: { "/": { Proxy: "http://127.0.0.1:4001" } } },
    },
  };

  assert.equal(nextServePort(status), 8445);
  assert.equal(nextServePort({}), 8443);
});

test("waitForTailscaleInfo waits for delayed array, returns fast on empty array, and caps hung lookups", async () => {
  const ready = { pid: 10, port: 5000, tailscale: [] };
  assert.equal(await waitForTailscaleInfo(() => ready, 10, ready, { timeoutMs: 200, pollMs: 10 }), ready);

  let reads = 0;
  const delayed = await waitForTailscaleInfo(
    () => {
      reads += 1;
      return reads < 3
        ? { pid: 10, port: 5000 }
        : { pid: 10, port: 5000, tailscale: ["https://pc.tail1.ts.net:8443"] };
    },
    10,
    { pid: 10, port: 5000 },
    { timeoutMs: 500, pollMs: 10 },
  );
  assert.deepEqual(delayed.tailscale, ["https://pc.tail1.ts.net:8443"]);

  const startedAt = Date.now();
  const hung = await waitForTailscaleInfo(
    () => ({ pid: 10, port: 5000 }),
    10,
    { pid: 10, port: 5000 },
    { timeoutMs: 60, pollMs: 15 },
  );
  assert.equal(hung.tailscale, undefined);
  assert.ok(Date.now() - startedAt < 500);
});

test("studio:lite --detach waits for delayed Tailscale link and exits promptly when Tailscale is down", { timeout: 60_000 }, async (t) => {
  const { dir, entry, out } = makeLiteFixture();
  const port = await getFreePort();
  const baseEnv = {
    ...process.env,
    LIVE_PROJECT: dir,
    LIVE_LITE_ROOT: entry,
    LIVE_LITE_OUT: out,
  };
  const stop = () =>
    spawnSync(process.execPath, [LITE_BIN, "--stop"], {
      cwd: dir,
      env: baseEnv,
      encoding: "utf8",
      timeout: 15_000,
    });
  t.after(() => {
    stop();
    cleanDirs(dir, entry, out);
  });

  const delayedBin = writeFakeTailscale(dir, "delayed", port);
  const delayed = spawnSync(process.execPath, [LITE_BIN, String(port), "--detach"], {
    cwd: dir,
    env: { ...baseEnv, LIVE_TAILSCALE_BIN: delayedBin },
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(delayed.status, 0, delayed.stderr || delayed.stdout);
  assert.match(delayed.stdout, /creator's link: https:\/\/pc\.tail1\.ts\.net:8443/);
  const infoPath = join(dir, "renders/live/studio-lite.json");
  assert.deepEqual(JSON.parse(readFileSync(infoPath, "utf8")).tailscale, [
    "https://pc.tail1.ts.net:8443",
  ]);
  assert.equal(stop().status, 0);

  const downBin = writeFakeTailscale(dir, "down", port);
  const downStart = Date.now();
  const down = spawnSync(process.execPath, [LITE_BIN, String(port), "--detach"], {
    cwd: dir,
    env: { ...baseEnv, LIVE_TAILSCALE_BIN: downBin },
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(down.status, 0, down.stderr || down.stdout);
  assert.doesNotMatch(down.stdout, /creator's link:/);
  assert.ok(Date.now() - downStart < 7_000, "down Tailscale should not hit the 8s detach cap");
  assert.equal(existsSync(infoPath), true);
  assert.deepEqual(JSON.parse(readFileSync(infoPath, "utf8")).tailscale, []);
});

test("studio --detach waits for delayed Tailscale link and records empty array when Tailscale is down", { timeout: 60_000 }, async (t) => {
  const dir = makeLiveFixture();
  const port = await getFreePort();
  const baseEnv = { ...process.env, LIVE_PROJECT: dir };
  const stop = () =>
    spawnSync(process.execPath, [LIVE_BIN, String(port), "--stop"], {
      cwd: STUDIO,
      env: baseEnv,
      encoding: "utf8",
      timeout: 15_000,
    });
  t.after(() => {
    stop();
    cleanDirs(dir);
  });

  const delayedBin = writeFakeTailscale(dir, "delayed", port);
  const delayed = spawnSync(process.execPath, [LIVE_BIN, String(port), "--detach"], {
    cwd: STUDIO,
    env: { ...baseEnv, LIVE_TAILSCALE_BIN: delayedBin },
    encoding: "utf8",
    timeout: 45_000,
  });
  assert.equal(delayed.status, 0, delayed.stderr || delayed.stdout);
  assert.match(delayed.stdout, /creator's link: https:\/\/pc\.tail1\.ts\.net:8443/);
  const infoPath = join(dir, "renders/live/studio.json");
  assert.deepEqual(JSON.parse(readFileSync(infoPath, "utf8")).tailscale, [
    "https://pc.tail1.ts.net:8443",
  ]);
  assert.equal(stop().status, 0);

  const downBin = writeFakeTailscale(dir, "down", port);
  const downStart = Date.now();
  const down = spawnSync(process.execPath, [LIVE_BIN, String(port), "--detach"], {
    cwd: STUDIO,
    env: { ...baseEnv, LIVE_TAILSCALE_BIN: downBin },
    encoding: "utf8",
    timeout: 45_000,
  });
  assert.equal(down.status, 0, down.stderr || down.stdout);
  assert.doesNotMatch(down.stdout, /creator's link:/);
  assert.ok(Date.now() - downStart < 7_000, "down Tailscale should not hit the 8s detach cap");
  assert.deepEqual(JSON.parse(readFileSync(infoPath, "utf8")).tailscale, []);
});
