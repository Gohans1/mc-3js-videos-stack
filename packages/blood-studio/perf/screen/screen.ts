import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { cpus, homedir, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

import {
  acquireGpuRenderLock,
  cpuBusyPct,
  freeMb,
  git,
  printSummary,
  record,
  ROOT,
  sleep,
  type RunFile,
} from "../report";
import type { ScreenTarget } from "./types";

export const SCREEN_HELP = `screen commands (PC: any window, page or native; the desktop must be idle)
  bench.ts screen run --target a,b [--runs 7] [--warmup 1] [--out <dir>] [--min-idle 60] [--max-minutes 60]
  bench.ts screen refs --target a [--wait 5000]   record the reference images its plan matches against
  bench.ts screen size <file|dir>...              shipped bytes, raw and gzip
  --target <name>      screen/targets/<name>.ts; --exe <path> for the native target`;

const HERE = import.meta.dir;
const BIN = join(tmpdir(), "blood-bench-screen");
const SESSION_SECONDS = 180;
// What Blood itself builds with, see blood/cmd/mc/toolchain.blood.
const CLANG = join(homedir(), "scoop/apps/llvm/current/bin/clang-cl.exe");
const WINDOWS = join(process.env.LOCALAPPDATA ?? "", "xwin/winsysroot");

export function build(name: "probe" | "fixture"): string {
  const source = join(HERE, `${name}.cpp`);
  const hash = createHash("sha256").update(readFileSync(source, "utf8")).digest("hex").slice(0, 12);
  const exe = join(BIN, `${name}-${hash}.exe`);
  if (existsSync(exe)) return exe;
  mkdirSync(BIN, { recursive: true });
  const libs = ["d3d11", "dxgi", "pdh", "psapi", "ole32", "winmm", "user32", "gdi32"].map((lib) => `${lib}.lib`);
  const flags = ["/nologo", "/std:c++17", "/O2", "/EHsc", "/MT", "-fuse-ld=lld", "/winsysroot", WINDOWS, `/Fo${exe}.obj`, `/Fe${exe}`];
  const built = spawnSync(CLANG, [...flags, source, "/link", ...libs], { encoding: "utf8", timeout: 180_000 });
  if (built.status !== 0) throw new Error(`clang-cl failed for ${name}.cpp:\n${built.stderr ?? built.error}`);
  return exe;
}

interface ProbeResult {
  values: Record<string, number>;
  error?: string;
}

async function probe(plan: string[], minIdle: number, ownTick: number): Promise<ProbeResult> {
  const proc = Bun.spawn([build("probe"), String(SESSION_SECONDS), String(minIdle), String(ownTick)], {
    stdin: Buffer.from(plan.join("\n")),
    stdout: "pipe",
    timeout: (SESSION_SECONDS + 30) * 1000,
  });
  const result: ProbeResult = { values: {} };
  for (const line of (await new Response(proc.stdout).text()).split("\n")) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.error) result.error = msg.error;
    else result.values[msg.name] = msg.value;
  }
  if ((await proc.exited) !== 0) result.error ??= `probe exited ${proc.exitCode}`;
  return result;
}

const busyDesktop = (error?: string) => /used the mouse|someone else|lost the foreground/.test(error ?? "");

async function loadTarget(name: string, exe?: string): Promise<ScreenTarget> {
  const module = await import(`./targets/${name}.ts`);
  return typeof module.default === "function" ? module.default({ exe }) : module.default;
}

const refPath = (target: ScreenTarget, name: string) => join(HERE, "refs", target.id, `${name}.bmp`);

function planFor(target: ScreenTarget, profileDir: string) {
  const command = target.command({ profileDir, build });
  return [`size ${target.size.join(" ")}`, `launch ${command}`, ...target.plan];
}

function shipped(paths: string[]) {
  let raw = 0;
  let gzip = 0;
  const walk = (path: string) => {
    if (statSync(path).isDirectory()) {
      for (const entry of readdirSync(path)) walk(join(path, entry));
      return;
    }
    const data = readFileSync(path);
    raw += data.length;
    gzip += gzipSync(new Uint8Array(data), { level: 9 }).length;
  };
  for (const path of paths) walk(resolve(ROOT, path));
  return { installedMB: raw / 1e6, gzipMB: gzip / 1e6 };
}

function removeProfile(dir: string) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } catch (err) {
    console.log(`[bench] could not remove ${dir}: ${(err as Error).message}`);
  }
}

async function refs(target: ScreenTarget, waitMs: number, minIdle: number) {
  mkdirSync(join(HERE, "refs", target.id), { recursive: true });
  const looks = join(BIN, "refs", target.id);
  mkdirSync(looks, { recursive: true });
  const profileDir = mkdtempSync(join(tmpdir(), "blood-bench-"));
  const plan = planFor(target, profileDir).flatMap((line) => {
    const until = /^until \S+ (\d+ \d+ \d+ \d+) \d+ \S+ @(\S+)$/.exec(line);
    if (until) {
      const [, box, name] = until;
      const whole = `snapshot 0 0 ${target.size.join(" ")} 0 ${join(looks, `${name}.bmp`)}`;
      return [`snapshot ${box} ${waitMs} ${refPath(target, name)}`, whole];
    }
    if (line.startsWith("click ")) return [line.split(" ").slice(0, 3).join(" "), "sleep 500"];
    return /^(scroll|idle|mem|listen|heard)\b/.test(line) ? [] : [line];
  });
  const result = await probe(plan, minIdle, 0);
  removeProfile(profileDir);
  if (result.error) throw new Error(result.error);
  console.log(`References in ${join(HERE, "refs", target.id)}; whole windows to check them by eye in ${looks}`);
}

async function run(names: string[], options: Record<string, any>) {
  const runs = Number(options.runs ?? 7);
  const warmup = Number(options.warmup ?? 1);
  const minIdle = Number(options["min-idle"] ?? 60);
  const lockMs = Number(options["lock-minutes"] ?? 5) * 60_000;
  const deadline = Date.now() + Number(options["max-minutes"] ?? 60) * 60_000;
  const outDir = resolve(options.out ?? join(HERE, "../runs", `screen-${new Date().toISOString().replace(/[:.]/g, "-")}`));
  mkdirSync(outDir, { recursive: true });
  const runId = `${Date.now().toString(36)}-${process.pid}`;

  const cells: { target: ScreenTarget; path: string; file: RunFile }[] = [];
  for (const name of names) {
    const target = await loadTarget(name, options.exe);
    for (const line of target.plan) {
      const ref = / @(\S+)$/.exec(line)?.[1];
      if (ref && !existsSync(refPath(target, ref))) {
        throw new Error(`no reference ${ref} for ${target.id}; run \`bench.ts screen refs --target ${name}\``);
      }
    }
    const path = join(outDir, `${target.id}.screen.json`);
    const config = { target: target.id, profile: "screen", size: target.size, plan: target.plan };
    const previous: RunFile | null = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
    if (previous && JSON.stringify(previous.meta.config) !== JSON.stringify(config)) {
      throw new Error(`${path} was recorded with another plan; use a new --out`);
    }
    const meta = previous?.meta ?? {
      runId,
      createdAt: new Date().toISOString(),
      config,
      commit: git("rev-parse", "HEAD"),
      host: { cpu: cpus()[0].model, threads: cpus().length, ramGB: Math.round(totalmem() / 1e9) },
      caveat: "Real window on the primary screen. Times end at the desktop frame, not at the panel.",
    };
    cells.push({ target, path, file: previous ?? { meta, sessions: [], summary: {}, definitions: {} } });
  }

  let lock: Awaited<ReturnType<typeof acquireGpuRenderLock>> | undefined;
  let lockedAt = 0;
  let lastMs = 0;
  let ownTick = 0;
  const unlock = () => {
    lock?.release();
    lock = undefined;
  };
  for (let round = -warmup; round < runs; round++) {
    for (const cell of round % 2 === 0 ? cells : [...cells].reverse()) {
      const label = `${cell.target.id} ${round < 0 ? "warmup" : `${round + 1}/${runs}`}`;
      if (cell.file.sessions.some((s) => s.round === round)) continue;
      if (round < 0 && cell.file.sessions.length) continue;
      while (true) {
        if (Date.now() > deadline) {
          unlock();
          console.log(`--max-minutes reached before ${label}; rerun with the same --out to finish`);
          process.exitCode = 1;
          return;
        }
        const idle = await probe(["idleSeconds"], 0, ownTick);
        if ((idle.values["env.idleSeconds"] ?? 0) < minIdle) {
          unlock();
          await sleep(10_000);
          continue;
        }
        if (lock && Date.now() - lockedAt + lastMs > lockMs) unlock();
        if (!lock && cell.target.gpu) {
          console.log(`${label}: waiting for the GPU lock`);
          lock = await acquireGpuRenderLock({
            film: "blood-bench",
            what: label,
            timeoutMs: deadline - Date.now(),
            log: () => {},
          }).catch((err) => console.log(`${label}: ${err.message.split(";")[0]}`));
          lockedAt = Date.now();
          continue;
        }
        lock?.touch?.();
        const busy = await cpuBusyPct();
        const free = freeMb();
        const profileDir = mkdtempSync(join(tmpdir(), "blood-bench-"));
        const plan = planFor(cell.target, profileDir).map((line) =>
          line.replace(/ @(\S+)$/, (_, name) => ` ${refPath(cell.target, name)}`),
        );
        const started = Date.now();
        const result = await probe(plan, minIdle, ownTick);
        lastMs = Date.now() - started;
        removeProfile(profileDir);
        ownTick = result.values["env.ownInputTick"] ?? ownTick;
        if (busyDesktop(result.error)) {
          console.log(`${label}: ${result.error}; waiting`);
          unlock();
          ownTick = 0;
          await sleep(20_000);
          continue;
        }
        delete result.values["env.ownInputTick"];
        const metrics: Record<string, number> = { "env.cpuBusyPct": busy, "env.freeMB": free };
        for (const [name, value] of Object.entries(result.values)) {
          metrics[name.startsWith("env.") ? name : `screen.${name}`] = value;
        }
        if (cell.target.payload) {
          for (const [name, value] of Object.entries(shipped(cell.target.payload))) {
            metrics[`screen.size.${name}`] = value;
          }
        }
        console.log(`${label}: usable ${Math.round(metrics["screen.launch.usableMs"] ?? NaN)} ms, cpu ${busy}%${result.error ? `, FAILED ${result.error}` : ""}`);
        if (round >= 0) {
          record(cell.path, cell.file, {
            metrics,
            errors: result.error ? [result.error] : [],
            raw: {},
            round,
            noisy: busy > Number(options["max-cpu"] ?? 50),
            at: new Date().toISOString(),
          });
        }
        break;
      }
    }
  }
  unlock();
  for (const cell of cells) printSummary(cell.file, cell.target.id);
  console.log(`\nResults in ${outDir}`);
}

export async function screenCommand(args: string[], options: Record<string, any>) {
  const [sub, ...rest] = args;
  const names = String(options.target ?? "").split(",").filter(Boolean);
  if (sub === "size") return console.log(shipped(rest));
  if (!names.length) throw new Error("screen needs --target");
  if (sub === "run") return run(names, options);
  if (sub === "refs") {
    for (const name of names) {
      await refs(await loadTarget(name, options.exe), Number(options.wait ?? 5000), Number(options["min-idle"] ?? 60));
    }
    return;
  }
  throw new Error(`unknown screen command ${sub}`);
}
