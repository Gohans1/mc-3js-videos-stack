import { createDistantBirdFlock, createEgrets, createFlyingCrow, createStandingCrows } from "film-stage/birds";
import { applySoakedBark, createDriftingLeaves, createMudLitter, createWaterRadar, setObjectDissolve } from "film-stage/coastal-fx";
import { buildPreservedFoliageMips } from "film-stage/foliage-mips";
import { bakeTreeImpostorAtlas, buildImpostorForest } from "film-stage/forest";
import {
  createFoldedGrassBladeGeometry, createForest, createGrassField, createProceduralTree, createTreeImpostorAtlas, FOREST_TREE_PRESETS, syncTerrainSnowColor,
} from "film-stage/grass";
import { bakeCanopySkylightVertexColors, bakeOctahedralImpostorAtlas, buildOctahedralImpostorForest } from "film-stage/impostor-octahedral";
import {
  applyLeafLighting, applyWorldLighting, bleedLeaves, createAcaciaTree, createBedTexture, createBiasedGround, createDaylightTrack, createFoliageMaterial, createGrassFieldLOD,
  createImpactDent, createLayeredTerrain, createMacroCountryside, createRiverWater, createSingleLeaves, createSpruceTree, createTaperedTube, createTroddenGrass, createUnderwaterRig,
  cutOutAlpha, dentReader, growAcaciaSpecies, growGardenTreeSpecies, growSpruceSpecies, jittered, loadMangroves, plantSpecies, rootedHeight, sowGrassField, tensorGrid,
  type TerrainLayerSpec, TROPICAL_GROUND_PRESETS, WORLD_LIGHTING_PRESETS,
} from "film-stage/nature";
import { drawScene } from "golden/side";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { area, checker, daySky, each, eachTime, floor, frameOn, look, mesh, plain, room, showcase, sunlight, swatch, v, type V3 } from "../kit";
import type { Scene, Stage } from "../stage";
import { bird as birdShape, standInFor, stick, swinging } from "../stand-in";

const nature = area("film-stage", "nature");
const grass = area("film-stage", "grass");
const forest = area("film-stage", "forest");
const octahedral = area("film-stage", "impostor-octahedral");
const coast = area("film-stage", "coastal-fx");
const bird = area("film-stage", "birds");

const hills = (x: number, z: number) => 0.12 * Math.sin(x * 0.9) * Math.cos(z * 0.7) - 0.05 * z * 0.3;
const steps = (half: number, step: number) => Array.from({ length: Math.round((2 * half) / step) + 1 }, (_, i) => i * step - half);

async function outside({ scene, camera, renderer }: Stage, from: V3, at: V3, fov?: number) {
  renderer.toneMapping = THREE.AgXToneMapping;
  scene.background = new THREE.Color(0xa9c4d6);
  scene.environment = await daySky();
  scene.add(sunlight(0xfff0d8, 3, [-5, 6, 4], 8));
  look(camera, from, at, fov);
}

/** Checked ground maps, so no texture library is needed. */
const layer = (light: string, dark: string, tile = 1.5): TerrainLayerSpec => {
  const flat = (color: string) => swatch(color, THREE.NoColorSpace);
  return { tile, textures: { diffuse: checker(6, 256, light, dark), normal: flat("#8080ff"), arm: flat("#ffc800") } };
};

/** The preset's own colours, sizes and strengths over checked maps in place of its photographed ones. */
const worn = ([dry, wet, cover]: readonly [TerrainLayerSpec, TerrainLayerSpec, TerrainLayerSpec]) => {
  const over = (preset: TerrainLayerSpec, light: string, dark: string): TerrainLayerSpec => ({ ...preset, folder: undefined, textures: layer(light, dark).textures });
  return [over(dry, "#d9c69a", "#bda878"), over(wet, "#a08a68", "#857052"), over(cover, "#7d8a52", "#636f3e")] as const;
};

/** Bark, leaves and pods of both mangroves at three levels of detail, named as the model names them. */
function mangroves() {
  const grove = new THREE.Group();
  for (const [kind, tall, wide] of [["red", 9, 2.6], ["tall", 13.7, 1.9]] as const)
    for (const level of [0, 1, 2]) {
      const roots = Array.from({ length: 6 }, (_, i): V3 => [Math.cos(i * 1.05) * 1.3, 0, Math.sin(i * 1.05) * 1.3]);
      const bark = mergeGeometries([stick([0, 1.2, 0], [0.2, tall * 0.7, 0], 0.22, 0.09), ...roots.map((foot) => stick(foot, [0, 1.6, 0], 0.05, 0.08))]);
      const leaves = mergeGeometries([0, 1, 2, 3, 4].map((i) => new THREE.IcosahedronGeometry(wide * (0.55 + 0.1 * i), 4 - level).translate(Math.cos(i * 2.4) * wide * 0.5, tall * (0.62 + 0.07 * i), Math.sin(i * 2.4) * wide * 0.5)));
      const pods = mergeGeometries([0, 1, 2].map((i) => stick([Math.cos(i * 2) * wide * 0.8, tall * 0.62, Math.sin(i * 2) * wide * 0.8], [Math.cos(i * 2) * wide * 0.8, tall * 0.57, Math.sin(i * 2) * wide * 0.8], 0.03, 0.015)));
      for (const [part, geometry, colour] of [["bark", bark, 0x8d7a63], ["leaf", leaves, 0x56782f], ["pod", pods, 0x6d7a33]] as const) {
        const made = mesh(geometry, plain(colour, 0.85));
        made.name = `${kind}_L${level}_${part}`;
        grove.add(made);
      }
    }
  return grove;
}

/** A leaf cut from a canvas, the shape every leaf material expects. */
function leafMap() {
  const sheet = document.createElement("canvas");
  sheet.width = sheet.height = 128;
  const pen = sheet.getContext("2d")!;
  pen.fillStyle = "#5f9a3a";
  for (const [x, y] of [[32, 32], [96, 32], [32, 96], [96, 96]] as const) {
    pen.beginPath();
    pen.ellipse(x, y, 13, 27, (x + y) / 60, 0, Math.PI * 2);
    pen.fill();
  }
  const texture = new THREE.CanvasTexture(sheet);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const spots = (count: number, wide: number, lod: number, size = 1) =>
  Array.from({ length: count }, (_, i) => ({ x: (((i * 0.618) % 1) - 0.5) * wide, y: 0, z: ((i / count) - 0.5) * wide, turn: i * 2.4, size: size * (0.8 + ((i * 0.37) % 0.4)), lod }));

type Tree = { group: THREE.Group; update: (t: number, wind?: number) => void };
const swaying = (grow: () => Tree): Scene["build"] => async (stage) => {
  const tree = grow();
  await showcase(stage, tree.group, [0.3, 0.15, 1]);
  return eachTime(stage, (t) => tree.update(t, 1));
};

const TUFT = { blades: 26, tall: [0.35, 0.6] as [number, number], wide: 0.02, spread: 0.18, bend: 0.5, seeds: 2, seed: 3 };
const GREEN = { base: 0x35501f, tip: 0x8fae4c, straw: 0xb79f62, dry: 0.25, through: 0xa8c850 };

function subject() {
  const trunk = new THREE.CylinderGeometry(0.12, 0.2, 1.6, 12).translate(0, 0.8, 0);
  const crown = new THREE.IcosahedronGeometry(0.9, 2).translate(0, 2.2, 0);
  return new THREE.Group().add(mesh(trunk, plain(0x6b4a2f, 0.9)), mesh(crown, plain(0x4f8a35, 0.8)));
}
const tree = () => {
  const parts = subject().children.map((child) => ({ geometry: (child as THREE.Mesh).geometry, material: (child as THREE.Mesh).material as THREE.MeshStandardMaterial }));
  return { name: "round tree", parts, height: 3.1, width: 1.9 };
};

export const scenes: Scene[] = [
  ...each(FOREST_TREE_PRESETS, (preset) =>
    grass(`tree/${preset}`, ["createProceduralTree", "FOREST_TREE_PRESETS"], async (stage) => showcase(stage, await createProceduralTree({ preset, seed: 4 }), [0, 0.05, 1])),
  ),
  grass("field", ["createGrassField", "createFoldedGrassBladeGeometry"], async (stage) => {
    await outside(stage, [0, 1.1, 4], [0, 0.3, 0]);
    const field = createGrassField({ nearCount: 12_000, farCount: 8000, nearRadius: 5, farRadius: 14, bladeHeight: 0.5, seed: 4, heightAt: hills } as never);
    field.setTramplers([[0.6, 0, 0.8]]);
    stage.scene.add(field.group, floor(plain(0x4a5a2c, 0.95), 40));
    return (t) => {
      field.update(t, 0);
      drawScene(stage.renderer, stage.scene, stage.camera);
    };
  }, [0, 1.6]),
  grass("snowy-field", ["createGrassField", "syncTerrainSnowColor", "SNOW_COVER_COLOR"], async (stage) => {
    await outside(stage, [0, 1.1, 4], [0, 0.3, 0]);
    const field = createGrassField({ nearCount: 8000, farCount: 4000, nearRadius: 5, farRadius: 14, bladeHeight: 0.4, snowPack: 0.8 });
    const ground = floor(plain(0x4a5a2c, 0.95), 40);
    syncTerrainSnowColor(ground.material as THREE.MeshStandardMaterial, 0x4a5a2c, 0.8);
    stage.scene.add(field.group, ground);
    return eachTime(stage, (t) => field.update(t, 0.8));
  }),
  grass("blade", ["createFoldedGrassBladeGeometry"], (stage) =>
    showcase(stage, mesh(createFoldedGrassBladeGeometry({ width: 0.12, height: 1, segments: 10, bend: 0.5, twist: 0.6, fold: 0.5 }), new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide }))),
  ),
  grass("forest", ["createForest"], async (stage) => {
    await outside(stage, [0, 9, 60], [0, 6, 0]);
    stage.camera.far = 600;
    const woods = createForest({ preset: "Oak Medium", renderer: stage.renderer, count: 120, radius: 60, innerClearRadius: 12, impostorDistance: 45, seed: 3 } as never);
    stage.scene.add(woods.group, floor(plain(0x55683a, 0.95), 400));
    await woods.ready();
    return eachTime(stage, woods.update);
  }, [0, 2]),
  grass("impostor-atlas", ["createTreeImpostorAtlas"], async (stage) => {
    const atlas = createTreeImpostorAtlas(subject(), { renderer: stage.renderer, gridSize: 6, atlasSize: 768 });
    const { scene, camera } = stage;
    scene.background = new THREE.Color(0x8fa3b5);
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: atlas.texture, transparent: true, toneMapped: false })));
    look(camera, [0, 0, 3.6], [0, 0, 0]);
  }),
  forest("impostors", ["bakeTreeImpostorAtlas", "buildImpostorForest"], async (stage) => {
    await outside(stage, [0, 3, 13], [0, 1.5, 0]);
    const subjects = [tree()];
    const atlas = bakeTreeImpostorAtlas(stage.renderer, subjects, { cellSize: 256 });
    const trees = spots(30, 18, 0).map(({ x, y, z, turn, size }) => ({ x, y, z, turn, size, kind: 0, tone: 1 }));
    const woods = buildImpostorForest(stage.renderer, subjects, trees, { atlas, fadeStart: 0, fadeEnd: 0.1 });
    stage.scene.add(woods.group, floor(plain(0x6d7d4a, 0.95), 60));
    return eachTime(stage, woods.update);
  }, [0, 1.5]),
  octahedral("forest", ["bakeOctahedralImpostorAtlas", "buildOctahedralImpostorForest"], async (stage) => {
    await outside(stage, [0, 4, 13], [0, 1.5, 0]);
    const atlas = bakeOctahedralImpostorAtlas(stage.renderer, subject(), { grid: 8, tile: 96 });
    const trees = spots(30, 18, 0).map(({ x, y, z, turn, size }) => ({ x, y, z, turn, scale: size }));
    const woods = buildOctahedralImpostorForest(stage.renderer, atlas, trees, { windStrength: 0.2 });
    stage.scene.add(woods.mesh, floor(plain(0x6d7d4a, 0.95), 60));
    return eachTime(stage, (t) => woods.update(t));
  }, [0, 1.5]),
  octahedral("canopy-skylight", ["bakeCanopySkylightVertexColors"], (stage) =>
    showcase(stage, mesh(bakeCanopySkylightVertexColors(new THREE.IcosahedronGeometry(1, 5), { radius: 0.6, density: 1.2, minLight: 0.15 }), new THREE.MeshStandardMaterial({ color: 0x6fae4a, vertexColors: true }))),
  ),
  area("film-stage", "foliage-mips")("mips", ["buildPreservedFoliageMips"], async (stage) => {
    const image = leafMap().image as HTMLCanvasElement;
    const map = buildPreservedFoliageMips(image.getContext("2d")!.getImageData(0, 0, 128, 128).data, 128, 128, { cutoff: 0.4, colorSpace: THREE.SRGBColorSpace });
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(6, 30);
    const { scene, camera } = stage;
    scene.background = new THREE.Color(0xc4d2dc);
    scene.add(floor(new THREE.MeshBasicMaterial({ map, alphaTest: 0.4 }), 20));
    look(camera, [0, 1.2, 9], [0, 0, 0]);
  }),

  nature("acacia", ["createAcaciaTree"], swaying(() => createAcaciaTree({ seed: 3, leafMap: leafMap() })), [0, 1.4]),
  nature("spruce", ["createSpruceTree"], swaying(() => createSpruceTree({ seed: 3, needleMap: leafMap() })), [0, 1.4]),
  ...each(["acacia", "garden", "spruce"] as const, (kind) =>
    nature(`species/${kind}`, [{ acacia: "growAcaciaSpecies", garden: "growGardenTreeSpecies", spruce: "growSpruceSpecies" }[kind], "plantSpecies"], async (stage) => {
      const grow = { acacia: growAcaciaSpecies, garden: growGardenTreeSpecies, spruce: growSpruceSpecies }[kind];
      const species = grow({ seed: 5, height: 5, ...(kind === "spruce" ? { needleMap: leafMap() } : { leafMap: leafMap() }) });
      await outside(stage, [0, 3, 15], [0, 2.4, 0]);
      stage.scene.add(floor(plain(0x7d8450, 0.95), 60));
      stage.scene.add(plantSpecies(species, [0, 1, 2].map((lod) => ({ x: (lod - 1) * 5, y: 0, z: 0, turn: lod, size: 1, lod })), kind));
    }),
  ),
  nature("foliage-material", ["createFoliageMaterial", "applyLeafLighting", "bleedLeaves", "cutOutAlpha"], async (stage) => {
    await outside(stage, [0, 1, 4.4], [0, 0.8, 0]);
    const leaves = createFoliageMaterial({ map: bleedLeaves(leafMap(), { cutoff: 0.4 }), leaf: { through: 0xb8d850, varied: 0.6 }, alphaTest: 0.4, wind: 1, height: 1.6 });
    const hung = mesh(new THREE.PlaneGeometry(1.6, 1.6, 8, 8).translate(0, 0.8, 0), leaves.material, [-0.95, 0, 0]);
    hung.customDepthMaterial = leaves.depth;
    const lit = new THREE.MeshStandardMaterial({ map: leafMap(), side: THREE.DoubleSide });
    applyLeafLighting(lit, { transmission: 0.8, underside: 0x9fb87a, undersideMix: 0.6 });
    await cutOutAlpha(lit, leafMap(), 0.4);
    const other = mesh(new THREE.PlaneGeometry(1.6, 1.6).translate(0, 0.8, 0), lit, [0.95, 0, 0]);
    other.rotation.y = Math.PI * 0.85;
    stage.scene.add(hung, other, floor(plain(0x9a8f78)));
    return eachTime(stage, (t) => {
      leaves.uniforms.uTime.value = t;
    });
  }, [0, 1.2]),
  nature("single-leaves", ["createSingleLeaves"], (stage) =>
    showcase(stage, mesh(createSingleLeaves(new THREE.IcosahedronGeometry(1, 3), { seed: 2, targetCount: 300, sizeRange: [0.15, 0.3] }), new THREE.MeshStandardMaterial({ map: leafMap(), alphaTest: 0.4, side: THREE.DoubleSide }))),
  ),
  nature("mangroves", ["loadMangroves"], async (stage) => {
    await standInFor("models/mangrove-lods.glb", mangroves());
    const grove = await loadMangroves();
    await outside(stage, [0, 5, 26], [0, 6, 0], 40);
    const row = (depth: number) => [0, 1, 2].map((lod) => ({ x: (lod - 1) * 8, y: 0, z: depth, turn: lod, size: 1, lod }));
    stage.scene.add(plantSpecies(grove.red, row(0), "red"), plantSpecies(grove.tall, row(-9), "tall"), floor(plain(0x6b5b46, 0.95), 80));
    return eachTime(stage, (t) => grove.update(t, 1));
  }, [0, 1.4]),
  nature("river", ["createRiverWater", "createBedTexture", "axisSteps", "tensorGrid"], async (stage) => {
    await outside(stage, [0, 3, 7], [0, 0, -1]);
    const extent = { x: [-10, 10] as [number, number], z: [-10, 10] as [number, number] };
    const bedAt = (x: number) => -1.2 * Math.exp(-((x / 3) ** 2)) + 0.25;
    const bed = createBedTexture(extent, [128, 128], (x, z) => ({ bed: bedAt(x), flowX: 0.1 * Math.sin(z), flowZ: 1, river: 1 }));
    const water = createRiverWater({ geometry: tensorGrid(steps(8, 0.2), steps(8, 0.2)), bed, y: 0 });
    water.rings.push({ x: 0.5, z: 1.5, age: 0.6, strength: 1 });
    stage.scene.add(water.mesh, mesh(tensorGrid(steps(8, 0.2), steps(8, 0.2), bedAt), plain(0xa58c62, 0.95)));
    return (t) => {
      water.update(t);
      water.prepare(stage.renderer, stage.scene, stage.camera);
      drawScene(stage.renderer, stage.scene, stage.camera);
    };
  }, [0, 2.2]),
  ...each(Object.keys(TROPICAL_GROUND_PRESETS) as (keyof typeof TROPICAL_GROUND_PRESETS)[], (id) =>
    nature(`tropical-ground/${id}`, ["createLayeredTerrain", "TROPICAL_GROUND_PRESETS"], async (stage) => {
      await outside(stage, [0, 1.5, 4.6], [0, 0, 0]);
      const terrain = await createLayeredTerrain({ ...TROPICAL_GROUND_PRESETS[id], xs: steps(10, 0.25), zs: steps(10, 0.25), heightAt: hills, waterLevel: -0.25, layers: worn(TROPICAL_GROUND_PRESETS[id].layers), coverAt: (x) => (x > 1.5 ? 1 : 0) });
      stage.scene.add(terrain.mesh);
    }),
  ),
  nature("layered-terrain", ["createLayeredTerrain"], async (stage) => {
    await outside(stage, [0, 1.8, 5], [0, 0, 0]);
    const terrain = await createLayeredTerrain({
      xs: steps(10, 0.25), zs: steps(10, 0.25), heightAt: hills, waterLevel: -0.05, wetLine: 0.1, wetDark: 0.6, gloss: 1,
      layers: [layer("#e6d3a4", "#cbb585"), layer("#8f7a58", "#75624a"), layer("#6f8f45", "#54733a")],
      coverAt: (x) => (x > 1 ? 1 : 0),
    });
    stage.scene.add(terrain.mesh);
  }),
  nature("biased-ground", ["createBiasedGround"], async (stage) => {
    await outside(stage, [0, 1.8, 5], [0, 0, 0]);
    const ground = await createBiasedGround({ xs: steps(10, 0.25), zs: steps(10, 0.25), heightAt: hills, base: layer("#b08a5a", "#8d6b42"), cover: layer("#7fa04a", "#5d7d38"), coverAt: (x) => (x > 0 ? 0.8 : 0.1), drought: 0.3, damp: 0.2 });
    stage.scene.add(ground.mesh);
  }),
  nature("impact-dent", ["createImpactDent", "dentReader"], async (stage) => {
    await outside(stage, [0, 1.6, 3.4], [0, 0, 0]);
    const side = 41;
    const depth = Array.from({ length: side * side }, (_, i) => 0.35 * Math.exp(-(((i % side) - 20) ** 2 + (Math.floor(i / side) - 20) ** 2) / 60));
    const map = { cell: 0.05, side, x: -1, z: -1, depth };
    const read = dentReader(map);
    const ground = tensorGrid(steps(3, 0.05), steps(3, 0.05), () => 0);
    stage.scene.add(mesh(ground, plain(0xc9b182, 0.95)));
    if (!(read(0, 0) > 0.2)) throw new Error("the dent map reads as flat");
    const dent = createImpactDent(ground, map, () => 0);
    return eachTime(stage, dent.press);
  }, [0.3, 1]),
  ...each(Object.keys(WORLD_LIGHTING_PRESETS) as (keyof typeof WORLD_LIGHTING_PRESETS)[], (id) =>
    nature(`world-lighting/${id}`, ["applyWorldLighting", "WORLD_LIGHTING_PRESETS"], async (stage) => {
      const { renderer, scene } = stage;
      renderer.toneMapping = THREE.AgXToneMapping;
      await room(stage);
      const key = applyWorldLighting(id).spec.key!;
      const [turn, rise] = [THREE.MathUtils.degToRad(key.azimuth ?? 0), THREE.MathUtils.degToRad(key.elevation ?? 40)];
      const sun = sunlight(key.color, key.intensity, [Math.sin(turn) * Math.cos(rise) * 8, Math.sin(rise) * 8, Math.abs(Math.cos(turn) * Math.cos(rise)) * 8]);
      scene.environment = await daySky();
      scene.environmentIntensity = 0.35;
      scene.add(sun);
    }),
  ),
  nature("daylight-track", ["createDaylightTrack", "DAYLIGHT_MOODS"], async (stage) => {
    await room(stage);
    const track = createDaylightTrack([{ t: 0, mood: "day", az: 40, el: 60 }, { t: 2, mood: "dayLowSun", az: 80, el: 12 }]);
    const sun = sunlight();
    stage.scene.add(sun);
    stage.scene.environment = await daySky();
    return eachTime(stage, (t) => {
      const { key, env, exposure } = track.at(t);
      const [turn, rise] = [THREE.MathUtils.degToRad(key.azimuth), THREE.MathUtils.degToRad(key.elevation)];
      sun.position.set(Math.sin(turn) * Math.cos(rise), Math.sin(rise), Math.cos(turn) * Math.cos(rise)).multiplyScalar(8);
      sun.color.copy(key.color);
      sun.intensity = key.power;
      stage.scene.environmentIntensity = env;
      stage.renderer.toneMappingExposure = exposure;
    });
  }, [0, 1, 2]),
  nature("underwater-rig", ["createUnderwaterRig", "markUnderwater"], async (stage) => {
    const { renderer, scene, camera } = stage;
    const rig = createUnderwaterRig({ focus: [0, -2, 0], waterY: 0, center: [0, 0], radii: [12, 12], seed: 3 });
    scene.add(rig.group, floor(plain(0xb8a878, 0.9), 40).translateZ(-4), mesh(new THREE.SphereGeometry(0.7, 48, 32), plain(0xd0502e), [0, -2.6, 0]), sunlight());
    look(camera, [0, -2, 5], [0, -1.6, 0], 50);
    camera.updateMatrixWorld();
    return (t) => {
      rig.update(t, camera, scene);
      drawScene(renderer, scene, camera);
    };
  }, [0, 1.8]),
  nature("macro-countryside", ["createMacroCountryside"], async (stage) => {
    await outside(stage, [0, 90, 220], [0, 0, 0], 45);
    stage.camera.far = 3000;
    const farm = createMacroCountryside({ seed: 2, meadow: { x0: -30, x1: 30, z0: -30, z1: 30, fade: 10 } });
    stage.scene.add(floor(farm.apply(plain(0xffffff, 0.95)), 1600));
  }),
  nature("trodden-grass", ["createTroddenGrass"], async (stage) => {
    await outside(stage, [0, 0.9, 2.4], [0, 0.2, 0]);
    const patch = createTroddenGrass({ spots: spots(140, 4, 0), seed: 2, drought: 0.2, wind: 1 });
    patch.tread([[0.3, 0.3, 1, 0.5]]);
    stage.scene.add(patch.mesh, floor(plain(0x6b5a3c, 0.95)));
    return eachTime(stage, patch.update);
  }, [0, 1.3]),
  nature("grass-lod", ["createGrassFieldLOD", "sowGrassField", "jittered", "rootedHeight"], async (stage) => {
    await outside(stage, [0, 1.1, 4], [0, 0.2, 0]);
    const rooted = rootedHeight(hills);
    const sown = jittered({ x: [-5, 5], z: [-5, 3] }, () => 0.35, () => true, 4, 6).map(({ x, z }) => ({ x, y: rooted(x, z, 1), z, turn: x * 9, size: 1, lod: z > 0 ? 0 : z > -2.5 ? 1 : 2 }));
    const field = sowGrassField(createGrassFieldLOD(TUFT, GREEN), sown);
    stage.scene.add(field, mesh(tensorGrid(steps(8, 0.25), steps(8, 0.25), hills), plain(0x5b5a34, 0.95)));
    return eachTime(stage, field.update);
  }, [0, 1.3]),
  nature("tapered-tube", ["createTaperedTube", "roundTip"], (stage) => {
    const curve = new THREE.CatmullRomCurve3([v(0, 0, 0), v(0.3, 0.8, 0), v(-0.1, 1.5, 0.3), v(0.2, 2.2, 0)]);
    return showcase(stage, mesh(createTaperedTube(curve, 40, 16, 0.25, (u) => 1 - 0.85 * u), plain(0x7a5636, 0.9)));
  }),

  bird("standing-crows", ["createStandingCrows", "BIRD_ASSETS"], async (stage) => {
    await standInFor("models/crow.glb", birdShape(0x3a3f4a));
    const { group, crows } = await createStandingCrows({ count: 2 });
    const pose = (t: number) => crows.forEach((crow, i) => crow.pose(i * 0.3 - 0.15, 0, 0, i * 0.9 - 0.3, t));
    pose(0.9);
    await showcase(stage, group);
    stage.scene.add(floor(plain(0x9a917f), 6));
    return eachTime(stage, pose);
  }, [0.2, 0.9]),
  bird("flying-crow", ["createFlyingCrow"], async (stage) => {
    const wings = birdShape(0x3a3f4a, { legs: 0 });
    wings.animations = [swinging("Fly", 0.8, { WingL: [0.7], WingR: [-0.7] }, [0, 0, 1])];
    await standInFor("models/bird-crow.glb", wings);
    const crow = await createFlyingCrow();
    await showcase(stage, crow.group);
    return eachTime(stage, crow.update);
  }, [0.2, 0.55]),
  bird("egrets", ["createEgrets"], async (stage) => {
    await standInFor("models/great-egret.glb", birdShape(0x8a8a86, { legs: 0.7, neck: 0.5 }));
    const { group } = await createEgrets({ spots: [{ x: 0, z: 0, yaw: 0.4, tall: 0.9 }, { x: 0.7, z: -0.4, yaw: -0.9, tall: 0.75 }], groundAt: () => 0 });
    await showcase(stage, group);
    stage.scene.add(floor(plain(0x8a7f66), 6));
  }),
  bird("distant-flock", ["createDistantBirdFlock"], (stage) => {
    const flock = createDistantBirdFlock({ count: 12, seed: 3, origin: [0, 0, 0], speed: [2, 0, 0], color: 0x1b1f24 });
    stage.scene.background = new THREE.Color(0xb9cbd8);
    stage.scene.add(flock.group, new THREE.HemisphereLight());
    flock.update(0);
    frameOn(stage.camera, flock.group, 0.8, [0, 0.1, 1]);
    return eachTime(stage, flock.update);
  }, [0, 0.4]),

  coast("mud-litter", ["createMudLitter"], async (stage) => {
    await outside(stage, [0, 1.2, 3.2], [0, 0, 0]);
    stage.scene.add(createMudLitter({ areas: [{ x: [-3, 3], z: [-3, 2] }], heightAt: () => 0, forestDepthAt: () => 1, seed: 3 }).group, floor(plain(0x6a5a45, 0.95)));
  }),
  coast("drifting-leaves", ["createDriftingLeaves"], async (stage) => {
    await outside(stage, [0, 1, 2.4], [0, 0, 0]);
    const leaves = createDriftingLeaves({ count: 60, area: { x: [-2, 2], z: [-2, 1.5] }, drift: [0.2, 0.05], seed: 3, y: 0.02 });
    stage.scene.add(leaves.mesh, floor(plain(0x35525a, 0.3)));
    return eachTime(stage, leaves.update);
  }, [0, 2]),
  coast("soaked-bark", ["applySoakedBark"], (stage) => {
    const log = new THREE.Group().add(mesh(new THREE.CylinderGeometry(0.3, 0.35, 2.4, 32, 16), plain(0x9a7650, 0.9), [0, 1.2, 0]));
    applySoakedBark(log, { waterLevel: 1.1, soakedRoughness: 0.2, darkTint: 0.35 });
    return showcase(stage, log);
  }),
  coast("water-radar", ["createWaterRadar"], async (stage) => {
    await outside(stage, [0, 4, 5], [0, 0, 0]);
    const radar = createWaterRadar({ speed: 1, reach: 3, y: 0.02, color: 0x7fe8ff });
    stage.scene.add(radar.mesh, floor(plain(0x274a58, 0.4)));
    return eachTime(stage, (t) => radar.setPulses([{ x: 0, z: 0, age: t }, { x: 1, z: 0.5, age: Math.max(0, t - 0.5) }]));
  }, [0.6, 1.6]),
  coast("dissolve", ["setObjectDissolve"], async (stage) => {
    await outside(stage, [0, 1.4, 4.4], [0, 0.6, 0]);
    const block = new THREE.Group().add(mesh(new THREE.BoxGeometry(1, 1, 1), plain(0xc0502e), [0, 0.5, 0]));
    stage.scene.add(block, floor());
    return eachTime(stage, (k) => setObjectDissolve(block, k));
  }, [0.4, 0.8]),
];
