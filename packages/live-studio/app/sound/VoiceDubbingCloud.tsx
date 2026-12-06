import { Check, CloudDownload, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";

import type { CloudDubbingTask, DubbingJob } from "../../src/voice-playground-dubbing.mjs";
import { say } from "../core/store";
import {
  acceptDubbingJob,
  type CloudHistory,
  type CloudHistoryRequest,
  dubbingPost,
  loadCloudDubbingHistory,
  loadDubbingJobs,
} from "./voice-dubbing-client";
import { openDubbingResult } from "./VoiceDubbingJobs";

const historyError = (cause: unknown) =>
  cause instanceof TypeError
    ? "Couldn’t load Dubbing history. Check your connection, then select Refresh cloud history."
    : "Couldn’t load Dubbing history. Select Refresh cloud history to try again.";

type CloudDubbingProps = { configured: boolean; jobs: readonly DubbingJob[] };

export function VoiceDubbingCloud(props: CloudDubbingProps) {
  return <DubbingCloudHistory key={String(props.configured)} {...props} />;
}

function DubbingCloudHistory({ configured, jobs }: CloudDubbingProps) {
  type CloudActivity =
    { kind: "idle"; error: string } | { kind: "loading" } | { kind: "importing"; taskId: string };

  const [history, setHistory] = useState<CloudHistory>({
    tasks: [],
    page: 0,
    pageTaskIds: [],
    hasMore: false,
    verified: true,
  });
  const { tasks, page, hasMore } = history;
  const [activity, setActivity] = useState<CloudActivity>(() =>
    configured ? { kind: "loading" } : { kind: "idle", error: "" },
  );
  const loading = activity.kind === "loading";
  const importing = activity.kind === "importing" ? activity.taskId : null;
  const error = activity.kind === "idle" ? activity.error : "";
  const savedJobs = new Map(
    jobs
      .filter((job) => job.scope === "project" && job.phase === "completed" && job.itemId)
      .map((job) => [job.id, job]),
  );
  const historyRequest = useRef<AbortController | null>(null);
  const completedJobs = useRef<Set<string> | null>(null);
  const pendingCompletions = useRef(new Map<string, string>());
  const historyRevision = useRef({ requested: 0, applied: 0 });
  const requestHistory = useCallback((request: CloudHistoryRequest) => {
    const revision = historyRevision.current.requested;
    historyRequest.current?.abort();
    const controller = new AbortController();
    historyRequest.current = controller;
    const acceptResponse = () => {
      if (historyRequest.current !== controller) return false;
      historyRequest.current = null;
      return !controller.signal.aborted;
    };
    const settle = (error: string) =>
      setActivity((current) => (current.kind === "importing" ? current : { kind: "idle", error }));
    return loadCloudDubbingHistory("project", request, controller.signal)
      .then(({ history, refreshed }) => {
        if (!acceptResponse()) return;
        if (refreshed) historyRevision.current.applied = revision;
        setHistory(history);
        settle("");
      })
      .catch((cause) => {
        if (acceptResponse()) {
          controller.abort();
          settle(historyError(cause));
        }
      });
  }, []);
  useEffect(() => {
    if (!configured) return;
    void requestHistory({ kind: "refresh", through: 0 });
    return () => historyRequest.current?.abort();
  }, [configured, requestHistory]);
  const load = (request: CloudHistoryRequest) => {
    setActivity({ kind: "loading" });
    void requestHistory(request);
  };
  useEffect(() => {
    const completed = jobs.filter(
      (job) => job.scope === "project" && job.phase === "completed" && job.itemId,
    );
    const previous = completedJobs.current;
    completedJobs.current = new Set(completed.map((job) => job.id));
    if (previous) {
      for (const job of completed)
        if (job.taskId && !previous.has(job.id)) pendingCompletions.current.set(job.id, job.taskId);
    }
    if (!configured || activity.kind !== "idle" || activity.error || historyRequest.current) return;
    if (pendingCompletions.current.size) {
      const byTask = new Map(tasks.map((task) => [task.id, task]));
      for (const [jobId, taskId] of pendingCompletions.current) {
        if (!completedJobs.current.has(jobId)) {
          pendingCompletions.current.delete(jobId);
          continue;
        }
        const task = byTask.get(taskId);
        if (!task) continue;
        if (task.recordingJobId !== jobId) historyRevision.current.requested++;
        pendingCompletions.current.delete(jobId);
      }
    }
    if (historyRevision.current.requested !== historyRevision.current.applied)
      void requestHistory({ kind: "refresh", through: page });
  }, [activity, configured, jobs, page, requestHistory, tasks]);
  const archive = async (task: CloudDubbingTask) => {
    if (activity.kind !== "idle") return;
    setActivity({ kind: "importing", taskId: task.id });
    try {
      const { job } = await dubbingPost<{ job: DubbingJob }>("import", "project", {
        taskId: task.id,
      });
      acceptDubbingJob(job);
      await loadDubbingJobs();
      if (job.phase === "completed" && job.itemId) {
        historyRevision.current.requested++;
        await openDubbingResult(job);
      } else if (job.phase === "processing") {
        say("This Dubbing is still processing. Follow it in Jobs.");
      }
      setActivity({ kind: "idle", error: "" });
    } catch (cause) {
      setActivity({
        kind: "idle",
        error:
          cause instanceof TypeError
            ? "Couldn’t confirm the save. Check your connection and open Jobs to continue."
            : cause instanceof Error
              ? cause.message
              : "Saving was interrupted. Check Jobs to continue without generating again.",
      });
    }
  };
  const anyBusy = activity.kind !== "idle";
  return (
    <section
      aria-label="Cloud Dubbing history"
      className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground max-w-prose text-sm leading-relaxed">
          Save cloud dubs to Recordings in this project. Copy them to Global from the saved
          recording.
        </p>
        <Button
          variant="secondary"
          disabled={!configured}
          aria-disabled={!configured || anyBusy}
          onClick={() => {
            if (configured && !anyBusy) load({ kind: "refresh", through: 0 });
          }}
        >
          {loading ? (
            <Loader2 className="animate-spin motion-reduce:animate-none" />
          ) : (
            <RefreshCw />
          )}
          Refresh cloud history
        </Button>
      </div>
      <p
        role="status"
        className={configured && !error ? "text-muted-foreground text-sm tabular-nums" : "sr-only"}
      >
        {configured && !error
          ? loading
            ? "Loading Dubbing history…"
            : !history.verified
              ? "Earlier pages could not be verified. Refresh Cloud history to check them."
              : tasks.length
                ? `${tasks.length} ${tasks.length === 1 ? "dub" : "dubs"} found`
                : "No Dubbing tasks found"
          : ""}
      </p>
      {error && (
        <p role="alert" className="text-warn-text text-sm leading-relaxed break-words">
          {error}
        </p>
      )}
      {!configured ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Connect GenVoice to check cloud history</EmptyTitle>
            <EmptyDescription>
              Open the API key control in the Workbench header. Saved local recordings are still
              available.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        tasks.map((task) => {
          const saved = task.recordingJobId ? savedJobs.get(task.recordingJobId) : undefined,
            complete = task.status === "completed" && Boolean(task.result?.audio_url),
            busy = importing === task.id;
          const createdAt = task.created_at ? Date.parse(task.created_at) : NaN;
          return (
            <article
              key={task.id}
              className="border-hairline bg-card flex flex-wrap items-start justify-between gap-4 rounded-lg border p-4"
            >
              <div className="min-w-0 flex-1">
                <h4 className="text-foreground text-base font-semibold break-words">
                  {task.metadata?.source_file_name || "Cloud Dubbing"}
                </h4>
                <p className="text-muted-foreground mt-1 text-sm">
                  {task.source_lang?.toUpperCase() || "Unknown source"} →{" "}
                  {task.target_lang?.toUpperCase() || "Unknown target"} ·{" "}
                  {task.metadata?.voice_name || task.voice_id || "Voice not reported"}
                </p>
                {Number.isFinite(createdAt) && (
                  <time
                    dateTime={task.created_at}
                    className="text-muted-foreground mt-1 block text-sm tabular-nums"
                  >
                    {new Date(createdAt).toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "medium",
                    })}
                  </time>
                )}
                <p className="text-muted-foreground mt-2 text-sm tabular-nums">
                  Actual fee:{" "}
                  {typeof task.credits_deducted === "number"
                    ? `${task.credits_deducted.toLocaleString()} credits`
                    : "Unknown fee"}
                </p>
                <details className="mt-2">
                  <summary className="text-muted-foreground focus-visible:outline-ring cursor-pointer rounded text-sm focus-visible:outline-2">
                    Cloud task ID
                  </summary>
                  <p className="text-foreground mt-2 font-mono text-sm break-all select-text">
                    {task.id}
                  </p>
                  <p className="text-muted-foreground mt-1 max-w-[60ch] text-sm leading-relaxed text-pretty">
                    Compare the source, languages and voice before linking this ID in Jobs. Linking
                    does not generate.
                  </p>
                </details>
              </div>
              <div className="flex flex-col items-end gap-3">
                <Badge variant={saved ? "done" : "secondary"}>
                  {saved ? <Check /> : null}
                  {saved ? "Saved to Recordings" : task.status}
                </Badge>
                {saved || complete ? (
                  <Button
                    variant={saved ? "secondary" : "default"}
                    aria-disabled={saved ? Boolean(importing) : anyBusy}
                    onClick={() => {
                      if (saved) {
                        if (!importing) void openDubbingResult(saved);
                        return;
                      }
                      if (!anyBusy) void archive(task);
                    }}
                  >
                    {busy ? (
                      <Loader2 className="animate-spin motion-reduce:animate-none" />
                    ) : (
                      <CloudDownload />
                    )}
                    {saved
                      ? "Open recording"
                      : busy
                        ? "Saving media…"
                        : "Save to Recordings · free"}
                  </Button>
                ) : (
                  <p className="text-muted-foreground max-w-[32ch] text-right text-sm text-pretty">
                    {task.status === "failed"
                      ? "Dubbing failed. Check Jobs for recovery options."
                      : task.status === "completed"
                        ? "Audio unavailable. Refresh to check for audio."
                        : task.status === "cancelled" || task.status === "canceled"
                          ? "Dubbing was canceled."
                          : task.status === "expired"
                            ? "Cloud audio has expired."
                            : "Still processing. Refresh to check progress."}
                  </p>
                )}
              </div>
            </article>
          );
        })
      )}
      {hasMore && (
        <Button
          variant="secondary"
          disabled={anyBusy}
          onClick={() => {
            if (!anyBusy) load({ kind: "append", previous: history });
          }}
        >
          {loading ? "Loading…" : "Load more Dubbing history"}
        </Button>
      )}
    </section>
  );
}
