import { Button } from "@ui-sdk/react/button";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  Toast,
  ToastDescription,
  ToastRegion,
  ToastTitle,
  createToaster,
} from "@ui-sdk/react/toast";
import {
  Aperture,
  Boxes,
  Camera,
  CheckCircle2,
  Globe,
  Loader2,
  Music2,
  PanelLeftClose,
} from "lucide-react";
import {
  type ComponentType,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  CATEGORY_TIER,
  type CategoryNavId,
  type TierId,
  filterPresets,
} from "./catalogMeta";
import { ACTIVE_DOMAINS, isActiveDomainId } from "./domains/registry";
import { resolveInitialSkyState } from "./engine/skyRig";
import { loadFlySpeed, loadMoveMode } from "./engine/stageFlight";
import { PRESET_BY_ID, resolveParams } from "./presets";
import {
  type ActiveDomainId,
  type AssetTelemetry,
  type CameraLabEngineApi,
  type CameraLabState,
  DEFAULT_ASSET_ANGLE,
  DEFAULT_ASSET_ID,
  DEFAULT_DANCE_ANGLE,
  DEFAULT_PRESET_ID,
  DEFAULT_VIEW_MODE,
  type DanceTelemetry,
  type GuideId,
  type ParamKey,
  type PresetId,
  type ShotPreset,
  type SkyPresetId,
  type ViewMode,
} from "./types";
import { CatalogPanel } from "./ui/CatalogPanel";
import { DesktopAdjustPanel } from "./ui/ParamControls";
import { ScrubBar } from "./ui/ScrubBar";
import { StageViewport } from "./ui/StageViewport";
import { TopBar } from "./ui/TopBar";
import { WORLD_KIND_LABEL, loadWorldsManifest, worldItemKey } from "./worlds/worlds";
import type { WorldItem, WorldsManifest } from "./worlds/types";
import { formatAssetAiCopy, formatDanceAiCopy } from "./ui/aiCopy";
import {
  type CameraLabWindowBridge,
  createWindowBridge,
  resolveCompareTarget,
  useLabHotkeys,
} from "./ui/useLabHotkeys";
import {
  applyParsedHashState,
  applyThemeAttribute,
  flushWriteUrlHash,
  scheduleWriteUrlHash,
  writeUrlHash,
} from "./urlState";

const LazyDancesPanel = lazy(() => import("./ui/DancesPanel"));
const LazyAssetsPanel = lazy(() => import("./ui/AssetsPanel"));
const LazyWorldsPanel = lazy(() => import("./ui/WorldsPanel"));
const LazyWorldsStage = lazy(() => import("./ui/WorldsStage"));

const SIDEBAR_WIDTH_KEY = "camera-lab.sidebarWidth";
const SIDEBAR_COLLAPSED_KEY = "camera-lab.sidebarCollapsed";
const SIDEBAR_DEFAULT_WIDTH = 480;
const SIDEBAR_MIN_WIDTH = 340;
const SIDEBAR_MAX_WIDTH = 780;

const DOMAIN_ICONS: Record<ActiveDomainId, ComponentType<{ className?: string }>> = {
  camera: Camera,
  dances: Music2,
  assets: Boxes,
  worlds: Globe,
};

const clampSidebarWidth = (px: number): number =>
  Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, px)));

const loadSidebarWidth = (): number => {
  if (typeof localStorage === "undefined") return SIDEBAR_DEFAULT_WIDTH;
  try {
    const raw = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    return Number.isFinite(raw) && raw > 0 ? clampSidebarWidth(raw) : SIDEBAR_DEFAULT_WIDTH;
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
};

const loadSidebarCollapsed = (): boolean => {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
};

const saveSidebarWidth = (px: number): void => {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clampSidebarWidth(px)));
  } catch {
  }
};

const saveSidebarCollapsed = (collapsed: boolean): void => {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
  }
};

declare global {
  interface Window {
    __cameraLab?: CameraLabWindowBridge;
  }
}

interface DomainTelemetrySnap {
  dance: DanceTelemetry | null;
  asset: AssetTelemetry | null;
}

const snapshotSignature = (
  domain: ActiveDomainId,
  dance: DanceTelemetry | null,
  asset: AssetTelemetry | null,
): string => {
  if (domain === "dances" && dance) {
    return `d:${dance.danceId}:${dance.title}:${dance.durationSec}:${dance.loading}`;
  }
  if (domain === "assets" && asset) {
    return `a:${asset.assetId}:${asset.label}:${asset.scale}:${asset.subpath}:${asset.supportsCutaway}:${asset.hasAnimation}:${asset.loading}:${asset.streaming ? 1 : 0}:${asset.streamStage ?? ""}:${asset.boundsMeters.join(",")}`;
  }
  return domain;
};

const paramsEqual = (a: CameraLabState["params"], b: CameraLabState["params"]): boolean =>
  a.fov === b.fov &&
  a.distance === b.distance &&
  a.height === b.height &&
  a.roll === b.roll &&
  a.speed === b.speed &&
  a.focusDist === b.focusDist &&
  a.aperture === b.aperture &&
  a.shake === b.shake &&
  a.intensity === b.intensity;

const guidesEqual = (a: readonly GuideId[], b: readonly GuideId[]): boolean =>
  a.length === b.length && a.every((g, i) => g === b[i]);

export const sameReactVisibleState = (a: CameraLabState, b: CameraLabState): boolean =>
  a.domain === b.domain &&
  a.presetId === b.presetId &&
  a.compareEnabled === b.compareEnabled &&
  a.compareId === b.compareId &&
  a.playing === b.playing &&
  a.loop === b.loop &&
  a.playbackRate === b.playbackRate &&
  a.viewMode === b.viewMode &&
  a.theme === b.theme &&
  a.danceId === b.danceId &&
  a.danceAngle === b.danceAngle &&
  a.danceLoading === b.danceLoading &&
  a.assetId === b.assetId &&
  a.assetAngle === b.assetAngle &&
  a.assetCutaway === b.assetCutaway &&
  a.assetLoading === b.assetLoading &&
  a.flySpeed === b.flySpeed &&
  a.moveMode === b.moveMode &&
  a.skyPreset === b.skyPreset &&
  a.sunAzimuth === b.sunAzimuth &&
  a.sunElevation === b.sunElevation &&
  a.exposure === b.exposure &&
  guidesEqual(a.guides, b.guides) &&
  paramsEqual(a.params, b.params);

const onlyContinuousFieldsChanged = (a: CameraLabState, b: CameraLabState): boolean =>
  a.domain === b.domain &&
  a.presetId === b.presetId &&
  a.compareEnabled === b.compareEnabled &&
  a.compareId === b.compareId &&
  a.playing === b.playing &&
  a.loop === b.loop &&
  a.playbackRate === b.playbackRate &&
  a.viewMode === b.viewMode &&
  a.theme === b.theme &&
  a.danceId === b.danceId &&
  a.danceAngle === b.danceAngle &&
  a.danceLoading === b.danceLoading &&
  a.assetId === b.assetId &&
  a.assetAngle === b.assetAngle &&
  a.assetCutaway === b.assetCutaway &&
  a.assetLoading === b.assetLoading &&
  a.skyPreset === b.skyPreset &&
  guidesEqual(a.guides, b.guides);

function PanelFallback({ label }: { label: string }) {
  return (
    <div className="flex flex-1 items-center justify-center gap-2 text-[12px] text-[var(--text-muted)]">
      <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin text-[var(--accent)]" />
      <span>{label}</span>
    </div>
  );
}

export function App({ initialState }: { initialState: Partial<CameraLabState> }) {
  const [toaster] = useState(() => createToaster({ duration: 2400 }));
  const [engine, setEngine] = useState<CameraLabEngineApi | null>(null);
  const engineRef = useRef<CameraLabEngineApi | null>(null);
  const agentRef = useRef<unknown>(null);
  const unsubStateRef = useRef<(() => void) | null>(null);
  const unsubFrameRef = useRef<(() => void) | null>(null);
  const snapSigRef = useRef<string>("");
  const lastStateRef = useRef<CameraLabState | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [sidebarWidth, setSidebarWidth] = useState<number>(loadSidebarWidth);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(loadSidebarCollapsed);
  const [isResizing, setIsResizing] = useState(false);
  const sidebarWidthRef = useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const dragStartRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(
    null,
  );

  const [labState, setLabState] = useState<CameraLabState>(() => {
    const startId = initialState.presetId ?? DEFAULT_PRESET_ID;
    const startPreset = PRESET_BY_ID[startId] ?? PRESET_BY_ID[DEFAULT_PRESET_ID];
    const startSky = resolveInitialSkyState(initialState);
    return {
      domain: initialState.domain ?? "camera",
      presetId: startPreset.id,
      compareEnabled: initialState.compareEnabled ?? false,
      compareId: initialState.compareId ?? startPreset.compareWith ?? null,
      playing: initialState.playing ?? true,
      loop: initialState.loop ?? true,
      playbackRate: initialState.playbackRate ?? 1,
      t: initialState.t ?? 0,
      viewMode: initialState.viewMode ?? DEFAULT_VIEW_MODE,
      guides: initialState.guides ?? startPreset.guides,
      theme: "dark",
      params: resolveParams(startPreset, initialState.params),
      danceId: initialState.danceId ?? "default",
      danceAngle: initialState.danceAngle ?? DEFAULT_DANCE_ANGLE,
      danceLoading: false,
      assetId: initialState.assetId ?? DEFAULT_ASSET_ID,
      assetAngle: initialState.assetAngle ?? DEFAULT_ASSET_ANGLE,
      assetCutaway: initialState.assetCutaway ?? true,
      assetLoading: false,
      flySpeed: loadFlySpeed(),
      moveMode: loadMoveMode(),
      skyPreset: startSky.skyPreset,
      sunAzimuth: startSky.sunAzimuth,
      sunElevation: startSky.sunElevation,
      exposure: startSky.exposure,
    };
  });

  const labStateRef = useRef(labState);
  labStateRef.current = labState;

  const [domainSnap, setDomainSnap] = useState<DomainTelemetrySnap>({ dance: null, asset: null });
  const [tier, setTier] = useState<TierId>("all");
  const [category, setCategory] = useState<CategoryNavId>("all");
  const [subtopic, setSubtopic] = useState<string>("all");
  const [visibleDanceIds, setVisibleDanceIds] = useState<readonly string[]>([]);
  const [visibleAssetIds, setVisibleAssetIds] = useState<readonly string[]>([]);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [worldsManifest, setWorldsManifest] = useState<WorldsManifest | null>(null);
  const [worldsError, setWorldsError] = useState<string | null>(null);
  const [worldsLoading, setWorldsLoading] = useState(true);
  const [worldItemKeyState, setWorldItemKeyState] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadWorldsManifest()
      .then((manifest) => {
        if (!alive) return;
        setWorldsManifest(manifest);
        setWorldsLoading(false);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setWorldsError(err instanceof Error ? err.message : String(err));
        setWorldsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const setCollapsed = useCallback((next: boolean) => {
    setSidebarCollapsed(next);
    saveSidebarCollapsed(next);
  }, []);

  const toggleCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      saveSidebarCollapsed(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onFoldKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key !== "[") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      toggleCollapsed();
    };
    window.addEventListener("keydown", onFoldKey);
    return () => window.removeEventListener("keydown", onFoldKey);
  }, [toggleCollapsed]);

  const handleResizePointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: sidebarWidthRef.current,
    };
    setIsResizing(true);
  }, []);

  const handleResizePointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const next = clampSidebarWidth(drag.startWidth + (e.clientX - drag.startX));
    setSidebarWidth(next);
  }, []);

  const finishResize = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStartRef.current = null;
    setIsResizing(false);
    saveSidebarWidth(sidebarWidthRef.current);
  }, []);

  const handleResizeDoubleClick = useCallback(() => {
    setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
    saveSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
  }, []);

  const handleResizeKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 40 : 16;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      const next = clampSidebarWidth(sidebarWidthRef.current - step);
      setSidebarWidth(next);
      saveSidebarWidth(next);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = clampSidebarWidth(sidebarWidthRef.current + step);
      setSidebarWidth(next);
      saveSidebarWidth(next);
    } else if (e.key === "Home") {
      e.preventDefault();
      setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
      saveSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let disconnect: (() => void) | undefined;

    const loadAgent = () =>
      import("./agent").then(({ connectCameraLabAgent }) => {
        if (disposed) return;
        disconnect = connectCameraLabAgent(
          () => engineRef.current,
          (agent) => {
            agentRef.current = agent;
            if (window.__cameraLab) window.__cameraLab.agent = agent;
          },
        );
      });

    const mc = (
      document as Document & {
        modelContext?: { registerTool?: unknown; waitForToolsUntil?: (p: Promise<unknown>) => void };
      }
    ).modelContext;

    if (mc?.registerTool) {
      const ready = loadAgent();
      mc.waitForToolsUntil?.(ready);
    } else if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (!disposed) void loadAgent();
      });
    } else {
      void loadAgent();
    }

    return () => {
      disposed = true;
      disconnect?.();
      toaster.dismiss();
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      unsubStateRef.current?.();
      unsubFrameRef.current?.();
      flushWriteUrlHash();
      delete window.__cameraLab;
    };
  }, [toaster]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onHashChange = () => {
      const api = engineRef.current;
      if (!api) return;
      void applyParsedHashState(api, window.location.hash);
    };
    const onFlush = () => flushWriteUrlHash();
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("pointerup", onFlush, { passive: true });
    window.addEventListener("pagehide", onFlush);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("pointerup", onFlush);
      window.removeEventListener("pagehide", onFlush);
    };
  }, []);

  const handleEngineReady = useCallback((api: CameraLabEngineApi) => {
    unsubStateRef.current?.();
    unsubFrameRef.current?.();
    engineRef.current = api;
    setEngine(api);

    const syncState = (next: CameraLabState) => {
      const prev = lastStateRef.current;
      lastStateRef.current = next;
      if (!prev || !sameReactVisibleState(prev, next)) {
        setLabState(next);
      }
      if (!prev || !onlyContinuousFieldsChanged(prev, next)) {
        writeUrlHash(next);
      } else {
        scheduleWriteUrlHash(next);
      }
    };

    const syncFrameSnap = (tel: ReturnType<CameraLabEngineApi["getTelemetry"]>) => {
      const nextSig = snapshotSignature(tel.domain, tel.danceTelemetry, tel.assetTelemetry);
      if (nextSig !== snapSigRef.current) {
        snapSigRef.current = nextSig;
        setDomainSnap({ dance: tel.danceTelemetry, asset: tel.assetTelemetry });
      }
    };

    syncState(api.getState());
    syncFrameSnap(api.getTelemetry());
    unsubStateRef.current = api.subscribeState(syncState);
    unsubFrameRef.current = api.subscribeFrame(syncFrameSnap);
    window.__cameraLab = createWindowBridge(api, agentRef.current);
  }, []);

  const activePreset = PRESET_BY_ID[labState.presetId] ?? PRESET_BY_ID[DEFAULT_PRESET_ID];
  const comparePreset = labState.compareId ? PRESET_BY_ID[labState.compareId] : null;
  const activeWorld = worldsManifest?.worlds[0] ?? null;
  const activeWorldItem: WorldItem | null =
    activeWorld?.items.find((item) => worldItemKey(item) === worldItemKeyState) ??
    activeWorld?.items[0] ??
    null;
  const activeWorldItemRef = useRef<WorldItem | null>(activeWorldItem);
  activeWorldItemRef.current = activeWorldItem;
  const visiblePresets = useMemo(
    () => filterPresets({ tier, category, subtopic }),
    [tier, category, subtopic],
  );

  const flashCopied = useCallback(() => {
    setCopiedPrompt(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedPrompt(false), 1600);
  }, []);

  const copyText = useCallback(
    (text: string, title: string, description?: string) => {
      navigator.clipboard?.writeText(text).catch(() => {});
      flashCopied();
      toaster.success(title, { description: description ?? text });
    },
    [flashCopied, toaster],
  );

  const getActiveDanceCopyText = useCallback(async (): Promise<{
    text: string;
    title: string;
  }> => {
    const cur = labStateRef.current;
    const { DANCE_CATALOG } = await import("./dances/catalog.generated");
    const meta = DANCE_CATALOG.find((d) => d.id === cur.danceId);
    const title = meta?.title ?? domainSnap.dance?.title ?? cur.danceId;
    const durationSec = meta?.durationSec ?? domainSnap.dance?.durationSec ?? 0;
    const bpm = meta?.bpm ?? domainSnap.dance?.bpm;
    return {
      title,
      text: formatDanceAiCopy({ id: cur.danceId, kind: meta?.kind, title, durationSec, bpm }),
    };
  }, [domainSnap.dance]);

  const getActiveAssetCopyText = useCallback(async (): Promise<{
    text: string;
    label: string;
  }> => {
    const cur = labStateRef.current;
    const mod = await import("./assets/catalog");
    const meta = mod.ASSET_BY_ID[cur.assetId];
    const tel = domainSnap.asset;
    if (!meta) {
      return {
        label: tel?.label ?? cur.assetId,
        text: tel?.importSnippet ?? cur.assetId,
      };
    }
    const activeBounds = tel && tel.assetId === meta.id ? tel.boundsMeters : null;
    return {
      label: meta.label,
      text: formatAssetAiCopy(meta, mod.buildAssetImportSnippet(meta), activeBounds),
    };
  }, [domainSnap.asset]);

  const handleCopyWorldCommand = useCallback(
    (item: WorldItem) => {
      copyText(item.command, "World command copied", item.label);
    },
    [copyText],
  );

  const handleCopyPrompt = useCallback(async () => {
    const cur = labStateRef.current;
    if (cur.domain === "worlds") {
      const item = activeWorldItemRef.current;
      if (item) copyText(item.command, "World command copied", item.label);
      return;
    }
    if (cur.domain === "camera") {
      const preset = PRESET_BY_ID[cur.presetId] ?? PRESET_BY_ID[DEFAULT_PRESET_ID];
      const text = engineRef.current?.getDirectorPrompt() ?? preset.directorPrompt(cur.params);
      copyText(text, "Director prompt copied");
      return;
    }
    if (cur.domain === "dances") {
      const { text, title } = await getActiveDanceCopyText();
      copyText(text, "Dance snippet copied", title);
      return;
    }
    const { text, label } = await getActiveAssetCopyText();
    copyText(text, "Asset snippet copied", label);
  }, [copyText, getActiveAssetCopyText, getActiveDanceCopyText]);

  const handleCopyPromptAction = useCallback(() => {
    void handleCopyPrompt();
  }, [handleCopyPrompt]);

  const handleCopyActiveId = useCallback(() => {
    const cur = labStateRef.current;
    const id =
      cur.domain === "dances"
        ? cur.danceId
        : cur.domain === "worlds"
          ? activeWorldItemRef.current?.id ?? "worlds"
          : cur.assetId;
    copyText(id, "ID copied", id);
  }, [copyText]);

  const handleCopySnippet = useCallback(
    async (explicitSnippet?: string, explicitLabel?: string) => {
      if (explicitSnippet) {
        copyText(explicitSnippet, "Asset snippet copied", explicitLabel);
        return;
      }
      const cur = labStateRef.current;
      if (cur.domain === "dances") {
        const { text, title } = await getActiveDanceCopyText();
        copyText(text, "Dance snippet copied", title);
        return;
      }
      if (cur.domain === "assets") {
        const { text, label } = await getActiveAssetCopyText();
        copyText(text, "Asset snippet copied", label);
        return;
      }
      if (cur.domain === "worlds") {
        const item = activeWorldItemRef.current;
        if (item) copyText(item.command, "World command copied", item.label);
      }
    },
    [copyText, getActiveAssetCopyText, getActiveDanceCopyText],
  );

  const handleCopySnippetAction = useCallback(
    (explicitSnippet?: string, explicitLabel?: string) => {
      void handleCopySnippet(explicitSnippet, explicitLabel);
    },
    [handleCopySnippet],
  );

  const handleCopyJson = useCallback(() => {
    const api = engineRef.current;
    if (!api) return;
    const cur = labStateRef.current;
    if (cur.domain === "dances") {
      const tel = api.getTelemetry().danceTelemetry;
      if (!tel) return;
      copyText(JSON.stringify(tel, null, 2), "Dance JSON copied", tel.danceId);
      return;
    }
    if (cur.domain === "assets") {
      const tel = api.getTelemetry().assetTelemetry;
      if (!tel) return;
      copyText(JSON.stringify(tel, null, 2), "Asset JSON copied", tel.assetId);
      return;
    }
    if (cur.domain === "worlds") {
      const item = activeWorldItemRef.current;
      if (!item) return;
      copyText(JSON.stringify(item, null, 2), "World JSON copied", item.id);
      return;
    }
    const spec = api.getStructuredSpec();
    copyText(JSON.stringify(spec, null, 2), "Structured JSON copied", `${spec.presetId} · ${spec.mm}mm`);
  }, [copyText]);

  const handleThemeToggle = useCallback((_light: boolean) => {
    applyThemeAttribute("dark", true);
    engineRef.current?.setTheme("dark");
  }, []);

  const handleDomainChange = useCallback((next: ActiveDomainId) => {
    void engineRef.current?.setDomain(next);
  }, []);

  const handleViewModeChange = useCallback((mode: ViewMode) => {
    const api = engineRef.current;
    if (!api) return;
    if (api.getState().compareEnabled) api.setCompare(false);
    api.setViewMode(mode);
  }, []);

  const handleCompareToggle = useCallback((en: boolean) => {
    const cur = labStateRef.current;
    const preset = PRESET_BY_ID[cur.presetId] ?? PRESET_BY_ID[DEFAULT_PRESET_ID];
    engineRef.current?.setCompare(en, resolveCompareTarget(preset, cur.compareId));
  }, []);

  const handleCompareTargetChange = useCallback((id: PresetId) => {
    engineRef.current?.setCompare(true, id);
  }, []);

  const handleGuidesChange = useCallback((g: readonly GuideId[]) => {
    engineRef.current?.setGuides(g);
  }, []);

  const handleLoopToggle = useCallback((next: boolean) => {
    engineRef.current?.setLoop(next);
  }, []);

  const handleFlySpeedChange = useCallback((mps: number) => {
    engineRef.current?.setFlySpeed(mps);
  }, []);

  const handleAssetCutawayToggle = useCallback((cutaway: boolean) => {
    engineRef.current?.setAssetCutaway(cutaway);
  }, []);

  const handleResetStageView = useCallback(() => {
    engineRef.current?.resetStageView();
  }, []);

  const handleSkyPresetChange = useCallback((preset: SkyPresetId) => {
    engineRef.current?.setSkyPreset(preset);
  }, []);

  const handleSunAzimuthChange = useCallback((deg: number) => {
    engineRef.current?.setSunAzimuth(deg);
  }, []);

  const handleSunElevationChange = useCallback((deg: number) => {
    engineRef.current?.setSunElevation(deg);
  }, []);

  const handleExposureChange = useCallback((ev: number) => {
    engineRef.current?.setExposure(ev);
  }, []);

  const handleResetSky = useCallback(() => {
    engineRef.current?.resetSky();
  }, []);

  const handleTogglePlay = useCallback(() => {
    const api = engineRef.current;
    if (!api) return;
    api.setPlaying(!api.getState().playing);
  }, []);

  const handleCycleRate = useCallback((r: number) => {
    engineRef.current?.setPlaybackRate(r);
  }, []);

  const handleSelectPreset = useCallback((preset: ShotPreset) => {
    const api = engineRef.current;
    if (!api) return;
    api.selectPreset(preset.id);
    api.setPlaying(true);
  }, []);

  const handleSelectDance = useCallback((id: string) => {
    void engineRef.current?.selectDance(id);
  }, []);

  const handlePrefetchDance = useCallback((id: string) => {
    engineRef.current?.prefetchDance(id);
  }, []);

  const handleSelectAsset = useCallback((id: string) => {
    void engineRef.current?.selectAsset(id);
  }, []);

  const handlePrefetchAsset = useCallback((id: string) => {
    engineRef.current?.prefetchAsset(id);
  }, []);

  const handleChangeParam = useCallback((k: ParamKey, v: number) => {
    engineRef.current?.setParam(k, v);
  }, []);

  const handleResetParams = useCallback(() => {
    engineRef.current?.resetParams();
  }, []);

  const handleTierChange = useCallback(
    (nextTier: TierId) => {
      setTier(nextTier);
      if (nextTier !== "all" && category !== "all" && CATEGORY_TIER[category] !== nextTier) {
        setCategory("all");
        setSubtopic("all");
      }
    },
    [category],
  );

  const handleCategoryChange = useCallback(
    (nextCat: CategoryNavId) => {
      setCategory(nextCat);
      setSubtopic("all");
      if (nextCat !== "all" && tier !== "all" && CATEGORY_TIER[nextCat] !== tier) {
        setTier("all");
      }
    },
    [tier],
  );

  useLabHotkeys({
    getEngine: () => engineRef.current,
    activePreset,
    visiblePresets,
    visibleDanceIds,
    visibleAssetIds,
    tier,
    onSetTier: setTier,
    onSetCategory: setCategory,
    onSetSubtopic: setSubtopic,
    onCopyPrompt: handleCopyPromptAction,
    onToggleTheme: handleThemeToggle,
  });

  const activeItemLabel =
    labState.domain === "dances"
      ? domainSnap.dance?.title ?? labState.danceId
      : labState.domain === "assets"
        ? domainSnap.asset?.label ?? labState.assetId
        : labState.domain === "worlds"
          ? activeWorldItem?.label ?? "Worlds"
          : activePreset.label;

  const activeItemBadge =
    labState.domain === "dances"
      ? typeof domainSnap.dance?.bpm === "number"
        ? `${Math.round(domainSnap.dance.bpm)} BPM`
        : "Dance"
      : labState.domain === "assets"
        ? domainSnap.asset?.scale === "set"
          ? "Set"
          : "Prop"
        : labState.domain === "worlds"
          ? activeWorldItem
            ? WORLD_KIND_LABEL[activeWorldItem.kind]
            : "World"
          : activePreset.badge ?? activePreset.category;

  const assetSupportsCutaway = domainSnap.asset?.supportsCutaway ?? false;

  const scrubDurationSec =
    labState.domain === "dances"
      ? domainSnap.dance?.durationSec ?? 4
      : activePreset.durationSec;

  return (
    <div
      className={[
        "flex h-[100dvh] w-full overflow-hidden bg-[var(--bg-stage)] text-[var(--text-primary)]",
        isResizing ? "select-none" : "",
      ].join(" ")}
    >
      <aside
        aria-label="Showcase Library"
        aria-hidden={sidebarCollapsed}
        inert={sidebarCollapsed}
        data-resizing={isResizing ? "true" : "false"}
        data-collapsed={sidebarCollapsed ? "true" : "false"}
        className="showcase-sidebar contain-lp flex h-full shrink-0 flex-col overflow-hidden bg-[var(--bg-chrome)]"
        style={{ width: sidebarCollapsed ? 0 : sidebarWidth }}
      >
        <div
          className="flex h-full shrink-0 flex-col overflow-hidden"
          style={{ width: sidebarWidth }}
        >
          <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[var(--radius-inner)] border border-[var(--accent-edge)] bg-[var(--accent-surface)] text-[var(--accent)]">
                  <Aperture aria-hidden="true" className="h-3.5 w-3.5" />
                </span>

                <SegmentedControl
                  aria-label="Showcase Domain"
                  value={labState.domain}
                  onValueChange={(next) => {
                    if (next && isActiveDomainId(next)) handleDomainChange(next);
                  }}
                >
                  <SegmentedControlIndicator />
                  {ACTIVE_DOMAINS.map((dom) => {
                    const Icon = DOMAIN_ICONS[dom.id as ActiveDomainId];
                    return (
                      <SegmentedControlItem
                        key={dom.id}
                        value={dom.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-semibold"
                      >
                        <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                        <span>{dom.label}</span>
                      </SegmentedControlItem>
                    );
                  })}
                </SegmentedControl>
              </div>

              <Button
                aria-label="Collapse Sidebar"
                title="Hide library ([)"
                onClick={() => setCollapsed(true)}
                className="ui-press ui-hover grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <PanelLeftClose aria-hidden="true" className="h-4 w-4" />
              </Button>
            </div>

            {labState.domain === "camera" && (
              <>
                <CatalogPanel
                  activeId={labState.presetId}
                  compareEnabled={labState.compareEnabled}
                  compareId={labState.compareId}
                  tier={tier}
                  category={category}
                  subtopic={subtopic}
                  onTierChange={handleTierChange}
                  onCategoryChange={handleCategoryChange}
                  onSubtopicChange={setSubtopic}
                  onSelectPreset={handleSelectPreset}
                />

                <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-chrome)] p-3">
                  <DesktopAdjustPanel
                    engine={engine}
                    preset={activePreset}
                    params={labState.params}
                    onChangeParam={handleChangeParam}
                    onReset={handleResetParams}
                  />
                </div>
              </>
            )}

            {labState.domain === "dances" && (
              <Suspense fallback={<PanelFallback label="Loading Dances…" />}>
                <LazyDancesPanel
                  activeId={labState.danceId}
                  danceLoading={labState.danceLoading}
                  onSelectDance={handleSelectDance}
                  onPrefetchDance={handlePrefetchDance}
                  onVisibleIdsChange={setVisibleDanceIds}
                />
              </Suspense>
            )}

          {labState.domain === "assets" && (
            <Suspense fallback={<PanelFallback label="Loading Assets…" />}>
              <LazyAssetsPanel
                activeId={labState.assetId}
                assetLoading={labState.assetLoading}
                assetTelemetry={domainSnap.asset}
                copiedSnippet={copiedPrompt}
                onSelectAsset={handleSelectAsset}
                onPrefetchAsset={handlePrefetchAsset}
                onCopySnippet={handleCopySnippetAction}
                onVisibleIdsChange={setVisibleAssetIds}
              />
            </Suspense>
          )}

          {labState.domain === "worlds" && (
            <Suspense fallback={<PanelFallback label="Loading Worlds…" />}>
              <LazyWorldsPanel
                world={activeWorld}
                loading={worldsLoading}
                error={worldsError}
                activeKey={activeWorldItem ? worldItemKey(activeWorldItem) : null}
                copiedCommand={copiedPrompt}
                onSelect={(item) => setWorldItemKeyState(worldItemKey(item))}
                onCopyCommand={handleCopyWorldCommand}
              />
            </Suspense>
          )}
        </div>
      </aside>

      {!sidebarCollapsed && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Sidebar"
          aria-valuenow={sidebarWidth}
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          tabIndex={0}
          data-dragging={isResizing ? "true" : "false"}
          title="Drag to resize · Double-click to reset"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={finishResize}
          onPointerCancel={finishResize}
          onDoubleClick={handleResizeDoubleClick}
          onKeyDown={handleResizeKeyDown}
          className="sidebar-resize-handle"
        />
      )}

      <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-stage)]">
        <TopBar
          domain={labState.domain}
          activeItemLabel={activeItemLabel}
          activeItemBadge={activeItemBadge}
          sidebarCollapsed={sidebarCollapsed}
          viewMode={labState.viewMode}
          compareEnabled={labState.compareEnabled}
          compareId={labState.compareId}
          guides={labState.guides}
          loop={labState.loop}
          flySpeed={labState.flySpeed}
          copiedPrompt={copiedPrompt}
          assetCutaway={labState.assetCutaway}
          assetSupportsCutaway={assetSupportsCutaway}
          skyPreset={labState.skyPreset}
          sunAzimuth={labState.sunAzimuth}
          sunElevation={labState.sunElevation}
          exposure={labState.exposure}
          onExpandSidebar={() => setCollapsed(false)}
          onViewModeChange={handleViewModeChange}
          onCompareToggle={handleCompareToggle}
          onCompareTargetChange={handleCompareTargetChange}
          onGuidesChange={handleGuidesChange}
          onLoopToggle={handleLoopToggle}
          onFlySpeedChange={handleFlySpeedChange}
          onAssetCutawayToggle={handleAssetCutawayToggle}
          onResetStageView={handleResetStageView}
          onSkyPresetChange={handleSkyPresetChange}
          onSunAzimuthChange={handleSunAzimuthChange}
          onSunElevationChange={handleSunElevationChange}
          onExposureChange={handleExposureChange}
          onResetSky={handleResetSky}
          onCopyPrompt={handleCopyPromptAction}
          onCopyActiveId={handleCopyActiveId}
          onCopySnippet={handleCopySnippetAction}
          onCopyJson={handleCopyJson}
        />

        {labState.domain === "worlds" ? (
          <Suspense fallback={<PanelFallback label="Loading World…" />}>
            <LazyWorldsStage
              world={activeWorld}
              item={activeWorldItem}
              copiedCommand={copiedPrompt}
              onCopyCommand={handleCopyWorldCommand}
            />
          </Suspense>
        ) : (
          <>
            <StageViewport
              domain={labState.domain}
              initialState={initialState}
              viewMode={labState.viewMode}
              guides={labState.guides}
              compareEnabled={labState.compareEnabled}
              presetLabel={activePreset.label}
              compareLabel={comparePreset?.label ?? null}
              onEngineReady={handleEngineReady}
            />

            <ScrubBar
              domain={labState.domain}
              engine={engine}
              preset={activePreset}
              params={labState.params}
              durationSec={scrubDurationSec}
              playing={labState.playing}
              playbackRate={labState.playbackRate}
              hasAssetAnimation={domainSnap.asset?.hasAnimation ?? false}
              onTogglePlay={handleTogglePlay}
              onCycleRate={handleCycleRate}
            />
          </>
        )}
      </main>

      <ToastRegion toaster={toaster} side="bottom" align="end">
        {() => (
          <Toast>
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <div className="min-w-0 flex-1">
              <ToastTitle className="text-[12px] font-semibold" />
              <ToastDescription className="truncate text-[11px] text-[var(--text-muted)]" />
            </div>
          </Toast>
        )}
      </ToastRegion>
    </div>
  );
}
