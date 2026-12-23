import { execFile } from "node:child_process";
import { tmpdir } from "node:os";

import { isPidAlive } from "./gpu-lock.mjs";

const textOf = (command, args) =>
  new Promise((resolve) => {
    execFile(command, args, { cwd: tmpdir(), windowsHide: true, maxBuffer: 1 << 24, timeout: 60_000 }, (error, stdout) =>
      resolve(error ? "" : stdout),
    );
  });

const msysProcesses = (listing) =>
  listing.split("\n").flatMap((line) => {
    const cells = line.trim().split(/\s+/);
    if (!/^\d+$/.test(cells[0])) cells.shift();
    const [pid, ppid, , winpid] = cells.map(Number);
    return pid && winpid ? [{ pid, ppid, winpid }] : [];
  });

const windowsParents = async () => {
  const listing = await textOf("powershell", [
    "-NoProfile",
    "-Command",
    'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }',
  ]);
  return new Map(listing.split("\n").map((line) => line.trim().split(" ").map(Number)));
};

const msysAncestors = async () => {
  const processes = msysProcesses(await textOf("ps", []));
  const byWinPid = new Map(processes.map((row) => [row.winpid, row]));
  const byPid = new Map(processes.map((row) => [row.pid, row]));
  let row = byWinPid.get(process.pid) ?? byWinPid.get(process.ppid);
  if (!row && byWinPid.size) {
    const parents = await windowsParents();
    let winPid = process.ppid;
    for (let depth = 0; !row && winPid && depth < 8; depth++) {
      winPid = parents.get(winPid);
      row = byWinPid.get(winPid);
    }
  }
  const ancestors = [];
  while (row && ancestors.length < 32) {
    ancestors.push(row.winpid);
    row = byPid.get(row.ppid);
  }
  return ancestors;
};

export function watchOwner(onGone, { intervalMs = 3000 } = {}) {
  if (process.platform !== "win32" || !process.env.MSYSTEM || process.env.LIVE_RENDER_OUTLIVE === "1") return;
  return msysAncestors().then((ancestors) => {
    const timer = setInterval(() => {
      if (ancestors.every((pid) => isPidAlive(pid))) return;
      clearInterval(timer);
      onGone();
    }, intervalMs);
    timer.unref();
  });
}
