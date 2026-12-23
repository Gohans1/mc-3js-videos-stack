import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { acquireGpuRenderLock } from "../src/gpu-lock.mjs";
import {
  attachChildToKillOnExit,
  killProcessTree,
  killProcessTreeAsync,
} from "../src/kill-process.mjs";

const OBSERVER_INIT_SCRIPT = `
(() => {
  if (window.__PERF_OBS__) return;
  const obs = {
    longTasks: [],
    events: [],
    liveDraws: [],
    reactCommits: 0,
    reactCommitDurationMs: 0,
    consoleErrors: [],
    pageErrors: [],
    reset() {
      this.longTasks.length = 0;
      this.events.length = 0;
      this.liveDraws.length = 0;
      this.reactCommits = 0;
      this.reactCommitDurationMs = 0;
    },
    snapshot() {
      let tbtMs = 0;
      let maxLongTaskMs = 0;
      for (const t of this.longTasks) {
        if (t.duration > 50) tbtMs += t.duration - 50;
        if (t.duration > maxLongTaskMs) maxLongTaskMs = t.duration;
      }
      const eventDurs = this.events.map((e) => e.duration).sort((a, b) => a - b);
      const maxEventMs = eventDurs.length ? eventDurs[eventDurs.length - 1] : 0;
      const p95EventMs = eventDurs.length ? eventDurs[Math.floor((eventDurs.length - 1) * 0.95)] : 0;
      return {
        longTaskCount: this.longTasks.length,
        tbtMs: +tbtMs.toFixed(3),
        maxLongTaskMs: +maxLongTaskMs.toFixed(3),
        eventCount: eventDurs.length,
        maxEventMs: +maxEventMs.toFixed(3),
        p95EventMs: +p95EventMs.toFixed(3),
        liveDraws: [...this.liveDraws],
        reactCommits: this.reactCommits,
        reactCommitDurationMs: +this.reactCommitDurationMs.toFixed(3),
        consoleErrors: [...this.consoleErrors],
        pageErrors: [...this.pageErrors],
      };
    },
  };
  window.__PERF_OBS__ = obs;

  let liveVal = window.__live;
  let prevEma = null;
  try {
    Object.defineProperty(window, "__live", {
      configurable: true,
      enumerable: true,
      get() {
        return liveVal;
      },
      set(v) {
        liveVal = v;
        if (v && typeof v.drawMs === "number") {
          const rawMs =
            typeof v.lastDrawMs === "number"
              ? v.lastDrawMs
              : prevEma === null
                ? v.drawMs / 0.1
                : Math.max(0, (v.drawMs - prevEma * 0.9) / 0.1);
          prevEma = v.drawMs;
          obs.liveDraws.push({
            t: v.t,
            shot: v.shot,
            rawMs: +rawMs.toFixed(3),
            at: performance.now(),
          });
        }
      },
    });
  } catch {}

  if (typeof PerformanceObserver !== "undefined") {
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          obs.longTasks.push({ startTime: e.startTime, duration: e.duration });
        }
      }).observe({ type: "longtask", buffered: true });
    } catch {}
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.interactionId || e.name === "pointerdown" || e.name === "pointerup" || e.name === "click" || e.name === "keydown" || e.name === "keyup" || e.name === "input") {
            obs.events.push({ name: e.name, duration: e.duration, startTime: e.startTime });
          }
        }
      }).observe({ type: "event", durationThreshold: 16, buffered: true });
    } catch {}
  }

  if (!window.__REACT_DEVTOOLS_GLOBAL_HOOK__) {
    const renderers = new Map();
    let nextId = 1;
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      renderers,
      inject(renderer) {
        const id = nextId++;
        renderers.set(id, renderer);
        return id;
      },
      onCommitFiberRoot(_id, root) {
        obs.reactCommits++;
        const d = root?.current?.actualDuration;
        if (typeof d === "number" && Number.isFinite(d)) {
          obs.reactCommitDurationMs += d;
        }
      },
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
    };
  }

  window.addEventListener("error", (e) => {
    obs.pageErrors.push(String(e.message || e.error || "error"));
  });
  window.addEventListener("unhandledrejection", (e) => {
    obs.pageErrors.push(String(e.reason?.message || e.reason || "unhandledrejection"));
  });
})();
`;

export async function launchBrowser(
  chromePath,
  { width = 1920, height = 1080, bypassGpuLock = false } = {},
) {
  const gpuLock = await acquireGpuRenderLock({
    film: "perf-cdp",
    what: "cdp",
    bypass: bypassGpuLock,
  });
  let userDataDir;
  try {
    userDataDir = mkdtempSync(join(tmpdir(), "live-perf-cdp-"));
  } catch (err) {
    gpuLock.release();
    throw err;
  }
  let proc;
  let ws;
  let closed = false;
  const terminateBrowserSync = () => {
    try {
      ws?.close();
    } catch {}
    if (proc) {
      if (proc.pid) killProcessTree(proc.pid, () => proc.kill());
      else {
        try {
          proc.kill();
        } catch {}
      }
    }
    try {
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {}
    gpuLock.release();
  };
  const detachHandlers = () => {
    process.off("exit", onExit);
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
  };
  const onExit = () => {
    if (closed) return;
    closed = true;
    detachHandlers();
    terminateBrowserSync();
  };
  const onSigInt = () => {
    onExit();
    if (process.listenerCount("SIGINT") === 0) process.exit(130);
  };
  const onSigTerm = () => {
    onExit();
    if (process.listenerCount("SIGTERM") === 0) process.exit(143);
  };
  process.on("exit", onExit);
  process.on("SIGINT", onSigInt);
  process.on("SIGTERM", onSigTerm);

  const closeBrowser = async () => {
    if (closed) return;
    closed = true;
    detachHandlers();
    try {
      ws?.close();
    } catch {}
    if (proc) {
      if (proc.pid) await killProcessTreeAsync(proc.pid, () => proc.kill());
      else {
        try {
          proc.kill();
        } catch {}
      }
    }
    await new Promise((r) => setTimeout(r, 250));
    try {
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {}
    gpuLock.release();
  };
  try {
    proc = spawn(
      chromePath,
      [
        "--headless=new",
        "--remote-debugging-port=0",
        `--window-size=${width},${height}`,
        "--use-gl=angle",
        "--use-angle=d3d11",
        "--enable-gpu",
        "--ignore-gpu-blocklist",
        "--disable-gpu-vsync",
        "--disable-frame-rate-limit",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--autoplay-policy=no-user-gesture-required",
        `--user-data-dir=${userDataDir}`,
        "about:blank",
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    if (proc.pid) attachChildToKillOnExit(proc.pid);

    const wsBrowserUrl = await new Promise((resolveUrl, rejectUrl) => {
      let stderr = "";
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        proc.stderr?.off("data", onData);
        proc.off("exit", onExit);
        proc.off("error", onError);
        proc.stderr?.resume();
      };
      const finish = (err, url) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) rejectUrl(err);
        else resolveUrl(url);
      };
      const timer = setTimeout(() => {
        finish(new Error(`Chrome CDP timeout:\n${stderr}`));
      }, 15_000);
      const onData = (chunk) => {
        stderr += chunk.toString();
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
        if (m) finish(null, m[1]);
      };
      const onExit = (code) => {
        finish(new Error(`Chrome exited early (${code}):\n${stderr}`));
      };
      const onError = (err) => {
        finish(
          new Error(`Failed to launch Chrome (${err instanceof Error ? err.message : String(err)})`, {
            cause: err,
          }),
        );
      };
      proc.stderr?.on("data", onData);
      proc.once("exit", onExit);
      proc.once("error", onError);
    });

    const port = new URL(wsBrowserUrl).port;
    const targetsRes = await fetch(`http://127.0.0.1:${port}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === "page") ?? targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error("No page target found in Chrome DevTools");
    }

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      let settled = false;
      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ws.removeEventListener("open", onOpen);
        ws.removeEventListener("error", onError);
        ws.removeEventListener("close", onClose);
        if (err) rej(err);
        else res();
      };
      const onOpen = () => finish();
      const onError = (e) => finish(new Error(`CDP WS error: ${e.message ?? "failed"}`));
      const onClose = (e) => finish(new Error(`CDP WS closed before open (${e.code ?? "closed"})`));
      const timer = setTimeout(() => finish(new Error("CDP WS open timed out after 15s")), 15_000);
      ws.addEventListener("open", onOpen);
      ws.addEventListener("error", onError);
      ws.addEventListener("close", onClose);
    });

    return await setupCdpSession(ws, closeBrowser, { width, height });
  } catch (err) {
    if (!closed) {
      closed = true;
      detachHandlers();
      terminateBrowserSync();
    }
    throw err;
  }
}

const OPEN_STATE = 1;

export function createCdpTransport(ws, { callTimeoutMs = 60_000 } = {}) {
  let nextMsgId = 1;
  const pending = new Map();
  const listeners = new Map();
  let closedReason = ws.readyState === OPEN_STATE ? null : "CDP WebSocket closed";

  const rejectAllPending = (reason) => {
    closedReason ??= reason;
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    pending.clear();
  };
  ws.addEventListener("close", () => rejectAllPending("CDP WebSocket closed"));
  ws.addEventListener("error", (e) =>
    rejectAllPending(`CDP WebSocket error: ${e?.message ?? "failed"}`),
  );

  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id) {
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else p.resolve(msg.result);
      }
    } else if (msg.method) {
      const set = listeners.get(msg.method);
      if (set) for (const fn of set) fn(msg.params);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolveCall, rejectCall) => {
      if (closedReason !== null || ws.readyState !== OPEN_STATE) {
        rejectCall(new Error(closedReason ?? "CDP WebSocket closed"));
        return;
      }
      const id = nextMsgId++;
      const timer = setTimeout(() => {
        if (!pending.delete(id)) return;
        rejectCall(new Error(`CDP call timed out after ${callTimeoutMs}ms: ${method}`));
      }, callTimeoutMs);
      timer.unref?.();
      pending.set(id, { resolve: resolveCall, reject: rejectCall, timer });
      try {
        ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        rejectCall(err instanceof Error ? err : new Error(String(err)));
      }
    });

  const on = (method, fn) => {
    let set = listeners.get(method);
    if (!set) {
      set = new Set();
      listeners.set(method, set);
    }
    set.add(fn);
    return () => set.delete(fn);
  };

  return { send, on, pending };
}

async function setupCdpSession(ws, close, { width, height }) {
  const { send, on } = createCdpTransport(ws);

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Performance.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: OBSERVER_INIT_SCRIPT });

  const netRequests = new Map();
  const netErrors = [];

  on("Network.requestWillBeSent", (p) => {
    netRequests.set(p.requestId, {
      url: p.request.url,
      type: p.type,
      encodedBytes: 0,
      status: 0,
      mimeType: "",
      finished: false,
    });
  });
  on("Network.responseReceived", (p) => {
    const rec = netRequests.get(p.requestId);
    if (rec) {
      rec.status = p.response.status;
      rec.mimeType = p.response.mimeType;
      rec.type = p.type || rec.type;
    }
  });
  on("Network.loadingFinished", (p) => {
    const rec = netRequests.get(p.requestId);
    if (rec) {
      rec.encodedBytes = p.encodedDataLength || 0;
      rec.finished = true;
    }
  });
  on("Network.loadingFailed", (p) => {
    if (!p.canceled) netErrors.push({ url: netRequests.get(p.requestId)?.url, error: p.errorText });
  });

  on("Runtime.consoleAPICalled", (p) => {
    if (p.type === "error") {
      const msg = (p.args ?? []).map((a) => a.value ?? a.description ?? "").join(" ");
      void send("Runtime.evaluate", {
        expression: `window.__PERF_OBS__?.consoleErrors.push(${JSON.stringify(msg)})`,
      }).catch(() => {});
    }
  });

  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(
        `Browser eval failed: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`,
      );
    }
    return r.result?.value;
  };

  const getMetrics = async () => {
    const { metrics } = await send("Performance.getMetrics");
    const out = {};
    for (const m of metrics) out[m.name] = m.value;
    return out;
  };

  const resetNetwork = () => {
    netRequests.clear();
    netErrors.length = 0;
  };

  const summarizeNetwork = () => {
    let totalWireBytes = 0;
    let htmlWireBytes = 0;
    let jsWireBytes = 0;
    let cssWireBytes = 0;
    let apiWireBytes = 0;
    let mediaWireBytes = 0;
    let requestCount = 0;
    let apiCount = 0;
    for (const rec of netRequests.values()) {
      if (rec.url.startsWith("data:") || rec.url.startsWith("blob:")) continue;
      requestCount++;
      totalWireBytes += rec.encodedBytes;
      const pathname = (() => {
        try {
          return new URL(rec.url).pathname;
        } catch {
          return rec.url;
        }
      })();
      if (pathname.startsWith("/api/")) {
        apiWireBytes += rec.encodedBytes;
        apiCount++;
      } else if (rec.type === "Document" || pathname === "/") {
        htmlWireBytes += rec.encodedBytes;
      } else if (rec.type === "Script" || pathname.endsWith(".js") || pathname.endsWith(".mjs")) {
        jsWireBytes += rec.encodedBytes;
      } else if (rec.type === "Stylesheet" || pathname.endsWith(".css")) {
        cssWireBytes += rec.encodedBytes;
      } else if (rec.type === "Media" || /\.(mp4|wav|mp3|ogg|webm)$/i.test(pathname)) {
        mediaWireBytes += rec.encodedBytes;
      }
    }
    const appAndApiBytes = htmlWireBytes + jsWireBytes + cssWireBytes + apiWireBytes;
    const mediaAndAssetsBytes = Math.max(0, totalWireBytes - appAndApiBytes);
    return {
      requestCount,
      apiCount,
      wireKB: +(totalWireBytes / 1024).toFixed(2),
      appAndApiWireKB: +(appAndApiBytes / 1024).toFixed(2),
      mediaAndAssetsWireKB: +(mediaAndAssetsBytes / 1024).toFixed(2),
      htmlWireKB: +(htmlWireBytes / 1024).toFixed(2),
      jsWireKB: +(jsWireBytes / 1024).toFixed(2),
      cssWireKB: +(cssWireBytes / 1024).toFixed(2),
      apiWireKB: +(apiWireBytes / 1024).toFixed(2),
      mediaWireKB: +(mediaWireBytes / 1024).toFixed(2),
      errorCount: netErrors.length,
    };
  };

  const clickAt = async (x, y) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    await send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
  };

  const dragHorizontal = async (xStart, xEnd, y, steps = 60, onStep) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: xStart, y });
    await send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: xStart,
      y,
      button: "left",
      clickCount: 1,
    });
    const stepTimes = [];
    for (let i = 1; i <= steps; i++) {
      const x = xStart + ((xEnd - xStart) * i) / steps;
      const t0 = performance.now();
      await send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x,
        y,
        button: "left",
        buttons: 1,
      });
      if (onStep) {
        await onStep(i);
      } else {
        await evaluate("new Promise(r => requestAnimationFrame(() => r()))");
      }
      stepTimes.push(performance.now() - t0);
    }
    await send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: xEnd,
      y,
      button: "left",
      clickCount: 1,
    });
    return stepTimes;
  };

  const typeChars = async (text) => {
    const keyTimes = [];
    for (const ch of text) {
      const t0 = performance.now();
      await send("Input.dispatchKeyEvent", { type: "keyDown", text: ch, key: ch });
      await send("Input.dispatchKeyEvent", { type: "char", text: ch });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: ch });
      await evaluate("new Promise(r => setTimeout(r, 0))");
      keyTimes.push(performance.now() - t0);
    }
    await evaluate("new Promise(r => requestAnimationFrame(() => r()))");
    return keyTimes;
  };

  const pressKey = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
    await send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      key,
      code,
      windowsVirtualKeyCode,
      modifiers,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code,
      windowsVirtualKeyCode,
      modifiers,
    });
  };

  return {
    send,
    on,
    evaluate,
    getMetrics,
    resetNetwork,
    summarizeNetwork,
    clickAt,
    dragHorizontal,
    typeChars,
    pressKey,
    close,
  };
}
