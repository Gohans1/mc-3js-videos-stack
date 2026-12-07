import { useId, useState } from "react";

import { Slider } from "@/components/Slider";
import { Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

import { cameraKeyShotIndex } from "../camera/cam";
import { layerItems, layerLocked, layersDoc } from "../camera/layers";
import { Reset, Section, Segmented, ValueBox } from "../components/inspector";
import { together } from "../core/doc";
import { DURATION } from "../core/filmMeta";
import { useStudio } from "../core/store";
import { FPS } from "../core/time";
import { editKeys, keyOf, keysOf } from "../keys/keys";
import type { KeyRef } from "../keys/slice";
import { clipOf, locked as clipLocked, setClipsRate } from "../sound/sound";
import {
  edit as editText,
  items as textItems,
  locked as textLocked,
  resolveItem as resolveTextItem,
} from "../text/text";
import {
  applyLayerBatchSpeed,
  applyTextBatchSpeed,
  type BatchSpeedMode,
  type LayerSpanBaseline,
  neighborMaxEnd,
  scaleRowKeyTimesBySpeed,
  SPEED_PRESETS,
  type TextSpanBaseline,
} from "./speed-batch";
import { scaleShotsSpeed, setShotsSpeed } from "./timing";

export type KeyRowBaseline = {
  rowKey: string;
  f: number;
  path: string[];
  rowTimes: number[];
  selectedIndices: number[];
};

export function liveKeyTimesSig(refs: readonly KeyRef[]): string {
  return refs.map((r) => `${r.f}:${r.path.join(".")}:${r.i}@${keyOf(r)?.t ?? "x"}`).join("|");
}

export function captureKeyRows(refs: readonly KeyRef[]): {
  rows: KeyRowBaseline[];
  originT: number;
  span: number;
} {
  const byRow = new Map<string, { f: number; path: string[]; indices: number[] }>();
  const allTimes: number[] = [];
  for (const r of refs) {
    const k = keyOf(r);
    if (!k) continue;
    allTimes.push(k.t);
    const rowKey = `${r.f}:${r.path.join(".")}`;
    const existing = byRow.get(rowKey);
    if (existing) existing.indices.push(r.i);
    else byRow.set(rowKey, { f: r.f, path: r.path, indices: [r.i] });
  }
  const rows: KeyRowBaseline[] = [];
  for (const [rowKey, entry] of byRow) {
    rows.push({
      rowKey,
      f: entry.f,
      path: entry.path,
      rowTimes: keysOf(entry.f, entry.path).map((k) => k.t),
      selectedIndices: [...new Set(entry.indices)].sort((a, b) => a - b),
    });
  }
  if (!allTimes.length) return { rows, originT: 0, span: 0 };
  const originT = Math.min(...allTimes);
  const span = Math.max(...allTimes) - originT;
  return { rows, originT, span };
}

export function captureTextBaselines(indices: readonly number[]): TextSpanBaseline[] {
  const pickedSet = new Set(indices);
  return indices.flatMap((i) => {
    const it = textItems[i];
    if (!it) return [];
    const track = it.track ?? 0;
    const others = textItems.filter(
      (other, j) => !pickedSet.has(j) && (other.track ?? 0) === track,
    );
    const res = resolveTextItem(it);
    return [
      {
        index: i,
        from: it.from,
        to: it.to,
        maxEnd: neighborMaxEnd(it.from, it.to, others, DURATION),
        inLen: res.in?.fx ? (it.in?.len ?? res.in.len) : undefined,
        outLen: res.out?.fx ? (it.out?.len ?? res.out.len) : undefined,
      },
    ];
  });
}

export function captureLayerBaselines(ids: readonly string[]): LayerSpanBaseline[] {
  const items = layerItems();
  const pickedSet = new Set(ids);
  return ids.flatMap((id) => {
    const it = items.find((x) => x.id === id);
    if (!it) return [];
    const others = items.filter((other) => !pickedSet.has(other.id) && other.track === it.track);
    return [
      {
        id,
        from: it.from,
        to: it.to,
        maxEnd: neighborMaxEnd(it.from, it.to, others, DURATION),
      },
    ];
  });
}

export function applyKeyRowsSpeed(
  refs: readonly KeyRef[],
  rows: readonly KeyRowBaseline[],
  originT: number,
  factor: number,
) {
  const rowMaps = new Map<string, Map<number, number>>();
  const multiRow = rows.length > 1;
  for (const row of rows) {
    rowMaps.set(
      row.rowKey,
      scaleRowKeyTimesBySpeed(
        row.rowTimes,
        row.selectedIndices,
        factor,
        DURATION,
        1 / FPS,
        multiRow ? originT : undefined,
      ),
    );
  }
  editKeys([...refs], (ref, ks) => {
    const next = rowMaps.get(`${ref.f}:${ref.path.join(".")}`)?.get(ref.i);
    if (next !== undefined && ks[ref.i]) ks[ref.i].t = next;
  });
}

export function SpeedPresetButtons({
  value,
  disabled,
  onPick,
}: {
  value: number;
  disabled?: boolean;
  onPick: (rate: number) => void;
}) {
  return (
    <div className="grid grid-cols-6 gap-1">
      {SPEED_PRESETS.map((preset) => {
        const active = Math.abs(value - preset) < 0.01;
        return (
          <button
            key={preset}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => onPick(preset)}
            className={cn(
              "focus-visible:ring-ring flex h-7 cursor-pointer items-center justify-center rounded-md border text-xs font-medium tabular-nums transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-45",
              active
                ? "border-primary/50 bg-tint text-primary-text"
                : "border-hairline bg-card text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            )}
          >
            {preset}x
          </button>
        );
      })}
    </div>
  );
}

const acrossDataSig = (
  editableTexts: readonly number[],
  editableLayers: readonly string[],
  liveKeys: readonly KeyRef[],
) => {
  const layers = layerItems();
  const tSig = editableTexts
    .map((i) => `${i}:${textItems[i]?.from ?? "x"}:${textItems[i]?.to ?? "x"}`)
    .join(",");
  const lSig = editableLayers
    .map((id) => {
      const it = layers.find((x) => x.id === id);
      return `${id}:${it?.from ?? "x"}:${it?.to ?? "x"}`;
    })
    .join(",");
  const kSig = liveKeys.length > 1 ? liveKeyTimesSig(liveKeys) : "";
  return `${tSig}|${lSig}|${kSig}`;
};

export function AcrossSpeedView() {
  const clips = useStudio((s) => s.clips);
  const shotPick = useStudio((s) => s.shotPick);
  const shotPicks = useStudio((s) => s.shotPicks);
  const camKey = useStudio((s) => s.camKey);
  const camPicks = useStudio((s) => s.camPicks);
  const textPicks = useStudio((s) => s.textPicks);
  const layerPicks = useStudio((s) => s.layerPicks);
  const keyPicks = useStudio((s) => s.keyPicks);
  const timingEnabled = useStudio((s) => s.timing);
  const cameraLocked = useStudio((s) => s.cameraTrackLocked);
  useStudio((s) => s.soundRev);
  useStudio((s) => s.timingRev);
  useStudio((s) => s.textRev);
  useStudio((s) => s.layersRev);
  useStudio((s) => s.keysRev);

  const [mode, setMode] = useState<BatchSpeedMode>("set");
  const [ripple, setRipple] = useState(false);
  const [value, setValue] = useState(1);
  const [draft, setDraft] = useState<number | null>(null);
  const rippleId = useId();

  const rawShots = shotPicks.length
    ? shotPicks
    : shotPick !== null
      ? [shotPick]
      : (camPicks.length ? camPicks : camKey !== null ? [camKey] : [])
          .map((i) => cameraKeyShotIndex(i))
          .filter((s) => s >= 0);
  const activeShots = [...new Set(rawShots)].sort((a, b) => a - b);
  const editableClips = clips.filter((c) => clipOf(c) && !clipLocked(c));
  const editableTexts = textPicks.filter((i) => Boolean(textItems[i]) && !textLocked(i));
  const allLayers = layerItems();
  const editableLayers = layerPicks.filter(
    (id) => allLayers.some((it) => it.id === id) && !layerLocked(id),
  );
  const liveKeys = keyPicks.filter((r) => Boolean(keyOf(r)));

  const sig = [
    clips.map((c) => `${c.list}:${c.i}`).join(","),
    activeShots.join(","),
    editableTexts.join(","),
    editableLayers.join(","),
    liveKeys.map((r) => `${r.f}:${r.path.join(".")}:${r.i}`).join(","),
  ].join("|");
  const currentDataSig = acrossDataSig(editableTexts, editableLayers, liveKeys);

  const [base, setBase] = useState<{
    sig: string;
    expectedDataSig: string;
    appliedFactor: number;
    texts: TextSpanBaseline[];
    layers: LayerSpanBaseline[];
    keyRows: KeyRowBaseline[];
    keyOriginT: number;
  }>({
    sig: "",
    expectedDataSig: "",
    appliedFactor: 1,
    texts: [],
    layers: [],
    keyRows: [],
    keyOriginT: 0,
  });

  let activeBase = base;
  if (activeBase.sig !== sig || activeBase.expectedDataSig !== currentDataSig) {
    const capturedKeys =
      liveKeys.length > 1 ? captureKeyRows(liveKeys) : { rows: [], originT: 0, span: 0 };
    activeBase = {
      sig,
      expectedDataSig: currentDataSig,
      appliedFactor: 1,
      texts: captureTextBaselines(editableTexts),
      layers: captureLayerBaselines(editableLayers),
      keyRows: capturedKeys.rows,
      keyOriginT: capturedKeys.originT,
    };
    setBase(activeBase);
    setValue(1);
    setDraft(null);
  }

  const parts = [
    clips.length ? `${clips.length} audio` : null,
    activeShots.length ? `${activeShots.length} shot${activeShots.length > 1 ? "s" : ""}` : null,
    textPicks.length ? `${textPicks.length} text` : null,
    layerPicks.length ? `${layerPicks.length} layer${layerPicks.length > 1 ? "s" : ""}` : null,
    liveKeys.length ? `${liveKeys.length} key${liveKeys.length > 1 ? "s" : ""}` : null,
  ].filter(Boolean);

  const applyAcross = (nextVal: number, nextMode = mode) => {
    const clamped = Math.max(0.1, Math.min(10, nextVal));
    const nextSpanFactor =
      nextMode === "scale"
        ? Math.max(0.1, Math.min(10, activeBase.appliedFactor * clamped))
        : clamped;
    setDraft(null);
    let aborted = false;
    together(() => {
      if (editableClips.length > 0) {
        const res = setClipsRate(editableClips, clamped, { mode: nextMode, ripple });
        if (res.blocked) {
          aborted = true;
          return;
        }
      }
      if (activeShots.length > 0 && timingEnabled && !cameraLocked) {
        if (nextMode === "scale") {
          scaleShotsSpeed(activeShots, clamped);
        } else {
          setShotsSpeed(activeShots, Math.abs(clamped - 1) < 1e-4 ? null : { rate: clamped });
        }
      }
      if (activeBase.texts.length > 0) {
        editText((f) =>
          applyTextBatchSpeed(f.items, activeBase.texts, nextSpanFactor, {
            ripple,
            timelineEnd: DURATION,
            minLen: 1 / FPS,
          }),
        );
      }
      if (activeBase.layers.length > 0) {
        layersDoc.edit((f) =>
          applyLayerBatchSpeed(f.items, activeBase.layers, nextSpanFactor, {
            ripple,
            timelineEnd: DURATION,
            minLen: 1 / FPS,
          }),
        );
      }
      if (liveKeys.length > 1 && activeBase.keyRows.length > 0) {
        applyKeyRowsSpeed(liveKeys, activeBase.keyRows, activeBase.keyOriginT, nextSpanFactor);
      }
    });
    if (aborted) return;
    setValue(nextMode === "scale" ? 1 : clamped);
    const writtenDataSig = acrossDataSig(editableTexts, editableLayers, liveKeys);
    setBase((prev) => ({
      ...prev,
      expectedDataSig: writtenDataSig,
      appliedFactor: nextSpanFactor,
    }));
  };

  const shown = draft ?? value;

  return (
    <div
      data-arrow-scroll
      className="scroll-fade flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain pb-3 *:shrink-0"
    >
      <Section
        title="Batch speed"
        right={
          <Reset label="Reset selected tracks to 1x" onClick={() => applyAcross(1, "set")} />
        }
      >
        <p className="text-muted-foreground text-xs tabular-nums">{parts.join(" · ")}</p>
        <Segmented
          label="Batch speed mode"
          value={mode}
          onChange={(next) => {
            setMode(next);
            setValue(1);
            setDraft(null);
          }}
          items={[
            { id: "set", title: "Set" },
            { id: "scale", title: "Scale ×" },
          ]}
        />
        <Field orientation="horizontal" className="justify-between">
          <FieldLabel htmlFor={rippleId} variant="inline">
            Ripple trailing clips
          </FieldLabel>
          <Switch id={rippleId} checked={ripple} onCheckedChange={setRipple} />
        </Field>
        <SpeedPresetButtons value={shown} onPick={(v) => applyAcross(v)} />
        <div className="flex items-center gap-2">
          <Slider
            className="min-w-0 flex-1"
            min={0.1}
            max={10}
            step={0.01}
            value={shown}
            aria-label="Batch speed"
            onValueChange={(v) => setDraft(typeof v === "number" ? v : v[0])}
            onValueCommitted={(v) => applyAcross(typeof v === "number" ? v : v[0])}
            onValueCancelled={() => setDraft(null)}
          />
          <ValueBox
            name="Batch speed"
            value={shown}
            min={0.1}
            max={10}
            step={0.01}
            digits={2}
            unit="x"
            onSave={(v) => applyAcross(v)}
          />
        </div>
        <p className="text-muted-foreground text-xs">
          Applies to all selected tracks in one undo step (Ctrl+Z).
        </p>
      </Section>
    </div>
  );
}
