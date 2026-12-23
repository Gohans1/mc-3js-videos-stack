// @ts-nocheck
export const post = async (url, body) => {
  const response = await fetch(url, { method: "POST", body }).catch((cause) => {
    throw new Error(`POST ${url} (${new Blob([body]).size} bytes): the render's local server did not answer`, { cause });
  });
  if (!response.ok) {
    const err = new Error(`POST ${url}: HTTP ${response.status}`);
    err.httpStatus = response.status;
    if (String(url).startsWith("/stream-")) err.isNonEncoderError = true;
    throw err;
  }
  return response;
};
let said = Promise.resolve();
const rawConsole = {
  log: console.log.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
};
const consoleForward = { log: true, warn: true, error: true };
let forwardingConsole = false;
export const setConsoleForwardMode = (opts = {}) => {
  if (typeof opts.log === "boolean") consoleForward.log = opts.log;
  if (typeof opts.warn === "boolean") consoleForward.warn = opts.warn;
  if (typeof opts.error === "boolean") consoleForward.error = opts.error;
};
const formatConsoleArg = (arg) => {
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
};
const logTo = (url, m) =>
  (said = said.then(() => post(url, String(m))).catch((error) => rawConsole.error(m, error)));
export const log = (m) => logTo("/log", m);
export const checkLog = (m) => logTo("/check-log", m);
if (typeof window !== "undefined") {
  window.onerror = (m, s, l, c, e) => {
    log("ERROR " + String(e?.stack ?? (typeof m === "string" ? m : "script error")));
  };
  window.onunhandledrejection = (e) => {
    log("ERROR " + (e.reason?.stack ?? e.reason));
  };
  for (const level of ["log", "warn", "error"]) {
    const orig = rawConsole[level];
    const prefix = level === "log" ? "[console.log]" : `WARN [console.${level}]`;
    console[level] = (...args) => {
      orig(...args);
      if (forwardingConsole || !consoleForward[level]) return;
      forwardingConsole = true;
      try {
        const text = args.map(formatConsoleArg).join(" ");
        if (text) void log(`${prefix} ${text}`);
      } finally {
        forwardingConsole = false;
      }
    };
  }
}

export const config = async () => (await fetch("/config")).json();
export const canvas = () => document.getElementById("gl") as HTMLCanvasElement;
export const still = async (name, from, quality = 0.92) => {
  const blob = await new Promise((res) =>
    /\.png$/i.test(name)
      ? from.toBlob(res, "image/png")
      : from.toBlob(res, "image/jpeg", quality),
  );
  if (!blob || blob.size <= 0) {
    throw new Error(
      `still ${name}: canvas.toBlob returned empty or null readback (possible WebGL context loss)`,
    );
  }
  return post(`/still/${name}`, blob);
};
export const done = (chunks?: number) =>
  said.then(() => post("/done", chunks === undefined ? "" : String(chunks)));
