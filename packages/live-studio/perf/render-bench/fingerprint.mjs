import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PERF = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MEASURED = ["--", "packages", "scripts", "templates", "package.json", "bun.lock"];

export const hashOf = (...parts) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest("hex").slice(0, 16);
};

const git = (checkout, ...args) =>
  execFileSync("git", ["-C", checkout, ...args], { encoding: "utf8", maxBuffer: 1 << 28 });

export const sideSha = (checkout) => {
  const head = git(checkout, "rev-parse", "HEAD").trim();
  const status = git(checkout, "status", "--porcelain", ...MEASURED);
  if (!status.trim()) return head;
  const untracked = git(checkout, "ls-files", "--others", "--exclude-standard", "-z", ...MEASURED)
    .split("\0")
    .filter(Boolean);
  const contents = untracked.flatMap((file) => [file, readFileSync(join(checkout, file))]);
  return `${head}+${hashOf(status, git(checkout, "diff", "HEAD", ...MEASURED), ...contents).slice(0, 6)}`;
};

const sources = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.name !== "__pycache__")
    .flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : [join(dir, e.name)]));

export const benchHash = () =>
  hashOf(
    ...[join(PERF, "render-bench.mjs"), join(PERF, "stats.mjs"), ...sources(join(PERF, "render-bench"))]
      .toSorted((x, y) => x.localeCompare(y))
      .map((file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n")),
  );

const seen = new Map();
export const fileHash = (file) => {
  const { size, mtimeMs } = statSync(file);
  const key = `${file}|${size}|${mtimeMs}`;
  if (!seen.has(key)) seen.set(key, hashOf(readFileSync(file)));
  return seen.get(key);
};
