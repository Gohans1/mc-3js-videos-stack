import { closeSync, openSync, rmSync, writeSync } from "node:fs";

import { partPath, renameWithRetrySync } from "./ledger";

export async function writeResponseToFile(
  response: Response,
  to: string,
  label: string,
  size?: number,
): Promise<void> {
  const tmp = partPath(to);
  let fd: number | undefined;
  let written = 0;
  try {
    fd = openSync(tmp, "w");
    if (response.body) {
      const reader = response.body.getReader();
      let completed = false;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            completed = true;
            break;
          }
          if (value && value.byteLength > 0) {
            let offset = 0;
            while (offset < value.byteLength) {
              offset += writeSync(fd, value, offset, value.byteLength - offset);
            }
            written += value.byteLength;
          }
        }
      } finally {
        if (!completed) await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    } else {
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > 0) {
        let offset = 0;
        while (offset < bytes.byteLength) {
          offset += writeSync(fd, bytes, offset, bytes.byteLength - offset);
        }
        written = bytes.byteLength;
      }
    }
    closeSync(fd);
    fd = undefined;
    if (size !== undefined && written !== size)
      throw new Error(`${label}: got ${written} bytes, expected ${size}`);
    renameWithRetrySync(tmp, to);
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
    try {
      rmSync(tmp, { force: true, maxRetries: 6, retryDelay: 50 });
    } catch {}
    throw err;
  }
}
