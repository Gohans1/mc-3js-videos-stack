import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import { disposePersonClone } from "./person";
import {
  type CreateCanvasFn,
  createDefaultCanvas,
} from "./skin";

export interface PortraitCanvasContextLike {
  createImageData?: (w: number, h: number) => { data: Uint8ClampedArray };
  getImageData: (sx: number, sy: number, sw: number, sh: number) => { data: Uint8ClampedArray };
  putImageData: (imageData: { data: Uint8ClampedArray }, dx: number, dy: number) => void;
}

export interface PortraitCanvasLike {
  width: number;
  height: number;
  getContext: (
    contextId: "2d",
    settings?: { willReadFrequently?: boolean },
  ) => PortraitCanvasContextLike | null;
}

export interface TakePortraitsOptions {
  size?: number;
  samples?: number;
  background?: THREE.ColorRepresentation;
  fov?: number;
  bonePrefix?: string;
  cameraOffset?: readonly [number, number, number];
  lookOffset?: readonly [number, number, number];
  lightColor?: THREE.ColorRepresentation;
  lightIntensity?: number;
  lightPosition?: readonly [number, number, number];
  environmentIntensity?: number;
  useRoomEnvironment?: boolean;
  createCanvas?: CreateCanvasFn;
}

export interface PortraitSitter {
  person: THREE.Object3D;
  at?: readonly [number, number, number];
  yaw?: number;
}

export interface CapturePortraitOptions {
  width?: number;
  height?: number;
  aspect?: number;
  samples?: number;
  fov?: number;
  background?: THREE.ColorRepresentation;
  from?: readonly [number, number, number];
  to?: readonly [number, number, number];
  bonePrefix?: string;
  lightColor?: THREE.ColorRepresentation;
  lightIntensity?: number;
  lightPosition?: readonly [number, number, number];
  hemiSky?: THREE.ColorRepresentation;
  hemiGround?: THREE.ColorRepresentation;
  hemiIntensity?: number;
  environmentIntensity?: number;
  useRoomEnvironment?: boolean;
  disposeSitters?: boolean;
}

export interface CapturedPortrait {
  readonly texture: THREE.Texture;
  readonly renderTarget: THREE.WebGLRenderTarget;
  readonly width: number;
  readonly height: number;
  dispose(): void;
}

export function linearToSrgbByte(linear: number): number {
  const v = Math.min(1, Math.max(0, Number.isFinite(linear) ? linear : 0));
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

function findHeadPosition(person: THREE.Object3D, bonePrefix = "mixamorig"): THREE.Vector3 {
  person.updateMatrixWorld(true);
  const head =
    person.getObjectByName(`${bonePrefix}Head`) ??
    person.getObjectByName("Head") ??
    person.getObjectByName("head");
  if (head) return head.getWorldPosition(new THREE.Vector3());
  const box = new THREE.Box3().setFromObject(person, true);
  if (!box.isEmpty()) {
    const c = box.getCenter(new THREE.Vector3());
    c.y = box.max.y - Math.min(0.16, (box.max.y - box.min.y) * 0.12);
    return c;
  }
  return person.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1.55, 0));
}

function setupStudioEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  envIntensity: number,
): (() => void) | null {
  let pmrem: THREE.PMREMGenerator | null = null;
  let room: RoomEnvironment | null = null;
  let env: THREE.WebGLRenderTarget | null = null;
  try {
    pmrem = new THREE.PMREMGenerator(renderer);
    room = new RoomEnvironment();
    env = pmrem.fromScene(room, 0.03);
    scene.environment = env.texture;
    scene.environmentIntensity = envIntensity;
    const ownedEnv = env;
    env = null;
    return () => ownedEnv.dispose();
  } catch {
    env?.dispose();
    return null;
  } finally {
    pmrem?.dispose();
    if (room && "dispose" in room && typeof room.dispose === "function") {
      room.dispose();
    }
  }
}

export function takePortraits(
  renderer: THREE.WebGLRenderer,
  people: Record<string, THREE.Object3D>,
  opts: TakePortraitsOptions = {},
): Record<string, PortraitCanvasLike> {
  const size = Math.max(16, Math.round(opts.size ?? 320));
  const samples = Math.max(0, Math.round(opts.samples ?? 4));
  const createCanvas = opts.createCanvas ?? createDefaultCanvas;
  const bonePrefix = opts.bonePrefix ?? "mixamorig";
  const [camDx, camDy, camDz] = opts.cameraOffset ?? [0.16, 0.06, 1.45];
  const [lookDx, lookDy, lookDz] = opts.lookOffset ?? [0, 0.015, 0];

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(opts.background ?? "#b9c9d8");
  const disposeEnv =
    (opts.useRoomEnvironment ?? true)
      ? setupStudioEnvironment(renderer, scene, opts.environmentIntensity ?? 0.75)
      : null;

  const sun = new THREE.DirectionalLight(opts.lightColor ?? "#fff3e2", opts.lightIntensity ?? 1.9);
  const [lx, ly, lz] = opts.lightPosition ?? [1.2, 2.6, 3];
  sun.position.set(lx, ly, lz);
  scene.add(sun);

  const target = new THREE.WebGLRenderTarget(size, size, {
    type: THREE.HalfFloatType,
    samples,
  });
  const camera = new THREE.PerspectiveCamera(opts.fov ?? 21, 1, 0.1, 10);
  const prevTarget = renderer.getRenderTarget();
  const prevShadows = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false;

  const faces: Record<string, PortraitCanvasLike> = {};
  const px = new Uint16Array(size * size * 4);

  try {
    for (const [name, person] of Object.entries(people)) {
      const parent = person.parent;
      const shown = person.visible;
      person.visible = true;
      scene.add(person);
      try {
        const eye = findHeadPosition(person, bonePrefix);
        camera.position.set(eye.x + camDx, eye.y + camDy, eye.z + camDz);
        camera.lookAt(eye.x + lookDx, eye.y + lookDy, eye.z + lookDz);
        renderer.setRenderTarget(target);
        renderer.clear();
        renderer.render(scene, camera);
        renderer.readRenderTargetPixels(target, 0, 0, size, size, px);

        const canvas = createCanvas(size, size) as PortraitCanvasLike | null;
        if (!canvas) {
          throw new Error("takePortraits: no 2D canvas factory available");
        }
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          throw new Error("takePortraits: unable to acquire 2D canvas context");
        }
        const image = ctx.createImageData
          ? ctx.createImageData(size, size)
          : ctx.getImageData(0, 0, size, size);
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const from = ((size - 1 - y) * size + x) * 4;
            const to = (y * size + x) * 4;
            image.data[to] = linearToSrgbByte(THREE.DataUtils.fromHalfFloat(px[from]!));
            image.data[to + 1] = linearToSrgbByte(THREE.DataUtils.fromHalfFloat(px[from + 1]!));
            image.data[to + 2] = linearToSrgbByte(THREE.DataUtils.fromHalfFloat(px[from + 2]!));
            image.data[to + 3] = 255;
          }
        }
        ctx.putImageData(image, 0, 0);
        faces[name] = canvas;
      } finally {
        person.visible = shown;
        if (parent) parent.add(person);
        else scene.remove(person);
      }
    }
  } finally {
    renderer.setRenderTarget(prevTarget);
    renderer.shadowMap.enabled = prevShadows;
    target.dispose();
    disposeEnv?.();
  }

  return faces;
}

export function capturePortrait(
  renderer: THREE.WebGLRenderer,
  subject: THREE.Object3D | readonly PortraitSitter[],
  opts: CapturePortraitOptions = {},
): CapturedPortrait {
  const height = Math.max(16, Math.round(opts.height ?? 672));
  const aspect = opts.aspect ?? (opts.width ? opts.width / height : 1);
  const width = Math.max(16, Math.round(opts.width ?? height * aspect));
  const samples = Math.max(0, Math.round(opts.samples ?? 4));
  const bonePrefix = opts.bonePrefix ?? "mixamorig";

  const sitters: readonly PortraitSitter[] = Array.isArray(subject)
    ? subject
    : [{ person: subject as THREE.Object3D }];

  const studio = new THREE.Scene();
  studio.background = new THREE.Color(opts.background ?? "#cfd3d6");
  const disposeEnv =
    (opts.useRoomEnvironment ?? false)
      ? setupStudioEnvironment(renderer, studio, opts.environmentIntensity ?? 0.75)
      : null;

  const sun = new THREE.DirectionalLight(opts.lightColor ?? "#fff1de", opts.lightIntensity ?? 2.4);
  const [lx, ly, lz] = opts.lightPosition ?? [-1.5, 2.5, 3];
  sun.position.set(lx, ly, lz);
  const hemi = new THREE.HemisphereLight(
    opts.hemiSky ?? "#f4efe6",
    opts.hemiGround ?? "#6d5a48",
    opts.hemiIntensity ?? 1.3,
  );
  studio.add(sun, hemi);

  const saved = sitters.map((s) => ({
    person: s.person,
    parent: s.person.parent,
    visible: s.person.visible,
    position: s.person.position.clone(),
    yaw: s.person.rotation.y,
  }));

  const renderTarget = new THREE.WebGLRenderTarget(width, height, { samples });
  renderTarget.texture.colorSpace = THREE.SRGBColorSpace;
  const resolved = new THREE.WebGLRenderTarget(width, height, {
    samples: 0,
    depthBuffer: false,
    stencilBuffer: false,
  });
  resolved.texture.colorSpace = THREE.SRGBColorSpace;
  const prevTarget = renderer.getRenderTarget();
  const prevShadows = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false;

  let succeeded = false;
  try {
    for (const s of sitters) {
      s.person.visible = true;
      if (s.at) s.person.position.set(s.at[0], s.at[1], s.at[2]);
      if (s.yaw !== undefined) s.person.rotation.y = s.yaw;
      studio.add(s.person);
    }

    const camera = new THREE.PerspectiveCamera(opts.fov ?? 22, width / height, 0.1, 20);
    if (opts.from && opts.to) {
      camera.position.set(opts.from[0], opts.from[1], opts.from[2]);
      camera.lookAt(opts.to[0], opts.to[1], opts.to[2]);
    } else {
      const anchor = sitters[0]
        ? findHeadPosition(sitters[0].person, bonePrefix)
        : new THREE.Vector3(0, 1.55, 0);
      camera.position.set(anchor.x, anchor.y + 0.03, anchor.z + 1.05);
      camera.lookAt(anchor.x, anchor.y, anchor.z);
    }

    renderer.setRenderTarget(renderTarget);
    renderer.clear();
    renderer.render(studio, camera);

    if (
      typeof renderer.initRenderTarget === "function" &&
      typeof renderer.copyTextureToTexture === "function"
    ) {
      renderer.initRenderTarget(resolved);
      renderer.copyTextureToTexture(renderTarget.texture, resolved.texture);
    } else {
      const copyScene = new THREE.Scene();
      const copyCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const quadGeo = new THREE.PlaneGeometry(2, 2);
      const quadMat = new THREE.MeshBasicMaterial({
        map: renderTarget.texture,
        toneMapped: false,
        depthTest: false,
        depthWrite: false,
      });
      try {
        copyScene.add(new THREE.Mesh(quadGeo, quadMat));
        renderer.setRenderTarget(resolved);
        renderer.render(copyScene, copyCam);
      } finally {
        quadGeo.dispose();
        quadMat.dispose();
      }
    }
    succeeded = true;
  } finally {
    renderTarget.dispose();
    if (!succeeded) resolved.dispose();
    for (const s of saved) {
      if (opts.disposeSitters) {
        studio.remove(s.person);
        disposePersonClone(s.person);
      } else {
        s.person.visible = s.visible;
        s.person.position.copy(s.position);
        s.person.rotation.y = s.yaw;
        if (s.parent) s.parent.add(s.person);
        else studio.remove(s.person);
      }
    }
    renderer.setRenderTarget(prevTarget);
    renderer.shadowMap.enabled = prevShadows;
    disposeEnv?.();
  }

  return {
    texture: resolved.texture,
    renderTarget: resolved,
    width,
    height,
    dispose() {
      resolved.dispose();
    },
  };
}
