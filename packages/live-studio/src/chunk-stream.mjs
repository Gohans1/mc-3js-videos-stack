import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readdirSync, rmSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

import { renameWithRetrySync } from "./safe-fs.mjs";

const TRANSIENT_LOCK_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const STREAM_TMP = /\.mp4\.(\d+)\.[0-9a-f-]{36}\.tmp$/;

export const removeDeadStreams = (dir, isAlive) => {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return names.filter((name) => {
    const pid = STREAM_TMP.exec(name)?.[1];
    if (!pid || isAlive(Number(pid))) return false;
    try {
      rmSync(join(dir, name), { force: true });
    } catch {
      return false;
    }
    return true;
  });
};

export const createChunkStreamStore = ({ _rename } = {}) => {
  const streams = new Map();

  const closeAndDelete = (rec) => {
    if (rec.fd !== null) {
      try {
        closeSync(rec.fd);
      } catch {}
      rec.fd = null;
    }
    try {
      rmSync(rec.tmpPath, { force: true });
    } catch {}
  };

  return {
    start(dest, meta = {}) {
      mkdirSync(dirname(dest), { recursive: true });
      const id = randomUUID();
      const tmpPath = `${dest}.${process.pid}.${id}.tmp`;
      const fd = openSync(tmpPath, "w+");
      const rec = { id, dest, tmpPath, fd, meta, bytesWritten: 0 };
      streams.set(id, rec);
      return { id, tmpPath, dest, meta };
    },
    write(id, position, data) {
      const rec = streams.get(id);
      if (!rec || rec.fd === null) throw new Error(`unknown or closed stream ${id}`);
      const pos = Number(position);
      if (!Number.isInteger(pos) || pos < 0) {
        throw new Error(`invalid stream write position: ${position}`);
      }
      const buf = Buffer.isBuffer(data)
        ? data
        : data instanceof Uint8Array
          ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
          : Buffer.from(data);
      let written = 0;
      while (written < buf.byteLength) {
        const n = writeSync(rec.fd, buf, written, buf.byteLength - written, pos + written);
        if (n <= 0) throw new Error(`short write on stream ${id}`);
        written += n;
      }
      rec.bytesWritten += written;
      return written;
    },
    finish(id) {
      const rec = streams.get(id);
      if (!rec || rec.fd === null) throw new Error(`unknown or closed stream ${id}`);
      streams.delete(id);
      try {
        closeSync(rec.fd);
        rec.fd = null;
      } catch (err) {
        closeAndDelete(rec);
        throw err;
      }
      try {
        renameWithRetrySync(rec.tmpPath, rec.dest, _rename ? { _rename } : undefined);
        return { dest: rec.dest, meta: rec.meta, bytesWritten: rec.bytesWritten };
      } catch (err) {
        if (!TRANSIENT_LOCK_CODES.has(err?.code)) closeAndDelete(rec);
        throw err;
      }
    },
    abort(id) {
      const rec = streams.get(id);
      if (!rec) return false;
      streams.delete(id);
      closeAndDelete(rec);
      return true;
    },
    abortAll() {
      for (const rec of streams.values()) closeAndDelete(rec);
      streams.clear();
    },
    get activeCount() {
      return streams.size;
    },
  };
};
