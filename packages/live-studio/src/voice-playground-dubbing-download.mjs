import { createHash } from "node:crypto";
import { mkdirSync, renameSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { dirname } from "node:path";

const hasContentEncoding = (response) => {
  const encoding = response.headers.get("content-encoding")?.trim().toLowerCase();
  return Boolean(encoding && encoding !== "identity");
};
const hashEffectiveUrl = (value) => {
  const url = new URL(value);
  url.hash = "";
  return createHash("sha256").update(url.href).digest("hex");
};
const MIN_LAST_MODIFIED_AGE_MS = 60_000;
const strongEntityTag = /^"[\x21\x23-\x7e\x80-\xff]*"$/u;
const hasStrongModificationTime = (headers, lastModified) => {
  const date = headers.get("date");
  if (date === null || lastModified === null) return false;
  const generated = new Date(date);
  const modified = new Date(lastModified);
  return (
    generated.toUTCString() === date &&
    modified.toUTCString() === lastModified &&
    generated.getTime() - modified.getTime() >= MIN_LAST_MODIFIED_AGE_MS
  );
};
export class DubbingDownloadHttpError extends Error {
  constructor(status) {
    super(`Media download failed (HTTP ${status})`);
    this.httpStatus = status;
  }
}

export async function downloadDubbingFile({
  url,
  destination,
  maxBytes,
  fetchImpl,
  checkUrl,
  checkpoint = {},
  save = async () => {},
  onProgress = () => {},
  signal,
}) {
  const part = `${destination}.part`;
  let prior = 0;
  try {
    prior = statSync(part).size;
  } catch {}
  const etagValidator = strongEntityTag.test(checkpoint.etag);
  const dateValidator = checkpoint.etag == null && checkpoint.lastModifiedStrong === true;
  const validator = etagValidator
    ? checkpoint.etag
    : dateValidator
      ? checkpoint.lastModified
      : null;
  const matchesPartial =
    checkpoint.partInitialized === true || (checkpoint.bytes > 0 && prior >= checkpoint.bytes);
  const resumable =
    checkpoint.url === url &&
    prior > 0 &&
    prior <= maxBytes &&
    matchesPartial &&
    typeof checkpoint.effectiveUrlHash === "string" &&
    Boolean(validator);
  const identityHeaders = { "Accept-Encoding": "identity" };
  const deadline = AbortSignal.timeout(15 * 60_000),
    activeSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const fetchResponse = async (allowResume) => {
    let currentUrl = url;
    for (let hop = 0; hop < 4; hop++) {
      activeSignal.throwIfAborted();
      await checkUrl(currentUrl);
      activeSignal.throwIfAborted();
      const effectiveUrlHash = hashEffectiveUrl(currentUrl);
      const resuming = allowResume && effectiveUrlHash === checkpoint.effectiveUrlHash;
      const response = await fetchImpl(currentUrl, {
        headers: resuming
          ? { ...identityHeaders, Range: `bytes=${prior}-`, "If-Range": validator }
          : identityHeaders,
        redirect: "manual",
        signal: activeSignal,
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location) throw new Error("Media redirect has no destination");
        currentUrl = new URL(location, currentUrl).href;
        continue;
      }
      return { response, currentUrl, effectiveUrlHash, resuming };
    }
    throw new Error("Media exceeded redirect limit");
  };
  let { response, currentUrl, effectiveUrlHash, resuming } = await fetchResponse(resumable);
  const responseValidator = response.headers.get(etagValidator ? "etag" : "last-modified");
  if (
    resuming &&
    (response.status === 416 ||
      (response.status === 206 &&
        (hasContentEncoding(response) ||
          (dateValidator && response.headers.has("etag")) ||
          (responseValidator !== null && responseValidator !== validator))))
  ) {
    await response.body?.cancel();
    ({ response, currentUrl, effectiveUrlHash, resuming } = await fetchResponse(false));
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new DubbingDownloadHttpError(response.status);
  }
  const encoded = hasContentEncoding(response);
  let received = 0,
    total,
    rangeEnd;
  if (response.status === 206) {
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
    if (
      !resuming ||
      !range ||
      Number(range[1]) !== prior ||
      Number(range[2]) < prior ||
      Number(range[3]) <= Number(range[2])
    ) {
      await response.body?.cancel();
      throw new Error("Media server returned an invalid partial range");
    }
    received = prior;
    rangeEnd = Number(range[2]) + 1;
    total = Number(range[3]);
    const length = response.headers.get("content-length");
    if (length !== null && Number(length) !== rangeEnd - received) {
      await response.body?.cancel();
      throw new Error("Media server returned an invalid partial range length");
    }
  } else if (!encoded) {
    const length = response.headers.get("content-length");
    if (length !== null) total = Number(length);
  }
  if (total !== undefined && (!Number.isSafeInteger(total) || total < 1 || total > maxBytes)) {
    await response.body?.cancel();
    throw new Error("Media exceeds its download limit");
  }
  if (!response.body) throw new Error("Media response was empty");
  const etag = encoded
    ? null
    : (response.headers.get("etag") ?? (received ? checkpoint.etag : null));
  const lastModified = encoded
    ? null
    : (response.headers.get("last-modified") ?? (received ? checkpoint.lastModified : null));
  let state = {
    url,
    effectiveUrlHash,
    phase: "downloading",
    bytes: received,
    total,
    etag,
    lastModified,
    lastModifiedStrong:
      etag === null &&
      (received ? dateValidator : hasStrongModificationTime(response.headers, lastModified)),
    contentType: response.headers.get("content-type") ?? "",
    partInitialized: true,
  };
  mkdirSync(dirname(destination), { recursive: true });
  const file = await open(part, received ? "r+" : "w");
  let checkpointBytes = received;
  try {
    await save({ ...state });
    for await (const bytes of response.body) {
      activeSignal.throwIfAborted();
      if (rangeEnd !== undefined && received + bytes.byteLength > rangeEnd) {
        await file.truncate(prior);
        received = prior;
        throw new Error("Media server returned bytes beyond its partial range");
      }
      if (received + bytes.byteLength > maxBytes)
        throw new Error("Media exceeds its download limit");
      let offset = 0;
      while (offset < bytes.byteLength) {
        const { bytesWritten } = await file.write(
          bytes,
          offset,
          bytes.byteLength - offset,
          received + offset,
        );
        if (!bytesWritten) throw new Error("Could not save downloaded media");
        offset += bytesWritten;
      }
      received += bytes.byteLength;
      onProgress({ bytes: received, total });
      if (received - checkpointBytes >= 8 * 1024 * 1024) {
        state = { ...state, bytes: received };
        await save({ ...state });
        checkpointBytes = received;
      }
    }
    if (received < 1 || (total !== undefined && received !== total))
      throw new Error("Media download was incomplete; resume to continue without generating again");
  } catch (error) {
    await save({ ...state, phase: "interrupted", bytes: received, error: error.message });
    throw error;
  } finally {
    await file.close();
  }
  activeSignal.throwIfAborted();
  renameSync(part, destination);
  state = { ...state, phase: "completed", bytes: received };
  await save({ ...state });
  return { path: destination, bytes: received, url: currentUrl, contentType: state.contentType };
}
