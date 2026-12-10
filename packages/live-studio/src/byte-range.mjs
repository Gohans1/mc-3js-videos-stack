import { closeSync, openSync, readSync } from "node:fs";

export const OPEN_RANGE_CHUNK_BYTES = 2 * 1024 * 1024;
export const BUFFERED_RANGE_MAX_BYTES = 4 * 1024 * 1024;

export const parseByteRange = (rangeHeader, size) => {
  const m = /^bytes=(\d*)-(\d*)$/.exec((rangeHeader ?? "").trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start;
  let end;
  if (!m[1] && m[2]) {
    const suffix = Number(m[2]);
    if (!Number.isFinite(suffix) || suffix <= 0 || size <= 0) return { invalid: true };
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2]
      ? Math.min(Number(m[2]), size - 1)
      : Math.min(start + OPEN_RANGE_CHUNK_BYTES - 1, size - 1);
  }
  if (start > end || start < 0 || end >= size) return { invalid: true };
  return { start, end, invalid: false };
};

export const readFileSlice = (file, start, end) => {
  const length = end - start + 1;
  const buf = Buffer.allocUnsafe(length);
  const fd = openSync(file, "r");
  try {
    let offset = 0;
    while (offset < length) {
      const n = readSync(fd, buf, offset, length - offset, start + offset);
      if (n <= 0) break;
      offset += n;
    }
    return offset === length ? buf : buf.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
};
