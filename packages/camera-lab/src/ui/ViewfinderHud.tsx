import { Loader2 } from "lucide-react";
import { type CSSProperties, memo, useCallback, useEffect, useRef, useState } from "react";

import { getAssetThumbUrl } from "../thumbs";
import type {
  ActiveDomainId,
  AssetTelemetry,
  CameraLabEngineApi,
  DanceTelemetry,
  GuideId,
  ViewMode,
  ViewportLayout,
  ViewportRect,
} from "../types";

interface ViewfinderHudProps {
  domain: ActiveDomainId;
  engine: CameraLabEngineApi | null;
  viewMode: ViewMode;
  guides: readonly GuideId[];
  compareEnabled: boolean;
  presetLabel: string;
  compareLabel: string | null;
  focusReticle: { x: number; y: number; key: number } | null;
}

const FREE_FLY_HINT =
  "Drag: look · WASD: fly · Space: up · Shift: down · W×2: sprint · R: reset";

const paneBoxStyle = (rect: ViewportRect, layout: ViewportLayout): CSSProperties => {
  const w = Math.max(1, layout.width);
  const h = Math.max(1, layout.height);
  const cssTop = h - (rect.y + rect.h);
  return {
    left: `${(rect.x / w) * 100}%`,
    top: `${(cssTop / h) * 100}%`,
    width: `${(rect.w / w) * 100}%`,
    height: `${(rect.h / h) * 100}%`,
  };
};

const layoutSignature = (l: ViewportLayout): string =>
  `${l.width}x${l.height}:${l.sideBySide}:${l.cameraA.x},${l.cameraA.y},${l.cameraA.w},${l.cameraA.h}:${l.cameraB ? `${l.cameraB.x},${l.cameraB.y},${l.cameraB.w},${l.cameraB.h}` : ""}:${l.director ? `${l.director.x},${l.director.y},${l.director.w},${l.director.h}` : ""}`;

const formatBounds = (b: readonly [number, number, number]): string =>
  b.map((v) => (v >= 10 ? v.toFixed(1) : v.toFixed(2))).join(" × ");

const domainTelemetrySig = (
  domain: ActiveDomainId,
  dance: DanceTelemetry | null,
  asset: AssetTelemetry | null,
): string => {
  if (domain === "dances" && dance) {
    return `d:${dance.danceId}:${dance.loading}:${dance.error ?? ""}:${dance.bpm ?? ""}`;
  }
  if (domain === "assets" && asset) {
    return `a:${asset.assetId}:${asset.cutaway}:${asset.loading}:${asset.streaming ? 1 : 0}:${asset.streamStage ?? ""}:${asset.error ?? ""}:${asset.boundsMeters.join(",")}`;
  }
  return domain;
};

export const ViewfinderHud = memo(function ViewfinderHud({
  domain,
  engine,
  viewMode,
  guides,
  compareEnabled,
  presetLabel,
  compareLabel,
  focusReticle,
}: ViewfinderHudProps) {
  const telemetryRef = useRef<HTMLSpanElement>(null);
  const telemetryBRef = useRef<HTMLSpanElement>(null);
  const horizonBarRef = useRef<HTMLDivElement>(null);
  const horizonDegRef = useRef<HTMLSpanElement>(null);
  const lastTelemetryATextRef = useRef<string>("");
  const lastTelemetryBTextRef = useRef<string>("");
  const lastRollTransformRef = useRef<string>("");
  const lastRollLevelRef = useRef<string>("");
  const lastRollTextRef = useRef<string>("");
  const sigRef = useRef<string>("");
  const domainSigRef = useRef<string>("");
  const [layout, setLayout] = useState<ViewportLayout | null>(null);
  const [danceHud, setDanceHud] = useState<DanceTelemetry | null>(null);
  const [assetHud, setAssetHud] = useState<AssetTelemetry | null>(null);
  const [thumbFailedId, setThumbFailedId] = useState<string | null>(null);

  const syncDom = useCallback((t: ReturnType<CameraLabEngineApi["getTelemetry"]>) => {
    const nextA = `${Math.round(t.mm)}mm · f/${t.fstop.toFixed(1)}`;
    if (telemetryRef.current && lastTelemetryATextRef.current !== nextA) {
      lastTelemetryATextRef.current = nextA;
      telemetryRef.current.textContent = nextA;
    }
    if (telemetryBRef.current && t.compareTelemetry) {
      const b = t.compareTelemetry;
      const nextB = `${Math.round(b.mm)}mm · f/${b.fstop.toFixed(1)}`;
      if (lastTelemetryBTextRef.current !== nextB) {
        lastTelemetryBTextRef.current = nextB;
        telemetryBRef.current.textContent = nextB;
      }
    }
    if (horizonBarRef.current) {
      const nextTransform = `translate(-50%, -50%) rotate(${(-t.rollDeg).toFixed(2)}deg)`;
      const nextLevel = Math.abs(t.rollDeg) < 0.5 ? "true" : "false";
      if (lastRollTransformRef.current !== nextTransform) {
        lastRollTransformRef.current = nextTransform;
        horizonBarRef.current.style.transform = nextTransform;
      }
      if (lastRollLevelRef.current !== nextLevel) {
        lastRollLevelRef.current = nextLevel;
        horizonBarRef.current.dataset.level = nextLevel;
      }
    }
    if (horizonDegRef.current) {
      const nextDeg = `${t.rollDeg >= 0 ? "+" : ""}${t.rollDeg.toFixed(1)}°`;
      if (lastRollTextRef.current !== nextDeg) {
        lastRollTextRef.current = nextDeg;
        horizonDegRef.current.textContent = nextDeg;
      }
    }
  }, []);

  useEffect(() => {
    if (!engine) return;
    const onFrame = (t: ReturnType<CameraLabEngineApi["getTelemetry"]>) => {
      const nextSig = layoutSignature(t.layout);
      if (nextSig !== sigRef.current) {
        sigRef.current = nextSig;
        setLayout(t.layout);
      }
      const nextDomainSig = domainTelemetrySig(t.domain, t.danceTelemetry, t.assetTelemetry);
      if (nextDomainSig !== domainSigRef.current) {
        domainSigRef.current = nextDomainSig;
        setDanceHud(t.danceTelemetry);
        setAssetHud(t.assetTelemetry);
      }
      if (t.domain === "camera") {
        syncDom(t);
      }
    };
    onFrame(engine.getTelemetry());
    return engine.subscribeFrame(onFrame);
  }, [engine, syncDom]);

  useEffect(() => {
    if (!engine) return;
    lastTelemetryATextRef.current = "";
    lastTelemetryBTextRef.current = "";
    lastRollTransformRef.current = "";
    lastRollLevelRef.current = "";
    lastRollTextRef.current = "";
    const t = engine.getTelemetry();
    setDanceHud(t.danceTelemetry);
    setAssetHud(t.assetTelemetry);
    if (domain === "camera") {
      syncDom(t);
    }
  }, [domain, engine, layout, compareEnabled, viewMode, guides, syncDom]);

  if (domain === "dances") {
    const label = danceHud?.title ?? "Dance";
    const bpmText = typeof danceHud?.bpm === "number" ? ` · ${Math.round(danceHud.bpm)} BPM` : "";
    return (
      <div className="contain-lp pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute bottom-3 left-3 flex items-center gap-2 rounded-[var(--radius-mid)] border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] backdrop-blur-sm"
          style={{ backgroundColor: "var(--badge-bg)", color: "var(--badge-fg)" }}
        >
          <span className="num font-semibold">
            {label}
            {bpmText}
          </span>
          {danceHud?.loading && (
            <span className="inline-flex items-center gap-1 text-[var(--accent)]">
              <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
              Loading…
            </span>
          )}
          {danceHud?.error && <span className="text-[var(--fx-red)]">{danceHud.error}</span>}
        </div>
        <div
          className="absolute right-3 bottom-3 hidden rounded-[var(--radius-mid)] border border-[var(--border-subtle)] px-2.5 py-1 text-[10.5px] backdrop-blur-sm sm:block"
          style={{ backgroundColor: "var(--badge-bg)", color: "var(--text-muted)" }}
        >
          {FREE_FLY_HINT}
        </div>
      </div>
    );
  }

  if (domain === "assets") {
    const label = assetHud?.label ?? "Asset";
    const bounds = assetHud ? `${formatBounds(assetHud.boundsMeters)} m` : "";
    const isInitialLoading = Boolean(assetHud?.loading);
    const isStreaming = Boolean(!isInitialLoading && assetHud?.streaming);
    const streamLabel = assetHud?.streamStage ? `Streaming ${assetHud.streamStage}…` : "Streaming detail…";
    const thumbId = assetHud?.assetId ?? null;
    const showBlurredThumb = isInitialLoading && thumbId && thumbFailedId !== thumbId;

    return (
      <div className="contain-lp pointer-events-none absolute inset-0 overflow-hidden">
        {isInitialLoading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--bg-stage)]/72 backdrop-blur-[2px]">
            {showBlurredThumb && (
              <img
                src={getAssetThumbUrl(thumbId)}
                alt=""
                onError={() => setThumbFailedId(thumbId)}
                className="absolute inset-0 h-full w-full scale-[1.04] object-cover opacity-35 blur-[12px]"
              />
            )}
            <div
              role="status"
              className="relative z-10 inline-flex items-center gap-2 rounded-[var(--radius-outer)] border border-[var(--border-strong)] bg-[var(--bg-chrome)]/92 px-3.5 py-2 text-[12px] font-medium text-[var(--text-primary)] shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
            >
              <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
              <span>Loading {label}…</span>
            </div>
          </div>
        )}

        <div
          className="absolute bottom-3 left-3 z-20 flex items-center gap-2 rounded-[var(--radius-mid)] border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] backdrop-blur-sm"
          style={{ backgroundColor: "var(--badge-bg)", color: "var(--badge-fg)" }}
        >
          <span className="font-semibold">{label}</span>
          {bounds && !isInitialLoading && (
            <span className="num font-mono text-[var(--accent)]">{bounds}</span>
          )}
          {isStreaming && (
            <span className="inline-flex items-center gap-1 text-[var(--accent)]">
              <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
              {streamLabel}
            </span>
          )}
          {assetHud?.error && <span className="text-[var(--fx-red)]">{assetHud.error}</span>}
        </div>
        <div
          className="absolute right-3 bottom-3 z-20 hidden rounded-[var(--radius-mid)] border border-[var(--border-subtle)] px-2.5 py-1 text-[10.5px] backdrop-blur-sm sm:block"
          style={{ backgroundColor: "var(--badge-bg)", color: "var(--text-muted)" }}
        >
          {FREE_FLY_HINT}
        </div>
      </div>
    );
  }

  const showCamGuides = viewMode !== "director";
  const hasThirds = showCamGuides && guides.includes("thirds");
  const hasCenter = showCamGuides && guides.includes("center");
  const hasHorizon = showCamGuides && guides.includes("horizon");
  const hasSafe = showCamGuides && guides.includes("safe");

  const camStyle: CSSProperties = layout ? paneBoxStyle(layout.cameraA, layout) : { inset: 0 };
  const camBStyle: CSSProperties | null =
    compareEnabled && layout?.cameraB ? paneBoxStyle(layout.cameraB, layout) : null;
  const directorStyle: CSSProperties | null =
    !compareEnabled && layout?.director ? paneBoxStyle(layout.director, layout) : null;

  return (
    <div className="contain-lp pointer-events-none absolute inset-0 overflow-hidden">
      {(viewMode !== "director" || compareEnabled) && (
        <div className="absolute overflow-hidden" style={camStyle}>
          {hasThirds && (
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full text-[var(--guide-line)]"
              aria-hidden="true"
            >
              <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1="66.67" y1="0" x2="66.67" y2="100" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1="0" y1="66.67" x2="100" y2="66.67" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            </svg>
          )}

          {hasSafe && (
            <div className="absolute inset-[7%] rounded-sm border border-dashed border-[var(--guide-line)]">
              <div className="absolute inset-[6%] border border-[var(--guide-safe)]" />
            </div>
          )}

          {hasCenter && (
            <svg
              viewBox="0 0 24 24"
              className="absolute top-1/2 left-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 text-[var(--accent)]"
              aria-hidden="true"
            >
              <path d="M12 4 V9 M12 15 V20 M4 12 H9 M15 12 H20" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          )}

          {hasHorizon && (
            <div
              ref={horizonBarRef}
              data-level="true"
              className="absolute top-1/2 left-1/2 flex w-32 items-center justify-between text-[var(--focus-reticle)] transition-colors duration-150 data-[level=true]:text-[var(--accent)]"
              style={{ transform: "translate(-50%, -50%)" }}
            >
              <span className="h-[1.5px] w-9 bg-current" />
              <span
                ref={horizonDegRef}
                className="num rounded bg-[var(--badge-bg)] px-1 text-[10px] font-medium text-current"
              >
                +0.0°
              </span>
              <span className="h-[1.5px] w-9 bg-current" />
            </div>
          )}

          <span
            className="absolute top-3 left-3 rounded-[var(--radius-inner)] border px-2 py-0.5 text-[11px] font-semibold backdrop-blur-sm"
            style={{
              backgroundColor: "var(--badge-bg)",
              borderColor: compareEnabled ? "var(--accent-edge)" : "var(--border-subtle)",
              color: compareEnabled ? "var(--badge-a-fg)" : "var(--badge-fg)",
            }}
          >
            {compareEnabled ? `A · ${presetLabel}` : "Camera"}
          </span>

          <div
            className="absolute bottom-3 left-3 flex items-center rounded-[var(--radius-inner)] border border-[var(--border-subtle)] px-2.5 py-0.5 text-[11px] backdrop-blur-sm"
            style={{ backgroundColor: "var(--badge-bg)", color: "var(--badge-fg)" }}
          >
            <span ref={telemetryRef} className="num font-mono tracking-tight">
              35mm · f/5.6
            </span>
          </div>
        </div>
      )}

      {camBStyle && (
        <div className="absolute overflow-hidden" style={camBStyle}>
          <span
            className="absolute top-3 left-3 rounded-[var(--radius-inner)] border border-[var(--compare-b)] px-2 py-0.5 text-[11px] font-semibold backdrop-blur-sm"
            style={{ backgroundColor: "var(--badge-bg)", color: "var(--badge-b-fg)" }}
          >
            B · {compareLabel ?? "Compare"}
          </span>
          <div
            className="absolute bottom-3 left-3 flex items-center rounded-[var(--radius-inner)] border border-[var(--border-subtle)] px-2.5 py-0.5 text-[11px] backdrop-blur-sm"
            style={{ backgroundColor: "var(--badge-bg)", color: "var(--badge-fg)" }}
          >
            <span ref={telemetryBRef} className="num font-mono tracking-tight">
              35mm · f/5.6
            </span>
          </div>
        </div>
      )}

      {directorStyle && (
        <div className="absolute overflow-hidden" style={directorStyle}>
          <span
            className="absolute top-3 left-3 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] px-2 py-0.5 text-[10.5px] font-semibold tracking-wider uppercase backdrop-blur-sm"
            style={{ backgroundColor: "var(--badge-bg)", color: "var(--badge-fg)" }}
          >
            3D Director
          </span>
          {viewMode === "director" && (
            <div
              className="absolute bottom-3 left-3 flex items-center rounded-[var(--radius-inner)] border border-[var(--border-subtle)] px-2.5 py-0.5 text-[11px] backdrop-blur-sm"
              style={{ backgroundColor: "var(--badge-bg)", color: "var(--badge-fg)" }}
            >
              <span ref={telemetryRef} className="num font-mono tracking-tight">
                35mm · f/5.6
              </span>
            </div>
          )}
        </div>
      )}

      {focusReticle && (
        <div
          key={focusReticle.key}
          className="focus-reticle-anim absolute h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--focus-reticle)] shadow-[0_0_0_1px_rgba(11,11,12,0.7)]"
          style={{ left: `${focusReticle.x}px`, top: `${focusReticle.y}px` }}
        >
          <span className="absolute top-1/2 left-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--focus-reticle)]" />
        </div>
      )}
    </div>
  );
});
