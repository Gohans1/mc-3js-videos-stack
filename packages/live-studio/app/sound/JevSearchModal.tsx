import {
  CheckCircle2,
  Coins,
  Cpu,
  History,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  TriangleAlert,
  Zap,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import {
  estimateJevSearch,
  formatJevTokens,
  formatJevUsd,
  type JevEstimateResponse,
  type JevProviderStatus,
  type JevSearchRun,
  type JevSearchScope,
  runJevSearch,
  selectJevRun,
} from "./sound-jev-client";

export interface JevSearchModalProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialQuery: string;
  scope: JevSearchScope;
  candidateIds?: string[];
  onCompleted: (run: JevSearchRun, fromCache: boolean) => void;
}

const RESULT_LIMITS = [20, 30, 50] as const;

const toMs = (ts: number): number => (ts < 1_000_000_000_000 ? ts * 1000 : ts);

const formatCooldown = (until: number | null, nowMs: number): string | null => {
  if (!until) return null;
  const remainingMs = toMs(until) - nowMs;
  if (remainingMs <= 0) return null;
  const mins = Math.ceil(remainingMs / 60_000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
};

const formatAgeShort = (createdAtMs: number, nowMs: number): string => {
  const diffSec = Math.max(0, Math.floor((nowMs - createdAtMs) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
};

function ProviderStatusLine({
  provider,
  estPaidCostUsdMin,
  estPaidCostUsdMax,
  nowMs,
}: {
  provider: JevProviderStatus;
  estPaidCostUsdMin: number;
  estPaidCostUsdMax: number;
  nowMs: number;
}) {
  const freeCooldown = formatCooldown(provider.freeCooldownUntil, nowMs);
  const paidCooldown = formatCooldown(provider.paidCooldownUntil, nowMs);

  if (provider.activeRoute === "free") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="border-ok/40 bg-ok/15 text-ok-text inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-semibold">
            <Zap aria-hidden className="size-3" />
            OpenCode Zen Free
          </span>
          <span className="text-muted-foreground font-mono text-xs">{provider.freeModel}</span>
        </div>
        <span className="text-ok-text font-mono text-xs font-semibold tabular-nums">
          $0.00 (free quota)
        </span>
      </div>
    );
  }

  if (provider.activeRoute === "paid") {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="border-warn/40 bg-warn/15 text-warn-text inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-semibold">
              <Coins aria-hidden className="size-3" />
              OpenRouter Paid
            </span>
            <span className="text-muted-foreground font-mono text-xs">{provider.paidModel}</span>
          </div>
          <span className="text-warn-text font-mono text-xs font-semibold tabular-nums">
            est. {formatJevUsd(estPaidCostUsdMin)}–{formatJevUsd(estPaidCostUsdMax)} · cap{" "}
            {formatJevUsd(provider.spendCapUsd)}
          </span>
        </div>
        {freeCooldown && (
          <div className="text-muted-foreground text-xs">
            Free route on quota cooldown ({freeCooldown} remaining) — falling back to paid route.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="border-destructive/40 bg-destructive/15 text-destructive-text inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-semibold">
          <TriangleAlert aria-hidden className="size-3" />
          No active API route
        </span>
        <span className="text-destructive-text text-xs font-medium">
          {!provider.freeKeyPresent && !provider.paidKeyPresent
            ? "Missing OPENCODE_API_KEY & OPENROUTER_API_KEY"
            : "All configured routes on cooldown"}
        </span>
      </div>
      {(freeCooldown || paidCooldown) && (
        <div className="text-muted-foreground text-xs">
          {freeCooldown ? `Free cooldown: ${freeCooldown}` : ""}
          {freeCooldown && paidCooldown ? " · " : ""}
          {paidCooldown ? `Paid cooldown: ${paidCooldown}` : ""}
        </div>
      )}
    </div>
  );
}

interface JevSearchModalBodyProps {
  initialQuery: string;
  scope: JevSearchScope;
  candidateIds?: string[];
  onClose: () => void;
  onCompleted: (run: JevSearchRun, fromCache: boolean) => void;
}

function JevSearchModalBody({
  initialQuery,
  scope,
  candidateIds,
  onClose,
  onCompleted,
}: JevSearchModalBodyProps) {
  const [openedAt] = useState(() => Date.now());
  const [query, setQuery] = useState(initialQuery);
  const [limit, setLimit] = useState<number>(30);
  const [scanMode, setScanMode] = useState<"full" | "shortlist" | undefined>(undefined);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [estimateState, setEstimateState] = useState<{
    key: string;
    data: JevEstimateResponse | null;
    error: string | null;
  }>({ key: "", data: null, error: null });

  const trimmedQuery = query.trim();
  const candidateKey = useMemo(
    () =>
      candidateIds
        ? `${candidateIds.length}:${candidateIds[0] ?? ""}:${candidateIds[candidateIds.length - 1] ?? ""}`
        : "",
    [candidateIds],
  );
  const requestKey = `${trimmedQuery}\0${limit}\0${scanMode ?? "auto"}\0${scope.label}\0${candidateKey}`;

  useEffect(() => {
    if (!trimmedQuery) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      estimateJevSearch(
        {
          query: trimmedQuery,
          scope,
          candidateIds,
          limit,
          ...(scanMode ? { scanMode } : {}),
        },
        controller.signal,
      )
        .then((data) => {
          if (controller.signal.aborted) return;
          setEstimateState({ key: requestKey, data, error: null });
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          const msg = err instanceof Error ? err.message : "Failed to estimate JEV search";
          setEstimateState({ key: requestKey, data: null, error: msg });
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedQuery, scope, candidateIds, limit, scanMode, requestKey]);

  const estimating = trimmedQuery.length > 0 && estimateState.key !== requestKey;
  const displayEstimate = trimmedQuery.length > 0 ? estimateState.data : null;
  const estimateError =
    trimmedQuery.length > 0 && estimateState.key === requestKey ? estimateState.error : null;

  const effectiveScanMode: "full" | "shortlist" = scanMode ?? displayEstimate?.scanMode ?? "shortlist";
  const cachedRun = !estimating ? (displayEstimate?.cachedRun ?? null) : null;
  const providerBlocked = displayEstimate?.provider.activeRoute === "none";
  const emptyScope = displayEstimate !== null && displayEstimate.candidatesToScan === 0;
  const canRunFresh =
    trimmedQuery.length > 0 && !estimating && !running && !providerBlocked && !emptyScope && displayEstimate !== null;

  const handleOpenCached = () => {
    if (!cachedRun || running) return;
    selectJevRun(cachedRun.id);
    onCompleted(cachedRun, true);
    onClose();
  };

  const handleRun = async (force: boolean) => {
    if (!trimmedQuery || running) return;
    setRunning(true);
    setRunError(null);
    try {
      const result = await runJevSearch({
        query: trimmedQuery,
        scope,
        candidateIds,
        limit,
        scanMode: effectiveScanMode,
        force,
      });
      onCompleted(result.run, result.fromCache);
      onClose();
    } catch (err: unknown) {
      setRunError(err instanceof Error ? err.message : "JEV search failed");
    } finally {
      setRunning(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (cachedRun && !running) {
      handleOpenCached();
      return;
    }
    if (canRunFresh) {
      void handleRun(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
      <DialogHeader>
        <DialogTitle>
          <span className="inline-flex items-center gap-2">
            <Sparkles aria-hidden className="text-ai-text size-4" />
            JEV Semantic Sound Search
          </span>
        </DialogTitle>
        <DialogDescription variant="compact">
          Rank sounds in the current scope by semantic fit using the JEV AI judge, then save ranked
          results to 30-day history.
        </DialogDescription>
      </DialogHeader>

      <Alert variant="warn">
        <TriangleAlert aria-hidden />
        <AlertTitle>External AI judge API call</AlertTitle>
        <AlertDescription>
          JEV sends candidate titles and descriptions to an external judge model. Running a fresh
          search may consume free quota or paid OpenRouter tokens.
        </AlertDescription>
      </Alert>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="jev-search-query" className="text-label text-xs font-medium">
            Search query
          </label>
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground text-xs">Scope</span>
            <Badge variant="tag">{scope.label}</Badge>
          </div>
        </div>
        <div className="relative">
          <Search
            aria-hidden
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
          />
          <Input
            id="jev-search-query"
            size="search"
            autoFocus
            value={query}
            disabled={running}
            onChange={(e) => {
              setQuery(e.target.value);
              setRunError(null);
            }}
            placeholder="Describe the exact sound (e.g. heavy wooden door creak, tense riser)..."
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-label text-xs font-medium">Ranked results to return</span>
          <div className="flex items-center gap-1">
            {RESULT_LIMITS.map((n) => (
              <Button
                key={n}
                type="button"
                variant="choice"
                size="sm"
                disabled={running}
                aria-pressed={limit === n}
                onClick={() => setLimit(n)}
              >
                {n} items
              </Button>
            ))}
          </div>
        </div>
        <p className="text-muted-foreground text-xs">
          Returns {limit} ranked sounds with color-coded fit scores so you can audition plenty of
          candidates.
        </p>
      </div>

      {displayEstimate?.shortlistOption && (
        <div className="flex flex-col gap-1.5">
          <span className="text-label text-xs font-medium">
            Large scope ({displayEstimate.uniqueCandidates} unique families)
          </span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={running}
              aria-pressed={effectiveScanMode === "shortlist"}
              onClick={() => setScanMode("shortlist")}
              className={cn(
                "flex flex-col gap-0.5 rounded-lg border px-2.5 py-2 text-start transition-colors",
                effectiveScanMode === "shortlist"
                  ? "border-primary bg-tint text-foreground"
                  : "border-hairline bg-surface-subtle text-label hover:border-hairline-strong hover:text-foreground",
              )}
            >
              <span className="text-xs font-semibold">
                Fast BM25 Shortlist (top {displayEstimate.shortlistOption.candidatesToScan} ·{" "}
                {displayEstimate.shortlistOption.totalApiCalls} calls)
              </span>
              <span className="text-muted-foreground font-mono text-xs tabular-nums">
                ~{formatJevTokens(displayEstimate.shortlistOption.estInputTokens)} tokens
                {displayEstimate.provider.activeRoute === "paid"
                  ? ` · max ${formatJevUsd(displayEstimate.shortlistOption.estPaidCostUsdMax)}`
                  : " · recommended"}
              </span>
            </button>
            <button
              type="button"
              disabled={running}
              aria-pressed={effectiveScanMode === "full"}
              onClick={() => setScanMode("full")}
              className={cn(
                "flex flex-col gap-0.5 rounded-lg border px-2.5 py-2 text-start transition-colors",
                effectiveScanMode === "full"
                  ? "border-primary bg-tint text-foreground"
                  : "border-hairline bg-surface-subtle text-label hover:border-hairline-strong hover:text-foreground",
              )}
            >
              <span className="text-xs font-semibold">
                Full Scope Scan (all {displayEstimate.fullOption.candidatesToScan} ·{" "}
                {displayEstimate.fullOption.totalApiCalls} calls)
              </span>
              <span className="text-muted-foreground font-mono text-xs tabular-nums">
                ~{formatJevTokens(displayEstimate.fullOption.estInputTokens)} tokens
                {displayEstimate.provider.activeRoute === "paid"
                  ? ` · max ${formatJevUsd(displayEstimate.fullOption.estPaidCostUsdMax)}`
                  : " · thorough"}
              </span>
            </button>
          </div>
        </div>
      )}

      <div className="border-hairline bg-surface-subtle flex flex-col gap-2 rounded-lg border p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-foreground text-xs font-semibold">Pre-flight estimate</span>
          {estimating && (
            <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
              <Loader2 aria-hidden className="size-3 animate-spin" />
              Calculating...
            </span>
          )}
        </div>

        {!trimmedQuery ? (
          <p className="text-muted-foreground text-xs">
            Enter a search query above to estimate scope size, API calls, and token cost.
          </p>
        ) : displayEstimate ? (
          <div className={cn("flex flex-col gap-2 text-xs", estimating && "opacity-60")}>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              <div className="border-hairline-subtle bg-background/60 flex flex-col gap-0.5 rounded-md border px-2 py-1.5">
                <span className="text-muted-foreground inline-flex items-center gap-1">
                  <Layers aria-hidden className="size-3" />
                  Items in scope
                </span>
                <span className="text-foreground font-mono font-semibold tabular-nums">
                  {displayEstimate.candidatesToScan} families
                </span>
                <span className="text-muted-foreground font-mono tabular-nums">
                  {displayEstimate.totalInScope} files · {displayEstimate.uniqueCandidates} unique
                </span>
              </div>

              <div className="border-hairline-subtle bg-background/60 flex flex-col gap-0.5 rounded-md border px-2 py-1.5">
                <span className="text-muted-foreground inline-flex items-center gap-1">
                  <Cpu aria-hidden className="size-3" />
                  API calls
                </span>
                <span className="text-foreground font-mono font-semibold tabular-nums">
                  {displayEstimate.totalApiCalls} total
                </span>
                <span className="text-muted-foreground font-mono tabular-nums">
                  {displayEstimate.choiceCalls} Choice + {displayEstimate.noulCalls} Noul
                </span>
              </div>

              <div className="border-hairline-subtle bg-background/60 flex flex-col gap-0.5 rounded-md border px-2 py-1.5">
                <span className="text-muted-foreground inline-flex items-center gap-1">
                  <Coins aria-hidden className="size-3" />
                  Est. tokens
                </span>
                <span className="text-foreground font-mono font-semibold tabular-nums">
                  ~{formatJevTokens(displayEstimate.estInputTokens)} in
                </span>
                <span className="text-muted-foreground font-mono tabular-nums">
                  ~{formatJevTokens(displayEstimate.estOutputTokens)} out
                </span>
              </div>
            </div>

            <div className="border-hairline-subtle border-t pt-2">
              <ProviderStatusLine
                provider={displayEstimate.provider}
                estPaidCostUsdMin={displayEstimate.estPaidCostUsdMin}
                estPaidCostUsdMax={displayEstimate.estPaidCostUsdMax}
                nowMs={openedAt}
              />
            </div>

            {emptyScope && (
              <p className="text-warn-text text-xs font-medium">
                No audio files found in this scope to scan.
              </p>
            )}
          </div>
        ) : estimating ? (
          <div className="text-muted-foreground flex items-center gap-2 py-2 text-xs">
            <Loader2 aria-hidden className="size-3.5 animate-spin" />
            Inspecting active scope and checking 30-day history cache...
          </div>
        ) : null}
      </div>

      {cachedRun && (
        <div className="border-ok/40 bg-ok/12 flex flex-col gap-2 rounded-lg border p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <CheckCircle2 aria-hidden className="text-ok-text mt-0.5 size-4 shrink-0" />
              <div className="flex flex-col gap-0.5">
                <span className="text-ok-text text-xs font-semibold">
                  Cached in 30-day history ($0, instant)
                </span>
                <span className="text-foreground/85 text-xs">
                  Exact match saved {formatAgeShort(cachedRun.createdAtMs, openedAt)} with{" "}
                  {cachedRun.results.length} ranked sounds. Zero API calls needed.
                </span>
              </div>
            </div>
            <Badge variant="done">
              <History aria-hidden />
              Cache hit
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" disabled={running} onClick={handleOpenCached}>
              <CheckCircle2 aria-hidden />
              Open Cached Results
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canRunFresh}
              onClick={() => void handleRun(true)}
            >
              <RefreshCw aria-hidden />
              Re-run Fresh JEV
            </Button>
          </div>
        </div>
      )}

      {(estimateError || runError) && (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertTitle>{runError ? "JEV search failed" : "Estimate failed"}</AlertTitle>
          <AlertDescription>{runError ?? estimateError}</AlertDescription>
        </Alert>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" disabled={running} onClick={onClose}>
          Cancel
        </Button>
        {cachedRun ? (
          <Button type="submit" disabled={running}>
            <CheckCircle2 aria-hidden />
            Open Cached Results ($0)
          </Button>
        ) : (
          <Button type="submit" variant="ai" disabled={!canRunFresh}>
            {running ? (
              <>
                <Loader2 aria-hidden className="animate-spin" />
                Running JEV judge...
              </>
            ) : (
              <>
                <Sparkles aria-hidden />
                {displayEstimate
                  ? `Run JEV (${displayEstimate.totalApiCalls} ${displayEstimate.totalApiCalls === 1 ? "call" : "calls"})`
                  : "Run JEV Search"}
              </>
            )}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

export function JevSearchModal({
  open,
  onOpenChange,
  initialQuery,
  scope,
  candidateIds,
  onCompleted,
}: JevSearchModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && (
          <JevSearchModalBody
            initialQuery={initialQuery}
            scope={scope}
            candidateIds={candidateIds}
            onClose={() => onOpenChange(false)}
            onCompleted={onCompleted}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
