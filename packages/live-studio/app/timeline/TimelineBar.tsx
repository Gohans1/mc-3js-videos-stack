import {
  ArrowLeftToLine,
  ArrowRightToLine,
  ChevronLeft,
  ChevronRight,
  FoldHorizontal,
  Link2,
  Magnet,
  MousePointer2,
  Redo2,
  ScanSearch,
  Scissors,
  ScissorsLineDashed,
  SeparatorVertical,
  Snowflake,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { type ComponentType, memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Slider } from "@/components/Slider";
import { Button } from "@/components/ui/button";

import { keys as cameraKeys } from "../camera/cam";
import { Tip } from "../components/Tip";
import { canRedo, canUndo, getHistoryFlags, redo, subscribeHistory, undo } from "../core/doc";
import { S } from "../core/state";
import { get, setPref, useStudio } from "../core/store";
import { rangeText } from "../core/time";
import { keysOf, rows as keyTracks } from "../keys/keys";
import { seekExact, seekLimit } from "../playback/transport";
import { BeatMenu } from "../sound/BeatMenu";
import { studioPlaybackEnd } from "../sound/sound";
import { setBlade } from "./blade";
import { canDelete, canSplit, deleteSelected, splitHere, trimSelected } from "./cut";
import { clearInOut } from "./inout";
import { LinkageSettings } from "./LinkageSettings";
import { togglePreviewAxis } from "./peek";
import {
  subscribeZoomSpan,
  toggleMagnet,
  ZOOM_MIN,
  zoomSpan,
  zoomTo,
  zoomToFit,
} from "./timeline";
import { addFreeze, toggleMainMagnet } from "./timing";

function Tool({
  label,
  icon: Icon,
  onClick,
  disabled,
  pressed,
}: {
  label: string;
  icon: ComponentType<{ className?: string }>;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  const name = label.replace(/ \(.*$/, "");
  return (
    <Tip label={label}>
      <Button
        variant="quiet"
        size="icon-lg"
        aria-label={name}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={onClick}
        className="pointer-coarse:size-10"
      >
        <Icon className="size-4" />
      </Button>
    </Tip>
  );
}

function ZoomSlider() {
  const total = useStudio(studioPlaybackEnd) || ZOOM_MIN;
  const ZOOM_RANGE = Math.log(total / ZOOM_MIN);
  const span = useStudio((s) => Math.min(s.span, total)),
    at = ZOOM_RANGE > 0 ? Math.log(total / span) / ZOOM_RANGE : 0;
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ZOOM_RANGE <= 0) return;
    const host = hostRef.current;
    if (!host) return;
    const thumb = host.querySelector<HTMLElement>('[data-slot="slider-thumb"]');
    const range = host.querySelector<HTMLElement>('[data-slot="slider-range"]');
    return subscribeZoomSpan((liveSpan) => {
      const clamped = Math.max(ZOOM_MIN, Math.min(total, liveSpan));
      const ratio = Math.max(0, Math.min(1, Math.log(total / clamped) / ZOOM_RANGE));
      const pct = ratio * 100;
      const pos = `calc(${pct}% + ${6 - (pct * 12) / 100}px)`;
      if (thumb) thumb.style.setProperty("--thumb-pos", pos);
      if (range) range.style.setProperty("--range-w", pct <= 0 ? "0px" : pos);
    });
  }, [total, ZOOM_RANGE]);
  return (
    <div ref={hostRef} className="w-24 px-1.5 pointer-coarse:hidden">
      <Slider
        aria-label="Timeline zoom"
        min={0}
        max={1}
        step={0.01}
        value={at}
        onValueChange={(v: number | readonly number[]) =>
          zoomTo(total / Math.exp((typeof v === "number" ? v : v[0]) * ZOOM_RANGE), {
            immediate: true,
          })
        }
      />
    </div>
  );
}

function KeyframeNavigation() {
  const cam = useStudio((s) => s.cam);
  const rev = useStudio((s) => `${s.camRev}:${s.keysRev}:${s.metaRev}`);
  const times = useMemo(() => {
    void rev;
    const end = seekLimit();
    const camera = cam ? cameraKeys.map((key) => key.t) : [];
    const tracks = keyTracks.flatMap(({ f, path }) => keysOf(f, path).map((key) => key.t));
    return [...new Set([...camera, ...tracks])]
      .filter((t) => t >= 0 && t <= end)
      .sort((a, b) => a - b);
  }, [cam, rev]);
  const [navMask, setNavMask] = useState(() => {
    const prev = times.some((t) => t < S.t - 1e-7);
    const next = times.some((t) => t > S.t + 1e-7);
    return (prev ? 1 : 0) | (next ? 2 : 0);
  });
  useEffect(() => {
    const sync = () => {
      const prev = times.some((t) => t < S.t - 1e-7);
      const next = times.some((t) => t > S.t + 1e-7);
      const mask = (prev ? 1 : 0) | (next ? 2 : 0);
      setNavMask((cur) => (cur === mask ? cur : mask));
    };
    sync();
    return S.watch("time", sync);
  }, [times]);
  if (!times.length) return null;
  const go = (direction: -1 | 1) => {
    const t =
      direction < 0
        ? times.findLast((time) => time < S.t - 1e-7)
        : times.find((time) => time > S.t + 1e-7);
    if (t !== undefined) seekExact(t);
  };
  return (
    <>
      <span aria-hidden className="bg-border mx-1 h-5 w-px" />
      <Tool
        label="Previous timeline keyframe"
        icon={ChevronLeft}
        disabled={(navMask & 1) === 0}
        onClick={() => go(-1)}
      />
      <Tool
        label="Next timeline keyframe"
        icon={ChevronRight}
        disabled={(navMask & 2) === 0}
        onClick={() => go(1)}
      />
    </>
  );
}

export const TimelineBar = memo(function TimelineBar() {
  const histMask = useSyncExternalStore(subscribeHistory, getHistoryFlags);
  const editMask = useStudio((s) => {
    void s.cam;
    void s.shots;
    void s.cameraTrackLocked;
    void s.timing;
    void s.side;
    void s.shotPick;
    void s.shotPicks;
    void s.freezePick;
    void s.layerPicks;
    void s.textPicks;
    void s.clips;
    void s.camKey;
    void s.camPicks;
    void s.keyPicks;
    void s.object;
    void s.camRev;
    return (canSplit() ? 1 : 0) | (canDelete() ? 2 : 0);
  });
  const undoDisabled = (histMask & 1) === 0 && !canUndo(),
    redoDisabled = (histMask & 2) === 0 && !canRedo(),
    splitDisabled = (editMask & 1) === 0,
    deleteDisabled = (editMask & 2) === 0;
  const magnet = useStudio((s) => s.magnet),
    previewAxis = useStudio((s) => s.previewAxis),
    previewAudio = useStudio((s) => s.previewAudio),
    inOut = useStudio((s) => s.inOut),
    picks = useStudio((s) => s.clips.length > 0 || s.layerPicks.length > 0),
    blade = useStudio((s) => s.blade);
  const timing = useStudio((s) => s.timing),
    cameraLocked = useStudio((s) => s.cameraTrackLocked),
    linkage = useStudio((s) => s.linkage),
    shotPicked = useStudio((s) => s.textPicks.length > 0 || (s.timing && s.shotPick !== null));
  const mainMagnet = useStudio((s) => s.mainMagnet);
  return (
    <div
      role="toolbar"
      aria-label="Timeline tools"
      className="scroll-fade-x scroll-fade-12 sideways:hidden col-span-full -m-0.5 mb-1 flex min-w-0 [scrollbar-width:none] items-center gap-0.5 overflow-x-auto overscroll-x-contain p-0.5 *:shrink-0"
    >
      <Tool
        label="Select (V / A)"
        icon={MousePointer2}
        pressed={!blade}
        onClick={() => setBlade(false)}
      />
      <Tool
        label="Split mode (B or C): click a sound clip or the camera row to cut it there"
        icon={ScissorsLineDashed}
        pressed={blade}
        onClick={() => setBlade(!blade)}
      />
      <span aria-hidden className="bg-border mx-1 h-5 w-px" />
      <Tool label="Undo (Ctrl+Z)" icon={Undo2} onClick={undo} disabled={undoDisabled} />
      <Tool label="Redo (Ctrl+Y)" icon={Redo2} onClick={redo} disabled={redoDisabled} />
      <span aria-hidden className="bg-border mx-1 h-5 w-px" />
      <Tool
        label="Split at the playhead (Ctrl+B): the picked sound clips, or the shot"
        icon={Scissors}
        onClick={splitHere}
        disabled={splitDisabled}
      />
      <Tool
        label="Delete left (Q): cut the picked clips' part before the playhead"
        icon={ArrowLeftToLine}
        onClick={() => trimSelected("left")}
        disabled={!picks && !shotPicked}
      />
      <Tool
        label="Delete right (W): cut the picked clips' part after the playhead"
        icon={ArrowRightToLine}
        onClick={() => trimSelected("right")}
        disabled={!picks && !shotPicked}
      />
      <Tool
        label="Delete (Delete)"
        icon={Trash2}
        onClick={deleteSelected}
        disabled={deleteDisabled}
      />
      <KeyframeNavigation />
      <BeatMenu />
      {timing && (
        <Tool
          label="Freeze: insert a still frame at the playhead"
          icon={Snowflake}
          disabled={cameraLocked}
          onClick={addFreeze}
        />
      )}
      {inOut && (
        <Tip label="In to Out (I, O): a note written inside it is about the whole stretch, and played from inside it loops. Clear it (Alt+X)">
          <Button
            variant="in-out"
            size="sm"
            aria-label={`Clear In and Out, ${rangeText(inOut)}`}
            onClick={clearInOut}
            className="ms-1.5 h-7 pointer-coarse:h-10"
          >
            {rangeText(inOut)}
            <X className="size-3.5" />
          </Button>
        </Tip>
      )}
      <span className="flex-1" />
      {timing && (
        <Tool
          label={`Main track magnet ${mainMagnet ? "on" : "off"} (Shift+Backspace): ${mainMagnet ? "close gaps when removing main-track content" : "leave gaps when removing main-track content"}`}
          icon={Magnet}
          pressed={mainMagnet}
          onClick={toggleMainMagnet}
        />
      )}
      {timing && (
        <>
          <Tool
            label={`Linkage ${linkage ? "on" : "off"} (Ctrl+L): selected layer types ${linkage ? "follow changes to shot timing" : "keep their timing when the main track changes"}`}
            icon={Link2}
            pressed={linkage}
            onClick={() => setPref("linkage", !get().linkage)}
          />
          <LinkageSettings />
        </>
      )}
      <Tool
        label={
          magnet
            ? "Auto snapping on (S): drags stick to the playhead, words, cuts and clip edges. Hold Shift to skip it once"
            : "Auto snapping off (S): drags move freely"
        }
        icon={FoldHorizontal}
        pressed={magnet}
        onClick={toggleMagnet}
      />
      <Tool
        label={
          previewAxis
            ? `Preview axis on (Shift+P): pointing at the timeline shows that frame${previewAudio ? " and plays its sound (Shift+S for picture only)" : ", the playhead stays (Shift+S adds its sound)"}. Click to turn it off`
            : "Preview axis off (Shift+P): click so pointing at the timeline shows that frame"
        }
        icon={SeparatorVertical}
        pressed={previewAxis}
        onClick={togglePreviewAxis}
      />
      <span aria-hidden className="bg-border mx-1 h-5 w-px" />
      <Tool label="Zoom to fit (Shift+Z): the whole film" icon={ScanSearch} onClick={zoomToFit} />
      <Tool label="Zoom out (-)" icon={ZoomOut} onClick={() => zoomSpan(1.5)} />
      <ZoomSlider />
      <Tool label="Zoom in (=)" icon={ZoomIn} onClick={() => zoomSpan(1 / 1.5)} />
    </div>
  );
});
