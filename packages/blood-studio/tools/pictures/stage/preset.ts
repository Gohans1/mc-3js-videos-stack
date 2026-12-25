import { animate } from "film-stage/animate";
import { ANIMS } from "film-stage/animate-meta";
import { createAnimatedGobo, createGoboTexture } from "film-stage/gobo";
import { createProceduralTree } from "film-stage/grass";
import { applyLightingRig, createEnvironment, createLightingRig, createPhysicalSkyEnvironment } from "film-stage/lights";
import { KELVIN_CHIPS, kelvinToHex, LIGHT_PRESETS } from "film-stage/lights-meta";
import { KELVIN_PAIRS } from "film-stage/lighting-craft";
import { applyWorldLighting, createLayeredTerrain, TROPICAL_GROUND_PRESETS, TROPICAL_WATER_PRESETS, WORLD_LIGHTING_PRESETS } from "film-stage/nature";
import { createParticleEmitter, createParticleField, createMuzzleFlash } from "film-stage/particles";
import { createCasings, createTracers } from "film-stage/gunfire";
import { createFilmRenderer, createPostPipeline, createScreenEffect } from "film-stage/post";
import { applySubsurfaceTranslucency } from "film-stage/shaders";
import { createPhysicalSkyDome, createSkyDome, createStudioBackdrop, createVolumetricCloudDome } from "film-stage/sky";
import { createAnalyticWater, createFlame, createPhysicalMaterial, createWaterSurface, createXRayMaterial } from "film-stage/surfaces";
import { SHAPES, TEXT_IN, TEXT_OUT } from "film-stage/titles-catalog";
import { makeTitles } from "film-stage/titles";
import { makeTransitions, transitionProgress } from "film-stage/transitions";
import { JERLOV_WATER_PROFILES } from "film-stage/water-fft";
import { EASES } from "film-stage/camera-meta";
import { makeVelocity } from "film-stage/velocity";
import { handheld, SHAKES } from "film-kit/handheld";
import { shake } from "film-kit/shake";
import { fovOf, PRIME_LENSES } from "film-kit/lens";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import { SKY_PRESETS as LAB_SKIES, sunDirectionFromAngles } from "../../../../camera-lab/src/engine/skyRig";
import { relaxArms } from "../../../viewer/src/kinds/character";
import type { PictureRequest } from "./request";
import { settled } from "./settle";

const FOV = 34;
const OVERCAST_GAIN = 2.6;
const SUN: [number, number, number] = [-0.5, 0.45, -0.74];

type Shot = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  width: number;
  height: number;
};
type Finish = () => void | HTMLCanvasElement;
type Draw = (shot: Shot, id: string) => void | Finish | Promise<void | Finish>;

const look = (camera: THREE.PerspectiveCamera, from: [number, number, number], at: [number, number, number]) => {
  camera.position.set(...from);
  camera.lookAt(...at);
};

type Demo = { barrel: THREE.Object3D; person: THREE.Object3D; ball: THREE.Object3D; sky: THREE.Texture };

let demo: Promise<Demo> | null = null;
function demoAssets() {
  demo ??= (async () => {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const [barrel, person, sky] = await Promise.all([
      loader.loadAsync("demo/barrel.glb"),
      loader.loadAsync("cast/Male_Adult_08.glb"),
      new HDRLoader().loadAsync("demo/sky.hdr"),
    ]);
    sky.mapping = THREE.EquirectangularReflectionMapping;
    relaxArms(person.scene);
    const keg = fitted(barrel.scene, 0.95);
    keg.position.set(-0.68, 0, -0.15);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.17, 64, 48), createPhysicalMaterial("polished-steel"));
    ball.position.set(-0.68, 1.12, -0.15);
    const actor = new THREE.Group().add(person.scene);
    actor.position.set(0.22, 0, 0.1);
    actor.rotation.y = -0.18;
    for (const part of [ball, actor]) part.traverse((child) => void (child.castShadow = child.receiveShadow = true));
    return { barrel: keg, person: actor, ball, sky };
  })();
  return demo;
}

function fitted(object: THREE.Object3D, tall: number): THREE.Object3D {
  const box = new THREE.Box3().setFromObject(object);
  const holder = new THREE.Group().add(object);
  object.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  holder.scale.setScalar(tall / (box.max.y - box.min.y));
  holder.traverse((child) => void (child.castShadow = child.receiveShadow = true));
  return holder;
}

const roomView = (camera: THREE.PerspectiveCamera) => look(camera, [0.3, 1.32, 2.75], [-0.08, 1.12, 0]);

async function room(scene: THREE.Scene) {
  const { barrel, person, ball } = await demoAssets();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 10), createPhysicalMaterial("polished-wood"));
  floor.rotation.x = -Math.PI / 2;
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(14, 6), createPhysicalMaterial("matte-plaster", { color: 0xb9b2a6 }));
  wall.position.set(0, 3, -1.2);
  floor.receiveShadow = wall.receiveShadow = true;
  scene.add(floor, wall, barrel, person, ball);
}

async function daylightRoom({ scene, camera }: Shot) {
  await room(scene);
  scene.environment = (await demoAssets()).sky;
  scene.environmentIntensity = 0.55;
  const sun = new THREE.DirectionalLight(0xfff0dc, 3);
  sun.position.set(-3, 3.4, 4);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 });
  sun.shadow.mapSize.setScalar(2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);
  roomView(camera);
}

const horizon = (camera: THREE.PerspectiveCamera, tilt = 0.16) => look(camera, [0, 2, 0], [0, 2 + tilt, -1]);

const sky: Draw = ({ scene, camera }, id) => {
  const dome = createSkyDome({ preset: id as never, radius: 400 });
  scene.add(dome.mesh);
  horizon(camera);
};

const physicalSky: Draw = ({ scene, camera, renderer }, id) => {
  renderer.toneMapping = THREE.AgXToneMapping;
  const dome = createPhysicalSkyDome({ preset: id as never, radius: 400 });
  if (id === "overcast") dome.uniforms.uExposure.value *= OVERCAST_GAIN;
  scene.add(dome.mesh);
  camera.fov = 60;
  const sun = dome.uniforms.uSunDir.value as THREE.Vector3;
  const toward = new THREE.Vector3(sun.x, 0, sun.z).normalize();
  look(camera, [0, 2, 0], [toward.x, 2.34, toward.z]);
};

const labSky: Draw = (shot, id) => {
  const { dome: spec, sunAzimuth, sunElevation, isStudio } = LAB_SKIES[id as keyof typeof LAB_SKIES];
  if (isStudio) return backdrop(shot, "studio-light");
  const { scene, camera, renderer } = shot;
  renderer.toneMapping = THREE.AgXToneMapping;
  const sunDir = sunDirectionFromAngles(sunAzimuth, sunElevation, new THREE.Vector3());
  const { domeExposure, ...air } = spec;
  const dome = createPhysicalSkyDome({ ...air, exposure: id === "night" ? domeExposure * 14 : domeExposure, sunDir: sunDir.toArray(), radius: 400 });
  scene.add(dome.mesh);
  camera.fov = 64;
  look(camera, [0, 2, 0], [sunDir.x, 2 + Math.min(0.45, Math.max(0.2, sunDir.y)), sunDir.z]);
};

const clouds: Draw = ({ scene, camera, renderer }, id) => {
  renderer.toneMapping = THREE.AgXToneMapping;
  const grey = /storm|deck/.test(id);
  const back = createPhysicalSkyDome({ preset: /golden|sunset/.test(id) ? "golden-hour" : grey ? "overcast" : "daylight", radius: 500 });
  if (grey) back.uniforms.uExposure.value *= OVERCAST_GAIN;
  const dome = createVolumetricCloudDome({ preset: id as never, radius: 400, quality: 3, ...(grey && { ambientColor: "#8c9aab", shadowColor: "#4a5563" }) });
  scene.add(back.mesh, dome.mesh);
  dome.update(4);
  camera.fov = 62;
  look(camera, [0, 2, 0], [0, 2.52, -1]);
};

const backdrop: Draw = async ({ scene, camera, width, height }, id) => {
  const wall = createStudioBackdrop({ preset: id as never });
  wall.setAspect(width / height);
  wall.mesh.position.z = -3;
  const tall = 2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * 9;
  wall.mesh.scale.set(tall * camera.aspect, tall, 1);
  scene.environment = (await demoAssets()).sky;
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.8, 64, 48), createPhysicalMaterial("ceramic"));
  scene.add(wall.mesh, ball);
  look(camera, [0, 0, 6], [0, 0, 0]);
};

function sea({ scene, camera }: Shot, dark: boolean) {
  const dome = createSkyDome({ preset: dark ? "dusk" : "daylight", radius: 400 });
  scene.add(dome.mesh);
  look(camera, [0, 1.7, 7], [0, 0.35, -4]);
}

const water: Draw = (shot, id) => {
  sea(shot, /dark|lava|toxic/.test(id));
  const environment = createPhysicalSkyEnvironment(shot.renderer, { preset: /dark|lava|toxic/.test(id) ? "dusk" : "daylight" } as never);
  shot.scene.environment = environment.texture;
  const surface = createWaterSurface({ preset: id as never, size: 120 });
  surface.update(3);
  const sun = new THREE.DirectionalLight(0xfff2de, 2.4);
  sun.position.set(...SUN).multiplyScalar(20);
  shot.scene.add(surface.mesh, sun);
};

const analyticWater: Draw = (shot, id) => {
  sea(shot, id === "dark-sea");
  const surface = createAnalyticWater({ preset: id as never, size: 160, segments: 320, sunDir: SUN });
  surface.update(3);
  shot.scene.add(surface.mesh);
};

const jerlov: Draw = (shot, id) => {
  sea(shot, false);
  const { scatterColor, crestColor, sigmaA, sigmaS } = JERLOV_WATER_PROFILES[id as keyof typeof JERLOV_WATER_PROFILES];
  const extinction = sigmaA.map((a, i) => a + sigmaS[i]!) as [number, number, number];
  const surface = createAnalyticWater({ preset: "coastal", size: 160, segments: 320, sunDir: SUN, scatterColor, crestColor, extinction });
  surface.update(3);
  shot.scene.add(surface.mesh);
};

const tropicalWater: Draw = (shot, id) => {
  sea(shot, false);
  const { sea: deep, chop } = TROPICAL_WATER_PRESETS[id as keyof typeof TROPICAL_WATER_PRESETS];
  const surface = createAnalyticWater({ preset: "coastal", size: 160, segments: 320, sunDir: SUN, scatterColor: deep.scatter, extinction: [...deep.absorb], chop: chop[0] * 6 });
  surface.update(3);
  shot.scene.add(surface.mesh);
};

const onBall: (material: (id: string) => THREE.Material) => Draw = (material) => async ({ scene, camera }, id) => {
  const { sky: light } = await demoAssets();
  scene.environment = light;
  scene.background = light;
  scene.backgroundBlurriness = 0.55;
  scene.backgroundIntensity = 0.6;
  const made = material(id);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.92, 128, 96), made);
  ball.position.x = -0.95;
  const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.56, 0.21, 256, 48), made);
  knot.position.x = 1.2;
  const sun = new THREE.DirectionalLight(0xfff4e2, 2.2);
  sun.position.set(-3, 4, 4);
  scene.add(ball, knot, sun);
  look(camera, [0, 0.35, 5.4], [0.1, 0, 0]);
};

const flame: Draw = ({ scene, camera, renderer }, id) => {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const fire = createFlame({ preset: id as never });
  fire.update(1.3);
  scene.background = new THREE.Color(0x0c0b0d);
  scene.add(fire.mesh);
  frameOn(camera, fire.mesh, 1.15);
};

function frameOn(camera: THREE.PerspectiveCamera, object: THREE.Object3D, room = 1.2) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const at = box.getCenter(new THREE.Vector3());
  const away = (Math.max(size.y, size.x / camera.aspect) / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * room + size.z / 2;
  camera.near = away / 100;
  camera.far = away * 10;
  look(camera, [at.x, at.y, at.z + away], [at.x, at.y, at.z]);
}

const particles: Draw = async ({ scene, camera }, id) => {
  const { sky: light } = await demoAssets();
  scene.background = light;
  scene.environment = light;
  scene.backgroundBlurriness = 0.35;
  scene.backgroundIntensity = 0.16;
  const field = createParticleField({ preset: id as never, bounds: [7, 5, 7], origin: [0, 1.6, 0] });
  scene.add(field.mesh);
  look(camera, [0, 1.6, 6], [0, 1.6, 0]);
  field.update(2.5, camera);
};

const emitter: Draw = ({ scene, camera }, id) => {
  scene.background = new THREE.Color(0x14161b);
  const burst = createParticleEmitter({ preset: id as never, origin: [0, 0.3, 0], triggerAt: 0 });
  scene.add(burst.mesh, new THREE.HemisphereLight(0xffffff, 0x555555, 3));
  look(camera, [0, 0.62, 1.7], [0, 0.55, 0]);
  burst.update(0.22, camera);
};

const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const gunfire: Draw = async ({ scene, camera }, id) => {
  scene.background = new THREE.Color(0x14161b);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.MeshStandardMaterial({ color: 0x4a4e57, roughness: 0.75 }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor, new THREE.HemisphereLight(0xffffff, 0x555555, id === "casings" ? 3 : 0.5));
  look(camera, [0, 1.1, 3.4], [0, 0.75, 0]);
  if (id === "muzzle-flash") {
    const flash = createMuzzleFlash();
    flash.set(at(-0.4, 0.8, 0), at(1, 0.1, 0), 1, 3, 1.5);
    scene.add(flash.sprite, flash.light);
  } else if (id === "tracers") {
    const shots = [0, 1, 2, 3].map((i) => ({ at: i * 0.008, from: at(-6, 0.4 + i * 0.25, -i * 0.5), to: at(6, 0.6 + i * 0.3, -i * 0.5) }));
    const tracers = createTracers(shots);
    tracers.set(0.07);
    scene.add(tracers.mesh);
  } else if (id === "casings") {
    scene.environment = (await demoAssets()).sky;
    look(camera, [0, 0.3, 0.34], [0, 0, 0.02]);
    const spent = Array.from({ length: 40 }, (_, i) => ({ at: i * 0.02, port: at(-1.2, 0.5, 0), way: at(1, 0.1, 0), floor: 0 }));
    const casings = createCasings(spent, { caliber: "rifle" });
    casings.set(4);
    scene.add(casings.mesh);
  } else throw new Error(`no picture recipe for the gunfire effect ${id}`);
};

const lightPreset: Draw = async ({ scene, camera }, id) => {
  await room(scene);
  const rig = createLightingRig(scene, { target: [0, 1.1, 0], shadowExtent: 4 });
  const { state } = LIGHT_PRESETS[id as keyof typeof LIGHT_PRESETS];
  applyLightingRig(rig, state);
  if (![state.key, state.fill, state.rim].some((light) => light.enabled) && !state.practicals.length) {
    // Made to be lit by a lamp of the film's own: shown with one.
    const lamp = new THREE.SpotLight(0xffb070, 40, 0, 0.7, 0.8);
    lamp.position.set(-2.6, 2.4, 1.6);
    lamp.target.position.set(0.1, 1.1, 0);
    lamp.castShadow = true;
    scene.add(lamp, lamp.target);
  }
  roomView(camera);
};

const worldLight: Draw = async ({ scene, camera, renderer }, id) => {
  renderer.toneMapping = THREE.AgXToneMapping;
  await room(scene);
  const day = applyWorldLighting(id as keyof typeof WORLD_LIGHTING_PRESETS) as unknown as { spec: { key: { color: string; intensity: number; azimuth: number; elevation: number } } };
  const { key } = day.spec;
  const azimuth = THREE.MathUtils.degToRad(key.azimuth);
  const elevation = THREE.MathUtils.degToRad(key.elevation);
  const sun = new THREE.DirectionalLight(key.color, key.intensity);
  sun.position.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.abs(Math.cos(azimuth) * Math.cos(elevation))).multiplyScalar(8);
  sun.castShadow = true;
  sun.shadow.bias = -0.0004;
  scene.environment = (await demoAssets()).sky;
  scene.environmentIntensity = 0.35;
  scene.add(sun);
  roomView(camera);
};

function twoLights(scene: THREE.Scene, key: THREE.ColorRepresentation, fill: THREE.ColorRepresentation) {
  const warm = new THREE.SpotLight(key, 90, 0, 0.75, 0.6);
  warm.position.set(-3.2, 2.8, 2.6);
  warm.castShadow = true;
  const cool = new THREE.SpotLight(fill, 46, 0, 0.8, 0.8);
  cool.position.set(3.4, 2.2, 2.4);
  for (const light of [warm, cool]) {
    light.target.position.set(0, 1.1, 0);
    scene.add(light, light.target);
  }
}

const kelvin: Draw = async ({ scene, camera }, id) => {
  await room(scene);
  const chip = KELVIN_CHIPS.find(({ k, label }) => `${k}K` === id || label === id);
  const color = kelvinToHex(chip?.k ?? Number.parseInt(id, 10));
  twoLights(scene, color, color);
  roomView(camera);
};

const kelvinPair: Draw = async ({ scene, camera }, id) => {
  await room(scene);
  const pair = KELVIN_PAIRS[id as keyof typeof KELVIN_PAIRS] as unknown as Record<string, unknown>;
  const [warm, cool] = Object.values(pair).filter((value) => typeof value === "number" && value >= 1000 && value <= 20_000) as number[];
  twoLights(scene, kelvinToHex(warm ?? 3200), kelvinToHex(cool ?? 6500));
  roomView(camera);
};

const environment: Draw = ({ scene, camera, renderer }, id) => {
  const light = createEnvironment(renderer, { preset: id as never });
  scene.environment = light.texture;
  scene.background = light.texture;
  scene.backgroundBlurriness = 0.25;
  const looks = [
    { metalness: 1, roughness: 0.03, color: 0xffffff },
    { metalness: 0, roughness: 0.75, color: 0x808080 },
    { metalness: 0, roughness: 0.25, color: 0xd8472f },
  ];
  looks.forEach((made, i) => {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.72, 96, 64), new THREE.MeshStandardMaterial(made));
    ball.position.x = (i - 1) * 1.7;
    scene.add(ball);
  });
  look(camera, [0, 0.3, 6.4], [0, 0, 0]);
};

function throughGobo(scene: THREE.Scene, camera: THREE.PerspectiveCamera, texture: THREE.Texture) {
  const light = new THREE.SpotLight(0xffe6bf, 260, 0, 0.5, 0.35);
  light.position.set(-2.4, 2.9, 5);
  light.target.position.set(0, 1.25, -1.2);
  light.map = texture;
  light.castShadow = true;
  scene.add(light, light.target, new THREE.HemisphereLight(0x8ea6d8, 0x40362c, 0.5));
  roomView(camera);
}

const gobo: Draw = async ({ scene, camera }, id) => {
  await room(scene);
  throughGobo(scene, camera, createGoboTexture(id as never));
};

const animatedGobo: Draw = async ({ scene, camera }, id) => {
  await room(scene);
  const pattern = createAnimatedGobo(id as never);
  pattern.update(1.7);
  throughGobo(scene, camera, pattern.texture);
};

const post: (options: (id: string) => Parameters<typeof createPostPipeline>[3]) => Draw = (options) => async (shot, id) => {
  await daylightRoom(shot);
  const { renderer, scene, camera, width, height } = shot;
  renderer.toneMapping = THREE.NoToneMapping;
  const pipeline = createPostPipeline(renderer, scene, camera, { width, height, ...options(id) });
  pipeline.setTime(1);
  return () => {
    pipeline.render(camera);
    pipeline.dispose();
  };
};

const graded: (grade: (id: string) => Parameters<ReturnType<typeof createPostPipeline>["adjust"]>[1]) => Draw = (grade) => async (shot, id) => {
  await daylightRoom(shot);
  const { renderer, scene, camera, width, height } = shot;
  renderer.toneMapping = THREE.NoToneMapping;
  const pipeline = createPostPipeline(renderer, scene, camera, { width, height, profile: "photoreal" });
  pipeline.adjust(0, grade(id), 1);
  return () => {
    pipeline.render(camera);
    pipeline.dispose();
  };
};

const tree: Draw = async ({ scene, camera }, id) => {
  const grown = await createProceduralTree({ preset: id as never, seed: 4 });
  const { sky: light } = await demoAssets();
  scene.environment = light;
  scene.background = new THREE.Color(0xb9cbd8);
  const sun = new THREE.DirectionalLight(0xfff1d8, 3.2);
  sun.position.set(-40, 60, 40);
  scene.add(grown, sun);
  frameOn(camera, grown, 1.06);
};

const ground: Draw = async ({ scene, camera, renderer }, id) => {
  renderer.toneMapping = THREE.AgXToneMapping;
  const steps = Array.from({ length: 81 }, (_, i) => (i - 40) * 0.25);
  const terrain = await createLayeredTerrain({
    ...TROPICAL_GROUND_PRESETS[id as keyof typeof TROPICAL_GROUND_PRESETS],
    xs: steps,
    zs: steps,
    heightAt: (x, z) => 0.12 * Math.sin(x * 0.9) * Math.cos(z * 0.7) + 0.05 * z * -0.3,
    waterLevel: -0.25,
  });
  scene.environment = (await demoAssets()).sky;
  scene.background = new THREE.Color(0xa9c4d6);
  const sun = new THREE.DirectionalLight(0xfff0d8, 3);
  sun.position.set(-5, 5, 3);
  scene.add(terrain.mesh, sun);
  look(camera, [0, 1.5, 4.6], [0, 0, 0]);
};

const lens: Draw = async (shot, id) => {
  const mm = PRIME_LENSES.find((prime) => `${prime.mm}mm` === id)?.mm;
  if (!mm) throw new Error(`${id} is a helper, not a lens`);
  await daylightRoom(shot);
  const { camera } = shot;
  camera.fov = fovOf(mm, camera.aspect);
  const away = 0.75 / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) + 0.1;
  look(camera, [0.22, 1.5, away], [0.12, 1.45, 0]);
};

const transition: Draw = async (shot, id) => {
  const { renderer, scene, camera } = shot;
  await daylightRoom(shot);
  const second = new THREE.Scene();
  const dome = createSkyDome({ preset: "golden-hour", radius: 300 });
  const surface = createWaterSurface({ preset: "tropical", size: 120 });
  surface.update(2);
  second.add(dome.mesh, surface.mesh, new THREE.DirectionalLight(0xffd9a8, 3));
  const seaside = camera.clone();
  look(seaside, [0, 1.7, 7], [0, 1.2, -4]);
  const player = makeTransitions(
    renderer,
    (_t, index = 0) => {
      renderer.clear();
      renderer.render(index === 0 ? scene : second, index === 0 ? camera : seaside);
    },
    () => [{ t: 0 }, { t: 2, transition: { fx: id, len: 1 } }],
    () => 4,
    { on: false },
  );
  const small = document.createElement("canvas");
  small.width = 48;
  small.height = 27;
  const pen = small.getContext("2d", { willReadFrequently: true })!;
  const frameAt = async (time: number) => {
    await player.prepareFrame(time);
    player(time);
    pen.drawImage(renderer.domElement, 0, 0, small.width, small.height);
    return pen.getImageData(0, 0, small.width, small.height).data;
  };
  // Both ends inside the transition: outside it a shot is drawn without the player's colour passes.
  const [before, after] = [await frameAt(1.501), await frameAt(2.499)];
  let best = { time: MOMENTS[0]!, told: -1 };
  for (const time of MOMENTS) {
    const frame = await frameAt(time);
    const told = Math.min(apart(frame, before), apart(frame, after), spread(frame));
    if (told > best.told) best = { time, told };
    if (told >= TELLS) break;
  }
  await player.prepareFrame(best.time);
  return () => {
    player(best.time);
    player.disposeTransitions();
  };
};

/** When a transition is drawn: the first moment that shows neither one shot alone nor a flat colour. */
const MOMENTS = [1.95, 1.8, 1.65, 2.15, 2.3];
const TELLS = 14;

const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]!), 0) / (a.length * 0.75);

function spread(frame: Uint8ClampedArray): number {
  const greens = frame.filter((_, i) => i % 4 === 1);
  const mean = greens.reduce((sum, value) => sum + value, 0) / greens.length;
  return Math.sqrt(greens.reduce((sum, value) => sum + (value - mean) ** 2, 0) / greens.length);
}

const TILES = 3;

const animation: (slot: "in" | "out" | "combo") => Draw = (slot) => async (shot, id) => {
  await daylightRoom(shot);
  const { renderer, scene, camera, width, height } = shot;
  const name = last(id);
  const made = ANIMS[slot].find((entry) => entry.id === name) as { len?: number } | undefined;
  if (!made) throw new Error(`no animation ${slot}:${name}`);
  const span = 2;
  const length = slot === "combo" ? span : Math.min(span, made.len ?? 0.6);
  const shots = [{ t: 0, anim: { [slot]: { fx: name, len: length } } }];
  const optics = makeVelocity(renderer);
  const strip = document.createElement("canvas");
  strip.width = width;
  strip.height = height;
  const pen = strip.getContext("2d")!;
  pen.fillStyle = "#000";
  const wide = width / TILES;
  return () => {
    for (let i = 0; i < TILES; i++) {
      const at = [0.06, 0.45, 0.96][i]! * length;
      const lens = { p: new THREE.Vector3(0.3, 1.32, 3.1), l: new THREE.Vector3(0.12, 1.12, 0), fov: FOV, roll: 0, optics: undefined };
      const black = animate(lens as never, slot === "out" ? span - length + at : at, shots, span, undefined) as unknown;
      camera.position.copy(lens.p);
      camera.fov = lens.fov;
      camera.lookAt(lens.l);
      camera.rotateZ(lens.roll);
      camera.updateProjectionMatrix();
      renderer.clear();
      renderer.render(scene, camera);
      optics(null, lens.optics);
      pen.drawImage(renderer.domElement, (width - wide) / 2, 0, wide - 4, height, i * wide + 2, 0, wide - 4, height);
      if (typeof black === "number" && black > 0) {
        pen.globalAlpha = Math.min(1, black);
        pen.fillRect(i * wide + 2, 0, wide - 4, height);
        pen.globalAlpha = 1;
      }
    }
    optics.disposeVelocity();
    return strip;
  };
};

const velocity: Draw = async (shot, id) => {
  await daylightRoom(shot);
  const { renderer, scene, camera } = shot;
  const beat = makeVelocity(renderer);
  return () => {
    renderer.render(scene, camera);
    beat({ effect: id, amount: 0.85, phase: 0.15, beatIndex: 1 });
    beat.disposeVelocity();
  };
};

type Line = (u: number) => number;
function plotted({ width, height }: Shot, lines: { at: Line; color: string }[], dots: Line | null) {
  const sheet = document.createElement("canvas");
  sheet.width = width;
  sheet.height = height;
  const pen = sheet.getContext("2d")!;
  pen.fillStyle = "#1d1e22";
  pen.fillRect(0, 0, width, height);
  const samples = Array.from({ length: 201 }, (_, i) => i / 200);
  const values = lines.flatMap(({ at }) => samples.map(at));
  const low = Math.min(0, ...values);
  const high = Math.max(...values, low + 1e-6);
  const left = width * 0.14;
  const right = width * 0.86;
  const top = height * 0.14;
  const bottom = height * (dots ? 0.74 : 0.86);
  const x = (u: number) => left + u * (right - left);
  const y = (v: number) => bottom - ((v - low) / (high - low)) * (bottom - top);
  pen.strokeStyle = "#363840";
  pen.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    pen.beginPath();
    pen.moveTo(x(i / 4), top);
    pen.lineTo(x(i / 4), bottom);
    pen.moveTo(left, top + (i / 4) * (bottom - top));
    pen.lineTo(right, top + (i / 4) * (bottom - top));
    pen.stroke();
  }
  pen.lineWidth = dots ? 9 : 5;
  pen.lineJoin = pen.lineCap = "round";
  for (const { at, color } of lines) {
    pen.strokeStyle = color;
    pen.beginPath();
    for (const u of samples) pen.lineTo(x(u), y(at(u)));
    pen.stroke();
  }
  if (dots) {
    for (let i = 0; i <= 12; i++) {
      pen.globalAlpha = 0.25 + (0.75 * i) / 12;
      pen.fillStyle = "#f4b860";
      pen.beginPath();
      pen.arc(x(dots(i / 12)), height * 0.87, 13, 0, Math.PI * 2);
      pen.fill();
    }
    pen.globalAlpha = 1;
  }
  return () => sheet;
}

const curve: (pick: (id: string) => Line | undefined) => Draw = (pick) => (shot, id) => {
  const at = pick(id);
  if (!at) throw new Error(`no curve ${id}`);
  return plotted(shot, [{ at, color: "#6ea8ff" }], at);
};

const AXES = ["#ff7a6b", "#7fd38a", "#6ea8ff"];
const shaken: Draw = (shot, id) => {
  const seconds = 4;
  const turn: (t: number) => number[] = (SHAKES as readonly string[]).includes(id)
    ? ((move) => (t: number) => [...move(t).quat].slice(0, 3))(handheld(id as never))
    : shake([{ t: 0.3, amount: 0.9 }, { t: 2, amount: 0.6 }]);
  return plotted(shot, AXES.map((color, axis) => ({ color, at: (u) => turn(u * seconds)[axis]! })), null);
};

function animatedCurve(id: string): Line {
  const shots = [{ t: 0, anim: { combo: { fx: "push", curve: id } } }];
  const reach = (t: number) => {
    const lens = { p: new THREE.Vector3(0, 0, 4), l: new THREE.Vector3(), fov: FOV, roll: 0 };
    animate(lens as never, t, shots, 1, undefined);
    return 4 - lens.p.z;
  };
  const whole = reach(1 - 1e-6) || 1;
  return (u) => reach(Math.min(u, 1 - 1e-6)) / whole;
}

const titled: (item: (id: string) => Record<string, unknown>, at: number) => Draw = (item, at) => async (shot, id) => {
  const { renderer, scene, width, height } = shot;
  scene.background = new THREE.Color(0x1d1e22);
  const made = { id: "sample", from: 0, to: 3, x: 0.5, y: 0.5, ...item(id) };
  const titles = makeTitles(renderer, width, height, { items: [made] });
  await titles.ready;
  return () => {
    renderer.render(scene, shot.camera);
    titles([made], at, shot.camera, undefined, undefined);
    titles.disposeTitles();
  };
};

const last = (id: string) => id.slice(id.lastIndexOf(":") + 1);
const lengthOf = (list: readonly { id: string; len?: number }[], id: string) => list.find((voice) => voice.id === last(id))?.len ?? 0.6;

const RECIPES: Record<string, Draw> = {
  "sky-preset": sky,
  "physical-sky": physicalSky,
  cloud: clouds,
  backdrop,
  water,
  "analytic-water": analyticWater,
  jerlov,
  material: onBall((id) => createPhysicalMaterial(id as never)),
  xray: onBall((id) => createXRayMaterial({ preset: id as never })),
  sss: onBall((id) => applySubsurfaceTranslucency(new THREE.MeshPhysicalMaterial({ color: 0xd8a184, roughness: 0.5 }), { preset: id as never }) as unknown as THREE.Material),
  flame,
  particle: particles,
  emitter,
  vfx: gunfire,
  "light-preset": lightPreset,
  "world-lighting": worldLight,
  kelvin,
  "kelvin-pair": kelvinPair,
  environment,
  gobo,
  "animated-gobo": animatedGobo,
  lookdev: post((id) => ({ profile: id as never })),
  "agx-look": post((id) => ({ toneMapping: "agx" as never, agxLook: id as never })),
  "screen-effect": post((id) => ({ afterToneMap: [createScreenEffect(id as never).effect] })),
  look: graded((id) => ({ look: id })),
  adjust: graded((id) => ({ basic: { [id]: 40 } })),
  "forest-tree": tree,
  "tropical-ground": ground,
  lens,
  "tropical-water": tropicalWater,
  velocity,
  shake: shaken,
  ease: curve((id) => EASES[id as keyof typeof EASES] as Line),
  "anim-curve": curve(animatedCurve),
  "transition-ease": curve((id) => (u) => transitionProgress(u, id)),
  transition,
  "anim-in": animation("in"),
  "anim-out": animation("out"),
  "anim-combo": animation("combo"),
  font: titled((id) => ({ text: "Aa Bb 123", font: id, size: 260 }), 1),
  "text-preset": titled((id) => ({ text: "Make it move", preset: id, size: 170 }), 1),
  "text-in": titled((id) => ({ text: "Make it move", size: 170, in: { fx: last(id), len: lengthOf(TEXT_IN, id) } }), 0.22),
  "text-out": titled((id) => ({ text: "Make it move", size: 170, out: { fx: last(id), len: lengthOf(TEXT_OUT, id) } }), 2.72),
  shape: titled((id) => ({ kind: id in SHAPES ? id : "arrow", size: 640, width: 24 }), 1),
  "shape-in": titled((id) => ({ kind: "circle", size: 640, width: 24, in: { fx: last(id), len: 0.6 } }), 0.24),
  "shape-out": titled((id) => ({ kind: "circle", size: 640, width: 24, out: { fx: last(id), len: 0.6 } }), 2.7),
  sky: labSky,
};

let shared: THREE.WebGLRenderer | null = null;

export async function drawPreset(host: HTMLElement, { kind, id }: Extract<PictureRequest, { recipe: "preset" }>): Promise<string> {
  const recipe = RECIPES[kind];
  if (!recipe) throw new Error(`no picture recipe for the preset ${kind}:${id}`);
  const width = host.clientWidth;
  const height = host.clientHeight;
  shared ??= createFilmRenderer(document.createElement("canvas"), width, height, { antialias: true });
  const renderer = shared;
  renderer.setRenderTarget(null);
  renderer.setClearColor(0x1d1e22, 1);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.05, 1000);
  const shot: Shot = { renderer, scene: new THREE.Scene(), camera, width, height };
  const render = await recipe(shot, id);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  await settled();
  renderer.clear();
  const sheet = render ? render() : renderer.render(shot.scene, camera);
  return (sheet ?? renderer.domElement).toDataURL("image/png");
}
