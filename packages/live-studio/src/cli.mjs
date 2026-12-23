import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { warnProtectedEdits } from "./edit-protection.mjs";
import { parseFileJson } from "./file-json.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

export const resolveFilmDir = (spec, cwd = process.cwd()) => {
  const raw = String(spec ?? "").trim();
  if (!raw) return null;
  const direct = resolve(cwd, raw);
  if (existsSync(join(direct, "src/scene.ts"))) return direct;
  let dir = resolve(cwd);
  while (true) {
    const candidate = join(dir, "films", raw);
    if (existsSync(join(candidate, "src/scene.ts"))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const fromRepo = join(REPO_ROOT, "films", raw);
  if (existsSync(join(fromRepo, "src/scene.ts"))) return fromRepo;
  return null;
};

export const jsonFile = (file, root = process.cwd()) => {
  const text = readFileSync(file, "utf8");
  try {
    return parseFileJson(text);
  } catch (e) {
    throw new Error(
      `${relative(root, file).replaceAll("\\", "/")} is not valid JSON (${e.message}): fix it, bun run check says where`,
      { cause: e },
    );
  }
};

export const cliArgs = (
  help,
  options = [],
  words = Infinity,
  argv = process.argv.slice(2),
  { helpWord = true } = {},
) => {
  const stopIdx = argv.indexOf("--");
  const beforeStop = stopIdx < 0 ? argv : argv.slice(0, stopIdx);
  if (
    beforeStop.includes("-h") ||
    beforeStop.includes("--help") ||
    (helpWord && beforeStop[0] === "help")
  ) {
    console.log(help.trim());
    process.exit(0);
  }
  const fail = (why) => {
    console.error(`${why} (--help for everything)`);
    process.exit(2);
  };
  const applyFilmFlag = (filmVal) => {
    if (!filmVal) fail("--film needs a value: --film <name|path>");
    const resolved = resolveFilmDir(filmVal);
    if (!resolved) {
      fail(`film not found for --film ${filmVal} (no src/scene.ts in ${filmVal} or films/${filmVal})`);
    }
    process.env.LIVE_PROJECT = resolved;
  };
  if (!options) {
    const out = [];
    let pastEndOfOptions = false;
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!pastEndOfOptions && a === "--") {
        pastEndOfOptions = true;
        out.push(a);
        continue;
      }
      if (!pastEndOfOptions && (a === "--film" || a.startsWith("--film="))) {
        const eq = a.indexOf("=");
        let filmVal = eq < 0 ? null : a.slice(eq + 1);
        if (filmVal === null) {
          if (i + 1 >= argv.length || argv[i + 1] === "--" || /^--?[a-z]/i.test(argv[i + 1])) {
            fail("--film needs a value: --film <name|path>");
          }
          filmVal = argv[++i];
        }
        applyFilmFlag(filmVal);
        continue;
      }
      out.push(a);
    }
    return out;
  }
  const names = options.map((o) => o.split(" ")[0]),
    hasOwnFilmOpt = names.includes("--film"),
    takes = options.length ? `this command takes ${options.join(", ")}` : "it takes no options";
  let plain = 0;
  let pastEndOfOptions = false;
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!pastEndOfOptions && a === "--") {
      pastEndOfOptions = true;
      continue;
    }
    if (pastEndOfOptions || !/^--?[a-z]/i.test(a)) {
      if (++plain > words)
        fail(
          `one word too many: ${a} (${words ? `it takes ${words} word${words > 1 ? "s" : ""}` : "it takes no words"}${options.length ? `; options: ${options.join(", ")}` : ""})`,
        );
      out.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const flag = eq < 0 ? a : a.slice(0, eq);
    const inlineVal = eq < 0 ? null : a.slice(eq + 1);
    if (!hasOwnFilmOpt && flag === "--film") {
      let filmVal = inlineVal;
      if (filmVal === null) {
        if (i + 1 >= argv.length || argv[i + 1] === "--" || /^--?[a-z]/i.test(argv[i + 1])) {
          fail("--film needs a value: --film <name|path>");
        }
        filmVal = argv[++i];
      }
      applyFilmFlag(filmVal);
      continue;
    }
    const at = names.indexOf(flag);
    if (at < 0)
      fail(
        `unknown option ${a}: ${takes}${flag === "--ref" ? `; the guide's topics: bun run skills get core --ref ${inlineVal ?? argv[i + 1] ?? "<topic>"}` : ""}`,
      );
    const expectsValue = options[at].includes(" ");
    if (inlineVal !== null) {
      if (!expectsValue) fail(`${flag} takes no value`);
      if (!inlineVal) fail(`${flag} needs a value: ${options[at]}`);
      out.push(flag, inlineVal);
      continue;
    }
    if (options[at].endsWith("]")) {
      out.push(flag);
      if (i + 1 < argv.length && argv[i + 1] !== "--" && !/^--?[a-z]/i.test(argv[i + 1]))
        out.push(argv[++i]);
    } else if (expectsValue) {
      if (
        i + 1 >= argv.length ||
        argv[i + 1] === "--" ||
        /^--?[a-z]/i.test(argv[i + 1])
      ) {
        fail(`${a} needs a value: ${options[at]}`);
      }
      out.push(flag, argv[++i]);
    } else {
      out.push(flag);
    }
  }
  return out;
};

export const numberArg = (name, text, { min = -Infinity, max = Infinity, int = false } = {}) => {
  const n = Number(text);
  if (
    text === undefined ||
    text === "" ||
    !Number.isFinite(n) ||
    (int && !Number.isInteger(n)) ||
    n < min ||
    n > max
  ) {
    console.error(
      `${name} takes ${int ? "a whole number" : "a number"}${min > -Infinity ? ` from ${min}` : ""}${max < Infinity ? ` to ${max}` : ""}, got ${JSON.stringify(text ?? "")}`,
    );
    process.exit(2);
  }
  return n;
};

export const secondArg = (name, text, { min = 0, max = Infinity, clock = "heard" } = {}) => {
  const s = String(text ?? "").trim();
  const m = /^(?:(\d+):([0-5]?\d(?:\.\d+)?)|(\d*\.?\d+)s?)$/.exec(s);
  const t = m ? (m[3] !== undefined ? +m[3] : +m[1] * 60 + +m[2]) : NaN;
  if (!(t >= min && t <= max)) {
    const over = /^(\d+):(\d+(?:\.\d+)?)$/.exec(s);
    const meant =
      over && +over[2] >= 60
        ? `: a minute holds 0-59 s, did you mean ${Math.floor((+over[1] * 60 + +over[2]) / 60)}:${String(+((+over[1] * 60 + +over[2]) % 60).toFixed(3)).padStart(2, "0")}?`
        : "";
    console.error(
      `${name} takes a ${clock} second (65, 1:05 or 01:05.250)${min > 0 ? ` from ${min}` : ""}${max < Infinity ? ` to ${max}` : ""}, got ${JSON.stringify(text ?? "")}${meant}`,
    );
    process.exit(2);
  }
  return t;
};

export const envTypos = (known, env = process.env) => {
  let stop = false;
  const off = (a, b) => {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    const [x, y] = [a.slice(i + 1), b.slice(i + 1)];
    return x === y || a.slice(i) === y || b.slice(i) === x;
  };
  for (const key of Object.keys(env))
    if (/^[A-Z_]{2,24}$/.test(key) && !known.includes(key)) {
      const near = known.find((k) => off(key, k));
      if (!near) continue;
      const typo = key[0] === near[0];
      stop ||= typo;
      console.error(
        `${key} is set in the environment, one letter off ${near} that this command reads: did you mean ${near}?${typo ? "" : " Going on, in case it is the machine's own."}`,
      );
    }
  if (stop) process.exit(2);
};

export const needFilm = (
  dir = process.env.LIVE_PROJECT || process.cwd(),
  { warnProtected = true } = {},
) => {
  const target = dir || process.env.LIVE_PROJECT || process.cwd();
  if (existsSync(join(target, "src/scene.ts"))) {
    if (warnProtected) warnProtectedEdits(target);
    return target;
  }
  console.error(
    `${target} is not a film (no src/scene.ts): cd films/<name> first (the films: ls films) or pass --film <name>`,
  );
  process.exit(2);
};
