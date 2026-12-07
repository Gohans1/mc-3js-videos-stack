import { useId, useState } from "react";

import { Slider } from "@/components/Slider";
import { Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

import { FieldRow, Reset, Section, Segmented, ValueBox } from "../components/inspector";
import { type BatchSpeedMode, SPEED_PRESETS } from "../timeline/ContextSpeedSection";
import { AudioStatus } from "./AudioStatus";
import { reverseBeats } from "./beat-marks";
import { retimedLength } from "./retime";
import type { ClipRef } from "./slice";
import {
  clipOf,
  clockOf,
  edit,
  locked,
  setClipsAudioProcessing,
  setClipsRate,
  setRate,
  span,
} from "./sound";

export function AudioSpeed({
  clip,
  clips,
}: {
  clip?: ClipRef;
  clips?: readonly ClipRef[];
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const [mode, setMode] = useState<BatchSpeedMode>("set");
  const [ripple, setRipple] = useState(false);
  const pitchId = useId();
  const revId = useId();
  const rippleId = useId();

  const list = clips && clips.length > 0 ? clips : clip ? [clip] : [];
  const multi = list.length > 1;

  if (!multi) {
    const single = list[0];
    const c = single ? clipOf(single) : null;
    if (!single || !c) return null;
    const [from, to] = span(single);
    const rate = c.rate ?? 1;
    const shown = draft ?? rate;
    const commit = (v: number) => {
      setDraft(null);
      setRate(single, v);
    };
    return (
      <Section
        title="Speed"
        right={<Reset label="Reset audio speed" disabled={rate === 1} onClick={() => commit(1)} />}
      >
        <div className="grid grid-cols-6 gap-1">
          {SPEED_PRESETS.map((preset) => {
            const active = Math.abs(shown - preset) < 0.01;
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={active}
                onClick={() => commit(preset)}
                className={cn(
                  "focus-visible:ring-ring flex h-7 cursor-pointer items-center justify-center rounded-md border text-xs font-medium tabular-nums transition-colors outline-none focus-visible:ring-2",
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
        <div className="flex items-center gap-2">
          <Slider
            className="min-w-0 flex-1"
            min={0.1}
            max={10}
            step={0.01}
            value={shown}
            aria-label="Audio speed"
            onKeyDown={(e) => {
              if (e.key === "Escape") setDraft(null);
            }}
            onValueChange={(v) => setDraft(typeof v === "number" ? v : v[0])}
            onValueCommitted={(v) => commit(typeof v === "number" ? v : v[0])}
            onValueCancelled={() => setDraft(null)}
          />
          <ValueBox
            name="Audio speed"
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
          Duration {(to - from).toFixed(2)}s
          {draft !== null && ` → ${retimedLength(c, to - from, shown, from, clockOf(c)).toFixed(2)}s`}
        </p>
        <Field orientation="horizontal" className="justify-between">
          <FieldLabel htmlFor={pitchId} variant="inline">
            Change audio pitch
          </FieldLabel>
          <Switch
            id={pitchId}
            checked={!!c.changePitch}
            onCheckedChange={(v) =>
              edit((l) => {
                l[single.list][single.i].changePitch = v;
              })
            }
          />
        </Field>
        <FieldRow label="Pitch">
          <ValueBox
            name="Audio pitch"
            value={c.pitch ?? 0}
            min={-24}
            max={24}
            step={1}
            digits={0}
            unit="st"
            onSave={(v) =>
              edit((l) => {
                l[single.list][single.i].pitch = v;
              })
            }
          />
        </FieldRow>
        <Field orientation="horizontal" className="justify-between">
          <FieldLabel htmlFor={revId} variant="inline">
            Reverse audio
          </FieldLabel>
          <Switch
            id={revId}
            checked={!!c.reverse}
            onCheckedChange={(v) =>
              edit((l) => {
                const entry = l[single.list][single.i];
                if (!!entry.reverse !== v) reverseBeats(entry, to - from);
                entry.reverse = v;
              })
            }
          />
        </Field>
        <AudioStatus clip={single} />
      </Section>
    );
  }

  const editable = list.filter((ref) => clipOf(ref) && !locked(ref));
  const lockedCount = list.length - editable.length;
  const rows = editable.map((ref) => clipOf(ref)!);
  const rates = rows.map((r) => r.rate ?? 1);
  const firstRate = rates[0] ?? 1;
  const mixedRates = rates.length > 1 && rates.some((r) => Math.abs(r - firstRate) > 0.005);
  const allAtOne = rows.length > 0 && rates.every((r) => Math.abs(r - 1) < 0.005);
  const baseValue = mode === "scale" ? 1 : firstRate;
  const shown = draft ?? baseValue;
  const allChangePitch = rows.length > 0 && rows.every((r) => Boolean(r.changePitch));
  const mixedChangePitch =
    rows.length > 1 && rows.some((r) => Boolean(r.changePitch) !== allChangePitch);
  const firstPitch = rows[0]?.pitch ?? 0;
  const mixedPitch = rows.length > 1 && rows.some((r) => (r.pitch ?? 0) !== firstPitch);
  const allReverse = rows.length > 0 && rows.every((r) => Boolean(r.reverse));
  const mixedReverse = rows.length > 1 && rows.some((r) => Boolean(r.reverse) !== allReverse);

  const commitBatch = (v: number) => {
    setDraft(null);
    setClipsRate(editable, v, { mode, ripple });
  };

  return (
    <Section
      title={`Speed · ${list.length} clips`}
      right={
        <Reset
          label={`Reset speed on ${editable.length} clips`}
          disabled={editable.length === 0 || allAtOne}
          onClick={() => {
            setDraft(null);
            setClipsRate(editable, 1, { mode: "set", ripple });
          }}
        />
      }
    >
      {lockedCount > 0 && (
        <p className="text-muted-foreground text-xs">
          {editable.length === 0
            ? "All selected clips are on locked tracks."
            : `Skipped ${lockedCount} locked clip${lockedCount > 1 ? "s" : ""}.`}
        </p>
      )}
      <Segmented
        label="Batch speed mode"
        value={mode}
        onChange={(next) => {
          setDraft(null);
          setMode(next);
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
        <Switch
          id={rippleId}
          disabled={editable.length === 0}
          checked={ripple}
          onCheckedChange={setRipple}
        />
      </Field>
      {mode === "set" && mixedRates && (
        <p className="text-muted-foreground text-xs">
          Mixed speeds across {editable.length} clips — Set overwrites all; use Scale × to keep
          relative pace.
        </p>
      )}
      <div className="grid grid-cols-6 gap-1">
        {SPEED_PRESETS.map((preset) => {
          const active =
            (mode === "scale" || !mixedRates) && Math.abs(shown - preset) < 0.01;
          return (
            <button
              key={preset}
              type="button"
              disabled={editable.length === 0}
              aria-pressed={active}
              onClick={() => commitBatch(preset)}
              className={cn(
                "focus-visible:ring-ring flex h-7 cursor-pointer items-center justify-center rounded-md border text-xs font-medium tabular-nums transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-45",
                active
                  ? "border-primary/50 bg-tint text-primary-text"
                  : "border-hairline bg-card text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              {mode === "scale" ? `×${preset}` : `${preset}x`}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <Slider
          className="min-w-0 flex-1"
          min={0.1}
          max={10}
          step={0.01}
          value={shown}
          disabled={editable.length === 0}
          aria-label="Batch audio speed"
          onKeyDown={(e) => {
            if (e.key === "Escape") setDraft(null);
          }}
          onValueChange={(v) => setDraft(typeof v === "number" ? v : v[0])}
          onValueCommitted={(v) => commitBatch(typeof v === "number" ? v : v[0])}
          onValueCancelled={() => setDraft(null)}
        />
        <ValueBox
          name="Batch audio speed"
          value={shown}
          min={0.1}
          max={10}
          step={0.01}
          digits={2}
          unit="x"
          disabled={editable.length === 0}
          onSave={commitBatch}
        />
      </div>
      <Field orientation="horizontal" className="justify-between">
        <FieldLabel htmlFor={pitchId} variant="inline">
          Change audio pitch{mixedChangePitch ? " (mixed)" : ""}
        </FieldLabel>
        <Switch
          id={pitchId}
          disabled={editable.length === 0}
          checked={allChangePitch}
          onCheckedChange={(v) => setClipsAudioProcessing(editable, { changePitch: v })}
        />
      </Field>
      <FieldRow label={mixedPitch ? "Pitch (mix)" : "Pitch"}>
        <ValueBox
          name="Batch audio pitch"
          value={firstPitch}
          min={-24}
          max={24}
          step={1}
          digits={0}
          unit="st"
          disabled={editable.length === 0}
          onSave={(v) => setClipsAudioProcessing(editable, { pitch: v })}
        />
      </FieldRow>
      <Field orientation="horizontal" className="justify-between">
        <FieldLabel htmlFor={revId} variant="inline">
          Reverse audio{mixedReverse ? " (mixed)" : ""}
        </FieldLabel>
        <Switch
          id={revId}
          disabled={editable.length === 0}
          checked={allReverse}
          onCheckedChange={(v) => setClipsAudioProcessing(editable, { reverse: v })}
        />
      </Field>
    </Section>
  );
}
