import { animate, ANIMS, type CameraOptics, type ShotAnim } from "film-stage/animate";
import { keyOffSun } from "film-stage/assets";
import {
  apertureOffset,
  applyCameraFeel,
  applyCameraRig,
  cameraAt,
  type CameraOpticsTracks,
  type CameraRig,
  cameraTrackOptions,
  EASES,
  type FocusValue,
  lensAspect,
  mmOf,
  orientCamera,
  orthographicCamera,
  projectCamera,
  type ResolveCameraAnchor,
  resolveFocusDistance,
  type RigCamera,
  type ShakeName,
} from "film-stage/camera";
import { blackAt, makeFade } from "film-stage/fade";
import type { Grade } from "film-stage/grade";
import { activeAdjustments, type AdjustmentLayer } from "film-stage/grade-layers";
import { lightsAt, type SubFrameSample } from "film-stage/lights";
import { makeTitles } from "film-stage/titles";
import { makeTransitions, type ShotTransition, viewTime } from "film-stage/transitions";
import { makeVelocity, type VelocityFrame } from "film-stage/velocity";
import { findTarget } from "live-studio/targets";
import { releaseMotionLibraries, releasePeople } from "real-actor/perform";
import * as THREE from "three";

import { EDIT, fromSource } from "./edit";
import {
  followSunShadow,
  holdShotLenses,
  installStablePCF,
  type LookdevHandle,
  prewarmShaders,
  releaseModelCache,
  type SetupLookdevOptions,
  setupLookdev,
  shotLensTimes,
} from "./lookdev";
import { buildWorld, SET_TARGET } from "./world";

interface ShotEntry {
  t: number;
  size?: string;
  what?: string;
  name?: string;
  hits?: { t: number; [key: string]: unknown }[];
  adjust?: Grade;
  camera?: CameraRig;
  optics?: CameraOpticsTracks;
  transition?: ShotTransition;
  anim?: ShotAnim;
  [key: string]: unknown;
}

type CameraAnchorSpec = Parameters<ResolveCameraAnchor>[0] & {
  target?: string;
  offset?: [number, number, number];
  space?: string;
};

interface FrameClocks {
  camera?: number;
  sample?: SubFrameSample;
  adjustments?: number;
  layers?: number;
  adjustmentsVisible?: boolean;
  layersVisible?: boolean;
  adjustmentTime?: (item: AdjustmentLayer) => number;
  textTime?: (scene: { id?: string; from: number; to: number }) => number;
  pictureVisible?: boolean;
  aperture?: { x: number; y: number };
  velocity?: VelocityFrame | null;
  transitionVisible?: (cut: number) => boolean;
}

interface OpticsTelemetry {
  shot?: number;
  shotName?: string;
  mm?: number;
  fov?: number;
  fstop?: number;
  focusM?: number;
  focusTarget?: string;
  handheld?: ShakeName;
  look?: string;
  impulse?: number;
}

interface OpticsSource {
  fstop?: number;
  focus?: FocusValue;
  handheld?: ShakeName;
  optics?: CameraOptics;
}

type CamSample = ReturnType<typeof cameraAt> & { optics?: CameraOptics };

interface WorldHooks {
  group: THREE.Group;
  objects: [THREE.Object3D, string][];
  update: (t: number, shot: number) => void;
  warnings: string[];
  near?: number;
  far?: number;
  lighting?: SetupLookdevOptions["lighting"];
  post?: SetupLookdevOptions["post"];
  ready?: (scene: THREE.Scene, renderer: THREE.WebGLRenderer) => void | Promise<void>;
  bake?: (lookdev: LookdevHandle, camera: RigCamera) => void | Promise<void>;
  light?: (
    lookdev: LookdevHandle,
    scene: THREE.Scene,
    camera: RigCamera,
    t: number,
    shot: number,
  ) => void;
  afterCamera?: (camera: RigCamera, t: number) => void;
  sky?: {
    sun?: Parameters<typeof keyOffSun>[0];
    sunGoes?: Parameters<typeof keyOffSun>[3];
    apply?: (scene: THREE.Scene) => void;
    dispose?: () => void;
  };
  dispose?: () => void;
}

function applyWorldLightingOverrides(
  lookdev: LookdevHandle,
  lighting: SetupLookdevOptions["lighting"],
) {
  if (!lighting) return;
  const key = lookdev.lightingRig.key;
  if (lighting.target) {
    key.target.position.set(lighting.target[0], lighting.target[1], lighting.target[2]);
    key.target.updateMatrixWorld();
  }
  if (typeof lighting.shadowExtent === "number") {
    const ext = Math.max(0.5, lighting.shadowExtent);
    key.shadow.camera.left = -ext;
    key.shadow.camera.right = ext;
    key.shadow.camera.top = ext;
    key.shadow.camera.bottom = -ext;
    key.shadow.camera.updateProjectionMatrix();
  }
  if (typeof lighting.shadowMapSize === "number") {
    const size = Math.max(256, Math.round(lighting.shadowMapSize));
    key.shadow.mapSize.set(size, size);
    key.shadow.map?.dispose();
    key.shadow.map = null;
  }
}

function applyWorldPostOverrides(
  post: LookdevHandle["post"],
  postOpts: SetupLookdevOptions["post"],
) {
  if (!postOpts) return;
  if (postOpts.ao === false && post.ao) post.ao.enabled = false;
  else if (postOpts.ao && typeof postOpts.ao === "object" && post.ao) {
    Object.assign(post.ao.configuration, postOpts.ao);
  }
  if (postOpts.bloom === false && post.bloom) {
    post.bloom.blendMode.opacity.value = 0;
  } else if (postOpts.bloom && typeof postOpts.bloom === "object" && post.bloom) {
    if (typeof postOpts.bloom.intensity === "number") post.bloom.intensity = postOpts.bloom.intensity;
    if (typeof postOpts.bloom.luminanceThreshold === "number") {
      post.bloom.luminanceMaterial.threshold = postOpts.bloom.luminanceThreshold;
    }
    if (typeof postOpts.bloom.luminanceSmoothing === "number") {
      post.bloom.luminanceMaterial.smoothing = postOpts.bloom.luminanceSmoothing;
    }
  }
  if (postOpts.contactShadow === false && post.contactShadow) {
    post.contactShadow.blendMode.opacity.value = 0;
  }
  if (postOpts.physicalHalation === false && post.physicalHalation) {
    post.physicalHalation.blendMode.opacity.value = 0;
  }
  if (postOpts.lensFlare === false && post.lensFlare) {
    post.lensFlare.blendMode.opacity.value = 0;
  }
  if (postOpts.vignette === false && post.vignette) {
    post.vignette.blendMode.opacity.value = 0;
  }
  if (postOpts.casSharpen === false && post.casSharpen) {
    post.casSharpen.blendMode.opacity.value = 0;
  }
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const SHOTS: ShotEntry[] = [];
export let DURATION = 0;
export const SHOTS_OUT: ShotEntry[] = [];
export const applyEdit = () => {
  SHOTS.splice(0, SHOTS.length, ...(EDIT.shots as ShotEntry[]));
  SHOTS_OUT.length = SHOTS.length;
  SHOTS.forEach((s, i) => {
    SHOTS_OUT[i] = {
      ...s,
      t: fromSource(s.t),
      ...(s.hits ? { hits: s.hits.map((h) => ({ ...h, t: fromSource(h.t) })) } : {}),
    };
  });
  DURATION = fromSource(EDIT.end);
};
applyEdit();
const shotAt = (t: number) => SHOTS_OUT.filter((s) => t >= s.t).length - 1;

export async function buildScene(
  canvas: HTMLCanvasElement,
  W: number,
  H: number,
  draft = false,
  log: (...args: unknown[]) => void = console.warn,
) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const perspective = new THREE.PerspectiveCamera(45, W / H, 0.05, 500);
  const parallel = orthographicCamera(45, W / H);
  let camera: RigCamera = perspective;
  scene.add(perspective, parallel);

  installStablePCF();
  const lookdev = setupLookdev({
    canvas,
    width: W,
    height: H,
    scene,
    camera: perspective,
    draft,
    lighting: { target: SET_TARGET, distance: 18, shadowMapSize: 4096 },
    profile: "photoreal",
    toneMapping: EDIT.look?.toneMapping,
    agxLook: EDIT.look?.agxLook,
    saturation: EDIT.look?.saturation,
  });
  const { renderer, post } = lookdev;
  const { composer } = post;

  let cleanupWorld: WorldHooks | undefined;
  let cleanupFade: ReturnType<typeof makeFade> | undefined;
  let cleanupTitles: ReturnType<typeof makeTitles> | undefined;
  let cleanupVelocity: ReturnType<typeof makeVelocity> | undefined;
  let cleanupComposite: ReturnType<typeof makeTransitions> | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cleanupComposite?.disposeTransitions();
    (cleanupFade as { dispose?: () => void } | undefined)?.dispose?.();
    cleanupTitles?.disposeTitles();
    cleanupVelocity?.disposeVelocity();
    cleanupWorld?.dispose?.();
    releasePeople();
    releaseMotionLibraries();
    releaseModelCache();
    lookdev.dispose();
  };

  try {
  const world: WorldHooks = await buildWorld(renderer);
  cleanupWorld = world;
  if (typeof world.near === "number" || typeof world.far === "number") {
    if (typeof world.near === "number") perspective.near = world.near;
    if (typeof world.far === "number") perspective.far = world.far;
    perspective.updateProjectionMatrix();
  }
  applyWorldLightingOverrides(lookdev, world.lighting);
  applyWorldPostOverrides(post, world.post);
  const firstKey = EDIT.lights?.keys?.[0];
  const keyOff =
    firstKey && world.sky?.sun
      ? keyOffSun(
          world.sky.sun,
          lightsAt(EDIT.lights, firstKey.t).key,
          firstKey.id,
          world.sky.sunGoes,
        )
      : undefined;
  for (const warning of [...world.warnings, ...(keyOff ? [keyOff] : [])]) log(`WARN ${warning}`);
  scene.add(world.group);
  world.sky?.apply?.(scene);
  await world.ready?.(scene, renderer);
  await world.bake?.(lookdev, camera);
  lookdev.updateLighting(EDIT.lights, 0, EDIT.light);
  await prewarmShaders(renderer, scene, camera, { flushReadback: !draft });
  const cameraGroups = { Field: world.group };

  const fade = makeFade(renderer);
  cleanupFade = fade;
  const titles = makeTitles(renderer, W, H, { doc: EDIT.text });
  cleanupTitles = titles;
  const anims = ANIMS;
  await titles.ready;
  await Promise.all([
    post.adjust.prepare(SHOTS_OUT.map((s) => s.adjust)),
    post.layerAdjust.prepare(((EDIT.adjustments?.items ?? []) as AdjustmentLayer[]).map((it) => it.grade)),
  ]);

  const now: { cam?: CamSample; optics?: OpticsTelemetry } = {};
  const free = {
    on: false,
    previewEffects: false,
    p: V(0, 0, 0),
    l: V(0, 0, 0),
    fov: 45,
    roll: 0,
    wave: 0,
    bob: 0,
    fstop: 0,
    focus: undefined as FocusValue | undefined,
    handheld: false as ShakeName | boolean,
  };
  const lookAt = V(0, 0, 0),
    head = V(0, 0, 0);
  const velocityEffect = makeVelocity(renderer);
  cleanupVelocity = velocityEffect;
  const opticsTelemetry: OpticsTelemetry = {};
  const sceneObjects: [THREE.Object3D, string][] = [[world.group, "Field"], ...world.objects];
  const focusBox = new THREE.Box3();
  const focusVec = V(0, 0, 0);
  const resolveFocusTarget = (name: string) => {
    const obj = findTarget({ scene, objects: sceneObjects, bones: {} }, name);
    if (!obj) return null;
    obj.updateMatrixWorld(true);
    focusBox.setFromObject(obj);
    return (
      !focusBox.isEmpty() ? focusBox.getCenter(focusVec) : obj.getWorldPosition(focusVec)
    ).clone();
  };
  const syncOptics = (
    cam: OpticsSource,
    shot: number,
    shotEntry: ShotEntry | undefined,
    activeLayerLook: string | undefined,
    bypass: boolean,
  ) => {
    const effectiveFstop = bypass ? 0 : (cam.fstop ?? 0);
    const fallbackFocus = Math.max(0.05, camera.position.distanceTo(lookAt));
    const resolvedFocus = bypass
      ? {}
      : resolveFocusDistance(cam.focus, camera.position, resolveFocusTarget, fallbackFocus);
    const rawFocusM = resolvedFocus.distance ?? (effectiveFstop > 0 ? fallbackFocus : undefined);
    const focusM = rawFocusM !== undefined ? Math.max(0.05, rawFocusM) : undefined;
    const lock = shotEntry?.camera?.fovAxis;
    const renderedMm = Math.round(mmOf(camera.fov, lensAspect(W / H, lock)) * 10) / 10;
    Object.assign(opticsTelemetry, {
      shot,
      shotName: [shotEntry?.size, shotEntry?.what ?? shotEntry?.name].filter(Boolean).join(" · "),
      mm: renderedMm,
      fov: Math.round(camera.fov * 10) / 10,
      fstop: effectiveFstop !== undefined ? Math.round(effectiveFstop * 10) / 10 : undefined,
      focusM: focusM !== undefined ? Math.round(focusM * 100) / 100 : undefined,
      focusTarget: resolvedFocus.label,
      handheld: bypass ? undefined : cam.handheld,
      look:
        activeLayerLook ??
        (shotEntry?.adjust?.enabled !== false ? shotEntry?.adjust?.look : undefined),
      impulse: bypass ? undefined : cam.optics?.impulse,
    });
    return { effectiveFstop, focusM, fallbackFocus, renderedMm };
  };
  const anchorObject = (anchor: CameraAnchorSpec) =>
    typeof anchor.target === "string"
      ? findTarget({ scene, objects: sceneObjects, bones: {} }, anchor.target)
      : null;
  const resolveCameraAnchor = (anchor: CameraAnchorSpec) => {
    const object = anchorObject(anchor);
    if (!object) return null;
    const point = new THREE.Vector3().fromArray(anchor.offset ?? [0, 0, 0]);
    if (anchor.space === "local") return object.localToWorld(point);
    return point.add(object.getWorldPosition(new THREE.Vector3()));
  };
  const moveCameraAnchor = (anchor: CameraAnchorSpec, point: [number, number, number]) => {
    const object = anchorObject(anchor);
    if (!object) return null;
    const offset = new THREE.Vector3().fromArray(point);
    if (anchor.space === "local") object.worldToLocal(offset);
    else offset.sub(object.getWorldPosition(new THREE.Vector3()));
    return { ...anchor, offset: offset.toArray(), fallback: point };
  };
  const sampleTrack = (t: number, rig?: CameraRig, optics?: CameraOpticsTracks): CamSample =>
    cameraAt(t, EDIT.cam, {
      aspect: W / H,
      resolveAnchor: resolveCameraAnchor,
      ...cameraTrackOptions(rig),
      optics,
    });
  let clocks: FrameClocks | undefined,
    editTime = 0,
    worldTime = 0;
  const cameraSample = () => {
    const cam = sampleTrack(editTime, SHOTS_OUT[Math.max(0, shotAt(worldTime))]?.camera);
    const focus =
      cam.focus && typeof cam.focus === "object" && "u" in cam.focus
        ? resolveFocusDistance(cam.focus, cam.base.p, resolveFocusTarget).distance
        : cam.focus;
    return { ...cam.sample, focus };
  };
  const cameraOpticsSample = () => {
    const shot = SHOTS_OUT[Math.max(0, shotAt(worldTime))];
    const cam = sampleTrack(editTime, shot?.camera, shot?.optics);
    const p = free.on ? (now.cam?.p ?? cam.p) : camera.position;
    const l = free.on ? (now.cam?.l ?? cam.l) : lookAt;
    const focus =
      cam.focus && typeof cam.focus === "object" && "u" in cam.focus
        ? resolveFocusDistance(cam.focus, p, resolveFocusTarget, p.distanceTo(l)).distance
        : cam.focus;
    return { mm: cam.mm, focus };
  };
  const riggedTrack = (time: number, i: number) => {
    const rig = SHOTS_OUT[i]?.camera;
    const cam = sampleTrack(time, rig, SHOTS_OUT[i]?.optics);
    const bounds: [number, number] = [SHOTS_OUT[i]?.t ?? 0, SHOTS_OUT[i + 1]?.t ?? DURATION];
    applyCameraRig(cam, time, bounds, rig, (at) => sampleTrack(at, rig));
    return cam;
  };
  const sampleCameraTrack = (times: { world: number; camera: number }[]) =>
    times.map(
      ({ world, camera }) =>
        sampleTrack(camera, SHOTS_OUT[Math.max(0, shotAt(world))]?.camera).sample,
    );
  const sampleCameraPath = (times: { world: number; camera: number }[]) =>
    times.map(({ world, camera }) => {
      const cam = riggedTrack(camera, Math.max(0, shotAt(world)));
      animate(cam, camera, SHOTS_OUT, DURATION, anims);
      return { p: cam.p, l: cam.l, fov: cam.fov, base: cam.base };
    });
  const heldLenses = holdShotLenses();
  const lensThrough = (shot: number) => {
    const entry = SHOTS_OUT[shot];
    const next = SHOTS_OUT[shot + 1];
    const sample = () => {
      const anchored = EDIT.cam.some(
        (key: { p: unknown; l: unknown }) => !Array.isArray(key.p) || !Array.isArray(key.l),
      );
      const keyed = EDIT.cam.map((key: { t: number }) => key.t);
      const times = shotLensTimes(entry?.t ?? 0, (next?.t ?? DURATION) - 1e-3, keyed);
      return times.map((t) => {
        if (anchored) {
          world.update(t, shot);
          scene.updateMatrixWorld();
        }
        const pose = sampleCameraPath([{ world: t, camera: t }])[0]!;
        return { ...pose, shift: entry?.camera?.lensShift };
      });
    };
    return heldLenses(shot, [EDIT.cam, entry, next, DURATION], sample, EDIT.camPreview);
  };
  const frame = (t: number, view?: number) => {
    const scouting = free.on && !free.previewEffects;
    const activeView = view === undefined || view === shotAt(t);
    const shot = Math.max(0, view ?? shotAt(t));
    const freeActive = free.on && activeView;
    const shotStart = SHOTS_OUT[shot]?.t ?? 0;
    const shotEnd = Math.max(shotStart, (SHOTS_OUT[shot + 1]?.t ?? DURATION) - 1e-3);
    const lightTime = view === undefined ? t : THREE.MathUtils.clamp(t, shotStart, shotEnd);
    const followsSun =
      world.lighting?.shadowExtent === undefined &&
      lightsAt(EDIT.lights, lightTime).key.shadowExtent === undefined;
    const lenses = followsSun && !freeActive ? lensThrough(shot) : [];
    worldTime = t;
    lookdev.syncLook(EDIT.look);
    world.update(t, shot);
    scene.updateMatrixWorld();
    const trackTime = clocks?.camera ?? t;
    const cameraTime =
      view === undefined ? trackTime : viewTime(SHOTS_OUT, DURATION, view, trackTime);
    const shotEntry = SHOTS_OUT[shot];
    const rig = shotEntry?.camera;
    const cam = riggedTrack(cameraTime, shot);
    for (const [name, group] of Object.entries(cameraGroups))
      group.visible = !rig?.hideGroups?.includes(name);
    const animBlack = animate(cam, cameraTime, SHOTS_OUT, DURATION, anims);
    camera = !freeActive && rig?.projection === "orthographic" ? parallel : perspective;
    camera.position.copy(cam.p);
    lookAt.copy(cam.l);
    camera.fov = cam.fov;
    let freeFeel: ReturnType<typeof applyCameraFeel> | undefined;
    if (freeActive) {
      camera.fov = free.fov;
      camera.position.copy(free.p);
      lookAt.copy(free.l);
      freeFeel = applyCameraFeel({
        p: camera.position,
        l: lookAt,
        roll: free.roll ?? 0,
        t,
        wave: free.wave ?? 0,
        bob: free.bob ?? 0,
        handheld: free.handheld,
      });
    }
    orientCamera(
      camera,
      lookAt,
      freeFeel ? freeFeel.roll : scouting ? 0 : cam.roll,
      freeActive ? undefined : scouting ? undefined : rig,
    );
    projectCamera(
      camera,
      W,
      H,
      freeActive ? undefined : scouting ? { orthographicDepth: rig?.orthographicDepth } : rig,
    );
    world.afterCamera?.(camera, t);
    head.copy(camera.position);
    Object.assign(now, { cam });

    lookdev.updateLighting(EDIT.lights, lightTime, EDIT.light, clocks?.sample);
    world.light?.(lookdev, scene, camera, lightTime, shot);
    if (followsSun) followSunShadow(lookdev.lightingRig, camera, lookAt, lenses);
    const adjAt = clocks?.adjustments ?? clocks?.layers ?? t;
    const adjVisible = clocks?.adjustmentsVisible ?? clocks?.layersVisible ?? true;
    const activeLayerLook = adjVisible
      ? [...activeAdjustments(EDIT.adjustments, adjAt, clocks?.adjustmentTime)]
          .reverse()
          .find((it) => it.grade?.enabled !== false && it.grade?.look)?.grade?.look
      : undefined;
    const opticsSource: OpticsSource = freeFeel
      ? { fstop: free.fstop ?? 0, focus: free.focus, handheld: freeFeel.handheld }
      : cam;
    const { effectiveFstop, focusM, fallbackFocus, renderedMm } = syncOptics(
      opticsSource,
      shot,
      shotEntry,
      activeLayerLook,
      freeActive ? false : scouting,
    );
    Object.assign(now, { optics: opticsTelemetry });
    renderer.clear();
    if (clocks?.pictureVisible !== false || scouting) {
      const pupil = camera === perspective ? clocks?.aperture : undefined;
      if (pupil) {
        const offset = apertureOffset(
          perspective,
          pupil,
          renderedMm,
          effectiveFstop,
          focusM ?? fallbackFocus,
        );
        projectCamera(camera, W, H, freeActive ? undefined : rig, offset);
      }
      post.syncCamera(camera);
      post.dof?.update({
        fstop: pupil ? 0 : effectiveFstop,
        focusDistance: focusM ?? fallbackFocus,
        mm: renderedMm,
        widthPx: W * renderer.getPixelRatio(),
      });
      post.adjust(shot, shotEntry?.adjust, t, false);
      post.render(camera, { clear: false, time: t });
      if (!scouting) velocityEffect(clocks?.velocity ?? null, cam.optics);
      if (!scouting) fade(Math.max(blackAt(EDIT.fx.black, t), animBlack));
    }
  };

  const composite = makeTransitions(
    renderer,
    frame,
    () => SHOTS_OUT,
    () => DURATION,
    free,
    (t) => {
      const at = clocks?.adjustments ?? clocks?.layers ?? t;
      const visible = clocks?.adjustmentsVisible ?? clocks?.layersVisible ?? true;
      post.layerAdjust(
        visible ? activeAdjustments(EDIT.adjustments, at, clocks?.adjustmentTime) : [],
        at,
        false,
      );
      if (!(free.on && !free.previewEffects) && clocks?.layersVisible !== false)
        titles(EDIT.text, clocks?.layers ?? t, camera, EDIT.text.tracks, clocks?.textTime);
    },
    (cut) => clocks?.transitionVisible?.(cut) ?? true,
  );
  cleanupComposite = composite;
  const drawFn = (t: number, nextClocks?: FrameClocks) => {
    clocks = nextClocks;
    editTime = clocks?.camera ?? t;
    composite(t);
  };
  const renderFrame = async (t: number, nextClocks?: FrameClocks): Promise<void> => {
    drawFn(t, nextClocks);
  };
  const describe = (t: number) => {
    const idx = Math.max(0, shotAt(t)),
      s = SHOTS_OUT[idx],
      shotLabel = [s?.size, s?.what ?? s?.name].filter(Boolean).join(" · "),
      lensFov = now.cam?.fov ?? 45,
      lensMm = Math.round(mmOf(lensFov, W / H)),
      opt = now.optics,
      focusText =
        opt?.focusM != null ? `focus ${opt.focusTarget ?? ""} ${opt.focusM}m`.trim() : null,
      opticsParts = [
        opt?.fstop ? `f/${opt.fstop}` : "deep focus",
        focusText,
        opt?.handheld ? `handheld ${opt.handheld}` : null,
      ].filter(Boolean);
    return [
      {
        head: "SHOT",
        lines: [
          {
            text: `${idx + 1}/${SHOTS_OUT.length}${shotLabel ? ` ${shotLabel}` : ""}`,
            fresh: s ? t - s.t < 1 : false,
          },
        ],
      },
      {
        head: "CAMERA",
        lines: [
          { text: `lens ${lensMm}mm (FOV ${Math.round(lensFov)}°) · ${opticsParts.join(" · ")}` },
          ...(opt?.look ? [{ text: `look ${opt.look} (film-stage/looks.ts)` }] : []),
        ],
      },
      {
        head: "IN FRAME / STACK",
        lines: [
          {
            text: `three.js r${THREE.REVISION} · HDRI image-based light + GroundedSkybox (src/world.ts) · GLB models · people from real-actor (assets/public/cast, bun run real-cast) · film-stage/post (N8AO · tone map ${post.config.toneMapping})`,
          },
        ],
      },
      {
        head: "EDIT HERE",
        lines: [
          {
            text: "src/world.ts (assets) · cam.json · shots.json · lights.json (sun matches the HDRI) · src/edit.json look",
          },
        ],
      },
    ];
  };
  const tools = {
    titles,
    clips: [],
    scene,
    get camera() {
      return camera;
    },
    free,
    head,
    look: lookAt,
    rig: null,
    bones: {},
    objects: sceneObjects,
    materials: [],
    composer,
    renderer,
    optics: opticsTelemetry,
    cameraSample,
    cameraOpticsSample,
    resizePreview(scale: number) {
      renderer.setPixelRatio(scale);
      post.setSize(W, H);
    },
    sampleCameraPath,
    sampleCameraTrack,
    cameraClock: true,
    cameraRig: true,
    cameraProjection: true,
    cameraRails: true,
    apertureSampling: true,
    cameraGroups: Object.keys(cameraGroups),
    moveCameraAnchor,
    resolveCameraAnchor,
    cameraAnchors: world.objects.map(([, label]) => ({ target: label, label })),
    lookdev,
    post,
    setFalseColor: post.setFalseColor,
    setDebugMode: post.setDebugMode,
    targets: [],
  };
  const draw = Object.assign(drawFn, composite, {
    renderFrame,
    dispose,
    velocity: true,
    velocityEffects: velocityEffect.effects,
    describe,
    tools,
    eases: EASES,
    anims,
    adjustments: {
      prepare: (grades: (Grade | undefined)[]) =>
        Promise.all([post.adjust.prepare(grades), post.layerAdjust.prepare(grades)]),
    },
  });
  const initCam: OpticsSource & { p: THREE.Vector3; l: THREE.Vector3; fov: number } =
    EDIT.cam?.length ? sampleTrack(0) : { p: camera.position, l: lookAt, fov: camera.fov };
  camera.position.copy(initCam.p);
  lookAt.copy(initCam.l);
  camera.fov = initCam.fov;
  const initShot = Math.max(0, shotAt(0));
  syncOptics(
    initCam,
    initShot,
    SHOTS_OUT[initShot],
    [...activeAdjustments(EDIT.adjustments, 0)]
      .reverse()
      .find((it) => it.grade?.enabled !== false && it.grade?.look)?.grade?.look,
    false,
  );
  return draw;
  } catch (err) {
    dispose();
    throw err;
  }
}
