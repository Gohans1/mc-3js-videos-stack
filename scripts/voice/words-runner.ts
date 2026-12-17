import { spawn, spawnSync } from "node:child_process";
import { basename } from "node:path";

type GpuLockHandle = { release: () => void; lockPath: string | null; bypassed: boolean };
type AcquireGpuRenderLock = (opts?: {
  film?: string;
  what?: string;
  lockPath?: string;
  minFreeVramMb?: number;
  bypass?: boolean;
  handleSignals?: boolean;
}) => Promise<GpuLockHandle>;

let gpuLockModPromise: Promise<{ acquireGpuRenderLock: AcquireGpuRenderLock }> | undefined;
const loadGpuLock = () =>
  (gpuLockModPromise ??= import(
    new URL("../../packages/live-studio/src/gpu-lock.mjs", import.meta.url).href
  ) as Promise<{ acquireGpuRenderLock: AcquireGpuRenderLock }>);

let killProcModPromise: Promise<{ attachChildToKillOnExit: (pid: number) => boolean }> | undefined;
const loadKillProcess = () =>
  (killProcModPromise ??= import(
    new URL("../../packages/live-studio/src/kill-process.mjs", import.meta.url).href
  ) as Promise<{ attachChildToKillOnExit: (pid: number) => boolean }>);

export interface RunAsrWordsOptions {
  python: string;
  args: string[];
  film: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  minFreeVramMb?: number;
}

export interface RunAsrWordsResult {
  status: number | null;
  stderr: string;
  error?: Error;
}

const killTree = (pid: number | undefined): void => {
  if (!pid || pid <= 0) return;
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/T", "/F", "/PID", String(pid)], {
        stdio: "ignore",
        windowsHide: true,
        timeout: 5000,
      });
      return;
    } catch {}
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
};

export async function runAsrWords({
  python,
  args,
  film,
  env = process.env,
  timeoutMs,
  minFreeVramMb = 2000,
}: RunAsrWordsOptions): Promise<RunAsrWordsResult> {
  const bypass = (env.ASR_DEVICE ?? "").trim().toLowerCase() === "cpu";
  const [{ acquireGpuRenderLock }, { attachChildToKillOnExit }] = await Promise.all([
    loadGpuLock(),
    loadKillProcess(),
  ]);
  const gpuLock = await acquireGpuRenderLock({
    film: basename(film),
    what: "voice:align",
    lockPath: env.LIVE_GPU_LOCK || undefined,
    minFreeVramMb,
    bypass,
    handleSignals: false,
  });

  let child: ReturnType<typeof spawn> | null = null;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cleanupAndExit = (code: number) => {
    if (timer) clearTimeout(timer);
    killTree(child?.pid);
    gpuLock.release();
    process.exit(code);
  };
  const onSigInt = () => cleanupAndExit(130);
  const onSigTerm = () => cleanupAndExit(143);
  process.on("SIGINT", onSigInt);
  process.on("SIGTERM", onSigTerm);

  try {
    return await new Promise<RunAsrWordsResult>((resolve) => {
      let stderr = "";
      let settled = false;
      const done = (result: RunAsrWordsResult) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(result);
      };
      try {
        child = spawn(python, args, {
          stdio: ["ignore", "inherit", "pipe"],
          env,
          windowsHide: true,
        });
        if (child.pid) attachChildToKillOnExit(child.pid);
      } catch (err) {
        done({ status: null, stderr: "", error: err as Error });
        return;
      }
      timer = setTimeout(() => {
        timedOut = true;
        killTree(child?.pid);
      }, timeoutMs);
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        stderr += chunk;
        if (stderr.length > 65_536) stderr = stderr.slice(-32_768);
      });
      child.on("error", (err) => {
        done({ status: null, stderr, error: err });
      });
      child.on("close", (code, signal) => {
        if (timedOut) {
          done({
            status: code,
            stderr,
            error: new Error(`timed out after ${Math.round(timeoutMs / 1000)}s`),
          });
          return;
        }
        done({
          status: code ?? (signal ? 1 : 0),
          stderr,
        });
      });
    });
  } finally {
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
    gpuLock.release();
  }
}
