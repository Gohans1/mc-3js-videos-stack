import type { Browser, CdpParams } from "./cdp";
import { benchInitScript, benchmarkIndex, PAGE_HELPERS } from "./page";
import type { Action, Step, Target } from "./targets/types";

export interface NetworkProfile {
  rttMs: number;
  downMbps: number;
  upMbps: number;
}

export interface Profile {
  id: string;
  width: number;
  height: number;
  dpr: number;
  mobile: boolean;
  userAgent?: string;
  cpuRate: number;
  network: NetworkProfile | null;
}

export interface SessionResult {
  metrics: Record<string, number>;
  errors: string[];
  raw: Record<string, unknown>;
}

export interface SessionOptions {
  browser: Browser;
  target: Target;
  profile: Profile | null;
  loadOnly: boolean;
  attached: boolean;
}

const LOAD_TIMEOUT_MS = 90_000;
const STEP_TIMEOUT_MS = 30_000;
const IDLE_MS = 10_000;
const SCROLL_SPEED = 2000;
const SCROLL_MAX_PX = 6000;

export async function runSession({ browser, target, profile, loadOnly, attached }: SessionOptions) {
  const { cdp } = browser;
  const metrics: Record<string, number> = {};
  const errors: string[] = [];
  const raw: Record<string, unknown> = {};
  const set = (id: string, value: number | null | undefined) => {
    if (typeof value === "number" && Number.isFinite(value)) metrics[id] = Math.round(value * 1000) / 1000;
  };

  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const send = <T = any>(method: string, params: CdpParams = {}, timeoutMs?: number) =>
    cdp.send<T>(method, params, sessionId, timeoutMs);

  const evaluate = async <T = any>(expression: string, timeoutMs = 60_000): Promise<T> => {
    const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    }
    return res.result.value as T;
  };

  const workers = new Set<string>();
  const ours = (id: string | undefined) => id === sessionId || workers.has(id!);
  interface Request {
    mime: string;
    url: string;
    wire: number;
    body: number;
    done: boolean;
  }
  const requests = new Map<string, Request>();
  const inflight = new Set<string>();
  let lastNetworkAt = Date.now();
  const offs = [
    cdp.on("Network.requestWillBeSent", (p, from) => {
      if (!ours(from) || p.type === "EventSource" || p.request.url.startsWith("data:") || p.request.url.startsWith("blob:")) return;
      requests.set(p.requestId, { mime: "", url: p.request.url, wire: 0, body: 0, done: false });
      inflight.add(p.requestId);
      lastNetworkAt = Date.now();
    }),
    cdp.on("Network.responseReceived", (p, from) => {
      const req = ours(from) ? requests.get(p.requestId) : undefined;
      if (req) req.mime = p.response.mimeType;
    }),
    cdp.on("Network.dataReceived", (p, from) => {
      const req = ours(from) ? requests.get(p.requestId) : undefined;
      if (req) req.body += p.dataLength;
    }),
    cdp.on("Network.loadingFinished", (p, from) => {
      const req = ours(from) ? requests.get(p.requestId) : undefined;
      if (!req) return;
      req.wire = p.encodedDataLength;
      req.done = true;
      inflight.delete(p.requestId);
      lastNetworkAt = Date.now();
    }),
    cdp.on("Network.loadingFailed", (p, from) => {
      if (!ours(from) || !inflight.delete(p.requestId)) return;
      if (!p.canceled) errors.push(`request failed: ${requests.get(p.requestId)?.url} ${p.errorText}`);
      lastNetworkAt = Date.now();
    }),
    cdp.on("Target.attachedToTarget", (p, from) => {
      if (!ours(from)) return;
      workers.add(p.sessionId);
      const child = (method: string) => cdp.send(method, {}, p.sessionId).catch(() => {});
      void Promise.all([child("Network.enable"), child("Runtime.enable")]).then(() =>
        child("Runtime.runIfWaitingForDebugger"),
      );
    }),
    cdp.on("Runtime.exceptionThrown", (p, from) => {
      if (ours(from)) errors.push(`page error: ${p.exceptionDetails.exception?.description?.split("\n")[0]}`);
    }),
  ];

  const bytes = (scope: string, list: Request[]) => {
    const sums: Record<string, number> = {};
    for (const req of list) {
      const type = responseType(req.mime, req.url);
      for (const [kind, value] of [["transferred", req.wire], ["decoded", req.body]] as const) {
        for (const key of [type, "total"]) {
          const id = `bytes.${scope}.${kind}.${key}`;
          sums[id] = (sums[id] ?? 0) + value;
        }
      }
    }
    for (const [id, value] of Object.entries(sums)) set(id, value);
    set(`bytes.${scope}.requests`, list.length);
  };

  const networkIdle = async (quietMs = 1000, timeoutMs = 30_000) => {
    const end = Date.now() + timeoutMs;
    while (inflight.size > 0 || Date.now() - lastNetworkAt < quietMs) {
      if (Date.now() > end) {
        const open = [...inflight].map((id) => requests.get(id)?.url);
        return errors.push(`network not idle after ${timeoutMs} ms, open: ${open.join(" ")}`);
      }
      await Bun.sleep(100);
    }
  };

  const processes = async (): Promise<{ type: string; id: number; cpuTime: number }[] | null> =>
    cdp
      .send("SystemInfo.getProcessInfo")
      .then((r) => r.processInfo)
      .catch(() => null);

  const cpuByType = async () => {
    const list = await processes();
    if (!list) return null;
    const sum = (type?: string) =>
      list.filter((p) => !type || p.type === type).reduce((s, p) => s + p.cpuTime, 0);
    return { all: sum(), renderer: sum("renderer"), gpu: sum("GPU") };
  };

  const mainThreadSeconds = async () => {
    const { metrics: list } = await send("Performance.getMetrics");
    const get = (name: string) => list.find((m: any) => m.name === name)?.value as number;
    return { task: get("TaskDuration"), now: get("Timestamp") };
  };

  const trace = async (categories: string[], during: () => Promise<unknown>, memory = false) => {
    const events: any[] = [];
    const off = cdp.on("Tracing.dataCollected", (p) => {
      for (const e of p.value) events.push(e);
    });
    const complete = new Promise<void>((done) => {
      const stop = cdp.on("Tracing.tracingComplete", () => (stop(), done()));
    });
    await cdp.send("Tracing.start", {
      traceConfig: {
        includedCategories: categories,
        excludedCategories: ["*"],
        ...(memory ? { memoryDumpConfig: { triggers: [] } } : {}),
      },
      transferMode: "ReportEvents",
    });
    try {
      await during();
    } finally {
      await cdp.send("Tracing.end");
      await Promise.race([complete, Bun.sleep(30_000)]);
      off();
    }
    return events;
  };

  const memory = async (label: string) => {
    let heap = 0;
    for (const id of [sessionId, ...workers]) {
      await cdp.send("HeapProfiler.collectGarbage", {}, id).catch(() => {});
      const usage = await cdp.send("Runtime.getHeapUsage", {}, id).catch(() => null);
      heap += usage?.usedSize ?? 0;
    }
    set(`mem.${label}.jsHeapMB`, heap / 1e6);
    const dom = await send("Memory.getDOMCounters").catch(() => null);
    set(`mem.${label}.domNodes`, dom?.nodes);
    set(`mem.${label}.elements`, await evaluate("document.getElementsByTagName('*').length"));

    const events = await trace(
      ["disabled-by-default-memory-infra"],
      () => cdp.send("Tracing.requestMemoryDump", { deterministic: true, levelOfDetail: "light" }),
      true,
    );
    const footprint = new Map<number, number>();
    const names = new Map<number, string>();
    for (const e of events) {
      if (e.name === "process_name") names.set(e.pid, e.args.name);
      const hex = e.args?.dumps?.process_totals?.private_footprint_bytes;
      if (hex) footprint.set(e.pid, parseInt(hex, 16) / 1e6);
    }
    if (!footprint.size) return errors.push(`no memory dump (${label})`);
    const of = (match: (name: string) => boolean) =>
      [...footprint].filter(([pid]) => match(names.get(pid) ?? "")).map(([, mb]) => mb);
    set(`mem.${label}.rendererMB`, Math.max(...of((n) => n === "Renderer")));
    set(`mem.${label}.gpuMB`, of((n) => n === "GPU Process").reduce((a, b) => a + b, 0));
    set(`mem.${label}.totalMB`, [...footprint.values()].reduce((a, b) => a + b, 0));
    raw[`processes.${label}`] = [...footprint].map(([pid, mb]) => [names.get(pid) ?? "?", Math.round(mb)]);
  };

  const idle = async (label: string) => {
    await Bun.sleep(2000);
    const cpu0 = await cpuByType();
    const main0 = await mainThreadSeconds();
    await Bun.sleep(IDLE_MS);
    const cpu1 = await cpuByType();
    const main1 = await mainThreadSeconds();
    const seconds = main1.now - main0.now;
    set(`idle.${label}.mainThreadMsPerS`, ((main1.task - main0.task) * 1000) / seconds);
    if (!cpu0 || !cpu1) return;
    set(`idle.${label}.cpuMsPerS`, ((cpu1.all - cpu0.all) * 1000) / seconds);
    set(`idle.${label}.rendererMsPerS`, ((cpu1.renderer - cpu0.renderer) * 1000) / seconds);
    set(`idle.${label}.gpuMsPerS`, ((cpu1.gpu - cpu0.gpu) * 1000) / seconds);
  };

  const touch = profile ? profile.mobile : attached;
  const nextPaint = () => evaluate("__bench.nextPaint()");

  const locate = async (action: Action): Promise<() => Promise<void>> => {
    if ("eval" in action) return async () => void (await evaluate(action.eval));
    if ("type" in action) {
      return async () => {
        for (const ch of action.type) await key(ch);
      };
    }
    const point = await evaluate<{ x: number; y: number } | null>(`__bench.resolvePoint(${action.tap})`);
    if (!point) throw new Error(`not reachable on screen: ${action.tap}`);
    if (!touch) await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    await nextPaint();
    return async () => {
      if (touch) {
        await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
        await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        const press = { ...point, button: "left", clickCount: 1 };
        await send("Input.dispatchMouseEvent", { type: "mousePressed", ...press });
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...press });
      }
    };
  };

  const key = async (ch: string) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", text: ch, key: ch });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: ch });
  };

  const waitFor = async (expression: string, label: string, timeoutMs = STEP_TIMEOUT_MS) => {
    const end = Date.now() + timeoutMs;
    while (!(await evaluate(`(() => { try { return Boolean(${expression}); } catch { return false; } })()`))) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${label}: ${expression}`);
      await Bun.sleep(50);
    }
  };

  const prepare = async (steps: Step[]) => {
    for (const step of steps) {
      const fire = await locate(step);
      await fire();
      for (const [name, expr] of Object.entries(step.done ?? {})) await waitFor(expr, name);
      await nextPaint();
    }
  };

  const measured = async (action: Action & { done: Record<string, string> }) => {
    await evaluate("__bench.resetEvents()");
    let fire = await locate(action);
    if ("type" in action) {
      for (const ch of action.type.slice(0, -1)) {
        await key(ch);
        await nextPaint();
      }
      const last = action.type.at(-1)!;
      fire = () => key(last);
    }
    const preds = Object.entries(action.done)
      .map(([name, expr]) => `${JSON.stringify(name)}: () => (${expr})`)
      .join(",");
    const armed = await evaluate(`__bench.measure({${preds}}, ${STEP_TIMEOUT_MS})`);
    if (armed.error) throw new Error(armed.error);
    await fire();
    const result = await evaluate("__bench.pending", STEP_TIMEOUT_MS + 10_000);
    if (result.timedOut) throw new Error(`never became true: ${result.timedOut}`);
    return result as { at: Record<string, number>; eventTimingMs: number | null; blockingMs: number; longestTaskMs: number };
  };

  const loadPage = async (label: "cold" | "warm") => {
    requests.clear();
    const cpu0 = await cpuByType();
    await send("Page.navigate", { url: target.url });
    const end = Date.now() + LOAD_TIMEOUT_MS;
    let load: any;
    while (true) {
      load = await evaluate("window.__bench?.load() ?? null").catch(() => null);
      if (load?.done) break;
      if (Date.now() > end) {
        throw new Error(`${label} load not finished: ${JSON.stringify(load?.marks ?? "bench script absent")}`);
      }
      await Bun.sleep(200);
    }
    await networkIdle();
    const cpu1 = await cpuByType();
    set(`load.${label}.fcpMs`, load.marks.fcp);
    set(`load.${label}.screenMs`, load.marks.screen);
    set(`load.${label}.longestTaskMs`, load.longestTask);
    set(`load.${label}.usableMs`, load.marks.usable);
    set(`load.${label}.interactiveMs`, load.interactive);
    set(`load.${label}.tbtMs`, load.tbt);
    if (cpu0 && cpu1) set(`load.${label}.cpuMs`, (cpu1.all - cpu0.all) * 1000);
    const list = [...requests.values()];
    bytes(label, list);
    return list;
  };

  const frameStats = (events: any[], fromUs: number, toUs: number) => {
    const open = new Map<string, any>();
    const byPage = new Map<string, any[]>();
    for (const e of events) {
      if (e.name !== "PipelineReporter") continue;
      const id = `${e.pid}:${e.id2?.local ?? e.id}`;
      if (e.ph === "b") open.set(id, e);
      else if (e.ph === "e" && open.has(id)) {
        const begin = open.get(id);
        open.delete(id);
        const report = begin.args.frame_reporter ?? begin.args.chrome_frame_reporter;
        if (!report || e.ts < fromUs || e.ts > toUs) continue;
        const page = `${e.pid}:${report.layer_tree_host_id}`;
        if (!byPage.has(page)) byPage.set(page, []);
        byPage.get(page)!.push({ begin: begin.ts, end: e.ts, ...report });
      }
    }
    const reports = [...byPage.values()].sort((a, b) => b.length - a.length)[0];
    if (!reports) return null;
    const presented = new Map<number, number>();
    const desired = new Set<number>();
    const hurt = new Set<number>();
    const begins = new Map<number, number>();
    for (const r of reports) {
      begins.set(r.frame_sequence, r.begin);
      if (r.state === "STATE_NO_UPDATE_DESIRED") continue;
      desired.add(r.frame_sequence);
      if (r.affects_smoothness) hurt.add(r.frame_sequence);
      if (r.state !== "STATE_DROPPED") presented.set(r.frame_sequence, r.end);
    }
    const gaps = (xs: number[]) => xs.slice(1).map((x, i) => (x - xs[i]) / 1000);
    const times = [...new Set(presented.values())].sort((a, b) => a - b);
    const intervals = gaps(times);
    const beginGaps = gaps([...begins.values()].sort((a, b) => a - b)).filter((g) => g > 4);
    if (intervals.length < 5 || !beginGaps.length) return null;
    const sorted = [...intervals].sort((a, b) => a - b);
    const pct = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
    const vsync = [...beginGaps].sort((a, b) => a - b)[Math.floor(beginGaps.length / 2)];
    const slots = intervals.map((g) => Math.max(1, Math.round(g / vsync)));
    const total = slots.reduce((a, b) => a + b, 0);
    return {
      frameMsP50: pct(0.5),
      frameMsP95: pct(0.95),
      frameMsP99: pct(0.99),
      missedVsyncPct: ((total - slots.length) / total) * 100,
      droppedPct: (hurt.size / desired.size) * 100,
      fps: (times.length * 1e6) / (toUs - fromUs),
      vsyncMs: vsync,
      intervals: intervals.map((g) => Math.round(g * 10) / 10),
    };
  };

  const scroll = async ({ region, position, max, prepare: steps }: NonNullable<Target["scroll"]>) => {
    await prepare(steps);
    await networkIdle();
    const point = await evaluate<{ x: number; y: number } | null>(`__bench.resolvePoint(${region})`);
    if (!point) throw new Error("scroll region not on screen");
    const distance = Math.min(SCROLL_MAX_PX, await evaluate<number>(max));
    for (const pass of ["down", "up"] as const) {
      const before = await evaluate<number>(position);
      const startedAt = await evaluate<number>("performance.now()");
      let from = 0;
      let to = 0;
      const events = await trace(["disabled-by-default-devtools.timeline.frame"], async () => {
        from = (await mainThreadSeconds()).now * 1e6;
        await send(
          "Input.synthesizeScrollGesture",
          {
            ...point,
            yDistance: pass === "down" ? -distance : distance,
            speed: SCROLL_SPEED,
            gestureSourceType: attached ? "touch" : "mouse",
            preventFling: true,
          },
          120_000,
        );
        to = (await mainThreadSeconds()).now * 1e6;
        await Bun.sleep(300);
      });
      const moved = Math.abs((await evaluate<number>(position)) - before);
      if (moved < distance * 0.8) throw new Error(`scroll ${pass} moved ${moved} of ${distance} px`);
      const stats = frameStats(events, from, to);
      if (!stats) throw new Error(`no frames in the ${pass} trace`);
      const { intervals, vsyncMs, ...values } = stats;
      for (const [name, value] of Object.entries(values)) set(`scroll.${pass}.${name}`, value);
      set("env.vsyncMs", vsyncMs);
      set(`scroll.${pass}.blockingMs`, await evaluate(`__bench.blockingSince(${startedAt})`));
      raw[`scroll.${pass}`] = { distance, vsyncMs, intervals };
    }
  };

  const guard = async (label: string, part: () => Promise<unknown>) => {
    try {
      await part();
    } catch (err) {
      errors.push(`${label}: ${(err as Error).message.split("\n")[0]}`);
    }
  };

  try {
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Network.enable");
    await send("Performance.enable");
    await send("Page.bringToFront");
    await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    if (attached) {
      await send("Network.clearBrowserCache");
      await send("Storage.clearDataForOrigin", { origin: new URL(target.url).origin, storageTypes: "all" });
    }
    if (profile) await emulate(send, profile);
    else await evaluate(`(${benchmarkIndex})(100)`);
    for (const source of [PAGE_HELPERS, target.inject, benchInitScript(target.screen ?? target.usable, target.usable, target.appReady)]) {
      if (source) await send("Page.addScriptToEvaluateOnNewDocument", { source });
    }

    const coldRequests = await loadPage("cold");
    set("env.netProbeMs", await evaluate(`(async () => { const t = performance.now(); await (await fetch('/icon.svg?bench', { cache: 'no-store' })).arrayBuffer(); return performance.now() - t; })()`));
    await guard("memory", () => memory("afterLoad"));
    await guard("idle", () => idle("default"));
    if (target.pause) {
      await guard("idlePaused", async () => {
        await prepare([target.pause!]);
        await idle("paused");
      });
    }

    await send("Page.navigate", { url: "about:blank" });
    await networkIdle();
    await loadPage("warm");
    requests.clear();

    if (!loadOnly) {
      for (const scenario of target.scenarios) {
        await guard(scenario.id, async () => {
          await prepare(scenario.prepare ?? []);
          const samples: Record<string, number[]> = {};
          const push = (name: string, value: number) => (samples[name] ??= []).push(value);
          for (let rep = 0; rep < scenario.reps; rep++) {
            await prepare(scenario.reset?.(rep) ?? []);
            await networkIdle(300);
            const result = await measured(scenario.step(rep));
            for (const [name, ms] of Object.entries(result.at)) push(`${name}Ms`, ms);
            push("eventTimingMs", result.eventTimingMs ?? 16);
            push("blockingMs", result.blockingMs);
            push("longestTaskMs", result.longestTaskMs);
          }
          for (const [name, list] of Object.entries(samples)) {
            const sorted = [...list].sort((a, b) => a - b);
            const mid = sorted.length >> 1;
            set(
              `input.${scenario.id}.${name}`,
              sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
            );
          }
          for (const [name, expr] of Object.entries(scenario.after ?? {})) set(`input.${scenario.id}.${name}`, await evaluate(expr));
          if (scenario.reps > 1) set(`input.${scenario.id}.firstResultMs`, samples.resultMs[0]);
          raw[`input.${scenario.id}`] = samples;
        });
      }
      if (target.scroll) await guard("scroll", () => scroll(target.scroll!));
      await guard("memory after use", () => memory("afterUse"));
    }
    await networkIdle();
    if (!loadOnly) bytes("session", [...coldRequests, ...requests.values()]);

    set("env.pageBenchmarkIndex", await evaluate(`(${benchmarkIndex})(500)`));
    raw.userAgent = await evaluate("navigator.userAgent");
    raw.webgpu = await evaluate(
      `(async () => { const a = await navigator.gpu?.requestAdapter(); return a ? { vendor: a.info.vendor, architecture: a.info.architecture, fallback: a.info.isFallbackAdapter } : null; })()`,
    );
  } finally {
    for (const off of offs) off();
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  }
  return { metrics, errors, raw } satisfies SessionResult;
}

function responseType(mime: string, url: string): string {
  const path = new URL(url).pathname;
  if (mime === "application/wasm" || path.endsWith(".wasm")) return "wasm";
  if (mime === "text/html") return "document";
  if (mime.includes("javascript")) return "script";
  if (mime === "text/css") return "stylesheet";
  if (/\.(glb|gltf|bin|ktx2|hdr|exr)$/i.test(path)) return "asset3d";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("font/")) return "font";
  if (mime.includes("json")) return "json";
  if (mime.startsWith("audio/") || mime.startsWith("video/")) return "media";
  return "other";
}

async function emulate(
  send: (method: string, params?: CdpParams) => Promise<unknown>,
  profile: Profile,
) {
  await send("Emulation.setDeviceMetricsOverride", {
    width: profile.width,
    height: profile.height,
    deviceScaleFactor: profile.dpr,
    mobile: profile.mobile,
  });
  if (profile.mobile) {
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  }
  if (profile.userAgent) await send("Emulation.setUserAgentOverride", { userAgent: profile.userAgent });
  if (profile.cpuRate > 1) await send("Emulation.setCPUThrottlingRate", { rate: profile.cpuRate });
  if (profile.network) {
    const { rttMs, downMbps, upMbps } = profile.network;
    const conditions = {
      latency: rttMs,
      downloadThroughput: (downMbps * 1e6) / 8,
      uploadThroughput: (upMbps * 1e6) / 8,
    };
    await send("Network.emulateNetworkConditionsByRule", {
      offline: false,
      matchedNetworkConditions: [{ urlPattern: "", ...conditions }],
    });
    await send("Network.overrideNetworkState", { offline: false, ...conditions });
  }
}
