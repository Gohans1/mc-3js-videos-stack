import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { basename, extname, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { bisector } from "./bisect.mjs";
import { isPidAlive } from "./chrome-profile.mjs";
import { readArchiveCollection } from "./voice-playground-archive.mjs";
import {
  DUBBING_SOURCE_EXTENSIONS,
  matchesDubbingSourceFile,
  parseDubbingTask,
} from "./voice-playground-dubbing-contract.ts";
import {
  blocksDubbingRetry,
  canSubmitDubbing,
  createDubbingJobs,
  DUBBING_HISTORY_MESSAGE,
  DUBBING_HISTORY_UNKNOWN,
  DubbingHistoryUnavailable,
  hasLiveOwner as hasLiveDubbingOwner,
  hasUnverifiedDubbingLink,
  matchesDubbingRecording,
  ownsDubbingHistory,
  ownsDubbingSubmission,
  retryWasRejected,
  shareDubbingOperation,
} from "./voice-playground-dubbing-jobs.mjs";
import {
  createDubbingArchiver,
  probeDubbingMedia,
  withDubbingWave,
} from "./voice-playground-dubbing-media.mjs";
import { createDubbingSources } from "./voice-playground-dubbing-sources.mjs";

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const safeTask = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(id);
const insertReadyAttempt = bisector((rank) => -rank).left;
const deletingTasks = new Set();
const undeleted = (row) => row.phase === "deleting" || row.phase === "uncertain";
const deletionOwnerIsActive = (owner) =>
  owner && (owner.pid === process.pid ? deletingTasks.has(owner.token) : isPidAlive(owner.pid));
const deletionUnresolved = "Cloud deletion is unresolved. Finish it before using this task.";
class DubbingDeletionInProgress extends Error {
  status = 409;
}

export function createPlaygroundDubbing({
  scope,
  projectKey,
  storageDir,
  metadata,
  shared,
  request,
  download,
  saveItem,
  listArchivedItems,
  apiBase,
  getController,
  assertVoiceAvailable = () => {},
  emit = () => {},
  pollMs = 3000,
  maxWatchMs = 30 * 60_000,
  ensureStorage = () => {},
}) {
  let library,
    closed = false;
  const shutdown = new AbortController(),
    pending = new Map(),
    copyTogether = shareDubbingOperation();
  const workspaceSignal = (signal) =>
    signal ? AbortSignal.any([shutdown.signal, signal]) : shutdown.signal;
  const bindings = () => shared().list("dubbing-bindings");
  const isLocalProject = (binding) => scope === "project" && binding.projectKey === projectKey;
  const readBoundJobs = (binding) => {
    if (binding.scope === "global") return shared().list("dubbing-jobs");
    if (isLocalProject(binding)) return metadata().list("dubbing-jobs");
    const owner = binding.projectKey;
    if (typeof owner !== "string" || !isAbsolute(owner)) return [];
    return [owner, join(owner, "voice", "playground")].flatMap((dir) => {
      try {
        return readArchiveCollection(dir, "dubbing-jobs") ?? [];
      } catch {
        return [];
      }
    });
  };
  const boundJob = (binding, jobsByOwner = new Map()) => {
    const key = binding.scope === "global" ? "global" : `project:${binding.projectKey}`;
    if (!jobsByOwner.has(key))
      jobsByOwner.set(key, new Map(readBoundJobs(binding).map((job) => [job.id, job])));
    return jobsByOwner.get(key).get(binding.jobId);
  };
  const taskAttempts = (taskId, rows = bindings(), jobsByOwner = new Map()) => {
    const attempts = new Map();
    for (const binding of rows) {
      if (binding.taskId !== taskId) continue;
      const { scope, retry, retryPending, retryRejected } = binding;
      const job =
        scope === "global" ||
        binding.attemptCreatedAt === undefined ||
        (retry === false && retryPending && binding.importedRetryId === undefined) ||
        [retry, retryPending, retryRejected].some((field) => typeof field !== "boolean")
          ? boundJob(binding, jobsByOwner)
          : undefined;
      const foreignProject = scope === "project" && !isLocalProject(binding);
      const at = Date.parse(job?.updatedAt ?? binding.stateUpdatedAt);
      const created = Date.parse(job?.createdAt ?? binding.attemptCreatedAt);
      const attempt = {
        binding,
        retry: job
          ? Boolean(job.retry)
          : (retry ?? (foreignProject ? DUBBING_HISTORY_UNKNOWN : false)),
        pending: job ? blocksDubbingRetry(job) : (retryPending ?? foreignProject),
        rejected: job ? retryWasRejected(job) : Boolean(retryRejected),
        at: Number.isFinite(at) ? at : -Infinity,
        stateRevision: (job ? job.stateRevision : binding.stateRevision) ?? 0,
        createdAt: Number.isFinite(created) ? created : null,
        previousClaimId: job?.previousClaimId ?? binding.previousClaimId,
        importedRetryId: job?.importedRetryId ?? binding.importedRetryId ?? null,
        retryOwner: job ? job.retryOwner : binding.retryOwner,
        archiveOwner: job ? job.archiveOwner : binding.archiveOwner,
      };
      const prior = attempts.get(binding.jobId);
      if (prior) {
        attempt.createdAt = prior.createdAt ?? attempt.createdAt;
        prior.createdAt = attempt.createdAt;
        attempt.previousClaimId = prior.previousClaimId ?? attempt.previousClaimId;
        prior.previousClaimId = attempt.previousClaimId;
      }
      if (
        !prior ||
        (attempt.retry !== DUBBING_HISTORY_UNKNOWN &&
          (prior.retry === DUBBING_HISTORY_UNKNOWN ||
            attempt.stateRevision > prior.stateRevision ||
            (attempt.stateRevision === prior.stateRevision && attempt.at >= prior.at)))
      ) {
        attempts.set(binding.jobId, attempt);
      }
    }
    const observedOrder = [...attempts.values()];
    const dated = observedOrder
      .filter((attempt) => attempt.createdAt !== null)
      .sort((a, b) => a.createdAt - b.createdAt);
    let position = 0;
    const chronological = observedOrder.map((attempt) =>
      attempt.createdAt === null ? attempt : dated[position++],
    );
    const successors = new Map(),
      ready = [];
    for (const [rank, attempt] of chronological.entries()) {
      if (!attempts.has(attempt.previousClaimId)) {
        ready.push(rank);
        continue;
      }
      const blocked = successors.get(attempt.previousClaimId);
      if (blocked) blocked.push(rank);
      else successors.set(attempt.previousClaimId, [rank]);
    }
    if (!successors.size) return chronological;
    ready.reverse();
    const ordered = [];
    while (ready.length) {
      const attempt = chronological[ready.pop()];
      ordered.push(attempt);
      for (const rank of successors.get(attempt.binding.jobId) ?? [])
        ready.splice(insertReadyAttempt(ready, -rank), 0, rank);
    }
    return ordered.length === chronological.length ? ordered : chronological;
  };
  const historyOwner = (attempts) => {
    const owner = attempts.findLast(
      ({ retry, rejected }) => retry === DUBBING_HISTORY_UNKNOWN || (retry && !rejected),
    );
    if (owner?.retry === DUBBING_HISTORY_UNKNOWN) return DUBBING_HISTORY_UNKNOWN;
    return owner?.binding.jobId ?? null;
  };
  const historyRetryRevision = (taskId, rows, jobsByOwner) =>
    historyOwner(taskAttempts(taskId, rows, jobsByOwner));
  const retryState = (taskId, rows) => {
    const jobsByOwner = new Map();
    const attempts = taskAttempts(taskId, rows, jobsByOwner);
    const history = historyOwner(attempts);
    const aliases = new Map(attempts.map(({ binding }) => [binding.jobId, binding]));
    return {
      history,
      revision: attempts.findLast(({ retry }) => retry === true)?.binding.jobId ?? null,
      pending:
        history === DUBBING_HISTORY_UNKNOWN ||
        attempts.some(
          (attempt) =>
            attempt.pending &&
            (attempt.retry ? attempt.binding.jobId : attempt.importedRetryId) === history,
        ),
      dispatching: attempts.some(({ retryOwner }) => hasLiveDubbingOwner(retryOwner)),
      archiving: attempts.some(({ archiveOwner }) => hasLiveDubbingOwner(archiveOwner)),
      historyJob() {
        const binding = aliases.get(history);
        return binding && boundJob(binding, jobsByOwner);
      },
      isCurrentAlias(job) {
        const binding = aliases.get(job.id);
        return (
          !binding || (binding.scope === scope && (scope === "global" || isLocalProject(binding)))
        );
      },
    };
  };
  const allowedBinding = (binding) => binding.scope === "global" || isLocalProject(binding);
  const visible = (taskId) => {
    const owned = bindings().filter((binding) => binding.taskId === taskId);
    return (
      !owned.length ||
      owned.some(allowedBinding) ||
      shared()
        .list("items")
        .some((item) => item.dubbing?.taskId === taskId)
    );
  };
  const requireVisible = (taskId) => {
    if (!safeTask(taskId)) throw fail("Invalid Dubbing task ID");
    if (scope === "project") getLibrary();
    if (!visible(taskId))
      throw fail(
        "This Dubbing belongs to another project; add its recording to Global there first",
        403,
      );
  };
  const deletion = (taskId) =>
    shared()
      .list("dubbing-deletions")
      .find((row) => row.taskId === taskId);
  const deleted = (taskId) => {
    const row = deletion(taskId);
    return row ? !undeleted(row) : false;
  };
  const deletedTaskIds = () =>
    new Set(
      shared()
        .list("dubbing-deletions")
        .filter((row) => !undeleted(row))
        .map((row) => row.taskId),
    );
  const assertCloudAvailable = (taskId, deletedStatus = 409) => {
    const row = deletion(taskId);
    if (!row) return;
    if (row.phase === "deleting" && deletionOwnerIsActive(row.owner))
      throw new DubbingDeletionInProgress(deletionUnresolved);
    if (undeleted(row)) throw fail(deletionUnresolved, 409);
    throw fail("Cloud task deleted; use its local recording", deletedStatus);
  };
  const bindingFor = (job, ownerScope = scope) => ({
    taskId: job.taskId,
    jobId: job.id,
    scope: ownerScope,
    ...(ownerScope === "project" ? { projectKey } : {}),
    retry: Boolean(job.retry),
    ownsSubmission: ownsDubbingSubmission(job),
    retryPending: blocksDubbingRetry(job),
    retryRejected: retryWasRejected(job),
    stateUpdatedAt: job.updatedAt,
    stateRevision: job.stateRevision,
    attemptCreatedAt: job.createdAt,
    previousClaimId: job.previousClaimId,
    importedRetryId: job.importedRetryId ?? null,
    retryOwner: job.retryOwner,
    archiveOwner: job.archiveOwner,
  });
  const bindJob = (rows, job, restoring = false) => {
    const matches = (row) =>
      row.jobId === job.id &&
      row.scope === scope &&
      (scope === "global" || row.projectKey === projectKey);
    if (hasUnverifiedDubbingLink(job)) {
      for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i])) rows.splice(i, 1);
      return;
    }
    const binding = bindingFor(job);
    const index = rows.findIndex(matches);
    if (index < 0) rows.push(binding);
    else {
      const prior = rows[index];
      const newerRevision = (prior.stateRevision ?? 0) > (binding.stateRevision ?? 0);
      const newerLegacyState =
        restoring &&
        (prior.stateRevision ?? 0) === (binding.stateRevision ?? 0) &&
        Date.parse(prior.stateUpdatedAt) > Date.parse(binding.stateUpdatedAt);
      if (!newerRevision && !newerLegacyState) rows[index] = binding;
      for (let i = rows.length - 1; i > index; i--) if (matches(rows[i])) rows.splice(i, 1);
    }
  };
  const getLibrary = () => {
    if (closed) throw new Error("Dubbing workspace closed; continue from saved progress");
    if (library) return library;
    ensureStorage();
    const sources = createDubbingSources({
      dir: storageDir,
      store: metadata(),
      probe: probeDubbingMedia,
      isClosed: () => closed,
    });
    const archive = createDubbingArchiver({
      dir: storageDir,
      scope,
      sourceFor: async (job, options) => {
        if (!job.settings.sourceId) return undefined;
        const source = await sources.inspect(job.settings.sourceId, options);
        return { ...source, path: sources.path(source.id) };
      },
      download,
      saveItem: async (item) => {
        if (closed) throw Error("Dubbing workspace closed");
        return saveItem(item);
      },
      apiBase,
    });
    const jobs = createDubbingJobs({
      store: metadata(),
      sources,
      request,
      archive,
      assertLinkAvailable: (taskId) => {
        requireVisible(taskId);
        assertCloudAvailable(taskId, 404);
      },
      assertObservationAvailable: assertCloudAvailable,
      listArchivedItems,
      isClosed: () => closed,
      emit: (payload) => emit({ ...payload, job: { ...payload.job, scope } }),
      retryState,
      historyRetryRevision,
      onBindBatch: (jobs, restoring) =>
        shared().mutate("dubbing-bindings", (rows) => {
          if (restoring && scope === "project") {
            const globalJobs = shared().list("dubbing-jobs");
            const unverified = new Set(
              globalJobs.filter(hasUnverifiedDubbingLink).map((job) => job.id),
            );
            for (let i = rows.length - 1; i >= 0; i--)
              if (rows[i].scope === "global" && unverified.has(rows[i].jobId)) rows.splice(i, 1);
            const knownGlobalJobs = new Set(
              rows.filter((row) => row.scope === "global").map((row) => row.jobId),
            );
            for (const job of globalJobs.toReversed()) {
              if (
                job.taskId &&
                job.phase !== "retrying" &&
                !unverified.has(job.id) &&
                !knownGlobalJobs.has(job.id)
              )
                rows.push(bindingFor(job, "global"));
            }
          }
          for (const job of jobs) bindJob(rows, job, restoring);
        }),
      onBind: (job, claimRetry, verifyLink) =>
        shared().mutate("dubbing-bindings", (rows) => {
          if (hasLiveDubbingOwner(job.archiveOwner)) assertCloudAvailable(job.taskId);
          if (claimRetry) {
            assertCloudAvailable(job.taskId);
            const { revision, pending } = retryState(job.taskId, rows);
            if (revision !== claimRetry.revision || pending)
              throw fail("This cloud task already has an active or unconfirmed attempt", 409);
          }
          if (verifyLink) {
            const knownJobs = new Map();
            const hasOtherOwner = rows.some(
              (binding) =>
                binding.taskId === job.taskId &&
                binding.jobId !== job.id &&
                (binding.ownsSubmission || ownsDubbingSubmission(boundJob(binding, knownJobs))),
            );
            if (hasOtherOwner)
              throw fail("That Cloud Dubbing task already belongs to another paid submission", 409);
          }
          bindJob(rows, job);
        }),
    });
    return (library = { sources, jobs });
  };
  const scoped = (job, historyOf = historyRetryRevision, isDeleted = deleted) => {
    if (!job) return undefined;
    const record = { ...job, scope };
    if (!job.taskId || (job.phase === "completed" && job.itemId)) return record;
    if (isDeleted(job.taskId))
      return {
        ...record,
        phase: "unavailable",
        error: "Cloud task deleted; archived recordings and sources are kept",
      };
    const history = historyOf(job.taskId);
    const observing = ["processing", "uncertain", "downloading", "download_interrupted"].includes(
      job.phase,
    );
    if (history === DUBBING_HISTORY_UNKNOWN)
      return {
        ...record,
        ...(observing ? { phase: "unavailable" } : {}),
        error: DUBBING_HISTORY_MESSAGE,
      };
    if (observing && !ownsDubbingHistory(job, history))
      return {
        ...record,
        phase: "superseded",
        error: "A newer attempt owns this cloud task. Open the newer job or use Cloud recovery.",
      };
    return record;
  };
  const getDubbing = (id) => scoped(getLibrary().jobs.get(id));
  const refreshDubbing = async (id, options = {}) => {
    const job = getDubbing(id);
    if (!job) throw fail("Dubbing job not found in this library", 404);
    if (["unavailable", "superseded"].includes(job.phase)) return job;
    if (job.taskId && !["completed", "archive_removed"].includes(job.phase))
      assertCloudAvailable(job.taskId);
    const signal = workspaceSignal(options.signal);
    return scoped(await getLibrary().jobs.refresh(id, { signal }));
  };
  const watch = async (id, signal) => {
    let wait = pollMs;
    while (!closed) {
      try {
        const job = await refreshDubbing(id, { signal });
        if (
          [
            "completed",
            "archive_removed",
            "failed",
            "uncertain",
            "unavailable",
            "superseded",
          ].includes(job.phase)
        )
          return job;
        wait = pollMs;
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof DubbingDeletionInProgress) wait = pollMs;
        else if (error instanceof DubbingHistoryUnavailable)
          wait = Math.min(wait * 2, Math.max(pollMs, 30_000));
        else throw error;
      }
      await delay(wait, undefined, { signal });
    }
  };
  const track = (id, work) => {
    if (pending.has(id)) throw fail("This Dubbing is already running", 409);
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(maxWatchMs)]);
    const operation = work(signal)
      .then((job) =>
        job.taskId && !["failed", "uncertain"].includes(job.phase) ? watch(id, signal) : job,
      )
      .catch((error) => {
        if (!closed) emit({ type: "dubbing-observation", id, error: error.message, scope });
      })
      .finally(() => pending.delete(id));
    pending.set(id, operation);
  };
  const schedule = (id, work) => {
    track(id, work);
    return getDubbing(id);
  };
  const observeProcessing = (job, firstDelayMs = 0) => {
    if (job.phase !== "processing" || pending.has(job.id)) return scoped(job);
    return schedule(job.id, async (signal) => {
      if (firstDelayMs > 0) await delay(firstDelayMs, undefined, { signal });
      return job;
    });
  };
  const historyLookup = (rows) => {
    const byTask = new Map();
    for (const binding of rows) {
      const known = byTask.get(binding.taskId);
      if (known) known.push(binding);
      else byTask.set(binding.taskId, [binding]);
    }
    const histories = new Map(),
      jobsByOwner = new Map();
    return (taskId) => {
      if (!histories.has(taskId))
        histories.set(taskId, historyRetryRevision(taskId, byTask.get(taskId) ?? [], jobsByOwner));
      return histories.get(taskId);
    };
  };
  const listDubbing = ({ includeGlobal = false } = {}) => {
    const jobs = getLibrary().jobs.list();
    const historyOf = historyLookup(bindings());
    const removed = deletedTaskIds();
    return [
      ...jobs.map((job) => scoped(job, historyOf, (taskId) => removed.has(taskId))),
      ...(includeGlobal && scope === "project"
        ? getController().forScope("global").listDubbing()
        : []),
    ];
  };
  const resumeDubbingObservations = () => {
    for (const job of listDubbing()) {
      if (
        job.phase === "processing" &&
        safeTask(job.taskId) &&
        !hasUnverifiedDubbingLink(job) &&
        !pending.has(job.id)
      )
        track(job.id, async () => job);
    }
  };
  const prepareDubbing = (input) => {
    assertVoiceAvailable(input.provider ?? "minimax", input.voiceId);
    return scoped(getLibrary().jobs.prepare(input));
  };
  const submitDubbing = (id) => {
    const job = getDubbing(id);
    if (!job) throw fail("Dubbing job not found in this library", 404);
    if (!canSubmitDubbing(job))
      throw fail(
        "This dubbing was already submitted; inspect its saved task before paying again",
        409,
      );
    return schedule(id, (signal) => getLibrary().jobs.submit(id, { signal }));
  };
  const listCloudDubbing = async ({ page = 0, pageSize = 30, signal: callerSignal } = {}) => {
    const signal = workspaceSignal(callerSignal);
    signal.throwIfAborted();
    const { jobs } = getLibrary();
    const { data } = await request(`/aidubbing/history?page_size=${pageSize}&page=${page}`, {
      signal,
    });
    signal.throwIfAborted();
    if (!Array.isArray(data.tasks)) throw Error("Invalid Dubbing history response");
    const bound = new Set(),
      accessible = new Set();
    const local = jobs.list();
    const rows = bindings();
    for (const binding of rows) {
      bound.add(binding.taskId);
      if (allowedBinding(binding)) accessible.add(binding.taskId);
    }
    const removed = deletedTaskIds();
    let copied;
    const canSee = (taskId) => {
      if (!bound.has(taskId) || accessible.has(taskId)) return true;
      copied ??= new Set(
        shared()
          .list("items")
          .map((item) => item.dubbing?.taskId),
      );
      return copied.has(taskId);
    };
    const tasks = data.tasks
      .map(parseDubbingTask)
      .filter((task) => safeTask(task.id) && !removed.has(task.id) && canSee(task.id));
    const lookup = new Map(tasks.map((task) => [task.id, task]));
    const historyOf = historyLookup(rows);
    for (const job of local) {
      if (job.phase !== "completed" || !job.itemId) continue;
      const task = lookup.get(job.taskId);
      if (task?.status !== "completed" || task.recordingJobId) continue;
      if (matchesDubbingRecording(job, task, historyOf(task.id))) task.recordingJobId = job.id;
    }
    return { tasks, hasMore: Boolean(data.has_more) };
  };
  const importDubbing = async (taskId, { signal: callerSignal } = {}) => {
    requireVisible(taskId);
    assertCloudAvailable(taskId);
    const signal = workspaceSignal(callerSignal);
    signal.throwIfAborted();
    const { data } = await request(`/aidubbing/history/${taskId}`, { signal });
    signal.throwIfAborted();
    requireVisible(taskId);
    assertCloudAvailable(taskId);
    if (data.id !== taskId) throw Error("Dubbing history returned another task");
    return observeProcessing(await getLibrary().jobs.importObserved(data, { signal }), pollMs);
  };
  const linkDubbing = async (id, taskId, options = {}) => {
    const job = await getLibrary().jobs.link(id, taskId, {
      signal: workspaceSignal(options.signal),
    });
    return observeProcessing(job, pollMs);
  };
  const retryDubbing = async (id, options = {}) => {
    const job = getDubbing(id);
    if (!job) throw fail("Dubbing job not found", 404);
    assertCloudAvailable(job.taskId);
    const retry = await getLibrary().jobs.retry(id, {
      ...options,
      signal: workspaceSignal(options.signal),
    });
    return observeProcessing(retry);
  };
  const deleteCloudDubbing = async (id) => {
    const job = getDubbing(id);
    if (!job) throw fail("Dubbing job not found", 404);
    if (hasUnverifiedDubbingLink(job))
      throw fail("Verify this Dubbing link before deleting its Cloud task", 409);
    requireVisible(job.taskId);
    const taskId = job.taskId;
    const owner = { pid: process.pid, token: randomUUID() };
    const settle = (phase, previous) =>
      shared().mutate("dubbing-deletions", (rows) => {
        const index = rows.findIndex(
          (row) => row.taskId === taskId && row.owner?.token === owner.token,
        );
        if (index < 0) return;
        if (phase === "restore") {
          if (previous) rows[index] = { taskId, phase: "uncertain" };
          else rows.splice(index, 1);
          return;
        }
        rows[index] =
          phase === "deleted"
            ? { taskId, phase, deletedAt: new Date().toISOString() }
            : { taskId, phase };
      });
    deletingTasks.add(owner.token);
    try {
      const claimed = shared().mutate("dubbing-deletions", (rows) => {
        const index = rows.findIndex((row) => row.taskId === taskId);
        const saved = rows[index];
        if (saved && !undeleted(saved)) return undefined;
        const { dispatching, archiving } = retryState(taskId);
        if (deletionOwnerIsActive(saved?.owner) || dispatching || archiving)
          throw fail("A cloud operation is already running for this Dubbing task", 409);
        const next = { taskId, phase: "deleting", owner };
        if (index < 0) rows.push(next);
        else rows[index] = next;
        return { previous: saved };
      });
      if (claimed) {
        try {
          await request(`/aidubbing/history/${taskId}`, {
            method: "DELETE",
            signal: shutdown.signal,
          });
        } catch (error) {
          if (error.status !== 404) {
            settle(
              [400, 401, 403, 405, 422].includes(error.status) ? "restore" : "uncertain",
              claimed.previous,
            );
            throw error;
          }
        }
        settle("deleted");
      }
    } finally {
      deletingTasks.delete(owner.token);
    }
    emit({ type: "dubbing", job: getDubbing(id) });
    return getDubbing(id);
  };
  const stageDubbingFile = async (file, { sourceId, sourceRef, signal } = {}) => {
    signal?.throwIfAborted();
    const sources = getLibrary().sources;
    const source = sourceId
      ? sources.get(sourceId)
      : await sources.init({
          filename: file.name,
          bytes: file.size,
          lastModified: file.lastModified,
          sourceRef,
        });
    if (!source || !matchesDubbingSourceFile(source, file))
      throw fail("Reselect the same original file to continue uploading");
    for (let index = 0; index < Math.ceil(file.size / source.chunkSize); index++) {
      signal?.throwIfAborted();
      await sources.append(
        source.id,
        index,
        file.slice(index * source.chunkSize, Math.min(file.size, (index + 1) * source.chunkSize)),
      );
    }
    signal?.throwIfAborted();
    return sources.complete(source.id);
  };
  const stageDubbingRecording = (itemId, { asset = "audio", signal: callerSignal } = {}) => {
    const sourceRef = `${itemId}:${asset}`;
    return copyTogether(sourceRef, workspaceSignal(callerSignal), async (signal) => {
      const sources = getLibrary().sources;
      const existing = sources.list().find((source) => source.sourceRef === sourceRef);
      if (existing?.phase === "prepared") return existing;
      const controller = getController(),
        item = controller.getItem(itemId);
      if (!item) throw fail("Recording not found in this library", 404);
      const path =
        asset === "source"
          ? controller.dubbingAsset(itemId, "source")
          : controller.audioFile(item.audioFile);
      if (!path || !(await Bun.file(path).exists()))
        throw fail("This recording has no saved source for Dubbing", 404);
      const lastModified = Bun.file(path).lastModified;
      const extension = extname(path).toLowerCase();
      const native = DUBBING_SOURCE_EXTENSIONS.includes(extension);
      const originalName = asset === "source" ? item.dubbing?.sourceName : undefined;
      const label = originalName
        ? basename(originalName, extname(originalName))
        : String(item.title || item.id)
            .replace(/[<>:"/\\|?*]/g, " ")
            .trim()
            .slice(0, 160);
      const filename = existing?.filename ?? `${label}${native ? extension : ".wav"}`;
      const stage = (filePath) =>
        stageDubbingFile(new File([Bun.file(filePath)], filename, { lastModified }), {
          sourceId: existing?.id,
          sourceRef,
          signal,
        });
      return native ? stage(path) : withDubbingWave(path, signal, stage);
    });
  };
  const retainDubbingTemplateSource = async (draft) => {
    const id = draft.dubbing?.sourceId;
    if (!id || getLibrary().sources.get(id)?.phase === "prepared") return draft;
    const sourceScope = scope === "project" ? "global" : "project";
    const copy = await stageDubbingSourceCopy(id, sourceScope).catch((error) => {
      if (error.status === 404)
        throw fail("Original Dubbing template source is unavailable; select its file again");
      throw error;
    });
    return { ...draft, dubbing: { ...draft.dubbing, sourceId: copy.id } };
  };
  const stageDubbingSourceCopy = (id, sourceScope, { signal: callerSignal } = {}) => {
    const sourceRef = `source:${sourceScope}:${id}`;
    return copyTogether(sourceRef, workspaceSignal(callerSignal), async (signal) => {
      const sources = getLibrary().sources;
      const existing = sources.list().find((source) => source.sourceRef === sourceRef);
      if (existing?.phase === "prepared") {
        const file = statSync(sources.path(existing.id), { throwIfNoEntry: false });
        if (file?.isFile() && file.size === existing.bytes) return existing;
      }
      const other = getController().forScope(sourceScope),
        source = other.getDubbingSource(id);
      if (source?.phase !== "prepared")
        throw fail("The original source is unavailable; choose its file again", 404);
      if (sourceScope === scope) return source;
      return stageDubbingFile(
        new File([Bun.file(other.dubbingSourcePath(id))], source.filename, {
          lastModified: source.lastModified,
        }),
        { sourceId: existing?.phase === "prepared" ? undefined : existing?.id, sourceRef, signal },
      );
    });
  };
  return {
    getDubbing,
    listDubbing,
    prepareDubbing,
    submitDubbing,
    refreshDubbing,
    resumeDubbingObservations,
    listCloudDubbing,
    importDubbing,
    linkDubbing,
    retryDubbing,
    deleteCloudDubbing,
    stageDubbingFile,
    stageDubbingRecording,
    stageDubbingSourceCopy,
    retainDubbingTemplateSource,
    initDubbingSource: (input) => getLibrary().sources.init(input),
    getDubbingSource: (id) => getLibrary().sources.get(id),
    appendDubbingSource: (id, index, chunk) => getLibrary().sources.append(id, index, chunk),
    completeDubbingSource: (id) => getLibrary().sources.complete(id),
    dubbingSourcePath: (id) => getLibrary().sources.path(id),
    waitForDubbing: () => Promise.allSettled(pending.values()),
    closeDubbing: () => {
      closed = true;
      shutdown.abort(new Error("Dubbing workspace closed; continue from saved progress"));
    },
  };
}
