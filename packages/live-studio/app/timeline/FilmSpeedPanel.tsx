import { ArrowRight, CircleSlash, SlidersHorizontal, Trash2 } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { hasSpeedCuts, sampleSpeedCurve, smoothSpeedCurve } from "../../src/speed-curve.mjs";
import { timing, timingClock } from "../../src/timing-state.mjs";
import { freezesOf } from "../../src/timing.mjs";
import { shownShot } from "../camera/anim";
import { setCameraTrackLocked } from "../camera/cam";
import { CameraEasePanel } from "../camera/SpeedPanel";
import {
  FieldRow,
  Reset,
  SaveStatus,
  Section,
  Segmented,
  SliderRow,
  ValueBox,
} from "../components/inspector";
import { TabStage } from "../components/Motion";
import { S } from "../core/state";
import { useStudio } from "../core/store";
import { type BatchSpeedMode, SPEED_PRESETS } from "./ContextSpeedSection";
import { SpeedCurve } from "./SpeedCurve";
import {
  removeFreeze,
  scaleShotsSpeed,
  setFreezeDuration,
  setShotsSpeed,
  shotSpeed,
  shotVelocity,
  sourceShot,
  timingDoc,
} from "./timing";
import { VelocityPanel } from "./VelocityPanel";

type Curve = [number, number][];
const presets: { title: string; curve: Curve }[] = [
  {
    title: "Montage",
    curve: [
      [0, 1],
      [0.3, 4],
      [0.55, 1],
      [0.7, 0.3],
      [1, 1],
    ],
  },
  {
    title: "Hero",
    curve: [
      [0, 1],
      [0.25, 3],
      [0.45, 0.3],
      [0.65, 3],
      [1, 1],
    ],
  },
  {
    title: "Bullet",
    curve: [
      [0, 3],
      [0.25, 3],
      [0.5, 0.3],
      [0.75, 3],
      [1, 3],
    ],
  },
  {
    title: "Jump cut",
    curve: [
      [0, 0.5],
      [0.3, 0.5],
      [0.5, 5],
      [0.7, 0.5],
      [1, 0.5],
    ],
  },
  {
    title: "Flash in",
    curve: [
      [0, 4],
      [0.3, 4],
      [0.7, 1],
      [1, 1],
    ],
  },
  {
    title: "Flash out",
    curve: [
      [0, 1],
      [0.3, 1],
      [0.7, 4],
      [1, 4],
    ],
  },
];
const flat: Curve = [
  [0, 1],
  [0.25, 1],
  [0.5, 1],
  [0.75, 1],
  [1, 1],
];
const sameCurve = (a: Curve, b: Curve | undefined) =>
  !!b && a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);
export const CurvePicture = memo(function CurvePicture({ curve }: { curve: Curve }) {
  const points = useMemo(() => {
    const smooth = smoothSpeedCurve(curve);
    return Array.from(
      { length: 65 },
      (_, i) => `${4 + (i / 64) * 40},${24 - Math.log10(sampleSpeedCurve(smooth, i / 64)) * 18}`,
    ).join(" ");
  }, [curve]);
  return (
    <svg aria-hidden viewBox="0 0 48 48" className="size-full">
      <path d="M4 24H44" className="stroke-raised-4" strokeDasharray="2 2" />
      <polyline
        points={points}
        fill="none"
        className="stroke-warn"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
});
export function FilmSpeedPanel() {
  const enabled = useStudio((s) => s.timing);
  const cameraLocked = useStudio((s) => s.cameraTrackLocked);
  if (cameraLocked)
    return (
      <Section title="Picture timing">
        <Button variant="secondary" size="sm" onClick={() => setCameraTrackLocked(false)}>
          Unlock Camera track
        </Button>
      </Section>
    );
  if (!enabled)
    return (
      <div
        data-arrow-scroll
        className="scroll-fade flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain pb-3 *:shrink-0"
      >
        <CameraEasePanel />
      </div>
    );
  return <TimingSpeedPanel />;
}
const shotSpeedsAt = (shots: readonly number[], _timingRev: number, _shotsRev: number) =>
  shots.map((s) => shotSpeed(s));

function TimingSpeedPanel() {
  const freezePick = useStudio((s) => s.freezePick),
    saved = useStudio((s) => s.timingSaved),
    timingRev = useStudio((s) => s.timingRev),
    shotsRev = useStudio((s) => s.shotsRev),
    shotPick = useStudio((s) => s.shotPick),
    shotPicks = useStudio((s) => s.shotPicks);
  const hasExplicitShot = shotPicks.length > 0 || shotPick !== null;
  const [liveShot, setLiveShot] = useState(() => shownShot());
  useEffect(() => {
    if (hasExplicitShot) return;
    const sync = () => {
      const next = shownShot();
      setLiveShot((cur) => (cur === next ? cur : next));
    };
    sync();
    return S.watch("time", sync);
  }, [hasExplicitShot]);
  const [tab, setTab] = useState<"standard" | "curve" | "velocity" | "camera">("standard");
  const [batchMode, setBatchMode] = useState<BatchSpeedMode>("set");
  const [scaleDraft, setScaleDraft] = useState(1);
  const speedPreview = useRef<string | null>(null);
  const speedDoc = {
    snapshot: () => (speedPreview.current = timingDoc.snapshot()),
    restore: (snap: string) => {
      timingDoc.restore(snap);
      speedPreview.current = null;
      setScaleDraft(1);
    },
  };
  const rawShots = useMemo(() => {
    if (shotPicks.length > 0) return [...new Set(shotPicks)].sort((a, b) => a - b);
    if (shotPick !== null) return [shotPick];
    return [liveShot];
  }, [shotPick, shotPicks, liveShot]);
  const rawShotsKey = rawShots.join(",");
  const [lastShotsKey, setLastShotsKey] = useState(rawShotsKey);
  if (lastShotsKey !== rawShotsKey) {
    setLastShotsKey(rawShotsKey);
    setScaleDraft(1);
  }
  const shot = rawShots[0] ?? liveShot;
  const speeds = useMemo(
    () => shotSpeedsAt(rawShots, timingRev, shotsRev),
    [rawShots, timingRev, shotsRev],
  );
  const speed = speeds[0];
  const freezes = freezesOf(timing);
  const freeze = freezePick === null ? null : freezes[freezePick];
  if (freeze && !freeze.blank)
    return (
      <div
        data-arrow-scroll
        className="scroll-fade flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain pb-3 *:shrink-0"
      >
        <Section
          title="Freeze frame"
          right={
            <Button
              variant="quiet"
              size="icon"
              aria-label="Delete freeze frame"
              onClick={() => removeFreeze(freezePick!)}
            >
              <Trash2 />
            </Button>
          }
        >
          <SaveStatus state={saved} hideWhenIdle className="block pb-1" />
          <FieldRow label="Duration">
            <ValueBox
              name="Freeze duration"
              value={freeze.duration}
              step={1 / 30}
              digits={2}
              unit="s"
              min={1 / 30}
              max={600}
              onSave={(v) => setFreezeDuration(freezePick!, v)}
            />
          </FieldRow>
        </Section>
        <Section title="Camera easing">
          <CameraEasePanel />
        </Section>
      </div>
    );
  const shotRanges = rawShots
    .map((s, idx) => ({ shot: s, range: sourceShot(s), speed: speeds[idx] }))
    .filter(({ range: [a, b] }) => b > a);
  if (!shotRanges.length)
    return (
      <p className="text-ui text-muted-foreground px-3">
        Select a clip on the Camera track to change its speed.
      </p>
    );
  const activeShots = shotRanges.map((r) => r.shot);
  const multiShot = activeShots.length > 1;
  const [from, to] = shotRanges[0]!.range;
  const anySpeed = shotRanges.some((r) => Boolean(r.speed));
  const rate = speed?.rate ?? 1;
  const mixedRates =
    multiShot &&
    shotRanges.some((r) => Boolean(r.speed?.curve) || Math.abs((r.speed?.rate ?? 1) - rate) > 1e-4);
  const curve = shotVelocity(shot) ? undefined : speed?.curve;
  const totalSource = shotRanges.reduce((sum, { range: [a, b] }) => sum + (b - a), 0);
  const duration = shotRanges.reduce(
    (sum, { range: [a, b] }) => sum + (timingClock.outputAt(b, "before") - timingClock.outputAt(a)),
    0,
  );
  const held = shotRanges.reduce(
    (outer, { range: [a, b] }) =>
      outer +
      freezes.reduce(
        (sum, f) =>
          sum +
          (!f.blank && f.at > a && f.at < b
            ? f.duration + (f.padBefore ?? 0) + (f.padAfter ?? 0)
            : 0),
        0,
      ),
    0,
  );
  const matched = presets.find((p) => sameCurve(p.curve, curve))?.title;
  return (
    <div
      data-arrow-scroll
      className="scroll-fade flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain pb-3 *:shrink-0"
    >
      <SaveStatus state={saved} hideWhenIdle className="block px-3 pb-1" />
      <Segmented
        className="mx-3 mb-3"
        label="Speed mode"
        value={tab}
        onChange={setTab}
        items={[
          { id: "standard", title: "Standard" },
          { id: "curve", title: "Curve" },
          { id: "velocity", title: "Velocity" },
          { id: "camera", title: "Camera" },
        ]}
      />
      <TabStage activeKey={tab} order={["standard", "curve", "velocity", "camera"]}>
        {tab === "standard" && (
          <Section
            title={multiShot ? `Speed · ${activeShots.length} shots` : "Speed"}
            right={
              <Reset
                label={multiShot ? `Reset speed on ${activeShots.length} shots` : "Reset speed"}
                disabled={!anySpeed}
                onClick={() => {
                  setScaleDraft(1);
                  setShotsSpeed(activeShots, null);
                }}
              />
            }
          >
            {multiShot && (
              <Segmented
                label="Multi-shot speed mode"
                value={batchMode}
                onChange={(next) => {
                  setBatchMode(next);
                  setScaleDraft(1);
                }}
                items={[
                  { id: "set", title: "Set" },
                  { id: "scale", title: "Scale ×" },
                ]}
              />
            )}
            {mixedRates && batchMode === "set" && (
              <p className="text-muted-foreground text-xs">
                Mixed speeds across {activeShots.length} shots — Set overwrites all; use Scale × to
                preserve relative pace.
              </p>
            )}
            <div className="grid grid-cols-6 gap-1">
              {SPEED_PRESETS.map((preset) => {
                const isScale = multiShot && batchMode === "scale";
                const active = isScale
                  ? Math.abs(scaleDraft - preset) < 0.01
                  : !mixedRates && Math.abs(rate - preset) < 0.01;
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      if (isScale) {
                        scaleShotsSpeed(activeShots, preset);
                        setScaleDraft(1);
                      } else {
                        setShotsSpeed(activeShots, Math.abs(preset - 1) < 1e-4 ? null : { rate: preset });
                      }
                    }}
                    className={cn(
                      "focus-visible:ring-ring flex h-7 cursor-pointer items-center justify-center rounded-md border text-xs font-medium tabular-nums transition-colors outline-none focus-visible:ring-2",
                      active
                        ? "border-primary/50 bg-tint text-primary-text"
                        : "border-hairline bg-card text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                    )}
                  >
                    {isScale ? `×${preset}` : `${preset}x`}
                  </button>
                );
              })}
            </div>
            {multiShot && batchMode === "scale" ? (
              <SliderRow
                label={`Scale speed (${activeShots.length} shots)`}
                value={scaleDraft}
                min={0.1}
                max={10}
                step={0.01}
                digits={2}
                unit="×"
                doc={speedDoc}
                preview={(v) => {
                  setScaleDraft(v);
                  scaleShotsSpeed(activeShots, v, true, speedPreview.current ?? undefined);
                }}
                save={(v) => {
                  scaleShotsSpeed(activeShots, v);
                  setScaleDraft(1);
                }}
              />
            ) : (
              <SliderRow
                label={multiShot ? `Speed (${activeShots.length} shots)` : "Shot speed"}
                value={rate}
                min={0.1}
                max={10}
                step={0.01}
                digits={2}
                unit="×"
                doc={speedDoc}
                preview={(v) =>
                  setShotsSpeed(activeShots, { rate: v }, true, speedPreview.current ?? undefined)
                }
                save={(v) => setShotsSpeed(activeShots, Math.abs(v - 1) < 1e-4 ? null : { rate: v })}
              />
            )}
            <FieldRow label={multiShot ? "Total duration" : "Duration"}>
              <span className="text-ui tabular-nums">{totalSource.toFixed(2)}s</span>
              <ArrowRight className="text-muted-foreground mx-2 size-4 flex-1" />
              <ValueBox
                name={multiShot ? "Selected shots duration" : "Shot duration"}
                value={duration}
                step={1 / 30}
                digits={2}
                unit="s"
                min={totalSource / 10 + held}
                max={totalSource * 10 + held}
                onSave={(v) =>
                  setShotsSpeed(activeShots, {
                    rate: Math.max(0.1, Math.min(10, totalSource / (v - held))),
                  })
                }
              />
            </FieldRow>
          </Section>
        )}
        {tab === "curve" && (
          <Section
            title={multiShot ? `Curve · ${activeShots.length} shots` : "Curve"}
            right={
              <Reset
                label={
                  multiShot
                    ? `Reset speed curve on ${activeShots.length} shots`
                    : "Reset speed curve"
                }
                disabled={!anySpeed}
                onClick={() => setShotsSpeed(activeShots, null)}
              />
            }
          >
            <ul aria-label="Speed curves" className="grid grid-cols-4 gap-x-2.5 gap-y-3 py-1">
              {[
                { title: "None", curve: null },
                { title: "Custom", curve: curve ?? flat },
                ...presets,
              ].map((p) => {
                const isCut = hasSpeedCuts(speed);
                const selected =
                  p.title === "None"
                    ? !anySpeed || !!shotVelocity(shot)
                    : p.title === "Custom"
                      ? !!curve && (!matched || isCut)
                      : matched === p.title && !isCut;
                return (
                  <li key={p.title} className="flex min-w-0 flex-col items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Speed curve ${p.title}`}
                      aria-pressed={selected}
                      onClick={() => {
                        if (p.title === "Custom" && speed?.curve) return;
                        setShotsSpeed(
                          activeShots,
                          p.curve ? smoothSpeedCurve(structuredClone(p.curve)) : null,
                        );
                      }}
                      className="bg-raised-2 text-warn-text hover:ring-border focus-visible:ring-ring aria-pressed:ring-primary relative grid aspect-square w-full place-items-center overflow-hidden rounded-md ring-2 ring-transparent outline-none"
                    >
                      {p.title === "None" ? (
                        <CircleSlash className="text-muted-foreground size-6" />
                      ) : p.title === "Custom" ? (
                        <SlidersHorizontal className="size-6" />
                      ) : (
                        <CurvePicture curve={p.curve!} />
                      )}
                    </button>
                    <span className="w-full truncate text-center text-xs">{p.title}</span>
                  </li>
                );
              })}
            </ul>
            {curve && (
              <div className="bg-curve-bg my-2 overflow-hidden rounded-md">
                <p className="text-ui flex justify-between border-b px-3 py-2 tabular-nums">
                  <span>{multiShot ? `Duration (${activeShots.length} shots)` : "Duration"}</span>
                  <span>
                    {totalSource.toFixed(2)}s → {duration.toFixed(2)}s
                  </span>
                </p>
                <SpeedCurve
                  key={activeShots.join(",")}
                  value={curve}
                  handles={speed?.handles}
                  cuts={speed?.cuts}
                  playhead={(timingClock.sourceAt(S.t) - from) / (to - from)}
                  doc={timingDoc}
                  preview={(next, snap) => setShotsSpeed(activeShots, next, true, snap)}
                  save={(next) => setShotsSpeed(activeShots, next)}
                />
              </div>
            )}
          </Section>
        )}
        {tab === "velocity" && <VelocityPanel key={shot} shot={shot} />}
        {tab === "camera" && <CameraEasePanel />}
      </TabStage>
    </div>
  );
}
