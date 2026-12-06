import type { FreeCam, Tools } from "film/scene";

import type { FreeView } from "../core/engine";

type FreeCamera = { on: boolean };
const holds = new WeakMap<FreeCamera, { count: number; restore: boolean }>();
type SceneCamera = Pick<Tools, "free" | "camera" | "look">;
const scenePose = ({ camera, look }: SceneCamera) => ({
  p: camera.position,
  l: look,
  fov: camera.fov,
});
const copyScenePose = (tools: SceneCamera) => {
  const { p, l, fov } = scenePose(tools);
  return { p: p.clone(), l: l.clone(), fov };
};
const offscreenFilmPoses = new WeakMap<FreeCamera, ReturnType<typeof scenePose>>();
const captures = new WeakMap<
  FreeCamera,
  {
    release: () => void;
    live: FreeCam;
  }
>();

export function cameraForInput<T extends FreeCamera>(camera: T): T {
  captures.get(camera)?.release();
  return camera;
}

export function liveFreeCamera(camera: FreeCam | undefined) {
  if (!camera) return;
  const capture = captures.get(camera);
  if (capture) return capture.live;
  const hold = holds.get(camera);
  return hold ? { ...camera, on: hold.restore } : camera;
}

export function liveFilmPose(tools: Partial<SceneCamera>) {
  if (!tools.free) return null;
  const held = offscreenFilmPoses.get(tools.free);
  if (held) return { ...held, held: true };
  if (!tools.camera || !tools.look) return null;
  return { ...scenePose(tools as SceneCamera), held: false };
}

export function preserveFilmPose(tools: Partial<SceneCamera> | null) {
  if (tools?.free && tools.camera && tools.look && !offscreenFilmPoses.has(tools.free))
    offscreenFilmPoses.set(tools.free, copyScenePose(tools as SceneCamera));
}

export function framePresented(tools: Partial<SceneCamera> | null) {
  if (tools?.free) offscreenFilmPoses.delete(tools.free);
}

export function holdRecordedView(tools: SceneCamera, view: FreeView) {
  const camera = tools.free;
  if (holds.has(camera)) return null;
  const { on, fov, roll, wave, bob, fstop, focus, handheld } = camera;
  const p = camera.p.clone(),
    l = camera.l.clone();
  const live = { ...camera, p, l };
  const isCurrent = () => captures.get(camera)?.release === release;
  const release = () => {
    if (!isCurrent()) return;
    captures.delete(camera);
    Object.assign(camera, { on, fov, roll, wave, bob, fstop, focus, handheld });
    camera.p.copy(p);
    camera.l.copy(l);
  };
  const lens = {
    on: true,
    fov: view.fov ?? fov,
    roll: view.roll ?? 0,
    wave: view.wave ?? 0,
    bob: view.bob ?? 0,
    fstop: view.fstop ?? 0,
    focus: structuredClone(view.focus),
    handheld: structuredClone(view.handheld ?? false),
  };
  captures.set(camera, { release, live });
  Object.assign(camera, lens);
  camera.p.set(...view.p);
  camera.l.set(...view.l);
  return { release, isCurrent };
}

export function holdFilmCamera(camera: FreeCamera | undefined) {
  if (!camera) return;
  cameraForInput(camera);
  const hold = holds.get(camera) ?? { count: 0, restore: camera.on };
  hold.count++;
  holds.set(camera, hold);
  camera.on = false;
  return () => {
    if (--hold.count > 0) return;
    holds.delete(camera);
    camera.on = hold.restore;
  };
}

export function setCameraMode(camera: FreeCamera, free: boolean) {
  cameraForInput(camera);
  const hold = holds.get(camera);
  if (hold) hold.restore = free;
  else camera.on = free;
}
