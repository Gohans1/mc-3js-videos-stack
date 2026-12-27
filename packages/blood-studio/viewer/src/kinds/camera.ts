
import { createCameraLabEngine } from "../../../../camera-lab/src/engine/CameraLabEngine";
import { SKY_PRESET_LIST } from "../../../../camera-lab/src/engine/skyRig";
import { PARAM_DEFS, PRESETS, sampleVelocityCurve } from "../../../../camera-lab/src/presets";
import type { ParamKey, PresetId, SkyPresetId, ViewMode } from "../../../../camera-lab/src/types";

import type { Control } from "../messages";
import { type Opener, type ViewCommand, ViewerError } from "../session";
import { createFinder } from "./finder";
import { range, unknownControl } from "./plain";

const VIEWS: readonly { id: ViewMode; label: string }[] = [
  { id: "cam", label: "Camera" },
  { id: "split", label: "Split" },
  { id: "director", label: "Director" },
];
const CURVE_POINTS = 48;

type Engine = ReturnType<typeof createCameraLabEngine>;

interface Bench {
  canvas: HTMLCanvasElement;
  engine: Engine;
  fresh: ReturnType<Engine["getState"]>;
}

const PARKED_MS = 30_000;
let parked: { bench: Bench; timer: number } | null = null;

const contextOf = (bench: Bench) => bench.canvas.getContext("webgl2");

function retire(bench: Bench) {
  bench.engine.dispose();
  contextOf(bench)?.getExtension("WEBGL_lose_context")?.loseContext();
}

function build(presetId: PresetId, playing: boolean): Bench {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
  const engine = createCameraLabEngine(canvas, { presetId, playing });
  return { canvas, engine, fresh: engine.getState() };
}

function takeBench(presetId: PresetId, playing: boolean): Bench {
  if (!parked) return build(presetId, playing);
  const { bench, timer } = parked;
  parked = null;
  clearTimeout(timer);
  if (contextOf(bench)?.isContextLost()) {
    retire(bench);
    return build(presetId, playing);
  }
  const { engine, fresh } = bench;
  engine.setCompare(false, null);
  engine.setGuides(fresh.guides);
  engine.resetSky();
  engine.setViewMode(fresh.viewMode);
  engine.setLoop(fresh.loop);
  engine.setPlaybackRate(fresh.playbackRate);
  engine.selectPreset(presetId);
  engine.setPlaying(playing);
  return bench;
}

function park(bench: Bench) {
  bench.engine.setPlaying(false);
  bench.canvas.remove();
  if (parked) {
    retire(bench);
    return;
  }
  const timer = window.setTimeout(() => {
    parked = null;
    retire(bench);
  }, PARKED_MS);
  parked = { bench, timer };
}

export const open: Opener = async (context) => {
  const id = context.record.uid.slice(context.record.uid.indexOf(":") + 1);
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset) throw new ViewerError("This camera move is no longer in Camera Lab.", { cause: id });

  const onLost = () => context.fail("The graphics card stopped answering.\nOpen the item again.");
  let bench: Bench;
  try {
    bench = takeBench(preset.id, context.options.autoplay !== false);
  } catch (error) {
    throw new ViewerError("This computer could not start 3D graphics.\nClose other heavy programs and open the item again.", { cause: error });
  }
  const { canvas, engine } = bench;
  context.surface.host.append(canvas);
  canvas.addEventListener("webglcontextlost", onLost);
  engine.setTheme(context.theme);
  await engine.warmUp();

  const partners = PRESETS.filter((p) => p !== preset).sort((a, b) => Number(b.id === preset.compareWith) - Number(a.id === preset.compareWith));
  const hasCurve = preset.showSpeedCurve || preset.category === "motion";
  const finder = createFinder(context.surface.host, canvas, engine, context.changed);

  let duration = preset.durationSec;
  let wasPlaying = engine.getState().playing;
  let active = true;
  const unsubscribeFrame = engine.subscribeFrame((t) => {
    context.ticked(t.t * t.durationSec, t.playing);
  });
  let playing = wasPlaying;
  const unsubscribeState = engine.subscribeState((state) => {
    if (playing !== state.playing && active) context.changed();
    playing = state.playing;
  });

  return {
    snapshot() {
      const state = engine.getState();
      const telemetry = engine.getTelemetry();
      const controls: Control[] = [
        { type: "choice", id: "view", label: "View", value: state.viewMode, options: [...VIEWS] },
        {
          type: "choice",
          id: "compare",
          label: "Compare with",
          value: state.compareEnabled ? (state.compareId ?? "off") : "off",
          options: [{ id: "off", label: "Off" }, ...partners.map((p) => ({ id: p.id, label: p.label }))],
        },
        ...Object.values(PARAM_DEFS).map((p) =>
          range(p.key, p.unit ? `${p.label} (${p.unit})` : p.label, state.params[p.key], p.min, p.max, p.step),
        ),
        {
          type: "choice",
          id: "sky",
          label: "Sky",
          value: state.skyPreset,
          options: SKY_PRESET_LIST.map((s) => ({ id: s.id, label: s.label })),
        },
        range("sunAzimuth", "Sun azimuth (deg)", state.sunAzimuth, 0, 360, 1),
        range("sunElevation", "Sun elevation (deg)", state.sunElevation, -10, 88, 1),
        range("exposure", "Exposure", state.exposure, 0.5, 2, 0.05),
        ...finder.controls,
      ];
      return {
        duration,
        time: state.t * duration,
        playing: state.playing,
        loop: state.loop,
        rate: state.playbackRate,
        angle: "",
        angles: [],
        controls,
        facts: [
          { key: "lens", value: `${telemetry.mm} mm, f/${telemetry.fstop}` },
          { key: "focus", value: `${telemetry.focusDist} m` },
          { key: "director prompt", value: telemetry.directorPrompt },
        ],
        curve: hasCurve ? sampleVelocityCurve(preset, state.params, CURVE_POINTS).map((point) => point.speedNorm) : undefined,
        copies: [
          { id: "prompt", label: "Shot in words", text: telemetry.directorPrompt },
          { id: "shot", label: "Shot as JSON", text: JSON.stringify(engine.getStructuredSpec(), null, 2) },
        ],
      };
    },
    command(command: ViewCommand) {
      if (command.type === "play") {
        const state = engine.getState();
        if (!state.loop && state.t >= 1) engine.seek(0);
        engine.setPlaying(true);
      } else if (command.type === "pause") engine.setPlaying(false);
      else if (command.type === "seek") engine.seek(Math.min(1, Math.max(0, command.time / duration)));
      else if (command.type === "rate") engine.setPlaybackRate(command.rate);
      else if (command.type === "loop") engine.setLoop(command.loop);
      else if (command.type === "reset") {
        engine.resetParams();
        engine.resetSky();
        engine.resetStageView();
      } else if (command.type === "set") {
        const value = String(command.value);
        if (command.id === "view") engine.setViewMode(value as ViewMode);
        else if (command.id === "compare")
          engine.setCompare(value !== "off", value === "off" ? null : value);
        else if (command.id === "sky") engine.setSkyPreset(value as SkyPresetId);
        else if (command.id === "sunAzimuth") engine.setSunAzimuth(Number(value));
        else if (command.id === "sunElevation") engine.setSunElevation(Number(value));
        else if (command.id === "exposure") engine.setExposure(Number(value));
        else if (Object.hasOwn(PARAM_DEFS, command.id)) engine.setParam(command.id as ParamKey, Number(value));
        else if (!finder.set(command.id, Boolean(command.value))) unknownControl(command.id);
      } else throw new ViewerError("camera presets have no view angles; use the View setting");
      finder.show();
      duration = preset.durationSec;
      playing = engine.getState().playing;
    },
    setTheme: (theme) => engine.setTheme(theme),
    setActive(next) {
      if (next === active) return;
      active = next;
      if (next) engine.setPlaying(wasPlaying);
      else {
        wasPlaying = engine.getState().playing;
        engine.setPlaying(false);
      }
    },
    capture() {
      const { dataUrl, width, height } = engine.captureFrame();
      return { dataUrl, width, height };
    },
    dispose() {
      finder.dispose();
      unsubscribeFrame();
      unsubscribeState();
      canvas.removeEventListener("webglcontextlost", onLost);
      park(bench);
    },
  };
};
