import {
  clampFlySpeed,
  createStageFlight,
  FLY_SPEED,
  attachStageMouseLook,
  loadFlySpeed,
  prefersTouchOrbit,
  saveFlySpeed,
} from "../../../camera-lab/src/engine/stageFlight";
import {
  defaultSkyStateForPreset,
  EXPOSURE_RANGE,
  isSkyPresetId,
  SKY_PRESET_LIST,
  SkyRig,
  type SkyPresetId,
  type SkyState,
  SUN_AZIMUTH_RANGE,
  SUN_ELEVATION_RANGE,
} from "../../../camera-lab/src/engine/skyRig";

import { requireStage } from "./kinds/common";
import { range } from "./kinds/plain";
import type { Control, CopyText } from "./messages";
import { type Opener, type View, ViewerError } from "./session";
import type { Stage } from "./stage";

const STUDIO = "studio";

/** The viewer has a studio of its own, at the exposure its pictures were taken with. */
function lightOf(sky: SkyPresetId): SkyState {
  const light = defaultSkyStateForPreset(sky);
  return sky === STUDIO ? { ...light, exposure: 1 } : light;
}

/** The sky somebody chose stays while they look at one thing after another in the same light. */
let chosen = lightOf(STUDIO);

class Sky {
  private rig: SkyRig | null = null;

  constructor(private readonly stage: Stage) {
    this.apply();
  }

  get controls(): Control[] {
    const { skyPreset, sunAzimuth, sunElevation } = chosen;
    const sky: Control = {
      type: "choice",
      id: "sky",
      label: "Sky",
      value: skyPreset,
      options: SKY_PRESET_LIST.map(({ id, label }) => ({ id, label })),
    };
    if (skyPreset === STUDIO) return [sky];
    return [
      sky,
      range("sunAzimuth", "Sun azimuth (deg)", sunAzimuth, SUN_AZIMUTH_RANGE.min, SUN_AZIMUTH_RANGE.max, SUN_AZIMUTH_RANGE.step),
      range("sunElevation", "Sun elevation (deg)", sunElevation, SUN_ELEVATION_RANGE.min, SUN_ELEVATION_RANGE.max, SUN_ELEVATION_RANGE.step),
    ];
  }

  get copies(): CopyText[] {
    return chosen.skyPreset === STUDIO ? [] : [{ id: "light", label: "Light as JSON", text: JSON.stringify(chosen, null, 2) }];
  }

  set(id: string, value: number | string | boolean): boolean {
    if (id === "sky") {
      if (!isSkyPresetId(value)) throw new ViewerError(`no sky called ${value}`);
      chosen = lightOf(value);
    } else if (id === "sunAzimuth" || id === "sunElevation" || id === "exposure") {
      chosen = { ...chosen, [id]: Number(value) };
    } else return false;
    this.apply();
    return true;
  }

  reset() {
    chosen = lightOf(STUDIO);
    this.apply();
  }

  private apply() {
    this.stage.renderer.toneMappingExposure = chosen.exposure;
    if (chosen.skyPreset === STUDIO) {
      this.dispose();
      return;
    }
    this.rig ??= new SkyRig(this.stage.renderer, this.stage.scene);
    this.stage.lightWith(this.rig.apply(chosen), () => {
      this.rig?.invalidateEnvironment();
      this.apply();
    });
  }

  dispose() {
    if (!this.rig) return;
    this.rig.dispose();
    this.rig = null;
    this.stage.lightWith(null);
  }
}

/** W A S D, space and shift carry the camera through the scene, and dragging looks around. */
class Flight {
  private readonly keys = createStageFlight();
  private speed = loadFlySpeed();
  private stop: (() => void) | null = null;

  constructor(private readonly stage: Stage) {}

  get controls(): Control[] {
    if (prefersTouchOrbit()) return [];
    const fly: Control = { type: "toggle", id: "fly", label: "Fly with W A S D", value: this.stop !== null };
    if (!this.stop) return [fly];
    return [fly, range("flySpeed", "Fly speed (m/s)", this.speed, FLY_SPEED.min, FLY_SPEED.max, FLY_SPEED.step)];
  }

  set(id: string, value: number | string | boolean): boolean {
    if (id === "fly") {
      if (value && !this.stop) this.stop = this.start();
      else if (!value) this.land();
    } else if (id === "flySpeed") {
      this.speed = clampFlySpeed(Number(value));
      saveFlySpeed(this.speed);
    } else return false;
    return true;
  }

  private start() {
    const { stage, keys } = this;
    const { camera, controls } = stage;
    const canvas = stage.renderer.domElement;
    const press = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || !keys.press(event.code, event.timeStamp / 1000)) return;
      event.preventDefault();
      event.stopPropagation();
      stage.invalidate();
    };
    const release = (event: KeyboardEvent) => keys.release(event.code);
    const clear = () => keys.clear();
    const take = () => canvas.focus({ preventScroll: true });
    canvas.tabIndex = 0;
    canvas.addEventListener("keydown", press);
    canvas.addEventListener("keyup", release);
    canvas.addEventListener("blur", clear);
    canvas.addEventListener("pointerdown", take);
    const stopLooking = attachStageMouseLook(canvas, camera, controls.target, stage.invalidate);
    stage.drive = (seconds) => keys.step(seconds, this.speed, camera, controls.target);
    controls.enabled = false;
    take();
    return () => {
      canvas.removeAttribute("tabindex");
      canvas.removeEventListener("keydown", press);
      canvas.removeEventListener("keyup", release);
      canvas.removeEventListener("blur", clear);
      canvas.removeEventListener("pointerdown", take);
      stopLooking();
      keys.clear(true);
      stage.drive = null;
      controls.enabled = true;
    };
  }

  land() {
    this.stop?.();
    this.stop = null;
  }
}

/** What every 3D view shares and no kind has to know of: the light it stands in, and flying through it. */
export const inSurroundings =
  (open: Opener, { sky: hasSky }: { sky: boolean }): Opener =>
  async (context) => {
    const stage = requireStage(context);
    const sky = hasSky ? new Sky(stage) : null;
    const flight = new Flight(stage);
    const leave = () => {
      flight.land();
      sky?.dispose();
    };
    context.signal.addEventListener("abort", leave, { once: true });
    let view: View;
    try {
      view = await open(context);
    } catch (error) {
      leave();
      throw error;
    }
    return {
      snapshot() {
        const inner = view.snapshot();
        const light = sky ? [...sky.controls, range("exposure", "Exposure", stage.renderer.toneMappingExposure, EXPOSURE_RANGE.min, EXPOSURE_RANGE.max, EXPOSURE_RANGE.step)] : [];
        return {
          ...inner,
          controls: [...inner.controls, ...light, ...flight.controls],
          copies: [...(inner.copies ?? []), ...(sky?.copies ?? [])],
        };
      },
      command(command) {
        if (command.type === "set" && (flight.set(command.id, command.value) || sky?.set(command.id, command.value))) {
          stage.invalidate();
          return;
        }
        if (command.type === "reset") {
          flight.land();
          sky?.reset();
        }
        return view.command(command);
      },
      setTheme: (theme) => view.setTheme(theme),
      setActive: (active) => view.setActive(active),
      capture: () => view.capture(),
      dispose() {
        context.signal.removeEventListener("abort", leave);
        view.dispose();
        leave();
      },
    };
  };
