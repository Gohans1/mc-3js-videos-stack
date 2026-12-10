import { execFile } from "node:child_process";

const FIRST_PORT = 8443;
const LAST_PORT = 8999;
export const TAILSCALE_DETACH_WAIT_MS = 8000;

export const nextServePort = (status) => {
  const held = new Set([
    ...Object.keys(status?.TCP ?? {}).map(Number),
    ...Object.keys(status?.Web ?? {}).map((host) => Number(/:(\d+)$/.exec(host)?.[1])),
  ]);
  for (let port = FIRST_PORT; port <= LAST_PORT; port++) if (!held.has(port)) return port;
  return null;
};

export const runTailscale = (args, timeout = 8000) => {
  const bin = process.env.LIVE_TAILSCALE_BIN;
  const isScript = Boolean(bin && /\.[cm]?[jt]s$/i.test(bin));
  const cmd = bin ? (isScript ? process.execPath : bin) : "tailscale";
  const argv = isScript ? [bin, ...args] : args;
  return new Promise((done) =>
    execFile(cmd, argv, { timeout, windowsHide: true }, (error, out) => done(error ? null : out)),
  );
};

export async function openRoute(port, status) {
  const https = nextServePort(status);
  if (https === null) return null;
  const served = await runTailscale([
    "serve",
    "--bg",
    `--https=${https}`,
    `http://127.0.0.1:${port}`,
  ]);
  if (served === null) return null;
  console.log(
    `opened a Tailscale link to port ${port} on https port ${https} (it stays for this film's port; remove it with tailscale serve --https=${https} off)`,
  );
  try {
    return JSON.parse(await runTailscale(["serve", "status", "--json"]));
  } catch {
    return null;
  }
}

export async function waitForTailscaleInfo(
  readInfo,
  expectedPid,
  initialInfo,
  { timeoutMs = TAILSCALE_DETACH_WAIT_MS, pollMs = 100, isStopped } = {},
) {
  let latest = initialInfo;
  if (Array.isArray(latest?.tailscale)) return latest;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isStopped?.()) return latest;
    const wait = Math.min(pollMs, Math.max(0, deadline - Date.now()));
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    if (isStopped?.()) return latest;
    const cur = readInfo();
    if (cur && cur.pid === expectedPid) {
      latest = cur;
      if (Array.isArray(cur.tailscale)) return cur;
    }
  }
  return latest;
}
