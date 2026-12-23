import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION = 1;
const BASIC_ACCOUNTING_BYTES = 48;
const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION = 9;
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
const EXTENDED_LIMIT_INFO_BYTES = 144;
const LIMIT_FLAGS_OFFSET = 16;
const PROCESS_SET_QUOTA = 0x0100;
const PROCESS_TERMINATE = 0x0001;
const PROCESS_ASSIGN_RIGHTS = PROCESS_SET_QUOTA | PROCESS_TERMINATE;

let kernel32Cache;
let sharedKillJob = null;

function loadKernel32() {
  if (kernel32Cache !== undefined) return kernel32Cache;
  if (
    process.platform !== "win32" ||
    typeof Bun === "undefined" ||
    (process.arch !== "x64" && process.arch !== "arm64")
  ) {
    kernel32Cache = null;
    return null;
  }
  try {
    const req = createRequire(import.meta.url);
    const { dlopen, FFIType, ptr } = req("bun:ffi");
    const lib = dlopen("kernel32.dll", {
      CreateJobObjectW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
      SetInformationJobObject: {
        args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32],
        returns: FFIType.i32,
      },
      OpenProcess: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.ptr },
      AssignProcessToJobObject: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
      QueryInformationJobObject: {
        args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32, FFIType.ptr],
        returns: FFIType.i32,
      },
      GetProcessTimes: {
        args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr],
        returns: FFIType.i32,
      },
      QueryProcessCycleTime: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    });
    kernel32Cache = { symbols: lib.symbols, ptr };
    return kernel32Cache;
  } catch {
    kernel32Cache = null;
    return null;
  }
}

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const FILETIME_UNIX_EPOCH_MS = 11_644_473_600_000;
const ANOTHER_USERS_PROCESS = Object.freeze({ startedMs: null, cycles: 0n });

export function readProcessUsage(pid) {
  const k32 = loadKernel32();
  if (!k32 || !Number.isInteger(pid) || pid <= 0) return null;
  const { symbols, ptr } = k32;
  try {
    const handle = symbols.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if (!handle) return ANOTHER_USERS_PROCESS;
    try {
      const out = new BigUint64Array(5);
      const times = [0, 8, 16, 24].map((offset) => ptr(out, offset));
      if (!symbols.GetProcessTimes(handle, ...times)) return null;
      if (!symbols.QueryProcessCycleTime(handle, ptr(out, 32))) return null;
      return { startedMs: Number(out[0] / 10_000n) - FILETIME_UNIX_EPOCH_MS, cycles: out[4] };
    } finally {
      symbols.CloseHandle(handle);
    }
  } catch {
    return null;
  }
}

export function createKillOnCloseJob() {
  const k32 = loadKernel32();
  if (!k32) return null;
  const { symbols, ptr } = k32;
  let job;
  try {
    job = symbols.CreateJobObjectW(null, null);
    if (!job) return null;
    const info = new Uint8Array(EXTENDED_LIMIT_INFO_BYTES);
    new DataView(info.buffer).setUint32(
      LIMIT_FLAGS_OFFSET,
      JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
      true,
    );
    const ok = symbols.SetInformationJobObject(
      job,
      JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
      ptr(info),
      EXTENDED_LIMIT_INFO_BYTES,
    );
    if (!ok) {
      symbols.CloseHandle(job);
      return null;
    }
  } catch {
    if (job) {
      try {
        symbols.CloseHandle(job);
      } catch {}
    }
    return null;
  }
  let closed = false;
  return {
    assign(pid) {
      if (closed || !Number.isInteger(pid) || pid <= 0) return false;
      let procHandle = null;
      try {
        procHandle = symbols.OpenProcess(PROCESS_ASSIGN_RIGHTS, 0, pid);
        if (!procHandle) return false;
        return Boolean(symbols.AssignProcessToJobObject(job, procHandle));
      } catch {
        return false;
      } finally {
        if (procHandle) {
          try {
            symbols.CloseHandle(procHandle);
          } catch {}
        }
      }
    },
    cpuMs() {
      if (closed) return null;
      try {
        const info = new Uint8Array(BASIC_ACCOUNTING_BYTES);
        const read = symbols.QueryInformationJobObject(
          job,
          JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION,
          ptr(info),
          BASIC_ACCOUNTING_BYTES,
          null,
        );
        if (!read) return null;
        const view = new DataView(info.buffer);
        return Number(view.getBigInt64(0, true) + view.getBigInt64(8, true)) / 10_000;
      } catch {
        return null;
      }
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        symbols.CloseHandle(job);
      } catch {}
    },
  };
}

export function attachChildToKillOnExit(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (!sharedKillJob) sharedKillJob = createKillOnCloseJob();
  if (!sharedKillJob) return false;
  return sharedKillJob.assign(pid);
}

export const attachedChildrenCpuMs = () => sharedKillJob?.cpuMs() ?? null;

const BUN_VALUE_FLAGS = new Set([
  "-c",
  "--config",
  "--cwd",
  "-d",
  "--define",
  "--env-file",
  "--filter",
  "-r",
  "--preload",
  "--port",
]);

export function splitCmdline(cmdline) {
  const args = [];
  let cur = "";
  let inQuotes = false;
  let inToken = false;
  for (let i = 0; i < cmdline.length; i += 1) {
    const ch = cmdline[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      inToken = true;
    } else if (!inQuotes && /\s/.test(ch)) {
      if (inToken) {
        args.push(cur);
        cur = "";
        inToken = false;
      }
    } else {
      cur += ch;
      inToken = true;
    }
  }
  if (inQuotes) return null;
  if (inToken) args.push(cur);
  return args;
}

export function matchBunScriptCmdline(cmdline, scriptName, { expectedPort, defaultPort } = {}) {
  let tokens;
  if (Array.isArray(cmdline)) {
    if (!cmdline.every((t) => typeof t === "string")) return false;
    tokens = cmdline;
  } else if (typeof cmdline === "string" && cmdline.trim()) {
    tokens = splitCmdline(cmdline);
  } else {
    return false;
  }
  if (!tokens || tokens.length < 2) return false;
  const exe = tokens[0].replace(/^.*[\\/]/, "").toLowerCase();
  if (exe !== "bun" && exe !== "bun.exe") return false;
  const target = scriptName.toLowerCase();
  let scriptIdx = -1;
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.replace(/^.*[\\/]/, "").toLowerCase() === target) {
      scriptIdx = i;
      break;
    }
    const lower = tok.toLowerCase();
    if (lower === "run") continue;
    if (tok.startsWith("-")) {
      if (!tok.includes("=") && BUN_VALUE_FLAGS.has(lower)) i += 1;
      continue;
    }
    return false;
  }
  if (scriptIdx === -1) return false;
  const rest = tokens.slice(scriptIdx + 1);
  const portArg = /^\d+$/.test(rest[0] ?? "") ? rest[0] : undefined;
  const flags = portArg ? rest.slice(1) : rest;
  if (flags.some((a) => a !== "--lan")) return false;
  if (Number.isInteger(expectedPort)) {
    if (portArg !== undefined) return Number(portArg) === expectedPort;
    if (Number.isInteger(defaultPort)) return defaultPort === expectedPort;
  }
  return true;
}

export function readProcessCmdline(pid, { timeoutMs = 12_000 } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return { ok: true, cmdline: null };
  if (process.platform === "win32") {
    const r = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}" -ErrorAction SilentlyContinue).CommandLine`,
      ],
      { encoding: "utf8", timeout: timeoutMs, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    if (r.error || r.status !== 0) return { ok: false, cmdline: null };
    const line = (r.stdout ?? "").trim();
    return { ok: true, cmdline: line || null };
  }
  if (process.platform === "linux") {
    try {
      const raw = readFileSync(`/proc/${pid}/cmdline`, "utf8");
      if (!raw) return { ok: true, cmdline: null };
      const argv = (raw.endsWith("\0") ? raw.slice(0, -1) : raw).split("\0");
      return { ok: true, cmdline: argv.length ? argv : null };
    } catch (e) {
      if (e?.code === "ENOENT" || e?.code === "ESRCH") return { ok: true, cmdline: null };
      return { ok: false, cmdline: null };
    }
  }
  const r = spawnSync("ps", ["-p", String(pid), "-o", "args="], {
    encoding: "utf8",
    timeout: 5000,
  });
  if (r.error) return { ok: false, cmdline: null };
  const line = (r.stdout ?? "").trim();
  return { ok: true, cmdline: r.status === 0 && line ? line : null };
}

export function killProcessTree(pid, fallbackKill) {
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
        timeout: 5000,
      });
    } catch {}
    try {
      fallbackKill?.();
    } catch {}
    return;
  }
  let usedGroup = true;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    usedGroup = false;
    try {
      fallbackKill?.();
    } catch {
      return;
    }
  }
  setTimeout(() => {
    try {
      process.kill(usedGroup ? -pid : pid, "SIGKILL");
    } catch {}
  }, 1500).unref?.();
}

export function killProcessTreeAsync(pid, fallbackKill, { timeoutMs = 5000, force = true } = {}) {
  if (process.platform === "win32") {
    return new Promise((done) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          fallbackKill?.();
        } catch {}
        done();
      };
      let child;
      try {
        child = spawn("taskkill", ["/PID", String(pid), "/T", ...(force ? ["/F"] : [])], {
          windowsHide: true,
          stdio: "ignore",
        });
      } catch {
        finish();
        return;
      }
      const timer = setTimeout(() => {
        try {
          child.kill();
          child.unref();
        } catch {}
        finish();
      }, timeoutMs);
      child.once("exit", finish);
      child.once("error", finish);
    });
  }
  killProcessTree(pid, fallbackKill);
  return Promise.resolve();
}
