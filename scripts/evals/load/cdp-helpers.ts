import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

export const isChildExited = (c: Pick<ChildProcess, "exitCode" | "signalCode">): boolean =>
  c.exitCode !== null || c.signalCode !== null;

export async function stopChildProcess(
  c: ChildProcess,
  opts: {
    timeoutMs?: number;
    killTree?: (pid: number, fallbackKill: () => void) => void;
    failedSpawn?: boolean;
  } = {},
): Promise<void> {
  if (opts.failedSpawn || isChildExited(c)) return;
  const timeoutMs = opts.timeoutMs ?? 3000;
  await new Promise<void>((done) => {
    if (opts.failedSpawn || isChildExited(c)) return done();
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      c.off("exit", finish);
      c.off("error", finish);
      done();
    };
    const timer = setTimeout(finish, timeoutMs);
    c.once("exit", finish);
    c.once("error", finish);
    if (c.pid && opts.killTree) opts.killTree(c.pid, () => c.kill());
    else c.kill();
  });
}

export async function waitForChromePortFile(
  chrome: ChildProcess,
  portFile: string,
  opts: {
    pollMs?: number;
    maxAttempts?: number;
    getSpawnError?: () => Error | null;
  } = {},
): Promise<[string, string]> {
  const pollMs = opts.pollMs ?? 100;
  const maxAttempts = opts.maxAttempts ?? 300;
  let localSpawnError: Error | null = null;
  const onError = (err: Error) => {
    localSpawnError = err;
  };
  chrome.once("error", onError);
  try {
    for (let i = 0; !existsSync(portFile) || !readFileSync(portFile, "utf8").includes("\n"); i++) {
      const spawnErr = opts.getSpawnError?.() ?? localSpawnError;
      if (spawnErr) {
        throw new Error(`Chrome failed to start: ${spawnErr.message}`);
      }
      if (isChildExited(chrome)) {
        const status = chrome.signalCode ? `signal ${chrome.signalCode}` : String(chrome.exitCode);
        throw new Error(`Chrome exited (${status}) before listening`);
      }
      if (i > maxAttempts) throw new Error(`Chrome: no ${portFile} after 30 s`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
    const [port = "", path = ""] = readFileSync(portFile, "utf8").trim().split("\n");
    return [port, path];
  } finally {
    chrome.off("error", onError);
  }
}

export type Msg = {
  id?: number;
  method?: string;
  params?: any;
  result?: any;
  error?: any;
  sessionId?: string;
};

export const waitOutput = (p: ChildProcess, pattern: RegExp, ms: number, what: string) =>
  new Promise<RegExpMatchArray>((done, fail) => {
    let seen = "";
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      p.stdout?.off("data", read);
      p.stderr?.off("data", read);
      p.off("exit", onExit);
      p.off("error", onError);
      p.stdout?.resume();
      p.stderr?.resume();
    };
    const finish = (err: Error | null, match?: RegExpMatchArray) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) fail(err);
      else done(match!);
    };
    const timer = setTimeout(
      () => finish(new Error(`${what}: nothing after ${ms / 1000} s\n${seen}`)),
      ms,
    );
    const read = (b: Buffer) => {
      seen += b.toString();
      const m = seen.match(pattern);
      if (m) finish(null, m);
    };
    const onExit = (code: number | null, signal: ChildProcess["signalCode"]) =>
      finish(new Error(`${what} exited (${code ?? signal})\n${seen}`));
    const onError = (err: Error) =>
      finish(new Error(`${what} error (${err.message})\n${seen}`));
    p.stdout?.on("data", read);
    p.stderr?.on("data", read);
    p.on("exit", onExit);
    p.on("error", onError);
  });

export const waitSocketOpen = (sock: WebSocket, timeoutMs = 15_000) =>
  new Promise<void>((done, fail) => {
    if (sock.readyState === WebSocket.OPEN) {
      done();
      return;
    }
    if (sock.readyState === WebSocket.CLOSING || sock.readyState === WebSocket.CLOSED) {
      fail(new Error("DevTools WebSocket closed before opening"));
      return;
    }
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      sock.removeEventListener("open", onOpen);
      sock.removeEventListener("error", onError);
      sock.removeEventListener("close", onClose);
    };
    const settle = (err?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) {
        try {
          sock.close();
        } catch {}
        fail(err);
      } else {
        done();
      }
    };
    const onOpen = () => settle();
    const onError = () => settle(new Error("DevTools WebSocket error before opening"));
    const onClose = () => settle(new Error("DevTools WebSocket closed before opening"));
    const timer = setTimeout(
      () => settle(new Error(`DevTools WebSocket did not open after ${timeoutMs} ms`)),
      timeoutMs,
    );
    sock.addEventListener("open", onOpen);
    sock.addEventListener("error", onError);
    sock.addEventListener("close", onClose);
  });

export const createCdpClient = (sock: WebSocket, sendTimeoutMs = 60_000) => {
  let next = 0;
  let closedReason: string | null =
    sock.readyState === WebSocket.OPEN ? null : "DevTools WebSocket is not open";
  const pending = new Map<number, { done: (v: any) => void; fail: (e: Error) => void }>();
  const listeners = new Set<(m: Msg) => void>();

  const rejectAll = (reason: string) => {
    if (closedReason === null) closedReason = reason;
    for (const [id, entry] of pending) {
      pending.delete(id);
      entry.fail(new Error(reason));
    }
  };

  sock.addEventListener("close", (e) => {
    const code = (e as CloseEvent).code;
    const reason = (e as CloseEvent).reason;
    rejectAll(`DevTools WebSocket closed (${code ?? "unknown"}${reason ? `: ${reason}` : ""})`);
  });
  sock.addEventListener("error", () => {
    rejectAll("DevTools WebSocket error");
  });
  sock.addEventListener("message", (e) => {
    const m: Msg = JSON.parse(String(e.data));
    if (m.id !== undefined) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p?.fail(new Error(`${m.error.message}`));
      else p?.done(m.result);
    } else {
      for (const l of listeners) l(m);
    }
  });

  const send = (method: string, params: object = {}, sessionId?: string): Promise<any> =>
    new Promise((done, fail) => {
      if (closedReason !== null || sock.readyState !== WebSocket.OPEN) {
        fail(new Error(`${method}: ${closedReason ?? "DevTools WebSocket is not open"}`));
        return;
      }
      const id = ++next;
      const timer = setTimeout(() => {
        pending.delete(id);
        fail(new Error(`${method}: no DevTools reply after ${sendTimeoutMs / 1000} s`));
      }, sendTimeoutMs);
      const entry = {
        done: (value: any) => {
          clearTimeout(timer);
          done(value);
        },
        fail: (error: Error) => {
          clearTimeout(timer);
          fail(new Error(`${method}: ${error.message}`));
        },
      };
      pending.set(id, entry);
      try {
        sock.send(JSON.stringify({ id, method, params, sessionId }));
      } catch (err) {
        pending.delete(id);
        entry.fail(err instanceof Error ? err : new Error(String(err)));
      }
    });

  return { send, listeners, close: () => sock.close() };
};
