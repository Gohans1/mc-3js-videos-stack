import { execFile } from "node:child_process";

const FIRST_PORT = 8443;
const LAST_PORT = 8999;
export const TAILSCALE_DETACH_WAIT_MS = 10_000;

export const nextServePort = (status) => {
  const held = new Set([
    ...Object.keys(status?.TCP ?? {}).map(Number),
    ...Object.keys(status?.Web ?? {}).map((host) => Number(/:(\d+)$/.exec(host)?.[1])),
  ]);
  for (let port = FIRST_PORT; port <= LAST_PORT; port++) if (!held.has(port)) return port;
  return null;
};

export const runTailscale = (args, timeout = 4000) => {
  const bin = process.env.LIVE_TAILSCALE_BIN;
  const isScript = Boolean(bin && /\.[cm]?[jt]s$/i.test(bin));
  const cmd = bin ? (isScript ? process.execPath : bin) : "tailscale";
  const argv = isScript ? [bin, ...args] : args;
  return new Promise((done) =>
    execFile(cmd, argv, { timeout, windowsHide: true }, (error, out) => done(error ? null : out)),
  );
};

export async function readTailscaleServeStatus(timeout = 2500) {
  const out = await runTailscale(["serve", "status", "--json"], timeout);
  if (out === null) return null;
  try {
    const parsed = JSON.parse(out);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export async function readTailscaleDnsHost(timeout = 1200) {
  const out = await runTailscale(["status", "--json"], timeout);
  if (out === null) return null;
  try {
    const parsed = JSON.parse(out);
    const dns = parsed?.Self?.DNSName;
    return typeof dns === "string" && dns.trim() ? dns.trim().replace(/\.$/, "").toLowerCase() : null;
  } catch {
    return null;
  }
}

export const hostsFromServeStatus = (status) => {
  const web = status?.Web;
  if (!web || typeof web !== "object") return [];
  return [
    ...new Set(
      Object.keys(web)
        .map((host) => host.replace(/:\d+$/, "").toLowerCase())
        .filter(Boolean),
    ),
  ];
};

export const tailscaleHostsForPort = (raw, port) => {
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  const web = parsed?.Web;
  if (!web || typeof web !== "object") return [];
  return Object.entries(web)
    .filter(([, w]) =>
      Object.values(w?.Handlers ?? {}).some(
        (h) =>
          /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d+)\/?$/i.exec(h?.Proxy ?? "")?.[2] ===
          String(port),
      ),
    )
    .map(([host]) => host);
};

export async function closeStaleTailscaleRoutes(
  info,
  { readStatus = readTailscaleServeStatus, closeRouteFn = closeRoute } = {},
) {
  if (
    !info ||
    !Number.isInteger(info.port) ||
    !Array.isArray(info.openedTailscalePorts) ||
    info.openedTailscalePorts.length === 0
  ) {
    return [];
  }
  const status = await readStatus(2500).catch(() => null);
  if (!status) return [];
  const activePorts = new Set(
    tailscaleHostsForPort(status, info.port)
      .map((host) => Number(/:(\d+)$/.exec(host)?.[1]))
      .filter((httpsPort) => Number.isInteger(httpsPort)),
  );
  const toClose = [...new Set(info.openedTailscalePorts)].filter(
    (httpsPort) => Number.isInteger(httpsPort) && activePorts.has(httpsPort),
  );
  if (!toClose.length) return [];
  await Promise.all(
    toClose.map((httpsPort) => Promise.resolve(closeRouteFn(httpsPort)).catch(() => false)),
  );
  return toClose;
}

export async function openRoute(port, status, { onOpen } = {}) {
  const https = nextServePort(status);
  if (https === null) return null;
  const served = await runTailscale(
    ["serve", "--bg", `--https=${https}`, `http://127.0.0.1:${port}`],
    4000,
  );
  if (served === null) return null;
  onOpen?.(https);
  console.log(
    `opened a Tailscale link to port ${port} on https port ${https} (remove it with tailscale serve --https=${https} off)`,
  );
  return readTailscaleServeStatus(3000);
}

export async function closeRoute(httpsPort, timeout = 3000) {
  if (!Number.isInteger(httpsPort) || httpsPort < FIRST_PORT || httpsPort > LAST_PORT) {
    return false;
  }
  const res = await runTailscale(["serve", `--https=${httpsPort}`, "off"], timeout);
  return res !== null;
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
