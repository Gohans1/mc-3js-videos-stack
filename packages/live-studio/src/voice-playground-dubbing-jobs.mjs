import { randomUUID } from "node:crypto";

import { isPidAlive } from "./chrome-profile.mjs";
import { uploadDubbingSource } from "./voice-playground-dubbing-upload.mjs";
import { providerAssetIdentity, providerAssetPath } from "./voice-playground-text.mjs";

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const safeTaskId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(id);
import {
  DUBBING_CAPCUT_LANGUAGES as CAPCUT_LANGUAGES,
  DUBBING_MODELS as MODELS,
  DUBBING_TARGET_LANGUAGES as LANGUAGES,
  parseDubbingTask,
  sameDubbingSourceName,
} from "./voice-playground-dubbing-contract.ts";
const retryingTasks = new Set();
const activeWork = new Set();
export const hasLiveOwner = (owner) =>
  owner && (owner.pid === process.pid ? activeWork.has(owner.token) : isPidAlive(owner.pid));
const remoteFailures = new Set(["failed", "cancelled", "canceled", "expired"]);
const isTerminal = (status) => status === "completed" || remoteFailures.has(status);
const retryInterrupted = "The paid retry was never sent. It is safe to try again.";
const transientHistoryStatuses = new Set([408, 429, 500, 502, 503, 504]);
export class DubbingHistoryUnavailable extends Error {
  constructor(cause) {
    super(cause.message, { cause });
    this.status = cause.status;
  }
}
const confirmedFee = (value) => (Number.isFinite(value) && value >= 0 ? value : undefined);
export const DUBBING_HISTORY_UNKNOWN = Symbol("Dubbing history unavailable");
export const DUBBING_HISTORY_MESSAGE =
  "A linked project must be reopened to confirm which Dubbing attempt owns this cloud task";
const remoteTime = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};
const changedAsset = (saved, incoming) =>
  Boolean(incoming && providerAssetIdentity(saved) !== providerAssetIdentity(incoming));
const matchesLinkSettings = (settings, task) =>
  [
    [settings?.provider, task.provider],
    [settings?.sourceLanguage, task.source_lang],
    [settings?.targetLanguage, task.target_lang],
    [settings?.voiceId, task.voice_id],
  ].every(([local, remote]) => !local || !remote || local === remote);
const historyEvidence = (job) => ({
  status: job.remoteStatus,
  timestamp: job.confirmedArchive?.observedTimestamp ?? job.remoteUpdatedAt,
  fee: confirmedFee(job.confirmedArchive?.observedFee ?? job.creditsDeducted),
  audio: providerAssetIdentity(
    job.confirmedArchive?.result?.audio_url ?? job.downloads?.result?.url,
  ),
  subtitles: providerAssetIdentity(
    job.confirmedArchive?.result?.srt_url ?? job.downloads?.subtitles?.url,
  ),
});
const matchesHistory = (expected, incoming) => {
  if (!expected) return true;
  const earlier = remoteTime(incoming.timestamp);
  const later = remoteTime(expected.timestamp);
  return (
    !(earlier !== null && later !== null && earlier < later) &&
    ["status", "fee", "audio", "subtitles"].every(
      (key) =>
        expected[key] === undefined ||
        incoming[key] === undefined ||
        incoming[key] === expected[key],
    )
  );
};
const remoteEvidence = (task) => ({
  status: task.status,
  timestamp: task.updated_at,
  fee: confirmedFee(task.credits_deducted),
  audio: providerAssetIdentity(task.result?.audio_url),
  subtitles: providerAssetIdentity(task.result?.srt_url),
});
export const blocksDubbingRetry = (job) =>
  Boolean(
    job &&
    (["downloading", "download_interrupted"].includes(job.phase) ||
      (job.retry && ["retrying", "processing", "uncertain"].includes(job.phase))),
  );
export const retryWasRejected = (job) =>
  Boolean(
    job?.retry && job.phase === "failed" && job.retryAcknowledged === false && !job.remoteStatus,
  );
export const ownsDubbingHistory = (job, latestRetry) =>
  (job.retry ? job.id : (job.importedRetryId ?? null)) === latestRetry;
export const hasUnverifiedDubbingLink = (job) =>
  Boolean(
    job.taskId &&
    job.linkedAt &&
    !job.linkVerified &&
    !job.lastCheckedAt &&
    !job.upload?.taskId &&
    !job.retry,
  );
export const ownsDubbingSubmission = (job) =>
  Boolean(job?.taskId && (job.upload?.taskId === job.taskId || job.linkVerified));
const matchesRecordedVersion = (job, task) => {
  const saved = historyEvidence(job),
    current = remoteEvidence(task);
  const savedAt = remoteTime(saved.timestamp),
    currentAt = remoteTime(current.timestamp);
  return (
    (savedAt === null || currentAt === null || savedAt === currentAt) &&
    matchesHistory(saved, current)
  );
};
export const matchesDubbingRecording = (job, task, latestRetry) =>
  !hasUnverifiedDubbingLink(job) &&
  ownsDubbingHistory(job, latestRetry) &&
  matchesRecordedVersion(job, task);
const isUploadReady = (phase) => ["prepared", "upload_interrupted"].includes(phase);
export const canSubmitDubbing = (job) => !job.taskId && isUploadReady(job.phase);
const recovery = (job) => {
  if (job.taskId && isUploadReady(job.phase))
    return {
      phase: hasUnverifiedDubbingLink(job) ? "uncertain" : "processing",
      owner: "uploadOwner",
    };
  if (["uploading", "submitting"].includes(job.phase) && !hasLiveOwner(job.uploadOwner)) {
    const uploadPhase = job.upload?.phase;
    const phase = job.taskId
      ? "processing"
      : ["submitting", "uncertain", "queued"].includes(uploadPhase)
        ? "uncertain"
        : uploadPhase === "rejected"
          ? "failed"
          : "upload_interrupted";
    return { phase, owner: "uploadOwner" };
  }
  if (job.phase === "retrying" && !hasLiveOwner(job.retryOwner))
    return job.retryDispatchStarted === false
      ? { phase: "failed", owner: "retryOwner", error: retryInterrupted }
      : { phase: "uncertain", owner: "retryOwner" };
  if (job.phase === "downloading" && !hasLiveOwner(job.archiveOwner))
    return { phase: "download_interrupted", owner: "archiveOwner" };
};
const needsObservation = (job) =>
  !hasLiveOwner(job.uploadOwner) &&
  !hasLiveOwner(job.archiveOwner) &&
  !(job.retry && (job.phase === "retrying" || job.phase === "failed")) &&
  !(job.phase === "completed" && job.itemId);
const completedArchive = (item) => ({
  phase: "completed",
  progress: 100,
  itemId: item.id,
  ...(confirmedFee(item.creditsDeducted) !== undefined && {
    creditsDeducted: item.creditsDeducted,
  }),
  error: undefined,
  archiveOwner: undefined,
});

export function shareDubbingOperation() {
  const operations = new Map();
  return async (id, signal, run) => {
    signal?.throwIfAborted();
    let operation = operations.get(id);
    if (!operation) {
      const controller = new AbortController();
      operation = { controller, callers: 0, promise: undefined };
      const started = operation;
      started.promise = Promise.resolve()
        .then(() => {
          controller.signal.throwIfAborted();
          return run(controller.signal);
        })
        .finally(() => {
          if (operations.get(id) === started) operations.delete(id);
        });
      operations.set(id, started);
    }
    operation.callers++;
    const caller = Promise.withResolvers();
    const abort = () => caller.reject(signal.reason);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      operation.promise.then(caller.resolve, caller.reject);
      return await caller.promise;
    } finally {
      signal?.removeEventListener("abort", abort);
      operation.callers--;
      if (!operation.callers && operations.get(id) === operation) {
        operations.delete(id);
        operation.controller.abort(signal?.reason);
      }
    }
  };
}

export function createDubbingJobs({
  store,
  sources,
  request,
  archive,
  assertLinkAvailable = () => {},
  assertObservationAvailable = () => {},
  listArchivedItems = () => store.list("items"),
  emit = () => {},
  isClosed = () => false,
  onBind = () => {},
  onBindBatch = (jobs) => jobs.forEach((job) => onBind(job)),
  retryState = (taskId) => {
    const retries = store.list("dubbing-jobs").filter((job) => job.taskId === taskId && job.retry);
    return {
      revision: retries[0]?.id ?? null,
      history: retries.find((job) => !retryWasRejected(job))?.id ?? null,
    };
  },
  historyRetryRevision = (taskId) => retryState(taskId).history,
}) {
  const active = new Set();
  const observeTogether = shareDubbingOperation();
  const list = (bindRecovered = true) => {
    const current = store.list("dubbing-jobs");
    const hasLocalArchive = (job) => job.phase === "completed" && job.itemId === `pg_${job.id}`;
    const needsArchiveLookup = current.some(
      (job) =>
        hasLocalArchive(job) ||
        job.phase === "download_interrupted" ||
        (job.phase === "downloading" && !hasLiveOwner(job.archiveOwner)),
    );
    const archiveSnapshot = () => {
      const items = listArchivedItems();
      return items && new Map(items.map((item) => [item.id, item]));
    };
    const archived = needsArchiveLookup ? archiveSnapshot() : undefined;
    const recoverJob = (job, items) => {
      if (job.archiveRemoved || (hasLocalArchive(job) && items && !items.has(job.itemId)))
        return {
          phase: "archive_removed",
          itemId: undefined,
          archiveRemoved: undefined,
          error: "Local recording removed. Import the saved result from Cloud to restore it.",
        };
      const transition = recovery(job);
      if ((transition?.phase ?? job.phase) === "download_interrupted") {
        const item = items?.get(`pg_${job.id}`);
        if (item && item.dubbing?.jobId === job.id && item.dubbing.taskId === job.taskId)
          return completedArchive(item);
      }
      return (
        transition && {
          phase: transition.phase,
          [transition.owner]: undefined,
          ...(transition.error && { error: transition.error }),
        }
      );
    };
    if (!current.some((job) => recoverJob(job, archived))) return current;
    const { rows, recovered } = store.mutate("dubbing-jobs", (rows) => {
      const latest = needsArchiveLookup ? archiveSnapshot() : undefined;
      const recovered = [];
      for (const job of rows) {
        const patch = recoverJob(job, latest);
        if (!patch) continue;
        Object.assign(job, patch, { stateRevision: (job.stateRevision ?? 0) + 1 });
        recovered.push(job);
      }
      return { rows, recovered };
    });
    if (bindRecovered && recovered.length) {
      onBindBatch(
        recovered.filter((job) => job.taskId),
        false,
      );
      for (const job of recovered)
        if (["completed", "archive_removed"].includes(job.phase)) emit({ type: "dubbing", job });
    }
    return rows;
  };
  const initialBindings = list(false)
    .filter((job) => job.taskId && job.phase !== "retrying")
    .reverse();
  onBindBatch(initialBindings, true);
  const get = (id) => list().find((job) => job.id === id);
  const requireJob = (id) => {
    const job = get(id);
    if (!job) throw fail("Dubbing job not found", 404);
    return job;
  };
  const ownsHistory = (job) => ownsDubbingHistory(job, historyRetryRevision(job.taskId));
  const save = (job, claimRetry, verifyLink = false) => {
    if (isClosed()) throw new Error("Dubbing workspace closed; progress is saved for resume");
    const next = store.mutate("dubbing-jobs", (rows) => {
      if (claimRetry && job.requestId && rows.some((row) => row.requestId === job.requestId))
        throw fail("This Dubbing retry request already has a saved attempt", 409);
      const index = rows.findIndex((row) => row.id === job.id);
      const next = {
        ...job,
        stateRevision: (rows[index]?.stateRevision ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      if (index < 0) rows.unshift(next);
      else rows[index] = next;
      return next;
    });
    try {
      if (next.taskId) onBind(next, claimRetry, verifyLink);
    } catch (error) {
      if (claimRetry) {
        store.mutate("dubbing-jobs", (rows) => {
          const index = rows.findIndex((row) => row.id === next.id);
          if (index >= 0) rows.splice(index, 1);
        });
      }
      throw error;
    }
    emit({ type: "dubbing", job: next });
    return next;
  };
  const prepare = (input) => {
    const source = sources.get(input.sourceId);
    if (!source || source.phase !== "prepared") throw fail("Finish uploading the source first");
    const provider = input.provider ?? "minimax";
    if (!MODELS[provider]) throw fail("Choose ElevenLabs, MiniMax or CapCut");
    if (
      ![...LANGUAGES, "mi", "tl"].includes(input.sourceLanguage) ||
      !LANGUAGES.includes(input.targetLanguage)
    )
      throw fail(
        "Choose a supported source and target language; automatic source detection is unavailable",
      );
    if (provider === "capcut" && !CAPCUT_LANGUAGES.includes(input.targetLanguage))
      throw fail("CapCut does not support this dubbing target language");
    if (typeof input.voiceId !== "string" || !input.voiceId.trim())
      throw fail("Choose a dubbing voice");
    if (provider === "capcut" && input.voiceLanguage !== input.targetLanguage)
      throw fail("Choose a CapCut voice whose language matches the target language");
    const settings = {
      sourceId: input.sourceId,
      sourceLanguage: input.sourceLanguage,
      targetLanguage: input.targetLanguage,
      provider,
      voiceId: input.voiceId.trim(),
      voiceName: input.voiceName,
      voiceLanguage: input.voiceLanguage,
      ttsVoiceId: input.ttsVoiceId,
      modelId: MODELS[provider],
    };
    return save({
      id: `dub_${randomUUID()}`,
      phase: "prepared",
      settings,
      sourceName: source.filename,
      durationSeconds: source.durationSeconds,
      estimatedCredits: Math.ceil(source.durationSeconds * 50),
      createdAt: new Date().toISOString(),
      progress: 0,
    });
  };
  const submit = async (id, { signal } = {}) => {
    const uploadOwner = { pid: process.pid, token: randomUUID() };
    const update = (patch) =>
      store.write(() => {
        const current = requireJob(id);
        if (current.uploadOwner?.token !== uploadOwner.token)
          throw fail("Another Studio resumed this Dubbing upload", 409);
        return save({ ...current, ...patch });
      });
    activeWork.add(uploadOwner.token);
    try {
      let job = store.write(() => {
        const current = requireJob(id);
        if (active.has(id) || hasLiveOwner(current.uploadOwner))
          throw fail("This dubbing upload is already running", 409);
        if (!canSubmitDubbing(current))
          throw fail(
            "This job was already submitted. Check its history before another paid request",
            409,
          );
        return save({
          ...current,
          phase: "uploading",
          uploadOwner,
          submittedAt: current.submittedAt ?? new Date().toISOString(),
          error: undefined,
        });
      });
      try {
        const source = sources.get(job.settings.sourceId);
        const path = sources.path(source.id);
        const result = await uploadDubbingSource(
          path,
          { ...job.settings, filename: source.filename, contentType: Bun.file(path).type },
          {
            request,
            signal,
            checkpoint: job.upload,
            save: async (upload) => {
              job = update({
                upload,
                phase: upload.phase === "queued" ? "submitting" : upload.phase,
                taskId: safeTaskId(upload.taskId) ? upload.taskId : job.taskId,
              });
            },
          },
        );
        if (!safeTaskId(result.taskId))
          throw new Error(
            "Dubbing returned an invalid task identity; inspect history before retrying",
          );
        return update({ phase: "processing", taskId: result.taskId, uploadOwner: undefined });
      } catch (error) {
        if (isClosed()) throw error;
        const phase = ["submitting", "uncertain", "queued"].includes(job.upload?.phase)
          ? "uncertain"
          : job.upload?.phase === "rejected"
            ? "failed"
            : "upload_interrupted";
        update({ phase, error: error.message, uploadOwner: undefined });
        throw error;
      }
    } finally {
      activeWork.delete(uploadOwner.token);
    }
  };
  const reconcileHistory = (requested, data, archiveOwner) =>
    store.write(() => {
      let job = requireJob(requested.id);
      if (job.taskId !== data.id || !needsObservation(job) || !ownsHistory(job)) return job;
      assertObservationAvailable(job.taskId);
      if (!matchesHistory(job.importedHistory, remoteEvidence(data))) return job;
      if (job.phase === "archive_removed" && !matchesRecordedVersion(job, data))
        throw fail("Cloud history has changed since this Dubbing result was saved", 409);
      const previousAt = remoteTime(job.previousRemoteUpdatedAt);
      const observedAt = remoteTime(job.remoteUpdatedAt ?? job.retryRemoteUpdatedAt);
      const incomingAt = remoteTime(data.updated_at);
      const interrupted = job.phase === "download_interrupted";
      if (
        interrupted &&
        job.remoteStatus === "completed" &&
        data.status !== "completed" &&
        (incomingAt === null || observedAt === null || incomingAt <= observedAt)
      )
        return job;
      const incomingUrl = data.result?.audio_url;
      const resultPath = providerAssetPath(incomingUrl);
      const changedResult = job.previousResultAsset
        ? job.previousResultAsset !== providerAssetIdentity(incomingUrl) && Boolean(incomingUrl)
        : job.previousResultPath && resultPath && job.previousResultPath !== resultPath;
      const changedSubtitles =
        job.retryAcknowledged &&
        job.previousSubtitlesAsset &&
        changedAsset(job.previousSubtitlesAsset, data.result?.srt_url);
      const incomingFee = confirmedFee(data.credits_deducted);
      const previousFee = confirmedFee(job.previousCreditsDeducted);
      const changedFee =
        previousFee !== undefined && incomingFee !== undefined && previousFee !== incomingFee;
      const looksLikePreviousResult =
        !job.previousRemoteStatus || data.status === job.previousRemoteStatus;
      const hasNewerTime = incomingAt !== null && previousAt !== null && incomingAt > previousAt;
      const followsObservedProcessing =
        job.phase === "processing" &&
        job.remoteStatus &&
        !isTerminal(job.remoteStatus) &&
        incomingAt !== null &&
        observedAt !== null &&
        incomingAt > observedAt;
      const newCompletion =
        !looksLikePreviousResult ||
        changedResult ||
        changedSubtitles ||
        changedFee ||
        hasNewerTime ||
        followsObservedProcessing;
      const savedResult =
        job.confirmedResult ??
        (job.downloads?.result?.url
          ? {
              audio_url: job.downloads.result.url,
              srt_url: job.downloads.subtitles?.url,
            }
          : undefined);
      const acceptedArchive =
        job.confirmedArchive ??
        (savedResult
          ? {
              result: savedResult,
              source_audio_url: job.downloads?.original?.url,
              updatedAt: job.remoteUpdatedAt ?? null,
              creditsDeducted: job.creditsDeducted ?? null,
              observedTimestamp: job.remoteUpdatedAt ?? null,
              observedFee: job.creditsDeducted ?? null,
              legacyDownloads: job.archiveVersion === undefined,
            }
          : undefined);
      const acceptedAt = remoteTime(acceptedArchive?.observedTimestamp);
      const acceptedFee = confirmedFee(acceptedArchive?.observedFee);
      const acceptedUrl = acceptedArchive?.result?.audio_url;
      const sameAcceptedMedia =
        acceptedUrl &&
        incomingUrl &&
        !changedAsset(acceptedUrl, incomingUrl) &&
        (incomingFee === undefined || acceptedFee === undefined || incomingFee === acceptedFee);
      const refreshArchive = !job.retry || newCompletion;
      const matchesAcceptedObservation =
        (incomingAt !== null && incomingAt === acceptedAt) ||
        (incomingFee !== undefined && incomingFee === acceptedFee);
      const resumingAccepted =
        interrupted &&
        job.remoteStatus === "completed" &&
        data.status === "completed" &&
        acceptedUrl &&
        (acceptedUrl === incomingUrl ||
          (incomingUrl
            ? refreshArchive && !changedAsset(acceptedUrl, incomingUrl)
            : refreshArchive || matchesAcceptedObservation)) &&
        (incomingAt === null || acceptedAt === null || incomingAt === acceptedAt) &&
        (incomingFee === undefined || acceptedFee === undefined || incomingFee === acceptedFee);
      const refreshContext = refreshArchive || acceptedArchive?.legacyDownloads;
      if (
        interrupted &&
        acceptedUrl &&
        data.status === "completed" &&
        !incomingUrl &&
        !resumingAccepted
      )
        return job;
      if (
        resumingAccepted &&
        !refreshContext &&
        (changedAsset(acceptedArchive.result.srt_url, data.result?.srt_url) ||
          changedAsset(
            acceptedArchive.metadata?.original_video_url,
            data.metadata?.original_video_url,
          ) ||
          changedAsset(acceptedArchive.source_audio_url, data.source_audio_url))
      )
        return job;
      const sameTimeCompletion =
        incomingAt === observedAt && job.phase === "processing" && isTerminal(data.status);
      if (
        job.historyRevision !== requested.historyRevision &&
        (incomingAt === null ||
          observedAt === null ||
          incomingAt < observedAt ||
          (incomingAt === observedAt && !sameTimeCompletion))
      )
        return job;
      if (
        incomingAt !== null &&
        incomingAt < Math.max(previousAt ?? -Infinity, observedAt ?? -Infinity)
      )
        return job;
      if (job.retry && isTerminal(data.status) && !newCompletion && !resumingAccepted)
        return job.retryAcknowledged || interrupted
          ? job
          : save({
              ...job,
              phase: "uncertain",
              error:
                "Retry response is unconfirmed and history still shows the previous result. Refresh later; do not submit another paid retry.",
            });
      job = {
        ...job,
        ...(incomingFee !== undefined ? { creditsDeducted: incomingFee } : {}),
        historyRevision: (job.historyRevision ?? 0) + 1,
        ...(incomingAt !== null ? { remoteUpdatedAt: data.updated_at } : {}),
        remoteStatus: data.status,
        progress:
          typeof data.progress === "number"
            ? Math.max(0, Math.min(100, data.progress))
            : job.progress,
        lastCheckedAt: new Date().toISOString(),
      };
      if (remoteFailures.has(data.status))
        return save({
          ...job,
          phase: "failed",
          error:
            typeof data.detail_error === "string"
              ? data.detail_error
              : typeof data.error === "string"
                ? data.error
                : data.status === "failed"
                  ? "GenVoice could not finish this dubbing. Your source and previous recordings are kept."
                  : `GenVoice marked this Dubbing task as ${data.status}.`,
        });
      if (data.status !== "completed") {
        return save({
          ...job,
          phase: "processing",
        });
      }
      return save({
        ...job,
        confirmedResult: undefined,
        confirmedArchive: resumingAccepted
          ? {
              ...acceptedArchive,
              result: {
                audio_url: incomingUrl ?? acceptedUrl,
                srt_url:
                  (refreshContext ? data.result?.srt_url : undefined) ??
                  acceptedArchive.result.srt_url,
              },
              metadata: refreshContext
                ? { ...acceptedArchive.metadata, ...data.metadata }
                : acceptedArchive.metadata,
              source_audio_url:
                (refreshContext ? data.source_audio_url : undefined) ??
                acceptedArchive.source_audio_url,
              observedTimestamp:
                incomingAt === null ? acceptedArchive.observedTimestamp : data.updated_at,
              observedFee: incomingFee ?? acceptedArchive.observedFee,
            }
          : {
              result: sameAcceptedMedia
                ? {
                    ...data.result,
                    srt_url: data.result?.srt_url ?? acceptedArchive.result.srt_url,
                  }
                : data.result,
              metadata: {
                ...data.metadata,
                original_video_url:
                  data.metadata?.original_video_url ??
                  acceptedArchive?.metadata?.original_video_url,
              },
              video: acceptedArchive?.video,
              source_audio_url: data.source_audio_url ?? acceptedArchive?.source_audio_url,
              updatedAt: job.remoteUpdatedAt ?? null,
              creditsDeducted: job.creditsDeducted ?? null,
              observedTimestamp: incomingAt === null ? null : data.updated_at,
              observedFee: incomingFee ?? null,
            },
        phase: "downloading",
        error: job.phase === "archive_removed" ? undefined : job.error,
        archiveOwner,
      });
    });
  const readHistory = async (taskId, signal) => {
    let response;
    try {
      response = await request(`/aidubbing/history/${taskId}`, { signal });
    } catch (error) {
      signal?.throwIfAborted();
      if (transientHistoryStatuses.has(error?.status)) throw new DubbingHistoryUnavailable(error);
      throw error;
    }
    signal?.throwIfAborted();
    const data = parseDubbingTask(response.data);
    if (data.id !== taskId) throw fail("Dubbing history returned a different task identity", 502);
    return data;
  };
  const applyObservation = async (initial, data, signal) => {
    signal?.throwIfAborted();
    const requested = hasUnverifiedDubbingLink(initial)
      ? bindVerifiedLink(initial.id, data.id, data)
      : initial;
    const { id } = requested;
    if (data.status !== "completed") return reconcileHistory(requested, data);
    const archiveOwner = { pid: process.pid, token: randomUUID() };
    activeWork.add(archiveOwner.token);
    const checkpoint = (patch) =>
      store.write(() => {
        const current = requireJob(id);
        if (current.archiveOwner?.token !== archiveOwner.token)
          throw Error("Another Studio resumed this Dubbing archive");
        return save({ ...current, ...patch });
      });
    try {
      const job = reconcileHistory(requested, data, archiveOwner);
      if (job.archiveOwner?.token !== archiveOwner.token) return job;
      const { result, metadata, source_audio_url } = job.confirmedArchive;
      const item = await archive({ ...data, result, metadata, source_audio_url }, job, {
        signal,
        save: checkpoint,
      });
      return checkpoint(completedArchive(item));
    } catch (error) {
      if (!isClosed() && requireJob(id).archiveOwner?.token === archiveOwner.token)
        checkpoint({
          phase: "download_interrupted",
          error: error.message,
          archiveOwner: undefined,
        });
      throw error;
    } finally {
      activeWork.delete(archiveOwner.token);
    }
  };
  const observe = async (id, { signal } = {}) => {
    const requested = requireJob(id);
    if (
      requested.phase === "archive_removed" ||
      !needsObservation(requested) ||
      !ownsHistory(requested)
    )
      return requested;
    if (!safeTaskId(requested.taskId))
      throw fail(
        "No task ID captured. Find and link the existing Dubbing history task before submitting again",
      );
    const data = await readHistory(requested.taskId, signal);
    signal?.throwIfAborted();
    return applyObservation(requested, data, signal);
  };
  const refresh = (id, { signal } = {}) =>
    observeTogether(id, signal, (sharedSignal) => observe(id, { signal: sharedSignal }));
  const assertCanLink = (job, taskId) => {
    if (active.has(job.id) || hasLiveOwner(job.uploadOwner))
      throw fail("Wait for the current upload to finish", 409);
    if (job.taskId && job.taskId !== taskId && !hasUnverifiedDubbingLink(job))
      throw fail("This saved dubbing already has a task identity");
    assertLinkAvailable(taskId);
  };
  const bindVerifiedLink = (id, taskId, data) =>
    store.write(() => {
      const job = requireJob(id);
      assertCanLink(job, taskId);
      if (!matchesLinkSettings(job.settings, data))
        throw fail(
          "Cloud Dubbing settings differ from this job. Use import for this recording.",
          409,
        );
      const sourceName = data.metadata?.source_file_name?.split(/[\\/]/).at(-1);
      if (job.sourceName && sourceName && !sameDubbingSourceName(job.sourceName, sourceName))
        throw fail(
          "Cloud Dubbing used a different source file. Use import for this recording.",
          409,
        );
      return save(
        {
          ...job,
          taskId,
          phase: isUploadReady(job.phase) ? "processing" : job.phase,
          linkedAt: new Date().toISOString(),
          linkVerified: true,
        },
        undefined,
        true,
      );
    });
  const link = async (id, taskId, { signal } = {}) => {
    if (!safeTaskId(taskId)) throw fail("Choose a valid task from Dubbing history");
    assertCanLink(requireJob(id), taskId);
    const data = await readHistory(taskId, signal);
    return applyObservation(bindVerifiedLink(id, taskId, data), data, signal);
  };
  const retry = async (id, { signal, requestId } = {}) => {
    const prior = requireJob(id);
    if (!safeTaskId(prior.taskId)) throw fail("A captured cloud task is required for retry");
    if (hasUnverifiedDubbingLink(prior))
      throw fail("Verify this Dubbing link before starting a paid retry", 409);
    const { revision, history, pending, isCurrentAlias = () => true } = retryState(prior.taskId);
    const claim = { revision };
    if (
      retryingTasks.has(prior.taskId) ||
      pending ||
      active.has(id) ||
      list().some(
        (job) =>
          job.taskId === prior.taskId &&
          (hasLiveOwner(job.uploadOwner) ||
            hasLiveOwner(job.retryOwner) ||
            hasLiveOwner(job.archiveOwner) ||
            (isCurrentAlias(job) &&
              ownsDubbingHistory(job, history) &&
              (blocksDubbingRetry(job) ||
                ["uploading", "submitting", "processing", "uncertain"].includes(job.phase)))),
      )
    )
      throw fail("This cloud task already has an active or unconfirmed attempt", 409);
    active.add(id);
    retryingTasks.add(prior.taskId);
    const nextId = `dub_${randomUUID()}`;
    const retryOwner = { pid: process.pid, token: nextId };
    const settle = (patch) =>
      store.write(() => {
        const current = requireJob(nextId);
        if (current.phase !== "retrying" || current.retryOwner?.token !== nextId) return current;
        return save({ ...current, ...patch, retryOwner: undefined });
      });
    try {
      const response = await request(`/aidubbing/history/${prior.taskId}`, { signal }),
        data = parseDubbingTask(response.data);
      signal?.throwIfAborted();
      if (data.id !== prior.taskId)
        throw fail("Dubbing history returned a different task identity", 502);
      if (!isTerminal(data.status))
        throw fail("Wait until the current cloud task finishes before retrying", 409);
      if (data.status !== "completed" && data.status !== "failed")
        throw fail(`GenVoice does not offer a paid repeat when task status is ${data.status}`, 409);
      activeWork.add(nextId);
      save(
        {
          id: nextId,
          taskId: prior.taskId,
          settings: structuredClone(prior.settings),
          sourceName: prior.sourceName,
          durationSeconds: prior.durationSeconds,
          estimatedCredits: data.credits_deducted ?? prior.estimatedCredits,
          createdAt: new Date().toISOString(),
          phase: "retrying",
          progress: 0,
          retry: true,
          ...(requestId && { requestId }),
          retryOwner,
          previousJobId: prior.id,
          previousClaimId: claim.revision,
          previousRemoteUpdatedAt: data.updated_at,
          previousRemoteStatus: data.status,
          previousResultAsset: providerAssetIdentity(data.result?.audio_url),
          previousResultPath: providerAssetPath(data.result?.audio_url),
          previousSubtitlesAsset: providerAssetIdentity(data.result?.srt_url),
          previousCreditsDeducted: confirmedFee(data.credits_deducted) ?? null,
          retryAcknowledged: false,
          retryDispatchStarted: false,
        },
        claim,
      );
      try {
        if (signal?.aborted) return settle({ phase: "failed", error: retryInterrupted });
        store.mutate("dubbing-jobs", (rows) => {
          const job = rows.find((row) => row.id === nextId);
          job.retryDispatchStarted = true;
        });
        const result = await request(`/aidubbing/history/${prior.taskId}/retry`, {
          method: "POST",
          signal,
        });
        if ((result.data.task_id ?? result.data.id) !== prior.taskId)
          throw Error("Dubbing retry returned no matching task identity");
        return settle({ phase: "processing", retryAcknowledged: true });
      } catch (error) {
        if (isClosed()) throw error;
        return settle({
          phase: [401, 402, 403, 404, 409, 422].includes(error.status) ? "failed" : "uncertain",
          error: error.message,
        });
      }
    } finally {
      activeWork.delete(nextId);
      retryingTasks.delete(prior.taskId);
      active.delete(id);
    }
  };
  const adoptTask = (task) => {
    if (!safeTaskId(task.id)) throw fail("Invalid Dubbing history task");
    const { history: latestRetry, pending, historyJob } = retryState(task.id);
    if (latestRetry === DUBBING_HISTORY_UNKNOWN) throw fail(DUBBING_HISTORY_MESSAGE, 409);
    const owned = list().filter(
      (job) =>
        job.taskId === task.id &&
        !hasUnverifiedDubbingLink(job) &&
        ownsDubbingHistory(job, latestRetry),
    );
    const evidence = remoteEvidence(task);
    const matchesArchivedResult = (job) =>
      !["completed", "archive_removed"].includes(job.phase) || matchesRecordedVersion(job, task);
    const current = owned.find((job) => job.id === latestRetry);
    const owner = current ?? (latestRetry ? historyJob?.() : undefined);
    const ownerHistory = owner ? historyEvidence(owner) : undefined;
    const ownerAt = remoteTime(ownerHistory?.timestamp);
    const taskAt = remoteTime(evidence.timestamp);
    const newerResult =
      ["completed", "archive_removed"].includes(owner?.phase) &&
      task.status === "completed" &&
      ownerAt !== null &&
      taskAt !== null &&
      taskAt > ownerAt;
    if (current && !newerResult) {
      if (!matchesArchivedResult(current))
        throw fail("Cloud history no longer matches the saved retry result", 409);
      return current;
    }
    const importedHistory = newerResult ? evidence : ownerHistory;
    const existing = owned.find(
      (job) =>
        (!newerResult || remoteTime(job.importedHistory?.timestamp) === taskAt) &&
        matchesHistory(importedHistory, historyEvidence(job)) &&
        matchesArchivedResult(job),
    );
    if (existing) return existing;
    if (latestRetry && pending)
      throw fail("Finish the existing Dubbing retry before importing its result", 409);
    if (latestRetry && historyJob && !owner) throw fail(DUBBING_HISTORY_MESSAGE, 409);
    if (!matchesHistory(importedHistory, evidence))
      throw fail(
        "Cloud history still shows another Dubbing attempt. Refresh it before importing.",
        409,
      );
    if (!MODELS[task.provider] || !task.voice_id || !task.source_lang || !task.target_lang)
      throw fail("Dubbing history has incomplete provider, voice or language settings", 502);
    return save({
      id: `dub_${randomUUID()}`,
      taskId: task.id,
      phase: "processing",
      settings: {
        sourceLanguage: task.source_lang,
        targetLanguage: task.target_lang,
        provider: task.provider,
        voiceId: task.voice_id,
        voiceName: task.metadata?.voice_name,
        modelId: MODELS[task.provider],
      },
      sourceName: task.metadata?.source_file_name,
      createdAt: typeof task.created_at === "string" ? task.created_at : new Date().toISOString(),
      progress: 0,
      imported: true,
      importedRetryId: latestRetry ?? undefined,
      importedHistory,
      creditsDeducted: importedHistory?.fee,
    });
  };
  const adopt = (raw) => adoptTask(parseDubbingTask(raw));
  const importObserved = async (raw, { signal } = {}) => {
    signal?.throwIfAborted();
    const task = parseDubbingTask(raw);
    const job = adoptTask(task);
    if (!needsObservation(job) || !ownsHistory(job)) return job;
    return applyObservation(job, task, signal);
  };
  return {
    list,
    get,
    prepare,
    submit,
    refresh,
    link,
    retry,
    adopt,
    importObserved,
  };
}
