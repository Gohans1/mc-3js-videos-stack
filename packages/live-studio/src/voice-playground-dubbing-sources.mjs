import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  writeSync,
} from "node:fs";
import { basename, extname, join, resolve } from "node:path";

import { isPidAlive } from "./chrome-profile.mjs";
import {
  DUBBING_CHUNK_BYTES,
  DUBBING_SOURCE_EXTENSIONS,
  DUBBING_SOURCE_MAX_SECONDS,
} from "./voice-playground-dubbing-contract.ts";

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const chunkHash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const completions = new Map();
const activeVerifiers = new Set();
const verifierIsLive = (owner) =>
  owner && (owner.pid === process.pid ? activeVerifiers.has(owner.token) : isPidAlive(owner.pid));
export function createDubbingSources({
  dir,
  store,
  probe,
  chunkSize = DUBBING_CHUNK_BYTES,
  isClosed = () => false,
}) {
  const folder = resolve(dir, "sources");
  const requireOpen = () => {
    if (isClosed()) throw new Error("Dubbing workspace closed; resume its saved source upload");
  };
  const list = () => {
    requireOpen();
    return store.list("dubbing-sources");
  };
  const get = (id) => list().find((row) => row.id === id);
  const requireSource = (id) => {
    const source = get(id);
    if (!source) throw fail("Dubbing source not found", 404);
    return source;
  };
  const filePath = (source) =>
    join(folder, `${source.id}${source.extension}${source.phase === "prepared" ? "" : ".part"}`);
  const save = (source) => {
    requireOpen();
    store.mutate("dubbing-sources", (rows) => {
      const index = rows.findIndex((row) => row.id === source.id);
      if (index < 0) rows.unshift(source);
      else rows[index] = source;
    });
    return source;
  };
  const init = async ({ filename, bytes, lastModified, sourceRef }) => {
    const extension = extname(filename ?? "").toLowerCase();
    if (!DUBBING_SOURCE_EXTENSIONS.includes(extension))
      throw fail("Choose a supported audio or video file");
    if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > 2 * 1024 ** 3)
      throw fail("Source size must be between 1 byte and 2 GB");
    const source = {
      id: `dubsrc_${randomUUID()}`,
      filename: basename(filename),
      extension,
      bytes,
      lastModified,
      ...(sourceRef ? { sourceRef } : {}),
      chunkSize,
      uploaded: [],
      phase: "receiving",
      createdAt: new Date().toISOString(),
    };
    mkdirSync(folder, { recursive: true });
    await Bun.write(filePath(source), new Uint8Array());
    return save(source);
  };
  const append = async (id, index, chunk) => {
    const source = requireSource(id),
      total = Math.ceil(source.bytes / source.chunkSize);
    if (!Number.isInteger(index) || index < 0 || index >= total)
      throw fail("Invalid source chunk index");
    const start = index * source.chunkSize;
    const expected = Math.min(source.chunkSize, source.bytes - start);
    if (chunk.size !== expected) throw fail("Source chunk size does not match this upload");
    const bytes = new Uint8Array(await chunk.arrayBuffer()),
      hash = chunkHash(bytes);
    return store.write(() => {
      const current = requireSource(id);
      const confirmed = current.uploaded.includes(index);
      const priorHash = current.chunkHashes?.[index];
      if (confirmed && priorHash) {
        if (priorHash !== hash)
          throw fail("Reselect the same original Dubbing file to resume", 409);
        return current;
      }
      if (!confirmed && current.phase !== "receiving")
        throw fail("Source is already prepared; choose another upload", 409);
      const prepared = filePath({ ...current, phase: "prepared" });
      const path = confirmed && existsSync(prepared) ? prepared : filePath(current);
      const file = openSync(path, confirmed ? "r" : "r+");
      try {
        const data = confirmed ? Buffer.allocUnsafe(expected) : bytes;
        const transfer = confirmed ? readSync : writeSync;
        let offset = 0;
        while (offset < data.length) {
          const transferred = transfer(file, data, offset, data.length - offset, start + offset);
          if (!transferred) throw new Error("Could not read or save source chunk");
          offset += transferred;
        }
        if (confirmed && chunkHash(data) !== hash)
          throw fail("Reselect the same original Dubbing file to resume", 409);
      } finally {
        closeSync(file);
      }
      return save({
        ...current,
        uploaded: confirmed ? current.uploaded : [...current.uploaded, index].sort((a, b) => a - b),
        chunkHashes: { ...current.chunkHashes, [index]: hash },
      });
    });
  };
  const finalize = async (id) => {
    const owner = { pid: process.pid, token: randomUUID() };
    activeVerifiers.add(owner.token);
    try {
      const source = store.write(() => {
        const current = requireSource(id);
        if (current.phase === "prepared") return current;
        if (verifierIsLive(current.verificationOwner))
          throw fail("Another Studio is verifying this Dubbing source", 409);
        const total = Math.ceil(current.bytes / current.chunkSize);
        if (current.uploaded.length !== total)
          throw fail("Source upload has missing chunks; reselect the same file to continue");
        return save({ ...current, phase: "verifying", verificationOwner: owner, error: undefined });
      });
      if (source.phase === "prepared") return source;
      const partial = filePath(source);
      const destination = filePath({ ...source, phase: "prepared" });
      const path = existsSync(destination) ? destination : partial;
      const info = await probe(path);
      requireOpen();
      if (!info.hasAudio) throw fail("Choose a source with an audio track");
      if (
        !Number.isFinite(info.durationSeconds) ||
        info.durationSeconds <= 0 ||
        info.durationSeconds > DUBBING_SOURCE_MAX_SECONDS
      )
        throw fail("Dubbing sources must be no longer than 2.5 hours");
      return store.write(() => {
        const current = requireSource(id);
        if (current.phase === "prepared") return current;
        if (current.verificationOwner?.token !== owner.token)
          throw fail("The source changed during verification", 409);
        if (!existsSync(destination)) renameSync(partial, destination);
        return save({
          ...current,
          phase: "prepared",
          verificationOwner: undefined,
          durationSeconds: info.durationSeconds,
          hasVideo: Boolean(info.hasVideo),
        });
      });
    } catch (error) {
      if (isClosed()) throw error;
      const updated = store.write(() => {
        const current = requireSource(id);
        return current.verificationOwner?.token === owner.token
          ? save({
              ...current,
              phase: "receiving",
              verificationOwner: undefined,
              error: error.message,
            })
          : current;
      });
      if (updated.phase === "prepared") return updated;
      throw error;
    } finally {
      activeVerifiers.delete(owner.token);
    }
  };
  const complete = (id) => {
    const key = JSON.stringify([folder, id]);
    if (completions.has(key)) return completions.get(key);
    const pending = finalize(id).finally(() => completions.delete(key));
    completions.set(key, pending);
    return pending;
  };
  const inspect = async (id, options = {}) => {
    const source = requireSource(id);
    if (source.phase !== "prepared") throw fail("Finish uploading this source first");
    const info = await probe(filePath(source), options);
    requireOpen();
    options.signal?.throwIfAborted();
    if (!info.hasAudio) throw fail("Original Dubbing source has no readable audio track");
    return store.write(() => save({ ...requireSource(id), hasVideo: Boolean(info.hasVideo) }));
  };
  return {
    list,
    get,
    init,
    append,
    complete,
    inspect,
    path: (id) => {
      const source = requireSource(id);
      if (source.phase !== "prepared") throw fail("Finish uploading this source first");
      return filePath(source);
    },
  };
}
