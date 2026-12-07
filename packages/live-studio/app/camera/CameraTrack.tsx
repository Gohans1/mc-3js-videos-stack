import { useRef, useState } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";

import { timing as timingData, timingClock } from "../../src/timing-state.mjs";
import { freezeRange, freezesOf } from "../../src/timing.mjs";
import { DURATION, SHOTS_OUT } from "../core/filmMeta";
import { transitionSelection } from "../core/selection";
import type { Bind } from "../core/state";
import { S } from "../core/state";
import { get, set, useStudio } from "../core/store";
import { SAME } from "../core/time";
import { seek } from "../playback/transport";
import { hasSweeteners, sweeten, SWEETS } from "../sound/sweeten";
import { askPaste, copyAttrs, hasAttrs } from "../timeline/attributes";
import { copy } from "../timeline/clipboard";
import {
  type BatchSpeedMode,
  ContextEaseStrip,
  ContextSpeedSection,
  FREEZE_PRESETS,
} from "../timeline/ContextSpeedSection";
import { timeAt } from "../timeline/timeline";
import {
  addFreeze,
  removeFreeze,
  scaleShotsSpeed,
  setFreezeDuration,
  setShotsSpeed,
  shotSpeed,
  sourceShot,
  timingDoc,
} from "../timeline/timing";
import { animOf, clearAnims, pickShot, shotSpan, type Slot, SLOT_NAMES } from "./anim";
import {
  applyEasyEase,
  cameraKeyShotIndex,
  canDeleteCameraKey,
  canMatchCameraKey,
  canMergeShotBefore,
  DEFAULT_EASE,
  easeKeyIndex,
  holdAfter,
  isHardCut,
  keys,
  mergeShotBefore,
  movable,
  removeKey,
  seekCameraKey,
  setCameraKeyMatchSpeed,
  setCameraTrackLocked,
  setEase,
  setKey,
  setKeyLocked,
  shotOfCut,
  splitShot,
} from "./cam";
import { cameraKeyAtPointer, cutAtPointer, shotAtPointer } from "./camrow";
import { SHOT_NAME_ID } from "./shots";
import { setTransition, TRANSITION_DRAG, transitionOf } from "./transitions";

const openTab = (i: number, side: "cam" | "anim" | "transition", slot?: Slot) => {
  set({
    ...transitionSelection({ kind: "shot", index: i, side }, get().side),
    ...(slot ? { animSlot: slot } : {}),
    ...(side === "transition" ? { lib: "transition" as const } : {}),
  });
  S.dirty = true;
};

const freezeAtPointer = (e: { clientX: number }): number => {
  if (!get().timing || !S.el?.camrow) return -1;
  const r = S.el.camrow.getBoundingClientRect();
  if (!r.width) return -1;
  const t = timeAt(e.clientX - r.left, r.width);
  const list = freezesOf(timingData);
  for (let i = 0; i < list.length; i++) {
    if (list[i]?.blank) continue;
    const [a, b] = freezeRange(timingData, timingClock, i);
    if (t >= a - 1e-4 && t <= b + 1e-4) return i;
  }
  return -1;
};

type CameraContextTarget =
  | { kind: "none" }
  | { kind: "key"; index: number }
  | { kind: "freeze"; index: number }
  | { kind: "shot"; shot: number };

export function CameraTrack({ bind, shown }: { bind: Bind; shown: boolean }) {
  const data = useStudio((s) => s.shots),
    locked = useStudio((s) => s.cameraTrackLocked),
    sound = useStudio((s) => s.sound),
    timing = useStudio((s) => s.timing),
    shotPicks = useStudio((s) => s.shotPicks);
  const [contextTarget, setContextTarget] = useState<CameraContextTarget>({ kind: "none" });
  const [batchMode, setBatchMode] = useState<BatchSpeedMode>("set");
  const [draftSpeed, setDraftSpeed] = useState<number | null>(null);
  const previewSnapRef = useRef<string | null>(null);
  useStudio((s) => s.camRev);
  useStudio((s) => s.shotsRev);
  useStudio((s) => s.timingRev);

  const keyIndex = contextTarget.kind === "key" ? contextTarget.index : -1;
  const freezeIndex = contextTarget.kind === "freeze" ? contextTarget.index : -1;
  const shot = contextTarget.kind === "shot" ? contextTarget.shot : -1;
  const key = keyIndex >= 0 ? keys[keyIndex] : undefined;
  const freezes = freezesOf(timingData);
  const freeze = freezeIndex >= 0 ? freezes[freezeIndex] : undefined;
  const hardCut = isHardCut(keyIndex);
  const canMatch = canMatchCameraKey(keyIndex);
  const [a, b] = shot >= 0 ? shotSpan(shot) : [0, DURATION];
  const cut = shot > 0 ? keys.findIndex((_, i) => shotOfCut(i) === shot) : -1;
  const inside = S.t > a + SAME * 3 && S.t < b - SAME * 3,
    anim = shot >= 0 && Object.keys(animOf(shot)).length > 0;

  const targetShots =
    shot >= 0
      ? shotPicks.length > 1 && shotPicks.includes(shot)
        ? [...new Set(shotPicks)].sort((x, y) => x - y)
        : [shot]
      : [];
  const multiShot = targetShots.length > 1;
  const targetSpeeds = targetShots.map((s) => shotSpeed(s));
  const firstShotSpeed = targetSpeeds[0];
  const shotRate = firstShotSpeed?.rate ?? 1;
  const shotHasCurve = targetSpeeds.some((sp) => Boolean(sp?.curve));
  const shotMixed =
    multiShot &&
    targetSpeeds.some(
      (sp) => Boolean(sp?.curve) || Math.abs((sp?.rate ?? 1) - shotRate) > 0.005,
    );
  const shotRanges = targetShots.map((s) => sourceShot(s)).filter(([s0, s1]) => s1 > s0);
  const totalShotSource = shotRanges.reduce((sum, [s0, s1]) => sum + (s1 - s0), 0);
  const totalShotOut = shotRanges.reduce(
    (sum, [s0, s1]) => sum + (timingClock.outputAt(s1, "before") - timingClock.outputAt(s0)),
    0,
  );
  const shotHeld = shotRanges.reduce(
    (outer, [s0, s1]) =>
      outer +
      freezes.reduce(
        (sum, f) =>
          sum +
          (!f.blank && f.at > s0 && f.at < s1
            ? f.duration + (f.padBefore ?? 0) + (f.padAfter ?? 0)
            : 0),
        0,
      ),
    0,
  );

  const keyEaseIdx = keyIndex >= 0 ? easeKeyIndex(keyIndex) : -1;
  const keyEaseTarget = keyEaseIdx >= 0 ? keys[keyEaseIdx] : undefined;
  const keyShot = keyIndex >= 0 && key ? cameraKeyShotIndex(keyIndex) : -1;
  const keyShotSpeed = keyShot >= 0 ? shotSpeed(keyShot) : undefined;
  const keyShotRate = keyShotSpeed?.rate ?? 1;
  const keyShotHasCurve = Boolean(keyShotSpeed?.curve);

  const clearPreview = () => {
    setDraftSpeed(null);
    if (previewSnapRef.current !== null) {
      timingDoc.restore(previewSnapRef.current);
      previewSnapRef.current = null;
    }
  };

  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (!open) clearPreview();
      }}
    >
      <ContextMenuTrigger
        className={cn(!shown && "hidden")}
        onContextMenu={(e) => {
          clearPreview();
          const i = cameraKeyAtPointer(e);
          if (i >= 0) {
            setContextTarget({ kind: "key", index: i });
            if (!locked) setKey(i);
            return;
          }
          const fi = freezeAtPointer(e);
          if (fi >= 0) {
            setContextTarget({ kind: "freeze", index: fi });
            if (!locked) {
              set(transitionSelection({ kind: "freeze", index: fi }, get().side));
            }
            return;
          }
          const s = shotAtPointer(e);
          if (s >= 0) {
            setContextTarget({ kind: "shot", shot: s });
            if (!locked && !get().shotPicks.includes(s)) pickShot(s);
            return;
          }
          setContextTarget({ kind: "none" });
        }}
      >
        <canvas
          ref={bind("camrow")}
          aria-label="Camera track: diamonds are keyframes, circles match speed, and double bars are hard cuts within a shot. Click a shot or keyframe to edit it. Drag to retime movable keyframes or roll shot boundaries. Right-click for more. The yellow shape is camera speed"
          className="block h-12 w-full touch-none"
          onDragOver={(e) => {
            if (locked) return;
            if (e.dataTransfer.types.includes(TRANSITION_DRAG) && cutAtPointer(e) > 0) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={(e) => {
            if (locked) return;
            const fx = e.dataTransfer.getData(TRANSITION_DRAG),
              cut = cutAtPointer(e);
            if (fx && cut > 0) {
              e.preventDefault();
              setTransition(cut, fx);
            }
          }}
        />
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-60">
        {freeze && !freeze.blank ? (
          <>
            <ContextMenuGroup>
              <ContextMenuLabel>Freeze frame</ContextMenuLabel>
            </ContextMenuGroup>
            <ContextSpeedSection
              key={`freeze:${freezeIndex}`}
              label="Freeze duration"
              value={freeze.duration}
              min={1 / 30}
              max={30}
              step={0.05}
              digits={2}
              unit="s"
              presets={FREEZE_PRESETS}
              resetValue={1}
              resetLabel="1s"
              disabled={locked}
              statusNote={locked ? "Camera track is locked" : undefined}
              statusAction={
                locked
                  ? { label: "Unlock Camera track", onClick: () => setCameraTrackLocked(false) }
                  : undefined
              }
              onPreview={(v) => {
                if (previewSnapRef.current === null) previewSnapRef.current = timingDoc.snapshot();
                setFreezeDuration(freezeIndex, v, true, 1, previewSnapRef.current);
              }}
              onCancel={clearPreview}
              onCommit={(v) => {
                clearPreview();
                setFreezeDuration(freezeIndex, v);
              }}
            />
            <ContextMenuSeparator />
            <ContextMenuItem disabled={locked} onClick={() => removeFreeze(freezeIndex)}>
              Delete freeze frame
            </ContextMenuItem>
          </>
        ) : key ? (
          <>
            <ContextMenuGroup>
              <ContextMenuLabel>
                {hardCut ? "Hard cut" : key.cut ? "Shot cut" : "Camera keyframe " + (keyIndex + 1)}
              </ContextMenuLabel>
            </ContextMenuGroup>
            {keyEaseTarget && !keyEaseTarget.locked && (
              <>
                <ContextEaseStrip
                  label="Ease into keyframe"
                  value={keyEaseTarget.ease}
                  fallback={DEFAULT_EASE}
                  disabled={locked}
                  onPick={(ease) => setEase(keyEaseIdx, ease)}
                />
                <ContextMenuSeparator />
              </>
            )}
            {timing && keyShot >= 0 && (
              <>
                <ContextSpeedSection
                  key={`keyshot:${keyShot}`}
                  label={`Shot ${keyShot} speed`}
                  value={keyShotRate}
                  badge={keyShotHasCurve ? "Curve" : undefined}
                  disabled={locked}
                  statusNote={
                    locked
                      ? "Camera track is locked"
                      : keyShotHasCurve
                        ? "Curve active — changing sets constant speed"
                        : undefined
                  }
                  statusAction={
                    locked
                      ? { label: "Unlock Camera track", onClick: () => setCameraTrackLocked(false) }
                      : undefined
                  }
                  onCommit={(v) =>
                    setShotsSpeed([keyShot], Math.abs(v - 1) < 1e-4 ? null : { rate: v })
                  }
                />
                <ContextMenuSeparator />
              </>
            )}
            {locked ? (
              <ContextMenuItem onClick={() => setCameraTrackLocked(false)}>
                Unlock Camera track
              </ContextMenuItem>
            ) : (
              <>
                <ContextMenuItem onClick={() => seekCameraKey(keyIndex)}>
                  Go to keyframe
                </ContextMenuItem>
                <ContextMenuItem disabled={!movable(keyIndex)} onClick={copy}>
                  Copy keyframe<ContextMenuShortcut>Ctrl+C</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuItem onClick={copyAttrs}>
                  Copy attributes<ContextMenuShortcut>Ctrl+Alt+C</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuItem disabled={!hasAttrs() || key.locked} onClick={askPaste}>
                  Paste attributes<ContextMenuShortcut>Ctrl+Alt+V</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  disabled={!movable(keyIndex)}
                  onClick={() => applyEasyEase([keyIndex])}
                >
                  Easy Ease<ContextMenuShortcut>F9</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuItem
                  disabled={!movable(keyIndex)}
                  onClick={() => applyEasyEase([keyIndex], true)}
                >
                  Easy Ease In<ContextMenuShortcut>Shift+F9</ContextMenuShortcut>
                </ContextMenuItem>
                {canMatch && (
                  <ContextMenuItem
                    disabled={!!key.locked}
                    onClick={() => setCameraKeyMatchSpeed(keyIndex, !key.matchSpeed)}
                  >
                    Match speed
                    {key.matchSpeed && <span className="text-muted-foreground ms-auto">on</span>}
                  </ContextMenuItem>
                )}
                <ContextMenuItem onClick={() => holdAfter(keyIndex)}>Hold 1 s</ContextMenuItem>
                <ContextMenuItem onClick={() => setKeyLocked(keyIndex, !key.locked)}>
                  {key.locked ? "Unlock keyframe" : "Lock keyframe"}
                </ContextMenuItem>
                <ContextMenuItem
                  disabled={!canDeleteCameraKey(keyIndex)}
                  onClick={() => removeKey(keyIndex)}
                >
                  {hardCut
                    ? "Delete hard cut"
                    : key.cut
                      ? "Delete cut and merge shots"
                      : "Delete keyframe"}
                </ContextMenuItem>
              </>
            )}
          </>
        ) : shot < 0 || !SHOTS_OUT[shot] ? (
          locked ? (
            <ContextMenuItem onClick={() => setCameraTrackLocked(false)}>
              Unlock Camera track
            </ContextMenuItem>
          ) : (
            <ContextMenuGroup>
              <ContextMenuLabel>No shot here</ContextMenuLabel>
            </ContextMenuGroup>
          )
        ) : (
          <>
            <ContextMenuGroup>
              <ContextMenuLabel>
                <span className="block truncate">
                  {multiShot
                    ? `${targetShots.length} shots selected`
                    : `Shot ${shot}${S.comments[shot] ? ` · ${S.comments[shot]}` : ""}`}
                </span>
                {!data && (
                  <span className="block">
                    This film keeps its shots in code: ask the AI in a note to change them
                  </span>
                )}
              </ContextMenuLabel>
            </ContextMenuGroup>
            <ContextSpeedSection
              key={`shots:${targetShots.join(",")}`}
              label={multiShot ? `Shot speed (${targetShots.length})` : "Shot speed"}
              value={multiShot && batchMode === "scale" ? 1 : shotRate}
              mixed={shotMixed}
              badge={shotHasCurve ? "Curve" : undefined}
              mode={multiShot ? batchMode : undefined}
              onModeChange={multiShot ? setBatchMode : undefined}
              disabled={locked || !timing}
              statusNote={
                locked
                  ? "Camera track is locked"
                  : !timing
                    ? "Enable film timing to change shot speed"
                    : shotHasCurve
                      ? "Curve active — changing sets constant speed"
                      : undefined
              }
              statusAction={
                locked
                  ? { label: "Unlock Camera track", onClick: () => setCameraTrackLocked(false) }
                  : undefined
              }
              durationPreview={
                timing && totalShotSource > 0
                  ? {
                      from: totalShotOut,
                      to:
                        draftSpeed !== null && !(multiShot && batchMode === "scale")
                          ? totalShotSource / draftSpeed + shotHeld
                          : undefined,
                    }
                  : null
              }
              onPreview={(v) => {
                setDraftSpeed(v);
                if (previewSnapRef.current === null) previewSnapRef.current = timingDoc.snapshot();
                if (multiShot && batchMode === "scale") {
                  scaleShotsSpeed(targetShots, v, true, previewSnapRef.current);
                } else {
                  setShotsSpeed(targetShots, { rate: v }, true, previewSnapRef.current);
                }
              }}
              onCancel={clearPreview}
              onCommit={(v) => {
                clearPreview();
                if (multiShot && batchMode === "scale") {
                  scaleShotsSpeed(targetShots, v);
                } else {
                  setShotsSpeed(targetShots, Math.abs(v - 1) < 1e-4 ? null : { rate: v });
                }
              }}
            />
            <ContextMenuSeparator />
            {locked ? (
              <ContextMenuItem onClick={() => setCameraTrackLocked(false)}>
                Unlock Camera track
              </ContextMenuItem>
            ) : (
              <>
                <ContextMenuItem
                  disabled={!data}
                  onClick={() => {
                    openTab(shot, "cam");
                    requestAnimationFrame(() => {
                      const el = document.getElementById(SHOT_NAME_ID) as HTMLInputElement | null;
                      el?.focus();
                      el?.select();
                    });
                  }}
                >
                  Rename
                </ContextMenuItem>
                <ContextMenuItem disabled={!data || !inside} onClick={splitShot}>
                  Split at playhead<ContextMenuShortcut>Ctrl+B</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuItem disabled={!timing} onClick={addFreeze}>
                  Freeze at playhead
                </ContextMenuItem>
                <ContextMenuItem
                  disabled={!canMergeShotBefore(shot, cut)}
                  onClick={() => mergeShotBefore(shot, cut)}
                >
                  Merge with shot before
                </ContextMenuItem>
                <ContextMenuItem
                  disabled={!data || shot < 1 || !S.render?.transitions}
                  onClick={() => openTab(shot, "transition")}
                >
                  Transition at the cut…
                </ContextMenuItem>
                {transitionOf(shot) && (
                  <ContextMenuItem onClick={() => setTransition(shot, null)}>
                    Remove transition
                  </ContextMenuItem>
                )}
                <ContextMenuSeparator />
                <ContextMenuItem disabled={!data} onClick={copyAttrs}>
                  Copy attributes<ContextMenuShortcut>Ctrl+Alt+C</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuItem disabled={!data || !hasAttrs()} onClick={askPaste}>
                  Paste attributes<ContextMenuShortcut>Ctrl+Alt+V</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuGroup>
                  <ContextMenuLabel>Animation</ContextMenuLabel>
                  {(["in", "out", "combo"] as const).map((slot) => (
                    <ContextMenuItem
                      key={slot}
                      disabled={!data}
                      onClick={() => openTab(shot, "anim", slot)}
                    >
                      {SLOT_NAMES[slot]}…
                      {animOf(shot)[slot] && (
                        <span className="text-muted-foreground ms-auto">on</span>
                      )}
                    </ContextMenuItem>
                  ))}
                  <ContextMenuItem disabled={!anim} onClick={() => clearAnims(shot)}>
                    Remove animations
                  </ContextMenuItem>
                </ContextMenuGroup>
                <ContextMenuSeparator />
                <ContextMenuSub>
                  <ContextMenuSubTrigger disabled={shot < 1 || !sound}>
                    Sound at the cut
                  </ContextMenuSubTrigger>
                  <ContextMenuSubContent className="min-w-48">
                    {hasSweeteners() ? (
                      SWEETS.map((p, i) => (
                        <ContextMenuItem key={p.label} onClick={() => sweeten(a, i)}>
                          {p.label}
                        </ContextMenuItem>
                      ))
                    ) : (
                      <ContextMenuGroup>
                        <ContextMenuLabel className="max-w-56">
                          This film has no cut sounds yet: ask the AI in a note to fetch the cut
                          sweeteners
                        </ContextMenuLabel>
                      </ContextMenuGroup>
                    )}
                  </ContextMenuSubContent>
                </ContextMenuSub>
                <ContextMenuSeparator />
                <ContextMenuItem onClick={() => seek(a)}>Go to shot start</ContextMenuItem>
              </>
            )}
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
