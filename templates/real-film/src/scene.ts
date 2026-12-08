// @ts-nocheck
import { animate, ANIMS } from "film-stage/animate";
import {
  apertureOffset,
  applyCameraFeel,
  applyCameraRig,
  cameraAt,
  cameraTrackOptions,
  EASES,
  lensAspect,
  mmOf,
  orientCamera,
  orthographicCamera,
  projectCamera,
  resolveFocusDistance,
} from "film-stage/camera";
import { blackAt, makeFade } from "film-stage/fade";
import { activeAdjustments } from "film-stage/grade-layers";
import { makeTitles } from "film-stage/titles";
import { makeTransitions, viewTime } from "film-stage/transitions";
import { makeVelocity } from "film-stage/velocity";
import { findTarget } from "live-studio/targets";
import * as THREE from "three";

import { EDIT, fromSource } from "./edit";
import { setupLookdev } from "./lookdev";
import { buildWorld, SET_TARGET } from "./world";

const V = (x, y, z) => new THREE.Vector3(x, y, z);

export const SHOTS = [];
export let DURATION = 0;
export const SHOTS_OUT = [];
export const applyEdit = () => {
  SHOTS.splice(0, SHOTS.length, ...EDIT.shots);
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
const shotAt = (t) => SHOTS_OUT.filter((s) => t >= s.t).length - 1;

export async function buildScene(canvas, W, H, draft = false) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const perspective = new THREE.PerspectiveCamera(45, W / H, 0.05, 500);
  const parallel = orthographicCamera(45, W / H);
  let camera = perspective;
  scene.add(perspective, parallel);

  const lookdev = setupLookdev({
    canvas,
    width: W,
    height: H,
    scene,
    camera: perspective,
    draft,
    lighting: { target: SET_TARGET, distance: 18, shadowExtent: 8 },
    profile: "cinematic",
    toneMapping: EDIT.look?.toneMapping,
    saturation: EDIT.look?.saturation,
  });
  const { renderer, post } = lookdev;
  const { composer } = post;

  const world = await buildWorld(renderer);
  scene.add(world.group, world.sky.dome);
  scene.environment = world.sky.env;
  const cameraGroups = { Field: world.group };

  const fade = makeFade(renderer);
  const titles = makeTitles(renderer, W, H, { doc: EDIT.text });
  const anims = ANIMS;
  await titles.ready;
  await Promise.all([
    post.adjust.prepare(SHOTS_OUT.map((s) => s.adjust)),
    post.layerAdjust.prepare((EDIT.adjustments?.items ?? []).map((it) => it.grade)),
  ]);

  const now = {};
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
    focus: undefined,
    handheld: false,
  };
  const lookAt = V(0, 0, 0),
    head = V(0, 0, 0);
  const velocityEffect = makeVelocity(renderer);
  const opticsTelemetry = {};
  const sceneObjects = [
    [world.group, "Field"],
    [world.rocks, "Rocks"],
    [world.barrel, "Barrel"],
    [world.person, "Person"],
  ];
  const focusBox = new THREE.Box3();
  const focusVec = V(0, 0, 0);
  const resolveFocusTarget = (name) => {
    const obj = findTarget({ scene, objects: sceneObjects, bones: {} }, name);
    if (!obj) return null;
    obj.updateMatrixWorld(true);
    focusBox.setFromObject(obj);
    return (
      !focusBox.isEmpty() ? focusBox.getCenter(focusVec) : obj.getWorldPosition(focusVec)
    ).clone();
  };
  const syncOptics = (cam, shot, shotEntry, activeLayerLook, bypass) => {
    const effectiveFstop = bypass ? 0 : cam.fstop;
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
  const anchorObject = (anchor) =>
    typeof anchor.target === "string"
      ? findTarget({ scene, objects: sceneObjects, bones: {} }, anchor.target)
      : null;
  const resolveCameraAnchor = (anchor) => {
    const object = anchorObject(anchor);
    if (!object) return null;
    const point = new THREE.Vector3().fromArray(anchor.offset ?? [0, 0, 0]);
    if (anchor.space === "local") return object.localToWorld(point);
    return point.add(object.getWorldPosition(new THREE.Vector3()));
  };
  const moveCameraAnchor = (anchor, point) => {
    const object = anchorObject(anchor);
    if (!object) return null;
    const offset = new THREE.Vector3().fromArray(point);
    if (anchor.space === "local") object.worldToLocal(offset);
    else offset.sub(object.getWorldPosition(new THREE.Vector3()));
    return { ...anchor, offset: offset.toArray(), fallback: point };
  };
  const sampleTrack = (t, rig, optics) =>
    cameraAt(t, EDIT.cam, {
      aspect: W / H,
      resolveAnchor: resolveCameraAnchor,
      ...cameraTrackOptions(rig),
      optics,
    });
  let clocks,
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
  const riggedTrack = (time, i) => {
    const rig = SHOTS_OUT[i]?.camera;
    const cam = sampleTrack(time, rig, SHOTS_OUT[i]?.optics);
    const bounds = [SHOTS_OUT[i]?.t ?? 0, SHOTS_OUT[i + 1]?.t ?? DURATION];
    applyCameraRig(cam, time, bounds, rig, (at) => sampleTrack(at, rig));
    return cam;
  };
  const sampleCameraTrack = (times) =>
    times.map(
      ({ world, camera }) =>
        sampleTrack(camera, SHOTS_OUT[Math.max(0, shotAt(world))]?.camera).sample,
    );
  const sampleCameraPath = (times) =>
    times.map(({ world, camera }) => {
      const cam = riggedTrack(camera, Math.max(0, shotAt(world)));
      animate(cam, camera, SHOTS_OUT, DURATION, anims);
      return { p: cam.p, l: cam.l, fov: cam.fov, base: cam.base };
    });
  const frame = (t, view) => {
    const scouting = free.on && !free.previewEffects;
    const activeView = view === undefined || view === shotAt(t);
    worldTime = t;
    world.update(t);
    scene.updateMatrixWorld();
    const trackTime = clocks?.camera ?? t;
    const cameraTime =
      view === undefined ? trackTime : viewTime(SHOTS_OUT, DURATION, view, trackTime);
    const shot = Math.max(0, view ?? shotAt(t));
    const shotEntry = SHOTS_OUT[shot];
    const rig = shotEntry?.camera;
    const cam = riggedTrack(cameraTime, shot);
    for (const [name, group] of Object.entries(cameraGroups))
      group.visible = !rig?.hideGroups?.includes(name);
    const animBlack = animate(cam, cameraTime, SHOTS_OUT, DURATION, anims);
    const freeActive = free.on && activeView;
    camera = !freeActive && rig?.projection === "orthographic" ? parallel : perspective;
    camera.position.copy(cam.p);
    lookAt.copy(cam.l);
    camera.fov = cam.fov;
    let freeFeel;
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
      freeActive ? freeFeel.roll : scouting ? 0 : cam.roll,
      freeActive ? undefined : scouting ? undefined : rig,
    );
    projectCamera(
      camera,
      W,
      H,
      freeActive ? undefined : scouting ? { orthographicDepth: rig?.orthographicDepth } : rig,
    );
    head.copy(camera.position);
    Object.assign(now, { cam });

    lookdev.updateLighting(EDIT.lights, t, EDIT.light, clocks?.sample);
    lookdev.syncLook(EDIT.look);
    const adjAt = clocks?.adjustments ?? clocks?.layers ?? t;
    const adjVisible = clocks?.adjustmentsVisible ?? clocks?.layersVisible ?? true;
    const activeLayerLook = adjVisible
      ? [...activeAdjustments(EDIT.adjustments, adjAt, clocks?.adjustmentTime)]
          .reverse()
          .find((it) => it.grade?.enabled !== false && it.grade?.look)?.grade?.look
      : undefined;
    const opticsSource = freeActive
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
      const pupil = camera === perspective && clocks?.aperture;
      if (pupil) {
        const offset = apertureOffset(
          camera,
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
      post.render(camera, { clear: false });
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
  const draw = Object.assign((t, nextClocks) => {
    clocks = nextClocks;
    editTime = clocks?.camera ?? t;
    composite(t);
  }, composite);
  const renderFrame = async (t: number, nextClocks?): Promise<void> => {
    draw(t, nextClocks);
  };
  draw.velocity = true;
  draw.velocityEffects = velocityEffect.effects;
  draw.describe = (t) => {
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
  draw.tools = {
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
    resizePreview(scale) {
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
    cameraAnchors: [
      { target: "Barrel", label: "Barrel" },
      { target: "Rocks", label: "Rocks" },
      { target: "Person", label: "Person" },
    ],
    lookdev,
    targets: [],
  };
  draw.eases = EASES;
  draw.anims = anims;
  draw.adjustments = {
    prepare: (grades) =>
      Promise.all([post.adjust.prepare(grades), post.layerAdjust.prepare(grades)]),
  };
  const initCam = EDIT.cam?.length
    ? sampleTrack(0)
    : { p: camera.position, l: lookAt, fov: camera.fov };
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
  return Object.assign(draw, { renderFrame, tools: draw.tools });
}
