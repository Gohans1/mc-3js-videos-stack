import { useEffect, useSyncExternalStore } from "react";

import {
  matchesDubbingChunk,
  matchesDubbingSourceFile,
} from "../../src/voice-playground-dubbing-contract";
import type {
  CloudDubbingTask,
  DubbingJob,
  DubbingSource,
} from "../../src/voice-playground-dubbing.mjs";

export type DubbingScope = "project" | "global";
type Transport = typeof fetch;
const terminal = new Set<DubbingJob["phase"]>([
  "completed",
  "archive_removed",
  "failed",
  "uncertain",
  "superseded",
  "unavailable",
  "download_interrupted",
  "upload_interrupted",
  "prepared",
]);

export async function dubbingRequest<T>(
  path: string,
  scope: DubbingScope = "project",
  init: RequestInit = {},
  fetchImpl: Transport = fetch,
): Promise<T> {
  const separator = path.includes("?") ? "&" : "?";
  const response = await fetchImpl(
    `/api/voice/playground/dubbing${path.startsWith("?") ? path : path ? `/${path}` : ""}${separator}scope=${scope}`,
    init,
  );
  const text = await response.text();
  let data: Record<string, unknown>;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw Error(
      response.ok
        ? "Invalid Dubbing response. Check status before submitting again."
        : `Dubbing request failed (${response.status}). Check the saved task before retrying.`,
    );
  }
  if (!response.ok)
    throw Error(
      typeof data.error === "string" ? data.error : `Dubbing request failed (${response.status})`,
    );
  return data as T;
}

export const dubbingPost = <T>(
  path: string,
  scope: DubbingScope,
  body?: unknown,
  signal?: AbortSignal,
) =>
  dubbingRequest<T>(path, scope, {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal,
  });

export async function stageDubbingUpload(
  file: File,
  scope: DubbingScope,
  {
    sourceId,
    onProgress,
    signal,
    fetchImpl = fetch,
  }: {
    sourceId?: string;
    onProgress?: (source: DubbingSource) => void;
    signal?: AbortSignal;
    fetchImpl?: Transport;
  } = {},
) {
  signal?.throwIfAborted();
  let { source } = sourceId
    ? await dubbingRequest<{ source: DubbingSource }>(
        `sources/${encodeURIComponent(sourceId)}`,
        scope,
        { signal },
        fetchImpl,
      )
    : await dubbingRequest<{ source: DubbingSource }>(
        "sources",
        scope,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            filename: file.name,
            bytes: file.size,
            lastModified: file.lastModified,
          }),
          signal,
        },
        fetchImpl,
      );
  if (!matchesDubbingSourceFile(source, file))
    throw Error("Choose the same original file to resume, or start a new upload.");
  onProgress?.(source);
  for (let index = 0; index < Math.ceil(file.size / source.chunkSize); index++) {
    signal?.throwIfAborted();
    const bytes = file.slice(
      index * source.chunkSize,
      Math.min(file.size, (index + 1) * source.chunkSize),
    );
    if (await matchesDubbingChunk(bytes, source.chunkHashes?.[index])) continue;
    ({ source } = await dubbingRequest<{ source: DubbingSource }>(
      `sources/${encodeURIComponent(source.id)}/chunks/${index}`,
      scope,
      {
        method: "PUT",
        body: bytes,
        signal,
      },
      fetchImpl,
    ));
    onProgress?.(source);
  }
  signal?.throwIfAborted();
  if (source.phase === "prepared") return source;
  ({ source } = await dubbingRequest<{ source: DubbingSource }>(
    `sources/${encodeURIComponent(source.id)}/complete`,
    scope,
    { method: "POST", signal },
    fetchImpl,
  ));
  onProgress?.(source);
  return source;
}

type DubbingLoadState =
  | { status: "idle"; jobs: DubbingJob[] }
  | { status: "loading"; jobs: DubbingJob[]; promise: Promise<void> }
  | { status: "error"; jobs: DubbingJob[]; error: string };

type DubbingState = { jobs: DubbingJob[]; loading: boolean; error: string | null };
let loadState: DubbingLoadState = { status: "idle", jobs: [] };
const toSnapshot = (s: DubbingLoadState): DubbingState => ({
  jobs: s.jobs,
  loading: s.status === "loading",
  error: s.status === "error" ? s.error : null,
});
let state: DubbingState = toSnapshot(loadState);
const listeners = new Set<() => void>(),
  notified = new Set<string>();
const notices = new Set<(message: string) => void>();
export const onDubbingNotice = (listener: (message: string) => void) => {
  notices.add(listener);
  return () => {
    notices.delete(listener);
  };
};
const setLoadState = (next: DubbingLoadState) => {
  loadState = next;
  state = toSnapshot(next);
  listeners.forEach((listener) => listener());
};
export const dubbingSnapshot = () => state;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const compareJobVersion = (old: DubbingJob, incoming: DubbingJob) =>
  old.stateRevision !== undefined && incoming.stateRevision !== undefined
    ? old.stateRevision - incoming.stateRevision
    : old.updatedAt === incoming.updatedAt
      ? 0
      : old.updatedAt > incoming.updatedAt
        ? 1
        : -1;
const newestFirst = (a: DubbingJob, b: DubbingJob) => b.createdAt.localeCompare(a.createdAt);

function noticeTransition(job: DubbingJob, old: DubbingJob | undefined, notify: boolean) {
  if (!notify) {
    if (terminal.has(job.phase)) notified.add(`${job.id}:${job.phase}`);
    return;
  }
  if (
    old &&
    !terminal.has(old.phase) &&
    (job.phase !== "completed" || job.itemId) &&
    ["completed", "failed", "uncertain", "download_interrupted"].includes(job.phase) &&
    !notified.has(`${job.id}:${job.phase}`)
  ) {
    notified.add(`${job.id}:${job.phase}`);
    const message =
      job.phase === "completed"
        ? `Dubbing ready: ${job.sourceName || "Recording"} → ${job.settings.targetLanguage}. Open it in Jobs.`
        : `Dubbing needs attention: ${job.error || job.phase}. Open Jobs for recovery.`;
    notices.forEach((listener) => listener(message));
  }
}

export function acceptDubbingJob(job: DubbingJob, notify = true) {
  const old = loadState.jobs.find((row) => row.id === job.id);
  if (old && compareJobVersion(old, job) > 0) return;
  const jobs = [...loadState.jobs.filter((row) => row.id !== job.id), job].sort(newestFirst);
  setLoadState({ ...loadState, jobs });
  noticeTransition(job, old, notify);
}

export function loadDubbingJobs() {
  if (loadState.status === "loading") return loadState.promise;
  const jobsAtStart = loadState.jobs;
  const promise = dubbingRequest<{ jobs: DubbingJob[] }>("?includeGlobal=1")
    .then(({ jobs }) => {
      const merged = new Map(loadState.jobs.map((job) => [job.id, job]));
      const liveUpdates = new Set<DubbingJob>();
      if (jobsAtStart !== loadState.jobs) {
        const startedWith = new Map(jobsAtStart.map((job) => [job.id, job]));
        for (const current of loadState.jobs)
          if (startedWith.get(current.id) !== current) liveUpdates.add(current);
      }
      const updates = [];
      for (const job of jobs ?? []) {
        const old = merged.get(job.id);
        if (old) {
          const order = compareJobVersion(old, job);
          if (order > 0 || (order === 0 && liveUpdates.has(old))) continue;
        }
        merged.delete(job.id);
        merged.set(job.id, job);
        updates.push({ old, job });
      }
      setLoadState({ status: "idle", jobs: [...merged.values()].sort(newestFirst) });
      for (const { old, job } of updates) noticeTransition(job, old, old !== undefined);
    })
    .catch((error) =>
      setLoadState({
        status: "error",
        jobs: loadState.jobs,
        error: error instanceof Error ? error.message : "Unable to load Dubbing jobs",
      }),
    );
  setLoadState({ status: "loading", jobs: loadState.jobs, promise });
  return promise;
}

export function useDubbingJobs(enabled = true) {
  const snapshot = useSyncExternalStore(subscribe, dubbingSnapshot, dubbingSnapshot);
  useEffect(() => {
    if (enabled) void loadDubbingJobs();
  }, [enabled]);
  useEffect(() => {
    const cutoff = Date.now() - 30 * 60_000;
    if (
      !enabled ||
      !snapshot.jobs.some(
        (job) =>
          !terminal.has(job.phase) &&
          Date.parse(job.updatedAt || job.submittedAt || job.createdAt) > cutoff,
      )
    )
      return;
    const timer = setInterval(() => void loadDubbingJobs(), 4000);
    return () => clearInterval(timer);
  }, [enabled, snapshot.jobs]);
  return snapshot;
}

export const loadCloudDubbing = (scope: DubbingScope, page = 0, signal?: AbortSignal) =>
  dubbingRequest<{ tasks: CloudDubbingTask[]; hasMore: boolean }>(
    `cloud?page=${page}&pageSize=30`,
    scope,
    { signal },
  );

export type CloudHistory = {
  tasks: CloudDubbingTask[];
  page: number;
  pageTaskIds: string[];
  hasMore: boolean;
  verified: boolean;
};
export type CloudHistoryRequest =
  { kind: "refresh"; through: number } | { kind: "append"; previous: CloudHistory };

async function readCloudHistory(
  scope: DubbingScope,
  through: number,
  signal: AbortSignal,
): Promise<CloudHistory> {
  const tasks = new Map<string, CloudDubbingTask>();
  for (let page = 0; ; page++) {
    const data = await loadCloudDubbing(scope, page, signal);
    for (const task of data.tasks) if (!tasks.has(task.id)) tasks.set(task.id, task);
    if (!data.hasMore || page === through)
      return {
        tasks: [...tasks.values()],
        page,
        pageTaskIds: data.tasks.map((task) => task.id),
        hasMore: data.hasMore,
        verified: true,
      };
  }
}

async function appendCloudHistory(
  scope: DubbingScope,
  previous: CloudHistory,
  signal: AbortSignal,
) {
  const page = previous.page + 1;
  const [data, anchor] = await Promise.all([
    loadCloudDubbing(scope, page, signal),
    loadCloudDubbing(scope, previous.page, signal).catch(() => null),
  ]);
  const tasks = new Map(previous.tasks.map((task) => [task.id, task]));
  const pageTaskIds = data.tasks.map((task) => task.id);
  const shifted =
    anchor !== null &&
    (anchor.tasks.length !== previous.pageTaskIds.length ||
      anchor.tasks.some((task, index) => task.id !== previous.pageTaskIds[index]));
  const reload = async () => ({
    history: await readCloudHistory(scope, page, signal),
    refreshed: true,
  });
  if (shifted || pageTaskIds.some((id) => tasks.has(id))) return reload();
  if (!anchor) {
    try {
      return await reload();
    } catch (cause) {
      signal.throwIfAborted();
      if (!data.tasks.length) throw cause;
    }
  }
  for (const task of data.tasks) tasks.set(task.id, task);
  return {
    history: {
      tasks: [...tasks.values()],
      page,
      pageTaskIds,
      hasMore: data.hasMore,
      verified: previous.verified && Boolean(anchor),
    },
    refreshed: false,
  };
}

export function loadCloudDubbingHistory(
  scope: DubbingScope,
  request: CloudHistoryRequest,
  signal: AbortSignal,
) {
  return request.kind === "append"
    ? appendCloudHistory(scope, request.previous, signal)
    : readCloudHistory(scope, request.through, signal).then((history) => ({
        history,
        refreshed: true,
      }));
}
