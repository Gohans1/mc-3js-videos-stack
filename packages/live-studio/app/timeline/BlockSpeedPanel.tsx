import { useEffect, useId, useRef, useState } from "react";

import { Slider } from "@/components/Slider";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";

import { timingClock } from "../../src/timing-state.mjs";
import { setCameraTrackLocked } from "../camera/cam";
import { layerItems, layerLocked, layersDoc, layerTrack } from "../camera/layers";
import { CurveEditor, EaseTiles } from "../components/EasePicker";
import {
  EmptyCard,
  FieldRow,
  Reset,
  SaveStatus,
  Section,
  ValueBox,
} from "../components/inspector";
import type { Ease } from "../core/ease";
import { shotIndex } from "../core/film";
import { DURATION } from "../core/filmMeta";
import { S } from "../core/state";
import { get, say, useStudio } from "../core/store";
import { FPS, r3, stamp } from "../core/time";
import { keyNav } from "../keys/keynav";
import {
  files,
  hold,
  keyOf,
  keysOf,
  pickKeys,
  preview as previewKeys,
  setField,
} from "../keys/keys";
import type { KeyRef } from "../keys/slice";
import {
  OBJECT_EASE,
  placedData,
  placedDoc,
  setClipRate,
  setKeyEase,
  startedBy,
  tools,
} from "../objects/placed-data";
import { saveOpenFilm, useOpenFilm } from "../openfilm/state";
import { seek } from "../playback/transport";
import {
  edit as editText,
  items as textItems,
  locked as textLocked,
  nameOf as textNameOf,
  preview as previewText,
  restore as restoreText,
  setTrack as setTextTrack,
  snapshot as snapshotText,
} from "../text/text";
import {
  AcrossSpeedView,
  applyKeyRowsSpeed,
  captureKeyRows,
  captureLayerBaselines,
  captureTextBaselines,
  type KeyRowBaseline,
  liveKeyTimesSig,
  SpeedPresetButtons,
} from "./AcrossSpeedView";
import {
  applyLayerBatchSpeed,
  applyTextBatchSpeed,
  type LayerSpanBaseline,
  neighborMaxEnd,
  scaleSpanBySpeed,
  type TextSpanBaseline,
} from "./speed-batch";
import { setShotsSpeed, shotSpeed, sourceShot, timingDoc } from "./timing";

export type BlockSpeedGroup =
  | "across"
  | "text"
  | "adjustment"
  | "openfilm"
  | "objects"
  | "keys";

function ShotSpeedInline({ atTime }: { atTime: number }) {
  const timingEnabled = useStudio((s) => s.timing);
  const cameraLocked = useStudio((s) => s.cameraTrackLocked);
  useStudio((s) => s.timingRev);
  useStudio((s) => s.shotsRev);
  const [draft, setDraft] = useState<number | null>(null);
  const snapRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (snapRef.current !== null) {
        timingDoc.restore(snapRef.current);
        snapRef.current = null;
      }
    },
    [],
  );

  if (!timingEnabled) return null;
  const shot = shotIndex(Math.max(0, Math.min(DURATION, atTime)));
  const [from, to] = sourceShot(shot);
  if (to <= from) return null;
  const sp = shotSpeed(shot);
  const rate = sp?.rate ?? 1;
  const hasCurve = Boolean(sp?.curve);
  const shown = draft ?? rate;
  const sourceLen = to - from;
  const outLen = timingClock.outputAt(to, "before") - timingClock.outputAt(from);

  const commit = (v: number) => {
    const clamped = Math.max(0.1, Math.min(10, v));
    setDraft(null);
    if (snapRef.current !== null) {
      timingDoc.restore(snapRef.current);
      snapRef.current = null;
    }
    setShotsSpeed([shot], Math.abs(clamped - 1) < 1e-4 ? null : { rate: clamped });
  };

  return (
    <Section
      title={`Shot ${shot} speed`}
      right={
        <Reset
          label={`Reset Shot ${shot} speed`}
          disabled={cameraLocked || !sp}
          onClick={() => commit(1)}
        />
      }
    >
      {cameraLocked ? (
        <Button variant="secondary" size="sm" onClick={() => setCameraTrackLocked(false)}>
          Unlock Camera track
        </Button>
      ) : (
        <>
          {hasCurve && (
            <p className="text-muted-foreground text-xs">
              Curve active on this shot — picking a speed sets constant playback rate.
            </p>
          )}
          <SpeedPresetButtons value={shown} onPick={commit} />
          <div className="flex items-center gap-2">
            <Slider
              className="min-w-0 flex-1"
              min={0.1}
              max={10}
              step={0.01}
              value={shown}
              aria-label={`Shot ${shot} speed`}
              onValueChange={(v) => {
                const next = typeof v === "number" ? v : v[0];
                if (snapRef.current === null) snapRef.current = timingDoc.snapshot();
                setDraft(next);
                setShotsSpeed([shot], { rate: next }, true, snapRef.current);
              }}
              onValueCommitted={(v) => commit(typeof v === "number" ? v : v[0])}
              onValueCancelled={() => {
                setDraft(null);
                if (snapRef.current !== null) {
                  timingDoc.restore(snapRef.current);
                  snapRef.current = null;
                }
              }}
            />
            <ValueBox
              name={`Shot ${shot} speed`}
              value={shown}
              min={0.1}
              max={10}
              step={0.01}
              digits={2}
              unit="x"
              onSave={commit}
            />
          </div>
          <p className="text-muted-foreground text-xs tabular-nums">
            Duration {sourceLen.toFixed(2)}s → {outLen.toFixed(2)}s
          </p>
        </>
      )}
    </Section>
  );
}

function KeySpanSpeedSection({ live }: { live: readonly KeyRef[] }) {
  const sig = live.map((r) => `${r.f}:${r.path.join(".")}:${r.i}`).join("|");
  const currentTimesSig = liveKeyTimesSig(live);
  const [spanDraft, setSpanDraft] = useState<number | null>(null);
  const [spanState, setSpanState] = useState<{
    sig: string;
    expectedTimesSig: string;
    factor: number;
    originT: number;
    span: number;
    rows: KeyRowBaseline[];
  }>({ sig: "", expectedTimesSig: "", factor: 1, originT: 0, span: 0, rows: [] });

  let activeSpan = spanState;
  if (
    live.length > 1 &&
    (activeSpan.sig !== sig || activeSpan.expectedTimesSig !== currentTimesSig)
  ) {
    const captured = captureKeyRows(live);
    activeSpan = {
      sig,
      expectedTimesSig: currentTimesSig,
      factor: 1,
      originT: captured.originT,
      span: captured.span,
      rows: captured.rows,
    };
    setSpanState(activeSpan);
    setSpanDraft(null);
  }

  if (live.length <= 1 || activeSpan.span <= 1e-4) return null;

  const shownFactor = spanDraft ?? activeSpan.factor;

  const scaleKeySpan = (factor: number) => {
    const clamped = Math.max(0.1, Math.min(10, factor));
    setSpanDraft(null);
    applyKeyRowsSpeed(live, activeSpan.rows, activeSpan.originT, clamped);
    pickKeys([...live]);
    const written = liveKeyTimesSig(live);
    setSpanState((prev) => ({ ...prev, expectedTimesSig: written, factor: clamped }));
  };

  return (
    <Section
      title={`Keyframe span speed (${live.length})`}
      right={
        <Reset
          label="Reset keyframe span speed"
          disabled={Math.abs(shownFactor - 1) < 0.005}
          onClick={() => scaleKeySpan(1)}
        />
      }
    >
      <SpeedPresetButtons value={shownFactor} onPick={scaleKeySpan} />
      <div className="flex items-center gap-2">
        <Slider
          className="min-w-0 flex-1"
          min={0.1}
          max={10}
          step={0.01}
          value={shownFactor}
          aria-label="Keyframe span speed"
          onValueChange={(v) => setSpanDraft(typeof v === "number" ? v : v[0])}
          onValueCommitted={(v) => scaleKeySpan(typeof v === "number" ? v : v[0])}
          onValueCancelled={() => setSpanDraft(null)}
        />
        <ValueBox
          name="Keyframe span speed"
          value={shownFactor}
          min={0.1}
          max={10}
          step={0.01}
          digits={2}
          unit="x"
          onSave={scaleKeySpan}
        />
      </div>
      <p className="text-muted-foreground text-xs tabular-nums">
        Baseline span {activeSpan.span.toFixed(2)}s
      </p>
    </Section>
  );
}

function TextSpeedView() {
  const picks = useStudio((s) => s.textPicks);
  const saved = useStudio((s) => s.textSaved);
  const textRev = useStudio((s) => s.textRev);
  const rippleId = useId();
  const [ripple, setRipple] = useState(false);

  const live = picks.filter((i) => Boolean(textItems[i]));
  const sig = live.join(",");
  const [state, setState] = useState<{
    sig: string;
    rev: number;
    factor: number;
    entries: TextSpanBaseline[];
  }>(() => ({ sig: "", rev: -1, factor: 1, entries: [] }));
  const dragSnap = useRef<string | null>(null);
  const preDragFactor = useRef(1);

  useEffect(
    () => () => {
      if (dragSnap.current !== null) {
        restoreText(dragSnap.current);
        dragSnap.current = null;
      }
    },
    [],
  );

  let active = state;
  if (active.sig !== sig || active.rev !== textRev) {
    active = { sig, rev: textRev, factor: 1, entries: captureTextBaselines(live) };
    setState(active);
  }

  if (!live.length) {
    return (
      <EmptyCard title="No text selected" className="mx-3 mt-1">
        Click a text or annotation block on the timeline to change its speed and duration.
      </EmptyCard>
    );
  }

  const editable = active.entries.filter((e) => !textLocked(e.index));
  const allLocked = editable.length === 0;
  const firstIdx = live[0]!;
  const first = textItems[firstIdx]!;
  const firstTrack = first.track ?? 0;
  const firstBase = active.entries[0]!;
  const single = live.length === 1;

  const applyFactor = (factor: number, livePreview: boolean) => {
    if (allLocked) return;
    const clamped = Math.max(0.1, Math.min(10, factor));
    const mutate = (f: { items: typeof textItems }) =>
      applyTextBatchSpeed(f.items, editable, clamped, {
        ripple: !single && ripple,
        timelineEnd: DURATION,
        minLen: 1 / FPS,
      });
    if (livePreview) {
      if (dragSnap.current === null) {
        dragSnap.current = snapshotText();
        preDragFactor.current = active.factor;
      }
      restoreText(dragSnap.current);
      previewText(mutate);
      setState((prev) => ({ ...prev, rev: get().textRev, factor: clamped }));
      return;
    }
    if (dragSnap.current !== null) {
      restoreText(dragSnap.current);
      dragSnap.current = null;
    }
    editText(mutate);
    setState((prev) => ({ ...prev, rev: get().textRev, factor: clamped }));
  };

  const currentDur = r3(first.to - first.from);
  const baseDur = r3(firstBase.to - firstBase.from);

  return (
    <div
      data-arrow-scroll
      className="scroll-fade flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain pb-3 *:shrink-0"
    >
      <SaveStatus state={saved} hideWhenIdle className="block px-3 pb-1" />
      <Section
        title={single ? `Speed · ${textNameOf(first)}` : `Speed · ${live.length} text items`}
        right={
          <Reset
            label="Reset speed to 1x"
            disabled={allLocked || Math.abs(active.factor - 1) < 0.005}
            onClick={() => applyFactor(1, false)}
          />
        }
      >
        {allLocked ? (
          <div className="flex flex-col gap-2">
            <p className="text-muted-foreground text-xs">This text track is locked.</p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setTextTrack(firstTrack, { lock: false })}
            >
              Unlock Text track {firstTrack + 1}
            </Button>
          </div>
        ) : (
          <>
            {!single && (
              <Field orientation="horizontal" className="justify-between">
                <FieldLabel htmlFor={rippleId} variant="inline">
                  Ripple group timing
                </FieldLabel>
                <Switch id={rippleId} checked={ripple} onCheckedChange={setRipple} />
              </Field>
            )}
            <SpeedPresetButtons value={active.factor} onPick={(v) => applyFactor(v, false)} />
            <div className="flex items-center gap-2">
              <Slider
                className="min-w-0 flex-1"
                min={0.1}
                max={10}
                step={0.01}
                value={active.factor}
                aria-label="Text speed"
                onValueChange={(v) => applyFactor(typeof v === "number" ? v : v[0], true)}
                onValueCommitted={(v) => applyFactor(typeof v === "number" ? v : v[0], false)}
                onValueCancelled={() => {
                  if (dragSnap.current !== null) {
                    restoreText(dragSnap.current);
                    dragSnap.current = null;
                    setState((prev) => ({
                      ...prev,
                      rev: get().textRev,
                      factor: preDragFactor.current,
                    }));
                  }
                }}
              />
              <ValueBox
                name="Text speed"
                value={active.factor}
                min={0.1}
                max={10}
                step={0.01}
                digits={2}
                unit="x"
                onSave={(v) => applyFactor(v, false)}
              />
            </div>
            {single && (
              <FieldRow label="Duration">
                <span className="text-muted-foreground text-ui tabular-nums">
                  {stamp(first.from)} → {stamp(first.to)}
                </span>
                <div className="ms-auto">
                  <ValueBox
                    name="Text duration"
                    value={currentDur}
                    min={1 / FPS}
                    max={Math.max(1 / FPS, firstBase.maxEnd - firstBase.from)}
                    step={0.05}
                    digits={2}
                    unit="s"
                    onSave={(nextDur) => {
                      const nextFactor = Math.max(
                        0.1,
                        Math.min(10, baseDur / Math.max(1 / FPS, nextDur)),
                      );
                      applyFactor(nextFactor, false);
                    }}
                  />
                </div>
              </FieldRow>
            )}
            <p className="text-muted-foreground text-xs tabular-nums">
              Baseline {baseDur.toFixed(2)}s → {currentDur.toFixed(2)}s
              {single && (first.in?.len || first.out?.len)
                ? ` · fx ${first.in?.len ? `in ${first.in.len.toFixed(2)}s` : ""}${first.in?.len && first.out?.len ? " / " : ""}${first.out?.len ? `out ${first.out.len.toFixed(2)}s` : ""}`
                : ""}
            </p>
          </>
        )}
      </Section>
    </div>
  );
}

function AdjustmentSpeedView() {
  const picks = useStudio((s) => s.layerPicks);
  const saved = useStudio((s) => s.layersSaved);
  const layersRev = useStudio((s) => s.layersRev);
  const rippleId = useId();
  const [ripple, setRipple] = useState(false);

  const items = layerItems();
  const live = picks.filter((id) => items.some((it) => it.id === id));
  const sig = live.join(",");
  const [state, setState] = useState<{
    sig: string;
    rev: number;
    factor: number;
    entries: LayerSpanBaseline[];
  }>(() => ({ sig: "", rev: -1, factor: 1, entries: [] }));
  const dragSnap = useRef<string | null>(null);
  const preDragFactor = useRef(1);

  useEffect(
    () => () => {
      if (dragSnap.current !== null) {
        layersDoc.restore(dragSnap.current);
        dragSnap.current = null;
      }
    },
    [],
  );

  let active = state;
  if (active.sig !== sig || active.rev !== layersRev) {
    active = { sig, rev: layersRev, factor: 1, entries: captureLayerBaselines(live) };
    setState(active);
  }

  if (!live.length) {
    return (
      <EmptyCard title="No adjustment layer selected" className="mx-3 mt-1">
        Click an adjustment layer on the timeline to change its speed and duration.
      </EmptyCard>
    );
  }

  const editable = active.entries.filter((e) => !layerLocked(e.id));
  const allLocked = editable.length === 0;
  const first = items.find((x) => x.id === live[0])!;
  const firstBase = active.entries[0]!;
  const single = live.length === 1;

  const applyFactor = (factor: number, livePreview: boolean) => {
    if (allLocked) return;
    const clamped = Math.max(0.1, Math.min(10, factor));
    const mutate = (f: { items: ReturnType<typeof layerItems> }) =>
      applyLayerBatchSpeed(f.items, editable, clamped, {
        ripple: !single && ripple,
        timelineEnd: DURATION,
        minLen: 1 / FPS,
      });
    if (livePreview) {
      if (dragSnap.current === null) {
        dragSnap.current = layersDoc.snapshot();
        preDragFactor.current = active.factor;
      }
      layersDoc.restore(dragSnap.current);
      layersDoc.preview(mutate);
      setState((prev) => ({ ...prev, rev: get().layersRev, factor: clamped }));
      return;
    }
    if (dragSnap.current !== null) {
      layersDoc.restore(dragSnap.current);
      dragSnap.current = null;
    }
    layersDoc.edit(mutate);
    setState((prev) => ({ ...prev, rev: get().layersRev, factor: clamped }));
  };

  const currentDur = r3(first.to - first.from);
  const baseDur = r3(firstBase.to - firstBase.from);

  return (
    <div
      data-arrow-scroll
      className="scroll-fade flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain pb-3 *:shrink-0"
    >
      <SaveStatus state={saved} hideWhenIdle className="block px-3 pb-1" />
      <Section
        title={single ? `Speed · ${first.name}` : `Speed · ${live.length} adjustment layers`}
        right={
          <Reset
            label="Reset speed to 1x"
            disabled={allLocked || Math.abs(active.factor - 1) < 0.005}
            onClick={() => applyFactor(1, false)}
          />
        }
      >
        {allLocked ? (
          <div className="flex flex-col gap-2">
            <p className="text-muted-foreground text-xs">Adjustment track is locked.</p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                layersDoc.edit((f) => {
                  f.tracks ??= {};
                  f.tracks[first.track] = { ...layerTrack(first.track), lock: undefined };
                })
              }
            >
              Unlock Adjustment {first.track + 1}
            </Button>
          </div>
        ) : (
          <>
            {!single && (
              <Field orientation="horizontal" className="justify-between">
                <FieldLabel htmlFor={rippleId} variant="inline">
                  Ripple group timing
                </FieldLabel>
                <Switch id={rippleId} checked={ripple} onCheckedChange={setRipple} />
              </Field>
            )}
            <SpeedPresetButtons value={active.factor} onPick={(v) => applyFactor(v, false)} />
            <div className="flex items-center gap-2">
              <Slider
                className="min-w-0 flex-1"
                min={0.1}
                max={10}
                step={0.01}
                value={active.factor}
                aria-label="Adjustment layer speed"
                onValueChange={(v) => applyFactor(typeof v === "number" ? v : v[0], true)}
                onValueCommitted={(v) => applyFactor(typeof v === "number" ? v : v[0], false)}
                onValueCancelled={() => {
                  if (dragSnap.current !== null) {
                    layersDoc.restore(dragSnap.current);
                    dragSnap.current = null;
                    setState((prev) => ({
                      ...prev,
                      rev: get().layersRev,
                      factor: preDragFactor.current,
                    }));
                  }
                }}
              />
              <ValueBox
                name="Adjustment layer speed"
                value={active.factor}
                min={0.1}
                max={10}
                step={0.01}
                digits={2}
                unit="x"
                onSave={(v) => applyFactor(v, false)}
              />
            </div>
            {single && (
              <FieldRow label="Duration">
                <span className="text-muted-foreground text-ui tabular-nums">
                  {stamp(first.from)} → {stamp(first.to)}
                </span>
                <div className="ms-auto">
                  <ValueBox
                    name="Layer duration"
                    value={currentDur}
                    min={1 / FPS}
                    max={Math.max(1 / FPS, firstBase.maxEnd - firstBase.from)}
                    step={0.05}
                    digits={2}
                    unit="s"
                    onSave={(nextDur) => {
                      const nextFactor = Math.max(
                        0.1,
                        Math.min(10, baseDur / Math.max(1 / FPS, nextDur)),
                      );
                      applyFactor(nextFactor, false);
                    }}
                  />
                </div>
              </FieldRow>
            )}
            <p className="text-muted-foreground text-xs tabular-nums">
              Baseline {baseDur.toFixed(2)}s → {currentDur.toFixed(2)}s
            </p>
          </>
        )}
      </Section>
    </div>
  );
}

function OpenFilmSpeedView() {
  const doc = useOpenFilm((s) => s.doc);
  const selection = useOpenFilm((s) => s.selection);
  const id = selection.kind === "none" ? null : selection.id;
  const item = id ? (doc.data.items.find((it) => it.id === id) ?? null) : null;

  const [draft, setDraft] = useState<number | null>(null);
  const [state, setState] = useState<{
    id: string;
    rev: number;
    pendingSaves: number;
    factor: number;
    from: number;
    to: number;
    maxEnd: number;
  }>({ id: "", rev: -1, pendingSaves: 0, factor: 1, from: 0, to: 1, maxEnd: DURATION });

  const others = item
    ? doc.data.items.filter(
        (other) => other.id !== item.id && (other.track ?? 0) === (item.track ?? 0),
      )
    : [];

  let active = state;
  if (item && active.id !== item.id) {
    active = {
      id: item.id,
      rev: doc.revision,
      pendingSaves: 0,
      factor: 1,
      from: item.from,
      to: item.to,
      maxEnd: neighborMaxEnd(item.from, item.to, others, Math.max(DURATION, item.to + 30)),
    };
    setState(active);
    setDraft(null);
  } else if (item && active.rev !== doc.revision) {
    if (active.pendingSaves > 0) {
      active = { ...active, rev: doc.revision, pendingSaves: active.pendingSaves - 1 };
      setState(active);
    } else {
      active = {
        id: item.id,
        rev: doc.revision,
        pendingSaves: 0,
        factor: 1,
        from: item.from,
        to: item.to,
        maxEnd: neighborMaxEnd(item.from, item.to, others, Math.max(DURATION, item.to + 30)),
      };
      setState(active);
      setDraft(null);
    }
  }

  if (!item) {
    return (
      <EmptyCard title="No overlay selected" className="mx-3 mt-1">
        Click an overlay block on the Overlays track to change its speed and duration.
      </EmptyCard>
    );
  }

  const commitFactor = (factor: number) => {
    const clamped = Math.max(0.1, Math.min(10, factor));
    const scaled = scaleSpanBySpeed(active.from, active.to, clamped, active.maxEnd, 1 / FPS);
    setDraft(null);
    setState((prev) => ({ ...prev, factor: clamped, pendingSaves: prev.pendingSaves + 1 }));
    void saveOpenFilm(
      doc.data.items.map((it) =>
        it.id === item.id ? { ...it, from: scaled.from, to: scaled.to } : it,
      ),
    ).catch((err) => {
      setState((prev) => ({ ...prev, pendingSaves: Math.max(0, prev.pendingSaves - 1) }));
      say(err instanceof Error ? err.message : String(err));
    });
  };

  const shown = draft ?? active.factor;
  const title = item.asset.split("/").pop() ?? item.asset;
  const baseDur = r3(active.to - active.from);
  const curDur = r3(item.to - item.from);

  return (
    <div
      data-arrow-scroll
      className="scroll-fade flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain pb-3 *:shrink-0"
    >
      <Section
        title={`Speed · ${title}`}
        right={
          <Reset
            label="Reset overlay speed to 1x"
            disabled={Math.abs(shown - 1) < 0.005}
            onClick={() => commitFactor(1)}
          />
        }
      >
        <SpeedPresetButtons value={shown} onPick={commitFactor} />
        <div className="flex items-center gap-2">
          <Slider
            className="min-w-0 flex-1"
            min={0.1}
            max={10}
            step={0.01}
            value={shown}
            aria-label="Overlay speed"
            onValueChange={(v) => setDraft(typeof v === "number" ? v : v[0])}
            onValueCommitted={(v) => commitFactor(typeof v === "number" ? v : v[0])}
            onValueCancelled={() => setDraft(null)}
          />
          <ValueBox
            name="Overlay speed"
            value={shown}
            min={0.1}
            max={10}
            step={0.01}
            digits={2}
            unit="x"
            onSave={commitFactor}
          />
        </div>
        <FieldRow label="Duration">
          <span className="text-muted-foreground text-ui tabular-nums">
            {stamp(item.from)} → {stamp(item.to)}
          </span>
          <div className="ms-auto">
            <ValueBox
              name="Overlay duration"
              value={curDur}
              min={1 / FPS}
              max={Math.max(1 / FPS, active.maxEnd - active.from)}
              step={0.05}
              digits={2}
              unit="s"
              onSave={(nextDur) => {
                const nextFactor = Math.max(0.1, Math.min(10, baseDur / Math.max(1 / FPS, nextDur)));
                commitFactor(nextFactor);
              }}
            />
          </div>
        </FieldRow>
        <p className="text-muted-foreground text-xs tabular-nums">
          Baseline {baseDur.toFixed(2)}s → {curDur.toFixed(2)}s
        </p>
      </Section>
    </div>
  );
}

function ObjectSpeedView() {
  const name = useStudio((s) => s.object);
  const keyPicks = useStudio((s) => s.keyPicks);
  const saved = useStudio((s) => s.keysSaved);
  useStudio((s) => s.keysRev);
  const [clipDraft, setClipDraft] = useState<number | null>(null);
  const [lastName, setLastName] = useState<string | null>(name);

  if (lastName !== name) {
    setLastName(name);
    setClipDraft(null);
  }

  if (!name) {
    return (
      <EmptyCard title="No object selected" className="mx-3 mt-1">
        Click an object keyframe on the timeline to adjust its animation speed and easing.
      </EmptyCard>
    );
  }
  const o = placedData()[name];
  if (!o) return null;

  const liveKeys = keyPicks.filter((p) => Boolean(keyOf(p)));
  const clips = tools()?.clipsOf(name) ?? [];
  const run = tools()?.clipAt(name, timingClock.sourceAt(S.t + 0.5 / FPS)) ?? null;
  const by = startedBy(o);
  const activeClip =
    run?.clip ?? by?.clip ?? o.clip ?? clips.find((c) => /idle/i.test(c)) ?? clips[0] ?? null;
  const clipRate = run?.rate ?? by?.rate ?? o.rate ?? 1;
  const shownRate = clipDraft ?? clipRate;
  const hasClip = Boolean(activeClip && activeClip !== "none");

  const commitClipRate = (v: number) => {
    setClipDraft(null);
    if (activeClip) setClipRate(name, v, activeClip);
  };

  const pickedIndex =
    keyPicks.length === 1 && keyPicks[0]!.path[0] === name && keyPicks[0]!.path[1] === "keys"
      ? keyPicks[0]!.i
      : -1;
  const nav = keyNav(
    o.keys.map((k) => k.t),
    S.t,
    0.5 / FPS,
  );
  const easeIdx = pickedIndex > 0 ? pickedIndex : nav.here > 0 ? nav.here : -1;
  const k = easeIdx > 0 ? o.keys[easeIdx] : null;
  const curve = k && Array.isArray(k.ease) ? k.ease : null;

  return (
    <div
      data-arrow-scroll
      className="scroll-fade flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain pb-3 *:shrink-0"
    >
      <SaveStatus state={saved} hideWhenIdle className="block px-3 pb-1" />
      <KeySpanSpeedSection live={liveKeys} />
      {hasClip && activeClip && (
        <Section
          title={`Animation speed · ${name}`}
          right={
            <Reset
              label="Reset animation speed"
              disabled={Math.abs(shownRate - 1) < 0.005}
              onClick={() => commitClipRate(1)}
            />
          }
        >
          <SpeedPresetButtons value={shownRate} onPick={commitClipRate} />
          <div className="flex items-center gap-2">
            <Slider
              className="min-w-0 flex-1"
              min={0.1}
              max={10}
              step={0.05}
              value={shownRate}
              aria-label="Animation speed"
              onValueChange={(v) => setClipDraft(typeof v === "number" ? v : v[0])}
              onValueCommitted={(v) => commitClipRate(typeof v === "number" ? v : v[0])}
              onValueCancelled={() => setClipDraft(null)}
            />
            <ValueBox
              name="Animation speed"
              value={shownRate}
              min={0.1}
              max={10}
              step={0.05}
              digits={2}
              unit="x"
              onSave={commitClipRate}
            />
          </div>
          <p className="text-muted-foreground text-xs">Clip: {activeClip}</p>
        </Section>
      )}

      <Section title={`Keyframe easing · ${name}`}>
        {k && easeIdx > 0 ? (
          <>
            <p className="text-muted-foreground text-xs tabular-nums">
              {stamp(o.keys[easeIdx - 1]!.t)} → {stamp(k.t)}
            </p>
            <EaseTiles
              value={k.ease}
              fallback={OBJECT_EASE}
              onPick={(v) => setKeyEase(name, easeIdx, v)}
            />
            {curve && (
              <CurveEditor
                value={curve}
                doc={placedDoc}
                preview={(v) => placedDoc.preview(name, easeIdx, v)}
                onSave={(v) => setKeyEase(name, easeIdx, v)}
              />
            )}
          </>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="text-muted-foreground text-xs">
              {o.keys.length > 1
                ? "Select a keyframe after the first one to shape its easing curve."
                : "Add a second keyframe to shape motion speed between poses."}
            </p>
            {o.keys.length > 1 && (
              <div className="flex flex-wrap gap-1">
                {o.keys.slice(1).map((keyItem, idx) => (
                  <Button
                    key={keyItem.t}
                    variant="secondary"
                    size="xs"
                    onClick={() => seek(keyItem.t)}
                  >
                    <span className="tabular-nums">
                      Key {idx + 2} · {stamp(keyItem.t)}
                    </span>
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}
      </Section>

      <ShotSpeedInline atTime={k?.t ?? o.keys[0]?.t ?? S.t} />
    </div>
  );
}

function KeysSpeedView() {
  const picks = useStudio((s) => s.keyPicks);
  const saved = useStudio((s) => s.keysSaved);
  useStudio((s) => s.keysRev);

  const live = picks.filter((p) => Boolean(keyOf(p)));

  if (!live.length) {
    return (
      <EmptyCard title="No keyframe selected" className="mx-3 mt-1">
        Click a keyframe diamond on the timeline to adjust easing or shot speed.
      </EmptyCard>
    );
  }

  if (live.length === 1) {
    const r = live[0]!;
    const ks = keysOf(r.f, r.path);
    const k = ks[r.i]!;
    const easing = S.render?.keyEases?.find(
      (x) => x.edit === files[r.f].edit && x.path.join(".") === r.path.join("."),
    );
    const canEase = r.i > 0 && Boolean(easing || "ease" in k);
    const doc = files[r.f].doc;

    return (
      <div
        data-arrow-scroll
        className="scroll-fade flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain pb-3 *:shrink-0"
      >
        <SaveStatus state={saved} hideWhenIdle className="block px-3 pb-1" />
        <Section title={`Keyframe speed · ${r.path.join(".")}`}>
          <p className="text-muted-foreground text-xs tabular-nums">
            At {stamp(k.t)} ({r.i + 1} of {ks.length})
          </p>
          {canEase ? (
            <>
              <EaseTiles
                value={k.ease as Ease | undefined}
                names={easing?.names}
                fallback="automatic"
                onPick={(v) => setField(r, "ease", v)}
              />
              {Array.isArray(k.ease) && (
                <CurveEditor
                  value={k.ease as [number, number, number, number]}
                  doc={{
                    snapshot: doc.snapshot,
                    restore: (s) => {
                      doc.restore(s);
                      hold(false);
                    },
                  }}
                  preview={(v) => {
                    hold(true);
                    previewKeys([r], (_, list) => {
                      list[r.i].ease = v;
                    });
                  }}
                  onSave={(v) => setField(r, "ease", v)}
                />
              )}
            </>
          ) : (
            <p className="text-muted-foreground text-xs">
              {r.i === 0
                ? "Nothing eases into the first keyframe. Select a later keyframe or adjust shot speed below."
                : "This track steps directly between keyframes. Adjust shot speed below or select multiple keyframes to scale their span."}
            </p>
          )}
        </Section>
        <ShotSpeedInline atTime={k.t} />
      </div>
    );
  }

  return (
    <div
      data-arrow-scroll
      className="scroll-fade flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain pb-3 *:shrink-0"
    >
      <SaveStatus state={saved} hideWhenIdle className="block px-3 pb-1" />
      <KeySpanSpeedSection live={live} />
      <ShotSpeedInline atTime={Math.min(...live.map((r) => keyOf(r).t))} />
    </div>
  );
}

export function BlockSpeedPanel({ group }: { group: BlockSpeedGroup }) {
  switch (group) {
    case "across":
      return <AcrossSpeedView />;
    case "text":
      return <TextSpeedView />;
    case "adjustment":
      return <AdjustmentSpeedView />;
    case "openfilm":
      return <OpenFilmSpeedView />;
    case "objects":
      return <ObjectSpeedView />;
    case "keys":
      return <KeysSpeedView />;
  }
}
