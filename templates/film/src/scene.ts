// @ts-nocheck
import { configure, disposeCache, prepareAssets } from "block-model-renderer";
import { unzipSync } from "fflate";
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
import { mouthCues } from "live-studio/lips";
import { findTarget } from "live-studio/targets";
import { footChecks } from "mc-actor/checks";
import { loadClips } from "mc-actor/clips";
import { makeFeet } from "mc-actor/feet";
import { slerpPose } from "mc-actor/mocap";
import { blendPose, loadRig, makePlayer, mouthAt } from "mc-actor/player";
import { talk, wearToonFace, withBlink } from "mc-actor/toon-face";
import { toonFaceAt } from "mc-actor/toon-timeline";
import { props as pack } from "mc-assets/pack";
import { makePlaced } from "mc-assets/placed";
import { readMinecraftArchives } from "mc-assets/scene-assets";
import * as THREE from "three";

import { EDIT, fromSource } from "./edit";
import { makeFloatValve } from "./float-valve";
import { setupLookdev } from "./lookdev";
import { makeMocapMoves } from "./mocap-moves";
import { blinkAt, bodyAt, moodAt, readLook, targetAt, TOON_FACES } from "./steve";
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
  configure({ THREE, assetsUrl: "vendor/bmr_assets.zip" });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const perspective = new THREE.PerspectiveCamera(60, W / H, 0.02, 100);
  const parallel = orthographicCamera(60, W / H);
  let camera = perspective;
  scene.add(perspective, parallel);

  const lookdev = setupLookdev({
    canvas,
    width: W,
    height: H,
    scene,
    camera: perspective,
    draft,
    environment: { preset: "outdoor" },
    lighting: { target: SET_TARGET, distance: 18, shadowExtent: 8 },
    profile: EDIT.demo === "float-valve" ? "explainer-clean" : "cinematic",
    toneMapping: EDIT.look?.toneMapping,
    saturation: EDIT.look?.saturation,
  });
  const { renderer, environment, post } = lookdev;
  const { composer } = post;

  let cleanupSources = null;
  let cleanupWorld = null;
  let cleanupFloatValve = null;
  let cleanupSteve = null;
  let toon = null;
  let cleanupPlaced = null;
  let cleanupFade = null;
  let cleanupTitles = null;
  let cleanupVelocity = null;
  let cleanupComposite = null;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cleanupComposite?.disposeTransitions();
    (cleanupFade as { dispose?: () => void } | null | undefined)?.dispose?.();
    cleanupTitles?.disposeTitles();
    cleanupVelocity?.disposeVelocity();
    cleanupPlaced?.dispose();
    cleanupFloatValve?.dispose();
    cleanupWorld?.dispose();
    toon?.dispose?.();
    toon = null;
    cleanupSteve?.dispose();
    if (cleanupSources) disposeCache(cleanupSources);
    lookdev.dispose();
  };

  try {
  const { jar, picked } = await readMinecraftArchives();
  const sources = await prepareAssets([pack, picked, jar], { cache: true });
  cleanupSources = sources;
  const [worldRes, floatValveRes] = await Promise.allSettled([
    buildWorld(sources),
    EDIT.demo === "float-valve" ? makeFloatValve(sources) : Promise.resolve(null),
  ]);
  if (worldRes.status === "fulfilled") cleanupWorld = worldRes.value;
  if (floatValveRes.status === "fulfilled") cleanupFloatValve = floatValveRes.value;
  if (worldRes.status === "rejected" || floatValveRes.status === "rejected") {
    throw worldRes.status === "rejected" ? worldRes.reason : floatValveRes.reason;
  }
  const world = worldRes.value;
  const floatValve = floatValveRes.value;
  scene.add(world.group, world.sky.group, world.clouds.mesh);
  const cameraGroups = { Meadow: world.group };
  if (floatValve) scene.add(floatValve.group);

  const SKIN = "assets/minecraft/textures/entity/player/wide/alex.png";
  const skinUrl = URL.createObjectURL(
    new Blob([unzipSync(jar, { filter: (f) => f.name === SKIN })[SKIN]], { type: "image/png" }),
  );
  let steve;
  try {
    steve = await makePlayer(await loadRig("rig/player.glb"), skinUrl, { glow: 0.08 });
  } finally {
    URL.revokeObjectURL(skinUrl);
  }
  cleanupSteve = steve;
  steve.g.name = "Alex";
  const missingFaces = new Set();
  const warnMissingFace = (id) => {
    if (missingFaces.has(id)) return;
    missingFaces.add(id);
    console.warn(`src/timeline/face.json › steve: custom/${id} is absent from TOON_FACES. Using the original face.`);
  };
  scene.add(steve.g);
  const placed = await makePlaced(scene, sources, EDIT, "placed");
  cleanupPlaced = placed;
  const mocap = await makeMocapMoves(EDIT.steve.moves, (refs) => loadClips(refs, steve));
  const { clips } = mocap;

  const fade = makeFade(renderer);
  cleanupFade = fade;
  const titles = makeTitles(renderer, W, H, { doc: EDIT.text });
  cleanupTitles = titles;
  const anims = ANIMS;
  await titles.ready;
  await Promise.all([
    post.adjust.prepare(SHOTS_OUT.map((s) => s.adjust)),
    post.layerAdjust.prepare((EDIT.adjustments?.items ?? []).map((it) => it.grade)),
  ]);

  const anchor = (a) => V(...a);
  const now = {};
  const feetAt = makeFeet(steve, () => EDIT.end, bodyAt, clips);
  const perform = (t) => {
    const L = EDIT.steve;
    const moves = mocap.read(L.moves);
    const feet = feetAt(moves, t);
    const B = bodyAt(moves, t, clips);
    steve.g.position.set(...B.at);
    steve.g.rotation.y = B.yaw * THREE.MathUtils.DEG2RAD;
    let pose = B.pose;
    steve.setPose(pose);
    steve.g.updateMatrixWorld(true);
    const shoulder = (sd) => ({ pivot: steve.bones[`ua${sd}`].getWorldPosition(V(0, 0, 0)) });
    const R = targetAt(L.hands, "R", t, anchor, shoulder("R")),
      Lh = targetAt(L.hands, "L", t, anchor, shoulder("L"));
    const look = targetAt(L.look, "at", t, anchor);
    const patch = [];
    for (const sd of ["L", "R"]) if (feet[sd]) patch.push([steve.legTo(sd, feet[sd]), 1]);
    if (look) patch.push([{ head: steve.headTo(look.p) }, look.w]);
    const arms = [
      [R, "R", [-0.6, -1, -0.2]],
      [Lh, "L", [0.6, -1, -0.2]],
    ]
      .filter(([h]) => h)
      .map(([h, sd, pole]) => [steve.armTo(sd, h.p, pole), h.w]);
    for (const [p, w] of patch) pose = blendPose(pose, p, w);
    for (const [p, w] of arms) pose = slerpPose(pose, { ...pose, ...p, root: pose.root }, w);
    steve.setPose(pose);
    steve.g.updateMatrixWorld(true);
    Object.assign(now, { B, R, Lh, look, feet });
  };

  const free = {
    on: false,
    previewEffects: false,
    p: V(0, 0, 0),
    l: V(0, 0, 0),
    fov: 60,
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
  cleanupVelocity = velocityEffect;
  const opticsTelemetry = {};
  const sceneObjects = [
    [world.group, "Meadow"],
    [steve.g, "Alex"],
  ];
  if (floatValve) sceneObjects.push([floatValve.group, "Float tank"], [floatValve.inlet, "Inlet valve"]);
  const focusBox = new THREE.Box3();
  const focusVec = V(0, 0, 0);
  const resolveFocusTarget = (name) => {
    const obj = findTarget({ scene, objects: sceneObjects, bones: steve.bones }, name);
    if (!obj) return null;
    obj.updateMatrixWorld(true);
    if (obj.isBone && !obj.children.length) return obj.getWorldPosition(focusVec).clone();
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
  const anchorObject = (anchor) => {
    const name =
      typeof anchor.target === "string"
        ? anchor.target
        : Array.isArray(anchor.eye)
          ? "Alex.head"
          : null;
    return name ? findTarget({ scene, objects: sceneObjects, bones: steve.bones }, name) : null;
  };
  const stableAnchorRotation = () => {
    const forward = V(0, 0, 1).applyQuaternion(steve.g.getWorldQuaternion(new THREE.Quaternion()));
    return new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.atan2(forward.x, forward.z));
  };
  const resolveCameraAnchor = (anchor) => {
    const object = anchorObject(anchor);
    if (!object) return null;
    const point = new THREE.Vector3().fromArray(anchor.offset ?? anchor.eye ?? [0, 0, 0]);
    if (anchor.space === "local") return object.localToWorld(point);
    if (anchor.space === "view") point.applyQuaternion(stableAnchorRotation());
    return point.add(object.getWorldPosition(new THREE.Vector3()));
  };
  const moveCameraAnchor = (anchor, point) => {
    const object = anchorObject(anchor);
    if (!object) return null;
    const offset = new THREE.Vector3().fromArray(point);
    if (anchor.space === "local") object.worldToLocal(offset);
    else {
      offset.sub(object.getWorldPosition(new THREE.Vector3()));
      if (anchor.space === "view") offset.applyQuaternion(stableAnchorRotation().invert());
    }
    const field = Array.isArray(anchor.eye) && !anchor.target ? "eye" : "offset";
    return { ...anchor, [field]: offset.toArray(), fallback: point };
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
  const poseScene = (t) => {
    perform(t);
    placed.draw(t);
    scene.updateMatrixWorld();
  };
  const hasAnchors = () => EDIT.cam.some((key) => !Array.isArray(key.p) || !Array.isArray(key.l));
  const riggedTrack = (world, time, i, worldAtCamera) => {
    const rig = SHOTS_OUT[i]?.camera;
    const cam = sampleTrack(time, rig, SHOTS_OUT[i]?.optics);
    const bounds = [SHOTS_OUT[i]?.t ?? 0, SHOTS_OUT[i + 1]?.t ?? DURATION];
    const clock =
      worldAtCamera ?? (SHOTS_OUT[i]?.cameraClock === "output" ? () => world : (next) => next);
    const movingAnchor = (rig?.lead || rig?.bank || rig?.look === "tangent") && hasAnchors();
    try {
      applyCameraRig(cam, time, bounds, rig, (at) => {
        if (movingAnchor) poseScene(clock(at));
        return sampleTrack(at, rig);
      });
    } finally {
      if (movingAnchor) poseScene(world);
    }
    return cam;
  };
  const sampleCameraFrames = (times, sample) => {
    if (!hasAnchors()) return times.map((time) => sample(time));
    try {
      return times.map((time) => {
        poseScene(time.world);
        return sample(time);
      });
    } finally {
      poseScene(worldTime);
    }
  };
  const sampleCameraTrack = (times) =>
    sampleCameraFrames(
      times,
      ({ world, camera }) =>
        sampleTrack(camera, SHOTS_OUT[Math.max(0, shotAt(world))]?.camera).sample,
    );
  const sampleCameraPath = (times) =>
    sampleCameraFrames(times, ({ world, camera, worldAtCamera }) => {
      const cam = riggedTrack(world, camera, Math.max(0, shotAt(world)), worldAtCamera);
      animate(cam, camera, SHOTS_OUT, DURATION, anims);
      return { p: cam.p, l: cam.l, fov: cam.fov, base: cam.base };
    });
  const frame = (t, view) => {
    const scouting = free.on && !free.previewEffects;
    const activeView = view === undefined || view === shotAt(t);
    worldTime = t;
    poseScene(t);
    floatValve?.draw(t);
    const trackTime = clocks?.camera ?? t;
    const cameraTime =
      view === undefined ? trackTime : viewTime(SHOTS_OUT, DURATION, view, trackTime);
    const shot = Math.max(0, view ?? shotAt(t));
    const shotEntry = SHOTS_OUT[shot];
    const rig = shotEntry?.camera;
    const cam = riggedTrack(t, cameraTime, shot, activeView ? clocks?.worldAtCamera : undefined);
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

    const mood = moodAt(EDIT.steve.face, t);
    const mouth = mouthAt(mouthCues(EDIT, "steve"), t);
    const blink = blinkAt(t, 0);
    const look = readLook(EDIT.steve.read, t);
    const expression = toonFaceAt(EDIT.face?.steve, t, TOON_FACES, warnMissingFace);
    if (expression) {
      if (look) for (const eye of Object.values(expression.eyes)) eye.look = [...look];
      const face = withBlink(talk(expression, mouth), blink);
      if (toon) toon.set(face);
      else toon = wearToonFace(steve, { face, glow: 0.08 });
    } else {
      if (toon) {
        toon.dispose();
        toon = null;
        steve.setFace("game");
      }
      steve.face(mood, mouth, blink, look ?? [0, -0.15]);
    }
    now.mood = mood;

    lookdev.updateLighting(EDIT.lights, t, EDIT.light);
    world.draw(t, camera);
    lookdev.syncLook(EDIT.look);
    const adjAt = clocks?.adjustments ?? clocks?.layers ?? t;
    const adjVisible = clocks?.adjustmentsVisible ?? clocks?.layersVisible ?? true;
    const activeLayerLook = adjVisible
      ? [...activeAdjustments(EDIT.adjustments, adjAt, clocks?.adjustmentTime)]
          .reverse()
          .find((it) => it.grade?.enabled !== false && it.grade?.look)?.grade?.look
      : undefined;
    const opticsSource = freeActive
      ? {
          fstop: free.fstop ?? 0,
          focus: free.focus,
          handheld: freeFeel.handheld,
        }
      : cam;
    const { effectiveFstop, focusM, fallbackFocus, renderedMm } = syncOptics(
      opticsSource,
      shot,
      shotEntry,
      activeLayerLook,
      freeActive ? false : scouting,
    );
    Object.assign(now, { optics: opticsTelemetry });
    // Clear before pictureVisible guard so timeline gaps stay pure (0,0,0) black under post.render({ clear: false }).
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
  cleanupComposite = composite;
  const draw = Object.assign((t, nextClocks) => {
    clocks = nextClocks;
    editTime = clocks?.camera ?? t;
    composite(t);
  }, composite);
  const renderFrame = async (t: number, nextClocks?): Promise<void> => {
    const pending = mocap.prepare(EDIT.steve.moves);
    if (pending) await pending;
    draw(t, nextClocks);
  };
  draw.velocity = true;
  draw.velocityEffects = velocityEffect.effects;
  draw.describe = (t) => {
    const idx = Math.max(0, shotAt(t)),
      s = SHOTS_OUT[idx],
      shotLabel = [s?.size, s?.what ?? s?.name].filter(Boolean).join(" · "),
      m = now.B?.act ?? mocap.read(EDIT.steve.moves)[0],
      lensFov = now.cam?.fov ?? 60,
      lensMm = Math.round(mmOf(lensFov, W / H)),
      opt = now.optics,
      rawTarget = opt?.focusTarget?.trim() ?? "",
      numericTarget = /^\d+(?:\.\d+)?m$/.test(rawTarget),
      focusText =
        rawTarget && !numericTarget
          ? `focus ${rawTarget}${opt?.focusM != null ? ` (${opt.focusM}m)` : ""}`
          : opt?.focusM != null
            ? `focus ${opt.focusM}m`
            : rawTarget
              ? `focus ${rawTarget}`
              : null,
      opticsParts = [
        opt?.fstop ? `f/${opt.fstop}` : "deep focus",
        focusText,
        opt?.handheld ? `handheld ${opt.handheld}` : null,
        opt?.impulse ? `impulse ${opt.impulse}` : null,
      ].filter(Boolean),
      lookLine = opt?.look ? `look ${opt.look} (film-stage/looks.ts)` : null;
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
          {
            text: `lens ${lensMm}mm (FOV ${Math.round(lensFov)}°) · ${opticsParts.join(" · ")}`,
          },
          ...(lookLine ? [{ text: lookLine }] : []),
        ],
      },
      {
        head: "STEVE",
        lines: [
          {
            text: `${m.do ?? ""} · ${m.clip ? `mocap ${m.clip} (mc-actor/clips.ts)` : `pose ${m.pose} (src/steve.ts)`}`,
            fresh: t - m.t < 1 && t >= m.t,
          },
          {
            text: `feet planted (mc-actor/feet.ts) · face ${EDIT.face?.steve?.findLast((key) => key.t <= t)?.face ?? EDIT.steve.face.filter((f) => f.t <= t).at(-1)?.mood ?? "neutral"}`,
          },
          {
            text: `mouth ${mouthCues(EDIT, "steve").findLast(([s]) => s <= t)?.[1] ?? 'X (no lip sync: takes with "by": "steve", bun run voice:lips)'} (src/timeline/mouth.json)`,
          },
        ],
      },
      {
        head: "IN FRAME / STACK",
        lines: [
          {
            text: `three.js r${THREE.REVISION} · block-model-renderer (room, mc-assets props) · MCprep player.glb (CC-BY) · film-stage/post (N8AO · tone map ${post.config.toneMapping} · TPDF dither)`,
          },
        ],
      },
      {
        head: "EDIT HERE",
        lines: [
          {
            text: "src/lookdev.ts · src/timeline/steve.json · cam.json · lights.json · src/edit.json light/look · src/world.ts",
          },
        ],
      },
    ];
  };
  draw.tools = {
    titles,
    clips,
    scene,
    get camera() {
      return camera;
    },
    free,
    head,
    look: lookAt,
    rig: steve.rig,
    bones: steve.bones,
    toonFaces: { steve: Object.keys(TOON_FACES) },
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
      { target: "Alex.head", label: "Head" },
      { target: "Alex.body", label: "Body" },
      { target: "Alex", label: "Root" },
    ],
    placed,
    environment,
    lookdev,
    post,
    targets: [
      {
        id: "steve",
        title: "Alex",
        objects: [steve.g],
        rows: [{ edit: "steve", path: [] }],
        transform: {
          row: { edit: "steve", path: ["moves"] },
          axes: { translate: [true, true, true], rotate: [false, true, false] },
          read: (key) => ({ at: key.at, rot: [0, key.yaw, 0], scale: 1 }),
          write: (key, value) => {
            key.at = value.at;
            key.yaw = value.rot[1];
          },
        },
      },
    ],
  };
  draw.eases = EASES;
  draw.keyEases = [{ edit: "steve", path: ["moves"], names: Object.keys(EASES) }];
  draw.anims = anims;
  draw.adjustments = {
    prepare: (grades) => Promise.all([post.adjust.prepare(grades), post.layerAdjust.prepare(grades)]),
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
  draw.checks = footChecks({ perform, steve, now });
  return Object.assign(draw, { renderFrame, tools: draw.tools, dispose });
  } catch (err) {
    dispose();
    throw err;
  }
}
