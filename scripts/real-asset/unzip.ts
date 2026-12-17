import { closeSync, fstatSync, mkdirSync, openSync, readSync, rmSync, writeSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

import { Unzip, UnzipInflate, UnzipPassThrough, unzipSync } from "fflate";

const STREAM_CHUNK_BYTES = 256 * 1024;
const EOCD_MIN_BYTES = 22;
const EOCD_MAX_BYTES = EOCD_MIN_BYTES + 0xffff;
const ZIP64_LOCATOR_BYTES = 20;
const ZIP64_EOCD_MIN_BYTES = 56;
const SIG_EOCD = 0x06054b50;
const SIG_CD_HEADER = 0x02014b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_ZIP64_EOCD = 0x06064b50;

function readExactAt(fd: number, buf: Uint8Array, position: number, label: string): void {
  let offset = 0;
  while (offset < buf.byteLength) {
    const n = readSync(fd, buf, offset, buf.byteLength - offset, position + offset);
    if (n === 0) throw new Error(`${label}: invalid zip data`);
    offset += n;
  }
}

function assertCentralDirectorySignature(fd: number, cdOffset: number, label: string): void {
  const sigBuf = new Uint8Array(4);
  readExactAt(fd, sigBuf, cdOffset, label);
  const sig = new DataView(sigBuf.buffer).getUint32(0, true);
  if (sig !== SIG_CD_HEADER) {
    throw new Error(`${label}: invalid zip data (missing central directory signature)`);
  }
}

function validateZipArchive(fd: number, label: string): { fileSize: number; totalEntries: number } {
  const fileSize = fstatSync(fd).size;
  if (fileSize < EOCD_MIN_BYTES) {
    throw new Error(`${label}: invalid zip data (file too small)`);
  }
  const tailLen = Math.min(fileSize, EOCD_MAX_BYTES);
  const tailStart = fileSize - tailLen;
  const tail = new Uint8Array(tailLen);
  readExactAt(fd, tail, tailStart, label);
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);

  let eocdPos = -1;
  for (let pos = tailLen - EOCD_MIN_BYTES; pos >= 0; pos--) {
    if (view.getUint32(pos, true) !== SIG_EOCD) continue;
    const commentLen = view.getUint16(pos + 20, true);
    if (pos + EOCD_MIN_BYTES + commentLen === tailLen) {
      eocdPos = pos;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error(`${label}: invalid zip data (missing end of central directory)`);
  }

  const diskNumber = view.getUint16(eocdPos + 4, true);
  const cdStartDisk = view.getUint16(eocdPos + 6, true);
  const entriesOnDisk = view.getUint16(eocdPos + 8, true);
  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdSize = view.getUint32(eocdPos + 12, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  const eocdOffset = tailStart + eocdPos;

  const isZip64 =
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff ||
    totalEntries === 0xffff ||
    entriesOnDisk === 0xffff;

  if (isZip64) {
    const locOffset = eocdOffset - ZIP64_LOCATOR_BYTES;
    if (locOffset < 0) {
      throw new Error(`${label}: invalid zip64 data (missing locator)`);
    }
    const locBuf = new Uint8Array(ZIP64_LOCATOR_BYTES);
    readExactAt(fd, locBuf, locOffset, label);
    const locView = new DataView(locBuf.buffer);
    if (locView.getUint32(0, true) !== SIG_ZIP64_LOCATOR) {
      throw new Error(`${label}: invalid zip64 data (bad locator signature)`);
    }
    const z64Offset = Number(locView.getBigUint64(8, true));
    if (!Number.isSafeInteger(z64Offset) || z64Offset < 0 || z64Offset + ZIP64_EOCD_MIN_BYTES > locOffset) {
      throw new Error(`${label}: invalid zip64 data (bad eocd offset)`);
    }
    const z64Buf = new Uint8Array(ZIP64_EOCD_MIN_BYTES);
    readExactAt(fd, z64Buf, z64Offset, label);
    const z64View = new DataView(z64Buf.buffer);
    if (z64View.getUint32(0, true) !== SIG_ZIP64_EOCD) {
      throw new Error(`${label}: invalid zip64 data (bad eocd signature)`);
    }
    const z64Entries = Number(z64View.getBigUint64(32, true));
    const z64CdSize = Number(z64View.getBigUint64(40, true));
    const z64CdOffset = Number(z64View.getBigUint64(48, true));
    if (
      !Number.isSafeInteger(z64Entries) ||
      !Number.isSafeInteger(z64CdSize) ||
      !Number.isSafeInteger(z64CdOffset) ||
      z64CdOffset + z64CdSize > z64Offset ||
      (z64Entries > 0 && z64CdSize < 46) ||
      (z64Entries === 0 && z64CdSize > 0)
    ) {
      throw new Error(`${label}: invalid zip64 data (central directory out of bounds)`);
    }
    if (z64CdSize > 0) {
      assertCentralDirectorySignature(fd, z64CdOffset, label);
    }
    return { fileSize, totalEntries: z64Entries };
  }

  if (
    diskNumber !== cdStartDisk ||
    cdOffset + cdSize > eocdOffset ||
    (totalEntries > 0 && cdSize < 46) ||
    (totalEntries === 0 && cdSize > 0)
  ) {
    throw new Error(`${label}: invalid zip data (central directory out of bounds)`);
  }
  if (cdSize > 0) {
    assertCentralDirectorySignature(fd, cdOffset, label);
  }
  return { fileSize, totalEntries };
}

export function assertZipEntryInside(name: string, destDir: string, label: string): string {
  if (
    !name ||
    name.includes("\0") ||
    name.split(/[\\/]/).includes("..") ||
    /^([a-z]:|[\\/])/i.test(name)
  ) {
    throw new Error(`${label}: zip entry ${name} points outside its folder`);
  }
  const root = resolve(destDir);
  const target = resolve(root, name);
  const rel = relative(root, target);
  if (
    !rel ||
    rel === ".." ||
    rel.startsWith("../") ||
    rel.startsWith("..\\") ||
    isAbsolute(rel)
  ) {
    throw new Error(`${label}: zip entry ${name} points outside its folder`);
  }
  return target;
}

export function unzipInside(zip: Uint8Array, label: string) {
  const files = Object.entries(unzipSync(zip)).filter(([name]) => !name.endsWith("/"));
  const outside = files.find(
    ([name]) => name.split(/[\\/]/).includes("..") || /^([a-z]:|[\\/])/i.test(name),
  );
  if (outside) throw new Error(`${label}: zip entry ${outside[0]} points outside its folder`);
  return files;
}

export function unzipFileInside(zipPath: string, destDir: string, label = zipPath): string[] {
  const extracted: string[] = [];
  const openFds = new Set<number>();
  let activeOutPath: string | null = null;
  let seenEntries = 0;
  let zipFd: number | undefined;

  const unzipper = new Unzip((file) => {
    seenEntries++;
    if (file.name.endsWith("/") || file.name.endsWith("\\")) return;
    const target = assertZipEntryInside(file.name, destDir, label);
    mkdirSync(dirname(target), { recursive: true });
    const outFd = openSync(target, "w");
    openFds.add(outFd);
    activeOutPath = target;
    let closed = false;
    const closeOut = () => {
      if (closed) return;
      closed = true;
      openFds.delete(outFd);
      closeSync(outFd);
    };
    file.ondata = (err, data, final) => {
      if (err) {
        closeOut();
        throw err;
      }
      if (data && data.byteLength > 0) {
        let offset = 0;
        while (offset < data.byteLength) {
          offset += writeSync(outFd, data, offset, data.byteLength - offset);
        }
      }
      if (final) {
        closeOut();
        activeOutPath = null;
        extracted.push(file.name);
      }
    };
    file.start();
  });
  unzipper.register(UnzipInflate);
  unzipper.register(UnzipPassThrough);

  try {
    try {
      zipFd = openSync(zipPath, "r");
      openFds.add(zipFd);
      const { fileSize, totalEntries } = validateZipArchive(zipFd, label);
      mkdirSync(destDir, { recursive: true });
      const readBuf = new Uint8Array(STREAM_CHUNK_BYTES);
      let pos = 0;
      while (pos < fileSize) {
        const n = readSync(zipFd, readBuf, 0, STREAM_CHUNK_BYTES, pos);
        if (n === 0) {
          throw new Error(`${label}: truncated zip archive`);
        }
        pos += n;
        const chunk = Uint8Array.from(readBuf.subarray(0, n));
        unzipper.push(chunk, pos >= fileSize);
      }
      if (activeOutPath || seenEntries !== totalEntries) {
        throw new Error(`${label}: truncated zip archive`);
      }
      return extracted;
    } finally {
      for (const fd of openFds) {
        openFds.delete(fd);
        try {
          closeSync(fd);
        } catch {}
      }
    }
  } catch (err) {
    if (activeOutPath) {
      try {
        rmSync(activeOutPath, { force: true, maxRetries: 6, retryDelay: 50 });
      } catch {}
    }
    throw err;
  }
}
