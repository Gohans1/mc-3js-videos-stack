import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";

import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";

import { createCdpClient, waitOutput, waitSocketOpen } from "../evals/load/cdp-helpers.ts";
import { checkModel } from "../real-asset/check.ts";
import { CHROME_HYGIENE_ARGV } from "../webview-profile.ts";

const ROOT = resolve(import.meta.dir, "../..");
const FRAME_MJS = join(ROOT, "scripts/evals/load/frame.mjs");

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

async function makeMinimalGlb(path: string) {
  const doc = new Document();
  const buf = doc.createBuffer();
  const pos = doc
    .createAccessor()
    .setType("VEC3")
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setBuffer(buf);
  const norm = doc
    .createAccessor()
    .setType("VEC3")
    .setArray(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]))
    .setBuffer(buf);
  const prim = doc.createPrimitive().setAttribute("POSITION", pos).setAttribute("NORMAL", norm);
  const scene = doc.createScene("Scene");
  doc.getRoot().setDefaultScene(scene);
  scene.addChild(doc.createNode("tri").setMesh(doc.createMesh("tri").addPrimitive(prim)));
  await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(path, doc);
}

describe("wave4 scripts hardening", () => {
  test("check.ts passes hygiene flags, managed dataStore, calls closeAll, and removes profile dir", async () => {
    const dir = makeTemp("w4-check-");
    const glb = join(dir, "tri.glb");
    await makeMinimalGlb(glb);

    let capturedOpts: { backend: { type: string; argv: string[] }; dataStore?: { directory: string } } | null =
      null;
    let existedDuringRun = false;
    let closeAllCalls = 0;

    const fakeWebView = Object.assign(
      class {
        constructor(opts: {
          backend: { type: string; argv: string[] };
          dataStore?: { directory: string };
        }) {
          capturedOpts = opts;
          existedDuringRun = Boolean(opts.dataStore?.directory && existsSync(opts.dataStore.directory));
        }
        navigate() {
          return Promise.resolve();
        }
        evaluate(expr: string) {
          if (expr.startsWith("renderCheckViews(")) {
            return Promise.resolve({
              views: [],
              runtimeErrors: [],
            });
          }
          return Promise.resolve("ok");
        }
        close() {}
      },
      {
        closeAll() {
          closeAllCalls++;
        },
      },
    );

    const fakeBun = {
      serve: (opts: { port: number; fetch: (req: Request) => Response }) => Bun.serve(opts),
      WebView: fakeWebView,
    };

    const report = await checkModel(glb, { bun: fakeBun });
    expect(report.ok).toBe(true);
    expect(existedDuringRun).toBe(true);
    expect(closeAllCalls).toBe(1);
    for (const flag of CHROME_HYGIENE_ARGV) {
      expect(capturedOpts?.backend.argv).toContain(flag);
    }
    const profileDir = capturedOpts?.dataStore?.directory;
    expect(profileDir).toBeString();
    expect(existsSync(profileDir!)).toBe(false);
  });

  test("frame.mjs passes hygiene flags, managed dataStore, and deletes profile dir on SIGTERM", () => {
    const dir = makeTemp("w4-frame-");
    const film = join(dir, "film");
    mkdirSync(join(film, "src"), { recursive: true });
    writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": {} }));
    writeFileSync(join(film, "src/edit.ts"), "export const EDIT = {};\n");
    writeFileSync(join(film, "src/scene.ts"), "export function buildScene() { return () => undefined; }\n");

    const lockPath = join(dir, "gpu.lock");
    const infoPath = join(dir, "webview-opts.json");
    const preload = join(dir, "preload.ts");
    writeFileSync(
      preload,
      `import { existsSync, writeFileSync } from "node:fs";
(globalThis as Record<string, unknown>).__frameWebView = class {
  constructor(opts: { backend: { type: string; argv: string[] }; dataStore?: { directory: string } }) {
    writeFileSync(${JSON.stringify(infoPath)}, JSON.stringify({
      argv: opts.backend.argv,
      directory: opts.dataStore?.directory ?? null,
      existed: Boolean(opts.dataStore?.directory && existsSync(opts.dataStore.directory)),
    }));
  }
  navigate() {
    process.emit("SIGTERM", "SIGTERM");
    return new Promise<void>(() => undefined);
  }
  evaluate() {
    return new Promise<unknown>(() => undefined);
  }
  close() {}
};`,
    );

    const run = spawnSync(process.execPath, ["--preload", preload, FRAME_MJS, "--film", film], {
      env: { ...process.env, LIVE_GPU_LOCK: lockPath },
      encoding: "utf8",
      timeout: 20_000,
    });
    expect(run.status).toBe(143);
    const info = JSON.parse(readFileSync(infoPath, "utf8")) as {
      argv: string[];
      directory: string | null;
      existed: boolean;
    };
    expect(info.existed).toBe(true);
    expect(info.directory).toBeString();
    expect(existsSync(info.directory!)).toBe(false);
    for (const flag of CHROME_HYGIENE_ARGV) {
      expect(info.argv).toContain(flag);
    }
  }, 30_000);

  test("waitOutput detaches listeners and resumes studio streams after match or exit", async () => {
    const proc = new EventEmitter() as EventEmitter & {
      stdout: PassThrough;
      stderr: PassThrough;
    };
    proc.stdout = new PassThrough();
    proc.stderr = new PassThrough();

    const waitPromise = waitOutput(proc as never, /live at http/, 5000, "studio");
    proc.stdout.write("booting...\n");
    proc.stdout.write("live at http://localhost:4391\n");
    const match = await waitPromise;
    expect(match[0]).toBe("live at http");
    expect(proc.stdout.listenerCount("data")).toBe(0);
    expect(proc.stderr.listenerCount("data")).toBe(0);
    expect(proc.listenerCount("exit")).toBe(0);
    expect(proc.listenerCount("error")).toBe(0);
    expect(proc.stdout.readableFlowing).toBe(true);
    expect(proc.stderr.readableFlowing).toBe(true);

    const ended = new Promise<void>((resolveEnd) => proc.stdout.once("end", resolveEnd));
    proc.stdout.end("x".repeat(256 * 1024));
    await ended;
    expect(proc.stdout.readableLength).toBe(0);

    const procExit = new EventEmitter() as EventEmitter & {
      stdout: PassThrough;
      stderr: PassThrough;
    };
    procExit.stdout = new PassThrough();
    procExit.stderr = new PassThrough();
    const failPromise = waitOutput(procExit as never, /never/, 5000, "studio");
    procExit.emit("exit", 2);
    await expect(failPromise).rejects.toThrow("studio exited (2)");
    expect(procExit.stdout.listenerCount("data")).toBe(0);
    expect(procExit.stderr.listenerCount("data")).toBe(0);
    expect(procExit.listenerCount("exit")).toBe(0);
  });

  test("waitSocketOpen rejects stalled or closed sockets and createCdpClient rejects pending calls on close", async () => {
    const stalledSockets: import("node:net").Socket[] = [];
    const blackhole = createServer((socket) => {
      stalledSockets.push(socket);
    });
    await new Promise<void>((resolveListen) => blackhole.listen(0, "127.0.0.1", resolveListen));
    const blackholeAddr = blackhole.address() as { port: number };
    try {
      const stalledSock = new WebSocket(`ws://127.0.0.1:${blackholeAddr.port}/devtools/browser/1`);
      await expect(waitSocketOpen(stalledSock, 60)).rejects.toThrow("did not open after 60 ms");
    } finally {
      for (const s of stalledSockets) s.destroy();
      blackhole.close();
    }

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
      const sock = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
      await waitSocketOpen(sock, 2000);
      const cdp = createCdpClient(sock, 5000);
      expect(await cdp.send("Browser.getVersion")).toEqual({ product: "Chrome/Test" });

      const inFlight = cdp.send("Page.hangForever").catch((err: Error) => err);
      const trigger = cdp.send("Trigger.close").catch((err: Error) => err);
      const [inFlightErr, triggerErr] = await Promise.all([inFlight, trigger]);
      expect(inFlightErr).toBeInstanceOf(Error);
      expect((inFlightErr as Error).message).toContain("DevTools WebSocket closed");
      expect(triggerErr).toBeInstanceOf(Error);
      expect((triggerErr as Error).message).toContain("DevTools WebSocket closed");
      await expect(cdp.send("Browser.getVersion")).rejects.toThrow("DevTools WebSocket closed");
    } finally {
      server.stop(true);
    }
  });
});
