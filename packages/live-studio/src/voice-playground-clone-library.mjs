import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { basename, extname, join } from "node:path";

import { isPidAlive } from "./chrome-profile.mjs";
import { submitCloneRecord } from "./voice-playground-clone-protocol.mjs";
import { visibleCloudClones } from "./voice-playground-clone-view.mjs";
import { providerAssetPath } from "./voice-playground-text.mjs";

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const safeId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id);
const clonePhase = (status) =>
  status === "done" ? "ready" : status === "failed" ? "failed" : "processing";
const activeSubmissions = new Set();
const liveSubmission = (run, record) => {
  const owner = run?.ownerPid ? { pid: run.ownerPid, token: run.revision } : record.submissionOwner;
  return (
    owner &&
    (owner.pid === process.pid ? activeSubmissions.has(owner.token) : isPidAlive(owner.pid))
  );
};
const sameObservation = (left, right) =>
  left?.revision === right?.revision && left?.observation === right?.observation;
const previewFingerprint = (at, url, credits) =>
  createHash("sha256")
    .update(JSON.stringify([at, url, credits]))
    .digest("hex");
const readyObservationMatches = (current, { run, result }) =>
  current?.revision === run?.revision &&
  current?.phase === "ready" &&
  result?.phase === "ready" &&
  current.readyFingerprint === result.fingerprint;
const acceptsObservation = (current, observation) => {
  const incomingAt = Date.parse(observation.result?.at);
  const confirmedAt = Date.parse(current?.remoteUpdatedAt);
  if (
    current?.phase === "ready" &&
    current.readyFingerprint &&
    observation.result?.phase === "processing" &&
    incomingAt === confirmedAt
  )
    return false;
  if (sameObservation(current, observation.run) || readyObservationMatches(current, observation))
    return true;
  if (current?.revision !== observation.run?.revision) return false;
  return (
    incomingAt > confirmedAt ||
    (incomingAt === confirmedAt &&
      current?.phase === "processing" &&
      ["ready", "failed"].includes(observation.result?.phase))
  );
};

export function createCloneLibrary({
  dir,
  scope,
  projectKey,
  store,
  registry,
  request,
  probe,
  archiveSample,
  emit = () => {},
}) {
  if (!registry) throw new Error("A shared clone registry is required");
  const sources = join(dir, "sources");
  const captureRuns = () => new Map(registry.list("clone-runs").map((run) => [run.remoteId, run]));
  const pathFor = (folder, file) => {
    if (!file || file !== basename(file) || !/^[A-Za-z0-9_.-]+$/.test(file) || file.includes(".."))
      throw fail("Invalid saved clone file");
    return join(dir, folder, file);
  };
  const list = (runs = captureRuns()) => {
    const deleted = new Set(registry.list("clone-deletions").map((record) => record.remoteId));
    return store.list("clones").map((record) => {
      const run = runs.get(record.remoteId);
      const phase = run?.phase ?? record.phase;
      const archivedPreviewFingerprint =
        record.archivedPreviewFingerprint ??
        (record.sampleAudioFile || record.phase === "ready"
          ? previewFingerprint(record.remoteUpdatedAt, record.sampleUrl, record.creditsDeducted)
          : undefined);
      const differentPreview =
        run?.phase === "ready" &&
        run.readyFingerprint &&
        run.readyFingerprint !== archivedPreviewFingerprint;
      return {
        ...record,
        scope,
        archivedPreviewFingerprint,
        ...(run
          ? {
              phase: run.phase,
              submittedAt: run.submittedAt,
              error: run.error,
              creditsDeducted: run.creditsDeducted,
              retryObservation: run.retryObservation,
              remoteUpdatedAt: run.remoteUpdatedAt ?? record.remoteUpdatedAt,
              remotePreview: run.remotePreview ?? record.remotePreview,
              ...(record.cloudRevision !== run.revision || differentPreview
                ? { previewStale: true, lastCheckedAt: undefined }
                : {}),
            }
          : {}),
        ...(phase === "submitting" && !liveSubmission(run, record)
          ? {
              phase: "uncertain",
              warning:
                "Submission was interrupted. Check the existing cloud voice before creating again.",
            }
          : {}),
        ...(deleted.has(record.remoteId)
          ? {
              phase: "unavailable",
              warning: "Cloud voice deleted. Source files and existing recordings are preserved.",
            }
          : {}),
      };
    });
  };
  const get = (id, runs) => list(runs).find((record) => record.id === id);
  const requireRecord = (id, runs) => {
    const record = get(id, runs);
    if (!record) throw fail("Clone not found in this library", 404);
    return record;
  };
  const bind = (next) => {
    if (next.remoteId)
      registry.mutate("clone-bindings", (bindings) => {
        for (let index = bindings.length - 1; index >= 0; index--)
          if (bindings[index].localId === next.id) bindings.splice(index, 1);
        bindings.push({ remoteId: next.remoteId, localId: next.id, scope, projectKey });
      });
    emit({ type: "clones", clone: next });
    return next;
  };
  const save = (record, { observationOf, retryOf, localOnly = false } = {}) => {
    const next = { ...record, scope, projectKey, updatedAt: new Date().toISOString() };
    if (!localOnly && next.remoteId && (next.cloudRevision || observationOf)) {
      const accepted = registry.mutate("clone-runs", (runs) => {
        const index = runs.findIndex((run) => run.remoteId === next.remoteId);
        const current = runs[index];
        if (observationOf) {
          if (readyObservationMatches(current, observationOf)) return true;
          if (!acceptsObservation(current, observationOf)) return false;
        }
        if (
          retryOf &&
          (!sameObservation(current, retryOf.run) ||
            current?.retryObservation ||
            (current && !["failed", "ready"].includes(current.phase)))
        )
          throw fail("This cloud clone already has an unresolved attempt", 409);
        const run = {
          remoteId: next.remoteId,
          revision: next.cloudRevision,
          phase: next.phase,
          submittedAt: next.submittedAt,
          error: next.error,
          creditsDeducted: next.creditsDeducted,
          retryObservation: next.retryObservation,
          remoteUpdatedAt: next.remoteUpdatedAt,
          remotePreview: next.remotePreview,
          readyFingerprint: observationOf?.result?.fingerprint,
          observation: observationOf ? randomUUID() : current?.observation,
          ownerPid: next.phase === "submitting" ? process.pid : undefined,
        };
        if (index < 0) runs.push(run);
        else if (current.revision === run.revision || next.phase === "submitting")
          runs[index] = run;
        return true;
      });
      if (!accepted) return requireRecord(next.id);
    }
    store.mutate("clones", (rows) => {
      const index = rows.findIndex((row) => row.id === record.id);
      if (index < 0) rows.unshift(next);
      else {
        if (!localOnly) {
          next.displayName = rows[index].displayName;
          next.favorite = rows[index].favorite;
        }
        rows[index] = next;
      }
    });
    return bind(next);
  };
  const prepare = async (file, settings) => {
    if (settings.permissionConfirmed !== true)
      throw fail("Confirm that you have permission to clone this voice");
    if (file.size < 1 || file.size > 80 * 1024 * 1024)
      throw fail("Choose a voice sample up to 80 MB");
    const id = `clone_${randomUUID()}`,
      extension = extname(file.name).toLowerCase();
    const sourceFile = `${id}${/^\.[a-z0-9]{1,8}$/.test(extension) ? extension : ".wav"}`,
      path = join(sources, sourceFile);
    mkdirSync(sources, { recursive: true });
    await Bun.write(path, file);
    try {
      let info;
      try {
        info = await probe(path);
      } catch {
        throw fail("Could not read this sample. Choose a supported audio or video file.");
      }
      if (!info.hasAudio) throw fail("Choose a file with an audio track");
      if (
        !Number.isFinite(info.durationSeconds) ||
        info.durationSeconds < 10 ||
        info.durationSeconds > 300
      )
        throw fail("Voice samples must be 10 seconds to 5 minutes");
      return save({
        id,
        phase: "prepared",
        sourceFile,
        sourceName: file.name,
        durationSeconds: info.durationSeconds,
        bytes: file.size,
        settings: {
          name: settings.name,
          language: settings.language ?? "English",
          gender: settings.gender ?? "Male",
          noiseReduction: settings.noiseReduction !== false,
          previewText: settings.previewText ?? "Hello",
        },
        permission: { confirmed: true, confirmedAt: new Date().toISOString() },
        createdAt: new Date().toISOString(),
        favorite: false,
        attempts: [],
      });
    } catch (error) {
      rmSync(path, { force: true });
      throw error;
    }
  };
  const submit = async (id) => {
    const record = requireRecord(id);
    if (record.phase !== "prepared")
      throw fail("This clone was already submitted; refresh its saved status", 409);
    const submissionOwner = { pid: process.pid, token: randomUUID() };
    activeSubmissions.add(submissionOwner.token);
    try {
      await submitCloneRecord(record, pathFor("sources", record.sourceFile), request, (next) => {
        if (next.phase !== "submitting")
          return store.write(() => {
            const current = requireRecord(id);
            return current.submissionOwner?.token === submissionOwner.token
              ? save({ ...next, submissionOwner: undefined })
              : current;
          });
        store.mutate("clones", (rows) => {
          const index = rows.findIndex((row) => row.id === id);
          if (index < 0 || rows[index].phase !== "prepared")
            throw fail("This clone was already submitted; refresh its saved status", 409);
          rows[index] = {
            ...next,
            displayName: rows[index].displayName,
            favorite: rows[index].favorite,
            submissionOwner,
            updatedAt: new Date().toISOString(),
          };
          next = rows[index];
        });
        return bind(next);
      });
      return requireRecord(id);
    } finally {
      activeSubmissions.delete(submissionOwner.token);
    }
  };
  const cloud = async () => {
    const data = await request("/minimax/voices");
    if (!Array.isArray(data.voices)) throw new Error("GenVoice returned no clone list");
    return visibleCloudClones(data.voices, registry.list("clone-bindings"), { scope, projectKey });
  };
  const observe = async (record, remote, { signal, authority } = {}) => {
    signal?.throwIfAborted();
    const run = captureRuns().get(record.remoteId);
    const phase = remote ? clonePhase(remote.status) : "unavailable";
    const remotePreview = providerAssetPath(remote?.sample_audio_url);
    const fingerprint =
      phase === "ready"
        ? previewFingerprint(remote.updated_at, remote.sample_audio_url, remote.credits_deducted)
        : undefined;
    const observationOf = {
      run: authority ? authority.run : run,
      result: {
        phase,
        at: remote?.updated_at,
        fingerprint,
      },
    };
    if (!acceptsObservation(run, observationOf)) return requireRecord(record.id);
    const phaseBefore =
      run?.phase === "submitting" && !liveSubmission(run, record)
        ? "uncertain"
        : (run?.phase ?? record.phase);
    const pendingRetry = run?.retryObservation ?? record.retryObservation;
    const retry =
      pendingRetry ??
      (run?.revision || record.attempts?.at(-1)?.retry
        ? {
            phase: record.remoteStatus ? clonePhase(record.remoteStatus) : undefined,
            previousRemoteUpdatedAt: record.remoteUpdatedAt,
            previousPreview: record.remotePreview ?? providerAssetPath(record.sampleUrl),
            previousCredits: record.attempts?.at(-2)?.creditsDeducted,
            progress: false,
          }
        : undefined);
    const remoteUpdatedAt = remote?.updated_at ?? run?.remoteUpdatedAt ?? record.remoteUpdatedAt;
    const incomingAt = Date.parse(remote?.updated_at);
    if (incomingAt < Date.parse(run?.remoteUpdatedAt ?? record.remoteUpdatedAt))
      return requireRecord(record.id);
    if (
      retry &&
      (pendingRetry || ["submitting", "processing", "uncertain"].includes(phaseBefore))
    ) {
      if (!remote || phaseBefore === "submitting") return requireRecord(record.id);
      const before = Date.parse(retry.previousRemoteUpdatedAt);
      const after = incomingAt;
      const comparable = Number.isFinite(before) && Number.isFinite(after);
      const mightBePrevious = phase !== "processing" && (!retry.phase || phase === retry.phase);
      const changedPreview =
        retry.previousPreview && remotePreview && remotePreview !== retry.previousPreview;
      const changedCharge =
        Number.isFinite(retry.previousCredits) &&
        Number.isFinite(remote.credits_deducted) &&
        remote.credits_deducted !== retry.previousCredits;
      if (
        (comparable && after < before) ||
        (mightBePrevious &&
          !changedPreview &&
          !changedCharge &&
          (comparable ? after === before : !retry.progress))
      )
        return requireRecord(record.id);
    }
    if (!remote)
      return save(
        {
          ...record,
          ...(run ? { cloudRevision: run.revision } : {}),
          phase: "unavailable",
          warning:
            "This voice is not listed in GenVoice. Your source and saved recordings remain on disk.",
        },
        { observationOf },
      );
    let next = {
      ...record,
      ...(run ? { cloudRevision: run.revision } : {}),
      phase,
      remoteUpdatedAt,
      remotePreview,
      retryObservation: retry && phase === "processing" ? { ...retry, progress: true } : undefined,
      warning: undefined,
      error: remote.error ?? remote.detail_error,
      remoteStatus: remote.status,
      lastCheckedAt: new Date().toISOString(),
    };
    if (typeof remote.credits_deducted === "number") next.creditsDeducted = remote.credits_deducted;
    if (next.phase === "ready" && !remote.sample_audio_url)
      next = {
        ...next,
        sampleAudioFile: undefined,
        sampleUrl: undefined,
        archivedPreviewFingerprint: fingerprint,
        previewStale: false,
        previewError: undefined,
      };
    if (
      next.phase === "ready" &&
      remote.sample_audio_url &&
      (!record.sampleAudioFile ||
        record.archivedPreviewFingerprint !== fingerprint ||
        record.previewStale)
    ) {
      try {
        const sample = await archiveSample(
          remote.sample_audio_url,
          `${record.id}_${record.attempts?.length ?? 0}`,
          { signal },
        );
        next = {
          ...next,
          sampleAudioFile: sample.audioFile,
          sampleUrl: remote.sample_audio_url,
          archivedPreviewFingerprint: fingerprint,
          previewError: undefined,
          previewStale: false,
        };
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        next.previewStale = true;
        next.previewError = error.message;
      }
    }
    signal?.throwIfAborted();
    const current = requireRecord(record.id);
    const currentRun = registry
      .list("clone-runs")
      .find((entry) => entry.remoteId === record.remoteId);
    if (
      !acceptsObservation(currentRun, observationOf) ||
      current.submittedAt !== record.submittedAt ||
      (current.phase === "unavailable" && record.phase !== "unavailable")
    )
      return current;
    return save(next, { observationOf });
  };
  const observeAll = async (voices, runs = captureRuns()) => {
    await Promise.allSettled(
      list()
        .filter(
          (record) =>
            record.remoteId &&
            (["processing", "uncertain"].includes(record.phase) ||
              (record.phase === "ready" &&
                !record.previewError &&
                (!record.lastCheckedAt ||
                  record.previewStale ||
                  (record.remotePreview && !record.sampleAudioFile)))),
        )
        .map((record) =>
          observe(
            record,
            voices.find((voice) => voice.id === record.remoteId),
            { authority: { run: runs.get(record.remoteId) } },
          ),
        ),
    );
    return list();
  };
  const refresh = async (id, { signal } = {}) => {
    const record = requireRecord(id);
    if (record.phase === "submitting") return record;
    if (!record.remoteId)
      throw fail(
        "No cloud ID was captured. Inspect cloud voices and link the existing voice before creating another one",
      );
    const authority = { run: captureRuns().get(record.remoteId) };
    const data = await request("/minimax/voices", { signal });
    if (!Array.isArray(data.voices)) throw new Error("GenVoice returned no clone list");
    return observe(
      record,
      data.voices.find((voice) => voice.id === record.remoteId),
      { signal, authority },
    );
  };
  const link = async (id, { remoteId, permissionConfirmed }) => {
    const linkable = () => {
      const current = requireRecord(id);
      if (current.phase === "submitting") throw fail("Wait for the current clone submission", 409);
      if (current.remoteId && current.remoteId !== remoteId)
        throw fail("This saved clone already has a cloud identity");
      return current;
    };
    linkable();
    if (!permissionConfirmed || !safeId(remoteId))
      throw fail("Confirm permission and choose an existing cloud voice");
    const authority = { run: captureRuns().get(remoteId) };
    const remote = (await cloud()).find((voice) => voice.id === remoteId);
    if (!remote) throw fail("Cloud voice not visible in this project", 404);
    const record = store.write(() => save({ ...linkable(), remoteId, submissionOwner: undefined }));
    return observe(record, remote, { authority });
  };
  const adopt = async ({ remoteId, permissionConfirmed }) => {
    if (!permissionConfirmed || !safeId(remoteId))
      throw fail("Confirm permission and choose an existing cloud voice");
    const existing = list().find((record) => record.remoteId === remoteId);
    if (existing) return refresh(existing.id);
    const authority = { run: captureRuns().get(remoteId) };
    const remote = (await cloud()).find((voice) => voice.id === remoteId);
    if (!remote) throw fail("Cloud voice not visible in this project", 404);
    const now = new Date().toISOString();
    const record = store.write(
      () =>
        list().find((clone) => clone.remoteId === remoteId) ??
        save({
          id: `clone_${randomUUID()}`,
          remoteId,
          phase: clonePhase(remote.status),
          imported: true,
          settings: {
            name: remote.voice_name || remoteId,
            language: remote.language_tag || "English",
            gender: remote.gender || "Not recorded",
          },
          permission: { confirmed: true, confirmedAt: now },
          createdAt: now,
          favorite: false,
          attempts: [],
        }),
    );
    return observe(record, remote, { authority });
  };
  const patch = (id, input) => {
    const record = requireRecord(id);
    return save(
      {
        ...record,
        ...(typeof input.favorite === "boolean" ? { favorite: input.favorite } : {}),
        ...(typeof input.name === "string" ? { displayName: input.name.trim() } : {}),
      },
      { localOnly: true },
    );
  };
  const retry = async (id) => {
    const runs = captureRuns();
    const record = requireRecord(id, runs);
    if (!["failed", "ready"].includes(record.phase) || !record.remoteId || record.retryObservation)
      throw fail("Only a failed or completed cloud clone can be retried; refresh its status first");
    const attempts = structuredClone(record.attempts ?? []);
    if (typeof record.creditsDeducted === "number") {
      if (!attempts.length)
        attempts.push({
          submittedAt: record.remoteCreatedAt ?? record.createdAt,
          settings: record.settings,
          imported: true,
        });
      attempts.at(-1).creditsDeducted = record.creditsDeducted;
    }
    const revision = randomUUID();
    activeSubmissions.add(revision);
    const settle = (phase, error) => {
      const current = requireRecord(id);
      const run = captureRuns().get(record.remoteId);
      return current.cloudRevision === revision && current.phase === "submitting"
        ? save(
            {
              ...current,
              phase,
              error,
              retryObservation: phase === "failed" ? undefined : current.retryObservation,
            },
            { observationOf: { run } },
          )
        : current;
    };
    try {
      save(
        {
          ...record,
          phase: "submitting",
          cloudRevision: revision,
          submittedAt: new Date().toISOString(),
          previewStale: true,
          error: undefined,
          retryObservation: {
            phase: record.phase,
            previousRemoteUpdatedAt: record.remoteUpdatedAt,
            previousPreview: record.remotePreview ?? providerAssetPath(record.sampleUrl),
            previousCredits: record.creditsDeducted,
            progress: false,
          },
          creditsDeducted: undefined,
          attempts: [
            ...attempts,
            { submittedAt: new Date().toISOString(), settings: record.settings, retry: true },
          ],
        },
        { retryOf: { run: runs.get(record.remoteId) } },
      );
      const data = await request(`/minimax/voices/${record.remoteId}/retry`, { method: "POST" });
      return settle(clonePhase(data.status), undefined);
    } catch (error) {
      settle(error.status >= 400 && error.status < 500 ? "failed" : "uncertain", error.message);
      throw error;
    } finally {
      activeSubmissions.delete(revision);
    }
  };
  const removeCloud = async (id) => {
    const record = requireRecord(id);
    if (!record.remoteId) throw fail("No cloud voice ID to delete");
    await request(`/minimax/voices/${record.remoteId}`, { method: "DELETE" });
    registry.mutate("clone-deletions", (rows) => {
      if (!rows.some((row) => row.remoteId === record.remoteId))
        rows.push({ remoteId: record.remoteId, deletedAt: new Date().toISOString() });
    });
    return save({
      ...requireRecord(id),
      phase: "unavailable",
      warning: "Cloud voice deleted. Existing recordings and source files are preserved.",
    });
  };
  const acceptCopy = async (record, files) => {
    const existing = record.remoteId && list().find((row) => row.remoteId === record.remoteId);
    if (existing) return existing;
    const id = `clone_${randomUUID()}`,
      written = [];
    const next = {
      ...structuredClone(record),
      id,
      scope,
      projectKey,
      copiedFrom: { id: record.id, scope: record.scope },
      sourceFile: undefined,
      sampleAudioFile: undefined,
    };
    try {
      if (files.source) {
        mkdirSync(sources, { recursive: true });
        next.sourceFile = `${id}${extname(record.sourceFile)}`;
        const path = pathFor("sources", next.sourceFile);
        await Bun.write(path, files.source);
        written.push(path);
      }
      if (files.sample) {
        mkdirSync(join(dir, "audio"), { recursive: true });
        next.sampleAudioFile = `${id}${extname(record.sampleAudioFile)}`;
        const path = pathFor("audio", next.sampleAudioFile);
        await Bun.write(path, files.sample);
        written.push(path);
      }
      return save(next, { localOnly: true });
    } catch (error) {
      for (const path of written) rmSync(path, { force: true });
      throw error;
    }
  };
  const copyTo = async (id, target) => {
    const record = requireRecord(id);
    return target.acceptCopy(record, {
      ...(record.sourceFile ? { source: Bun.file(pathFor("sources", record.sourceFile)) } : {}),
      ...(record.sampleAudioFile
        ? { sample: Bun.file(pathFor("audio", record.sampleAudioFile)) }
        : {}),
    });
  };
  return {
    list,
    get,
    captureRuns,
    prepare,
    submit,
    refresh,
    observeAll,
    cloud,
    adopt,
    link,
    patch,
    retry,
    removeCloud,
    copyTo,
    acceptCopy,
    sourcePath: (id) => {
      const record = requireRecord(id);
      if (!record.sourceFile)
        throw fail("The original sample was not saved when this cloud voice was imported", 404);
      return pathFor("sources", record.sourceFile);
    },
  };
}
