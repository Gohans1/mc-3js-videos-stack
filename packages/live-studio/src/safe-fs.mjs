import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";

import { compactJson } from "./compact-json.mjs";
import { assertInsideDir } from "./voice-map.mjs";

export const CURRENT_TIMELINE_SCHEMA_VERSION = 1;

const RETRYABLE_FS_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const REAP_STALE_MS = 15_000;
const SNAPSHOT_ID_RE = /^[A-Za-z0-9._-]{1,120}$/;
const RETRY_WAIT = new Int32Array(new SharedArrayBuffer(4));
const HELD_SYNC_LOCKS = new Map();
const ASYNC_LOCK_CHAINS = new Map();
const ASYNC_LOCK_CONTEXT = new AsyncLocalStorage();
let tmpCounter = 0;

export class SchemaVersionTooNewError extends Error {
  constructor(filePath, found, supported) {
    super(
      `Timeline schema version ${found} in ${filePath || "document"} is newer than supported version ${supported}; refusing to overwrite or drop unknown fields`,
    );
    this.name = "SchemaVersionTooNewError";
    this.code = "SCHEMA_VERSION_TOO_NEW";
    this.filePath = filePath;
    this.found = found;
    this.supported = supported;
  }
}

export class FileLockTimeoutError extends Error {
  constructor(lockPath, timeoutMs, owner = null) {
    const holder = owner?.pid ? ` (held by pid ${owner.pid})` : "";
    super(`Timed out after ${timeoutMs}ms waiting for lock ${lockPath}${holder}`);
    this.name = "FileLockTimeoutError";
    this.code = "LOCK_TIMEOUT";
    this.lockPath = lockPath;
    this.timeoutMs = timeoutMs;
    this.owner = owner;
  }
}

const normalizeKey = (p) => {
  const abs = resolve(p);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
};

const sleepSync = (ms) => {
  const wait = Math.max(1, Math.min(5000, Math.round(ms)));
  Atomics.wait(RETRY_WAIT, 0, 0, wait);
};

const sleepAsync = (ms) => new Promise((done) => setTimeout(done, Math.max(1, Math.round(ms))));

const fsyncParentDirSync = (dirPath) => {
  if (process.platform === "win32") return;
  let fd;
  try {
    fd = openSync(dirPath, "r");
    fsyncSync(fd);
  } catch {
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
};

export const renameWithRetrySync = (
  src,
  dest,
  { maxRetries = 12, baseDelayMs = 15, _rename } = {},
) => {
  const doRename = _rename ?? renameSync;
  for (let attempt = 0; ; attempt++) {
    try {
      doRename(src, dest);
      return;
    } catch (error) {
      if (RETRYABLE_FS_CODES.has(error?.code) && attempt < maxRetries) {
        sleepSync(Math.min(100, baseDelayMs * (attempt + 1)));
        continue;
      }
      throw error;
    }
  }
};

const writeTempFileSync = (filePath, content) => {
  const target = resolve(filePath);
  const dir = dirname(target);
  mkdirSync(dir, { recursive: true });
  const rand = randomBytes(4).toString("hex");
  const tmpPath = join(dir, `.${basename(target)}.tmp.${process.pid}.${++tmpCounter}.${rand}`);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), "utf8");
  let fd;
  try {
    fd = openSync(tmpPath, "wx", 0o666);
    writeFileSync(fd, buf);
    fsyncSync(fd);
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
      fd = undefined;
    }
    rmSync(tmpPath, { force: true });
    throw error;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
  return tmpPath;
};

export const atomicWriteNewSync = (filePath, content) => {
  const target = resolve(filePath);
  const dir = dirname(target);
  mkdirSync(dir, { recursive: true });
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), "utf8");
  let fd;
  let created = false;
  try {
    fd = openSync(target, "wx", 0o666);
    created = true;
    writeFileSync(fd, buf);
    fsyncSync(fd);
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
      fd = undefined;
    }
    if (created) {
      try {
        rmSync(target, { force: true });
      } catch {}
    }
    throw error;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
  fsyncParentDirSync(dir);
  return { path: target, bytes: buf.length };
};

export const uniqueCollisionPathSync = (filePath, { maxAttempts = 10000 } = {}) => {
  const target = resolve(filePath);
  if (!existsSync(target)) return target;
  const dir = dirname(target);
  const ext = extname(target);
  const stem = basename(target, ext);
  for (let n = 1; n <= maxAttempts; n++) {
    const candidate = join(dir, `${stem}-collision-${n}${ext}`);
    if (!existsSync(candidate)) return candidate;
  }
  throw new Error(`Unable to allocate unique collision path for ${target}`);
};

export const atomicWriteUniqueSync = (filePath, content, { maxAttempts = 10000 } = {}) => {
  const target = resolve(filePath);
  const dir = dirname(target);
  const ext = extname(target);
  const stem = basename(target, ext);
  for (let n = 0; n <= maxAttempts; n++) {
    const candidate = n === 0 ? target : join(dir, `${stem}-collision-${n}${ext}`);
    try {
      const res = atomicWriteNewSync(candidate, content);
      return { ...res, collision: n > 0, collisionIndex: n };
    } catch (error) {
      if (error?.code === "EEXIST" && n < maxAttempts) continue;
      throw error;
    }
  }
  throw new Error(`Unable to allocate exclusive file for ${target}`);
};

const DEFAULT_REVISION_CONFIG_KEYS = [
  ["soundTimeline", "src/timeline/audio.json"],
  ["camTimeline", "src/timeline/cam.json"],
  ["lightsTimeline", "src/timeline/lights.json"],
  ["shotsTimeline", "src/timeline/shots.json"],
  ["textTimeline", "src/timeline/text.json"],
  ["adjustmentTimeline", "src/timeline/adjust.json"],
  ["timingTimeline", "src/timeline/timing.json"],
  ["openfilmTimeline", "src/timeline/openfilm.json"],
  ["markersTimeline", "src/timeline/markers.json"],
];

const discoverRevisionRelPaths = (root) => {
  let conf = {};
  const pkgPath = join(root, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      if (pkg?.["live-studio"] && typeof pkg["live-studio"] === "object") {
        conf = pkg["live-studio"];
      }
    } catch {}
  }
  const rels = [];
  for (const [key, fallback] of DEFAULT_REVISION_CONFIG_KEYS) {
    const configured = typeof conf[key] === "string" && conf[key] ? conf[key] : null;
    const rel = configured ?? fallback;
    if (configured || existsSync(join(root, rel))) rels.push(rel);
  }
  if (conf.keyFiles && typeof conf.keyFiles === "object" && !Array.isArray(conf.keyFiles)) {
    for (const rel of Object.keys(conf.keyFiles)) {
      if (typeof rel === "string" && rel) rels.push(rel);
    }
  }
  return rels;
};

export const computeProjectRevision = (projectDir, relPaths = null) => {
  const root = resolve(projectDir);
  const rawList = Array.isArray(relPaths) ? relPaths : discoverRevisionRelPaths(root);
  const normMap = new Map();
  for (const rel of rawList) {
    if (typeof rel !== "string" || !rel) continue;
    const abs = assertInsideDir(root, rel, "Revision target");
    const normRel = relative(root, abs).replaceAll("\\", "/");
    normMap.set(normRel, abs);
  }
  const sortedRels = [...normMap.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const hash = createHash("sha256");
  const files = [];
  for (const rel of sortedRels) {
    const abs = normMap.get(rel);
    if (!existsSync(abs)) {
      files.push({ rel, exists: false, sha256: null });
      hash.update(`${rel}\0MISSING\n`);
    } else {
      const sha256 = createHash("sha256").update(readFileSync(abs)).digest("hex");
      files.push({ rel, exists: true, sha256 });
      hash.update(`${rel}\0${sha256}\n`);
    }
  }
  return {
    revision: hash.digest("hex"),
    files,
  };
};

export const atomicWriteSync = (filePath, content, opts = {}) => {
  const target = resolve(filePath);
  const tmpPath = writeTempFileSync(target, content);
  try {
    renameWithRetrySync(tmpPath, target, opts);
    fsyncParentDirSync(dirname(target));
  } catch (error) {
    rmSync(tmpPath, { force: true });
    throw error;
  }
};

export const atomicWriteJsonSync = (
  filePath,
  data,
  { compact = true, indent = 2, ...opts } = {},
) => {
  const text = (compact ? compactJson(data) : JSON.stringify(data, null, indent)) + "\n";
  atomicWriteSync(filePath, text, opts);
  return text;
};

export const atomicWriteManySync = (entries, opts = {}) => {
  if (!Array.isArray(entries) || !entries.length) {
    throw new Error("atomicWriteManySync requires a non-empty array of entries");
  }
  const normalized = [];
  const seen = new Set();
  for (const entry of entries) {
    const rawPath = entry?.path ?? entry?.filePath;
    if (typeof rawPath !== "string" || !rawPath) {
      throw new Error("atomicWriteManySync entry requires a path");
    }
    const target = resolve(rawPath);
    const key = normalizeKey(target);
    if (seen.has(key)) throw new Error(`Duplicate target path in atomicWriteManySync: ${target}`);
    seen.add(key);
    normalized.push({ target, content: entry.content });
  }

  const backups = normalized.map(({ target }) => {
    if (!existsSync(target)) return { target, existed: false, content: null };
    return { target, existed: true, content: readFileSync(target) };
  });

  const staged = [];
  try {
    for (const { target, content } of normalized) {
      staged.push({ target, tmpPath: writeTempFileSync(target, content) });
    }
  } catch (error) {
    for (const item of staged) rmSync(item.tmpPath, { force: true });
    throw error;
  }

  const committed = [];
  try {
    for (let i = 0; i < staged.length; i++) {
      const { target, tmpPath } = staged[i];
      renameWithRetrySync(tmpPath, target, opts);
      committed.push(i);
    }
  } catch (error) {
    for (const item of staged) rmSync(item.tmpPath, { force: true });
    const rollbackErrors = [];
    for (let i = committed.length - 1; i >= 0; i--) {
      const backup = backups[committed[i]];
      try {
        if (backup.existed) atomicWriteSync(backup.target, backup.content);
        else rmSync(backup.target, { force: true });
      } catch (rbErr) {
        rollbackErrors.push(`${backup.target}: ${rbErr.message}`);
      }
    }
    const wrapped = new Error(
      `Transactional multi-file write failed (${error.message}); rolled back ${committed.length} file(s)${rollbackErrors.length ? `; rollback errors: ${rollbackErrors.join("; ")}` : ""}`,
      { cause: error },
    );
    wrapped.code = error?.code ?? "ATOMIC_WRITE_MANY_FAILED";
    wrapped.rolledBack = rollbackErrors.length === 0;
    wrapped.rollbackErrors = rollbackErrors;
    throw wrapped;
  }

  const dirs = new Set(normalized.map((item) => dirname(item.target)));
  for (const dir of dirs) fsyncParentDirSync(dir);
  return { written: normalized.map((item) => item.target) };
};

export const lockPathFor = (targetPath) => {
  const target = resolve(targetPath);
  const rawStem = basename(target).replace(/[^A-Za-z0-9._-]/g, "_") || "file";
  const stem =
    rawStem.length > 48
      ? `${rawStem.slice(0, 39)}_${createHash("sha256").update(target).digest("hex").slice(0, 8)}`
      : rawStem;
  return join(dirname(target), `.${stem}.lock`);
};

export const isLockOrTempFile = (path) =>
  /^\..+\.(?:lock(?:\.reap\.[0-9a-f]{12}\.\d+)?|tmp\.\d+\.\d+\.[0-9a-f]+)$/.test(basename(path));

export const isProcessAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
};

const readLockText = (lockPath) => {
  try {
    return readFileSync(lockPath, "utf8");
  } catch {
    return null;
  }
};

const readLockOwner = (lockPath) => {
  try {
    const parsed = JSON.parse(readLockText(lockPath));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
};

const isLockStale = (lockPath, staleMs, corruptGraceMs) => {
  let st;
  try {
    st = statSync(lockPath);
  } catch {
    return false;
  }
  const ageMs = Date.now() - st.mtimeMs;
  const owner = readLockOwner(lockPath);
  if (!owner) return ageMs >= corruptGraceMs;
  const localHost = hostname();
  if (
    typeof owner.pid === "number" &&
    (!owner.host || owner.host === localHost) &&
    !isProcessAlive(owner.pid)
  ) {
    return true;
  }
  if (owner.startedAt) {
    const started = Date.parse(owner.startedAt);
    if (Number.isFinite(started) && Date.now() - started >= staleMs) return true;
  }
  return ageMs >= staleMs;
};

const tryAcquireLock = (lockPath, token, targetPath) => {
  mkdirSync(dirname(lockPath), { recursive: true });
  let fd;
  let created = false;
  try {
    fd = openSync(lockPath, "wx", 0o666);
    created = true;
    const payload = JSON.stringify({
      pid: process.pid,
      startedAt: new Date().toISOString(),
      host: hostname(),
      target: basename(targetPath),
      token,
    });
    writeFileSync(fd, payload + "\n");
    return true;
  } catch (error) {
    if (
      error?.code === "EEXIST" ||
      (process.platform === "win32" && RETRYABLE_FS_CODES.has(error?.code))
    ) {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {}
        fd = undefined;
      }
      return false;
    }
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
      fd = undefined;
    }
    if (created) {
      try {
        rmSync(lockPath, { force: true });
      } catch {}
    }
    throw error;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
};

const removeQuiet = (path) => {
  try {
    rmSync(path, { force: true });
    return true;
  } catch {
    return false;
  }
};

const releaseLock = (lockPath, token) => {
  try {
    const owner = readLockOwner(lockPath);
    if (!owner || owner.token !== token) return;
    rmSync(lockPath, { force: true });
  } catch {}
};

const isGuardLeft = (guardPath, corruptGraceMs) =>
  isLockStale(guardPath, REAP_STALE_MS, corruptGraceMs);

const tryCleanStaleLock = (lockPath, token, staleMs, corruptGraceMs) => {
  const stale = readLockText(lockPath);
  if (stale === null || !isLockStale(lockPath, staleMs, corruptGraceMs)) return false;
  const id = createHash("sha256").update(stale).digest("hex").slice(0, 12);
  let n = 0;
  while (!tryAcquireLock(`${lockPath}.reap.${id}.${n}`, token, lockPath)) {
    if (!isGuardLeft(`${lockPath}.reap.${id}.${n}`, corruptGraceMs)) return false;
    n++;
  }
  try {
    return (
      readLockText(lockPath) === stale &&
      isLockStale(lockPath, staleMs, corruptGraceMs) &&
      removeQuiet(lockPath)
    );
  } finally {
    removeQuiet(`${lockPath}.reap.${id}.${n}`);
  }
};

const sweepGuards = (lockPath, corruptGraceMs) => {
  const dir = dirname(lockPath);
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(`${basename(lockPath)}.reap.`)) continue;
    if (isGuardLeft(join(dir, name), corruptGraceMs)) removeQuiet(join(dir, name));
  }
};

export const withFileLockSync = (targetPath, fn, opts = {}) => {
  const lockPath = lockPathFor(targetPath);
  const key = normalizeKey(lockPath);
  const heldCount = HELD_SYNC_LOCKS.get(key) ?? 0;
  const asyncHeld = ASYNC_LOCK_CONTEXT.getStore();
  if (heldCount > 0 || asyncHeld?.has(key)) {
    HELD_SYNC_LOCKS.set(key, heldCount + 1);
    try {
      return fn();
    } finally {
      if (heldCount === 0) HELD_SYNC_LOCKS.delete(key);
      else HELD_SYNC_LOCKS.set(key, heldCount);
    }
  }

  const timeoutMs = opts.timeoutMs ?? 10_000;
  const staleMs = opts.staleMs ?? 30_000;
  const corruptGraceMs = opts.corruptGraceMs ?? 500;
  const pollMinMs = opts.pollMinMs ?? 10;
  const pollMaxMs = opts.pollMaxMs ?? 100;
  const noticeAfterMs = opts.noticeAfterMs ?? 750;
  const quiet = opts.quiet ?? false;
  const token = randomBytes(6).toString("hex");
  const start = Date.now();
  let delay = pollMinMs;
  let noticed = false;
  let wasTaken = false;

  while (!tryAcquireLock(lockPath, token, targetPath)) {
    wasTaken = true;
    if (tryCleanStaleLock(lockPath, token, staleMs, corruptGraceMs)) continue;
    const elapsed = Date.now() - start;
    if (elapsed >= timeoutMs) {
      throw new FileLockTimeoutError(lockPath, timeoutMs, readLockOwner(lockPath));
    }
    if (!quiet && !noticed && elapsed >= noticeAfterMs) {
      noticed = true;
      const owner = readLockOwner(lockPath);
      const who = owner?.pid ? ` (pid ${owner.pid})` : "";
      process.stderr.write(`Waiting for lock on ${basename(targetPath)}${who}...\n`);
    }
    sleepSync(Math.min(delay, Math.max(1, timeoutMs - elapsed)));
    delay = Math.min(pollMaxMs, Math.round(delay * 1.5));
  }

  HELD_SYNC_LOCKS.set(key, 1);
  try {
    if (wasTaken) sweepGuards(lockPath, corruptGraceMs);
    return fn();
  } finally {
    HELD_SYNC_LOCKS.delete(key);
    releaseLock(lockPath, token);
  }
};

export const withFileLock = async (targetPath, fn, opts = {}) => {
  const lockPath = lockPathFor(targetPath);
  const key = normalizeKey(lockPath);
  const parentHeld = ASYNC_LOCK_CONTEXT.getStore();
  if (parentHeld?.has(key)) {
    return await fn();
  }
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const staleMs = opts.staleMs ?? 30_000;
  const corruptGraceMs = opts.corruptGraceMs ?? 500;
  const pollMinMs = opts.pollMinMs ?? 10;
  const pollMaxMs = opts.pollMaxMs ?? 100;
  const noticeAfterMs = opts.noticeAfterMs ?? 750;
  const quiet = opts.quiet ?? false;
  const start = Date.now();

  while (ASYNC_LOCK_CHAINS.has(key)) {
    const elapsed = Date.now() - start;
    if (elapsed >= timeoutMs) {
      throw new FileLockTimeoutError(lockPath, timeoutMs, readLockOwner(lockPath));
    }
    const prev = ASYNC_LOCK_CHAINS.get(key);
    await Promise.race([prev, sleepAsync(Math.min(pollMaxMs, Math.max(1, timeoutMs - elapsed)))]);
  }

  let releaseChain;
  const chainPromise = new Promise((done) => {
    releaseChain = done;
  });
  ASYNC_LOCK_CHAINS.set(key, chainPromise);

  const token = randomBytes(6).toString("hex");
  let delay = pollMinMs;
  let noticed = false;
  let acquired = false;
  let wasTaken = false;

  try {
    while (!tryAcquireLock(lockPath, token, targetPath)) {
      wasTaken = true;
      if (tryCleanStaleLock(lockPath, token, staleMs, corruptGraceMs)) continue;
      const elapsed = Date.now() - start;
      if (elapsed >= timeoutMs) {
        throw new FileLockTimeoutError(lockPath, timeoutMs, readLockOwner(lockPath));
      }
      if (!quiet && !noticed && elapsed >= noticeAfterMs) {
        noticed = true;
        const owner = readLockOwner(lockPath);
        const who = owner?.pid ? ` (pid ${owner.pid})` : "";
        process.stderr.write(`Waiting for lock on ${basename(targetPath)}${who}...\n`);
      }
      await sleepAsync(Math.min(delay, Math.max(1, timeoutMs - elapsed)));
      delay = Math.min(pollMaxMs, Math.round(delay * 1.5));
    }
    acquired = true;
    if (wasTaken) sweepGuards(lockPath, corruptGraceMs);
    const nextHeld = new Set(parentHeld ?? []);
    nextHeld.add(key);
    return await ASYNC_LOCK_CONTEXT.run(nextHeld, () => fn());
  } finally {
    if (acquired) releaseLock(lockPath, token);
    if (ASYNC_LOCK_CHAINS.get(key) === chainPromise) ASYNC_LOCK_CHAINS.delete(key);
    releaseChain();
  }
};

export const checkSchemaVersion = (
  data,
  { current = CURRENT_TIMELINE_SCHEMA_VERSION, filePath = "" } = {},
) => {
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return { status: "unversioned", version: null, supported: current };
  }
  const version = data.$schemaVersion;
  if (version === undefined) {
    return { status: "unversioned", version: null, supported: current };
  }
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    throw new Error(
      `Invalid $schemaVersion ${JSON.stringify(version)} in ${filePath || "document"}; expected a positive integer`,
    );
  }
  if (version > current) {
    throw new SchemaVersionTooNewError(filePath, version, current);
  }
  if (version < current) {
    return { status: "upgrade", version, supported: current };
  }
  return { status: "current", version, supported: current };
};

export const backupBeforeSchemaUpgrade = (filePath, fromVersion = 0) => {
  const target = resolve(filePath);
  const tag = Number.isInteger(fromVersion) && fromVersion >= 0 ? `v${fromVersion}` : "v0";
  const bakPath = `${target}.${tag}.bak`;
  if (!existsSync(target) || existsSync(bakPath)) {
    return { created: false, path: bakPath };
  }
  atomicWriteSync(bakPath, readFileSync(target));
  return { created: true, path: bakPath };
};

const recoveryDirOf = (projectDir) => join(resolve(projectDir), ".studio", "recovery");

const makeSnapshotId = () => {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `${stamp}-${randomBytes(4).toString("hex")}`;
};

export const createRecoverySnapshot = (
  projectDir,
  reason,
  relPaths,
  { maxSnapshots = 30, id: requestedId } = {},
) => {
  const root = resolve(projectDir);
  const dir = recoveryDirOf(root);
  mkdirSync(dir, { recursive: true });
  const uniqueRels = [...new Set((relPaths ?? []).filter((r) => typeof r === "string" && r))];
  const files = uniqueRels.map((rel) => {
    const abs = assertInsideDir(root, rel, "Recovery target");
    const normRel = relative(root, abs).replaceAll("\\", "/");
    if (!existsSync(abs)) {
      return { rel: normRel, existed: false, sha256: null, content: null };
    }
    const raw = readFileSync(abs, "utf8");
    return {
      rel: normRel,
      existed: true,
      sha256: createHash("sha256").update(raw).digest("hex"),
      content: raw,
    };
  });
  const baseId =
    typeof requestedId === "string" && SNAPSHOT_ID_RE.test(requestedId)
      ? requestedId
      : makeSnapshotId();
  const createdAt = new Date().toISOString();
  const reasonText = String(reason || "manual");
  let id = baseId;
  let snapPath = join(dir, `${id}.json`);
  for (let n = 0; n <= 1000; n++) {
    id = n === 0 ? baseId : `${baseId}-collision-${n}`;
    snapPath = join(dir, `${id}.json`);
    const snapshot = {
      id,
      createdAt,
      reason: reasonText,
      files,
    };
    try {
      atomicWriteNewSync(snapPath, `${JSON.stringify(snapshot, null, 2)}\n`);
      break;
    } catch (error) {
      if (error?.code === "EEXIST" && n < 1000) continue;
      throw error;
    }
  }
  if (Number.isInteger(maxSnapshots) && maxSnapshots > 0) {
    pruneRecoverySnapshots(root, maxSnapshots);
  }
  return {
    id,
    createdAt,
    reason: reasonText,
    files: files.map(({ rel, existed, sha256 }) => ({ rel, existed, sha256 })),
    path: snapPath,
  };
};

export const listRecoverySnapshots = (projectDir) => {
  const dir = recoveryDirOf(projectDir);
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir)
    .filter((name) => name.endsWith(".json") && !name.startsWith("."))
    .sort()
    .reverse();
  const out = [];
  for (const name of entries) {
    try {
      const snap = JSON.parse(readFileSync(join(dir, name), "utf8"));
      if (!snap || typeof snap.id !== "string" || !Array.isArray(snap.files)) continue;
      out.push({
        id: snap.id,
        createdAt: snap.createdAt ?? null,
        reason: snap.reason ?? "",
        files: snap.files.map(({ rel, existed, sha256 }) => ({ rel, existed, sha256 })),
      });
    } catch {}
  }
  out.sort((a, b) => String(b.createdAt ?? b.id).localeCompare(String(a.createdAt ?? a.id)));
  return out;
};

export const restoreRecoverySnapshot = (projectDir, id, { createBackup = true } = {}) => {
  if (typeof id !== "string" || !SNAPSHOT_ID_RE.test(id)) {
    throw new Error(`Invalid recovery snapshot id: ${JSON.stringify(id)}`);
  }
  const root = resolve(projectDir);
  const snapPath = assertInsideDir(root, join(".studio", "recovery", `${id}.json`), "Snapshot");
  if (!existsSync(snapPath)) {
    throw new Error(`Recovery snapshot not found: ${id}`);
  }
  const snap = JSON.parse(readFileSync(snapPath, "utf8"));
  if (!snap || !Array.isArray(snap.files)) {
    throw new Error(`Malformed recovery snapshot: ${id}`);
  }
  const targets = snap.files.map((entry) => ({
    rel: entry.rel,
    abs: assertInsideDir(root, entry.rel, "Recovery file"),
    existed: Boolean(entry.existed),
    content: entry.content,
  }));
  const backup = createBackup
    ? createRecoverySnapshot(
        root,
        `before-restore:${id}`,
        targets.map((t) => t.rel),
      )
    : null;

  const toWrite = targets
    .filter((t) => t.existed && typeof t.content === "string")
    .map((t) => ({ path: t.abs, content: t.content }));
  const toRemove = targets.filter((t) => !t.existed);

  if (toWrite.length) atomicWriteManySync(toWrite);
  for (const item of toRemove) rmSync(item.abs, { force: true });

  return {
    id,
    restored: targets.map((t) => t.rel),
    backupId: backup?.id ?? null,
  };
};

export const pruneRecoverySnapshots = (projectDir, keep = 20) => {
  const safeKeep = Math.max(0, Math.floor(Number(keep) || 0));
  const dir = recoveryDirOf(projectDir);
  if (!existsSync(dir)) return { kept: 0, removed: 0, removedIds: [] };
  const all = listRecoverySnapshots(projectDir);
  const toRemove = all.slice(safeKeep);
  const removedIds = [];
  for (const snap of toRemove) {
    if (!SNAPSHOT_ID_RE.test(snap.id)) continue;
    try {
      rmSync(join(dir, `${snap.id}.json`), { force: true });
      removedIds.push(snap.id);
    } catch {}
  }
  return {
    kept: Math.min(all.length, safeKeep),
    removed: removedIds.length,
    removedIds,
  };
};
