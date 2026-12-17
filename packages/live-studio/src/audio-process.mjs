import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { attachChildToKillOnExit, killProcessTree } from "./kill-process.mjs";

const script = fileURLToPath(new URL("../../../scripts/sound/process.py", import.meta.url));
const pending = new Map();
const activeChildren = new Set();
const activeTempDirs = new Set();
let exitHookInstalled = false;
const MAX_JOBS = 2;
const MAX_OUTPUT_BYTES = 384 * 1024 * 1024;
let activeJobs = 0;
const waitQueue = [];

const ensureExitHook = () => {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once("exit", () => {
    stopAudioProcesses();
  });
};

const trackChild = (child) => {
  if (!child) return child;
  ensureExitHook();
  if (child.pid) attachChildToKillOnExit(child.pid);
  activeChildren.add(child);
  const untrack = () => activeChildren.delete(child);
  child.once("exit", untrack);
  child.once("close", untrack);
  child.once("error", untrack);
  return child;
};

export const stopAudioProcesses = () => {
  for (const child of activeChildren) {
    activeChildren.delete(child);
    if (child.exitCode !== null || child.signalCode !== null) continue;
    if (child.pid) killProcessTree(child.pid, () => child.kill());
    else {
      try {
        child.kill();
      } catch {}
    }
  }
  for (const dir of activeTempDirs) {
    activeTempDirs.delete(dir);
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {}
  }
};

const runTrackedExecFile = (
  cmd,
  args,
  { input = null, timeoutMs = 120_000, maxBuffer = 1024 * 1024 } = {},
) =>
  new Promise((done, fail) => {
    let settled = false;
    let timedOut = false;
    let timer;
    const child = trackChild(
      execFile(cmd, args, { windowsHide: true, maxBuffer }, (error, stdout, stderr) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        if (error || timedOut) {
          fail(
            new Error(
              sanitizeProcessError(
                stderr,
                timedOut
                  ? `${cmd} timed out after ${Math.round(timeoutMs / 1000)}s`
                  : error?.message,
              ),
            ),
          );
          return;
        }
        done({ stdout, stderr });
      }),
    );
    timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      if (child.pid) killProcessTree(child.pid, () => child.kill());
      else {
        try {
          child.kill();
        } catch {}
      }
    }, timeoutMs);
    timer.unref?.();
    if (input !== null && child.stdin) {
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    }
  });

export const withSlot = async (fn) => {
  while (activeJobs >= MAX_JOBS) {
    await new Promise((resume) => waitQueue.push(resume));
  }
  activeJobs++;
  try {
    return await fn();
  } finally {
    activeJobs--;
    waitQueue.shift()?.();
  }
};

const sanitizeProcessError = (stderr, fallback) => {
  const line =
    String(stderr || "")
      .trim()
      .split("\n")
      .at(-1) || String(fallback || "Audio processing failed");
  return line
    .replace(
      /[A-Za-z]:[\\/][^\s"']+|\/(?:Users|home|tmp|var|etc|private|mnt)[\\/][^\s"']+/g,
      "<path>",
    )
    .slice(0, 240);
};

export const analyzeBeats = (source, settings, python) =>
  withSlot(async () => {
    const beatScript = fileURLToPath(
      new URL("../../../scripts/sound/beats.py", import.meta.url),
    );
    const { stdout } = await runTrackedExecFile(python, [beatScript, source], {
      input: JSON.stringify(settings),
      timeoutMs: 120_000,
      maxBuffer: 1024 * 1024,
    });
    return JSON.parse(stdout);
  });

const KEEP_BYTES = 1024 ** 3;
const OPUS = ["-c:a", "libopus", "-b:a", "96k"];
const keptPath = async (kept, source, settings, small, bits = 32, scriptPath = script) => {
  const [src, dsp] = await Promise.all([stat(source), stat(scriptPath)]);
  const fmt = small ? OPUS : bits === 16 ? "s16" : "f32";
  const id = createHash("sha1")
    .update(JSON.stringify([source, src.size, src.mtimeMs, dsp.mtimeMs, settings, fmt]))
    .digest("hex");
  return join(kept, `${id}.${small ? "webm" : "wav"}`);
};
const prune = async (kept) => {
  const files = await Promise.all(
    (await readdir(kept))
      .filter((n) => /\.(webm|wav)(\.new)?$/.test(n))
      .map(async (n) => {
        const { size, mtimeMs } = await stat(join(kept, n));
        return { n, size, mtimeMs };
      }),
  );
  let total = 0;
  for (const f of files.toSorted((a, b) => b.mtimeMs - a.mtimeMs))
    if ((total += f.size) > KEEP_BYTES) await rm(join(kept, f.n), { force: true });
};
export const renderAudio = (
  source,
  settings,
  python,
  { small = false, bits = 32, kept = null, scriptPath = script } = {},
) => {
  const normBits = !small && bits === 16 ? 16 : 32;
  const key = JSON.stringify([source, settings, small, normBits, scriptPath]);
  if (pending.has(key)) return pending.get(key);
  const job = (async () => {
    const keep = kept ? await keptPath(kept, source, settings, small, normBits, scriptPath) : null;
    if (keep && existsSync(keep)) {
      try {
        return await readFile(keep);
      } catch {}
    }
    return withSlot(async () => {
      if (keep && existsSync(keep)) {
        try {
          return await readFile(keep);
        } catch {}
      }
      const dir = await mkdtemp(join(tmpdir(), "studio-processed-")),
        out = join(dir, "clip.wav");
      ensureExitHook();
      activeTempDirs.add(dir);
      try {
        const args =
          normBits === 16 ? [scriptPath, source, out, "--bits", "16"] : [scriptPath, source, out];
        await runTrackedExecFile(python, args, {
          input: JSON.stringify(settings),
          timeoutMs: 120_000,
          maxBuffer: 1024 * 1024,
        });
        const st = await stat(out);
        if (st.size > MAX_OUTPUT_BYTES) {
          throw new Error("Processed audio exceeds maximum buffer size");
        }
        const opus = join(dir, "clip.webm");
        if (small) {
          await runTrackedExecFile("ffmpeg", ["-v", "error", "-y", "-i", out, ...OPUS, opus], {
            timeoutMs: 120_000,
            maxBuffer: 1024 * 1024,
          });
        }
        const bytes = await readFile(small ? opus : out);
        if (keep) {
          await mkdir(kept, { recursive: true });
          await writeFile(`${keep}.new`, bytes);
          await rename(`${keep}.new`, keep);
          await prune(kept).catch(() => {});
        }
        return bytes;
      } finally {
        await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {});
        activeTempDirs.delete(dir);
      }
    });
  })().finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
};
