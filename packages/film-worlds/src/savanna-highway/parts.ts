import { loadSurface } from "film-stage/assets";
import { computeDirectionalShadowBias } from "film-stage/lights";
import { axisSteps, bleedLeaves, plantSpecies, sowGrassField, type Species, type Spot } from "film-stage/nature";
import { danceOutroActs, danceOutroCues, danceOutroFace } from "real-actor/dance-outro";
import { setFace } from "real-actor/face";
import { setFurPixelScale } from "real-actor/fur";
import { poseKudu, type KuduActor } from "real-actor/kudu";
import { castPerson, motionLibrary, perform, type ActSpec, type Cue } from "real-actor/perform";
import { poseCanine } from "real-actor/quadruped";
import * as THREE from "three";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";

import type { WorldPart } from "../types";
import { asset, MIXAMO } from "./assets";
import { BUILDER_MODEL, loadShovel, OUTRO, shovelGrip } from "./builder";
import { castCougar, castCoyote, castElkBand, castMuleDeer, fitDeer, lionGaits, poseCougar, type Animals } from "./cast";
import { crashBurst, stageCrash } from "./crash";
import {
  buildLand,
  canopyShade,
  createGrasses,
  createValleyGround,
  dressRock,
  freshEarth,
  growChaparral,
  growToyon,
  growValleyOak,
  loadBark,
  loadOakWoods,
  loadRock,
  OAK_KINDS,
  placeUnderpassRocks,
} from "./land";
import { BRIDGE, CULVERT, EAST_FUNNEL, TUNNEL_Z, WIDE } from "./layout";
import {
  agouraRibbon,
  buildCrossing,
  buildCulvert,
  buildWide,
  crossingSignBoard,
  deerSignMaterial,
  dress,
  fenceMaterials,
  fenceRun,
  freewayDeck,
  galvanizedSteel,
  guardRails,
  loadMeadow,
  medianBarrier,
  moneySignMaterial,
  placeDeerSign,
  roofGhost,
  signPostSteel,
  SURFACES,
} from "./road";
import { createTube } from "./roof";
import { buildSky } from "./sky";
import {
  buck,
  CRASH,
  DECK_HERD,
  deerPoser,
  dustPuff,
  ELK,
  hindReach,
  KICK,
  label,
  LONE_LION,
  MOODS,
  overlay,
  poseThrownDeer,
  rainField,
  REAR,
  rearingPose,
  rect,
  signTipAt,
  STAND_UP,
  underpassLights,
} from "./story";
import { buildTraffic, driverKit, farMaterial, GLASS, lampKit, loadModel, MODELS } from "./traffic";
import type { Moment } from "./motion";
import { MOOD_AZIMUTH, type MoodName } from "./world";

type Update = (t: number, camera?: THREE.Camera) => void;

const animated = <T extends THREE.Object3D>(o: T, update: Update) => {
  update(0);
  o.userData.update = update;
  return o;
};

function stand(o: THREE.Object3D, name: string, keepX = false) {
  o.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(o);
  const c = box.getCenter(new THREE.Vector3());
  const hold = new THREE.Group();
  hold.name = name;
  o.position.x -= keepX ? 0 : c.x;
  o.position.y -= box.min.y;
  o.position.z -= c.z;
  hold.add(o);
  if (o.userData.update) hold.userData.update = o.userData.update;
  return hold;
}

const group = (name: string, ...children: THREE.Object3D[]) => {
  const g = new THREE.Group();
  g.name = name;
  g.add(...children);
  return g;
};

const pick = (root: THREE.Object3D, name: string) => {
  const found = root.getObjectByName(name);
  if (!found) throw new Error(`savanna-highway: no "${name}" in ${root.name}`);
  found.removeFromParent();
  return found;
};


const shared = () => ({
  uTime: { value: 0 },
  uWind: { value: 0.8 },
  uDrought: { value: 0 },
  uShadowCentre: { value: new THREE.Vector3() },
  uShadowReach: { value: 30 },
});

async function terrain(name: string, x: [number, number], z: [number, number], road: boolean, dug = 0) {
  const steps = ([a, b]: [number, number]) => axisSteps(a, b, [[a, b]], 0.5, 0.05);
  const ground = await createValleyGround({ xs: steps(x), zs: steps(z), road, near: () => 0 });
  ground.mesh.receiveShadow = true;
  if (dug) freshEarth(ground.material).value = dug;
  ground.setShadowBounds((x[0] + x[1]) / 2, (z[0] + z[1]) / 2, 30);
  return stand(ground.mesh, name, true);
}

function patch(half: number, count: number, size: [number, number], lod = 0): Spot[] {
  return Array.from({ length: count }, (_, i) => {
    const r = (k: number) => (Math.sin((i + 1) * k) * 43758.5453) % 1;
    return { x: r(12.9898) * half, y: 0, z: r(78.233) * half, turn: Math.abs(r(37.719)) * 6.283, size: size[0] + (size[1] - size[0]) * Math.abs(r(4.1414)), lod, lean: 0.12 };
  });
}

async function grass(which: ("tall" | "low")[], name: string) {
  const u = shared();
  const fields = createGrasses(u);
  const sown = which.map((k) => sowGrassField(fields[k], patch(2.5, k === "tall" ? 90 : 160, [0.75, 1.3]), k === "tall" ? "Wild oats" : "Short dry grass"));
  const g = group(name, ...sown);
  return animated(g, (t) => {
    u.uTime.value = t;
    for (const k of which) fields[k].update(t);
  });
}

function planted(species: Species, name: string, size: number, sink = 0.25, lod = 0, lean = 0) {
  const g = plantSpecies(species, [{ x: 0, y: -sink, z: 0, turn: 0.6, size, lod, lean }], name);
  bleedLeaves(g, { preserveMips: true, materialPattern: /-leaf$/ });
  return g;
}

async function crown(grow: typeof growValleyOak, i: number, name: string, size: number, sink: number, lean = 0) {
  const u = shared();
  const species = grow(i, await loadBark(), u);
  return animated(group(name, planted(species, name, size, sink, 0, lean)), (t) => {
    u.uTime.value = t;
    species.update(t, 0.6);
  });
}

async function scannedOak(kind: number, name: string) {
  const woods = await loadOakWoods();
  return group(name, planted(woods.species[kind]!, name, 1, 0.3));
}

async function farGrove() {
  const u = shared();
  u.uShadowReach.value = 0.01;
  const bark = await loadBark();
  const oaks = [0, 1, 2, 3].map((i) => growValleyOak(i, bark, u));
  const spots = patch(16, 9, [0.75, 1.1], 2);
  const trees = oaks.map((sp, i) => plantSpecies(sp, spots.filter((_, k) => k % 4 === i), `Oaks ${i + 1}`, { cast: () => false }));
  const g = group("Far oak grove", ...trees);
  bleedLeaves(g, { preserveMips: true, materialPattern: /-leaf$/ });
  const shade = canopyShade(spots.map((s) => ({ ...s, height: 7 * s.size, reach: 6 * s.size })), u, () => 0);
  shade.setSun(MOOD_AZIMUTH.gold, MOODS.gold.el);
  g.add(shade.mesh);
  return animated(g, (t) => {
    u.uTime.value = t;
    for (const sp of oaks) sp.update(t, 0.6);
  });
}

function treeShade() {
  const u = shared();
  u.uShadowCentre.value.set(1e4, 0, 1e4);
  const shade = canopyShade([{ x: 0, y: 0, z: 0, height: 7, reach: 6 }], u, () => 0);
  shade.setSun(MOOD_AZIMUTH.gold, MOODS.gold.el);
  return group("Canopy shade", shade.mesh);
}

async function rock(kind: number, size: number, sunk: number, name: string) {
  const { scene } = await loadRock(kind);
  const box = new THREE.Box3().setFromObject(scene);
  const scale = size / Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  scene.scale.setScalar(scale);
  scene.position.y = -(box.min.y + sunk * (box.max.y - box.min.y)) * scale;
  const tube = createTube();
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    dressRock(o.material as THREE.Material, tube);
  });
  return group(name, scene);
}

async function deckPlanting() {
  const land = await buildLand(createTube(), { solidLeaves: true });
  land.setSun(MOOD_AZIMUTH.gold, MOODS.gold.el);
  land.focus((BRIDGE.west + BRIDGE.east) / 2, BRIDGE.z, 70);
  land.deck.removeFromParent();
  return animated(land.deck, (t) => land.update(t));
}


function sample(material: THREE.Material, name: string) {
  const geometry = new THREE.BoxGeometry(2, 2, 0.2);
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 2);
  const m = new THREE.Mesh(geometry, material);
  m.name = name;
  m.position.y = 1;
  m.castShadow = m.receiveShadow = true;
  return group(name, m);
}

const scan = async (folder: string, name: string) => sample(await loadSurface(asset(`textures/${folder}`), { breakTiling: true }), name);


async function sky(renderer: THREE.WebGLRenderer, mood: MoodName) {
  const built = await buildSky(renderer);
  const m = MOODS[mood];
  const frame = new THREE.Scene();
  built.set(frame, { name: m.skyName, sunAzimuth: MOOD_AZIMUTH[mood], gain: m.gain, tint: m.tint, haze: m.haze, hazeAmount: m.hazeAmount, env: m.env });
  built.dome.userData.environment = { map: frame.environment, rotation: frame.environmentRotation.clone(), intensity: frame.environmentIntensity, exposure: m.exposure };
  return built.dome;
}

const SUN_REACH = 30;

function moodLight(mood: MoodName, name: string) {
  const m = MOODS[mood];
  const at = (azimuth: number, elevation: number) => new THREE.Vector3().setFromSphericalCoords(18, THREE.MathUtils.degToRad(90 - elevation), THREE.MathUtils.degToRad(azimuth));
  const key = new THREE.DirectionalLight(m.key, m.power);
  key.position.copy(at(MOOD_AZIMUTH[mood], m.el)).setLength(SUN_REACH * 2.5);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.radius = m.soft;
  Object.assign(key.shadow.camera, { left: -SUN_REACH, right: SUN_REACH, top: SUN_REACH, bottom: -SUN_REACH, near: 0.5, far: SUN_REACH * 5 });
  Object.assign(key.shadow, computeDirectionalShadowBias(SUN_REACH, 4096, 0.5, SUN_REACH * 5));
  const fill = new THREE.DirectionalLight(m.ground, m.uplift);
  fill.position.copy(at(MOOD_AZIMUTH[mood] + 180, -40));
  const hemi = new THREE.HemisphereLight(m.sky, m.ground, m.bounce);
  const g = group(name, key, key.target, fill, fill.target, hemi);
  g.userData.spec = { ...m, azimuth: MOOD_AZIMUTH[mood] };
  return g;
}

function ledLights() {
  RectAreaLightUniformsLib.init();
  const wide = buildWide(new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial());
  const lights = underpassLights(1, wide).map((p) => {
    const l = new THREE.RectAreaLight(p.color, p.intensity, p.width, p.height);
    l.name = p.name;
    l.position.set(p.at[0], p.at[1] - WIDE.floor, p.at[2] - WIDE.z);
    l.lookAt(p.target[0], p.target[1] - WIDE.floor, p.target[2] - WIDE.z);
    return l;
  });
  return group("Underpass LED lights", ...lights);
}


const HALF = 12;
const along: [number, number] = [-HALF, HALF];

async function culvert() {
  const tube = createTube();
  const [barrel, faces] = await Promise.all([SURFACES.barrelConcrete(), SURFACES.culvertFaces()]);
  return buildCulvert(dress.barrel(barrel, tube), dress.culvertFaces(faces));
}

async function underpass(uses: { barrel?: boolean; walls?: boolean; faces?: boolean }) {
  const tube = createTube();
  const blank = () => new THREE.MeshStandardMaterial();
  const [barrel, walls, faces] = await Promise.all([uses.barrel ? SURFACES.barrelConcrete() : blank(), uses.walls ? SURFACES.wideWalls() : blank(), uses.faces ? SURFACES.concrete() : blank()]);
  if (uses.barrel) dress.barrel(barrel, tube);
  if (uses.walls) dress.underpassWalls(walls, tube);
  if (uses.faces) dress.jersey(faces);
  return buildWide(barrel, walls, faces);
}

async function underpassPiece(name: string, uses: Parameters<typeof underpass>[0]) {
  const wide = await underpass(uses);
  wide.group.position.set(0, 0, 0);
  return stand(pick(wide.group, name), name);
}

async function crossing(uses: { concrete?: boolean; panels?: boolean; dark?: boolean; soil?: boolean }) {
  const blank = () => new THREE.MeshStandardMaterial();
  const [concrete, panels, dark, soil, meadow] = await Promise.all([
    uses.concrete ? SURFACES.bridgeConcrete() : blank(),
    uses.panels ? SURFACES.panels() : blank(),
    uses.dark ? SURFACES.darkConcrete() : blank(),
    uses.soil ? SURFACES.deckSoil() : blank(),
    uses.soil ? loadMeadow() : new THREE.Texture(),
  ]);
  if (uses.concrete) dress.crossing(concrete);
  if (uses.panels) dress.panels(panels);
  if (uses.dark) dress.girders(dark);
  const built = buildCrossing(concrete, panels, dark, galvanizedSteel(), soil, meadow);
  built.extend(1);
  return built;
}

const EVERY_CROSSING = { concrete: true, panels: true, dark: true, soil: true };

async function bridgePiece(name: string, uses: Parameters<typeof crossing>[0]) {
  const built = await crossing(uses);
  return stand(pick(group("crossing", built.group, built.base), name), name);
}

function fence(name: string, extra: { a: [number, number]; b: [number, number]; d: number }[]) {
  const { wire, steel } = fenceMaterials();
  const run = fenceRun(wire, steel, () => -1, name, extra, 0.35);
  run.set(1e5);
  return run.group;
}


const CAR_PAINTS = ["#7a1010", "#e9e9e6", "#c9a227", "#1c2f57", "#5d6166", "#ffffff"];

async function carBody(model: number) {
  const loaded = await loadModel(MODELS[model]!);
  const paint = new THREE.Color(CAR_PAINTS[model]!);
  const meshes = loaded.near.map((part) => {
    const mesh = new THREE.InstancedMesh(part.geometry, part.material, 1);
    mesh.setMatrixAt(0, new THREE.Matrix4());
    if (part.paint) mesh.setColorAt(0, paint);
    mesh.castShadow = part.material !== GLASS;
    mesh.receiveShadow = true;
    return mesh;
  });
  return { loaded, group: group("Car", ...meshes) };
}

function carLamps(length: number, which: ("head" | "glare" | "pool" | "tail")[]) {
  const k = lampKit();
  k.lampMat.color.multiplyScalar(14);
  k.tailMat.color.multiplyScalar(5);
  k.glareMat.color.multiplyScalar(1.6);
  k.poolMat.color.multiplyScalar(0.55);
  const nose = length / 2 - 0.15;
  const of = { head: [k.lampGeo, k.lampMat, nose, "Headlamps"], glare: [k.glareGeo, k.glareMat, nose, "Headlamp glare"], pool: [k.poolGeo, k.poolMat, nose, "Headlamp pools"], tail: [k.tailGeo, k.tailMat, -(length / 2 - 0.08), "Tail lamps"] } as const;
  return which.map((w) => {
    const [geometry, material, z, name] = of[w];
    const mesh = new THREE.InstancedMesh(geometry, material, 1);
    mesh.name = name;
    mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, z));
    return mesh;
  });
}

async function car(model: number, name: string, lit: Parameters<typeof carLamps>[1] = []) {
  const { group: body } = await carBody(model);
  if (lit.length) body.add(...carLamps(MODELS[model]!.length, lit));
  body.name = name;
  return body;
}

async function distantCar() {
  const loaded = await loadModel(MODELS[0]!);
  const mesh = new THREE.InstancedMesh(loaded.far, farMaterial(), 1);
  mesh.setMatrixAt(0, new THREE.Matrix4());
  mesh.setColorAt(0, new THREE.Color(CAR_PAINTS[0]!));
  return group("Distant car", mesh);
}

function driver() {
  const { geometry, material } = driverKit();
  return stand(new THREE.Mesh(geometry, material), "Driver");
}

async function trafficFlow(crash: boolean) {
  const traffic = await buildTraffic();
  const wreck = crash ? stageCrash(traffic, CRASH) : undefined;
  const flow = group(crash ? "Car crash" : "Traffic", traffic.group, ...(wreck ? [wreck.group] : []));
  flow.position.z = -CRASH.meet.z;
  const eye = new THREE.PerspectiveCamera();
  eye.position.set(20, 6, 0);
  return animated(group(flow.name, flow), (t, camera) => {
    if (camera) eye.copy(camera as THREE.PerspectiveCamera);
    const seen = eye.clone();
    seen.position.z += CRASH.meet.z;
    seen.updateMatrixWorld();
    const at = crash ? CRASH.from + t : t;
    traffic.update(at, seen);
    wreck?.update(at, seen);
  });
}


const still = (x = 0, z = 0, yaw = 0, speed = 0, cycles = 0): Moment => ({ x, z, yaw, speed, cycles, walked: 0, turning: 0 });
const flat = () => 0;
const ahead = new THREE.Vector3();

async function deer(renderer: THREE.WebGLRenderer, count: number) {
  setFurPixelScale(renderer.getDrawingBufferSize(new THREE.Vector2()).y);
  const herd = await castMuleDeer(count);
  const [deerWalk, deerTrot, deerRun] = fitDeer(herd, []);
  const gaits = { deerWalk, deerTrot, deerRun } as Animals["gaits"];
  return { herd, gaits, pose: deerPoser(gaits, flat) };
}

async function oneDeer(renderer: THREE.WebGLRenderer, name: string, move: (rig: KuduActor, t: number, d: Awaited<ReturnType<typeof deer>>) => void) {
  const d = await deer(renderer, 1);
  const rig = d.herd[0]!;
  return animated(group(name, rig.root), (t) => move(rig, t, d));
}

async function herdOfDeer(renderer: THREE.WebGLRenderer) {
  const d = await deer(renderer, DECK_HERD.length);
  return animated(group("Deer herd", ...d.herd.map((a) => a.root)), (t) =>
    d.herd.forEach((rig, i) => d.pose(rig, still(DECK_HERD[i]!.dx, DECK_HERD[i]!.dz, i * 1.9), t, i % 3 ? 1 : 0, {}, i * 1.3)),
  );
}

async function elk(renderer: THREE.WebGLRenderer, count: number, only?: number) {
  setFurPixelScale(renderer.getDrawingBufferSize(new THREE.Vector2()).y);
  const band = await castElkBand(count);
  fitDeer([], band);
  const spots = ELK.slice(0, count);
  const cx = spots.reduce((s, [x]) => s + x, 0) / spots.length;
  const cz = spots.reduce((s, [, z]) => s + z, 0) / spots.length;
  const shown = only === undefined ? band : [band[only]!];
  return animated(group("Elk", ...shown.map((a) => a.root)), (t) =>
    shown.forEach((rig, i) => {
      const [x, z, yaw] = only === undefined ? spots[i]! : [cx, cz, 0.6];
      poseKudu(rig, { at: [x - cx, -0.02, z - cz], yaw, clips: [["Stand_Eating_01", t + i * 2.9, only === undefined ? 1 : 0], ["Stand_Breathing_01", t + i * 2.9, only === undefined ? 0 : 1]], earScale: 1 });
    }),
  );
}

async function cougar(renderer: THREE.WebGLRenderer, rearing: boolean) {
  setFurPixelScale(renderer.getDrawingBufferSize(new THREE.Vector2()).y);
  const lion = await castCougar(0);
  const hind = hindReach(lion);
  const name = rearing ? "Mountain lion rearing" : "Mountain lion";
  return animated(group(name, lion.root), (t) => {
    const clips: Parameters<typeof poseCougar>[1]["clips"] = [["Idle_Breathe", t, 1]];
    if (!rearing) poseCougar(lion, { at: [0, 0, 0], yaw: 0, clips, neck: [0.1, 0.1 * Math.sin(t * 0.7)], ears: 0.5 });
    else {
      const pose = rearingPose({ m: still(0.3, 0, -Math.PI / 2), t: REAR.up + t, rear: 1, hind, ground: 0, wire: { x: 0, y: 0 }, clips });
      const beside = lion.root.parent!;
      beside.updateWorldMatrix(true, false);
      for (const paw of [pose.paws!.L!, pose.paws!.R!]) beside.localToWorld(paw[0]);
      poseCougar(lion, pose);
    }
  });
}

async function runningCougar(renderer: THREE.WebGLRenderer) {
  setFurPixelScale(renderer.getDrawingBufferSize(new THREE.Vector2()).y);
  const lion = await castCougar(0);
  const gaits = lionGaits(lion);
  return animated(group("Mountain lion running", lion.root), (t) =>
    poseCougar(lion, { at: [0, 0, 0], yaw: 0, clips: [["Run_Gallop", t % gaits.lionRun.seconds, 1]] }),
  );
}

async function coyote(renderer: THREE.WebGLRenderer) {
  setFurPixelScale(renderer.getDrawingBufferSize(new THREE.Vector2()).y);
  const dog = await castCoyote();
  return animated(group("Coyote", dog.root), (t) => poseCanine(dog, { at: [0, 0, 0], yaw: 0, walked: 0, settled: 1, breath: t * 1.4, ears: 0.6, tail: [0.12 * Math.sin(t * 2.1), -0.2] }));
}


const UAL = asset("motion/ual1/AnimationLibrary_Godot_Standard.gltf");
type Acts = Record<string, ActSpec>;

async function builder(name: string, acts: () => Promise<Acts>, cues: Cue[], clock: (t: number) => number = (t) => t, dressUp?: (person: THREE.Object3D, show: (t: number) => void) => (t: number) => void) {
  const [person, loaded] = await Promise.all([castPerson(BUILDER_MODEL), acts()]);
  const act = perform(person, loaded, cues, { groundAt: flat, seed: 3, natural: false });
  const g = group(name, person);
  const show = (t: number) => act.at(clock(t));
  return animated(g, dressUp ? dressUp(person, show) : show);
}

const cue = (act: string): Cue[] => [{ t: -1, at: [0, 0], act, yaw: 0 }];

async function builderDigging() {
  const shovel = await loadShovel();
  const g = await builder(
    "Builder digging",
    async () => ({ dig: { motion: await motionLibrary(`${MIXAMO}Digging_Hole_With_Shovel_c9c6cd3e.fbx`) } }),
    cue("dig"),
    (t) => t,
    (person, show) => {
      const grip = shovelGrip(person, shovel);
      return (t) => {
        show(t);
        grip(1);
      };
    },
  );
  g.add(shovel);
  return g;
}

async function builderDancing() {
  const offset = new THREE.Group();
  const g = await builder(
    "Builder dancing",
    () => danceOutroActs(),
    danceOutroCues({ ...OUTRO, at: [0, 0], yaw: 0 }),
    (t) => OUTRO.relief + (t % (OUTRO.end - OUTRO.relief)),
    (person, show) => (t) => {
      show(t);
      setFace(person, danceOutroFace(OUTRO, OUTRO.relief + (t % (OUTRO.end - OUTRO.relief))));
    },
  );
  offset.name = g.name;
  offset.add(g);
  offset.userData.update = g.userData.update;
  return offset;
}


function puff() {
  const e = dustPuff([0, 0.15, 0], Array.from({ length: 30 }, (_, i) => i * 1.2), 61, 0.9, 50);
  return animated(group("Dust puff", e.mesh), (t, camera) => camera && e.update(t, camera));
}

function sparks() {
  const bursts = [0, 2, 4].flatMap((t) => crashBurst([0, 0.6, 0], t));
  return animated(group("Crash debris", ...bursts.map((e) => e.mesh)), (t, camera) => camera && bursts.forEach((e) => e.update(t, camera)));
}

function rain(which: keyof typeof rainField) {
  const field = which === "overhead" ? rainField.overhead([0, 6, 0]) : rainField[which]([0, 0, 0]);
  field.setIntensity(1);
  return animated(group(`Rain ${which}`, field.mesh), (t, camera) => camera && field.update(t, camera));
}

function roofGlow() {
  const ghost = roofGhost();
  ghost.scale.set(2 * (CULVERT.wide + 20), 1, WIDE.wide);
  return stand(ghost, "Underpass roof cut-away");
}

function marker(name: string, points: THREE.Vector3[], width: number) {
  const o = overlay(points, width, 0, 0.3, 1);
  o.line.show(1);
  return stand(o.line.group, name);
}


const part = (area: string, label_: string, load: WorldPart["load"]): WorldPart => ({ area, label: label_, load });

export const PARTS: Record<string, WorldPart> = {
  "hills-terrain": part("land", "Hills terrain, untouched savanna ground with its sand and dry-grass layers", () => terrain("Hills terrain", [-190, -30], [-60, 100], false)),
  "valley-ground": part("land", "Flat valley ground: sand soil and withered grass, bare grazed patches", () => terrain("Valley ground", [30, 60], [80, 110], false)),
  "underpass-cut-terrain": part("land", "Freshly dug earth cut, trench, ramp down to the tunnel", () => terrain("Underpass cut terrain", [-66, 66], [TUNNEL_Z - 36, TUNNEL_Z + 36], true, 2)),
  "crossing-embankment": part("land", "Earth fill embankment, approach ramp of the wildlife bridge", () => terrain("Crossing embankment", [-130, -26], [BRIDGE.z - 60, BRIDGE.z + 60], true)),
  "wild-oats": part("land", "Wild oats, tall dry golden grass tufts, meadow", () => grass(["tall"], "Wild oats")),
  "short-dry-grass": part("land", "Short dry grass tufts", () => grass(["low"], "Short dry grass")),
  "dry-meadow": part("land", "Dry meadow patch, tall and short grass together", () => grass(["tall", "low"], "Dry meadow")),
  "valley-oak": part("land", "Valley oak tree, broad crown", () => crown(growValleyOak, 0, "Valley oak", 1, 0.25)),
  "valley-oak-low": part("land", "Low valley oak tree", () => crown(growValleyOak, 1, "Low valley oak", 1, 0.25)),
  "valley-oak-tall": part("land", "Tall old valley oak tree", () => crown(growValleyOak, 2, "Tall valley oak", 1, 0.25)),
  "valley-oak-young": part("land", "Young valley oak tree, sapling", () => crown(growValleyOak, 3, "Young valley oak", 1, 0.25)),
  "chaparral-bush": part("land", "Chaparral shrub, grey-olive bush", () => crown(growChaparral, 0, "Chaparral bush", 0.35, 0.98, 0.2)),
  "sage-bush": part("land", "Sage bush, sagebrush, shrub", () => crown(growChaparral, 1, "Sage bush", 0.35, 0.98, 0.2)),
  "chamise-bush": part("land", "Chamise shrub, tall chaparral", () => crown(growChaparral, 2, "Chamise bush", 0.35, 0.98, 0.2)),
  "scrub-oak": part("land", "Scrub oak shrub", () => crown(growChaparral, 3, "Scrub oak", 0.35, 0.98, 0.2)),
  "toyon-shrub": part("land", "Toyon shrub, deep glossy green bush", () => crown(growToyon, 0, "Toyon", 0.35, 0.84, 0.2)),
  "coffeeberry-shrub": part("land", "Coffeeberry shrub", () => crown(growToyon, 1, "Coffeeberry", 0.35, 0.84, 0.2)),
  "far-oak-grove": part("land", "Far oaks, distant tree grove with soft ground shade for hills", () => farGrove()),
  "tree-shade": part("land", "Tree canopy shade decal, soft shadow on the ground", async () => treeShade()),
  "live-oak-large": part("land", `Scanned oak tree, large (${OAK_KINDS[0]![0]})`, () => scannedOak(0, "Live oak large")),
  "live-oak-broad": part("land", "Scanned oak tree, broad", () => scannedOak(1, "Live oak broad")),
  "live-oak-medium": part("land", "Scanned oak tree, medium", () => scannedOak(2, "Live oak medium")),
  "live-oak-slender": part("land", "Scanned oak tree, slender", () => scannedOak(3, "Live oak slender")),
  "live-oak-round": part("land", "Scanned oak tree, round crown", () => scannedOak(4, "Live oak round")),
  "live-oak-deep-green": part("land", "Scanned oak tree, deeper green", () => scannedOak(5, "Live oak deep green")),
  "tall-shrub": part("land", "Scanned tall bush, big shrub", () => scannedOak(6, "Tall shrub")),
  boulder: part("land", "Granite boulder, rock", () => rock(0, 1.4, 0.15, "Boulder")),
  "weathered-boulder": part("land", "Weathered granite boulder, rock", () => rock(1, 1.1, 0.15, "Weathered boulder")),
  "fallen-log": part("land", "Fallen dead tree trunk, log", () => rock(2, 4, 0.35, "Fallen log")),
  "tree-stump": part("land", "Tree stump", () => rock(3, 1.4, 0.15, "Tree stump")),
  "underpass-rocks": part("land", "Rows of boulders, logs, stumps and stones along the underpass walls", async () => {
    const rocks = await placeUnderpassRocks(createTube());
    rocks.rise(1);
    return stand(rocks.group, "Underpass rocks");
  }),
  "crossing-planting": part("land", "Planted deck of the wildlife bridge: oaks, scrub, toyon, grass", () => deckPlanting()),
  "willow-bark": part("surfaces", "Tree bark texture", async () => {
    const { barkMap, barkNormal } = await loadBark();
    return sample(new THREE.MeshStandardMaterial({ name: "Willow bark", map: barkMap, normalMap: barkNormal, roughness: 0.92 }), "Willow bark");
  }),
  "pale-sand": part("surfaces", "Pale sand soil texture, dirt ground material", () => scan("pale_sand", "Pale sand")),
  "withered-grass": part("surfaces", "Withered grass ground texture, dry turf material", () => scan("withered_grass", "Withered grass")),
  "asphalt-surface": part("surfaces", "Asphalt material with lane paint, tar road surface", async () => sample(dress.asphalt(await SURFACES.asphalt()), "Asphalt")),
  "jersey-concrete": part("surfaces", "Jointed grey barrier concrete material", async () => sample(dress.jersey(await SURFACES.concrete()), "Barrier concrete")),
  "bridge-concrete": part("surfaces", "Cast bridge concrete with form panels and streaks", async () => sample(dress.crossing(await SURFACES.bridgeConcrete()), "Bridge concrete")),
  "precast-panel": part("surfaces", "Ribbed precast concrete panel material, sound wall", async () => sample(dress.panels(await SURFACES.panels()), "Precast panel")),
  "girder-concrete": part("surfaces", "Dark girder concrete material", async () => sample(dress.girders(await SURFACES.darkConcrete()), "Girder concrete")),
  "barrel-concrete": part("surfaces", "Tunnel barrel concrete material", async () => sample(dress.barrel(await SURFACES.barrelConcrete(), createTube()), "Barrel concrete")),
  "culvert-concrete": part("surfaces", "Weathered culvert concrete with flood line and sand", async () => sample(dress.culvertFaces(await SURFACES.culvertFaces()), "Culvert concrete")),
  "underpass-concrete": part("surfaces", "Underpass wall concrete with drips and damp band", async () => sample(dress.underpassWalls(await SURFACES.wideWalls(), createTube()), "Underpass concrete")),
  "deck-soil": part("surfaces", "Dry brown mud, bare deck soil material", async () => sample(await SURFACES.deckSoil(), "Deck soil")),
  "galvanized-steel": part("surfaces", "Galvanized steel material", async () => sample(galvanizedSteel(), "Galvanized steel")),
  "car-glass": part("surfaces", "Dark car glass material", async () => sample(GLASS, "Car glass")),

  "sky-golden-afternoon": part("sky", "Sky dome, golden afternoon clouds, sun and haze", (r) => sky(r, "gold")),
  "sky-sunset": part("sky", "Sky dome at dusk, sunset, orange haze", (r) => sky(r, "dusk")),
  "sky-night": part("sky", "Night sky dome, moonlit clouds", (r) => sky(r, "night")),
  "light-golden-afternoon": part("sky", "Golden afternoon sun light setup", async () => moodLight("gold", "Golden afternoon light")),
  "light-headlight-hour": part("sky", "Afternoon light with headlamps on light setup", async () => moodLight("lit", "Headlight hour light")),
  "light-sunset": part("sky", "Sunset dusk light setup", async () => moodLight("dusk", "Sunset light")),
  "light-moonlight": part("sky", "Moonlight night light setup", async () => moodLight("night", "Moonlight")),
  "underpass-led-lights": part("sky", "Tunnel lights, LED rows and floor bounce inside the underpass", async () => ledLights()),

  "freeway-asphalt": part("road", "Freeway road: asphalt, lane lines, shoulders", async () => stand(freewayDeck(dress.asphalt(await SURFACES.asphalt()), along), "Freeway asphalt", true)),
  "median-barrier": part("road", "Concrete median barrier, jersey barrier", async () => stand(medianBarrier(dress.jersey(await SURFACES.concrete()), along), "Median barrier")),
  "guard-rail": part("road", "Guard rail, W-beam with posts, fence of the road edge", async () => {
    const { beams, posts } = guardRails(galvanizedSteel(), along, [1]);
    return stand(group("Guard rail", beams, posts), "Guard rail");
  }),
  "side-road": part("road", "Two-lane side road with double yellow line", async () => stand(new THREE.Mesh(agouraRibbon(along), dress.agoura(await SURFACES.asphalt())), "Side road")),
  "wildlife-fence": part("road", "Wildlife fence, woven wire mesh chain fence with posts and top rail", async () => stand(fence("Wildlife fence", [{ a: [-6, 0], b: [6, 0], d: 0 }]), "Wildlife fence")),
  "fence-post": part("road", "Fence post, black steel pole", async () => {
    const run = fence("Fence", [{ a: [0, 0], b: [3, 0], d: 0 }]);
    return stand(pick(run, "Fence posts"), "Fence post");
  }),
  "end-fence": part("road", "Flaring end fences that lead animals onto the bridge", async () => {
    const [fx0, fz0] = EAST_FUNNEL.from;
    const [fx1, fz1] = EAST_FUNNEL.to;
    return stand(fence("End fence", [-1, 1].map((s) => ({ a: [fx0, s * fz0] as [number, number], b: [fx1, s * fz1] as [number, number], d: 0 }))), "End fence");
  }),
  "deer-crossing-sign": part("road", "Deer crossing road sign, yellow diamond W11-3", async () => stand(placeDeerSign(deerSignMaterial(), signPostSteel(), 0, 0, 0), "Deer crossing sign")),
  "falling-deer-sign": part("road", "Deer crossing sign that gets kicked and falls over, bounces and lies on the ground", async () => {
    const sign = placeDeerSign(deerSignMaterial(), signPostSteel(), 0, 0, 0);
    const tip = sign.getObjectByName("Sign tip")!;
    return animated(stand(sign, "Falling deer crossing sign"), (t) => void (tip.rotation.z = signTipAt(KICK.fall - 0.8 + (t % 3))));
  }),
  "crossing-money-sign": part("road", "Green highway guide sign, billboard with title and amount", async () => stand(crossingSignBoard(moneySignMaterial(), signPostSteel()), "Crossing money sign")),
  culvert: part("road", "Box culvert, small tunnel with flared wing walls and apron", async () => stand(await culvert(), "Culvert")),
  "wildlife-underpass": part("road", "Wide wildlife underpass, tunnel under the freeway", async () => {
    const wide = await underpass({ barrel: true, walls: true, faces: true });
    wide.group.position.set(0, 0, 0);
    return stand(wide.group, "Wildlife underpass");
  }),
  "underpass-roof": part("road", "Underpass roof slab", () => underpassPiece("Underpass roof", { barrel: true })),
  "underpass-wall": part("road", "Underpass side wall with return walls", () => underpassPiece("Underpass side north", { walls: true })),
  "underpass-girders": part("road", "Precast girders under the underpass roof", () => underpassPiece("Underpass girders", { barrel: true })),
  "underpass-headwalls": part("road", "Underpass headwalls, concrete beams", () => underpassPiece("Underpass headwalls", { faces: true })),
  "underpass-lamps": part("road", "LED tunnel lamps, strip light fittings", async () => {
    const wide = await underpass({});
    wide.glow(1);
    wide.group.position.set(0, 0, 0);
    return stand(pick(wide.group, "Underpass lamps"), "Underpass lamps");
  }),
  "underpass-roof-cutaway": part("road", "X-ray see-through roof outline, cutaway box", async () => roofGlow()),
  "wildlife-bridge": part("road", "Wildlife crossing bridge, overpass with deck, walls, columns, abutments", async () => {
    const built = await crossing(EVERY_CROSSING);
    built.grow(1);
    return stand(group("Wildlife bridge", built.group, built.base), "Wildlife bridge");
  }),
  "bridge-deck": part("road", "Bridge deck slab with edge beams and coping", () => bridgePiece("Crossing deck", { concrete: true })),
  "bridge-supports": part("road", "Bridge columns, pier cap, median wall and girders", () => bridgePiece("Crossing supports", { dark: true })),
  "bridge-sound-wall": part("road", "One length of bridge sound wall with pilaster", () => bridgePiece("Crossing sound wall south 1", { panels: true })),
  "bridge-abutments": part("road", "Bridge abutments and wing walls", () => bridgePiece("Crossing abutments", { panels: true })),
  "bridge-planting-soil": part("road", "Deck soil slab grown over with dry grass cover", async () => {
    const built = await crossing({ soil: true });
    built.grow(1);
    return stand(group("Bridge planting soil", pick(built.group, "Deck soil"), pick(built.group, "Deck meadow")), "Bridge planting soil");
  }),
  "underdeck-lights": part("road", "Light fittings under the bridge deck", () => bridgePiece("Underdeck lights", {})),

  "car-sedan": part("traffic", "Sedan car", () => car(0, "Sedan")),
  "car-suv": part("traffic", "SUV car", () => car(1, "SUV")),
  "car-civic": part("traffic", "Compact hatch car, Civic", () => car(2, "Civic")),
  "car-mustang": part("traffic", "Sports car, Mustang coupe", () => car(3, "Mustang")),
  "car-wagon": part("traffic", "Station wagon car", () => car(4, "Wagon")),
  "pickup-truck": part("traffic", "Pickup truck", () => car(5, "Pickup")),
  headlights: part("traffic", "Car with headlights on: lamps, glare and light pool on the road", () => car(0, "Car with headlights", ["head", "glare", "pool"])),
  "tail-lights": part("traffic", "Car with red tail lights on", () => car(1, "Car with tail lights", ["tail"])),
  "headlight-beam": part("traffic", "Headlight beam alone: glare streak and pool of light", async () => group("Headlight beam", ...carLamps(4.85, ["glare", "pool"]))),
  "car-driver": part("traffic", "Driver silhouette in a car", async () => driver()),
  "distant-car": part("traffic", "Low-poly far car for crowded roads", () => distantCar()),
  "freeway-traffic": part("traffic", "Flowing freeway traffic, ten lanes of cars", () => trafficFlow(false)),
  "car-crash": part("traffic", "Car crash physics: a pickup hits a braking SUV in traffic", () => trafficFlow(true)),

  "mule-deer": part("animals", "Mule deer doe standing", (r) => oneDeer(r, "Mule deer", (rig, t, d) => d.pose(rig, still(), t))),
  "mule-deer-grazing": part("animals", "Deer grazing, head down eating", (r) => oneDeer(r, "Grazing deer", (rig, t, d) => d.pose(rig, still(), t, 1))),
  "mule-deer-running": part("animals", "Deer running, gallop", (r) => oneDeer(r, "Running deer", (rig, t, d) => d.pose(rig, still(0, 0, 0, 6, t / d.gaits.deerRun.seconds), t))),
  "mule-deer-walking": part("animals", "Deer walking", (r) => oneDeer(r, "Walking deer", (rig, t, d) => d.pose(rig, still(0, 0, 0, 1.3, t / d.gaits.deerWalk.seconds), t))),
  "struck-deer": part("animals", "Deer thrown by a car: tumbling arc, slide, gets up", (r) =>
    oneDeer(r, "Struck deer", (rig, t) => {
      poseThrownDeer(rig, CRASH.meet.t + (t % (STAND_UP - CRASH.meet.t)), flat);
      rig.root.position.x -= 14.1;
      rig.root.position.z -= CRASH.meet.z;
    }),
  ),
  "kicking-deer": part("animals", "Deer bucking, kicking with its hind legs", (r) =>
    oneDeer(r, "Kicking deer", (rig, t, d) => {
      const at = t % 1;
      d.pose(rig, still(), t);
      const k = THREE.MathUtils.smoothstep(at, 0.1, 0.22) * (1 - THREE.MathUtils.smoothstep(at, 0.35, 0.55));
      rig.root.getWorldDirection(ahead);
      if (k > 0) buck(rig, k, Math.atan2(ahead.x, ahead.z));
    }),
  ),
  "deer-herd": part("animals", "Herd of seven deer grazing together", (r) => herdOfDeer(r)),
  "elk-bull": part("animals", "Bull elk with antlers", (r) => elk(r, 2, 0)),
  "elk-cow": part("animals", "Cow elk", (r) => elk(r, 2, 1)),
  "elk-band": part("animals", "Band of six elk grazing", (r) => elk(r, 6)),
  "mountain-lion": part("animals", "Mountain lion, cougar, puma, idle", (r) => cougar(r, false)),
  "mountain-lion-rearing": part("animals", "Mountain lion rearing and pawing at a fence", (r) => cougar(r, true)),
  "mountain-lion-running": part("animals", "Mountain lion galloping", (r) => runningCougar(r)),
  coyote: part("animals", "Coyote, small wolf", (r) => coyote(r)),

  builder: part("people", "Builder man, costume, construction worker standing", () => builder("Builder", async () => ({ idle: { motion: await motionLibrary(UAL), clip: "Idle_Loop" } }), cue("idle"))),
  "builder-digging": part("people", "Builder digging with a shovel", () => builderDigging()),
  "builder-dancing": part("people", "Builder relief and dance moves", () => builderDancing()),
  shovel: part("people", "Square shovel, spade tool", async () => stand(await loadShovel(), "Shovel")),

  "dust-puff": part("effects", "Dust puff particles", async () => puff()),
  "crash-debris": part("effects", "Crash dust and debris burst", async () => sparks()),
  "rain-shower": part("effects", "Rain shower, dense curtain of rain", async () => rain("shower")),
  "rain-overhead": part("effects", "Rain falling over the see-through roof", async () => rain("overhead")),
  drizzle: part("effects", "Light drizzle rain around the camera", async () => rain("drizzle")),
  "highlight-box": part("overlays", "Yellow highlight box overlay around a subject", async () => marker("Highlight box", rect(LONE_LION[0], 0, LONE_LION[1], 3.4, 2, Math.PI / 2 - 0.72), 0.12)),
  "distance-line": part("overlays", "Yellow measuring line with end ticks", async () => marker("Distance line", [new THREE.Vector3(0, 0, -WIDE.wide / 2), new THREE.Vector3(0, 0, WIDE.wide / 2)], 0.22)),
  "distance-label": part("overlays", "Yellow 30 m label sprite", async () => group("Distance label", label("30 m", 2.4))),
};

export async function loadPart(renderer: THREE.WebGLRenderer, id: string) {
  const found = PARTS[id];
  if (!found) throw new Error(`savanna-highway: no part "${id}" (see PARTS)`);
  renderer.localClippingEnabled = true;
  return found.load(renderer);
}

