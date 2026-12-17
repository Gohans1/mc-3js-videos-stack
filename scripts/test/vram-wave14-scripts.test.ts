import { Database } from "bun:sqlite";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { closeActiveBrowsers, openLoggedInTab } from "../real-asset/browser.ts";
import { writeResponseToFile } from "../real-asset/stream.ts";
import { openIndex } from "../semantic/store.ts";

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

const makeFakeChild = (pid: number): ChildProcess => {
  const child = Object.assign(new EventEmitter(), {
    pid,
    exitCode: null as number | null,
    unref() {
      return child;
    },
    kill() {
      return true;
    },
  });
  return child as unknown as ChildProcess;
};

function startMockCdpServer() {
  let up = false;
  let allowBrowserWs = true;
  let failNewTab = false;
  let nextTargetId = 1;
  let browserClosedCalls = 0;
  const targets = new Map<string, { id: string; type: string; url: string }>();

  const server = Bun.serve({
    port: 0,
    fetch(req, srv) {
      const path = new URL(req.url).pathname;
      if (path === "/json/version") {
        if (!up) return new Response("down", { status: 503 });
        return Response.json(
          allowBrowserWs
            ? { webSocketDebuggerUrl: `ws://127.0.0.1:${server.port}/devtools/browser/1` }
            : {},
        );
      }
      if (path === "/json/list") {
        if (!up) return new Response("down", { status: 503 });
        return Response.json([...targets.values()]);
      }
      if (path === "/json/new") {
        if (failNewTab) return new Response("boom", { status: 500 });
        const targetUrl = new URL(req.url).search.slice(1) || "https://example.test";
        const id = `target-${nextTargetId++}`;
        targets.set(id, { id, type: "page", url: targetUrl });
        return Response.json({
          id,
          webSocketDebuggerUrl: `ws://127.0.0.1:${server.port}/devtools/page/${id}`,
        });
      }
      if (path.startsWith("/json/close/")) {
        const id = path.slice("/json/close/".length);
        targets.delete(id);
        return new Response("Target is closing");
      }
      if (path.startsWith("/devtools/") && srv.upgrade(req)) return;
      return new Response("not found", { status: 404 });
    },
    websocket: {
      message(ws, raw) {
        const msg = JSON.parse(String(raw)) as { id: number; method: string };
        if (msg.method === "Browser.close") {
          browserClosedCalls++;
          up = false;
        }
        if (msg.method === "Runtime.evaluate") {
          ws.send(JSON.stringify({ id: msg.id, result: { result: { value: true } } }));
          return;
        }
        ws.send(JSON.stringify({ id: msg.id, result: {} }));
      },
    },
  });

  return {
    server,
    setUp(value: boolean) {
      up = value;
    },
    setAllowBrowserWs(value: boolean) {
      allowBrowserWs = value;
    },
    setFailNewTab(value: boolean) {
      failNewTab = value;
    },
    clearTargets() {
      targets.clear();
    },
    state: () => ({
      up,
      browserClosedCalls,
      targetCount: targets.size,
    }),
  };
}

afterEach(async () => {
  await closeActiveBrowsers().catch(() => undefined);
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("wave14 scripts fixes", () => {
  test("openLoggedInTab shuts down Chrome via Browser.close when last tab closes in FIFO multi-tab session", async () => {
    const dir = makeTemp("w14-cdp-");
    const fakeChrome = join(dir, "chrome.exe");
    writeFileSync(fakeChrome, "");
    const profileDir = join(dir, "profile");
    const altProfileDir = `${profileDir.replaceAll("\\", "/")}`;
    const cdp = startMockCdpServer();
    let spawnCount = 0;
    const killedPids: number[] = [];

    try {
      const tab1 = await openLoggedInTab("https://fab.example", {
        chrome: fakeChrome,
        port: cdp.server.port,
        profileDir,
        spawnImpl: (() => {
          spawnCount++;
          cdp.setUp(true);
          return makeFakeChild(88141);
        }) as unknown as typeof spawn,
        killTreeImpl: (pid) => killedPids.push(pid),
        upPollAttempts: 3,
        readyPollAttempts: 2,
        pollIntervalMs: 1,
        shutdownTimeoutMs: 200,
      });

      const tab2 = await openLoggedInTab("https://mixamo.example", {
        chrome: fakeChrome,
        port: cdp.server.port,
        profileDir: altProfileDir,
        spawnImpl: (() => {
          spawnCount++;
          return makeFakeChild(88149);
        }) as unknown as typeof spawn,
        upPollAttempts: 3,
        readyPollAttempts: 2,
        pollIntervalMs: 1,
        shutdownTimeoutMs: 200,
      });

      expect(spawnCount).toBe(1);
      expect(cdp.state().targetCount).toBe(2);

      await tab1.close(false);
      expect(cdp.state().targetCount).toBe(1);
      expect(cdp.state().browserClosedCalls).toBe(0);
      expect(killedPids).toEqual([]);

      await tab2.close(false);
      expect(cdp.state().targetCount).toBe(0);
      expect(cdp.state().browserClosedCalls).toBe(1);
      expect(killedPids).toEqual([]);
    } finally {
      cdp.server.stop(true);
    }
  }, 20_000);

  test("openLoggedInTab falls back to killTreeImpl on last tab close and never kills external Chrome", async () => {
    const dir = makeTemp("w14-kill-");
    const fakeChrome = join(dir, "chrome.exe");
    writeFileSync(fakeChrome, "");
    const profileDir = join(dir, "profile");
    const cdp = startMockCdpServer();
    const killedPids: number[] = [];

    try {
      cdp.setAllowBrowserWs(false);
      const tab1 = await openLoggedInTab("https://fab.example", {
        chrome: fakeChrome,
        port: cdp.server.port,
        profileDir,
        spawnImpl: (() => {
          cdp.setUp(true);
          return makeFakeChild(88142);
        }) as unknown as typeof spawn,
        killTreeImpl: (pid) => killedPids.push(pid),
        upPollAttempts: 3,
        readyPollAttempts: 2,
        pollIntervalMs: 1,
        shutdownTimeoutMs: 100,
      });
      const tab2 = await openLoggedInTab("https://mixamo.example", {
        chrome: fakeChrome,
        port: cdp.server.port,
        profileDir,
        spawnImpl: (() => makeFakeChild(88199)) as unknown as typeof spawn,
        upPollAttempts: 3,
        readyPollAttempts: 2,
        pollIntervalMs: 1,
        shutdownTimeoutMs: 100,
      });

      await tab1.close(false);
      expect(killedPids).toEqual([]);

      await tab2.close(false);
      expect(killedPids).toEqual([88142]);

      cdp.setAllowBrowserWs(true);
      cdp.setUp(true);
      const extKilled: number[] = [];
      const extTab = await openLoggedInTab("https://external.example", {
        chrome: fakeChrome,
        port: cdp.server.port,
        profileDir,
        spawnImpl: (() => makeFakeChild(88198)) as unknown as typeof spawn,
        killTreeImpl: (pid) => extKilled.push(pid),
        upPollAttempts: 2,
        readyPollAttempts: 2,
        pollIntervalMs: 1,
        shutdownTimeoutMs: 100,
      });
      await extTab.close(false);
      await closeActiveBrowsers();
      expect(cdp.state().browserClosedCalls).toBe(0);
      expect(extKilled).toEqual([]);

      cdp.setUp(false);
      cdp.setFailNewTab(true);
      await expect(
        openLoggedInTab("https://fail-new.example", {
          chrome: fakeChrome,
          port: cdp.server.port,
          profileDir,
          spawnImpl: (() => {
            cdp.setUp(true);
            return makeFakeChild(88143);
          }) as unknown as typeof spawn,
          upPollAttempts: 3,
          readyPollAttempts: 2,
          pollIntervalMs: 1,
          shutdownTimeoutMs: 100,
        }),
      ).rejects.toThrow("Chrome failed to open tab");
      expect(cdp.state().browserClosedCalls).toBe(1);

      cdp.setFailNewTab(false);
      const keptTab = await openLoggedInTab("https://keep.example", {
        chrome: fakeChrome,
        port: cdp.server.port,
        profileDir,
        spawnImpl: (() => {
          cdp.setUp(true);
          return makeFakeChild(88144);
        }) as unknown as typeof spawn,
        upPollAttempts: 3,
        readyPollAttempts: 2,
        pollIntervalMs: 1,
        shutdownTimeoutMs: 100,
      });
      await keptTab.close(true);
      cdp.clearTargets();
      await closeActiveBrowsers();
      expect(cdp.state().browserClosedCalls).toBe(2);
    } finally {
      cdp.server.stop(true);
    }
  }, 20_000);

  test("writeResponseToFile cancels reader on mid-download write error and skips cancel on completion", async () => {
    const dir = makeTemp("w14-stream-");
    const events: string[] = [];
    const badFile = join(dir, "fail.bin");
    const badResponse = {
      body: {
        getReader() {
          return {
            async read() {
              return { done: false, value: { byteLength: 4 } };
            },
            async cancel() {
              events.push("cancel");
            },
            releaseLock() {
              events.push("releaseLock");
            },
          };
        },
      },
    } as unknown as Response;

    await expect(writeResponseToFile(badResponse, badFile, "fail.bin")).rejects.toThrow();
    expect(events).toEqual(["cancel", "releaseLock"]);
    expect(existsSync(badFile)).toBe(false);
    expect(readdirSync(dir).filter((f) => f.includes(".part"))).toEqual([]);

    const okEvents: string[] = [];
    const okFile = join(dir, "ok.bin");
    let step = 0;
    const okResponse = {
      body: {
        getReader() {
          return {
            async read() {
              if (step++ === 0) return { done: false, value: new TextEncoder().encode("ok") };
              return { done: true, value: undefined };
            },
            async cancel() {
              okEvents.push("cancel");
            },
            releaseLock() {
              okEvents.push("releaseLock");
            },
          };
        },
      },
    } as unknown as Response;

    await writeResponseToFile(okResponse, okFile, "ok.bin", 2);
    expect(okEvents).toEqual(["releaseLock"]);
    expect(readFileSync(okFile, "utf8")).toBe("ok");
  });

  test("openIndex closes sqlite Database handle if asset_errors DDL throws", () => {
    const dir = makeTemp("w14-store-");
    const dbPath = join(dir, "index.sqlite");
    const origRun = Database.prototype.run;
    const runSpy = spyOn(Database.prototype, "run").mockImplementation(function (
      this: Database,
      sql: string,
      ...rest: unknown[]
    ) {
      if (sql.includes("asset_errors")) {
        throw new Error("simulated asset_errors DDL failure");
      }
      return origRun.apply(this, [sql, ...rest] as Parameters<typeof origRun>);
    });
    const closeSpy = spyOn(Database.prototype, "close");

    try {
      expect(() => openIndex(dbPath)).toThrow("simulated asset_errors DDL failure");
      expect(closeSpy).toHaveBeenCalledTimes(1);
    } finally {
      runSpy.mockRestore();
      closeSpy.mockRestore();
    }

    const reopened = openIndex(dbPath);
    reopened.close();
  });
});
