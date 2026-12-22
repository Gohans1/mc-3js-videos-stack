import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { compileCameraClock } from "../camera-clock.mjs";
import { compileTiming } from "../timing.mjs";
import { warp } from "../warp.mjs";

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;
export const MAX_NESTING = 64;

const JSON_NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export class UsageError extends Error {
  constructor(message, code = "USAGE_ERROR") {
    super(message);
    this.name = "UsageError";
    this.code = code;
    this.exitCode = EXIT_USAGE;
  }
}

export class OpError extends Error {
  constructor(message, code = "OP_ERROR", details) {
    super(message);
    this.name = "OpError";
    this.code = code;
    this.details = details;
    this.exitCode = EXIT_ERROR;
  }
}

export const stripBom = (text) =>
  typeof text === "string" && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

export const isBrokenPipe = (err) =>
  err?.code === "EPIPE" || err?.code === "ERR_STREAM_DESTROYED";

export const writeStdout = (text, stream = process.stdout) => {
  try {
    stream.write(text);
    return true;
  } catch (err) {
    if (isBrokenPipe(err)) return false;
    throw err;
  }
};

export const writeJson = (value, { compact = false, stream = process.stdout } = {}) => {
  const line = compact ? JSON.stringify(value) : JSON.stringify(value, null, 2);
  return writeStdout(`${line}\n`, stream);
};

export const isPlainObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

export const assertSafeJsonValue = (val, depth = 0, label = "JSON value") => {
  if (depth > MAX_NESTING) {
    throw new UsageError(`${label} exceeds max nesting depth of ${MAX_NESTING}`);
  }
  if (typeof val === "number" && !Number.isFinite(val)) {
    throw new UsageError(`Non-finite number (${val}) in ${label}`);
  }
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      assertSafeJsonValue(val[i], depth + 1, label);
    }
    return val;
  }
  if (val !== null && typeof val === "object") {
    for (const key of Object.getOwnPropertyNames(val)) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new UsageError(`Forbidden key "${key}" in ${label}`);
      }
      assertSafeJsonValue(val[key], depth + 1, label);
    }
  }
  return val;
};

export const assertRangePair = (
  params,
  { fromKey = "from", toKey = "to", label = "range", allowLoneTo = false } = {},
) => {
  const hasFrom = params?.[fromKey] !== undefined && params?.[fromKey] !== null;
  const hasTo = params?.[toKey] !== undefined && params?.[toKey] !== null;
  if (hasFrom && !hasTo) {
    throw new UsageError(`Range parameter "${fromKey}" requires "${toKey}" (${label})`);
  }
  if (!hasFrom && hasTo && !allowLoneTo) {
    throw new UsageError(`Range parameter "${toKey}" requires "${fromKey}" (${label})`);
  }
  return hasFrom && hasTo;
};

export const safeAssignObject = (target, source) => {
  for (const key of Object.getOwnPropertyNames(source)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new UsageError(`Forbidden key "${key}"`);
    }
    Object.defineProperty(target, key, {
      value: source[key],
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return target;
};

const POWERSHELL_JSON_HINT =
  " (PowerShell strips quotes from inline JSON — pipe via --input - or use --input file.json, or nested keys like key.intensity=4.59)";

const looksLikeUnquotedPowerShellJson = (text) =>
  /^\{\s*[a-zA-Z_]\w*\s*:|^\[\s*\{\s*[a-zA-Z_]\w*\s*:/.test(text);

export const coerceValue = (raw) => {
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;
  if (JSON_NUMBER_RE.test(trimmed)) {
    const n = Number(trimmed);
    if (!Number.isFinite(n)) {
      throw new UsageError(`Non-finite number "${raw}"`);
    }
    return n;
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[") || trimmed.startsWith('"')) {
    try {
      return assertSafeJsonValue(JSON.parse(trimmed), 0, `value "${raw}"`);
    } catch (err) {
      if (err instanceof UsageError) throw err;
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        const hint = looksLikeUnquotedPowerShellJson(trimmed) ? POWERSHELL_JSON_HINT : "";
        throw new UsageError(`Invalid JSON value "${raw}": ${err.message}${hint}`);
      }
      if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
        throw new UsageError(`Invalid quoted JSON string "${raw}": ${err.message}`);
      }
    }
  }
  return raw;
};

export const setNestedKey = (target, dottedKey, value) => {
  if (typeof dottedKey !== "string" || !dottedKey) {
    throw new UsageError("Parameter key cannot be empty");
  }
  const parts = dottedKey.split(".");
  if (parts.length > MAX_NESTING) {
    throw new UsageError(
      `Nested key "${dottedKey}" exceeds max nesting depth of ${MAX_NESTING}`,
    );
  }
  let cur = target;
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg) {
      throw new UsageError(`Invalid empty segment in parameter key "${dottedKey}"`);
    }
    if (FORBIDDEN_KEYS.has(seg)) {
      throw new UsageError(`Forbidden key segment "${seg}" in "${dottedKey}"`);
    }
    if (i === parts.length - 1) {
      Object.defineProperty(cur, seg, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      return target;
    }
    const existing = Object.hasOwn(cur, seg) ? cur[seg] : undefined;
    if (existing === undefined) {
      const next = {};
      Object.defineProperty(cur, seg, {
        value: next,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      cur = next;
    } else if (isPlainObject(existing)) {
      cur = existing;
    } else {
      throw new UsageError(
        `Cannot nest "${dottedKey}": "${parts.slice(0, i + 1).join(".")}" is already a ${typeof existing}`,
      );
    }
  }
  return target;
};

const parseJsonObjectText = (text, label) => {
  const clean = stripBom(text).trim();
  if (!clean) return {};
  let parsed;
  try {
    parsed = JSON.parse(clean);
  } catch (err) {
    const hint = looksLikeUnquotedPowerShellJson(clean) ? POWERSHELL_JSON_HINT : "";
    throw new UsageError(`${label} is not valid JSON: ${err.message}${hint}`);
  }
  if (!isPlainObject(parsed)) {
    throw new UsageError(`${label} must be a JSON object`);
  }
  return assertSafeJsonValue(parsed, 0, label);
};

export const readInputJson = (inputPath, readStdin = () => readFileSync(0, "utf8")) => {
  const raw =
    inputPath === "-" ? readStdin() : readFileSync(resolve(inputPath), "utf8");
  return parseJsonObjectText(raw, inputPath === "-" ? "stdin --input" : `--input "${inputPath}"`);
};

export const parseParams = (tokens = [], { inputFile, readStdin, flagParams } = {}) => {
  const out = {};
  if (inputFile !== undefined && inputFile !== null) {
    safeAssignObject(out, readInputJson(inputFile, readStdin));
  }
  if (flagParams && isPlainObject(flagParams)) {
    assertSafeJsonValue(flagParams, 0, "flag parameters");
    safeAssignObject(out, flagParams);
  }
  for (const token of tokens) {
    if (typeof token !== "string") {
      throw new UsageError(`Expected string parameter token, got ${typeof token}`);
    }
    const trimmed = token.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("{")) {
      safeAssignObject(out, parseJsonObjectText(trimmed, "inline JSON parameter"));
      continue;
    }
    const eq = token.indexOf("=");
    if (eq <= 0) {
      throw new UsageError(
        `Unexpected argument "${token}": expected key=value or a JSON object '{...}'`,
      );
    }
    const key = token.slice(0, eq).trim();
    const val = token.slice(eq + 1);
    setNestedKey(out, key, coerceValue(val));
  }
  return out;
};

const kebabToCamel = (s) => s.replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase());

const GLOBAL_BOOL_FLAGS = new Map([
  ["--dry-run", "dryRun"],
  ["--diff", "diff"],
  ["--atomic", "atomic"],
  ["--keep-going", "keepGoing"],
  ["--offline", "offline"],
  ["--compact", "compact"],
  ["--json", "json"],
  ["--allow-offline", "allowOffline"],
  ["--help", "help"],
  ["-h", "help"],
]);

const GLOBAL_VALUE_OPTS = new Map([
  ["--film", "film"],
  ["--input", "input"],
]);

const OPTIONAL_GLOBAL_BOOL_FLAGS = new Map([["--no-wait", "noWait"]]);

const OPTIONAL_GLOBAL_VALUE_OPTS = new Map([["--expected-revision", "expectedRevision"]]);

const COMMAND_VALUE_OPTS = new Set([
  "from",
  "to",
  "shot",
  "track",
  "id",
  "search",
  "dir",
  "since",
  "base",
  "at",
  "crop",
  "cols",
  "compare",
  "ref-at",
  "fps",
  "clock",
  "keep",
  "file",
  "kind",
  "color",
  "name",
  "duration",
  "doc",
  "row",
  "actor",
  "preset",
  "look",
  "retime",
  "voice-map-path",
  "max-words",
  "max-chars",
  "min-dur",
  "max-dur",
  "delta",
  "step",
  "slot",
  "lane",
  "lanes",
  "edge",
  "ratio",
  "width",
  "height",
  "out-dir",
  "label",
  "mode",
  "target",
  "placement",
  "min-frames",
  "min-gap-sec",
  "job-id",
  "key",
  "regex",
  "field",
  "value",
]);

const FLAG_SHAPED = /^--(?:[\w-][\w.-]*(?:=[^]*)?)?$/;

const flagTakes = (command, key, param, next) => {
  if (next === undefined || FLAG_SHAPED.test(next) || GLOBAL_BOOL_FLAGS.has(next)) return false;
  if (next.includes("=") && Object.hasOwn(command.params, next.split(/[.=]/, 1)[0])) return false;
  const types = [param.type].flat();
  const json = next.trim().startsWith("{");
  if (!types.includes("boolean")) return !(json && next.includes(`"${key}":`));
  if (next === "true" || next === "false") return true;
  if (!next.trim() || types.every((type) => type === "boolean" || type === "null")) return false;
  if (!json) return !next.includes("=");
  const keys = Object.keys(parseJsonObjectText(next.trim(), "inline JSON parameter"));
  return keys.some((name) => !Object.hasOwn(command.params, name));
};

export const parseArgv = (argv = [], command = null) => {
  const flags = {
    film: undefined,
    input: undefined,
    dryRun: false,
    diff: false,
    atomic: false,
    keepGoing: false,
    offline: false,
    compact: false,
    json: false,
    allowOffline: false,
    help: false,
  };
  const positionals = [];
  const flagParams = {};
  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (afterDoubleDash) {
      positionals.push(arg);
      continue;
    }
    if (arg === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (GLOBAL_BOOL_FLAGS.has(arg)) {
      flags[GLOBAL_BOOL_FLAGS.get(arg)] = true;
      continue;
    }
    if (OPTIONAL_GLOBAL_BOOL_FLAGS.has(arg)) {
      flags[OPTIONAL_GLOBAL_BOOL_FLAGS.get(arg)] = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const optName = eq > 0 ? arg.slice(0, eq) : arg;

    if (GLOBAL_VALUE_OPTS.has(optName) || OPTIONAL_GLOBAL_VALUE_OPTS.has(optName)) {
      const key = GLOBAL_VALUE_OPTS.get(optName) ?? OPTIONAL_GLOBAL_VALUE_OPTS.get(optName);
      if (eq > 0) {
        flags[key] = arg.slice(eq + 1);
      } else {
        if (i + 1 >= argv.length) {
          throw new UsageError(`Option ${optName} requires a value`);
        }
        flags[key] = argv[++i];
      }
      continue;
    }

    if (arg.startsWith("--")) {
      const rawName = (eq > 0 ? arg.slice(2, eq) : arg.slice(2)).trim();
      if (!rawName) throw new UsageError(`Invalid option "${arg}"`);
      const camel = kebabToCamel(rawName);
      const root = camel.split(".")[0];
      const param = command && Object.hasOwn(command.params, root) ? command.params[root] : null;
      const next = argv[i + 1];
      if (eq > 0) {
        setNestedKey(flagParams, camel, coerceValue(arg.slice(eq + 1)));
      } else if (COMMAND_VALUE_OPTS.has(rawName) || (param && flagTakes(command, camel, param, next))) {
        if (i + 1 >= argv.length) {
          throw new UsageError(`Option --${rawName} requires a value`);
        }
        setNestedKey(flagParams, camel, coerceValue(argv[++i]));
      } else {
        const stray =
          command && !param && positionals.length && next !== undefined && !/^(-(?!\d)|\{)|=/.test(next);
        if (stray) {
          throw new UsageError(
            `${command.id} has no parameter --${rawName}: bun run film describe ${command.id} lists them`,
          );
        }
        setNestedKey(flagParams, camel, true);
      }
      continue;
    }

    if (arg.startsWith("-") && arg.length > 1 && !/^-\d/.test(arg)) {
      throw new UsageError(`Unknown short option "${arg}"`);
    }

    positionals.push(arg);
  }

  return { flags, positionals, flagParams };
};

export const parseTimeValue = (val, { fps = 30, allowNegative = false } = {}) => {
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new UsageError(`Invalid fps ${fps}: expected a positive number`);
  }
  let seconds;
  if (typeof val === "number") {
    seconds = val;
  } else if (typeof val === "string") {
    const s = val.trim();
    if (!s) throw new UsageError("Time value cannot be empty");
    const msMatch = /^ms:([+-]?(?:\d+\.?\d*|\.\d+))$/i.exec(s);
    const frameMatch = /^(?:f|frame):([+-]?(?:\d+\.?\d*|\.\d+))$/i.exec(s);
    const hmsMatch = /^(-?)(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(s);
    const msColonMatch = /^(-?)(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(s);
    const numMatch = /^([+-]?(?:\d+\.?\d*|\.\d+))s?$/i.exec(s);
    if (msMatch) {
      seconds = Number(msMatch[1]) / 1000;
    } else if (frameMatch) {
      seconds = Number(frameMatch[1]) / fps;
    } else if (hmsMatch) {
      const sign = hmsMatch[1] === "-" ? -1 : 1;
      const h = Number(hmsMatch[2]);
      const m = Number(hmsMatch[3]);
      const sec = Number(hmsMatch[4]);
      if (m >= 60 || sec >= 60) {
        throw new UsageError(`Invalid timecode "${val}": minutes and seconds must be < 60`);
      }
      seconds = sign * (h * 3600 + m * 60 + sec);
    } else if (msColonMatch) {
      const sign = msColonMatch[1] === "-" ? -1 : 1;
      const m = Number(msColonMatch[2]);
      const sec = Number(msColonMatch[3]);
      if (sec >= 60) {
        throw new UsageError(`Invalid timecode "${val}": seconds must be < 60`);
      }
      seconds = sign * (m * 60 + sec);
    } else if (numMatch) {
      seconds = Number(numMatch[1]);
    } else {
      throw new UsageError(
        `Invalid time "${val}": expected seconds (3.5), MM:SS(.ms), HH:MM:SS(.ms), f:<frame>, or ms:<ms>`,
      );
    }
  } else if (isPlainObject(val)) {
    const objFps = val.fps ?? fps;
    const keys = ["seconds", "frame", "ms", "timecode"].filter((k) => val[k] !== undefined);
    if (keys.length !== 1) {
      throw new UsageError(
        `Time object must specify exactly one of seconds, frame, ms, or timecode (got ${keys.join(", ") || "none"})`,
      );
    }
    if (val.seconds !== undefined) {
      if (typeof val.seconds !== "number") {
        throw new UsageError("Time object field 'seconds' must be a number");
      }
      seconds = val.seconds;
    } else if (val.frame !== undefined) {
      if (typeof val.frame !== "number") {
        throw new UsageError("Time object field 'frame' must be a number");
      }
      seconds = val.frame / objFps;
    } else if (val.ms !== undefined) {
      if (typeof val.ms !== "number") {
        throw new UsageError("Time object field 'ms' must be a number");
      }
      seconds = val.ms / 1000;
    } else {
      seconds = parseTimeValue(val.timecode, { fps: objFps, allowNegative: true });
    }
  } else {
    throw new UsageError(`Invalid time value: ${JSON.stringify(val)}`);
  }

  if (!Number.isFinite(seconds)) {
    throw new UsageError(`Time value is not finite: ${JSON.stringify(val)}`);
  }
  if (!allowNegative && seconds < 0) {
    throw new UsageError(`Time value cannot be negative: ${seconds}`);
  }
  return seconds;
};

const CLOCK_NAMES = new Set(["voice", "scene", "heard", "output", "camera"]);
const normalizeClockName = (clock) => (clock === "output" ? "heard" : clock);

const buildClockBundle = (timingData, fallbackSeconds) => {
  if (!timingData) return null;
  if (typeof timingData.outputAt === "function" && typeof timingData.sourceAt === "function") {
    return {
      voiceWarp: [],
      pictureClock: timingData,
      cameraClock: timingData,
    };
  }
  const timing = timingData.timing ?? timingData;
  const edit = timingData.edit ?? {};
  const shots = Array.isArray(timingData.shots) ? timingData.shots : [];
  const voiceWarp = edit.voice?.warp ?? timingData.voiceWarp ?? [];
  const baseDur =
    timingData.duration ??
    (typeof edit.end === "number" ? warp(voiceWarp, edit.end, 0, 1) : undefined) ??
    Math.max(3600, fallbackSeconds + 60);
  const pictureClock = compileTiming(timing ?? {}, baseDur);
  const warpedShots = shots.map((s) => ({
    ...s,
    t: warp(voiceWarp, s.t ?? 0, 0, 1),
  }));
  const cameraClock = compileCameraClock(pictureClock, warpedShots);
  return { voiceWarp, pictureClock, cameraClock };
};

export const resolveTime = (
  val,
  clock = "scene",
  timingData = null,
  { fps = 30, to = "scene", allowNegative = false } = {},
) => {
  const rawClock = isPlainObject(val) && typeof val.clock === "string" ? val.clock : clock;
  const fromClock = normalizeClockName(rawClock ?? "scene");
  const targetClock = normalizeClockName(to ?? "scene");
  if (!CLOCK_NAMES.has(fromClock)) {
    throw new UsageError(
      `Unknown clock "${rawClock}": expected voice, scene, heard, or camera`,
    );
  }
  if (!CLOCK_NAMES.has(targetClock)) {
    throw new UsageError(
      `Unknown target clock "${to}": expected voice, scene, heard, or camera`,
    );
  }
  const seconds = parseTimeValue(val, { fps, allowNegative });
  if (fromClock === targetClock) return seconds;

  const clocks = buildClockBundle(timingData, Math.max(0, seconds));
  if (!clocks) return seconds;

  let sceneSeconds;
  if (fromClock === "scene") sceneSeconds = seconds;
  else if (fromClock === "voice") sceneSeconds = warp(clocks.voiceWarp, seconds, 0, 1);
  else if (fromClock === "heard") sceneSeconds = clocks.pictureClock.sourceAt(seconds);
  else sceneSeconds = clocks.cameraClock.sourceAt(seconds);

  let outSeconds;
  if (targetClock === "scene") outSeconds = sceneSeconds;
  else if (targetClock === "voice") outSeconds = warp(clocks.voiceWarp, sceneSeconds, 1, 0);
  else if (targetClock === "heard") outSeconds = clocks.pictureClock.outputAt(sceneSeconds);
  else outSeconds = clocks.cameraClock.outputAt(sceneSeconds);

  if (!allowNegative && outSeconds < 0) return 0;
  return outSeconds;
};
