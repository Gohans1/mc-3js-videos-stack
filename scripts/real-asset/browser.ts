import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const BROWSER_PORT = Number(process.env.REAL_BROWSER_PORT ?? 9334);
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const browserUp = () =>
  fetch(`${BASE}/json/version`, { signal: AbortSignal.timeout(2000) }).then(
    (r) => r.ok,
    () => false,
  );

type Cdp = {
  send: (method: string, params?: object) => Promise<any>;
  close: () => void;
};

async function connect(wsUrl: string): Promise<Cdp> {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, no) => {
    ws.onopen = ok;
    ws.onerror = () => no(new Error(`cannot reach Chrome at ${wsUrl}`));
  });
  let last = 0;
  const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  ws.onclose = () => {
    for (const w of waiting.values()) w.no(new BrowserBlocked(CLOSED, false));
    waiting.clear();
  };
  ws.onmessage = (m) => {
    const msg = JSON.parse(String(m.data));
    const w = waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    if (msg.error) w.no(new Error(msg.error.message));
    else w.ok(msg.result);
  };
  return {
    send: (method, params = {}) =>
      new Promise((ok, no) => {
        if (ws.readyState !== WebSocket.OPEN) return no(new BrowserBlocked(CLOSED, false));
        const id = ++last;
        const timer = setTimeout(() => {
          waiting.delete(id);
          no(new Error(`Chrome did not answer ${method} within 5 minutes`));
        }, 300_000);
        waiting.set(id, {
          ok: (v) => (clearTimeout(timer), ok(v)),
          no: (e) => (clearTimeout(timer), no(e)),
        });
        ws.send(JSON.stringify({ id, method, params }));
      }),
    close: () => ws.close(),
  };
}

export type Tab = {
  evaluate: <T>(fn: string, ...args: unknown[]) => Promise<T>;
  close: (keepBrowser?: boolean) => Promise<void>;
};

export async function openLoggedInTab(url: string): Promise<Tab> {
  const launched = !(await browserUp());
  if (launched) {
    if (!existsSync(CHROME))
      throw new Error(`no Chrome at ${CHROME}: install Google Chrome or set REAL_BROWSER_CHROME`);
    spawn(
      CHROME,
      [
        `--remote-debugging-port=${BROWSER_PORT}`,
        `--user-data-dir=${BROWSER_PROFILE}`,
        "--no-first-run",
        "--no-default-browser-check",
      ],
      {
        detached: true,
        stdio: "ignore",
      },
    ).unref();
    for (let i = 0; i < 40 && !(await browserUp()); i++) await sleep(500);
    if (!(await browserUp()))
      throw new BrowserBlocked(
        `Chrome did not open its debug port ${BROWSER_PORT}: close every Chrome window using the profile ${BROWSER_PROFILE}, then rerun`,
        false,
      );
  }
  const target = await (await fetch(`${BASE}/json/new?${url}`, { method: "PUT" })).json();
  const page = await connect(target.webSocketDebuggerUrl);
  const evaluate = async <T>(fn: string, ...args: unknown[]): Promise<T> => {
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
  for (let i = 0; i < 120; i++) {
    const ready = await evaluate<boolean>(
      "(o, settled) => document.readyState === 'complete' && (location.origin === o || settled)",
      origin,
      i >= 20,
    ).catch(() => false);
    if (ready) break;
    await sleep(500);
  }
  return {
    evaluate,
    close: async (keepBrowser = false) => {
      page.close();
      if (keepBrowser) return;
      await fetch(`${BASE}/json/close/${target.id}`).catch(() => undefined);
      if (!launched) return;
      const version = await fetch(`${BASE}/json/version`).then(
        (r) => r.json(),
        () => undefined,
      );
      if (!version) return;
      const browser = await connect(version.webSocketDebuggerUrl);
      await browser.send("Browser.close").catch(() => undefined);
      browser.close();
    },
  };
}

export class BrowserBlocked extends Error {
  constructor(
    message: string,
    readonly keepOpen: boolean,
  ) {
    super(message);
  }
}

export const loginNeeded = (site: string) =>
  new BrowserBlocked(
    `not logged into ${site} in the Chrome profile ${BROWSER_PROFILE}: log in there once in the window that opened (or run "${CHROME}" --remote-debugging-port=${BROWSER_PORT} --user-data-dir="${BROWSER_PROFILE}"), then rerun`,
    true,
  );
