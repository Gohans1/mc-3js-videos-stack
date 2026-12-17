import { afterEach, describe, expect, test } from "bun:test";
import type { ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BrowserBlocked,
  closeActiveBrowsers,
  connect,
  openLoggedInTab,
} from "../real-asset/browser.ts";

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

afterEach(async () => {
  await closeActiveBrowsers().catch(() => undefined);
  while (temps.length) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("wave5 scripts hardening", () => {
  test("connect rejects stalled handshakes on openTimeoutMs and rejects closed upgrades immediately", async () => {
    const stalledSockets: Socket[] = [];
    const blackhole = createServer((socket) => {
      stalledSockets.push(socket);
    });
    await new Promise<void>((resolve) => blackhole.listen(0, "127.0.0.1", resolve));
    const blackholeAddr = blackhole.address() as { port: number };
    try {
      await expect(
        connect(`ws://127.0.0.1:${blackholeAddr.port}/devtools/browser/1`, { openTimeoutMs: 50 }),
      ).rejects.toThrow("timed out after 50 ms");
    } finally {
      for (const s of stalledSockets) s.destroy();
      blackhole.close();
    }

    const closingServer = createServer((socket) => {
      socket.end();
    });
    await new Promise<void>((resolve) => closingServer.listen(0, "127.0.0.1", resolve));
    const closingAddr = closingServer.address() as { port: number };
    try {
      await expect(
        connect(`ws://127.0.0.1:${closingAddr.port}/devtools/browser/2`, { openTimeoutMs: 2000 }),
      ).rejects.toThrow("cannot reach Chrome at");
    } finally {
      closingServer.close();
    }
  });

  test("connect handles per-call timeoutMs, post-open close, post-open error, and send throw cleanup", async () => {
    let serverWs: { close: (code?: number, reason?: string) => void } | null = null;
    const server = Bun.serve({
      port: 0,
      fetch(req, srv) {
        if (srv.upgrade(req)) return;
        return new Response("ok");
      },
      websocket: {
        open(ws) {
          serverWs = ws;
        },
        message(ws, raw) {
          const msg = JSON.parse(String(raw)) as { id: number; method: string };
          if (msg.method === "Browser.getVersion") {
            ws.send(JSON.stringify({ id: msg.id, result: { product: "Chrome/Test" } }));
          } else if (msg.method === "Trigger.close") {
            serverWs?.close(1011, "chrome crashed");
          }
        },
      },
    });

    try {
      const cdp = await connect(`ws://127.0.0.1:${server.port}/ws`, { openTimeoutMs: 2000 });
      expect(await cdp.send("Browser.getVersion")).toEqual({ product: "Chrome/Test" });
      await expect(cdp.send("Slow.method", {}, 40)).rejects.toThrow(
        "Chrome did not answer Slow.method within 40 ms",
      );

      const inFlight = cdp.send("Page.hangForever").catch((err: Error) => err);
      const trigger = cdp.send("Trigger.close").catch((err: Error) => err);
      const [inFlightErr, triggerErr] = await Promise.all([inFlight, trigger]);
      expect(inFlightErr).toBeInstanceOf(BrowserBlocked);
      expect(triggerErr).toBeInstanceOf(BrowserBlocked);
      await expect(cdp.send("Browser.getVersion")).rejects.toThrow(BrowserBlocked);
    } finally {
      server.stop(true);
    }

    const OrigWebSocket = globalThis.WebSocket;
    const fakeSock = {
      readyState: 0,
      onopen: null as (() => void) | null,
      onerror: null as (() => void) | null,
      onclose: null as (() => void) | null,
      onmessage: null as ((e: { data: string }) => void) | null,
      throwOnSend: false,
      send(_data: string) {
        if (fakeSock.throwOnSend) throw new Error("socket send failed");
      },
      close() {
        fakeSock.readyState = 3;
      },
    };
    class FakeSocket {
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      constructor(_url: string) {
        queueMicrotask(() => {
          fakeSock.readyState = 1;
          fakeSock.onopen?.();
        });
        return fakeSock as unknown as FakeSocket;
      }
    }

    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
    try {
      const cdp = await connect("ws://127.0.0.1:1/fake", { openTimeoutMs: 2000 });
      expect(fakeSock.onopen).toBeNull();

      fakeSock.throwOnSend = true;
      await expect(cdp.send("Runtime.evaluate", {}, 20)).rejects.toThrow("socket send failed");
      fakeSock.throwOnSend = false;

      const pending = cdp.send("Page.navigate", {}, 5000).catch((err: Error) => err);
      fakeSock.onerror?.();
      const err = await pending;
      expect(err).toBeInstanceOf(BrowserBlocked);
      expect((err as Error).message).toContain("Chrome WebSocket error");
      await expect(cdp.send("Browser.getVersion")).rejects.toThrow(BrowserBlocked);
    } finally {
      globalThis.WebSocket = OrigWebSocket;
    }
  });

  test("closeTabAndBrowser aborts stalled /json/close and falls back to terminateChild when Browser.close or CDP handshake stalls", async () => {
    const dir = makeTemp("w5-browser-shutdown-");
    const fakeChrome = join(dir, "fake-chrome.exe");
    writeFileSync(fakeChrome, "");

    const stalledSockets: Socket[] = [];
    const blackhole = createServer((socket) => {
      stalledSockets.push(socket);
    });
    await new Promise<void>((resolve) => blackhole.listen(0, "127.0.0.1", resolve));
    const blackholePort = (blackhole.address() as { port: number }).port;

    let closeTargetAborted = false;
    let mode: "hang-rpc" | "hang-handshake" = "hang-rpc";
    let up = false;

    const server = Bun.serve({
      port: 0,
      fetch(req, srv) {
        const url = new URL(req.url);
        const path = url.pathname;
        if (path === "/json/version") {
          if (!up) return new Response("starting", { status: 503 });
          const wsUrl =
            mode === "hang-handshake"
              ? `ws://127.0.0.1:${blackholePort}/devtools/browser/1`
              : `ws://${url.host}/devtools/browser/1`;
          return Response.json({ webSocketDebuggerUrl: wsUrl });
        }
        if (path === "/json/new") {
          return Response.json({
            id: "tab-1",
            webSocketDebuggerUrl: `ws://${url.host}/devtools/page/tab-1`,
          });
        }
        if (path === "/json/close/tab-1") {
          return new Promise<Response>((resolve) => {
            req.signal.addEventListener("abort", () => {
              closeTargetAborted = true;
              resolve(new Response("aborted", { status: 499 }));
            });
          });
        }
        if (path.startsWith("/devtools/") && srv.upgrade(req)) return;
        return new Response("not found", { status: 404 });
      },
      websocket: {
        message(ws, raw) {
          const msg = JSON.parse(String(raw)) as { id: number; method: string };
          if (msg.method === "Runtime.evaluate") {
            ws.send(JSON.stringify({ id: msg.id, result: { result: { value: true } } }));
          }
        },
      },
    });

    try {
      const killedRpc: number[] = [];
      const tab1 = await openLoggedInTab("https://example.test", {
        chrome: fakeChrome,
        port: server.port,
        spawnImpl: (() => {
          up = true;
          return makeFakeChild(7101);
        }) as unknown as typeof spawn,
        killTreeImpl: (pid) => killedRpc.push(pid),
        upPollAttempts: 2,
        readyPollAttempts: 2,
        pollIntervalMs: 1,
        shutdownTimeoutMs: 60,
      });
      await tab1.close(false);
      expect(closeTargetAborted).toBe(true);
      expect(killedRpc).toEqual([7101]);

      up = false;
      closeTargetAborted = false;
      mode = "hang-handshake";
      const killedHandshake: number[] = [];
      const tab2 = await openLoggedInTab("https://example.test", {
        chrome: fakeChrome,
        port: server.port,
        spawnImpl: (() => {
          up = true;
          return makeFakeChild(7102);
        }) as unknown as typeof spawn,
        killTreeImpl: (pid) => killedHandshake.push(pid),
        upPollAttempts: 2,
        readyPollAttempts: 2,
        pollIntervalMs: 1,
        shutdownTimeoutMs: 60,
      });
      await tab2.close(false);
      expect(closeTargetAborted).toBe(true);
      expect(killedHandshake).toEqual([7102]);
    } finally {
      for (const s of stalledSockets) s.destroy();
      blackhole.close();
      server.stop(true);
    }
  });
});
