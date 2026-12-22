import { clampFov, fovOf, hfovOf, vfovOf } from "film-kit/lens";
import {
  type Box3,
  OrthographicCamera,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Vector2,
  Vector3,
} from "three";

export type Vec3 = [number, number, number];
export type Offset = [number, number];
export type FovAxis = { mode: "horizontal" | "vertical"; aspect: number };
export const ORTHOGRAPHIC_DEPTH = 10;
export type RigCamera = PerspectiveCamera | (OrthographicCamera & { fov: number; aspect: number });

export const orthographicCamera = (
  fov: number,
  aspect: number,
): Extract<RigCamera, OrthographicCamera> =>
  Object.assign(new OrthographicCamera(-aspect, aspect, 1, -1), { fov, aspect });

export interface CameraRig {
  projection?: "perspective" | "orthographic";
  orthographicDepth?: number;
  look?: "target" | "one-node" | "tangent";
  position?: Vec3;
  lead?: number;
  bank?: number;
  up?: Vec3;
  frameOffset?: Offset;
  lensShift?: Offset;
  fovAxis?: FovAxis;
  near?: number;
  far?: number;
  hideGroups?: string[];
  rail?: Vec3[];
  extrapolation?: "hold" | "linear";
}
export const cameraTrackOptions = (rig?: CameraRig) => ({
  fovAxis: rig?.fovAxis,
  rail: rig?.look === "one-node" ? undefined : rig?.rail,
  extrapolation: rig?.extrapolation,
  up: rig?.up,
});

type CameraOrientation = { p: Vector3; l: Vector3; roll: number };
type Sample = (t: number) => Pick<CameraOrientation, "p" | "l">;
const DEFAULT_UP = new Vector3(0, 1, 0);
const EDGE = 1e-6;

export const lensAspect = (aspect: number, axis?: FovAxis) =>
  axis?.mode === "vertical" ? axis.aspect : aspect;

export function rigFov(fov: number, mm: number | undefined, aspect: number, axis?: FovAxis) {
  if (mm !== undefined) return clampFov(fovOf(mm, lensAspect(aspect, axis)));
  if (axis?.mode === "horizontal") return clampFov(vfovOf(hfovOf(fov, axis.aspect), aspect));
  return clampFov(fov);
}

export function applyCameraRig(
  cam: CameraOrientation,
  time: number,
  bounds: [number, number],
  rig: CameraRig | undefined,
  sample: Sample,
) {
  if (!rig) return;
  const [start, end] = bounds;
  const at = (t: number) => Math.max(start, Math.min(end - EDGE, t));
  const distance = Math.max(0.01, cam.p.distanceTo(cam.l));
  if (rig.lead) cam.l.copy(sample(at(time + rig.lead)).l);
  if (rig.look === "tangent" || rig.bank) {
    const between = 0.05;
    const before = sample(at(time - between)).p;
    const after = sample(at(time + between)).p;
    const tangent = after.clone().sub(before);
    if (rig.look === "tangent" && tangent.lengthSq() > 1e-8)
      cam.l.copy(cam.p).add(tangent.setLength(distance));
    if (rig.bank) {
      const entry = cam.p.clone().sub(before),
        exit = after.clone().sub(cam.p);
      if (entry.lengthSq() > 1e-8 && exit.lengthSq() > 1e-8) {
        entry.normalize();
        exit.normalize();
        const up = rig.up ? new Vector3(...rig.up).normalize() : DEFAULT_UP;
        const bend = Math.atan2(entry.clone().cross(exit).dot(up), entry.dot(exit));
        cam.roll += Math.max(-Math.PI / 4, Math.min(Math.PI / 4, bend * rig.bank));
      }
    }
  }
  if (rig.look === "one-node" && rig.position) {
    cam.l.sub(cam.p);
    cam.p.fromArray(rig.position);
    cam.l.add(cam.p);
  }
}

export function orientCamera(camera: RigCamera, look: Vector3, roll: number, rig?: CameraRig) {
  camera.up.fromArray(rig?.up ?? [0, 1, 0]).normalize();
  const direction = look.clone().sub(camera.position).normalize();
  if (!camera.up.lengthSq() || Math.abs(direction.dot(camera.up)) > 0.999999) {
    camera.up.set(0, 0, 1);
    if (Math.abs(direction.z) > 0.999999) camera.up.set(1, 0, 0);
  }
  camera.lookAt(look);
  camera.rotateZ(roll);
  if ("isOrthographicCamera" in camera) return;
  const [x, y] = rig?.frameOffset ?? [0, 0];
  const tanV = Math.tan((camera.fov * Math.PI) / 360);
  camera.rotateY(Math.atan(x * tanV * camera.aspect));
  camera.rotateX(Math.atan(-y * tanV));
}

type StillPose = { p: readonly number[]; l: readonly number[]; fov: number; roll: number };

export const rigTurnsCamera = (rig: CameraRig | undefined) =>
  rig?.lead ? "lead" : rig?.bank ? "bank" : rig?.look === "tangent" ? "look: tangent" : null;

function poseCamera(
  pose: StillPose,
  rig: CameraRig | undefined,
  [w, h]: readonly [number, number],
) {
  const moving = rigTurnsCamera(rig);
  if (moving)
    throw new Error(
      `the shot's rig ${moving} turns the camera as the shot plays, past what one pose holds`,
    );
  const cam = {
    p: new Vector3().fromArray(pose.p as number[]),
    l: new Vector3().fromArray(pose.l as number[]),
    roll: pose.roll,
  };
  applyCameraRig(cam, 0, [0, 1], rig, () => cam);
  const camera: RigCamera =
    rig?.projection === "orthographic"
      ? orthographicCamera(pose.fov, w / h)
      : new PerspectiveCamera(pose.fov, w / h);
  camera.position.copy(cam.p);
  orientCamera(camera, cam.l, cam.roll, rig);
  projectCamera(camera, w, h, rig);
  camera.updateMatrixWorld();
  return camera;
}

export function pixelOnPlane(
  pose: StillPose,
  rig: CameraRig | undefined,
  [x, y]: readonly [number, number],
  [w, h]: readonly [number, number],
  plane: { axis: "x" | "y" | "z"; at: number },
): Vec3 | null {
  const camera = poseCamera(pose, rig, [w, h]);
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2((x / w) * 2 - 1, 1 - (y / h) * 2), camera);
  const normal = new Vector3(+(plane.axis === "x"), +(plane.axis === "y"), +(plane.axis === "z"));
  const hit = ray.ray.intersectPlane(new Plane(normal, -plane.at), new Vector3());
  return hit ? (hit.toArray() as Vec3) : null;
}

export function pointOnScreen(
  pose: StillPose,
  rig: CameraRig | undefined,
  point: readonly [number, number, number],
  [w, h]: readonly [number, number],
): { pixel: [number, number] | null; inFrame: boolean; distance: number } {
  const camera = poseCamera(pose, rig, [w, h]);
  const world = new Vector3(...point);
  const distance = world.distanceTo(camera.position);
  if (world.clone().applyMatrix4(camera.matrixWorldInverse).z >= 0)
    return { pixel: null, inFrame: false, distance };
  const ndc = world.project(camera);
  const inFrame = Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1;
  return { pixel: [((ndc.x + 1) / 2) * w, ((1 - ndc.y) / 2) * h], inFrame, distance };
}

export function apertureOffset(
  camera: PerspectiveCamera,
  pupil: { x: number; y: number },
  mm: number,
  fstop: number,
  focus: number,
): Offset {
  if (!(fstop > 0) || !(mm > 0)) return [0, 0];
  const radius = mm / (2000 * fstop);
  const x = pupil.x * radius,
    y = pupil.y * radius;
  camera.translateX(x);
  camera.translateY(y);
  const scale = Math.max(0.05, focus) * Math.tan((camera.fov * Math.PI) / 360);
  return [-x / (camera.aspect * scale), y / scale];
}

interface CameraRenderRegion {
  fullWidth: number;
  fullHeight: number;
  offsetX: number;
  offsetY: number;
  viewWidth: number;
  viewHeight: number;
}

const renderRegions = new WeakMap<object, CameraRenderRegion>();
const defaultClipPlanes = new WeakMap<object, { near: number; far: number }>();

export function setCameraRenderRegion(camera: object, region: CameraRenderRegion | undefined) {
  const previous = renderRegions.get(camera);
  if (region) renderRegions.set(camera, region);
  else renderRegions.delete(camera);
  return previous;
}

export function projectCamera(
  camera: RigCamera,
  w: number,
  h: number,
  rig?: CameraRig,
  pupil?: Offset,
) {
  let saved = defaultClipPlanes.get(camera);
  if (!saved) {
    const isThreeDefault =
      !("isOrthographicCamera" in camera) && camera.near === 0.1 && camera.far === 2000;
    saved = isThreeDefault
      ? { near: 0.02, far: 500 }
      : {
          near: camera.near > 0 ? camera.near : 0.02,
          far: camera.far > camera.near ? camera.far : 500,
        };
    defaultClipPlanes.set(camera, saved);
  }
  camera.near = rig?.near ?? saved.near;
  camera.far = Math.max(camera.near + 0.01, rig?.far ?? saved.far);
  let [x, y] = rig?.lensShift ?? [0, 0];
  if ("isOrthographicCamera" in camera) {
    const halfHeight =
      (rig?.orthographicDepth ?? ORTHOGRAPHIC_DEPTH) * Math.tan((camera.fov * Math.PI) / 360);
    camera.aspect = w / h;
    camera.right = halfHeight * camera.aspect;
    camera.left = -camera.right;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    x -= rig?.frameOffset?.[0] ?? 0;
    y += rig?.frameOffset?.[1] ?? 0;
  }
  const [dx, dy] = pupil ?? [0, 0];
  const shiftX = ((x + dx) * w) / 2;
  const shiftY = ((y + dy) * h) / 2;
  const region = renderRegions.get(camera);
  if (region) {
    camera.setViewOffset(
      region.fullWidth,
      region.fullHeight,
      region.offsetX + shiftX,
      region.offsetY + shiftY,
      region.viewWidth,
      region.viewHeight,
    );
  } else if (shiftX || shiftY) camera.setViewOffset(w, h, shiftX, shiftY, w, h);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

export function fitBoxFrame(
  box: Box3,
  forward: Vector3,
  {
    fov,
    aspect,
    roll = 0,
    fill,
    rig,
  }: { fov: number; aspect: number; roll?: number; fill: number; rig?: CameraRig },
): { p: Vector3; l: Vector3; fov?: number } | null {
  const center = box.getCenter(new Vector3());
  const direction = forward.clone().normalize();
  const parallel = rig?.projection === "orthographic";
  const view = parallel ? orthographicCamera(fov, aspect) : new PerspectiveCamera(fov, aspect);
  view.position.copy(center).sub(direction);
  orientCamera(view, center, roll, rig);
  projectCamera(view, aspect, 1, rig);
  const m = view.projectionMatrix.elements;
  const q = view.quaternion.clone().invert();
  const [offsetX, offsetY] = rig?.frameOffset ?? [0, 0];
  const margin = 1 - fill;
  const x = Math.max(-margin, Math.min(margin, offsetX)) + m[8];
  const y = Math.max(-margin, Math.min(margin, offsetY)) + m[9];
  let distance = 0,
    back = 0,
    extentOrtho = 0;
  for (const px of [box.min.x, box.max.x]) {
    for (const py of [box.min.y, box.max.y]) {
      for (const pz of [box.min.z, box.max.z]) {
        const v = new Vector3(px, py, pz).sub(center).applyQuaternion(q);
        if (parallel) {
          extentOrtho = Math.max(
            extentOrtho,
            Math.max(Math.abs(v.x) / aspect, Math.abs(v.y)) / fill,
          );
          distance = Math.max(distance, v.z + view.near + 0.001);
        } else {
          const extent =
            Math.max(Math.abs(m[0] * v.x + x * v.z), Math.abs(m[5] * v.y + y * v.z)) / fill;
          distance = Math.max(distance, v.z + Math.max(extent, view.near + 0.001));
        }
        back = Math.max(back, -v.z);
      }
    }
  }
  if (distance + back > view.far) return null;
  if (parallel) {
    const reference = rig?.orthographicDepth ?? ORTHOGRAPHIC_DEPTH;
    const fitFov = clampFov((Math.atan(extentOrtho / reference) * 360) / Math.PI);
    if (reference * Math.tan((fitFov * Math.PI) / 360) < extentOrtho - 1e-6) return null;
    view.fov = fitFov;
    projectCamera(view, aspect, 1, rig);
    distance = Math.max(distance, Math.min(reference, view.far - back - 0.001));
    const wantedX = Math.max(-margin, Math.min(margin, offsetX));
    const wantedY = Math.max(-margin, Math.min(margin, offsetY));
    const ray = new Vector3(
      (wantedX - m[12]) / m[0],
      (wantedY - m[13]) / m[5],
      -distance,
    ).applyQuaternion(view.quaternion);
    const p = center.sub(ray);
    return { p, l: p.clone().addScaledVector(direction, distance), fov: fitFov };
  }
  const ray = new Vector3(x / m[0], y / m[5], -1)
    .multiplyScalar(distance)
    .applyQuaternion(view.quaternion);
  const p = center.sub(ray);
  return { p, l: p.clone().addScaledVector(direction, distance) };
}

export function screenAxes(
  pose: StillPose,
  rig: CameraRig | undefined,
  frame: readonly [number, number],
): { right: Vec3; up: Vec3 } {
  const { quaternion } = poseCamera(pose, rig, frame);
  return {
    right: new Vector3(1, 0, 0).applyQuaternion(quaternion).toArray() as Vec3,
    up: new Vector3(0, 1, 0).applyQuaternion(quaternion).toArray() as Vec3,
  };
}
