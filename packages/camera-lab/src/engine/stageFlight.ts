import {
  CREATIVE_FLIGHT,
  createCreativeFlight,
  type GroundProbe,
  type PlayerMode,
} from "film-stage/flight";
import * as THREE from "three";

export const STAGE_FOV = 50;

export const FLY_SPEED = { min: 1, max: 44, step: 0.1, start: CREATIVE_FLIGHT.horizontal } as const;

const FLY_SPEED_KEY = "camera-lab.flySpeed";

export const clampFlySpeed = (mps: number): number =>
  Number.isFinite(mps) ? THREE.MathUtils.clamp(mps, FLY_SPEED.min, FLY_SPEED.max) : FLY_SPEED.start;

export const loadFlySpeed = (): number => {
  try {
    const saved = globalThis.localStorage?.getItem(FLY_SPEED_KEY);
    return saved ? clampFlySpeed(Number(saved)) : FLY_SPEED.start;
  } catch {
    return FLY_SPEED.start;
  }
};

export const saveFlySpeed = (mps: number): void => {
  try {
    globalThis.localStorage?.setItem(FLY_SPEED_KEY, String(mps));
  } catch {}
};

export type MoveMode = PlayerMode;
export const MOVE_MODES: readonly MoveMode[] = ["creative", "spectator"];
const MOVE_MODE_KEY = "camera-lab.moveMode";

export const isMoveMode = (value: unknown): value is MoveMode =>
  MOVE_MODES.includes(value as MoveMode);

export const loadMoveMode = (): MoveMode => "spectator";

export const saveMoveMode = (mode: MoveMode): void => {
  try {
    globalThis.localStorage?.setItem(MOVE_MODE_KEY, mode);
  } catch {}
};

export const prefersTouchOrbit = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

const roundMm = (v: number) => Math.round(v * 1000) / 1000;
export const vectorTelemetry = (v: THREE.Vector3): readonly [number, number, number] => [
  roundMm(v.x),
  roundMm(v.y),
  roundMm(v.z),
];

export type StageFlight = ReturnType<typeof createStageFlight>;

export const createStageGround = (floorY = 0) => {
  const below: GroundProbe = () => floorY;
  return {
    below,
    setSolids(_root: THREE.Object3D | null): void {},
  };
};

export const createStageFlight = (_mode: MoveMode = "spectator") => {
  const flight = createCreativeFlight();
  const heading = new THREE.Vector3();

  return {
    press: (code: string, atSec: number): boolean => flight.press(code, atSec),
    release: (code: string): void => flight.release(code),
    clear: (immediate = false): void => flight.clear(immediate),
    setMode: (_next: MoveMode): void => {},
    hover: (): void => {},
    flying: (): boolean => true,
    step(
      dtSec: number,
      speed: number,
      camera: THREE.Camera,
      target: THREE.Vector3,
      _ground?: GroundProbe,
    ): boolean {
      heading.subVectors(target, camera.position).setY(0).normalize();
      const d = flight.step(dtSec, heading.x, heading.z, speed);
      if (!d) return false;
      camera.position.x += d[0];
      camera.position.y += d[1];
      camera.position.z += d[2];
      target.x += d[0];
      target.y += d[1];
      target.z += d[2];
      return true;
    },
  };
};

const MINECRAFT_LOOK_RAD_PER_PX = THREE.MathUtils.degToRad(0.15);
const MIN_PHI = 0.03;
const turnOffset = new THREE.Vector3();
const turnSpherical = new THREE.Spherical();

export const turnAbout = (
  centre: THREE.Vector3,
  moving: THREE.Vector3,
  dTheta: number,
  dPhi: number,
): void => {
  turnSpherical.setFromVector3(turnOffset.subVectors(moving, centre));
  turnSpherical.theta += dTheta;
  turnSpherical.phi = THREE.MathUtils.clamp(turnSpherical.phi + dPhi, MIN_PHI, Math.PI - MIN_PHI);
  moving.copy(centre).add(turnOffset.setFromSpherical(turnSpherical));
};

export const attachStageMouseLook = (
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
  target: THREE.Vector3,
  onChange: () => void,
): (() => void) => {
  let drag: { id: number; x: number; y: number } | null = null;
  const clearDrag = () => {
    drag = null;
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "touch" || e.button !== 0 || drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {}
  };
  const onMove = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    turnAbout(
      camera.position,
      target,
      -dx * MINECRAFT_LOOK_RAD_PER_PX,
      dy * MINECRAFT_LOOK_RAD_PER_PX,
    );
    camera.lookAt(target);
    onChange();
  };
  const onEnd = (e: PointerEvent) => {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    try {
      if (typeof canvas.hasPointerCapture === "function" && canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch {}
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onEnd);
  canvas.addEventListener("pointercancel", onEnd);
  canvas.addEventListener("lostpointercapture", clearDrag);
  if (typeof window !== "undefined") {
    window.addEventListener("blur", clearDrag);
  }
  return () => {
    drag = null;
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerup", onEnd);
    canvas.removeEventListener("pointercancel", onEnd);
    canvas.removeEventListener("lostpointercapture", clearDrag);
    if (typeof window !== "undefined") {
      window.removeEventListener("blur", clearDrag);
    }
  };
};
