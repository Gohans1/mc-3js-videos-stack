import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  watch as fsWatch,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";

import { LESSONS } from "./lessons.mjs";

const NAME = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.md$/;
const tagOf = (buf) => createHash("md5").update(buf).digest("base64url");
const BOM = String.fromCharCode(0xfeff);
const plain = (raw) => (raw.startsWith(BOM) ? raw.slice(1) : raw).replace(/\r\n/g, "\n");

export const openLessonFiles = (
  dir = LESSONS,
  { watchFn = fsWatch, readFileFn = readFileSync } = {},
) => {
  const seen = new Map();
  const fileCache = new Map();
  const fileOf = (path) => {
    if (typeof path !== "string" || !NAME.test(path)) return null;
    const file = join(dir, path),
      r = relative(dir, file);
    return r && !r.startsWith("..") && !isAbsolute(r) ? file : null;
  };
  const readEntry = (file, path) => {
    const st = statSync(file, { throwIfNoEntry: false });
    if (!st?.isFile()) {
      fileCache.delete(path);
      return null;
    }
    const stamp = `${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
    const hit = fileCache.get(path);
    if (hit && hit.stamp === stamp) return hit.entry;
    let raw;
    try {
      raw = readFileFn(file);
    } catch {
      fileCache.delete(path);
      return null;
    }
    const entry = {
      path,
      tag: tagOf(raw),
      text: plain(raw.toString("utf8")),
    };
    fileCache.set(path, { stamp, entry });
    return entry;
  };
  const list = () => {
    if (!existsSync(dir)) return [];
    const active = new Set();
    const entries = [];
    for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!f.isFile() || !f.name.endsWith(".md")) continue;
      const file = join(f.parentPath, f.name);
      const path = relative(dir, file).replaceAll("\\", "/");
      if (!NAME.test(path)) continue;
      active.add(path);
      const entry = readEntry(file, path);
      if (entry) entries.push(entry);
    }
    for (const k of fileCache.keys()) {
      if (!active.has(k)) fileCache.delete(k);
    }
    return entries.toSorted((a, b) => (a.path < b.path ? -1 : 1));
  };
  const write = (path, text, base) => {
    const file = fileOf(path);
    if (!file)
      return { error: `not a lesson file name: ${path} (letters, digits, - and _, ending .md)` };
    const was = existsSync(file) ? readFileSync(file) : null;
    if ((was ? tagOf(was) : null) !== base)
      return was
        ? { conflict: true, tag: tagOf(was), text: plain(was.toString("utf8")) }
        : { conflict: true, tag: null, text: null };
    const old = was?.toString("utf8") ?? "",
      crlf = old.includes("\r\n"),
      body = (old.startsWith(BOM) ? BOM : "") + (crlf ? text.replace(/\r?\n/g, "\r\n") : text),
      buf = Buffer.from(body, "utf8"),
      fresh = `${file}.new`;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(fresh, buf, { flush: true });
    renameSync(fresh, file);
    seen.set(path, tagOf(buf));
    return { tag: tagOf(buf) };
  };
  const remove = (path, base) => {
    const file = fileOf(path);
    if (!file)
      return { error: `not a lesson file name: ${path} (letters, digits, - and _, ending .md)` };
    const was = existsSync(file) ? readFileSync(file) : null;
    if (!was) {
      seen.set(path, null);
      return { removed: false, missing: true };
    }
    if (base !== undefined && tagOf(was) !== base) {
      return { conflict: true, tag: tagOf(was), text: plain(was.toString("utf8")) };
    }
    unlinkSync(file);
    seen.set(path, null);
    for (
      let parent = dirname(file);
      relative(dir, parent) && !relative(dir, parent).startsWith("..");
      parent = dirname(parent)
    ) {
      if (readdirSync(parent).length) break;
      rmdirSync(parent);
    }
    return { removed: true };
  };
  const watch = (onChange, { debounceMs = 150 } = {}) => {
    const waiting = new Set();
    let watchState = { status: "unwatched" };
    const readTag = (file) => {
      if (!existsSync(file)) return null;
      try {
        return tagOf(readFileFn(file));
      } catch (error) {
        if (error?.code === "ENOENT" || error?.code === "EISDIR" || error?.code === "ENOTDIR") {
          return null;
        }
        return undefined;
      }
    };
    const settled = (timer) => {
      if (watchState.status !== "watching" || watchState.timer !== timer) return;
      watchState.timer = null;
      const paths = [...waiting].filter((path) => {
        const file = join(dir, path);
        const tag = readTag(file);
        if (tag === undefined) return false;
        if (tag === (seen.get(path) ?? null)) return false;
        seen.set(path, tag);
        return true;
      });
      waiting.clear();
      if (paths.length) onChange(paths);
    };
    const queue = (path) => {
      if (watchState.status !== "watching") return;
      waiting.add(path);
      if (watchState.timer) clearTimeout(watchState.timer);
      const timer = setTimeout(() => settled(timer), debounceMs);
      watchState.timer = timer;
    };
    const attachDir = (notifyExisting) => {
      if (watchState.status === "watching" || watchState.status === "closed" || !existsSync(dir))
        return false;
      let dirWatch;
      try {
        dirWatch = watchFn(dir, { recursive: true }, (_, name) => {
          const path = name?.replaceAll("\\", "/");
          if (!path || !NAME.test(path)) return;
          queue(path);
        });
      } catch {
        return false;
      }
      dirWatch.on?.("error", () => {
        try {
          dirWatch.close();
        } catch {}
        if (watchState.status === "watching" && watchState.watcher === dirWatch) {
          if (watchState.timer) clearTimeout(watchState.timer);
          watchState = { status: "unwatched" };
        }
      });
      const prev = watchState;
      watchState = { status: "watching", watcher: dirWatch, timer: null };
      if (prev.status === "waiting-parent") {
        try {
          prev.watcher.close();
        } catch {}
      }
      for (const f of list()) {
        if (notifyExisting) {
          if (f.tag !== (seen.get(f.path) ?? null)) queue(f.path);
        } else {
          seen.set(f.path, f.tag);
        }
      }
      return true;
    };
    if (!attachDir(false)) {
      const parent = dirname(dir);
      if (existsSync(parent)) {
        try {
          const parentWatch = watchFn(parent, () => {
            if (watchState.status !== "waiting-parent") return;
            attachDir(true);
          });
          parentWatch.on?.("error", () => {
            try {
              parentWatch.close();
            } catch {}
            if (watchState.status === "waiting-parent" && watchState.watcher === parentWatch) {
              watchState = { status: "unwatched" };
            }
          });
          watchState = { status: "waiting-parent", watcher: parentWatch };
        } catch {}
      }
    }
    return () => {
      const prev = watchState;
      watchState = { status: "closed" };
      if (prev.status === "watching") {
        if (prev.timer) clearTimeout(prev.timer);
        try {
          prev.watcher.close();
        } catch {}
      } else if (prev.status === "waiting-parent") {
        try {
          prev.watcher.close();
        } catch {}
      }
    };
  };
  return { dir, list, write, remove, watch };
};
