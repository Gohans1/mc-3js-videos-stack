import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cliArgs } from "../packages/live-studio/src/cli.mjs";
import { normalizeRelPath } from "./lint/comment-rules.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");
const TEST_GUARD_PLUGIN = join(HERE, "lint/oxlint-test-guard.mjs");
const OXLINT_CLI = join(REPO_ROOT, "node_modules/oxlint/dist/cli.js");
const DEFAULT_TARGETS = ["packages", "scripts", ".claude/skills"];
const DEFAULT_MAX_NEW_FILE_LOC = 500;
const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const IGNORE_PATTERNS = [
  "**/node_modules/**",
  "vault/**",
  "**/renders/**",
  "**/chunks/**",
  "**/demo/**",
  "**/test/fixtures/**",
  "**/__fixtures__/**",
  "films/**",
  "**/.venv/**",
];
const IGNORED_PATH_RE =
  /(?:^|\/)(?:node_modules|renders|chunks|demo|\.venv|\.git)(?:\/|$)|(?:^|\/)(?:test\/fixtures|__fixtures__)(?:\/|$)|^(?:vault|films)(?:\/|$)/;
const METRIC_KEYS = [
  "sourceGrep",
  "realTimeWait",
  "tautological",
  "skipOnlyTodo",
  "mockChoreography",
  "testInLoop",
];

const HELP = `Inspect and ratchet test quality and bloat across the repository.

Usage:
  bun scripts/test-guard.mjs stats [paths...] [--json]
  bun scripts/test-guard.mjs ratchet [--check|--init|--strict] [paths...]

Defaults to: ${DEFAULT_TARGETS.join(" ")}
`;

const getWorkRoot = () =>
  process.env.MC_TEST_ROOT ? resolve(process.env.MC_TEST_ROOT) : REPO_ROOT;

const getRatchetPath = () =>
  process.env.MC_TEST_RATCHET
    ? resolve(process.env.MC_TEST_RATCHET)
    : join(REPO_ROOT, "scripts/lint/test-ratchet.json");

const isIgnoredRelPath = (rel) => IGNORED_PATH_RE.test(rel.replaceAll("\\", "/"));
const cmpCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const resolveCliTargets = (paths, workRoot) => {
  if (paths.length > 0) {
    for (const t of paths) {
      if (!existsSync(resolve(workRoot, t))) {
        console.error(`target path not found: ${t}`);
        process.exit(2);
      }
    }
    return paths;
  }
  return DEFAULT_TARGETS.filter((t) => existsSync(resolve(workRoot, t)));
};

const walkTestFiles = (targets, workRoot) => {
  const realRoot = realpathSync(workRoot);
  const seenFiles = new Set();
  const seenDirs = new Set();
  const found = [];

  const visit = (absPath) => {
    if (!existsSync(absPath)) return;
    const rel = normalizeRelPath(absPath, workRoot);
    if (rel && isIgnoredRelPath(rel)) return;
    let realPath;
    try {
      realPath = realpathSync(absPath);
    } catch {
      return;
    }
    const relToRoot = relative(realRoot, realPath);
    if (
      relToRoot === ".." ||
      relToRoot.startsWith("../") ||
      relToRoot.startsWith("..\\") ||
      isAbsolute(relToRoot)
    ) {
      return;
    }
    const st = statSync(realPath);
    if (st.isFile()) {
      if (TEST_FILE_RE.test(absPath) && !seenFiles.has(realPath)) {
        seenFiles.add(realPath);
        found.push(absPath);
      }
      return;
    }
    if (!st.isDirectory() || seenDirs.has(realPath)) return;
    seenDirs.add(realPath);
    for (const entry of readdirSync(absPath, { withFileTypes: true })) {
      visit(join(absPath, entry.name));
    }
  };

  for (const t of targets) visit(resolve(workRoot, t));
  return found.sort(cmpCodePoint);
};

const runExtract = (testFiles, workRoot) => {
  if (testFiles.length === 0) return [];
  const scratch = mkdtempSync(join(tmpdir(), "mc-test-guard-"));
  const outPath = join(scratch, "out.jsonl");
  const cfgPath = join(scratch, ".oxlintrc.json");
  writeFileSync(outPath, "");
  writeFileSync(
    cfgPath,
    JSON.stringify({
      plugins: [],
      jsPlugins: [TEST_GUARD_PLUGIN.replaceAll("\\", "/")],
      rules: { "mc-test/extract": "warn" },
    }),
  );

  try {
    const cliTargets = testFiles.map((f) => normalizeRelPath(f, workRoot));
    const ignoreArgs = IGNORE_PATTERNS.flatMap((pattern) => ["--ignore-pattern", pattern]);
    const batchSize = 150;
    for (let i = 0; i < cliTargets.length; i += batchSize) {
      const batch = cliTargets.slice(i, i + batchSize);
      const res = spawnSync(
        process.execPath,
        [
          OXLINT_CLI,
          "-c",
          cfgPath,
          "--disable-nested-config",
          "--threads",
          "1",
          "-A",
          "all",
          ...ignoreArgs,
          ...batch,
        ],
        {
          cwd: workRoot,
          env: {
            ...process.env,
            MC_TEST_EXTRACT_OUT: outPath,
            MC_TEST_ROOT: workRoot,
          },
          encoding: "utf8",
          timeout: 120000,
        },
      );
      if (
        (res.status ?? 1) !== 0 &&
        (!existsSync(outPath) || readFileSync(outPath, "utf8").trim() === "")
      ) {
        const msg = (res.stderr || res.stdout || "").trim();
        if (msg) console.error(msg);
      }
    }
    const raw = existsSync(outPath) ? readFileSync(outPath, "utf8").trim() : "";
    if (!raw) return [];
    const byFile = new Map();
    for (const line of raw.split(/\r?\n/).filter(Boolean)) {
      const rec = JSON.parse(line);
      byFile.set(rec.file, rec);
    }
    return [...byFile.values()].sort((a, b) => cmpCodePoint(a.file, b.file));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
};

const atomicWriteFile = (absPath, content) => {
  mkdirSync(dirname(absPath), { recursive: true });
  const tmpPath = join(
    dirname(absPath),
    `.${basename(absPath)}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`,
  );
  try {
    writeFileSync(tmpPath, content, "utf8");
    renameSync(tmpPath, absPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      void 0;
    }
    throw err;
  }
};

const areaOf = (relPath) => {
  const parts = relPath.split("/");
  if (parts[0] === "packages" && parts[1]) return `packages/${parts[1]}`;
  if (parts[0] === ".claude" && parts[1]) return `.claude/${parts[1]}`;
  return parts[0] || ".";
};

const emptyTotals = () => ({
  files: 0,
  loc: 0,
  tests: 0,
  bloatedFiles: 0,
  sourceGrep: 0,
  realTimeWait: 0,
  tautological: 0,
  skipOnlyTodo: 0,
  mockChoreography: 0,
  testInLoop: 0,
  totalViolations: 0,
});

const addRecordToTotals = (t, rec, maxLoc) => {
  t.files += 1;
  t.loc += rec.loc;
  t.tests += rec.tests;
  if (rec.loc > maxLoc) t.bloatedFiles += 1;
  for (const k of METRIC_KEYS) {
    const v = rec.counts[k] ?? 0;
    t[k] += v;
    t.totalViolations += v;
  }
};

const cmdStats = (targets, asJson, workRoot) => {
  const files = walkTestFiles(targets, workRoot);
  const records = runExtract(files, workRoot);
  const maxLoc = DEFAULT_MAX_NEW_FILE_LOC;
  const total = emptyTotals();
  const byAreaMap = new Map();

  for (const rec of records) {
    addRecordToTotals(total, rec, maxLoc);
    const area = areaOf(rec.file);
    if (!byAreaMap.has(area)) byAreaMap.set(area, emptyTotals());
    addRecordToTotals(byAreaMap.get(area), rec, maxLoc);
  }

  const bloatedTop = records
    .filter((r) => r.loc > maxLoc)
    .sort((a, b) => b.loc - a.loc)
    .slice(0, 20)
    .map((r) => ({ file: r.file, loc: r.loc, tests: r.tests }));

  const payload = {
    maxNewFileLoc: maxLoc,
    total,
    byArea: Object.fromEntries([...byAreaMap.entries()].sort((a, b) => b[1].loc - a[1].loc)),
    bloatedTop,
  };

  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  for (const [area, st] of Object.entries(payload.byArea)) {
    console.log(
      `${area.padEnd(24)} files:${String(st.files).padStart(4)} loc:${String(st.loc).padStart(7)} tests:${String(st.tests).padStart(5)} >500L:${String(st.bloatedFiles).padStart(3)} viol:${String(st.totalViolations).padStart(4)} (grep:${st.sourceGrep} wait:${st.realTimeWait} taut:${st.tautological} skip:${st.skipOnlyTodo} mock:${st.mockChoreography} loop:${st.testInLoop})`,
    );
  }
  console.log(
    `TOTAL: ${total.files} files, ${total.loc} LOC, ${total.tests} tests, ${total.bloatedFiles} bloated (>${maxLoc}L), ${total.totalViolations} violations (grep:${total.sourceGrep} wait:${total.realTimeWait} taut:${total.tautological} skip:${total.skipOnlyTodo} mock:${total.mockChoreography} loop:${total.testInLoop})`,
  );
};

const toRatchetEntry = (rec, maxLoc) => {
  const entry = {};
  if (rec.loc > maxLoc) entry.loc = rec.loc;
  for (const k of METRIC_KEYS) {
    const v = rec.counts[k] ?? 0;
    if (v > 0) entry[k] = v;
  }
  return entry;
};

const entryHasContent = (entry) => Object.keys(entry).length > 0;

const pathMatchesTargets = (relFile, targets, workRoot) => {
  const normTargets = targets.map((t) => normalizeRelPath(resolve(workRoot, t), workRoot));
  return normTargets.some(
    (t) => t === "" || t === "." || relFile === t || relFile.startsWith(`${t}/`),
  );
};

const cmdRatchet = (targets, { check, init, strict, scoped }, workRoot) => {
  const ratchetPath = getRatchetPath();
  const files = walkTestFiles(targets, workRoot);
  const records = runExtract(files, workRoot);
  const maxNewFileLoc = DEFAULT_MAX_NEW_FILE_LOC;

  if (init) {
    const next = {};
    for (const rec of records) {
      const entry = toRatchetEntry(rec, maxNewFileLoc);
      if (entryHasContent(entry)) next[rec.file] = entry;
    }
    const sorted = Object.fromEntries(
      Object.entries(next).sort((a, b) => cmpCodePoint(a[0], b[0])),
    );
    atomicWriteFile(
      ratchetPath,
      `${JSON.stringify({ version: 1, maxNewFileLoc, files: sorted }, null, 2)}\n`,
    );
    console.log(
      `initialized ${normalizeRelPath(ratchetPath, workRoot)}: ${Object.keys(sorted).length} ratcheted test files`,
    );
    return;
  }

  if (!existsSync(ratchetPath)) {
    console.error(
      `ratchet file missing (${ratchetPath}); run \`bun scripts/test-guard.mjs ratchet --init\``,
    );
    process.exit(1);
  }

  let current;
  try {
    current = JSON.parse(readFileSync(ratchetPath, "utf8"));
  } catch (err) {
    console.error(`invalid JSON in ${ratchetPath}: ${err.message}`);
    process.exit(1);
  }
  if (
    !current ||
    typeof current.files !== "object" ||
    current.files === null ||
    Array.isArray(current.files)
  ) {
    console.error(`invalid ratchet schema in ${ratchetPath}: expected "files" object`);
    process.exit(1);
  }

  const maxLoc =
    Number.isInteger(current.maxNewFileLoc) && current.maxNewFileLoc > 0
      ? current.maxNewFileLoc
      : DEFAULT_MAX_NEW_FILE_LOC;
  const existingFiles = current.files;
  const liveMap = new Map(records.map((r) => [r.file, r]));

  const regressions = [];
  const improvements = [];
  const staleMissing = [];
  const nextFiles = new Map();

  for (const [file, ceiling] of Object.entries(existingFiles)) {
    if (scoped && !pathMatchesTargets(file, targets, workRoot)) {
      nextFiles.set(file, ceiling);
      continue;
    }
    if (!liveMap.has(file)) {
      if (!existsSync(resolve(workRoot, file)) || isIgnoredRelPath(file)) {
        staleMissing.push(file);
      } else {
        improvements.push(`${file}: removed from ratchet (clean)`);
      }
    }
  }

  for (const rec of records) {
    const prev = existingFiles[rec.file] ?? {};
    const locCeiling = Number.isInteger(prev.loc) && prev.loc > maxLoc ? prev.loc : maxLoc;
    if (rec.loc > locCeiling) {
      regressions.push(
        `${rec.file}: ${rec.loc} LOC exceeds ceiling ${locCeiling} (split into focused behavioral test files <= ${maxLoc} LOC instead of adding mega-file bloat)`,
      );
    } else if (prev.loc && rec.loc < prev.loc) {
      improvements.push(`${rec.file}: LOC ${prev.loc} -> ${rec.loc}`);
    }

    for (const k of METRIC_KEYS) {
      const actual = rec.counts[k] ?? 0;
      const prevCap = Number.isInteger(prev[k]) && prev[k] > 0 ? prev[k] : 0;
      if (actual > prevCap) {
        regressions.push(
          `${rec.file}: ${k} increased ${prevCap} -> ${actual} (fix the anti-pattern instead of raising the ratchet)`,
        );
      } else if (actual < prevCap) {
        improvements.push(`${rec.file}: ${k} ${prevCap} -> ${actual}`);
      }
    }

    const entry = toRatchetEntry(rec, maxLoc);
    if (entryHasContent(entry)) nextFiles.set(rec.file, entry);
  }

  if (check) {
    if (regressions.length > 0) {
      for (const r of regressions.slice(0, 30)) console.error(r);
      if (regressions.length > 30) console.error(`...and ${regressions.length - 30} more`);
      process.exit(1);
    }
    if (strict && (improvements.length > 0 || staleMissing.length > 0)) {
      for (const item of [...improvements, ...staleMissing.map((f) => `missing/clean: ${f}`)].slice(
        0,
        30,
      )) {
        console.error(`stale ratchet: ${item}`);
      }
      console.error("Run `bun scripts/test-guard.mjs ratchet` to lock in the tighter ceiling.");
      process.exit(1);
    }
    const tightNote =
      improvements.length + staleMissing.length > 0
        ? ` (${improvements.length + staleMissing.length} ceilings can be tightened via \`bun scripts/test-guard.mjs ratchet\`)`
        : "";
    console.log(`test-guard ok: ${records.length} test files checked, 0 regressions${tightNote}`);
    return;
  }

  if (regressions.length > 0) {
    console.error("Refusing to raise test-guard ratchet ceilings:");
    for (const r of regressions.slice(0, 30)) console.error(`  ${r}`);
    process.exit(1);
  }

  const sorted = Object.fromEntries(
    [...nextFiles.entries()].sort((a, b) => cmpCodePoint(a[0], b[0])),
  );
  atomicWriteFile(
    ratchetPath,
    `${JSON.stringify({ version: 1, maxNewFileLoc: maxLoc, files: sorted }, null, 2)}\n`,
  );
  console.log(
    `tightened test-guard ratchet: ${improvements.length} improvements, ${staleMissing.length} deleted files pruned -> ${Object.keys(sorted).length} files still ratcheted`,
  );
};

const rawArgv = process.argv.slice(2);
if (
  rawArgv.length === 0 ||
  rawArgv.includes("-h") ||
  rawArgv.includes("--help") ||
  rawArgv[0] === "help"
) {
  console.log(HELP.trim());
  process.exit(0);
}

const sub = rawArgv[0];
const rest = rawArgv.slice(1);
const workRoot = getWorkRoot();

if (sub === "stats") {
  const args = cliArgs(HELP, ["--json"], Infinity, rest, { helpWord: false });
  const asJson = args.includes("--json");
  const paths = args.filter((a) => a !== "--json");
  cmdStats(resolveCliTargets(paths, workRoot), asJson, workRoot);
} else if (sub === "ratchet") {
  const args = cliArgs(HELP, ["--check", "--init", "--strict"], Infinity, rest, {
    helpWord: false,
  });
  const check = args.includes("--check");
  const init = args.includes("--init");
  const strict = args.includes("--strict");
  if (check && init) {
    console.error("cannot combine --check and --init");
    process.exit(2);
  }
  const paths = args.filter((a) => a !== "--check" && a !== "--init" && a !== "--strict");
  cmdRatchet(
    resolveCliTargets(paths, workRoot),
    { check, init, strict, scoped: paths.length > 0 },
    workRoot,
  );
} else {
  console.error(`unknown subcommand ${sub}: expected stats or ratchet (--help for usage)`);
  process.exit(2);
}
