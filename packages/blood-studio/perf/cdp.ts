import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as killProcessModule from "../../live-studio/src/kill-process.mjs";

const { attachChildToKillOnExit, killProcessTree } = killProcessModule as unknown as {
  attachChildToKillOnExit(pid: number): boolean;
  killProcessTree(pid: number, fallbackKill: () => void): void;
};

export type CdpParams = Record<string, unknown>;
type Listener = (params: any, sessionId: string | undefined) => void;

export interface Cdp {
  send<T = any>(method: string, params?: CdpParams, sessionId?: string, timeoutMs?: number): Promise<T>;
  on(method: string, listener: Listener): () => void;
  close(): void;
}

export async function connectCdp(wsUrl: string): Promise<Cdp> {
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`CDP open timed out: ${wsUrl}`)), 15_000);
    ws.addEventListener("open", () => (clearTimeout(timer), done()), { once: true });
    ws.addEventListener("error", () => (clearTimeout(timer), fail(new Error("CDP open failed"))), {
      once: true,
    });
  });

  let nextId = 1;
  let closed = false;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  const listeners = new Map<string, Set<Listener>>();
  const failAll = (reason: string) => {
    closed = true;
    for (const call of pending.values()) call.reject(new Error(reason));
    pending.clear();
  };
  ws.addEventListener("close", () => failAll("CDP socket closed"));
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id !== undefined) {
      const call = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) call?.reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else call?.resolve(msg.result);
      return;
    }
    for (const fn of listeners.get(msg.method) ?? []) fn(msg.params, msg.sessionId);
  });

  return {
    send(method, params = {}, sessionId, timeoutMs = 60_000) {
      if (closed) return Promise.reject(new Error("CDP socket closed"));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP call timed out after ${timeoutMs}ms: ${method}`));
        }, timeoutMs);
        pending.set(id, {
          resolve: (v) => (clearTimeout(timer), resolve(v)),
          reject: (e) => (clearTimeout(timer), reject(e)),
        });
        ws.send(JSON.stringify({ id, method, params, sessionId }));
      });
    },
    on(method, listener) {
      let set = listeners.get(method);
      if (!set) listeners.set(method, (set = new Set()));
      set.add(listener);
      return () => set.delete(listener);
    },
    close() {
      closed = true;
      ws.close();
    },
  };
}

export function findChrome(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
  ];
  const found = candidates.find((path) => path && existsSync(path));
  if (!found) throw new Error("Chrome not found; pass --chrome <path> or set CHROME_PATH");
  return found;
}

export interface Browser {
  cdp: Cdp;
  close(): Promise<void>;
}

export async function launchChrome(opts: {
  chrome: string;
  headed: boolean;
  width: number;
  height: number;
}): Promise<Browser> {
  const userDataDir = mkdtempSync(join(tmpdir(), "blood-bench-"));
  const proc = spawn(
    opts.chrome,
    [
      ...(opts.headed ? [] : ["--headless=new"]),
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      `--window-size=${opts.width},${opts.height}`,
      "--use-angle=d3d11",
      "--enable-gpu",
      "--ignore-gpu-blocklist",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-default-apps",
      "--disable-extensions",
      "--disable-component-extensions-with-background-pages",
      "--disable-sync",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-features=Translate,OptimizationHints,MediaRouter",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  if (proc.pid) attachChildToKillOnExit(proc.pid);

  const exited = new Promise<void>((done) => proc.once("exit", () => done()));
  let cdp: Cdp | undefined;
  const close = async () => {
    await cdp?.send("Browser.close", {}, undefined, 5_000).catch(() => {});
    cdp?.close();
    await Promise.race([exited, Bun.sleep(10_000)]);
    if (proc.pid && proc.exitCode === null) killProcessTree(proc.pid, () => proc.kill());
    await Bun.sleep(1000);
    try {
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (err) {
      console.error(`[bench] could not remove ${userDataDir}: ${(err as Error).message}`);
    }
  };

  try {
    const wsUrl = await new Promise<string>((done, fail) => {
      let log = "";
      const timer = setTimeout(() => fail(new Error(`Chrome did not start:\n${log}`)), 30_000);
      proc.once("exit", (code) => (clearTimeout(timer), fail(new Error(`Chrome exited ${code}:\n${log}`))));
      proc.stderr!.on("data", (chunk) => {
        log = (log + chunk).slice(-4000);
        const match = /DevTools listening on (ws:\/\/\S+)/.exec(log);
        if (match) {
          clearTimeout(timer);
          done(match[1]);
        }
      });
    });
    cdp = await connectCdp(wsUrl);
    return { cdp, close };
  } catch (err) {
    await close();
    throw err;
  }
}

export async function attachChrome(endpoint: string): Promise<Browser> {
  const res = await fetch(new URL("/json/version", endpoint), { signal: AbortSignal.timeout(10_000) });
  const { webSocketDebuggerUrl } = (await res.json()) as { webSocketDebuggerUrl: string };
  const ws = new URL(webSocketDebuggerUrl);
  const http = new URL(endpoint);
  ws.host = http.host;
  const cdp = await connectCdp(ws.href);
  return { cdp, close: async () => cdp.close() };
}
