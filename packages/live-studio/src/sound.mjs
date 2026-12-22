import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  watch as fsWatch,
  writeFileSync,
} from "node:fs";
import { mkdir, open, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { ROOT } from "../../../scripts/vault.mjs";
import { SoundTimeline } from "./contract.ts";
import { attachChildToKillOnExit, killProcessTree } from "./kill-process.mjs";
import { openTimelineFile } from "./timeline_file.mjs";
import { assertInsideDir } from "./voice-map.mjs";

const inside = (root, file) => {
  const r = relative(root, file);
  return Boolean(r) && !r.startsWith("..") && !isAbsolute(r);
};

const NAME = /^\w[\w.-]*$/;
const WAV_SUBFORMAT_SUFFIX = Buffer.from("000000001000800000aa00389b71", "hex");
const IS_LE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const WAV_SLICE_MAX_COVERAGE = 0.85;
const VAULT_STAMP_TTL_MS = 3000;
const MAX_PEAK_DECODE_CONCURRENCY = 2;
const SMALL_PEAKS_JSON_BYTES = 512 * 1024;
const MAX_DISK_PEAKS_ENTRIES = 512;
const VAULT_DB_SCHEMA = "2";
const ROLES_SET = new Set(["riser", "whoosh", "impact", "downlifter"]);

export const pickSoundClip = (clip, choice) => {
  const pick = choice?.set;
  if (pick === "off") return null;
  if (pick && pick !== clip.name && (clip.try ?? []).includes(pick)) {
    const { start: _, ...rest } = clip;
    return { ...rest, name: pick };
  }
  return clip;
};

const chunks = (fd, size) => {
  if (size < 44) return null;
  const head = Buffer.alloc(12);
  if (readSync(fd, head, 0, 12, 0) < 12) return null;
  if (head.toString("ascii", 0, 4) !== "RIFF" || head.toString("ascii", 8, 12) !== "WAVE")
    return null;
  const found = {};
  for (let at = 12; at + 8 <= size;) {
    const h = Buffer.alloc(8);
    if (readSync(fd, h, 0, 8, at) < 8) break;
    const id = h.toString("ascii", 0, 4),
      len = h.readUInt32LE(4),
      avail = size - at - 8;
    found[id.trim()] = { at: at + 8, len: Math.min(len, avail) };
    if (len > avail) break;
    at += 8 + len + (len % 2);
  }
  return found;
};
const format = (fd, c) => {
  if (!c?.fmt || c.fmt.len < 16) return null;
  const f = Buffer.alloc(Math.min(40, c.fmt.len));
  if (readSync(fd, f, 0, 16, c.fmt.at) < 16) return null;
  let tag = f.readUInt16LE(0);
  if (
    tag === 0xfffe &&
    f.length === 40 &&
    readSync(fd, f, 16, 24, c.fmt.at + 16) === 24 &&
    f.readUInt16LE(16) >= 22 &&
    f.subarray(26).equals(WAV_SUBFORMAT_SUFFIX)
  ) {
    tag = f.readUInt16LE(24);
  }
  const channels = f.readUInt16LE(2),
    rate = f.readUInt32LE(4),
    blockAlign = f.readUInt16LE(12),
    bits = f.readUInt16LE(14);
  if (
    channels < 1 ||
    channels > 32 ||
    rate < 100 ||
    rate > 384_000 ||
    ![8, 16, 24, 32].includes(bits)
  ) {
    return null;
  }
  return { tag, channels, rate, bits, blockAlign };
};
export const wavInfo = (file) => {
  const fd = openSync(file, "r");
  try {
    const c = chunks(fd, statSync(file).size);
    if (!c?.fmt || !c.data) return null;
    const f = format(fd, c);
    if (!f || ![1, 3].includes(f.tag) || (f.tag === 3 && f.bits !== 32)) return null;
    return {
      tag: f.tag,
      channels: f.channels,
      rate: f.rate,
      bits: f.bits,
      seconds: Math.floor(c.data.len / (f.channels * (f.bits / 8))) / f.rate,
    };
  } finally {
    closeSync(fd);
  }
};
export const planWavSlice = (file, startSec, durSec) => {
  if (
    !Number.isFinite(startSec) ||
    startSec < 0 ||
    !Number.isFinite(durSec) ||
    durSec <= 0
  ) {
    return null;
  }
  let fd;
  try {
    fd = openSync(file, "r");
    const st = statSync(file);
    const c = chunks(fd, st.size);
    if (!c?.fmt || !c.data) return null;
    const f = format(fd, c);
    if (!f || ![1, 3].includes(f.tag) || (f.tag === 3 && f.bits !== 32)) return null;
    const bytesPerSample = f.bits / 8;
    const blockAlign = f.channels * bytesPerSample;
    if (f.blockAlign !== blockAlign) return null;
    const totalFrames = Math.floor(c.data.len / blockAlign);
    if (totalFrames <= 0) return null;
    const startFrame = Math.floor(startSec * f.rate);
    if (startFrame >= totalFrames) return null;
    const endFrame = Math.min(totalFrames, Math.ceil((startSec + durSec) * f.rate));
    if (endFrame <= startFrame) return null;
    const sliceFrames = endFrame - startFrame;
    if (sliceFrames / totalFrames >= WAV_SLICE_MAX_COVERAGE) return null;
    const sliceBytes = sliceFrames * blockAlign;
    if (36 + sliceBytes > 0xffffffff) return null;
    return {
      tag: f.tag,
      channels: f.channels,
      rate: f.rate,
      bits: f.bits,
      blockAlign,
      dataAt: c.data.at,
      startFrame,
      endFrame,
      totalFrames,
      sliceBytes,
      startSec: startFrame / f.rate,
      endSec: endFrame / f.rate,
      totalSec: totalFrames / f.rate,
      size: st.size,
      mtimeMs: st.mtimeMs,
    };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
};
export const readWavSlice = async (file, plan) => {
  if (!plan) return null;
  const out = Buffer.allocUnsafe(44 + plan.sliceBytes);
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(36 + plan.sliceBytes, 4);
  out.write("WAVE", 8, "ascii");
  out.write("fmt ", 12, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(plan.tag, 20);
  out.writeUInt16LE(plan.channels, 22);
  out.writeUInt32LE(plan.rate, 24);
  out.writeUInt32LE(plan.rate * plan.blockAlign, 28);
  out.writeUInt16LE(plan.blockAlign, 32);
  out.writeUInt16LE(plan.bits, 34);
  out.write("data", 36, "ascii");
  out.writeUInt32LE(plan.sliceBytes, 40);
  const handle = await open(file, "r");
  try {
    const offset = plan.dataAt + plan.startFrame * plan.blockAlign;
    let copied = 0;
    while (copied < plan.sliceBytes) {
      const { bytesRead } = await handle.read(
        out,
        44 + copied,
        plan.sliceBytes - copied,
        offset + copied,
      );
      if (bytesRead <= 0) return null;
      copied += bytesRead;
    }
    return { ...plan, body: out };
  } finally {
    await handle.close();
  }
};
export const wavSlice = async (file, startSec, durSec) => {
  const plan = planWavSlice(file, startSec, durSec);
  return plan ? readWavSlice(file, plan) : null;
};
export const oggInfo = (file) => {
  const fd = openSync(file, "r");
  try {
    const size = statSync(file).size;
    if (size <= 44) return null;
    const headLen = Math.min(size, 512),
      head = Buffer.alloc(headLen);
    readSync(fd, head, 0, headLen, 0);
    if (head.toString("ascii", 0, 4) !== "OggS") return null;
    const pktAt = 27 + head[26];
    if (
      pktAt + 16 > headLen ||
      head[pktAt] !== 1 ||
      head.toString("ascii", pktAt + 1, pktAt + 7) !== "vorbis"
    )
      return null;
    const serial = head.readUInt32LE(14),
      channels = head[pktAt + 11],
      rate = head.readUInt32LE(pktAt + 12);
    if (!rate || !channels) return null;
    const tailLen = Math.min(size, 65536),
      tail = Buffer.alloc(tailLen);
    readSync(fd, tail, 0, tailLen, size - tailLen);
    for (let i = tailLen - 27; i >= 0; i--) {
      if (
        tail[i] === 0x4f &&
        tail[i + 1] === 0x67 &&
        tail[i + 2] === 0x67 &&
        tail[i + 3] === 0x53 &&
        tail[i + 4] === 0 &&
        (tail[i + 5] & 0x02) === 0 &&
        tail.readUInt32LE(i + 14) === serial
      ) {
        const gran = tail.readBigInt64LE(i + 6);
        if (gran >= 0n) return { channels, rate, bits: 16, seconds: Number(gran) / rate };
      }
    }
    return null;
  } finally {
    closeSync(fd);
  }
};
export const audioInfo = (file) =>
  file.toLowerCase().endsWith(".ogg") ? oggInfo(file) : wavInfo(file);

const probedAudio = new Map();
export const probeAudio = (file) => {
  const header = audioInfo(file);
  if (header) return header;
  try {
    const st = statSync(file);
    const key = `${file}:${st.mtimeMs}:${st.size}`;
    if (probedAudio.has(key)) return probedAudio.get(key);
    const res = spawnSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=index,codec_name:format=duration",
        "-of",
        "json",
        file,
      ],
      { encoding: "utf8", timeout: 10000, windowsHide: true },
    );
    const out = res.status === 0 ? JSON.parse(res.stdout) : null;
    const duration = out?.streams?.[0]?.codec_name ? out.format?.duration : undefined;
    const secs = duration ? Number(duration) : NaN;
    const val = Number.isFinite(secs) && secs >= 0 ? { seconds: secs } : null;
    if (probedAudio.size >= 512) probedAudio.delete(probedAudio.keys().next().value);
    probedAudio.set(key, val);
    return val;
  } catch {
    return null;
  }
};

const PEAK_STEP = 0.02;
const wavPeakReader = (fd, size, step, digits) => {
  const c = chunks(fd, size);
  if (!c?.fmt || !c.data) return null;
  const fmt = format(fd, c);
  if (!fmt) return null;
  const { tag, channels, rate, bits } = fmt,
    bytes = bits / 8,
    frame = bytes * channels;
  const read =
    tag === 3 && bits === 32
      ? (b, i) => b.readFloatLE(i)
      : bits === 16
        ? (b, i) => b.readInt16LE(i) / 32768
        : bits === 24
          ? (b, i) => b.readIntLE(i, 3) / 8388608
          : bits === 32
            ? (b, i) => b.readInt32LE(i) / 2147483648
            : null;
  if (!read) return null;
  const per = Math.max(1, Math.round(rate * step)),
    windowBytes = per * frame,
    scale = 10 ** digits,
    peaks = [];
  const blockLen = Math.max(1, Math.floor(262144 / windowBytes)) * windowBytes;
  const block = Buffer.from(new ArrayBuffer(blockLen));
  let add;
  if (IS_LE && tag === 1 && bits === 16) {
    const view = new Int16Array(block.buffer, block.byteOffset, block.byteLength >>> 1);
    const windowSamples = per * channels;
    add = (got) => {
      const gotSamples = got >>> 1;
      for (let w = 0; w + channels <= gotSamples; w += windowSamples) {
        const wEnd = Math.min(gotSamples, w + windowSamples);
        let maxAbs = 0;
        for (let i = w; i < wEnd; i++) {
          const s = view[i];
          const a = s < 0 ? -s : s;
          if (a > maxAbs) maxAbs = a;
        }
        peaks.push(Math.round((maxAbs / 32768) * scale) / scale);
      }
    };
  } else if (IS_LE && tag === 3 && bits === 32) {
    const view = new Float32Array(block.buffer, block.byteOffset, block.byteLength >>> 2);
    const windowSamples = per * channels;
    add = (got) => {
      const gotSamples = got >>> 2;
      for (let w = 0; w + channels <= gotSamples; w += windowSamples) {
        const wEnd = Math.min(gotSamples, w + windowSamples);
        let p = 0;
        for (let i = w; i < wEnd; i++) {
          const v = Math.abs(view[i]);
          if (Number.isFinite(v) && v > p) p = v;
        }
        peaks.push(Math.round(p * scale) / scale);
      }
    };
  } else {
    add = (got) => {
      for (let w = 0; w + frame <= got; w += windowBytes) {
        const wEnd = Math.min(got, w + windowBytes);
        let p = 0;
        for (let i = w; i + bytes <= wEnd; i += bytes) {
          const v = Math.abs(read(block, i));
          if (Number.isFinite(v) && v > p) p = v;
        }
        peaks.push(Math.round(p * scale) / scale);
      }
    };
  }
  return { data: c.data, frame, block, add, peaks };
};

export const wavPeaks = (file, step = PEAK_STEP, digits = 6) => {
  const fd = openSync(file, "r");
  try {
    const reader = wavPeakReader(fd, statSync(file).size, step, digits);
    if (!reader) return null;
    const { data, frame, block, add, peaks } = reader;
    for (let at = 0; at + frame <= data.len; at += block.length) {
      const got = readSync(fd, block, 0, Math.min(block.length, data.len - at), data.at + at);
      if (got < frame) break;
      add(got);
    }
    return { step, peaks };
  } finally {
    closeSync(fd);
  }
};

const wavPeaksAsync = async (file, step, digits) => {
  const handle = await open(file, "r");
  try {
    const reader = wavPeakReader(handle.fd, (await handle.stat()).size, step, digits);
    if (!reader) return null;
    const { data, frame, block, add, peaks } = reader;
    for (let at = 0; at + frame <= data.len; at += block.length) {
      const { bytesRead } = await handle.read(
        block, 0, Math.min(block.length, data.len - at), data.at + at,
      );
      if (bytesRead < frame) break;
      add(bytesRead);
    }
    return { step, peaks };
  } finally {
    await handle.close();
  }
};
const MAX_OGG_PEAK_BYTES = 64 * 1024 * 1024;
const pcm16BufferToPeaks = (buf, rate, step, digits) => {
  if (!buf?.length) return null;
  const per = Math.max(1, Math.round(rate * step)),
    scale = 10 ** digits,
    peaks = [];
  if (IS_LE && (buf.byteOffset & 1) === 0) {
    const view = new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength >>> 1);
    for (let at = 0; at < view.length; at += per) {
      const end = Math.min(view.length, at + per);
      let maxAbs = 0;
      for (let i = at; i < end; i++) {
        const s = view[i];
        const a = s < 0 ? -s : s;
        if (a > maxAbs) maxAbs = a;
      }
      peaks.push(Math.min(1, Math.round((maxAbs / 32768) * scale) / scale));
    }
    return { step, peaks };
  }
  for (let at = 0; at + 2 <= buf.length; at += per * 2) {
    const end = Math.min(buf.length, at + per * 2);
    let p = 0;
    for (let i = at; i + 2 <= end; i += 2) {
      const v = Math.abs(buf.readInt16LE(i)) / 32768;
      if (v > p) p = v;
    }
    peaks.push(Math.min(1, Math.round(p * scale) / scale));
  }
  return { step, peaks };
};
export const oggPeaks = (file, step = PEAK_STEP, digits = 3) => {
  const rate = 8000;
  const res = spawnSync(
    "ffmpeg",
    ["-v", "error", "-i", file, "-ac", "1", "-ar", String(rate), "-f", "s16le", "-"],
    {
      maxBuffer: MAX_OGG_PEAK_BYTES,
      timeout: 30_000,
      windowsHide: true,
    },
  );
  if (res.status !== 0 || !res.stdout?.length) return null;
  return pcm16BufferToPeaks(res.stdout, rate, step, digits);
};
const activeOggPeakChildren = new Set();
const stopOggPeakChildren = () => {
  for (const child of activeOggPeakChildren) {
    activeOggPeakChildren.delete(child);
    if (child.exitCode !== null || child.signalCode !== null) continue;
    if (child.pid) killProcessTree(child.pid, () => child.kill());
    else {
      try {
        child.kill();
      } catch {}
    }
  }
};
export const oggPeaksAsync = (file, step = PEAK_STEP, digits = 3) =>
  new Promise((done) => {
    const rate = 8000;
    let settled = false;
    const finish = (val) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        activeOggPeakChildren.delete(child);
        done(val);
      }
    };
    const killChild = () => {
      if (child.pid) killProcessTree(child.pid, () => child.kill());
      else {
        try {
          child.kill();
        } catch {}
      }
    };
    const child = spawn(
      "ffmpeg",
      ["-v", "error", "-i", file, "-ac", "1", "-ar", String(rate), "-f", "s16le", "-"],
      { stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
    );
    if (child.pid) attachChildToKillOnExit(child.pid);
    activeOggPeakChildren.add(child);
    const timer = setTimeout(() => {
      killChild();
      finish(null);
    }, 30_000);
    const chunks = [];
    let total = 0;
    child.stdout.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_OGG_PEAK_BYTES) {
        killChild();
        finish(null);
        return;
      }
      chunks.push(chunk);
    });
    child.on("error", () => finish(null));
    child.on("close", (code) => {
      if (code !== 0 || total === 0) {
        finish(null);
        return;
      }
      finish(pcm16BufferToPeaks(Buffer.concat(chunks, total), rate, step, digits));
    });
  });
export const audioPeaks = (file, step = PEAK_STEP, digits) =>
  file.toLowerCase().endsWith(".ogg") ? oggPeaks(file, step, digits) : wavPeaks(file, step, digits);
export const audioPeaksAsync = async (file, step = PEAK_STEP, digits) =>
  file.toLowerCase().endsWith(".ogg")
    ? oggPeaksAsync(file, step, digits)
    : wavPeaksAsync(file, step, digits ?? 6);

export const volumeDb = (file) => {
  const res = spawnSync(
    "ffmpeg",
    ["-nostdin", "-xerror", "-v", "info", "-i", file, "-af", "volumedetect", "-f", "null", "-"],
    { encoding: "utf8", timeout: 30_000, windowsHide: true },
  );
  if (res.status !== 0) {
    const why = res.stderr?.trim().split(/\r?\n/).at(-1) || res.error?.message || "ffmpeg failed";
    throw new Error(`${file}: could not read loudness (${why})`);
  }
  const read = (key) =>
    Number(res.stderr?.match(new RegExp(`${key}_volume: (-?[\\d.]+) dB`))?.[1] ?? -91);
  return { mean: read("mean"), max: read("max") };
};

const jsonCache = new Map();
const readJsonCached = (file) => {
  if (!file || !existsSync(file)) return {};
  try {
    const { mtimeMs } = statSync(file),
      hit = jsonCache.get(file);
    if (hit?.mtimeMs === mtimeMs) return hit.data;
    const parsed = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    const data = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    if (jsonCache.size >= 64 && !jsonCache.has(file)) {
      jsonCache.delete(jsonCache.keys().next().value);
    }
    jsonCache.set(file, { mtimeMs, data });
    return data;
  } catch {
    return {};
  }
};

const readJsonObject = (file) => {
  if (!file || !existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const statMeta = (file) => {
  if (!file || !existsSync(file)) return null;
  try {
    const st = statSync(file);
    return { size: String(st.size), mtime: String(st.mtimeMs), stamp: `${st.size}:${st.mtimeMs}` };
  } catch {
    return null;
  }
};

const removeSqliteFiles = (dbPath) => {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    try {
      unlinkSync(`${dbPath}${suffix}`);
    } catch {}
  }
};

const vaultCacheDbPath = (project, vaultDir) => {
  let realVault;
  try {
    realVault = existsSync(vaultDir) ? realpathSync(vaultDir) : resolve(vaultDir);
  } catch {
    realVault = resolve(vaultDir);
  }
  let realRepo;
  try {
    realRepo = existsSync(ROOT) ? realpathSync(ROOT) : resolve(ROOT);
  } catch {
    realRepo = resolve(ROOT);
  }
  const cacheRoot = inside(realRepo, realVault)
    ? join(realRepo, "node_modules/.cache/live-studio/vault-cache")
    : assertInsideDir(project, ".studio/vault-cache", "Vault cache");
  const hash = createHash("sha1").update(realVault).digest("hex").slice(0, 16);
  return join(cacheRoot, `vault-${hash}.sqlite`);
};

const initVaultDbSchema = (db) => {
  db.exec(
    "PRAGMA journal_mode = DELETE; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -16384; PRAGMA busy_timeout = 5000;",
  );
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, val TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS peaks (name TEXT PRIMARY KEY, step REAL, peaks TEXT, seconds REAL);
    CREATE TABLE IF NOT EXISTS peak_seconds (name TEXT PRIMARY KEY, seconds REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS sources (name TEXT PRIMARY KEY, role TEXT, family TEXT, json TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_sources_role ON sources(role) WHERE role IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_sources_family ON sources(family) WHERE family IS NOT NULL;
    CREATE TABLE IF NOT EXISTS durations (rel TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime REAL NOT NULL, seconds REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS vault_dirs (rel TEXT PRIMARY KEY, mtime REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, rel TEXT NOT NULL, kind TEXT, category TEXT);
  `);
};

const readVaultMeta = (db) => {
  const map = new Map();
  const stmt = db.prepare("SELECT key, val FROM meta");
  try {
    for (const row of stmt.all()) map.set(row.key, row.val);
  } finally {
    stmt.finalize();
  }
  return map;
};

const verifyVaultDirs = (db, vaultDir) => {
  const stmt = db.prepare("SELECT rel, mtime FROM vault_dirs");
  let rows;
  try {
    rows = stmt.all();
  } finally {
    stmt.finalize();
  }
  if (!rows.length) return null;
  const parts = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const target = r.rel ? join(vaultDir, r.rel) : vaultDir;
    try {
      const st = lstatSync(target);
      if (st.isSymbolicLink() || !st.isDirectory()) return null;
      if (st.mtimeMs !== r.mtime) return null;
      parts.push(`${r.rel}:${Math.round(r.mtime)}`);
    } catch {
      return null;
    }
  }
  return parts.join(";");
};

const syncFilesTable = (db, vaultDir) => {
  let realV = null;
  try {
    realV = existsSync(vaultDir) ? realpathSync(vaultDir) : null;
  } catch {
    realV = null;
  }
  const entries = new Map();
  const dirMtimes = [];
  if (realV) walkVaultFast(vaultDir, vaultDir, realV, entries, dirMtimes);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec("DELETE FROM vault_dirs; DELETE FROM files;");
    const insDir = db.prepare("INSERT INTO vault_dirs (rel, mtime) VALUES (?, ?)");
    const insFile = db.prepare(
      "INSERT INTO files (name, rel, kind, category) VALUES (?, ?, ?, ?)",
    );
    const insMeta = db.prepare("INSERT OR REPLACE INTO meta (key, val) VALUES (?, ?)");
    try {
      for (const { rel, mtime } of dirMtimes) insDir.run(rel, mtime);
      for (const [name, hit] of entries) {
        insFile.run(
          name,
          relative(vaultDir, hit.dir.prefix + hit.fn),
          hit.dir.kind ?? null,
          hit.dir.category ?? null,
        );
      }
      insMeta.run("schema", VAULT_DB_SCHEMA);
      insMeta.run("files_ready", "1");
    } finally {
      insDir.finalize();
      insFile.finalize();
      insMeta.finalize();
    }
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {}
    throw err;
  }
  return dirMtimes.map((d) => `${d.rel}:${Math.round(d.mtime)}`).join(";");
};

const syncPeaksTable = (db, vaultDir, peaksStat) => {
  const peaksFile = join(vaultDir, "PEAKS.json");
  const parsed = peaksStat ? readJsonObject(peaksFile) : {};
  db.exec("BEGIN IMMEDIATE");
  try {
    const meta = readVaultMeta(db);
    const present = peaksStat ? "1" : "0";
    if (
      meta.get("schema") === VAULT_DB_SCHEMA &&
      meta.get("peaks_present") === present &&
      (!peaksStat ||
        (meta.get("peaks_size") === peaksStat.size && meta.get("peaks_mtime") === peaksStat.mtime))
    ) {
      db.exec("COMMIT");
      return;
    }
    db.exec("DELETE FROM peaks; DELETE FROM peak_seconds;");
    const insPeak = db.prepare(
      "INSERT INTO peaks (name, step, peaks, seconds) VALUES (?, ?, ?, ?)",
    );
    const insSec = db.prepare("INSERT INTO peak_seconds (name, seconds) VALUES (?, ?)");
    const insMeta = db.prepare("INSERT OR REPLACE INTO meta (key, val) VALUES (?, ?)");
    try {
      for (const [k, v] of Object.entries(parsed)) {
        if (!v || typeof v !== "object") continue;
        const sec =
          typeof v.seconds === "number" && Number.isFinite(v.seconds) && v.seconds > 0
            ? v.seconds
            : null;
        const hasPeaks = Array.isArray(v.peaks);
        const step =
          typeof v.step === "number" && Number.isFinite(v.step) && v.step > 0 ? v.step : PEAK_STEP;
        const peaksJson = hasPeaks ? JSON.stringify(v.peaks) : null;
        if (hasPeaks || sec !== null) insPeak.run(k, step, peaksJson, sec);
        if (sec !== null) insSec.run(k, sec);
      }
      insMeta.run("schema", VAULT_DB_SCHEMA);
      insMeta.run("peaks_present", present);
      insMeta.run("peaks_size", peaksStat?.size ?? "");
      insMeta.run("peaks_mtime", peaksStat?.mtime ?? "");
    } finally {
      insPeak.finalize();
      insSec.finalize();
      insMeta.finalize();
    }
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {}
    throw err;
  }
};

const syncSourcesTable = (db, vaultDir, sourcesStat) => {
  const sourcesFile = join(vaultDir, "SOURCES.json");
  const parsed = sourcesStat ? readJsonObject(sourcesFile) : {};
  db.exec("BEGIN IMMEDIATE");
  try {
    const meta = readVaultMeta(db);
    const present = sourcesStat ? "1" : "0";
    if (
      meta.get("schema") === VAULT_DB_SCHEMA &&
      meta.get("sources_present") === present &&
      (!sourcesStat ||
        (meta.get("sources_size") === sourcesStat.size &&
          meta.get("sources_mtime") === sourcesStat.mtime))
    ) {
      db.exec("COMMIT");
      return;
    }
    db.exec("DELETE FROM sources;");
    const insSrc = db.prepare(
      "INSERT INTO sources (name, role, family, json) VALUES (?, ?, ?, ?)",
    );
    const insMeta = db.prepare("INSERT OR REPLACE INTO meta (key, val) VALUES (?, ?)");
    try {
      for (const [k, v] of Object.entries(parsed)) {
        if (!v || typeof v !== "object" || Array.isArray(v)) continue;
        const role = typeof v.role === "string" && ROLES_SET.has(v.role) ? v.role : null;
        const family = typeof v.family === "string" && v.family ? v.family : null;
        insSrc.run(k, role, family, JSON.stringify(v));
      }
      insMeta.run("schema", VAULT_DB_SCHEMA);
      insMeta.run("sources_present", present);
      insMeta.run("sources_size", sourcesStat?.size ?? "");
      insMeta.run("sources_mtime", sourcesStat?.mtime ?? "");
    } finally {
      insSrc.finalize();
      insMeta.finalize();
    }
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {}
    throw err;
  }
};

const openVaultDbOnce = (dbPath, vaultDir, opts, syncedMemo) => {
  const syncPeaks = Boolean(opts?.syncPeaks);
  const syncSources = Boolean(opts?.syncSources);
  const syncFiles = Boolean(opts?.syncFiles);
  const forceFiles = Boolean(opts?.forceFiles);
  const writable = Boolean(opts?.writable);
  const now = Date.now();
  const peaksStat = syncPeaks ? statMeta(join(vaultDir, "PEAKS.json")) : null;
  const sourcesStat = syncSources ? statMeta(join(vaultDir, "SOURCES.json")) : null;
  const wantPeaksStamp = peaksStat?.stamp ?? "-";
  const wantSourcesStamp = sourcesStat?.stamp ?? "-";
  const memo = syncedMemo.get(dbPath);
  const peaksMemoOk = !syncPeaks || memo?.peaksStamp === wantPeaksStamp;
  const sourcesMemoOk = !syncSources || memo?.sourcesStamp === wantSourcesStamp;
  const filesMemoOk =
    !syncFiles ||
    (!forceFiles &&
      memo?.filesStamp &&
      now - (memo.filesCheckedAt ?? 0) < VAULT_STAMP_TTL_MS);

  if (!writable && existsSync(dbPath)) {
    let ro = null;
    try {
      ro = new Database(dbPath, { readonly: true });
      ro.exec("PRAGMA busy_timeout = 5000;");
      if (peaksMemoOk && sourcesMemoOk && filesMemoOk) return ro;
      const meta = readVaultMeta(ro);
      const schemaOk = meta.get("schema") === VAULT_DB_SCHEMA;
      const peaksOk =
        !syncPeaks ||
        (schemaOk &&
          meta.get("peaks_present") === (peaksStat ? "1" : "0") &&
          (!peaksStat ||
            (meta.get("peaks_size") === peaksStat.size &&
              meta.get("peaks_mtime") === peaksStat.mtime)));
      const sourcesOk =
        !syncSources ||
        (schemaOk &&
          meta.get("sources_present") === (sourcesStat ? "1" : "0") &&
          (!sourcesStat ||
            (meta.get("sources_size") === sourcesStat.size &&
              meta.get("sources_mtime") === sourcesStat.mtime)));
      let filesStamp = memo?.filesStamp ?? null;
      let filesOk = !syncFiles;
      if (syncFiles && schemaOk && meta.get("files_ready") === "1") {
        if (filesMemoOk) {
          filesOk = true;
        } else {
          filesStamp = verifyVaultDirs(ro, vaultDir);
          filesOk = filesStamp !== null;
        }
      }
      if (schemaOk && peaksOk && sourcesOk && filesOk) {
        syncedMemo.set(dbPath, {
          peaksStamp: syncPeaks ? wantPeaksStamp : memo?.peaksStamp,
          sourcesStamp: syncSources ? wantSourcesStamp : memo?.sourcesStamp,
          filesStamp: syncFiles ? filesStamp : memo?.filesStamp,
          filesCheckedAt: syncFiles ? now : memo?.filesCheckedAt,
        });
        return ro;
      }
      ro.close();
      ro = null;
    } catch {
      if (ro) {
        try {
          ro.close();
        } catch {}
      }
    }
  }

  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  try {
    initVaultDbSchema(db);
    const meta = readVaultMeta(db);
    const schemaOk = meta.get("schema") === VAULT_DB_SCHEMA;
    const needPeaks =
      syncPeaks &&
      (!schemaOk ||
        meta.get("peaks_present") !== (peaksStat ? "1" : "0") ||
        (peaksStat &&
          (meta.get("peaks_size") !== peaksStat.size ||
            meta.get("peaks_mtime") !== peaksStat.mtime)));
    const needSources =
      syncSources &&
      (!schemaOk ||
        meta.get("sources_present") !== (sourcesStat ? "1" : "0") ||
        (sourcesStat &&
          (meta.get("sources_size") !== sourcesStat.size ||
            meta.get("sources_mtime") !== sourcesStat.mtime)));
    let filesStamp = memo?.filesStamp ?? null;
    let needFiles = false;
    if (syncFiles) {
      if (!schemaOk || meta.get("files_ready") !== "1" || forceFiles) {
        needFiles = true;
      } else {
        filesStamp = verifyVaultDirs(db, vaultDir);
        if (filesStamp === null) needFiles = true;
      }
    }
    if (needPeaks) syncPeaksTable(db, vaultDir, peaksStat);
    if (needSources) syncSourcesTable(db, vaultDir, sourcesStat);
    if (needFiles) filesStamp = syncFilesTable(db, vaultDir);
    syncedMemo.set(dbPath, {
      peaksStamp: syncPeaks ? wantPeaksStamp : memo?.peaksStamp,
      sourcesStamp: syncSources ? wantSourcesStamp : memo?.sourcesStamp,
      filesStamp: syncFiles ? filesStamp : memo?.filesStamp,
      filesCheckedAt: syncFiles ? now : memo?.filesCheckedAt,
    });
    return db;
  } catch (err) {
    try {
      db.close();
    } catch {}
    throw err;
  }
};

const withReadTx = (db, fn) => {
  db.exec("BEGIN");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {}
    throw err;
  }
};

const withVaultDb = (project, vaultDir, opts, syncedMemo, fn) => {
  let dbPath;
  try {
    dbPath = vaultCacheDbPath(project, vaultDir);
  } catch {
    return { ok: false, value: null };
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    let db = null;
    try {
      db = openVaultDbOnce(dbPath, vaultDir, opts, syncedMemo);
      return { ok: true, value: fn(db) };
    } catch {
      if (db) {
        try {
          db.close();
        } catch {}
        db = null;
      }
      syncedMemo.delete(dbPath);
      if (attempt === 0) removeSqliteFiles(dbPath);
    } finally {
      if (db) {
        try {
          db.close();
        } catch {}
      }
    }
  }
  return { ok: false, value: null };
};

const walkVaultFast = (root, vaultDir, realBound, out = new Map(), dirMtimes = null) => {
  if (!root || !realBound || !existsSync(root)) return out;
  const visited = new Set([realBound]);
  const visit = (dir, realDir, parts) => {
    if (dirMtimes) {
      try {
        const st = lstatSync(dir);
        if (!st.isSymbolicLink() && st.isDirectory()) {
          dirMtimes.push({ rel: parts.join("/"), mtime: st.mtimeMs });
        }
      } catch {}
    }
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const folder = parts[0];
    const kind = folder === "bgm" || folder === "sfx" || folder === "mc" ? folder : undefined;
    const category = (kind ? parts.slice(1) : parts).join("/") || undefined;
    const dirInfo = {
      dir,
      prefix: dir.endsWith(sep) ? dir : `${dir}${sep}`,
      vaultDir,
      kind,
      category,
    };
    const subdirs = [];
    for (let i = 0; i < entries.length; i++) {
      const d = entries[i];
      const fn = d.name;
      if (fn.charCodeAt(0) === 46) continue;
      if (d.isDirectory()) {
        subdirs.push(d);
        continue;
      }
      const len = fn.length;
      if (len <= 4 || fn.charCodeAt(len - 4) !== 46) continue;
      const extRaw = fn.slice(len - 3);
      const isWav = extRaw === "wav" || extRaw === "WAV" || extRaw.toLowerCase() === "wav";
      const isOgg =
        !isWav && (extRaw === "ogg" || extRaw === "OGG" || extRaw.toLowerCase() === "ogg");
      if (!isWav && !isOgg) continue;
      if (
        len > 9 &&
        fn.charCodeAt(len - 9) === 46 &&
        fn.slice(len - 8, len - 4).toLowerCase() === "part"
      ) {
        continue;
      }
      const name = fn.slice(0, len - 4);
      if (!NAME.test(name)) continue;
      if (d.isSymbolicLink() || !d.isFile()) {
        let ok = false;
        try {
          const real = realpathSync(dirInfo.prefix + fn);
          ok = inside(realBound, real) && statSync(real).isFile();
        } catch {
          ok = false;
        }
        if (!ok) continue;
      }
      const prev = out.get(name);
      if (isOgg && prev && prev.dir.vaultDir === vaultDir && prev.isWav) continue;
      out.set(name, { dir: dirInfo, fn, isWav });
    }
    if (subdirs.length > 1) subdirs.sort((a, b) => a.name.localeCompare(b.name));
    for (let i = 0; i < subdirs.length; i++) {
      const sd = subdirs[i];
      const full = dirInfo.prefix + sd.name;
      let real;
      if (sd.isSymbolicLink()) {
        try {
          real = realpathSync(full);
          if (!inside(realBound, real) || visited.has(real)) continue;
          visited.add(real);
        } catch {
          continue;
        }
      } else {
        real = join(realDir, sd.name);
        visited.add(real);
      }
      visit(full, real, [...parts, sd.name]);
    }
  };
  visit(root, realBound, []);
  return out;
};

const materializeVaultEntry = (hit) =>
  hit
    ? {
        file: hit.dir.prefix + hit.fn,
        kind: hit.dir.kind,
        category: hit.dir.category,
        audioAssetKind: undefined,
        fromVault: true,
        vaultDir: hit.dir.vaultDir,
      }
    : null;

const findRepoVaultRoot = (project) => {
  for (let d = resolve(project), prev = ""; d !== prev; prev = d, d = dirname(d)) {
    if (existsSync(join(d, "vault.json"))) {
      try {
        return realpathSync(d);
      } catch {
        return d;
      }
    }
  }
  return null;
};

const validateStringVault = (project, rawVault) => {
  const absProj = resolve(project);
  const realProj = existsSync(absProj) ? realpathSync(absProj) : absProj;
  const repoRoot = findRepoVaultRoot(absProj);
  const dir = resolve(absProj, rawVault);
  let targetCheck = dir;
  if (existsSync(dir)) {
    if (lstatSync(dir).isSymbolicLink()) {
      throw new Error(`soundVault cannot be a symlink or junction: "${rawVault}"`);
    }
    targetCheck = realpathSync(dir);
  }
  const inProj = inside(absProj, dir) || inside(realProj, targetCheck);
  const inRepo = repoRoot ? inside(repoRoot, targetCheck) : false;
  if (!inProj && !inRepo) {
    throw new Error(`soundVault escapes allowed project/vault root: "${rawVault}"`);
  }
  return dir;
};

export const findVaults = (project, conf) => {
  if (conf.soundVault === false) return [];
  if (typeof conf.soundVault === "string") {
    const dir = validateStringVault(project, conf.soundVault);
    return existsSync(dir) ? [dir] : [];
  }
  for (let d = resolve(project), prev = ""; d !== prev; prev = d, d = dirname(d)) {
    const vf = join(d, "vault.json");
    if (existsSync(vf)) {
      const vcfg = readJsonCached(vf);
      for (const key of ["root", "externalRoot"])
        if (vcfg[key] != null && typeof vcfg[key] !== "string")
          throw new Error(`${vf}: "${key}" must be a folder path`);
      const vroot = resolve(
        d,
        (relative(ROOT, d) === "" ? process.env.MC_VAULT_ROOT : undefined) ?? vcfg.root ?? "vault",
      );
      const mcLocal = join(vroot, "mc-sound");
      const mcDir = existsSync(mcLocal) ? mcLocal : null;
      const sndDir = existsSync(join(vroot, "sound")) ? join(vroot, "sound") : null;
      return [mcDir, sndDir].filter(Boolean);
    }
  }
  return [];
};

const safeLocalFile = (realProject, candidate) => {
  if (!realProject || !candidate) return null;
  try {
    if (lstatSync(candidate).isSymbolicLink()) return null;
    const real = realpathSync(candidate);
    if (!inside(realProject, real) || !statSync(real).isFile()) return null;
    return candidate;
  } catch {
    return null;
  }
};

const treeStamp = (root, maxDepth = 2, includeFiles = false) => {
  if (!root) return "-";
  const rootSt = lstatSync(root, { throwIfNoEntry: false });
  if (!rootSt) return "-";
  const out = [];
  const visit = (dir, depth, st) => {
    try {
      const curSt = st ?? lstatSync(dir);
      if (curSt.isSymbolicLink() || !curSt.isDirectory()) {
        out.push(`L:${dir}`);
        return;
      }
      out.push(`D:${Math.round(curSt.mtimeMs)}`);
      if (depth >= maxDepth) return;
      for (const d of readdirSync(dir, { withFileTypes: true })) {
        if (d.name.startsWith(".")) continue;
        const full = join(dir, d.name);
        if (d.isDirectory()) visit(full, depth + 1, null);
        else if (includeFiles && /\.(?:wav|ogg|json)$/i.test(d.name)) {
          try {
            const fst = lstatSync(full);
            out.push(
              `${d.name}:${fst.isSymbolicLink() ? "S" : Math.round(fst.mtimeMs)}:${fst.size}`,
            );
          } catch {
            out.push(`${d.name}:X`);
          }
        }
      }
    } catch {
      out.push("E");
    }
  };
  visit(root, 0, rootSt);
  return out.join(";");
};

export const walkAudio = (root, vaultDir, realBound, parts = [], out = new Map()) => {
  if (!root || !realBound || !existsSync(root)) return out;
  if (parts.length === 0 && !vaultDir) {
    try {
      if (lstatSync(root).isSymbolicLink() || !inside(realBound, realpathSync(root))) return out;
    } catch {
      return out;
    }
  }
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  } catch {
    return out;
  }
  for (const d of entries) {
    if (d.name.startsWith(".") || /\.part\.(?:wav|ogg)$/i.test(d.name)) continue;
    if (!vaultDir && d.isSymbolicLink()) continue;
    const full = join(root, d.name);
    if (d.isDirectory()) {
      if (d.isSymbolicLink()) {
        try {
          if (!inside(realBound, realpathSync(full))) continue;
        } catch {
          continue;
        }
      }
      walkAudio(full, vaultDir, realBound, [...parts, d.name], out);
    } else if (/\.(?:wav|ogg)$/i.test(d.name)) {
      if (!d.isSymbolicLink() && d.isFile()) {
      } else if (!vaultDir) {
        continue;
      } else {
        let ok = false;
        try {
          const real = realpathSync(full);
          ok = inside(realBound, real) && statSync(real).isFile();
        } catch {
          ok = false;
        }
        if (!ok) continue;
      }
      const ext = extname(d.name);
      const name = d.name.slice(0, -ext.length);
      if (!NAME.test(name)) continue;
      const previous = out.get(name);
      if (
        ext.toLowerCase() === ".ogg" &&
        previous?.vaultDir === vaultDir &&
        previous?.file.toLowerCase().endsWith(".wav")
      )
        continue;
      const [folder, group, asset] = parts;
      const audioAssetKind =
        !vaultDir &&
        parts.length === 3 &&
        group === "imported" &&
        asset === name &&
        ["voice", "sfx", "bgm"].includes(folder)
          ? folder
          : undefined;
      const kind = audioAssetKind === "voice" ? "sfx"
        : ["bgm", "sfx", "mc"].includes(folder) ? folder : undefined;
      const category = audioAssetKind === "voice" ? "voice"
        : audioAssetKind ? "imported" : (kind ? parts.slice(1) : parts).join("/") || undefined;
      out.set(name, {
        file: full,
        kind,
        category,
        audioAssetKind,
        fromVault: !!vaultDir,
        vaultDir,
      });
    }
  }
  return out;
};

export const openSound = (project, conf = {}) => {
  if (!conf.soundTimeline || !conf.sfx) return null;
  const DIR = assertInsideDir(project, conf.sfx, "SFX folder");
  if (typeof conf.soundVault === "string") validateStringVault(project, conf.soundVault);
  let vaultsListCache = null;
  const currentVaults = () => {
    const now = Date.now();
    if (
      vaultsListCache &&
      vaultsListCache.list.length > 0 &&
      now - vaultsListCache.at < VAULT_STAMP_TTL_MS
    ) {
      return vaultsListCache.list;
    }
    const list = findVaults(project, conf);
    vaultsListCache = { at: now, list };
    return list;
  };
  const timeline = openTimelineFile(project, conf.soundTimeline, SoundTimeline);
  const ROLES = ["riser", "whoosh", "impact", "downlifter"];
  const ORIGINS = ["real", "synth", "unknown"];
  const KINDS = ["bgm", "sfx", "mc"];

  const infos = new Map();
  const peaksCache = new Map();
  const inFlightPeaks = new Map();
  const vaultDbSynced = new Map();
  const PEAKS_CACHE_FILE = assertInsideDir(project, ".studio/peaks-cache.json", "Peaks cache");
  let diskPeaks = null;
  let diskPeaksDirty = false;
  let diskPeaksSaving = null;
  let activePeakDecodes = 0;
  const peakDecodeQueue = [];
  let localCache = null;
  let localCheckedAt = 0;
  let localDirty = false;
  let localWatcher = null;
  let realProjectCache = null;
  let vaultCache = null;
  let vaultIndexCache = null;
  let usedLibCache = null;

  const ensureLocalWatcher = () => {
    if (localWatcher || !existsSync(DIR)) return;
    try {
      const watcher = fsWatch(DIR, { recursive: true }, () => {
        localDirty = true;
      });
      watcher.unref?.();
      watcher.on("error", () => {
        try {
          watcher.close();
        } catch {}
        if (localWatcher === watcher) localWatcher = null;
        localDirty = true;
      });
      localWatcher = watcher;
    } catch {}
  };

  const runPeakDecode = (fn) =>
    new Promise((resolveDecode, rejectDecode) => {
      const start = () => {
        activePeakDecodes++;
        Promise.resolve()
          .then(fn)
          .then(resolveDecode, rejectDecode)
          .finally(() => {
            activePeakDecodes--;
            const next = peakDecodeQueue.shift();
            if (next) next();
          });
      };
      if (activePeakDecodes < MAX_PEAK_DECODE_CONCURRENCY) start();
      else peakDecodeQueue.push(start);
    });

  const ensureDiskPeaks = () => {
    if (diskPeaks) return diskPeaks;
    diskPeaks = new Map();
    if (!existsSync(PEAKS_CACHE_FILE)) return diskPeaks;
    try {
      const parsed = JSON.parse(readFileSync(PEAKS_CACHE_FILE, "utf8").replace(/^\uFEFF/, ""));
      const entries = parsed?.version === 1 && parsed.entries && typeof parsed.entries === "object"
        ? parsed.entries
        : null;
      if (entries) {
        for (const [k, v] of Object.entries(entries)) {
          if (
            v &&
            typeof v.file === "string" &&
            Number.isFinite(v.size) &&
            Number.isFinite(v.mtimeMs) &&
            Number.isFinite(v.step) &&
            Array.isArray(v.peaks)
          ) {
            diskPeaks.set(k, v);
          }
        }
      }
    } catch {}
    return diskPeaks;
  };

  const getDiskPeak = (name, file, size, mtimeMs) => {
    const cache = ensureDiskPeaks();
    const hit = cache.get(name);
    if (!hit) return null;
    const relFile = relative(project, file);
    if (hit.file !== relFile || hit.size !== size || hit.mtimeMs !== mtimeMs) return null;
    return { step: hit.step, peaks: hit.peaks };
  };

  const setDiskPeak = (name, file, size, mtimeMs, data) => {
    if (!data) return;
    const cache = ensureDiskPeaks();
    if (cache.size >= MAX_DISK_PEAKS_ENTRIES && !cache.has(name)) {
      cache.delete(cache.keys().next().value);
    }
    cache.set(name, {
      file: relative(project, file),
      size,
      mtimeMs,
      step: data.step,
      peaks: data.peaks,
    });
    diskPeaksDirty = true;
  };

  const serializeDiskPeaks = () =>
    JSON.stringify({ version: 1, entries: Object.fromEntries(ensureDiskPeaks()) });

  const tmpPeaksPath = () =>
    `${PEAKS_CACHE_FILE}.${process.pid}.${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`;

  const saveDiskPeaksSync = () => {
    if (!diskPeaksDirty) return;
    diskPeaksDirty = false;
    const tmp = tmpPeaksPath();
    try {
      mkdirSync(dirname(PEAKS_CACHE_FILE), { recursive: true });
      writeFileSync(tmp, serializeDiskPeaks(), "utf8");
      renameSync(tmp, PEAKS_CACHE_FILE);
    } catch {
      try {
        unlinkSync(tmp);
      } catch {}
    }
  };

  const saveDiskPeaksAsync = async () => {
    while (diskPeaksSaving) {
      await diskPeaksSaving;
      if (!diskPeaksDirty) return;
    }
    if (!diskPeaksDirty) return;
    const job = (async () => {
      while (diskPeaksDirty) {
        diskPeaksDirty = false;
        const payload = serializeDiskPeaks();
        const tmp = tmpPeaksPath();
        try {
          await mkdir(dirname(PEAKS_CACHE_FILE), { recursive: true });
          await writeFile(tmp, payload, "utf8");
          await rename(tmp, PEAKS_CACHE_FILE);
        } catch {
          try {
            await unlink(tmp);
          } catch {}
        }
      }
    })();
    diskPeaksSaving = job;
    try {
      await job;
    } finally {
      if (diskPeaksSaving === job) diskPeaksSaving = null;
    }
  };

  const statStamp = (p) => {
    if (!p) return "-";
    const st = statSync(p, { throwIfNoEntry: false });
    return st ? `${Math.round(st.mtimeMs)}` : "-";
  };

  const getRealProject = () => {
    const st = statStamp(project);
    if (realProjectCache && realProjectCache.stamp === st) return realProjectCache.real;
    let real = null;
    try {
      real = st !== "-" ? realpathSync(project) : null;
    } catch {
      real = null;
    }
    realProjectCache = { stamp: st, real };
    return real;
  };
  const vaultStamp = (vaults) =>
    vaults
      .map(
        (v) =>
          `${v}:${treeStamp(v, 2, false)}:${statStamp(join(v, "SOURCES.json"))}:${statStamp(join(v, "PEAKS.json"))}`,
      )
      .join("|");

  const getVaultIndex = (force = false) => {
    const now = Date.now();
    const vaults = currentVaults();
    const vaultsKey = vaults.join("|");
    if (
      !force &&
      vaultIndexCache &&
      vaultIndexCache.vaults.length > 0 &&
      vaultIndexCache.vaultsKey === vaultsKey &&
      now - vaultIndexCache.checkedAt < VAULT_STAMP_TTL_MS
    ) {
      return vaultIndexCache;
    }
    const stamp = vaultStamp(vaults);
    if (
      !force &&
      vaultIndexCache &&
      vaultIndexCache.stamp === stamp &&
      vaultIndexCache.vaultsKey === vaultsKey
    ) {
      vaultIndexCache.checkedAt = now;
      return vaultIndexCache;
    }
    const entries = new Map();
    const scanned = [];
    for (const v of vaults) {
      let realV = null;
      try {
        realV = existsSync(v) ? realpathSync(v) : null;
      } catch {
        realV = null;
      }
      if (!realV) continue;
      walkVaultFast(v, v, realV, entries);
      scanned.push({ vaultDir: v, realV });
    }
    vaultIndexCache = { stamp, vaultsKey, checkedAt: now, vaults: scanned, entries };
    return vaultIndexCache;
  };

  const rowToVaultEntry = (vaultDir, row) => ({
    file: join(vaultDir, row.rel),
    kind: row.kind ?? undefined,
    category: row.category ?? undefined,
    audioAssetKind: undefined,
    fromVault: true,
    vaultDir,
  });

  const resolveVaultDirect = (name) => {
    const vaults = currentVaults();
    for (let vi = vaults.length - 1; vi >= 0; vi--) {
      const vaultDir = vaults[vi];
      const res = withVaultDb(project, vaultDir, { syncFiles: true }, vaultDbSynced, (db) => {
        const stmt = db.prepare("SELECT rel, kind, category FROM files WHERE name = ?");
        try {
          const row = stmt.get(name);
          return row ? rowToVaultEntry(vaultDir, row) : null;
        } finally {
          stmt.finalize();
        }
      });
      if (res.ok) {
        if (res.value) return res.value;
        continue;
      }
      return materializeVaultEntry(getVaultIndex(false).entries.get(name));
    }
    return null;
  };

  const readFallbackPeaks = (vaultDir) => {
    const p = join(vaultDir, "PEAKS.json");
    if (!existsSync(p)) return {};
    try {
      if (statSync(p).size < SMALL_PEAKS_JSON_BYTES) return readJsonCached(p);
    } catch {}
    return readJsonObject(p);
  };

  const queryVaultPeak = (vaultDir, name) => {
    const res = withVaultDb(project, vaultDir, { syncPeaks: true }, vaultDbSynced, (db) => {
      const stmt = db.prepare("SELECT step, peaks FROM peaks WHERE name = ?");
      try {
        const row = stmt.get(name);
        if (!row?.peaks) return null;
        const parsed = JSON.parse(row.peaks);
        return Array.isArray(parsed) ? { step: row.step ?? PEAK_STEP, peaks: parsed } : null;
      } finally {
        stmt.finalize();
      }
    });
    if (res.ok) return res.value;
    const pre = readFallbackPeaks(vaultDir)?.[name];
    return pre && Array.isArray(pre.peaks) ? { step: pre.step ?? PEAK_STEP, peaks: pre.peaks } : null;
  };

  const queryVaultPeakSeconds = (vaultDir, name) => {
    const res = withVaultDb(project, vaultDir, { syncPeaks: true }, vaultDbSynced, (db) => {
      const stmt = db.prepare("SELECT seconds FROM peak_seconds WHERE name = ?");
      try {
        const row = stmt.get(name);
        return typeof row?.seconds === "number" && Number.isFinite(row.seconds) && row.seconds > 0
          ? row.seconds
          : undefined;
      } finally {
        stmt.finalize();
      }
    });
    if (res.ok) return res.value;
    const sec = readFallbackPeaks(vaultDir)?.[name]?.seconds;
    return typeof sec === "number" && Number.isFinite(sec) && sec > 0 ? sec : undefined;
  };

  const queryVaultPeaksBatch = (vaultDir, names) => {
    const found = new Map();
    if (!names.length) return found;
    const res = withVaultDb(project, vaultDir, { syncPeaks: true }, vaultDbSynced, (db) =>
      withReadTx(db, () => {
        const stmt = db.prepare(
          "SELECT name, step, peaks FROM peaks WHERE name IN (SELECT value FROM json_each(?))",
        );
        try {
          for (const row of stmt.all(JSON.stringify(names))) {
            if (!row?.peaks) continue;
            try {
              const parsed = JSON.parse(row.peaks);
              if (Array.isArray(parsed)) {
                found.set(row.name, { step: row.step ?? PEAK_STEP, peaks: parsed });
              }
            } catch {}
          }
        } finally {
          stmt.finalize();
        }
      }),
    );
    if (res.ok) return found;
    const fallback = readFallbackPeaks(vaultDir);
    for (const name of names) {
      const pre = fallback?.[name];
      if (pre && Array.isArray(pre.peaks)) {
        found.set(name, { step: pre.step ?? PEAK_STEP, peaks: pre.peaks });
      }
    }
    return found;
  };

  const saveVaultDurations = (pendingByVault) => {
    for (const [vaultDir, rows] of pendingByVault) {
      if (!rows.length) continue;
      withVaultDb(project, vaultDir, { writable: true }, vaultDbSynced, (db) => {
        db.exec("BEGIN IMMEDIATE");
        const ins = db.prepare(
          "INSERT OR REPLACE INTO durations (rel, size, mtime, seconds) VALUES (?, ?, ?, ?)",
        );
        try {
          for (const r of rows) ins.run(r.rel, r.size, r.mtime, r.seconds);
          db.exec("COMMIT");
        } catch (err) {
          try {
            db.exec("ROLLBACK");
          } catch {}
          throw err;
        } finally {
          ins.finalize();
        }
      });
    }
  };

  const info = (name, file) => {
    const resolved = file ?? fileOf(name);
    if (!resolved) return null;
    try {
      const { mtimeMs, size } = statSync(resolved),
        have = infos.get(resolved);
      if (have?.mtimeMs === mtimeMs && have?.size === size) return have;
      const fresh = { mtimeMs, size, wav: probeAudio(resolved) };
      if (infos.size >= 2048 && !infos.has(resolved)) {
        infos.delete(infos.keys().next().value);
      }
      infos.set(resolved, fresh);
      return fresh;
    } catch {
      return null;
    }
  };

  const buildItem = (name, entry, vaultSrc, filmSrc, vaultSecLookup, vaultDurLookup, pendingDurs) => {
    let modified;
    let seconds;
    if (entry?.fromVault && entry.vaultDir) {
      if (
        typeof vaultSrc?.seconds === "number" &&
        Number.isFinite(vaultSrc.seconds) &&
        vaultSrc.seconds > 0
      ) {
        seconds = vaultSrc.seconds;
      } else {
        const peakSec = vaultSecLookup
          ? vaultSecLookup.get(name)
          : queryVaultPeakSeconds(entry.vaultDir, name);
        if (typeof peakSec === "number" && Number.isFinite(peakSec) && peakSec > 0) {
          seconds = peakSec;
        }
      }
      if (!(Number.isFinite(seconds) && seconds > 0) && vaultDurLookup && entry.file) {
        const rel = relative(entry.vaultDir, entry.file);
        const cached = vaultDurLookup.get(rel);
        if (cached) {
          try {
            const st = statSync(entry.file);
            if (cached.size === st.size && cached.mtime === st.mtimeMs) {
              seconds = cached.seconds;
              modified = st.mtimeMs;
            }
          } catch {
            return null;
          }
        }
      }
    }
    if (!(Number.isFinite(seconds) && seconds > 0)) {
      const file = entry?.file ?? fileOf(name);
      const meta = info(name, file);
      if (!meta) return null;
      seconds = meta.wav?.seconds ?? 0;
      modified = meta.mtimeMs;
      if (entry?.fromVault && entry.vaultDir && file && meta.wav && pendingDurs) {
        let bucket = pendingDurs.get(entry.vaultDir);
        if (!bucket) {
          bucket = [];
          pendingDurs.set(entry.vaultDir, bucket);
        }
        bucket.push({
          rel: relative(entry.vaultDir, file),
          size: meta.size,
          mtime: meta.mtimeMs,
          seconds,
        });
      }
    }
    const s = filmSrc ? { ...vaultSrc, ...filmSrc } : (vaultSrc ?? {});
    const kind = KINDS.includes(s.kind) ? s.kind : entry?.kind;
    const category = (typeof s.category === "string" && s.category) || entry?.category;
    const asset = entry?.audioAssetKind
      ? readJsonCached(safeLocalFile(getRealProject(), join(dirname(entry.file), ".asset.json")))
      : null;
    const importedAt = entry?.audioAssetKind
      ? Number.isFinite(asset?.importedAt) && asset.importedAt > 0
        ? asset.importedAt
        : modified
      : undefined;
    const source = entry?.fromVault
      ? (s.source ?? "vault")
      : (filmSrc?.source ?? (asset ? "film" : undefined));
    const family = typeof s.family === "string" && s.family ? s.family : undefined;
    const variant = Number.isInteger(s.variant) && s.variant > 0 ? s.variant : undefined;
    const url = typeof s.url === "string" && /^https?:\/\//i.test(s.url) ? s.url : undefined;
    return {
      name,
      seconds: +seconds.toFixed(3),
      title: s.title ?? (typeof asset?.title === "string" ? asset.title : undefined),
      license: s.license,
      url,
      for: s.for,
      kind,
      role: ROLES.includes(s.role) ? s.role : undefined,
      ...(ORIGINS.includes(s.origin) && { origin: s.origin }),
      ...(category && { category }),
      ...(source && { source }),
      ...(family && { family }),
      ...(variant !== undefined && { variant }),
      ...(s.contentId === true && { contentId: true }),
      ...(entry?.audioAssetKind && { audioAssetKind: entry.audioAssetKind }),
      ...(importedAt !== undefined && { importedAt }),
    };
  };

  const ensureVault = (force = false) => {
    const idx = getVaultIndex(force);
    if (
      !force &&
      vaultCache &&
      vaultCache.stamp === idx.stamp &&
      vaultCache.vaultsKey === idx.vaultsKey
    ) {
      vaultCache.checkedAt = idx.checkedAt;
      return vaultCache;
    }
    const entries = new Map();
    for (const [name, hit] of idx.entries) entries.set(name, materializeVaultEntry(hit));
    const sources = {};
    const peakSecsByVault = new Map();
    const dursByVault = new Map();
    for (const { vaultDir } of idx.vaults) {
      const peakSecMap = new Map();
      const durMap = new Map();
      const res = withVaultDb(
        project,
        vaultDir,
        { syncPeaks: true, syncSources: true },
        vaultDbSynced,
        (db) => {
          const srcStmt = db.prepare("SELECT name, json FROM sources");
          try {
            for (const row of srcStmt.all()) {
              try {
                sources[row.name] = JSON.parse(row.json);
              } catch {}
            }
          } finally {
            srcStmt.finalize();
          }
          const secStmt = db.prepare("SELECT name, seconds FROM peak_seconds");
          try {
            for (const row of secStmt.all()) peakSecMap.set(row.name, row.seconds);
          } finally {
            secStmt.finalize();
          }
          const durStmt = db.prepare("SELECT rel, size, mtime, seconds FROM durations");
          try {
            for (const row of durStmt.all()) {
              durMap.set(row.rel, { size: row.size, mtime: row.mtime, seconds: row.seconds });
            }
          } finally {
            durStmt.finalize();
          }
        },
      );
      if (!res.ok) {
        Object.assign(sources, readJsonObject(join(vaultDir, "SOURCES.json")));
        const fallbackPeaks = readFallbackPeaks(vaultDir);
        for (const [k, v] of Object.entries(fallbackPeaks)) {
          if (typeof v?.seconds === "number" && Number.isFinite(v.seconds) && v.seconds > 0) {
            peakSecMap.set(k, v.seconds);
          }
        }
      }
      peakSecsByVault.set(vaultDir, peakSecMap);
      dursByVault.set(vaultDir, durMap);
    }
    const pendingDurs = new Map();
    const items = [...entries.keys()]
      .filter((n) => NAME.test(n))
      .sort((a, b) => a.localeCompare(b))
      .flatMap((n) => {
        const e = entries.get(n);
        const item = buildItem(
          n,
          e,
          sources[n],
          undefined,
          peakSecsByVault.get(e?.vaultDir),
          dursByVault.get(e?.vaultDir),
          pendingDurs,
        );
        return item ? [item] : [];
      });
    if (pendingDurs.size > 0) saveVaultDurations(pendingDurs);
    vaultCache = {
      stamp: idx.stamp,
      vaultsKey: idx.vaultsKey,
      checkedAt: idx.checkedAt,
      entries,
      sources,
      items,
    };
    return vaultCache;
  };

  const scanLocal = () => {
    const now = Date.now();
    if (localWatcher && !localDirty && localCache && now - localCheckedAt < VAULT_STAMP_TTL_MS) {
      return localCache.entries;
    }
    ensureLocalWatcher();
    const stamp = treeStamp(DIR, 4, true);
    localCheckedAt = now;
    localDirty = false;
    if (!localCache || localCache.stamp !== stamp) {
      localCache = {
        stamp,
        entries: walkAudio(DIR, null, getRealProject(), [], new Map()),
      };
    }
    return localCache.entries;
  };

  function resolveSound(name, opts) {
    if (!NAME.test(name)) return null;
    const realProj = opts?.realProj !== undefined ? opts.realProj : getRealProject();
    if (Object.hasOwn(conf.soundSources ?? {}, name)) {
      const f = safeLocalFile(realProj, join(project, conf.soundSources[name]));
      return f ? { file: f, entry: null } : null;
    }
    const locals = opts?.locals ?? scanLocal();
    const localEntry = locals.get(name);
    if (localEntry) {
      for (const ext of [".wav", ".ogg"]) {
        const direct = safeLocalFile(realProj, join(DIR, `${name}${ext}`));
        if (direct) return { file: direct, entry: null };
      }
      if (localEntry.file && safeLocalFile(realProj, localEntry.file)) {
        return { file: localEntry.file, entry: localEntry };
      }
    }
    let vaultEntry;
    if (opts?.vaultEntries) {
      vaultEntry = opts.vaultEntries.get(name);
    } else if (opts?.vaultIndex) {
      vaultEntry = materializeVaultEntry(opts.vaultIndex.entries.get(name));
    } else if (vaultCache && vaultCache.entries.size > 0) {
      vaultEntry = ensureVault(false).entries.get(name);
    } else {
      vaultEntry = resolveVaultDirect(name);
    }
    if (vaultEntry?.file && (opts?.trustVault || existsSync(vaultEntry.file))) {
      return { file: vaultEntry.file, entry: vaultEntry };
    }
    if (name === "narration") {
      const f = safeLocalFile(realProj, join(project, "assets/public/agent/full_voice.wav"));
      return f ? { file: f, entry: null } : null;
    }
    return null;
  }

  function fileOf(name) {
    return resolveSound(name)?.file ?? null;
  }

  let libCache = null;
  const library = () => {
    const now = Date.now();
    const vc = ensureVault(false);
    const locals = scanLocal();
    const srcStamp = Object.entries(conf.soundSources ?? {})
      .map(([k, rel]) => `${k}:${statStamp(join(project, rel))}`)
      .join(",");
    const defaultNarrFile = join(project, "assets/public/agent/full_voice.wav");
    const narrStamp = statStamp(defaultNarrFile);
    const localStamp = localCache?.stamp ?? "-";
    if (
      libCache &&
      libCache.vcStamp === vc.stamp &&
      libCache.localStamp === localStamp &&
      libCache.srcStamp === srcStamp &&
      libCache.narrStamp === narrStamp &&
      ((localWatcher && !localDirty && now - libCache.checkedAt < VAULT_STAMP_TTL_MS) ||
        libCache.filmSourcesStamp === statStamp(libCache.filmSourcesPath))
    ) {
      return libCache.items;
    }
    const realProj = getRealProject();
    const rawSourcesPath = join(DIR, "SOURCES.json");
    const filmSourcesPath = safeLocalFile(realProj, rawSourcesPath);
    const filmSources = filmSourcesPath ? readJsonCached(filmSourcesPath) : {};
    const filmSourcesStamp = statStamp(filmSourcesPath);
    const libStamp = `${vc.stamp}|${localStamp}|${filmSourcesStamp}|${srcStamp}|${narrStamp}`;
    if (libCache?.stamp === libStamp) {
      libCache.checkedAt = now;
      return libCache.items;
    }

    const defaultNarration = safeLocalFile(realProj, defaultNarrFile) ? ["narration"] : [];
    const overrideSet = new Set([
      ...locals.keys(),
      ...Object.keys(conf.soundSources ?? {}),
      ...defaultNarration,
      ...Object.keys(filmSources).filter((n) => vc.entries.has(n)),
    ]);
    if (overrideSet.size === 0) {
      libCache = {
        stamp: libStamp,
        vcStamp: vc.stamp,
        localStamp,
        srcStamp,
        narrStamp,
        filmSourcesPath,
        filmSourcesStamp,
        checkedAt: now,
        items: vc.items,
      };
      return vc.items;
    }

    const localItems = [...overrideSet]
      .filter((n) => NAME.test(n) && (locals.has(n) || vc.entries.has(n) || fileOf(n)))
      .sort((a, b) => a.localeCompare(b))
      .flatMap((name) => {
        const resolved = resolveSound(name, { locals, realProj, vaultEntries: vc.entries });
        if (!resolved) return [];
        const entry = resolved.entry ?? { file: resolved.file };
        const item = buildItem(name, entry, vc.sources[name], filmSources[name]);
        return item ? [item] : [];
      });

    const base = vc.items.filter((x) => !overrideSet.has(x.name));
    if (localItems.length === 0) {
      libCache = {
        stamp: libStamp,
        vcStamp: vc.stamp,
        localStamp,
        srcStamp,
        narrStamp,
        filmSourcesPath,
        filmSourcesStamp,
        checkedAt: now,
        items: base,
      };
      return base;
    }
    const merged = [];
    let cursor = 0;
    for (const loc of localItems) {
      let lo = cursor,
        hi = base.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (base[mid].name.localeCompare(loc.name) < 0) lo = mid + 1;
        else hi = mid;
      }
      if (lo > cursor) merged.push(...base.slice(cursor, lo));
      merged.push(loc);
      cursor = lo;
    }
    if (cursor < base.length) merged.push(...base.slice(cursor));
    libCache = {
      stamp: libStamp,
      vcStamp: vc.stamp,
      localStamp,
      srcStamp,
      narrStamp,
      filmSourcesPath,
      filmSourcesStamp,
      checkedAt: now,
      items: merged,
    };
    return merged;
  };

  const collectReferencedNames = (data) => {
    const names = new Set();
    if (data?.narration) names.add(data.narration);
    for (const list of [data?.beds, data?.sfx]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (item?.name) names.add(item.name);
        if (item?.beatSource) names.add(item.beatSource);
        if (Array.isArray(item?.try)) for (const alt of item.try) names.add(alt);
      }
    }
    return names;
  };

  const filterUsedItems = (refNames, lib) => {
    const families = new Set();
    for (const item of lib) {
      if (refNames.has(item.name) && item.family) families.add(item.family);
    }
    return lib.filter(
      (item) =>
        refNames.has(item.name) ||
        (item.family && families.has(item.family)) ||
        !item.source ||
        item.source === "film" ||
        Boolean(item.role),
    );
  };

  const usedLibrary = (data) => {
    const now = Date.now();
    const refNames = collectReferencedNames(data);
    const refKey = [...refNames].sort((a, b) => a.localeCompare(b)).join(",");
    if (vaultCache && vaultCache.entries.size > 0) {
      const full = library();
      const stamp = `full|${libCache?.stamp ?? "-"}|${refKey}`;
      if (usedLibCache?.stamp === stamp) return usedLibCache.items;
      const items = filterUsedItems(refNames, full);
      usedLibCache = { stamp, checkedAt: now, fastKey: null, items };
      return items;
    }
    const locals = scanLocal();
    const realProj = getRealProject();
    const filmSourcesPath = safeLocalFile(realProj, join(DIR, "SOURCES.json"));
    const filmSources = filmSourcesPath ? readJsonCached(filmSourcesPath) : {};
    const srcStamp = Object.entries(conf.soundSources ?? {})
      .map(([k, rel]) => `${k}:${statStamp(join(project, rel))}`)
      .join(",");
    const defaultNarrFile = join(project, "assets/public/agent/full_voice.wav");
    const vaults = currentVaults();
    const fastKey = `${vaults.join("|")}|${localCache?.stamp ?? "-"}|${statStamp(filmSourcesPath)}|${srcStamp}|${statStamp(defaultNarrFile)}|${refKey}`;
    if (
      usedLibCache &&
      usedLibCache.fastKey === fastKey &&
      now - (usedLibCache.checkedAt ?? 0) < VAULT_STAMP_TTL_MS
    ) {
      return usedLibCache.items;
    }
    const vaultStampParts = [];
    const fallbackVaults = [];
    const vaultSources = {};
    const families = new Set();
    for (const name of refNames) {
      const fam = filmSources[name]?.family;
      if (typeof fam === "string" && fam) families.add(fam);
    }

    const defaultNarration = safeLocalFile(realProj, defaultNarrFile) ? ["narration"] : [];
    const baseCandidates = new Set([
      ...refNames,
      ...locals.keys(),
      ...Object.keys(conf.soundSources ?? {}),
      ...defaultNarration,
      ...Object.keys(filmSources),
    ]);

    const perVaultData = [];
    const vaultEntries = new Map();
    const vaultEntryRank = new Map();
    const setVaultEntryRanked = (name, entry, rank) => {
      if (!vaultEntryRank.has(name) || rank >= vaultEntryRank.get(name)) {
        vaultEntries.set(name, entry);
        vaultEntryRank.set(name, rank);
      }
    };
    const peakSecsByVault = new Map();
    const dursByVault = new Map();
    for (let vaultRank = 0; vaultRank < vaults.length; vaultRank++) {
      const vaultDir = vaults[vaultRank];
      let dbPath = null;
      try {
        dbPath = vaultCacheDbPath(project, vaultDir);
      } catch {
        dbPath = null;
      }
      const peakSecMap = new Map();
      const durMap = new Map();
      const queriedFamilies = new Set();
      const queriedNames = new Set();
      const res = withVaultDb(
        project,
        vaultDir,
        { syncSources: true, syncPeaks: true, syncFiles: true },
        vaultDbSynced,
        (db) =>
          withReadTx(db, () => {
            const localCandidates = new Set(baseCandidates);
            const roleStmt = db.prepare("SELECT name, json FROM sources WHERE role IS NOT NULL");
            try {
              for (const row of roleStmt.all()) {
                try {
                  vaultSources[row.name] = JSON.parse(row.json);
                  localCandidates.add(row.name);
                } catch {}
              }
            } finally {
              roleStmt.finalize();
            }
            const baseList = [...baseCandidates];
            if (baseList.length) {
              const byNameStmt = db.prepare(
                "SELECT name, json FROM sources WHERE name IN (SELECT value FROM json_each(?))",
              );
              try {
                for (const row of byNameStmt.all(JSON.stringify(baseList))) {
                  try {
                    const parsed = JSON.parse(row.json);
                    vaultSources[row.name] = parsed;
                    if (
                      refNames.has(row.name) &&
                      typeof parsed?.family === "string" &&
                      parsed.family
                    ) {
                      families.add(parsed.family);
                    }
                  } catch {}
                }
              } finally {
                byNameStmt.finalize();
              }
            }
            if (families.size > 0) {
              const famList = [...families];
              for (const fam of famList) queriedFamilies.add(fam);
              const famStmt = db.prepare(
                "SELECT name, json FROM sources WHERE family IN (SELECT value FROM json_each(?))",
              );
              try {
                for (const row of famStmt.all(JSON.stringify(famList))) {
                  try {
                    vaultSources[row.name] = JSON.parse(row.json);
                    localCandidates.add(row.name);
                  } catch {}
                }
              } finally {
                famStmt.finalize();
              }
            }
            const validCandidates = [];
            for (const name of localCandidates) {
              if (!NAME.test(name)) continue;
              queriedNames.add(name);
              validCandidates.push(name);
            }
            if (validCandidates.length) {
              const fileStmt = db.prepare(
                "SELECT f.name, f.rel, f.kind, f.category, p.seconds AS peakSec, d.size AS durSize, d.mtime AS durMtime, d.seconds AS durSec FROM files f LEFT JOIN peak_seconds p ON p.name = f.name LEFT JOIN durations d ON d.rel = f.rel WHERE f.name IN (SELECT value FROM json_each(?))",
              );
              try {
                for (const row of fileStmt.all(JSON.stringify(validCandidates))) {
                  setVaultEntryRanked(row.name, rowToVaultEntry(vaultDir, row), vaultRank);
                  const vSrc = vaultSources[row.name];
                  const hasSrcSec =
                    typeof vSrc?.seconds === "number" &&
                    Number.isFinite(vSrc.seconds) &&
                    vSrc.seconds > 0;
                  if (!hasSrcSec) {
                    if (
                      typeof row.peakSec === "number" &&
                      Number.isFinite(row.peakSec) &&
                      row.peakSec > 0
                    ) {
                      peakSecMap.set(row.name, row.peakSec);
                    } else if (row.durSec != null) {
                      durMap.set(row.rel, {
                        size: row.durSize,
                        mtime: row.durMtime,
                        seconds: row.durSec,
                      });
                    }
                  }
                }
              } finally {
                fileStmt.finalize();
              }
            }
          }),
      );
      peakSecsByVault.set(vaultDir, peakSecMap);
      dursByVault.set(vaultDir, durMap);
      if (res.ok && dbPath) {
        const memo = vaultDbSynced.get(dbPath);
        vaultStampParts.push(
          `${vaultDir}:${memo?.filesStamp ?? "-"}:${memo?.sourcesStamp ?? "-"}:${memo?.peaksStamp ?? "-"}`,
        );
        perVaultData.push({ vaultDir, ok: true, queriedFamilies, queriedNames });
      } else {
        fallbackVaults.push(vaultDir);
        perVaultData.push({ vaultDir, ok: false, queriedFamilies, queriedNames });
      }
    }

    let fallbackIndex = null;
    if (fallbackVaults.length > 0) {
      fallbackIndex = getVaultIndex(false);
      vaultStampParts.push(`fb:${fallbackIndex.stamp}`);
      for (const vaultDir of fallbackVaults) {
        Object.assign(vaultSources, readJsonObject(join(vaultDir, "SOURCES.json")));
      }
    }

    const stamp = `direct|${vaultStampParts.join("|")}|${fastKey}`;
    if (usedLibCache?.stamp === stamp) {
      usedLibCache.checkedAt = now;
      usedLibCache.fastKey = fastKey;
      return usedLibCache.items;
    }

    for (const name of refNames) {
      const fam = filmSources[name]?.family ?? vaultSources[name]?.family;
      if (typeof fam === "string" && fam) families.add(fam);
    }

    for (const { vaultDir, ok, queriedFamilies } of perVaultData) {
      if (!ok) continue;
      const missingFams = [...families].filter((f) => !queriedFamilies.has(f));
      if (!missingFams.length) continue;
      withVaultDb(project, vaultDir, { syncSources: true }, vaultDbSynced, (db) =>
        withReadTx(db, () => {
          const famStmt = db.prepare(
            "SELECT name, json FROM sources WHERE family IN (SELECT value FROM json_each(?))",
          );
          try {
            for (const row of famStmt.all(JSON.stringify(missingFams))) {
              try {
                vaultSources[row.name] = JSON.parse(row.json);
              } catch {}
            }
          } finally {
            famStmt.finalize();
          }
        }),
      );
    }

    const candidateSet = new Set(baseCandidates);
    for (const [name, src] of Object.entries(vaultSources)) {
      if (
        (typeof src?.family === "string" && families.has(src.family)) ||
        ROLES.includes(src?.role)
      ) {
        candidateSet.add(name);
      }
    }

    const sortedCandidates = [...candidateSet]
      .filter((n) => NAME.test(n))
      .sort((a, b) => a.localeCompare(b));

    for (let vaultRank = 0; vaultRank < perVaultData.length; vaultRank++) {
      const { vaultDir, ok, queriedNames } = perVaultData[vaultRank];
      const peakSecMap = peakSecsByVault.get(vaultDir);
      const durMap = dursByVault.get(vaultDir);
      const namesToLookup = ok
        ? sortedCandidates.filter((n) => !queriedNames.has(n))
        : sortedCandidates;
      if (!namesToLookup.length) continue;
      if (ok) {
        withVaultDb(project, vaultDir, { syncFiles: true, syncPeaks: true }, vaultDbSynced, (db) =>
          withReadTx(db, () => {
            const fileStmt = db.prepare(
              "SELECT f.name, f.rel, f.kind, f.category, p.seconds AS peakSec, d.size AS durSize, d.mtime AS durMtime, d.seconds AS durSec FROM files f LEFT JOIN peak_seconds p ON p.name = f.name LEFT JOIN durations d ON d.rel = f.rel WHERE f.name IN (SELECT value FROM json_each(?))",
            );
            try {
              for (const row of fileStmt.all(JSON.stringify(namesToLookup))) {
                setVaultEntryRanked(row.name, rowToVaultEntry(vaultDir, row), vaultRank);
                const vSrc = vaultSources[row.name];
                const hasSrcSec =
                  typeof vSrc?.seconds === "number" &&
                  Number.isFinite(vSrc.seconds) &&
                  vSrc.seconds > 0;
                if (!hasSrcSec) {
                  if (
                    typeof row.peakSec === "number" &&
                    Number.isFinite(row.peakSec) &&
                    row.peakSec > 0
                  ) {
                    peakSecMap.set(row.name, row.peakSec);
                  } else if (row.durSec != null) {
                    durMap.set(row.rel, {
                      size: row.durSize,
                      mtime: row.durMtime,
                      seconds: row.durSec,
                    });
                  }
                }
              }
            } finally {
              fileStmt.finalize();
            }
          }),
        );
      } else {
        const fallbackPeaks = readFallbackPeaks(vaultDir);
        for (const name of namesToLookup) {
          const hit = fallbackIndex.entries.get(name);
          if (hit && hit.dir.vaultDir === vaultDir) {
            setVaultEntryRanked(name, materializeVaultEntry(hit), vaultRank);
            const sec = fallbackPeaks?.[name]?.seconds;
            if (typeof sec === "number" && Number.isFinite(sec) && sec > 0) {
              peakSecMap.set(name, sec);
            }
          }
        }
      }
    }

    const pendingDurs = new Map();
    const built = sortedCandidates.flatMap((name) => {
      const resolved = resolveSound(name, {
        locals,
        realProj,
        vaultEntries,
        trustVault: true,
      });
      if (!resolved) return [];
      const entry = resolved.entry ?? { file: resolved.file };
      const item = buildItem(
        name,
        entry,
        vaultSources[name],
        filmSources[name],
        entry?.fromVault ? peakSecsByVault.get(entry.vaultDir) : undefined,
        entry?.fromVault ? dursByVault.get(entry.vaultDir) : undefined,
        pendingDurs,
      );
      return item ? [item] : [];
    });
    if (pendingDurs.size > 0) saveVaultDurations(pendingDurs);
    const items = filterUsedItems(refNames, built);
    usedLibCache = { stamp, checkedAt: now, fastKey, items };
    return items;
  };

  const storePeaks = (f, mtimeMs, size, data) => {
    if (!data) return null;
    if (peaksCache.size >= 256 && !peaksCache.has(f)) {
      peaksCache.delete(peaksCache.keys().next().value);
    }
    peaksCache.set(f, { mtimeMs, size, data });
    return data;
  };

  const precomputedVaultPeaks = (name, resolved) => {
    const { file: f, entry } = resolved;
    if (entry?.fromVault && entry.vaultDir && entry.file === f) {
      return queryVaultPeak(entry.vaultDir, name);
    }
    return null;
  };

  const peaks = (name) => {
    const resolved = resolveSound(name);
    if (!resolved) return null;
    const pre = precomputedVaultPeaks(name, resolved);
    if (pre) return pre;
    const f = resolved.file;
    const i = info(name, f);
    if (!i) return null;
    try {
      const hit = peaksCache.get(f);
      if (hit?.mtimeMs === i.mtimeMs && hit?.size === i.size) return hit.data;
      const diskHit = !resolved.entry?.fromVault ? getDiskPeak(name, f, i.size, i.mtimeMs) : null;
      if (diskHit) return storePeaks(f, i.mtimeMs, i.size, diskHit);
      const computed = storePeaks(f, i.mtimeMs, i.size, audioPeaks(f));
      if (computed && !resolved.entry?.fromVault) {
        setDiskPeak(name, f, i.size, i.mtimeMs, computed);
        saveDiskPeaksSync();
      }
      return computed;
    } catch {
      return null;
    }
  };

  const peaksAsync = async (name, opts) => {
    const resolved =
      opts?.resolved ??
      resolveSound(name, opts?.vaultEntries ? { vaultEntries: opts.vaultEntries } : undefined);
    if (!resolved) return null;
    if (!opts?.skipPrecomputed) {
      const pre = precomputedVaultPeaks(name, resolved);
      if (pre) return pre;
    }
    const f = resolved.file;
    const i = info(name, f);
    if (!i) return null;
    const hit = peaksCache.get(f);
    if (hit?.mtimeMs === i.mtimeMs && hit?.size === i.size) return hit.data;
    const diskHit = !resolved.entry?.fromVault ? getDiskPeak(name, f, i.size, i.mtimeMs) : null;
    if (diskHit) return storePeaks(f, i.mtimeMs, i.size, diskHit);
    const inflightKey = `${f}:${i.mtimeMs}:${i.size}`;
    let pending = inFlightPeaks.get(inflightKey);
    if (!pending) {
      pending = runPeakDecode(() => audioPeaksAsync(f))
        .then((data) => {
          const stored = storePeaks(f, i.mtimeMs, i.size, data);
          if (stored && !resolved.entry?.fromVault) {
            setDiskPeak(name, f, i.size, i.mtimeMs, stored);
          }
          return stored;
        })
        .catch(() => null)
        .finally(() => {
          inFlightPeaks.delete(inflightKey);
        });
      inFlightPeaks.set(inflightKey, pending);
    }
    const result = await pending;
    if (!opts?.deferDiskSave && diskPeaksDirty) await saveDiskPeaksAsync();
    return result;
  };

  const peaksBatchAsync = async (names) => {
    const unique = [
      ...new Set(
        Array.isArray(names) ? names.filter((n) => typeof n === "string" && n.length > 0) : [],
      ),
    ];
    const out = Object.create(null);
    if (unique.length === 0) return out;
    const locals = scanLocal();
    const realProj = getRealProject();
    const batchVaultEntries =
      vaultCache && vaultCache.entries.size > 0 ? ensureVault(false).entries : null;
    const resolvedMap = new Map();
    const vaultGroups = new Map();
    if (batchVaultEntries) {
      for (const name of unique) {
        const resolved = resolveSound(name, {
          locals,
          realProj,
          vaultEntries: batchVaultEntries,
          trustVault: true,
        });
        if (!resolved) {
          out[name] = null;
          continue;
        }
        resolvedMap.set(name, resolved);
        const { file: f, entry } = resolved;
        if (entry?.fromVault && entry.vaultDir && entry.file === f) {
          let group = vaultGroups.get(entry.vaultDir);
          if (!group) {
            group = [];
            vaultGroups.set(entry.vaultDir, group);
          }
          group.push(name);
        }
      }
      for (const [vaultDir, groupNames] of vaultGroups) {
        const hits = queryVaultPeaksBatch(vaultDir, groupNames);
        for (const name of groupNames) {
          if (hits.has(name)) {
            out[name] = hits.get(name);
            resolvedMap.delete(name);
          }
        }
      }
    } else {
      const needVault = [];
      for (const name of unique) {
        if (!NAME.test(name)) {
          out[name] = null;
          continue;
        }
        if (Object.hasOwn(conf.soundSources ?? {}, name)) {
          const f = safeLocalFile(realProj, join(project, conf.soundSources[name]));
          if (f) resolvedMap.set(name, { file: f, entry: null });
          else out[name] = null;
          continue;
        }
        const localEntry = locals.get(name);
        if (localEntry) {
          let direct = null;
          for (const ext of [".wav", ".ogg"]) {
            direct = safeLocalFile(realProj, join(DIR, `${name}${ext}`));
            if (direct) break;
          }
          if (direct) {
            resolvedMap.set(name, { file: direct, entry: null });
            continue;
          }
          if (localEntry.file && safeLocalFile(realProj, localEntry.file)) {
            resolvedMap.set(name, { file: localEntry.file, entry: localEntry });
            continue;
          }
        }
        needVault.push(name);
      }
      if (needVault.length > 0) {
        const vaults = currentVaults();
        const resolvedVault = new Map();
        const prePeaks = new Map();
        let usedFallbackIndex = null;
        for (const vaultDir of vaults) {
          const res = withVaultDb(
            project,
            vaultDir,
            { syncFiles: true, syncPeaks: true },
            vaultDbSynced,
            (db) =>
              withReadTx(db, () => {
                const stmt = db.prepare(
                  "SELECT f.rel, f.kind, f.category, p.step, p.peaks FROM files f LEFT JOIN peaks p ON p.name = f.name WHERE f.name = ?",
                );
                try {
                  for (const name of needVault) {
                    const row = stmt.get(name);
                    if (!row) continue;
                    resolvedVault.set(name, rowToVaultEntry(vaultDir, row));
                    if (row.peaks) {
                      try {
                        const parsed = JSON.parse(row.peaks);
                        if (Array.isArray(parsed)) {
                          prePeaks.set(name, { step: row.step ?? PEAK_STEP, peaks: parsed });
                        } else {
                          prePeaks.delete(name);
                        }
                      } catch {
                        prePeaks.delete(name);
                      }
                    } else {
                      prePeaks.delete(name);
                    }
                  }
                } finally {
                  stmt.finalize();
                }
              }),
          );
          if (!res.ok) {
            usedFallbackIndex ??= getVaultIndex(false);
            const fallbackPeaks = readFallbackPeaks(vaultDir);
            for (const name of needVault) {
              const hit = usedFallbackIndex.entries.get(name);
              if (hit && hit.dir.vaultDir === vaultDir) {
                resolvedVault.set(name, materializeVaultEntry(hit));
                const pre = fallbackPeaks?.[name];
                if (pre && Array.isArray(pre.peaks)) {
                  prePeaks.set(name, { step: pre.step ?? PEAK_STEP, peaks: pre.peaks });
                } else {
                  prePeaks.delete(name);
                }
              }
            }
          }
        }
        for (const name of needVault) {
          const entry = resolvedVault.get(name);
          if (entry) {
            if (prePeaks.has(name)) {
              out[name] = prePeaks.get(name);
            } else {
              resolvedMap.set(name, { file: entry.file, entry });
            }
          } else if (name === "narration") {
            const f = safeLocalFile(realProj, join(project, "assets/public/agent/full_voice.wav"));
            if (f) resolvedMap.set(name, { file: f, entry: null });
            else out[name] = null;
          } else {
            out[name] = null;
          }
        }
      }
    }
    const remaining = [...resolvedMap.keys()];
    if (remaining.length > 0) {
      let next = 0;
      const workers = Math.min(4, remaining.length);
      await Promise.all(
        Array.from({ length: workers }, async () => {
          while (next < remaining.length) {
            const name = remaining[next++];
            out[name] =
              (await peaksAsync(name, {
                deferDiskSave: true,
                resolved: resolvedMap.get(name),
                skipPrecomputed: true,
              })) ?? null;
          }
        }),
      );
    }
    if (diskPeaksDirty) await saveDiskPeaksAsync();
    return out;
  };

  const invalidateLocal = () => {
    localCache = null;
    localCheckedAt = 0;
    localDirty = true;
    libCache = null;
    usedLibCache = null;
  };

  const invalidateVault = () => {
    vaultsListCache = null;
    vaultIndexCache = null;
    vaultCache = null;
    invalidateLocal();
    vaultDbSynced.clear();
  };

  const stop = () => {
    stopOggPeakChildren();
    if (!localWatcher) return;
    try {
      localWatcher.close();
    } catch {}
    localWatcher = null;
  };

  return {
    ...timeline,
    DIR,
    get VAULT() {
      return currentVaults().at(-1) ?? null;
    },
    get VAULTS() {
      return currentVaults();
    },
    library,
    usedLibrary,
    peaks,
    peaksAsync,
    peaksBatchAsync,
    fileOf,
    invalidateLocal,
    invalidateVault,
    stop,
  };
};
