import { createPathRibbon, createPulsePin, createTimedInstances } from "film-stage/annotations";
import { createDecalPool, createImpactVfxBridge, shatterMesh } from "film-stage/decals";
import { createFlipbook, loadFlipbook } from "film-stage/flipbook";
import { createCasings, createTracers } from "repo/packages/film-stage/src/gunfire";
import { createHighlight, createOutlineHighlight } from "film-stage/highlight";
import { createPhysicalSkyEnvironment } from "film-stage/lights";
import { TROPICAL_WATER_PRESETS } from "film-stage/nature";
import {
  createAirCushion, createCurlNoiseTexture3D, createDepthSnowField, createFallingLeavesField, createGlowingHoop, createGlowingStreaks, createMuzzleFlash, createParticleEmitter,
  createParticleField, createPuffCloud, createRainSheet, createSandBurst, createSurfaceDissolve, createWaterSplashes, createWaterSpray, EMITTER_PRESETS, guardAgxRedEmissive,
  PARTICLE_PRESETS,
} from "film-stage/particles";
import { createSkyDome } from "film-stage/sky";
import {
  ANALYTIC_WATER_PRESET_IDS, bakeBeamletCausticMap, createAnalyticWater, createCausticsPlane, createFlame, createHazeLayer, createVolumetricBeam, createWaterSurface, createWetGround,
  FLAME_PRESETS, WATER_PRESETS,
} from "film-stage/surfaces";
import { createVdbVolume } from "film-stage/vdb";
import {
  createElectricalArc, createProceduralVfxTextures, createUnderwaterGodRays, createVolumetricExplosion, createVolumetricFire, createVolumetricNoise3DTarget,
} from "film-stage/volumetric-fx";
import { createFftOcean, JERLOV_WATER_PROFILES } from "film-stage/water-fft";
import * as THREE from "three";
// @ts-expect-error the package ships no types for its exporter
import { VDBExporter } from "three-vdb-loader/exporter";

import { area, daySky, each, eachTime, floor, frameOn, look, mesh, pinned, plain, sunlight, v, type V3, yard } from "../kit";
import type { Scene, Stage } from "../stage";

const surface = area("film-stage", "surfaces");
const ocean = area("film-stage", "water-fft");
const particle = area("film-stage", "particles");
const gun = area("film-stage", "gunfire");
const volume = area("film-stage", "volumetric-fx");
const decal = area("film-stage", "decals");
const mark = area("film-stage", "annotations");
const highlight = area("film-stage", "highlight");

const SUN: V3 = [-0.5, 0.45, -0.74];
const keys = <T extends object>(table: T) => Object.keys(table) as (keyof T & string)[];
const isDark = (id: string) => /dark|lava|toxic/.test(id);

function sea({ scene, camera, renderer }: Stage, dark: boolean) {
  scene.add(createSkyDome({ preset: dark ? "dusk" : "daylight", radius: 400 }).mesh);
  scene.environment = createPhysicalSkyEnvironment(renderer, { preset: dark ? "dusk" : "daylight" }).texture;
  look(camera, [0, 1.7, 7], [0, 0.35, -4]);
}

const night = ({ scene, camera }: Stage, from: V3 = [0, 1.1, 3.4], at: V3 = [0, 0.75, 0]) => {
  scene.background = new THREE.Color(0x14161b);
  scene.add(floor(plain(0x4a4e57, 0.75)), new THREE.HemisphereLight(0xffffff, 0x555555, 0.8));
  look(camera, from, at);
};

/** A soft ball of smoke, written as a real .vdb file in memory. */
function smokeFile(): ArrayBuffer {
  const size = 32;
  const data = new Float32Array(size ** 3);
  for (let i = 0; i < data.length; i++) {
    const [x, y, z] = [i % size, Math.floor(i / size) % size, Math.floor(i / size ** 2)].map((at) => (at + 0.5) / size - 0.5) as V3;
    data[i] = Math.max(0, 1 - Math.hypot(x, y, z) * 2.4) * (0.75 + 0.25 * Math.sin(x * 22) * Math.sin(y * 19) * Math.sin(z * 23));
  }
  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RedFormat;
  texture.type = THREE.FloatType;
  texture.needsUpdate = true;
  return new VDBExporter().parse({ name: "density", texture });
}

/** Sixteen numbered discs that grow, as a flipbook sheet. */
function sheetUrl(): string {
  const sheet = document.createElement("canvas");
  sheet.width = sheet.height = 512;
  const pen = sheet.getContext("2d")!;
  pen.textAlign = "center";
  for (let i = 0; i < 16; i++) {
    const [x, y] = [(i % 4) * 128 + 64, Math.floor(i / 4) * 128 + 64];
    pen.fillStyle = `hsl(${20 + i * 18} 90% 55%)`;
    pen.beginPath();
    pen.arc(x, y, 14 + i * 2.8, 0, Math.PI * 2);
    pen.fill();
    pen.fillStyle = "#fff";
    pen.font = "bold 24px sans-serif";
    pen.fillText(String(i), x, y + 8);
  }
  return sheet.toDataURL("image/png");
}

export const scenes: Scene[] = [
  ...each(keys(WATER_PRESETS), (id) =>
    surface(`water/${id}`, ["createWaterSurface", "WATER_PRESETS"], (stage) => {
      sea(stage, isDark(id));
      // At exposure 1 its glow is one flat pink, which would hide a port without waves.
      if (id === "lava") stage.renderer.toneMappingExposure = 0.25;
      const water = createWaterSurface({ preset: id, size: 120 });
      stage.scene.add(water.mesh, sunlight(0xfff2de, 2.4, [-10, 9, -15]));
      return eachTime(stage, water.update);
    }, [0, 3]),
  ),
  ...each(ANALYTIC_WATER_PRESET_IDS, (id) =>
    surface(`analytic-water/${id}`, ["createAnalyticWater", "ANALYTIC_WATER_PRESETS", "ANALYTIC_WATER_PRESET_IDS"], (stage) => {
      sea(stage, isDark(id));
      const water = createAnalyticWater({ preset: id, size: 160, segments: 320, sunDir: SUN });
      stage.scene.add(water.mesh);
      return eachTime(stage, water.update);
    }, [0, 3]),
  ),
  surface("analytic-water-waterfall", ["createAnalyticWater"], (stage) => {
    sea(stage, false);
    const water = createAnalyticWater({ preset: "river", flowMode: "waterfall", causticsMode: "lace", size: 40, segments: 200, sunDir: SUN });
    water.addImpactRing(0, 0, 0.2, 0.3);
    stage.scene.add(water.mesh);
    return eachTime(stage, water.update);
  }, [1.2]),
  ...each(keys(TROPICAL_WATER_PRESETS), (id) =>
    area("film-stage", "nature")(`tropical-water/${id}`, ["TROPICAL_WATER_PRESETS"], (stage) => {
      sea(stage, false);
      const { sea: deep, chop } = TROPICAL_WATER_PRESETS[id];
      const water = createAnalyticWater({ preset: "coastal", size: 160, segments: 320, sunDir: SUN, scatterColor: deep.scatter, extinction: [...deep.absorb], chop: chop[0] * 6 });
      stage.scene.add(water.mesh);
      return eachTime(stage, water.update);
    }, [3]),
  ),
  surface("wet-ground", ["createWetGround"], (stage) => {
    const { ground } = yard(stage);
    ground.position.y = -0.01;
    const wet = createWetGround({ width: 12, depth: 8, strength: 0.9, rippleStrength: 0.5, puddleThreshold: 0.4 });
    stage.scene.add(wet.mesh);
    return eachTime(stage, wet.update);
  }, [0, 1.5]),
  surface("haze-layer", ["createHazeLayer"], (stage) => {
    yard(stage);
    const haze = createHazeLayer({ span: 12, count: 24, layers: 2, seed: 3, color: 0xdfe6ee, opacity: 0.5, y: 0.3 });
    stage.scene.add(haze.group);
    return eachTime(stage, () => haze.follow(stage.camera));
  }),
  surface("volumetric-beam", ["createVolumetricBeam"], (stage) => {
    night(stage, [0, 1.6, 5.5], [0, 1.4, 0]);
    const beam = createVolumetricBeam({ length: 3, topRadius: 0.12, bottomRadius: 1, color: 0xffe0a8, intensity: 1.4 });
    beam.mesh.position.set(0, 3, 0);
    stage.scene.add(beam.mesh);
  }),
  surface("caustics-plane", ["createCausticsPlane", "bakeBeamletCausticMap"], (stage) => {
    night(stage, [0, 3, 4], [0, 0, 0]);
    const procedural = createCausticsPlane({ size: 2.4, intensity: 1.4, y: 0.02 });
    const baked = createCausticsPlane({ size: 2.4, intensity: 1.4, y: 0.02, beamletMap: bakeBeamletCausticMap({ size: 256, seed: 3 }) });
    procedural.mesh.position.x = -1.3;
    baked.mesh.position.x = 1.3;
    stage.scene.add(procedural.mesh, baked.mesh);
    return eachTime(stage, (t) => {
      procedural.update(t);
      baked.update(t);
    });
  }, [0, 1.7]),
  ...each(keys(FLAME_PRESETS), (id) =>
    surface(`flame/${id}`, ["createFlame", "FLAME_PRESETS"], (stage) => {
      stage.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      stage.scene.background = new THREE.Color(0x0c0b0d);
      const fire = createFlame({ preset: id });
      stage.scene.add(fire.mesh);
      fire.update(0);
      frameOn(stage.camera, fire.mesh, 0.9, [0, 0, 1]);
      return eachTime(stage, fire.update);
    }, [0.4, 1.3]),
  ),

  ...each(keys(JERLOV_WATER_PROFILES), (id) =>
    ocean(`jerlov/${id}`, ["JERLOV_WATER_PROFILES", "createFftOcean"], (stage) => {
      sea(stage, false);
      const water = createFftOcean(stage.renderer, { quality: "draft", size: 160, segments: 192, jerlovType: id, windSpeed: 9, seed: 3 } as never);
      water.setSun(SUN);
      stage.scene.add(water.mesh);
      return eachTime(stage, water.update);
    }, id === "I" ? [0, 2, 6] : [2]),
  ),

  ...each(keys(PARTICLE_PRESETS), (id) =>
    particle(`field/${id}`, ["createParticleField", "PARTICLE_PRESETS"], async (stage) => {
      const { scene, camera } = stage;
      scene.background = scene.environment = await daySky();
      scene.backgroundBlurriness = 0.35;
      scene.backgroundIntensity = 0.16;
      const field = createParticleField({ preset: id, bounds: [7, 5, 7], origin: [0, 1.6, 0], seed: 3 });
      scene.add(field.mesh);
      look(camera, [0, 1.6, 6], [0, 1.6, 0]);
      return eachTime(stage, (t) => field.update(t, camera));
    }, [0.5, 2.5]),
  ),
  ...each(keys(EMITTER_PRESETS), (id) =>
    particle(`emitter/${id}`, ["createParticleEmitter", "EMITTER_PRESETS"], (stage) => {
      const { scene, camera } = stage;
      scene.background = new THREE.Color(0x14161b);
      const burst = createParticleEmitter({ preset: id, origin: [0, 0.3, 0], triggerAt: 0, seed: 3 });
      scene.add(burst.mesh, new THREE.HemisphereLight(0xffffff, 0x555555, 3));
      look(camera, [0, 0.62, 1.7], [0, 0.55, 0]);
      return eachTime(stage, (t) => burst.update(t, camera));
    }, [0.12, 0.35]),
  ),
  particle("rain-sheet", ["createRainSheet"], (stage) => {
    night(stage, [0, 1.6, 6], [0, 1.6, 0]);
    const rain = createRainSheet({ count: 3000, bounds: [8, 5, 8], origin: [0, 0, 0], seed: 3, opacity: 0.8, ambientIntensity: 1, headlights: [{ position: [-3, 1, 0], direction: [1, 0, 0], intensity: 6 }], roofBoxes: [{ min: [0, 2.4, -1.5], max: [1.5, 2.6, 1.5] }] });
    stage.scene.add(rain.mesh, mesh(new THREE.BoxGeometry(1.5, 0.2, 3), plain(0x8d5a3c), [0.75, 2.5, 0]));
    return eachTime(stage, (t) => rain.update(t, stage.camera));
  }, [0.2, 1]),
  particle("puff-cloud", ["createPuffCloud"], (stage) => {
    night(stage);
    const cloud = createPuffCloud({ maxCount: 24, litColor: 0xe8e0d2, shadeColor: 0x5a5f6b });
    stage.scene.add(cloud.mesh);
    return eachTime(stage, (t) => {
      cloud.light(stage.camera, v(0.5, 0.8, 0.4));
      cloud.set(Array.from({ length: 20 }, (_, i) => ({ x: Math.sin(i * 2.4) * (0.3 + t * 0.4), y: 0.4 + (i % 5) * 0.2 + t * 0.3, z: Math.cos(i * 2.4) * 0.4, size: 0.4 + t * 0.3, opacity: 0.7, seed: i, age: t, soot: i / 40 })), stage.camera.position);
    });
  }, [0.2, 1]),
  particle("water-splashes", ["createWaterSplashes"], async (stage) => {
    night(stage);
    stage.scene.environment = await daySky();
    const splashes = createWaterSplashes({ maxSplashes: 4, seed: 3 });
    stage.scene.add(splashes.group);
    return eachTime(stage, (age) => splashes.set([{ x: -0.6, z: 0, age, strength: 1 }, { x: 0.7, z: 0.2, age: age * 0.6, strength: 1.6 }]));
  }, [0.12, 0.35]),
  particle("water-spray", ["createWaterSpray"], async (stage) => {
    night(stage);
    stage.scene.environment = await daySky();
    const spray = createWaterSpray({ maxBursts: 2, seed: 3 });
    stage.scene.add(spray.group);
    return eachTime(stage, (age) => spray.set([{ x: 0, z: 0, age, strength: 1.4, dirX: 1, dirZ: 0.2 }]));
  }, [0.12, 0.35]),
  particle("sand-burst", ["createSandBurst"], (stage) => {
    night(stage);
    const burst = createSandBurst({ hits: [{ t: 0, x: 0, z: 0, speed: 6, bulk: 1 }], centre: { x: 0, z: 0 }, heightAt: () => 0, seed: 3 });
    stage.scene.add(burst.group, sunlight());
    return eachTime(stage, (t) => burst.update(t, 0xf0dcb4, 0x7a6444));
  }, [0.1, 0.4]),
  gun("muzzle-flash", ["film-stage/particles#createMuzzleFlash"], (stage) => {
    night(stage);
    const flash = createMuzzleFlash();
    flash.set(v(-0.4, 0.8, 0), v(1, 0.1, 0), 1, 3, 1.5);
    stage.scene.add(flash.sprite, flash.light);
  }),
  gun("tracers", ["createTracers"], (stage) => {
    night(stage);
    const tracers = createTracers([0, 1, 2, 3].map((i) => ({ at: i * 0.008, from: v(-6, 0.4 + i * 0.25, -i * 0.5), to: v(6, 0.6 + i * 0.3, -i * 0.5), speed: 250 })));
    stage.scene.add(tracers.mesh);
    return eachTime(stage, tracers.set);
  }, [0.03, 0.05]),
  gun("casings", ["createCasings"], async (stage) => {
    night(stage, [0, 0.3, 0.34], [0, 0, 0.02]);
    stage.scene.environment = await daySky();
    const casings = createCasings(Array.from({ length: 40 }, (_, i) => ({ at: i * 0.02, port: v(-1.2, 0.5, 0), way: v(1, 0.1, 0), floor: 0 })), { caliber: "rifle" });
    stage.scene.add(casings.mesh);
    return eachTime(stage, casings.set);
  }, [0.7, 4]),
  particle("glowing-streaks", ["createGlowingStreaks", "createGlowingHoop", "AIR_CUSHION_GLOW"], (stage) => {
    night(stage);
    const streaks = createGlowingStreaks("streaks");
    streaks.set([0, 1, 2, 3, 4].map((i) => ({ a: v(-1 + i * 0.3, 0.3, 0), b: v(-0.8 + i * 0.3, 1.2 - i * 0.1, 0), r: 0.02 })));
    const hoop = createGlowingHoop();
    hoop.set(0.4, 0.03, v(1, 0.8, 0), v(0.4, 0.3, 1));
    stage.scene.add(streaks.mesh, streaks.halo, hoop.mesh, hoop.halo);
  }),
  particle("air-cushion", ["createAirCushion"], (stage) => {
    night(stage);
    const cushion = createAirCushion();
    stage.scene.add(cushion.group);
    return eachTime(stage, (t) => cushion.update(t, v(0, 0.7, 0), v(0, 1, 0), { radius: 0.7, streakCount: 14, startTime: 0, duration: 1 }));
  }, [0.2, 0.6]),
  particle("depth-snow", ["createDepthSnowField"], (stage) => {
    night(stage, [0, 1.6, 6], [0, 1.4, 0]);
    const snow = createDepthSnowField({ count: 20_000, seed: 3, wind: 0.4, focusDistance: 5, zoom: 0, bounds: [9, 6, 10], resolution: [stage.width / 4, stage.height / 4], radianceScale: 1, amount: 1 });
    stage.scene.add(snow.mesh);
    return eachTime(stage, (t) => snow.update(t, stage.camera));
  }, [0, 1.4]),
  particle("falling-leaves", ["createFallingLeavesField"], async (stage) => {
    const { scene, camera, width, height } = stage;
    scene.background = scene.environment = await daySky();
    const leaves = createFallingLeavesField({ count: 400, spread: 5, ahead: 6, heightSpan: 5, leafSize: 0.12, resolution: [width, height], seed: 3 });
    scene.add(leaves.mesh, sunlight());
    look(camera, [0, 1.6, 6], [0, 1.6, 0]);
    camera.updateMatrixWorld();
    return eachTime(stage, (t) => leaves.update(t, camera));
  }, [0, 1.4]),
  particle("surface-dissolve", ["createSurfaceDissolve"], (stage) => {
    night(stage);
    const ball = mesh(new THREE.SphereGeometry(0.6, 48, 32), plain(0x5aa0d8), [0, 0.8, 0]);
    const dissolve = createSurfaceDissolve(ball, { count: 8000, pointSize: 4, seed: 3, attach: true });
    stage.scene.add(ball);
    if (!dissolve.points.parent) stage.scene.add(dissolve.points);
    return eachTime(stage, (amount) => dissolve.update(amount, [0.3, 1, 0.4], amount));
  }, [0.3, 0.7]),
  particle("red-glow-guard", ["guardAgxRedEmissive"], ({ scene, camera, renderer }) => {
    renderer.toneMapping = THREE.AgXToneMapping;
    [0xff0000, 0xff3010].forEach((color, i) => {
      scene.add(mesh(new THREE.SphereGeometry(0.4, 32, 24), new THREE.MeshBasicMaterial({ color }), [i * 1.1 - 1.6, 0, 0]));
      scene.add(mesh(new THREE.SphereGeometry(0.4, 32, 24), new THREE.MeshBasicMaterial({ color: guardAgxRedEmissive(color) }), [i * 1.1 + 0.6, 0, 0]));
    });
    look(camera, [0, 0, 5], [0, 0, 0]);
  }),
  particle("curl-noise", ["createCurlNoiseTexture3D"], (stage) => {
    const curl = createCurlNoiseTexture3D(32, { seed: 3, type: THREE.FloatType }).image as unknown as { data: Float32Array };
    const flat = new Uint8Array(32 * 32 * 4);
    const from = 16 * 32 * 32 * 4;
    for (let i = 0; i < 32 * 32; i++) flat.set([0, 1, 2, 3].map((c) => (c === 3 ? 255 : THREE.MathUtils.clamp(curl.data[from + i * 4 + c]! * 0.5 + 0.5, 0, 1) * 255)), i * 4);
    const slice = new THREE.DataTexture(flat, 32, 32);
    slice.needsUpdate = true;
    pinned(stage, slice);
  }),

  volume("textures", ["createProceduralVfxTextures"], (stage) => {
    const { noiseTexture, flowmapTexture } = createProceduralVfxTextures({ size: 128, seed: 3 });
    [noiseTexture, flowmapTexture].forEach((map, i) => stage.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.9), new THREE.MeshBasicMaterial({ map, toneMapped: false })).translateX(i * 2 - 1)));
    look(stage.camera, [0, 0, 5], [0, 0, 0]);
  }),
  volume("fire", ["createVolumetricFire"], (stage) => {
    night(stage);
    const fire = createVolumetricFire({ width: 1.2, height: 1.8, depth: 1.2, steps: 48, seed: 3 });
    fire.mesh.position.y = 0.9;
    stage.scene.add(fire.mesh);
    return eachTime(stage, fire.update);
  }, [0.4, 1.7]),
  volume("fire-3d-noise", ["createVolumetricNoise3DTarget", "createVolumetricFire"], (stage) => {
    night(stage);
    const noise = createVolumetricNoise3DTarget(32);
    const fire = createVolumetricFire({ width: 1.2, height: 1.8, depth: 1.2, steps: 48, seed: 3, noiseTexture3d: noise.texture as THREE.Data3DTexture });
    fire.mesh.position.y = 0.9;
    stage.scene.add(fire.mesh);
    return eachTime(stage, fire.update);
  }, [1.7]),
  volume("explosion", ["createVolumetricExplosion"], (stage) => {
    night(stage, [0, 1.6, 7], [0, 1.2, 0]);
    const blast = createVolumetricExplosion({ origin: [0, 0.8, 0], triggerAt: 0, duration: 2, radius: 1.6, emberCount: 60, seed: 3 });
    stage.scene.add(blast.group);
    return eachTime(stage, blast.at);
  }, [0.08, 0.4, 1.2]),
  volume("arc", ["createElectricalArc"], (stage) => {
    night(stage);
    const arc = createElectricalArc({ start: [-1.2, 0.5, 0], end: [1.2, 1.1, 0], branches: 4, seed: 3 });
    stage.scene.add(arc.mesh);
    return eachTime(stage, arc.update);
  }, [0.05, 0.31]),
  volume("underwater-rays", ["createUnderwaterGodRays"], (stage) => {
    const { scene, camera } = stage;
    scene.background = new THREE.Color(0x06303c);
    const rays = createUnderwaterGodRays({ width: 10, height: 6, depth: 8, waterSurfaceY: 3, intensity: 12, seed: 3 });
    scene.add(rays.mesh, mesh(new THREE.SphereGeometry(0.6, 32, 24), plain(0xc0502e), [0, -1, 0]), new THREE.HemisphereLight(0x9fd8e8, 0x113344, 1.5));
    look(camera, [0, -0.6, 7], [0, 0.4, 0], 50);
    return eachTime(stage, rays.update);
  }, [0, 1.8]),
  area("film-stage", "vdb")("smoke", ["createVdbVolume"], async (stage) => {
    stage.scene.background = new THREE.Color(0x202834);
    const smoke = createVdbVolume(smokeFile(), { densityScale: 3, steps: 64 });
    await smoke.ready();
    smoke.mesh.position.set(0, 0, 0);
    smoke.mesh.scale.setScalar(2.2);
    stage.scene.add(smoke.mesh);
    look(stage.camera, [0, 0.3, 5], [0, 0, 0]);
    return eachTime(stage, smoke.at);
  }),
  area("film-stage", "flipbook")("play", ["createFlipbook", "loadFlipbook", "flipbookGrid"], async (stage) => {
    const book = createFlipbook(await loadFlipbook(sheetUrl(), { cols: 4, rows: 4 }), { blending: THREE.NormalBlending });
    stage.scene.background = new THREE.Color(0x26303c);
    stage.scene.add(book.sprite);
    look(stage.camera, [0, 0, 2.4], [0, 0, 0]);
    return eachTime(stage, book.seek);
  }, [0.2, 0.7]),

  ...each(["scorch", "bullet", "footprint", "splatter", "blood", "mud"] as const, (kind) =>
    decal(`stamp/${kind}`, ["createDecalPool", "createDecalGeometry"], (stage) => {
      const { box, ground } = yard(stage);
      stage.scene.updateMatrixWorld(true);
      const pool = createDecalPool({ maxDecals: 4, seed: 3 });
      stage.scene.add(pool.group);
      pool.stamp(ground, [0.1, 0, 1.4], [0, 1, 0], 1.2, kind);
      pool.stamp(box, [-0.84, 0.6, 0.5], [0.39, 0, 0.92], 0.8, kind);
    }),
  ),
  decal("impacts", ["createImpactVfxBridge"], (stage) => {
    const { ground } = yard(stage);
    stage.scene.updateMatrixWorld(true);
    const bridge = createImpactVfxBridge(stage.scene, { seed: 3 });
    if (!bridge.group.parent) stage.scene.add(bridge.group);
    bridge.recordImpact({ time: 0, position: [-0.2, 0, 1.4], normal: [0, 1, 0], impulse: 8, surfaceKind: "concrete", targetMesh: ground });
    bridge.recordImpact({ time: 0, position: [1.4, 0.01, 1.4], normal: [0, 1, 0], impulse: 8, surfaceKind: "water" });
    return eachTime(stage, bridge.update);
  }, [0.08, 0.5]),
  decal("shatter", ["shatterMesh"], (stage) => {
    const { box, ball } = yard(stage);
    box.visible = ball.visible = false;
    const glass = mesh(new THREE.PlaneGeometry(2, 1.4), new THREE.MeshStandardMaterial({ color: 0x8fc8d8, roughness: 0.1, side: THREE.DoubleSide }), [0, 0.8, 0]);
    stage.scene.add(glass);
    stage.scene.updateMatrixWorld(true);
    const shards = shatterMesh(glass, { impactPoint: [0.2, 0.9, 0], impactNormal: [0, 0, 1], impulse: 4, floorY: 0, triggerAt: 0, seed: 3 });
    glass.visible = false;
    if (!shards.group.parent) stage.scene.add(shards.group);
    return eachTime(stage, shards.at);
  }, [0.05, 0.5]),

  highlight("glow", ["createHighlight", "pulseEnvelope"], (stage) => {
    const glow = createHighlight(yard(stage).box, { color: 0x44ddff, intensity: 1.2 });
    return eachTime(stage, (t) => void glow.apply(t, [{ start: 0, end: 1 }]));
  }, [0.04, 0.5]),
  ...each(["outline", "rim"] as const, (mode) =>
    highlight(`outline/${mode}`, ["createOutlineHighlight"], (stage) => {
      const pair = yard(stage);
      const group = new THREE.Group().add(pair.box, pair.ball);
      stage.scene.add(group);
      createOutlineHighlight(group, { mode, color: 0xffd23a, thickness: 0.04, intensity: 1.5 }).set(1);
    }),
  ),
  mark("path-ribbon", ["createPathRibbon"], (stage) => {
    night(stage, [0, 3, 4], [0, 0, 0]);
    const ribbon = createPathRibbon([v(-2, 0.03, 0.6), v(-0.6, 0.03, -0.6), v(0.6, 0.03, 0.6), v(2, 0.03, -0.4)], { width: 0.16, color: 0x35d0ff, arrow: true, chevrons: 5, dashed: false });
    stage.scene.add(ribbon.group);
    return eachTime(stage, (k) => {
      ribbon.show(k);
      ribbon.updateChevrons(k);
    });
  }, [0.5, 1]),
  mark("dashed-ribbon", ["createPathRibbon"], (stage) => {
    night(stage, [0, 3, 4], [0, 0, 0]);
    const ribbon = createPathRibbon([v(-2, 0.03, 0.6), v(2, 0.03, -0.4)], { width: 0.16, color: 0xffb030, dashed: true });
    ribbon.show(1);
    stage.scene.add(ribbon.group);
  }),
  mark("pulse-pin", ["createPulsePin"], (stage) => {
    night(stage, [0, 2, 2.4], [0, 0, 0]);
    const pin = createPulsePin({ radius: 0.6, color: 0xff5a3a, rings: 3 });
    pin.group.position.y = 0.02;
    stage.scene.add(pin.group);
    return eachTime(stage, pin.update);
  }, [0.3, 0.8]),
  mark("timed-instances", ["createTimedInstances"], (stage) => {
    night(stage);
    const items = (["pop", "rise", "drop", "pop", "rise"] as const).map((mode, i) => ({ matrix: new THREE.Matrix4().makeTranslation(i * 0.55 - 1.1, 0.4, 0), from: i * 0.2, mode, duration: 0.4, offsetY: 0.5 }));
    const timed = createTimedInstances(new THREE.BoxGeometry(0.35, 0.35, 0.35), plain(0x58b06a), items);
    stage.scene.add(timed.mesh);
    return eachTime(stage, timed.update);
  }, [0.5, 1.2]),
];

