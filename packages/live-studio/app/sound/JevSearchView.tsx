import {
  Clock,
  Loader2,
  Pin,
  RefreshCw,
  SearchX,
  Sparkles,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { cn } from "@/lib/utils";

import {
  deleteJevRun,
  formatJevRunCost,
  formatJevTokens,
  type JevScoreTier,
  type JevSearchResultItem,
  type JevSearchRun,
  type JevSearchScope,
  refreshJevHistory,
  selectJevRun,
  toggleJevPin,
  useJevSearchState,
} from "./sound-jev-client";

export interface JevSearchViewProps {
  activeRunId: string | null;
  onSelectRun: (id: string) => void;
  onOpenNewSearch: (prefill?: { query: string; scope: JevSearchScope }) => void;
  renderResultCard: (item: JevSearchResultItem) => ReactNode;
}

type HistoryFilter = "all" | "pinned";
type TierFilter = "all" | JevScoreTier;

const DAY_MS = 86_400_000;

const formatAge = (createdAtMs: number, nowMs: number): string => {
  const diffSec = Math.max(0, Math.floor((nowMs - createdAtMs) / 1000));
  if (diffSec < 60) return "Just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
};

const formatExpiry = (run: JevSearchRun, nowMs: number): string => {
  if (run.pinned || run.expiresAtMs === null) return "Saved forever";
  const daysLeft = Math.max(1, Math.ceil((run.expiresAtMs - nowMs) / DAY_MS));
  return `Expires in ${daysLeft}d`;
};

const formatDurationSec = (ms: number): string => {
  if (!Number.isFinite(ms) || ms <= 0) return "<0.1s";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
};

export function JevSearchView({
  activeRunId,
  onSelectRun,
  onOpenNewSearch,
  renderResultCard,
}: JevSearchViewProps) {
  const { loaded, loading, error, retentionDays, runs } = useJevSearchState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [tierSelection, setTierSelection] = useState<{ runId: string; tier: TierFilter }>({
    runId: "",
    tier: "all",
  });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const pinnedCount = useMemo(() => runs.filter((r) => r.pinned).length, [runs]);

  const visibleRuns = useMemo(
    () => (historyFilter === "pinned" ? runs.filter((r) => r.pinned) : runs),
    [historyFilter, runs],
  );

  const activeRun = useMemo(() => {
    if (visibleRuns.length === 0) return null;
    if (activeRunId) {
      const exact = visibleRuns.find((r) => r.id === activeRunId);
      if (exact) return exact;
    }
    return visibleRuns[0] ?? null;
  }, [visibleRuns, activeRunId]);

  const tierFilter: TierFilter =
    activeRun && tierSelection.runId === activeRun.id ? tierSelection.tier : "all";

  const tierCounts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    if (activeRun) {
      for (const item of activeRun.results) {
        if (item.tier === "high") high++;
        else if (item.tier === "medium") medium++;
        else low++;
      }
    }
    return {
      all: activeRun?.results.length ?? 0,
      high,
      medium,
      low,
    };
  }, [activeRun]);

  const filteredResults = useMemo(() => {
    if (!activeRun) return [];
    if (tierFilter === "all") return activeRun.results;
    return activeRun.results.filter((item) => item.tier === tierFilter);
  }, [activeRun, tierFilter]);

  const handleSelect = (id: string) => {
    selectJevRun(id);
    onSelectRun(id);
  };

  const handleTogglePin = async (run: JevSearchRun) => {
    setBusyId(run.id);
    setActionError(null);
    try {
      await toggleJevPin(run.id, !run.pinned);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to update pin status");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (run: JevSearchRun) => {
    setBusyId(run.id);
    setActionError(null);
    const nextFallback = runs.find((r) => r.id !== run.id)?.id ?? "";
    try {
      await deleteJevRun(run.id);
      if (activeRun?.id === run.id && nextFallback) {
        onSelectRun(nextFallback);
      }
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to delete search run");
    } finally {
      setBusyId(null);
    }
  };

  if (!loaded && loading && runs.length === 0) {
    return (
      <div className="text-muted-foreground flex flex-1 items-center justify-center gap-2 p-8 text-xs">
        <Loader2 aria-hidden className="size-4 animate-spin" />
        Loading JEV search history...
      </div>
    );
  }

  if (runs.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        {(error || actionError) && (
          <Alert variant="destructive">
            <TriangleAlert aria-hidden />
            <AlertDescription>{actionError ?? error}</AlertDescription>
          </Alert>
        )}
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Sparkles aria-hidden />
            </EmptyMedia>
            <EmptyTitle>No JEV semantic searches yet</EmptyTitle>
            <EmptyDescription>
              Run a JEV search from any Audio category or Core Kit to rank sounds by semantic fit
              with green, yellow, and red fit scores. Results stay saved for {retentionDays} days or
              forever when pinned.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" variant="ai" size="md" onClick={() => onOpenNewSearch()}>
              <Sparkles aria-hidden />
              New JEV Search
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    );
  }

  return (
    <div data-jev-search-view className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="border-hairline bg-surface-subtle/60 flex flex-none flex-col gap-2 border-b px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="tab"
              size="sm"
              aria-pressed={historyFilter === "all"}
              onClick={() => setHistoryFilter("all")}
            >
              All ({runs.length})
            </Button>
            <Button
              type="button"
              variant="tab"
              size="sm"
              aria-pressed={historyFilter === "pinned"}
              onClick={() => setHistoryFilter("pinned")}
            >
              <Pin aria-hidden />
              Saved forever ({pinnedCount})
            </Button>
            <span className="text-muted-foreground hidden items-center gap-1 text-xs sm:inline-flex">
              <Clock aria-hidden className="size-3" />
              Unpinned history kept {retentionDays}d
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              title="Refresh JEV history"
              disabled={loading}
              onClick={() => void refreshJevHistory()}
            >
              <RefreshCw aria-hidden className={cn(loading && "animate-spin")} />
              <span className="sr-only">Refresh JEV history</span>
            </Button>
            <Button type="button" variant="ai" size="sm" onClick={() => onOpenNewSearch()}>
              <Sparkles aria-hidden />
              New JEV Search
            </Button>
          </div>
        </div>

        {(error || actionError) && (
          <Alert variant="destructive">
            <TriangleAlert aria-hidden />
            <AlertDescription>{actionError ?? error}</AlertDescription>
          </Alert>
        )}

        {visibleRuns.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {visibleRuns.map((run) => {
              const selected = activeRun?.id === run.id;
              const isBusy = busyId === run.id;
              const costLabel = formatJevRunCost(run.stats);
              const expiryLabel = formatExpiry(run, nowMs);
              return (
                <div
                  key={run.id}
                  data-jev-history-card={run.id}
                  className={cn(
                    "flex w-64 shrink-0 flex-col gap-1.5 rounded-lg border px-2.5 py-2 transition-colors",
                    selected
                      ? "border-primary bg-tint text-foreground"
                      : "border-hairline bg-background/70 text-label hover:border-hairline-strong hover:text-foreground",
                  )}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleSelect(run.id)}
                      className="min-w-0 flex-1 text-start outline-none"
                    >
                      <div
                        title={run.query}
                        className="text-foreground truncate text-xs font-semibold"
                      >
                        {run.query}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <Badge variant="tag">{run.scope.label}</Badge>
                        <span className="text-muted-foreground font-mono text-xs tabular-nums">
                          {run.results.length} results
                        </span>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        type="button"
                        variant={run.pinned ? "lit" : "quiet"}
                        size="icon-xs"
                        disabled={isBusy}
                        aria-pressed={run.pinned}
                        title={run.pinned ? "Unpin (expires in 30d)" : "Pin forever"}
                        onClick={() => void handleTogglePin(run)}
                      >
                        <Pin aria-hidden />
                        <span className="sr-only">
                          {run.pinned ? "Unpin search run" : "Pin search run forever"}
                        </span>
                      </Button>
                      <Button
                        type="button"
                        variant="quiet"
                        size="icon-xs"
                        disabled={isBusy}
                        title="Re-run this JEV search"
                        onClick={() => onOpenNewSearch({ query: run.query, scope: run.scope })}
                      >
                        <RefreshCw aria-hidden />
                        <span className="sr-only">Re-run JEV search</span>
                      </Button>
                      <Button
                        type="button"
                        variant="remove"
                        size="icon-xs"
                        disabled={isBusy}
                        title="Delete from history"
                        onClick={() => void handleDelete(run)}
                      >
                        <Trash2 aria-hidden />
                        <span className="sr-only">Delete JEV search</span>
                      </Button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleSelect(run.id)}
                    className="flex items-center justify-between gap-1.5 text-start outline-none"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-muted-foreground text-xs">
                        {formatAge(run.createdAtMs, nowMs)}
                      </span>
                      <span
                        className={cn(
                          "rounded px-1 py-0.5 text-xs leading-none font-medium",
                          run.pinned
                            ? "bg-ok/15 text-ok-text"
                            : "bg-surface-subtle text-muted-foreground",
                        )}
                      >
                        {expiryLabel}
                      </span>
                    </div>
                    <span
                      className={cn(
                        "rounded px-1 py-0.5 font-mono text-xs leading-none font-medium tabular-nums",
                        costLabel === "Free"
                          ? "bg-ok/15 text-ok-text"
                          : "bg-warn/15 text-warn-text",
                      )}
                    >
                      {costLabel}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {!activeRun ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Pin aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No pinned JEV searches yet</EmptyTitle>
              <EmptyDescription>
                Pin any search run to keep it forever beyond the {retentionDays}-day automatic
                history window.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button type="button" variant="outline" size="sm" onClick={() => setHistoryFilter("all")}>
                Show all {runs.length} saved runs
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="border-hairline flex flex-none flex-col gap-2 border-b px-3 py-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="text-heading-foreground text-sm font-semibold">
                    {activeRun.query}
                  </h3>
                  <Badge variant="tag">{activeRun.scope.label}</Badge>
                  <Badge variant="tag-mono">
                    {activeRun.scanMode === "shortlist" ? "BM25 Shortlist" : "Full Scope"}
                  </Badge>
                  <Badge variant={activeRun.pinned ? "done" : "outline"}>
                    {formatExpiry(activeRun, nowMs)}
                  </Badge>
                </div>
                <div className="text-muted-foreground flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-xs tabular-nums">
                  <span>
                    Scanned {activeRun.stats.candidatesScanned} / {activeRun.stats.uniqueCandidates}{" "}
                    families ({activeRun.stats.totalInScope} files)
                  </span>
                  <span>{activeRun.stats.apiCalls} API calls</span>
                  <span>
                    {activeRun.stats.routeUsed} ({activeRun.stats.modelUsed})
                  </span>
                  <span>Cost: {formatJevRunCost(activeRun.stats)}</span>
                  <span>
                    {formatJevTokens(activeRun.stats.inputTokens)} in /{" "}
                    {formatJevTokens(activeRun.stats.outputTokens)} out
                  </span>
                  <span>{formatDurationSec(activeRun.stats.durationMs)}</span>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  variant={activeRun.pinned ? "lit" : "outline"}
                  size="sm"
                  disabled={busyId === activeRun.id}
                  aria-pressed={activeRun.pinned}
                  onClick={() => void handleTogglePin(activeRun)}
                >
                  <Pin aria-hidden />
                  {activeRun.pinned ? "Saved forever" : "Pin forever"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busyId === activeRun.id}
                  onClick={() =>
                    onOpenNewSearch({ query: activeRun.query, scope: activeRun.scope })
                  }
                >
                  <RefreshCw aria-hidden />
                  Re-run
                </Button>
                <Button
                  type="button"
                  variant="remove"
                  size="icon-sm"
                  disabled={busyId === activeRun.id}
                  title="Delete this run"
                  onClick={() => void handleDelete(activeRun)}
                >
                  <Trash2 aria-hidden />
                  <span className="sr-only">Delete this run</span>
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={tierFilter === "all"}
                onClick={() => setTierSelection({ runId: activeRun.id, tier: "all" })}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors tabular-nums",
                  tierFilter === "all"
                    ? "border-primary bg-tint text-foreground font-semibold"
                    : "border-hairline bg-surface-subtle text-label hover:border-hairline-strong hover:text-foreground",
                )}
              >
                All ({tierCounts.all})
              </button>
              <button
                type="button"
                aria-pressed={tierFilter === "high"}
                onClick={() => setTierSelection({ runId: activeRun.id, tier: "high" })}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors tabular-nums",
                  tierFilter === "high"
                    ? "border-ok bg-ok/20 text-ok-text font-semibold"
                    : "border-ok/40 bg-ok/10 text-ok-text hover:bg-ok/20",
                )}
              >
                <span aria-hidden className="bg-ok size-2 rounded-full" />
                High ≥70% ({tierCounts.high})
              </button>
              <button
                type="button"
                aria-pressed={tierFilter === "medium"}
                onClick={() => setTierSelection({ runId: activeRun.id, tier: "medium" })}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors tabular-nums",
                  tierFilter === "medium"
                    ? "border-warn bg-warn/20 text-warn-text font-semibold"
                    : "border-warn/40 bg-warn/10 text-warn-text hover:bg-warn/20",
                )}
              >
                <span aria-hidden className="bg-warn size-2 rounded-full" />
                Medium 35–69% ({tierCounts.medium})
              </button>
              <button
                type="button"
                aria-pressed={tierFilter === "low"}
                onClick={() => setTierSelection({ runId: activeRun.id, tier: "low" })}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors tabular-nums",
                  tierFilter === "low"
                    ? "border-destructive bg-destructive/20 text-destructive-text font-semibold"
                    : "border-destructive/40 bg-destructive/10 text-destructive-text hover:bg-destructive/20",
                )}
              >
                <span aria-hidden className="bg-destructive size-2 rounded-full" />
                Low &lt;35% ({tierCounts.low})
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {filteredResults.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <SearchX aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>No sounds in this score tier</EmptyTitle>
                  <EmptyDescription>
                    Switch back to All ({tierCounts.all}) to inspect every ranked candidate from
                    this run.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setTierSelection({ runId: activeRun.id, tier: "all" })}
                  >
                    Show all {tierCounts.all} results
                  </Button>
                </EmptyContent>
              </Empty>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] items-stretch gap-2">
                {filteredResults.map((item) => (
                  <div key={`${activeRun.id}:${item.rank}:${item.id}`} className="min-w-0">
                    {renderResultCard(item)}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
