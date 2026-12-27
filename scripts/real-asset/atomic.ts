import { randomUUID } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";

const RETRY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const sleepSync = (ms: number) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

export const partPath = (target: string, suffix = ".part") =>
  `${target}.${process.pid}.${randomUUID()}${suffix}`;

export const renameWithRetrySync = (from: string, to: string, maxAttempts = 6) => {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (attempt + 1 >= maxAttempts || !code || !RETRY_CODES.has(code)) throw err;
      sleepSync(25 * (attempt + 1));
    }
  }
};

export const parseJsonSafe = <T = any>(text: string): T =>
  JSON.parse(text.replace(/^\uFEFF/, "")) as T;

export const writeAtomic = (path: string, text: string | Uint8Array) => {
  const tmp = partPath(path);
  try {
    writeFileSync(tmp, text);
    renameWithRetrySync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
};
