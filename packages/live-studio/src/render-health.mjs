export const PRE_HEARTBEAT_TIMEOUT_MS = 300_000;
export const HEARTBEAT_QUIET_TIMEOUT_MS = 240_000;
export const ORDER_CHECK_TIMEOUT_MS = 120_000;
export const STALL_TIMEOUT_MS = 8 * 60_000;
export const SILENT_BUSY_TIMEOUT_MS = 30 * 60_000;
const BUSY_GRACE_MS = 90_000;
const BUSY_CORES = 0.2;

export const createCpuActivity = ({ read, now = () => Date.now() }) => {
  let cpu = read();
  let at = now();
  let busyAt = at;
  return () => {
    const next = read();
    const t = now();
    if (cpu === null || next === null) return null;
    if (t > at && (next - cpu) / (t - at) >= BUSY_CORES) busyAt = t;
    cpu = next;
    at = t;
    return busyAt;
  };
};

export const checkWatchdogQuiet = ({ lastAlive, quietMs }) => {
  const limitMs = lastAlive !== null ? HEARTBEAT_QUIET_TIMEOUT_MS : PRE_HEARTBEAT_TIMEOUT_MS;
  if (quietMs <= limitMs) return null;
  return {
    limitMs,
    label: lastAlive !== null ? "4 minutes" : "5 minutes",
  };
};

export const createQuietClock = (now = Date.now) => {
  const clock = {
    lastAlive: null,
    since: now(),
    frame() {
      clock.lastAlive = clock.since = now();
    },
    phase() {
      clock.since = now();
      if (clock.lastAlive !== null) clock.lastAlive = clock.since;
    },
  };
  return clock;
};

export const evaluateWatchdogTick = ({
  nowMs,
  finalPopsPending,
  finalPopsDeadline,
  finalPopsBudgetMs,
  orderPending,
  orderDeadline,
  lastAlive,
  quietSince,
  lastOutput = null,
  busyAt = null,
  stepMs = null,
}) => {
  if (finalPopsPending && nowMs > finalPopsDeadline) {
    return {
      kind: "fatal",
      message: `ERROR final: the pops check exceeded ${Math.round(finalPopsBudgetMs / 60_000)} minutes before encoding: render final --span <from s>,<to s> checks and encodes one stretch at a time, render final --join-spans joins them`,
    };
  }
  if (orderPending && nowMs > orderDeadline) {
    return {
      kind: "fatal",
      message:
        "ERROR order check exceeded 2 minutes: use --check order:<from s>,<to s> for a shorter stretch",
    };
  }
  const effectiveQuietSince = lastAlive !== null ? lastAlive : quietSince;
  const quietMs = nowMs - effectiveQuietSince;
  const quietBreach = checkWatchdogQuiet({ lastAlive, quietMs });
  const busy = busyAt !== null && nowMs - busyAt < BUSY_GRACE_MS;
  if (stepMs !== null) {
    if (quietMs > stepMs)
      return { kind: "stuck", label: `${Math.round(stepMs / 1000)} seconds`, retry: !busy };
  } else if (quietBreach && !(busy && quietMs <= SILENT_BUSY_TIMEOUT_MS)) {
    return {
      kind: "stuck",
      label: busy ? `${SILENT_BUSY_TIMEOUT_MS / 60_000} minutes` : quietBreach.label,
      retry: !busy,
    };
  }
  if (busyAt !== null && lastOutput !== null) {
    if (Math.min(nowMs - lastOutput, nowMs - busyAt) > STALL_TIMEOUT_MS)
      return { kind: "idle", label: `${STALL_TIMEOUT_MS / 60_000} minutes`, retry: false };
  }
  return null;
};

export const decidePostAttemptAction = ({
  recycleRequested,
  failed,
  transientError,
  attemptGpuCrash,
  sigStopped,
  deadlineExpired,
}) => {
  if (recycleRequested && !failed && !transientError && !attemptGpuCrash) {
    if (sigStopped) return "abort-signal";
    if (deadlineExpired) return "abort-deadline";
    return "recycle";
  }
  return "return";
};

export const reportLoads = (tell, Observer = PerformanceObserver) => {
  const files = new Set();
  const observer = new Observer((list) => {
    const before = files.size;
    for (const { name } of list.getEntries())
      if (/\.\w+$/.test(new URL(name).pathname)) files.add(name);
    if (files.size > before) tell(`building the scene: ${files.size} files loaded`);
  });
  observer.observe({ type: "resource" });
  return () => observer.disconnect();
};

export const createProgressHeartbeat = ({
  minIntervalMs = 5000,
  now = () => performance.now(),
  send,
}) => {
  let lastSentAt = -Infinity;
  return (tag = "") => {
    const t = now();
    if (t - lastSentAt < minIntervalMs) return false;
    lastSentAt = t;
    send(String(tag));
    return true;
  };
};

const CHROME_GPU_CRASH_PATTERNS = [
  /GPU process exited[^\r\n]*/i,
  /GPU process has crashed[^\r\n]*/i,
  /INVALID_OPERATION:\s*useProgram:\s*program not valid[^\r\n]*/i,
  /D3D11[^\r\n]*removed[^\r\n]*/i,
  /DXGI_ERROR_DEVICE_(?:REMOVED|RESET|HUNG)[^\r\n]*/i,
  /\b(?:GL_)?OUT_OF_MEMORY\b[^\r\n]*/i,
  /(?:ERROR|FATAL):[^\r\n]*\bOut of memory\b[^\r\n]*/i,
  /JavaScript heap out of memory[^\r\n]*/i,
];

const INFO_CONSOLE_LINE_RE = /^\[[^\]]*:INFO:CONSOLE\(\d+\)\]/;

export const matchChromeGpuCrash = (line) => {
  if (typeof line !== "string" || !line) return null;
  const isConsoleLog = INFO_CONSOLE_LINE_RE.test(line);
  for (const re of CHROME_GPU_CRASH_PATTERNS) {
    const m = re.exec(line);
    if (!m) continue;
    if (isConsoleLog && !/useProgram:\s*program not valid|GL_OUT_OF_MEMORY/i.test(m[0])) continue;
    return `Chrome GPU crash: ${m[0].trim()}`;
  }
  return null;
};

export const createChromeStderrMonitor = (onCrash) => {
  let pending = "";
  let tripped = false;

  const inspectLine = (line) => {
    if (tripped) return;
    const hit = matchChromeGpuCrash(line);
    if (!hit) return;
    tripped = true;
    onCrash(hit);
  };

  return {
    push(chunk) {
      if (tripped || chunk == null) return;
      pending += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) inspectLine(line);
    },
    flush() {
      if (pending) {
        const last = pending;
        pending = "";
        inspectLine(last);
      }
    },
    get tripped() {
      return tripped;
    },
  };
};
