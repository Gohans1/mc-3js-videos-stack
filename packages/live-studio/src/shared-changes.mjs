import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const RENDER_OUTPUT =
  /^(?:(?:still|view|poster|span)_.*\.(?:jpg|png|mp4)|(?:draft|final)_video\.mp4|stamps\.json)$/;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const SHOWN = 6;

const filesIn = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true, recursive: true })
        .filter((e) => e.isFile())
        .map((e) => join(e.parentPath, e.name))
    : [];

const modified = (file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;

export const CODE_READ = ".code-read";

const lastRenderAt = (renders) => {
  const read = join(renders, CODE_READ);
  if (existsSync(read)) return Number(readFileSync(read, "utf8"));
  return ["", "chunks", "final_chunks", "final_spans"]
    .flatMap((sub) => {
      const dir = join(renders, sub);
      return existsSync(dir)
        ? readdirSync(dir)
            .filter((name) => RENDER_OUTPUT.test(name))
            .map((name) => modified(join(dir, name)))
        : [];
    })
    .reduce((newest, at) => Math.max(newest, at), 0);
};

const uncommitted = (repo) => {
  const r = spawnSync(
    "git",
    ["-C", repo, "--no-optional-locks", "-c", "core.quotePath=false", "status", "--porcelain", "-uall"],
    { encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 16 * 1024 ** 2 },
  );
  if (r.status !== 0) return new Set();
  return new Set(
    r.stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => line.slice(3).split(" -> ").at(-1)),
  );
};

export const sharedChangeWarning = ({ repo, dirs, files, renders }) => {
  const since = lastRenderAt(renders);
  if (!since) return null;
  const changed = [...new Set([...dirs.flatMap(filesIn), ...files].map((f) => resolve(f)))].filter(
    (f) => !TEST_FILE.test(f) && modified(f) > since,
  );
  if (!changed.length) return null;
  const dirty = uncommitted(repo);
  const named = changed
    .map((f) => relative(repo, f).replaceAll("\\", "/"))
    .toSorted((a, b) => Number(dirty.has(b)) - Number(dirty.has(a)) || a.localeCompare(b));
  const shown = named.slice(0, SHOWN).map((f) => (dirty.has(f) ? `${f} (uncommitted)` : f));
  const more = named.length > SHOWN ? `, and ${named.length - SHOWN} more` : "";
  return `WARN shared code changed since this film's last render, so a picture or an error that is new may come from it: ${shown.join(", ")}${more}`;
};
