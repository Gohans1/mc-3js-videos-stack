import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

type KillProcessMod = {
  killProcessTree: (pid: number, fallbackKill: () => void) => void;
};
let killProcessModPromise: Promise<KillProcessMod> | undefined;
const loadKillProcess = () =>
  (killProcessModPromise ??= import(
    new URL("../../packages/live-studio/src/kill-process.mjs", import.meta.url).href
  ) as Promise<KillProcessMod>);

export function parseBrowserPort(raw: string | undefined, fallback = 9334): number {
  const trimmed = raw?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return fallback;
  const n = Number.parseInt(trimmed, 10);
  return n >= 1024 && n <= 65535 ? n : fallback;
}

export function resolveChromeBinary(
  candidate: string,
  which: (cmd: string) => string | null = (cmd) =>
    typeof Bun !== "undefined" ? Bun.which(cmd) : null,
): string | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  if (existsSync(trimmed)) return trimmed;
  if (!/[\\/]/.test(trimmed)) return which(trimmed) ?? null;
  return null;
}

export const BROWSER_PORT = parseBrowserPort(process.env.REAL_BROWSER_PORT, 9334);
export const BROWSER_PROFILE =
  process.env.REAL_BROWSER_PROFILE ?? join(homedir(), ".agent-browser/profiles/assets");
const CHROME =
  process.env.REAL_BROWSER_CHROME ??
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    join(process.env.LOCALAPPDATA ?? "", "Google/Chrome/Application/chrome.exe"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
  ].find((path) => existsSync(path)) ??
  "chrome";
const BASE = `http://127.0.0.1:${BROWSER_PORT}`;
const CLOSED = "Chrome closed the connection (closed or crashed): rerun to go on where it stopped";
const ERROR_CLOSED = "Chrome WebSocket error (connection lost): rerun to go on where it stopped";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const browserUp = (baseUrl = BASE, fetchImpl: typeof fetch = fetch) =>
  fetchImpl(`${baseUrl}/json/version`, { signal: AbortSignal.timeout(2000) }).then(
    (r) => r.ok,
    () => false,
  );

type JsonListTarget = { id?: string; type?: string; url?: string };

export async function hasActiveNonBlankTabs(
  baseUrl: string,
  timeoutMs = 2_000,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean | null> {
  try {
    const res = await fetchImpl(`${baseUrl}/json/list`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const list = (await res.json()) as JsonListTarget[];
    if (!Array.isArray(list)) return null;
    return list.some(
      (t) =>
        t?.type === "page" &&
        typeof t.url === "string" &&
        t.url.length > 0 &&
        t.url !== "about:blank" &&
        !t.url.startsWith("chrome://newtab"),
    );
  } catch {
    return null;
  }
}

const isPidAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
};

async function withProfileLock<T>(
  profileDir: string,
  fn: () => Promise<T>,
  timeoutMs = 15_000,
): Promise<T> {
  const lockPath = `${profileDir}.launch.lock`;
  mkdirSync(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      const fd = openSync(lockPath, "wx");
      try {
        writeSync(fd, `${process.pid}\n`);
      } finally {
        closeSync(fd);
      }
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "EEXIST") throw err;
      let stale = false;
      try {
        const owner = Number.parseInt(readFileSync(lockPath, "utf8").trim(), 10);
        if (Number.isInteger(owner) && !isPidAlive(owner)) stale = true;
      } catch {
        stale = true;
      }
      if (stale) {
        rmSync(lockPath, { force: true });
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for Chrome profile lock (${lockPath})`);
      }
      await sleep(50);
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lockPath, { force: true });
  }
}

const normalizeProfileKey = (profileDir: string): string => {
  const resolved = resolve(profileDir);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
};

type LaunchedBrowser = {
  profileDir: string;
  baseUrl: string;
  child: ChildProcess | null;
  fetchImpl: typeof fetch;
  killTreeImpl?: OpenLoggedInTabOptions["killTreeImpl"];
  shutdownTimeoutMs: number;
};

const inFlightLaunches = new Map<string, Promise<ChildProcess | null>>();
const launchedBrowsers = new Map<string, LaunchedBrowser>();

export type Cdp = {
  send: (method: string, params?: object, timeoutMs?: number) => Promise<any>;
  close: () => void;
};

export type ConnectOptions = {
  openTimeoutMs?: number;
};

export async function connect(wsUrl: string, opts: ConnectOptions = {}): Promise<Cdp> {
  const openTimeoutMs = opts.openTimeoutMs ?? 15_000;
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((ok, no) => {
    if (ws.readyState === WebSocket.OPEN) {
      ok();
      return;
    }
    if (ws.readyState === WebSocket.CLOSING || ws.readyState === WebSocket.CLOSED) {
      no(new Error(`cannot reach Chrome at ${wsUrl} (closed)`));
      return;
    }
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      ws.onopen = null;
      ws.onerror = null;
      ws.onclose = null;
    };
    const failOpen = (reason: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        ws.close();
      } catch {}
      no(new Error(`cannot reach Chrome at ${wsUrl} (${reason})`));
    };
    const timer = setTimeout(() => failOpen(`timed out after ${openTimeoutMs} ms`), openTimeoutMs);
    ws.onopen = () => {
      if (settled) return;
      settled = true;
      cleanup();
      ok();
    };
    ws.onerror = () => failOpen("error");
    ws.onclose = () => failOpen("closed");
  });

  let last = 0;
  let closedReason: string | null = ws.readyState === WebSocket.OPEN ? null : CLOSED;
  const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  const rejectAll = (reason: string) => {
    if (closedReason === null) closedReason = reason;
    for (const [id, w] of waiting) {
      waiting.delete(id);
      w.no(new BrowserBlocked(closedReason, false));
    }
  };
  ws.onclose = () => rejectAll(CLOSED);
  ws.onerror = () => rejectAll(ERROR_CLOSED);
  ws.onmessage = (m) => {
    let msg: { id?: number; error?: { message: string }; result?: unknown };
    try {
      msg = JSON.parse(String(m.data));
    } catch {
      return;
    }
    if (msg.id === undefined) return;
    const w = waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    if (msg.error) w.no(new Error(msg.error.message));
    else w.ok(msg.result);
  };
  return {
    send: (method, params = {}, timeoutMs = 300_000) =>
      new Promise((ok, no) => {
        if (closedReason !== null || ws.readyState !== WebSocket.OPEN) {
          return no(new BrowserBlocked(closedReason ?? CLOSED, false));
        }
        const id = ++last;
        const timer = setTimeout(() => {
          waiting.delete(id);
          no(new Error(`Chrome did not answer ${method} within ${timeoutMs} ms`));
        }, timeoutMs);
        const entry = {
          ok: (v: unknown) => {
            clearTimeout(timer);
            ok(v);
          },
          no: (e: Error) => {
            clearTimeout(timer);
            no(e);
          },
        };
        waiting.set(id, entry);
        try {
          ws.send(JSON.stringify({ id, method, params }));
        } catch (err) {
          waiting.delete(id);
          entry.no(err instanceof Error ? err : new Error(String(err)));
        }
      }),
    close: () => {
      rejectAll(CLOSED);
      try {
        ws.close();
      } catch {}
    },
  };
}

export type Tab = {
  evaluate: <T>(fn: string, ...args: unknown[]) => Promise<T>;
  close: (keepBrowser?: boolean) => Promise<void>;
};

export type OpenLoggedInTabOptions = {
  chrome?: string;
  port?: number;
  profileDir?: string;
  spawnImpl?: typeof spawn;
  fetchImpl?: typeof fetch;
  whichImpl?: (cmd: string) => string | null;
  killTreeImpl?: (pid: number, fallbackKill: () => void) => void;
  upPollAttempts?: number;
  readyPollAttempts?: number;
  pollIntervalMs?: number;
  shutdownTimeoutMs?: number;
};

const activeCleanups = new Set<() => Promise<void>>();

export async function closeActiveBrowsers(): Promise<void> {
  const fns = [...activeCleanups];
  await Promise.all(fns.map((fn) => fn().catch(() => undefined)));
  const remaining = [...launchedBrowsers.entries()];
  await Promise.all(
    remaining.map(([profileKey, owned]) =>
      shutdownLaunchedBrowser(profileKey, owned.profileDir).catch(() => undefined),
    ),
  );
}

async function terminateChild(
  child: ChildProcess | null,
  killTreeImpl?: OpenLoggedInTabOptions["killTreeImpl"],
): Promise<void> {
  if (!child?.pid || child.exitCode !== null) return;
  let killTree = killTreeImpl;
  if (!killTree) {
    try {
      ({ killProcessTree: killTree } = await loadKillProcess());
    } catch {}
  }
  if (killTree) {
    killTree(child.pid, () => {
      try {
        child.kill();
      } catch {}
    });
  } else {
    try {
      child.kill();
    } catch {}
  }
}

async function closeOrTerminateBrowser(
  owned: Pick<LaunchedBrowser, "baseUrl" | "child" | "fetchImpl" | "killTreeImpl" | "shutdownTimeoutMs">,
  killTreeImpl?: OpenLoggedInTabOptions["killTreeImpl"],
): Promise<void> {
  let cdpClosed = false;
  const version = await owned
    .fetchImpl(`${owned.baseUrl}/json/version`, {
      signal: AbortSignal.timeout(owned.shutdownTimeoutMs),
    })
    .then((r) => (r.ok ? r.json() : undefined))
    .catch(() => undefined);
  if (version?.webSocketDebuggerUrl) {
    let browser: Cdp | null = null;
    try {
      browser = await connect(version.webSocketDebuggerUrl, {
        openTimeoutMs: owned.shutdownTimeoutMs,
      });
      await browser.send("Browser.close", {}, owned.shutdownTimeoutMs);
      cdpClosed = true;
    } catch {
    } finally {
      browser?.close();
    }
  }
  if (!cdpClosed) {
    await terminateChild(owned.child, killTreeImpl ?? owned.killTreeImpl);
  }
}

async function shutdownLaunchedBrowser(
  profileKey: string,
  profileDir: string,
  overrides?: {
    fetchImpl?: typeof fetch;
    killTreeImpl?: OpenLoggedInTabOptions["killTreeImpl"];
    shutdownTimeoutMs?: number;
  },
): Promise<void> {
  if (!launchedBrowsers.has(profileKey)) return;
  await withProfileLock(profileDir, async () => {
    const owned = launchedBrowsers.get(profileKey);
    if (!owned) return;
    const fetchImpl = overrides?.fetchImpl ?? owned.fetchImpl;
    const shutdownTimeoutMs = overrides?.shutdownTimeoutMs ?? owned.shutdownTimeoutMs;
    const otherActive = await hasActiveNonBlankTabs(
      owned.baseUrl,
      shutdownTimeoutMs,
      fetchImpl,
    );
    if (otherActive === true) return;
    try {
      await closeOrTerminateBrowser(
        {
          ...owned,
          fetchImpl,
          shutdownTimeoutMs,
        },
        overrides?.killTreeImpl,
      );
    } finally {
      launchedBrowsers.delete(profileKey);
    }
  }).catch(() => undefined);
}

export async function openLoggedInTab(
  url: string,
  opts: OpenLoggedInTabOptions = {},
): Promise<Tab> {
  const port = opts.port ?? BROWSER_PORT;
  const profileDir = opts.profileDir ?? BROWSER_PROFILE;
  const profileKey = normalizeProfileKey(profileDir);
  const baseUrl = `http://127.0.0.1:${port}`;
  const chromeCandidate = opts.chrome ?? CHROME;
  const spawnFn = opts.spawnImpl ?? spawn;
  const fetchFn = opts.fetchImpl ?? fetch;
  const pollIntervalMs = opts.pollIntervalMs ?? 500;
  const upPollAttempts = opts.upPollAttempts ?? 40;
  const readyPollAttempts = opts.readyPollAttempts ?? 120;
  const shutdownTimeoutMs = opts.shutdownTimeoutMs ?? 2_000;

  let targetId: string | null = null;
  let page: Cdp | null = null;
  let closed = false;

  const ensureBrowserLaunched = async (): Promise<void> => {
    const inflight = inFlightLaunches.get(profileKey);
    if (inflight) {
      await inflight;
      return;
    }
    const run = withProfileLock(profileDir, async () => {
      if (await browserUp(baseUrl, fetchFn)) return null;
      const resolvedChrome = resolveChromeBinary(chromeCandidate, opts.whichImpl);
      if (!resolvedChrome) {
        throw new Error(
          `no Chrome at ${chromeCandidate}: install Google Chrome or set REAL_BROWSER_CHROME`,
        );
      }
      let exitedEarly = false;
      let spawnError: Error | null = null;
      const spawned = spawnFn(
        resolvedChrome,
        [
          `--remote-debugging-port=${port}`,
          `--user-data-dir=${profileDir}`,
          "--no-first-run",
          "--no-default-browser-check",
        ],
        {
          detached: true,
          stdio: "ignore",
        },
      );
      launchedBrowsers.set(profileKey, {
        profileDir,
        baseUrl,
        child: spawned,
        fetchImpl: fetchFn,
        killTreeImpl: opts.killTreeImpl,
        shutdownTimeoutMs,
      });
      spawned.once?.("error", (err: Error) => {
        spawnError = err;
        exitedEarly = true;
      });
      spawned.once?.("exit", () => {
        exitedEarly = true;
      });
      spawned.unref?.();
      for (let i = 0; i < upPollAttempts && !spawnError && !(await browserUp(baseUrl, fetchFn)); i++) {
        if (exitedEarly || (spawned.exitCode !== null && spawned.exitCode !== undefined)) break;
        await sleep(pollIntervalMs);
      }
      if (spawnError) {
        throw new BrowserBlocked(
          `failed to start Chrome (${resolvedChrome}): ${(spawnError as Error).message}`,
          false,
        );
      }
      if (!(await browserUp(baseUrl, fetchFn))) {
        throw new BrowserBlocked(
          `Chrome did not open its debug port ${port}: close every Chrome window using the profile ${profileDir}, then rerun`,
          false,
        );
      }
      return spawned;
    });
    inFlightLaunches.set(profileKey, run);
    try {
      await run;
    } finally {
      if (inFlightLaunches.get(profileKey) === run) {
        inFlightLaunches.delete(profileKey);
      }
    }
  };

  const closeTabAndBrowser = async (keepBrowser = false) => {
    if (closed) return;
    closed = true;
    activeCleanups.delete(forceClose);
    page?.close();
    page = null;
    if (keepBrowser) return;
    if (targetId) {
      await fetchFn(`${baseUrl}/json/close/${targetId}`, {
        signal: AbortSignal.timeout(shutdownTimeoutMs),
      }).catch(() => undefined);
      targetId = null;
    }
    await shutdownLaunchedBrowser(profileKey, profileDir, {
      fetchImpl: fetchFn,
      killTreeImpl: opts.killTreeImpl,
      shutdownTimeoutMs,
    });
  };
  const forceClose = () => closeTabAndBrowser(false);
  activeCleanups.add(forceClose);

  try {
    await ensureBrowserLaunched();
    const res = await fetchFn(`${baseUrl}/json/new?${url}`, {
      method: "PUT",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Chrome failed to open tab (${res.status})`);
    const target = (await res.json()) as { id?: string; webSocketDebuggerUrl: string };
    targetId = target.id ?? null;
    page = await connect(target.webSocketDebuggerUrl);
    const evaluate = async <T>(fn: string, ...args: unknown[]): Promise<T> => {
      if (!page) throw new BrowserBlocked(CLOSED, false);
      const r = await page.send("Runtime.evaluate", {
        expression: `(${fn})(...${JSON.stringify(args)})`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails)
        throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value as T;
    };
    const origin = new URL(url).origin;
    for (let i = 0; i < readyPollAttempts; i++) {
      const ready = await evaluate<boolean>(
        "(o, settled) => document.readyState === 'complete' && (location.origin === o || settled)",
        origin,
        i >= 20,
      ).catch(() => false);
      if (ready) break;
      await sleep(pollIntervalMs);
    }
    return {
      evaluate,
      close: closeTabAndBrowser,
    };
  } catch (err) {
    await closeTabAndBrowser(false);
    throw err;
  }
}

export class BrowserBlocked extends Error {
  constructor(
    message: string,
    readonly keepOpen: boolean,
  ) {
    super(message);
  }
}

export class LoginNeeded extends BrowserBlocked {}

export const loginNeeded = (site: string) =>
  new LoginNeeded(
    `not logged into ${site} in the Chrome profile ${BROWSER_PROFILE}: log in there once in the window that opened (or run "${CHROME}" --remote-debugging-port=${BROWSER_PORT} --user-data-dir="${BROWSER_PROFILE}"), then rerun`,
    true,
  );
