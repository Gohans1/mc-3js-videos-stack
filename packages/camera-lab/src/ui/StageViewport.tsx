import { type PointerEvent, memo, useEffect, useRef, useState } from "react";

import { createCameraLabEngine } from "../engine/CameraLabEngine";
import type {
  ActiveDomainId,
  CameraLabEngineApi,
  CameraLabState,
  GuideId,
  ViewMode,
  ViewportLayout,
} from "../types";
import { ViewfinderHud } from "./ViewfinderHud";

interface StageViewportProps {
  domain: ActiveDomainId;
  initialState: Partial<CameraLabState>;
  viewMode: ViewMode;
  guides: readonly GuideId[];
  compareEnabled: boolean;
  presetLabel: string;
  compareLabel: string | null;
  onEngineReady: (engine: CameraLabEngineApi) => void;
}

const ndcFromLayout = (
  localX: number,
  localY: number,
  cssWidth: number,
  cssHeight: number,
  layout: ViewportLayout,
  compareEnabled: boolean,
  viewMode: ViewMode,
): { ndcX: number; ndcY: number } | null => {
  if (cssWidth <= 0 || cssHeight <= 0 || layout.width <= 0 || layout.height <= 0) return null;
  if (viewMode === "director" && !compareEnabled) return null;

  const px = (localX / cssWidth) * layout.width;
  const pyFromBottom = ((cssHeight - localY) / cssHeight) * layout.height;

  const r = layout.cameraA;
  const hitCameraA =
    px >= r.x && px <= r.x + r.w && pyFromBottom >= r.y && pyFromBottom <= r.y + r.h;
  if (!hitCameraA || r.w <= 0 || r.h <= 0) return null;

  return {
    ndcX: ((px - r.x) / r.w) * 2 - 1,
    ndcY: ((pyFromBottom - r.y) / r.h) * 2 - 1,
  };
};

export const StageViewport = memo(function StageViewport({
  domain,
  initialState,
  viewMode,
  guides,
  compareEnabled,
  presetLabel,
  compareLabel,
  onEngineReady,
}: StageViewportProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<CameraLabEngineApi | null>(null);
  const [engine, setEngine] = useState<CameraLabEngineApi | null>(null);
  const tapStartRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const reticleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [focusReticle, setFocusReticle] = useState<{ x: number; y: number; key: number } | null>(
    null,
  );
  const [contextLost, setContextLost] = useState(false);
  const initialRef = useRef(initialState);
  const onReadyRef = useRef(onEngineReady);
  onReadyRef.current = onEngineReady;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onLost = () => setContextLost(true);
    const onRestored = () => setContextLost(false);
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    const instance = createCameraLabEngine(canvas, initialRef.current);
    engineRef.current = instance;
    setEngine(instance);
    onReadyRef.current(instance);
    return () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      if (reticleTimerRef.current) clearTimeout(reticleTimerRef.current);
      engineRef.current = null;
      setEngine(null);
      instance.dispose();
    };
  }, []);

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (domain !== "camera") return;
    tapStartRef.current = { x: e.clientX, y: e.clientY, at: performance.now() };
  };

  const handlePointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    const start = tapStartRef.current;
    tapStartRef.current = null;
    if (domain !== "camera") return;
    const api = engineRef.current;
    if (!start || !api) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) return;
    if (performance.now() - start.at > 320) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const layout = api.getTelemetry().layout;
    const ndc = ndcFromLayout(
      localX,
      localY,
      rect.width,
      rect.height,
      layout,
      compareEnabled,
      viewMode,
    );
    if (!ndc) return;

    const hitDist = api.tapFocus(ndc.ndcX, ndc.ndcY);
    if (hitDist !== null) {
      setFocusReticle({ x: localX, y: localY, key: Date.now() });
      if (reticleTimerRef.current) clearTimeout(reticleTimerRef.current);
      reticleTimerRef.current = setTimeout(() => setFocusReticle(null), 900);
    }
  };

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden bg-[var(--bg-stage)]">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onContextMenu={(e) => {
          if (domain !== "camera") e.preventDefault();
        }}
        className="block h-full w-full"
        style={{ touchAction: "none" }}
      />
      <ViewfinderHud
        domain={domain}
        engine={engine}
        viewMode={viewMode}
        guides={guides}
        compareEnabled={compareEnabled}
        presetLabel={presetLabel}
        compareLabel={compareLabel}
        focusReticle={focusReticle}
      />
      {contextLost && (
        <div
          role="alert"
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 p-4 text-center text-[13px] text-[var(--text-primary)]"
        >
          WebGL context lost. Waiting for GPU recovery or reload the page.
        </div>
      )}
    </div>
  );
});
