import { useEffect, useSyncExternalStore } from "react";

import { onEvent, onHello } from "../core/events";

export type JevScoreTier = "high" | "medium" | "low";

export interface JevSearchScope {
  mode: "library" | "kit";
  group?: string;
  leaf?: string;
  origin?: string;
  edition?: string;
  source?: string;
  kitTab?: string;
  kitCategory?: string;
  label: string;
}

export interface JevProviderStatus {
  freeKeyPresent: boolean;
  paidKeyPresent: boolean;
  freeCooldownUntil: number | null;
  paidCooldownUntil: number | null;
  activeRoute: "free" | "paid" | "none";
  freeModel: string;
  paidModel: string;
  spendCapUsd: number;
}

export interface JevSearchResultItem {
  rank: number;
  id: string;
  title: string;
  family?: string;
  kind: "bgm" | "sfx" | "mc";
  category?: string;
  source?: string;
  seconds: number;
  variantCount: number;
  fit: number;
  vote: number;
  score: number;
  tier: JevScoreTier;
}

export interface JevSearchRunStats {
  totalInScope: number;
  uniqueCandidates: number;
  candidatesScanned: number;
  apiCalls: number;
  routeUsed: string;
  modelUsed: string;
  reportedCostUsd: number | null;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
}

export interface JevSearchRun {
  id: string;
  cacheKey: string;
  query: string;
  scope: JevSearchScope;
  scanMode: "full" | "shortlist";
  limit: number;
  createdAt: string;
  createdAtMs: number;
  expiresAtMs: number | null;
  pinned: boolean;
  pinnedAt: string | null;
  stats: JevSearchRunStats;
  results: JevSearchResultItem[];
}

export interface JevScanOption {
  candidatesToScan: number;
  totalApiCalls: number;
  estInputTokens: number;
  estPaidCostUsdMax: number;
}

export interface JevEstimateResponse {
  query: string;
  scope: JevSearchScope;
  limit: number;
  scanMode: "full" | "shortlist";
  totalInScope: number;
  uniqueCandidates: number;
  candidatesToScan: number;
  choiceCalls: number;
  noulCalls: number;
  totalApiCalls: number;
  estInputTokens: number;
  estOutputTokens: number;
  estPaidCostUsdMin: number;
  estPaidCostUsdMax: number;
  provider: JevProviderStatus;
  cachedRun: JevSearchRun | null;
  shortlistOption: JevScanOption | null;
  fullOption: JevScanOption;
}

export interface JevEstimateRequest {
  query: string;
  scope: JevSearchScope;
  candidateIds?: string[];
  limit?: number;
  scanMode?: "full" | "shortlist";
}

export interface JevRunRequest extends JevEstimateRequest {
  force?: boolean;
}

export interface JevHistoryResponse {
  retentionDays: number;
  provider: JevProviderStatus;
  runs: JevSearchRun[];
}

export interface JevRunResponse {
  run: JevSearchRun;
  fromCache: boolean;
  runs: JevSearchRun[];
}

export interface JevPinResponse {
  run: JevSearchRun;
  runs: JevSearchRun[];
}

export interface JevDeleteResponse {
  deleted: true;
  runs: JevSearchRun[];
}

export interface JevSearchState {
  loaded: boolean;
  loading: boolean;
  running: boolean;
  error: string | null;
  retentionDays: number;
  provider: JevProviderStatus | null;
  runs: JevSearchRun[];
  activeRunId: string | null;
}

const listeners = new Set<() => void>();
let bindingsReady = false;
let inflightHistory: Promise<JevHistoryResponse | null> | null = null;

let state: JevSearchState = {
  loaded: false,
  loading: false,
  running: false,
  error: null,
  retentionDays: 30,
  provider: null,
  runs: [],
  activeRunId: null,
};

const emit = () => {
  for (const listener of listeners) listener();
};

const resolveActiveRunId = (runs: readonly JevSearchRun[], current: string | null): string | null => {
  if (current && runs.some((r) => r.id === current)) return current;
  return runs[0]?.id ?? null;
};

const setState = (patch: Partial<JevSearchState>) => {
  state = { ...state, ...patch };
  emit();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const readJsonOrError = async <T>(res: Response, fallback: string): Promise<T> => {
  const payload = (await res.json().catch(() => null)) as ({ error?: string } & T) | null;
  if (!res.ok) {
    throw new Error(payload?.error || `${fallback} (HTTP ${res.status})`);
  }
  if (!payload) throw new Error(fallback);
  return payload;
};

const ensureBindings = () => {
  if (bindingsReady || typeof window === "undefined") return;
  bindingsReady = true;
  onEvent("sound-jev", () => {
    void refreshJevHistory();
  });
  onHello((_, reconnect) => {
    if (reconnect) void refreshJevHistory();
  });
};

export const getJevSearchState = (): JevSearchState => state;

export const refreshJevHistory = async (): Promise<JevHistoryResponse | null> => {
  ensureBindings();
  if (inflightHistory) return inflightHistory;
  setState({ loading: true, error: null });
  const task = fetch("/api/sound-jev/history")
    .then((res) => readJsonOrError<JevHistoryResponse>(res, "Failed to load JEV search history"))
    .then((data) => {
      const runs = Array.isArray(data.runs) ? data.runs : [];
      setState({
        loaded: true,
        loading: false,
        error: null,
        retentionDays: data.retentionDays ?? 30,
        provider: data.provider ?? null,
        runs,
        activeRunId: resolveActiveRunId(runs, state.activeRunId),
      });
      return data;
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : "Failed to load JEV search history";
      setState({ loading: false, error: message });
      return null;
    })
    .finally(() => {
      inflightHistory = null;
    });
  inflightHistory = task;
  return task;
};

export const ensureJevHistory = async (): Promise<void> => {
  ensureBindings();
  if (state.loaded || inflightHistory) {
    if (inflightHistory) await inflightHistory;
    return;
  }
  await refreshJevHistory();
};

export const estimateJevSearch = async (
  req: JevEstimateRequest,
  signal?: AbortSignal,
): Promise<JevEstimateResponse> => {
  const res = await fetch("/api/sound-jev/estimate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(req),
    signal,
  });
  return readJsonOrError<JevEstimateResponse>(res, "Failed to estimate JEV search");
};

export const runJevSearch = async (req: JevRunRequest): Promise<JevRunResponse> => {
  ensureBindings();
  setState({ running: true, error: null });
  try {
    const res = await fetch("/api/sound-jev/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
    });
    const data = await readJsonOrError<JevRunResponse>(res, "JEV search failed");
    const runs = Array.isArray(data.runs) ? data.runs : [data.run, ...state.runs.filter((r) => r.id !== data.run.id)];
    setState({
      loaded: true,
      running: false,
      error: null,
      runs,
      activeRunId: data.run.id,
    });
    return data;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "JEV search failed";
    setState({ running: false, error: message });
    throw err instanceof Error ? err : new Error(message);
  }
};

export const toggleJevPin = async (id: string, pinned: boolean): Promise<JevSearchRun> => {
  ensureBindings();
  const res = await fetch(`/api/sound-jev/history/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pinned }),
  });
  const data = await readJsonOrError<JevPinResponse>(res, "Failed to update pin status");
  const runs = Array.isArray(data.runs) ? data.runs : state.runs.map((r) => (r.id === id ? data.run : r));
  setState({
    runs,
    activeRunId: resolveActiveRunId(runs, state.activeRunId),
    error: null,
  });
  return data.run;
};

export const deleteJevRun = async (id: string): Promise<void> => {
  ensureBindings();
  const res = await fetch(`/api/sound-jev/history/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const data = await readJsonOrError<JevDeleteResponse>(res, "Failed to delete JEV search run");
  const runs = Array.isArray(data.runs) ? data.runs : state.runs.filter((r) => r.id !== id);
  setState({
    runs,
    activeRunId: resolveActiveRunId(runs, state.activeRunId === id ? null : state.activeRunId),
    error: null,
  });
};

export const selectJevRun = (id: string | null): void => {
  if (state.activeRunId === id) return;
  setState({ activeRunId: id });
};

export const subscribeJevSearchState = subscribe;

export const useJevSearchState = (eager = true): JevSearchState => {
  const snapshot = useSyncExternalStore(subscribe, getJevSearchState, getJevSearchState);
  useEffect(() => {
    if (eager) void ensureJevHistory();
  }, [eager]);
  return snapshot;
};

export const formatJevUsd = (usd: number): string => {
  if (!Number.isFinite(usd) || usd <= 0) return "$0.00";
  if (usd < 0.0001) return "<$0.0001";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(3)}`;
};

export const formatJevTokens = (tokens: number): string => {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`;
  return String(Math.round(tokens));
};

export const formatJevRunCost = (stats: JevSearchRunStats): string => {
  if (stats.reportedCostUsd !== null && stats.reportedCostUsd > 0) {
    return formatJevUsd(stats.reportedCostUsd);
  }
  if (stats.routeUsed.toLowerCase().includes("free") || stats.reportedCostUsd === 0) {
    return "Free";
  }
  return "Paid";
};
