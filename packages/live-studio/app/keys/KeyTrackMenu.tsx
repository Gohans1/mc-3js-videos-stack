import { useState } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";

import { timingClock } from "../../src/timing-state.mjs";
import { setCameraTrackLocked } from "../camera/cam";
import type { Ease } from "../core/ease";
import { shotIndex } from "../core/film";
import { DURATION } from "../core/filmMeta";
import type { Bind } from "../core/state";
import { S } from "../core/state";
import { get, useStudio } from "../core/store";
import { FPS } from "../core/time";
import {
  fileOf,
  OBJECT_EASE,
  placedData,
  setClipRate,
  setKeyEase,
  startedBy,
  tools,
} from "../objects/placed-data";
import { copy, cut, hasCopy, paste } from "../timeline/clipboard";
import { ContextEaseStrip, ContextSpeedSection } from "../timeline/ContextSpeedSection";
import { scaleRowKeyTimesBySpeed } from "../timeline/speed-batch";
import { setShotsSpeed, shotSpeed } from "../timeline/timing";
import {
  editKeys,
  files,
  isPicked,
  keyOf,
  keysOf,
  pickKeys,
  removeKeys,
  setField,
} from "./keys";
import { keyAtPointer } from "./keyrows";
import type { KeyRef } from "./slice";

type KeyRowBase = {
  rowKey: string;
  f: number;
  path: string[];
  rowTimes: number[];
  selectedIndices: number[];
};

type KeySpanBase = {
  sig: string;
  refs: KeyRef[];
  rows: KeyRowBase[];
  originT: number;
  span: number;
  factor: number;
};

export function KeyTrackMenu({ bind }: { bind: Bind }) {
  useStudio((s) => s.keysRev);
  useStudio((s) => s.timingRev);
  const picks = useStudio((s) => s.keyPicks);
  const timing = useStudio((s) => s.timing);
  const cameraLocked = useStudio((s) => s.cameraTrackLocked);
  const [contextRefs, setContextRefs] = useState<KeyRef[]>([]);
  const [spanBase, setSpanBase] = useState<KeySpanBase | null>(null);

  const livePicks = picks.filter((r) => Boolean(keyOf(r)));
  const activeRefs = livePicks.length > 0 ? livePicks : contextRefs.filter((r) => Boolean(keyOf(r)));
  const primaryRef = activeRefs[0] ?? null;
  const primaryKey = primaryRef ? keyOf(primaryRef) : null;
  const placedFile = fileOf();

  const isPlacedKey =
    primaryRef !== null &&
    placedFile >= 0 &&
    primaryRef.f === placedFile &&
    primaryRef.path.length === 2 &&
    primaryRef.path[1] === "keys";
  const objName = isPlacedKey ? primaryRef.path[0]! : null;
  const obj = objName ? placedData()[objName] : null;
  const objClips = objName ? (tools()?.clipsOf(objName) ?? []) : [];
  const objRun =
    objName && primaryKey
      ? (tools()?.clipAt(objName, timingClock.sourceAt(primaryKey.t + 0.5 / FPS)) ?? null)
      : null;
  const objStarted = obj ? startedBy(obj) : null;
  const activeClip =
    objRun?.clip ??
    (obj && primaryRef ? obj.keys[primaryRef.i]?.clip : undefined) ??
    objStarted?.clip ??
    obj?.clip ??
    objClips[0] ??
    null;
  const clipRate =
    objRun?.rate ??
    (obj && primaryRef ? obj.keys[primaryRef.i]?.rate : undefined) ??
    objStarted?.rate ??
    obj?.rate ??
    1;
  const hasPlacedClip = Boolean(objName && activeClip && activeClip !== "none");

  const genericEaseSupported =
    primaryRef !== null &&
    !isPlacedKey &&
    primaryRef.i > 0 &&
    Boolean(
      S.render?.keyEases?.some(
        (x) =>
          x.edit === files[primaryRef.f]?.edit &&
          x.path.join(".") === primaryRef.path.join("."),
      ) || (primaryKey && "ease" in primaryKey),
    );
  const canShowEase =
    (isPlacedKey && primaryRef !== null && primaryRef.i > 0) || genericEaseSupported;
  const currentEase = primaryKey ? (primaryKey.ease as Ease | undefined) : undefined;

  const shotAtKey =
    timing && primaryKey ? shotIndex(Math.max(0, Math.min(DURATION, primaryKey.t))) : -1;
  const keyShotSpeed = shotAtKey >= 0 ? shotSpeed(shotAtKey) : undefined;
  const keyShotHasCurve = Boolean(keyShotSpeed?.curve);

  const applyBatchEase = (ease: Ease) => {
    if (isPlacedKey && objName && primaryRef) {
      const placedTargets = activeRefs.filter(
        (r) => r.f === placedFile && r.path[0] === objName && r.path[1] === "keys" && r.i > 0,
      );
      if (placedTargets.length > 1) {
        editKeys(placedTargets, (r, ks) => {
          ks[r.i].ease = ease;
        });
      } else {
        setKeyEase(objName, primaryRef.i, ease);
      }
      return;
    }
    if (primaryRef) {
      const targets = activeRefs.filter((r) => r.i > 0);
      if (targets.length > 1) {
        editKeys(targets, (r, ks) => {
          ks[r.i].ease = ease;
        });
      } else {
        setField(primaryRef, "ease", ease);
      }
    }
  };

  const applyKeySpanFactor = (factor: number) => {
    if (!spanBase || spanBase.refs.length < 2) return;
    const clamped = Math.max(0.1, Math.min(10, factor));
    const multiRow = spanBase.rows.length > 1;
    const rowMaps = new Map<string, Map<number, number>>();
    for (const row of spanBase.rows) {
      rowMaps.set(
        row.rowKey,
        scaleRowKeyTimesBySpeed(
          row.rowTimes,
          row.selectedIndices,
          clamped,
          DURATION,
          1 / FPS,
          multiRow ? spanBase.originT : undefined,
        ),
      );
    }
    setSpanBase((prev) => (prev ? { ...prev, factor: clamped } : prev));
    editKeys(spanBase.refs, (ref, ks) => {
      const next = rowMaps.get(`${ref.f}:${ref.path.join(".")}`)?.get(ref.i);
      if (next !== undefined && ks[ref.i]) ks[ref.i].t = next;
    });
    pickKeys(spanBase.refs);
  };

  const pasteItem = (
    <ContextMenuItem disabled={!hasCopy()} onClick={paste}>
      Paste<ContextMenuShortcut>Ctrl+V</ContextMenuShortcut>
    </ContextMenuItem>
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger
        className="min-w-0"
        onContextMenu={(e) => {
          const hitRefs = keyAtPointer(e);
          setContextRefs(hitRefs);
          if (!hitRefs.length) {
            setSpanBase(null);
            return;
          }
          const already = hitRefs.every(isPicked);
          if (!already) pickKeys(hitRefs);
          const selected = already ? get().keyPicks : hitRefs;
          const live = selected.filter((r) => Boolean(keyOf(r)));
          if (live.length > 1) {
            const byRow = new Map<string, { f: number; path: string[]; indices: number[] }>();
            const allTimes: number[] = [];
            for (const r of live) {
              allTimes.push(keyOf(r).t);
              const rowKey = `${r.f}:${r.path.join(".")}`;
              const existing = byRow.get(rowKey);
              if (existing) existing.indices.push(r.i);
              else byRow.set(rowKey, { f: r.f, path: r.path, indices: [r.i] });
            }
            const rows: KeyRowBase[] = [];
            for (const [rowKey, entry] of byRow) {
              rows.push({
                rowKey,
                f: entry.f,
                path: entry.path,
                rowTimes: keysOf(entry.f, entry.path).map((k) => k.t),
                selectedIndices: [...new Set(entry.indices)].sort((a, b) => a - b),
              });
            }
            const originT = Math.min(...allTimes);
            const span = Math.max(...allTimes) - originT;
            if (span > 1e-4) {
              setSpanBase({
                sig: live.map((r) => `${r.f}:${r.path.join(".")}:${r.i}`).join("|"),
                refs: live,
                rows,
                originT,
                span,
                factor: 1,
              });
              return;
            }
          }
          setSpanBase(null);
        }}
      >
        <canvas
          ref={bind("keyrows")}
          aria-label="Keyframe tracks for Steve and props: click a diamond to edit it, drag to retime, drag on empty space to select several"
          className="block w-full cursor-default touch-none"
        />
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-60">
        {!primaryRef || !primaryKey ? (
          pasteItem
        ) : (
          <>
            <ContextMenuGroup>
              <ContextMenuLabel>
                {activeRefs.length > 1
                  ? `${activeRefs.length} keyframes`
                  : primaryRef.path.join(".")}
              </ContextMenuLabel>
            </ContextMenuGroup>
            {hasPlacedClip && objName && activeClip && (
              <>
                <ContextSpeedSection
                  key={`anim:${objName}:${activeClip}`}
                  label="Animation speed"
                  value={clipRate}
                  onCommit={(v) => setClipRate(objName, v, activeClip)}
                />
                <ContextMenuSeparator />
              </>
            )}
            {spanBase && spanBase.span > 1e-4 && (
              <>
                <ContextSpeedSection
                  key={`span:${spanBase.sig}`}
                  label={`Span speed (${spanBase.refs.length} keys)`}
                  value={spanBase.factor}
                  durationPreview={(() => {
                    const liveTimes = spanBase.refs
                      .map((r) => keyOf(r)?.t)
                      .filter((t): t is number => typeof t === "number");
                    const liveSpan =
                      liveTimes.length > 1
                        ? Math.max(...liveTimes) - Math.min(...liveTimes)
                        : spanBase.span;
                    return { from: spanBase.span, to: liveSpan };
                  })()}
                  onCommit={applyKeySpanFactor}
                />
                <ContextMenuSeparator />
              </>
            )}
            {canShowEase && (
              <>
                <ContextEaseStrip
                  label="Keyframe ease"
                  value={currentEase}
                  fallback={isPlacedKey ? OBJECT_EASE : "smooth"}
                  onPick={applyBatchEase}
                />
                <ContextMenuSeparator />
              </>
            )}
            {timing && shotAtKey >= 0 && (
              <>
                <ContextSpeedSection
                  key={`shot:${shotAtKey}`}
                  label={`Shot ${shotAtKey} speed`}
                  value={keyShotSpeed?.rate ?? 1}
                  badge={keyShotHasCurve ? "Curve" : undefined}
                  disabled={cameraLocked}
                  statusNote={
                    cameraLocked
                      ? "Camera track is locked"
                      : keyShotHasCurve
                        ? "Curve active — changing sets constant speed"
                        : undefined
                  }
                  statusAction={
                    cameraLocked
                      ? { label: "Unlock Camera track", onClick: () => setCameraTrackLocked(false) }
                      : undefined
                  }
                  onCommit={(v) =>
                    setShotsSpeed([shotAtKey], Math.abs(v - 1) < 1e-4 ? null : { rate: v })
                  }
                />
                <ContextMenuSeparator />
              </>
            )}
            <ContextMenuItem onClick={copy}>
              Copy<ContextMenuShortcut>Ctrl+C</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onClick={cut}>
              Cut<ContextMenuShortcut>Ctrl+X</ContextMenuShortcut>
            </ContextMenuItem>
            {pasteItem}
            <ContextMenuItem onClick={() => removeKeys(activeRefs)}>
              Delete<ContextMenuShortcut>Del</ContextMenuShortcut>
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
