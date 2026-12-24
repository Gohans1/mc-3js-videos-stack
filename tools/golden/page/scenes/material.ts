import { createCalibratedMaterial, createCarPaintMaterial, createMacroMaterial, listPhysicalMaterialNames } from "film-stage/pbr-presets";
import {
  acquireProceduralNoiseField, createMetalStudioCards, createPeriodicNoise3D, createProceduralCloth, createProceduralMetal, createProceduralPaper, createProceduralPlaster,
  createProceduralPoolTile, createProceduralStone, createProceduralWood,
} from "film-stage/procedural-pbr";
import { keepOutOfDepthPasses } from "film-stage/material-hooks";
import { bakeBoxProbe } from "film-stage/lights";
import {
  applyBoxProjectedIBL, applyFoliageCutout, applyFoliageWind, applyHeightFog, applyParallaxOcclusion, applyPatchyAntiTiling, applyProceduralRelief, applyRealismDefaults, applySpecularAA,
  applyStochasticTiling, applySubsurfaceTranslucency, applySurfaceDotGrid, applySurfaceWeathering, applyTriplanarSplat, applyUnderFurnitureAO, applyWaterAbsorption, applyWaterCaustics,
  applyWireframeScanReveal, patchIridescence, SSS_PRESET_IDS, updateSurfaceWeatheringTime,
} from "film-stage/shaders";
import {
  applyGrazingSilhouetteFade, applyJointedGrout, applyRoadPaint, applySeaTimber, applyWeatherStreaks, clearGlass, createGlassEdge, createInteriorWindowMaterial, createLiquidMeniscus,
  createPhysicalMaterial, createRainGlassMaterial, createRoomGlass, createSafetyDots, createStoneSlab, createXRayMaterial, MATERIAL_PRESET_IDS, RoomPaneBatch, XRAY_PRESETS,
} from "film-stage/surfaces";
import * as THREE from "three";

import { area, checker, cornell, daySky, each, eachTime, floor, look, materialOf, mesh, onBall, pinned, plain, shadowed, showcase, sunlight, yard } from "../kit";
import type { Scene, Stage } from "../stage";

const surface = area("film-stage", "surfaces");
const shader = area("film-stage", "shaders");
const pbr = area("film-stage", "pbr-presets");
const made = area("film-stage", "procedural-pbr");

/** Checked cloth on a wide floor with a box and a ball, for materials that act on world position. */
const onFloor = (change: (material: THREE.MeshStandardMaterial, stage: Stage) => void | ((t: number) => void), size = 14): Scene["build"] => async (stage) => {
  const { scene, camera } = stage;
  scene.background = scene.environment = await daySky();
  scene.environmentIntensity = 0.6;
  const map = checker(8);
  map.repeat.setScalar(size / 2);
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.8 });
  const act = change(material, stage);
  const block = mesh(new THREE.BoxGeometry(1.2, 1.6, 1.2, 8, 8, 8), material, [-1.2, 0.8, 0]);
  block.rotation.y = 0.5;
  scene.add(floor(material, size), block, mesh(new THREE.SphereGeometry(0.7, 64, 48), material, [1.2, 0.7, 0.2]), sunlight(0xfff0dc, 3, [-3, 5, 4]));
  look(camera, [0, 2, 6], [0, 0.6, 0]);
  if (act) return eachTime(stage, act);
};

const bare = (color: THREE.ColorRepresentation = 0xb59a78, roughness = 0.6) => new THREE.MeshStandardMaterial({ color, roughness });

function behindGlass(stage: Stage, glass: THREE.Object3D) {
  yard(stage).sky.intensity = 1.6;
  glass.position.z += 1.4;
  stage.scene.add(glass);
  look(stage.camera, [0.5, 1.4, 5], [0, 0.8, 0]);
}

/** A texture array of checked flat colours, one per layer. */
function layers(colors: number[], cells = 16) {
  const data = new Uint8Array(cells * cells * 4 * colors.length);
  colors.forEach((color, layer) => {
    const base = new THREE.Color(color).convertLinearToSRGB();
    for (let i = 0; i < cells * cells; i++) {
      const shade = ((i % cells >> 2) + (Math.floor(i / cells) >> 2)) % 2 ? 1 : 0.7;
      data.set([base.r * 255 * shade, base.g * 255 * shade, base.b * 255 * shade, 128 + 100 * shade], (layer * cells * cells + i) * 4);
    }
  });
  const array = new THREE.DataArrayTexture(data, cells, cells, colors.length);
  array.colorSpace = THREE.SRGBColorSpace;
  array.wrapS = array.wrapT = THREE.RepeatWrapping;
  array.minFilter = array.magFilter = THREE.LinearFilter;
  array.needsUpdate = true;
  return array;
}

/** The middle slice of a 3D noise texture. */
function slice(volume: THREE.Data3DTexture) {
  const { data, width, height, depth } = volume.image as unknown as { data: Uint8Array | Float32Array; width: number; height: number; depth: number };
  const channels = data.length / (width * height * depth);
  const top = data instanceof Uint8Array ? 1 : 255;
  const from = (depth >> 1) * width * height * channels;
  const flat = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) flat.set([0, 1, 2, 3].map((c) => (c === 3 ? 255 : data[from + i * channels + Math.min(c, channels - 1)]! * top)), i * 4);
  const texture = new THREE.DataTexture(flat, width, height);
  texture.needsUpdate = true;
  return texture;
}

export const scenes: Scene[] = [
  ...each(MATERIAL_PRESET_IDS, (id) => surface(`material/${id}`, ["createPhysicalMaterial", "MATERIAL_PRESETS", "MATERIAL_PRESET_IDS"], onBall(() => createPhysicalMaterial(id)))),
  ...each(Object.keys(XRAY_PRESETS) as (keyof typeof XRAY_PRESETS)[], (id) => surface(`xray/${id}`, ["createXRayMaterial", "XRAY_PRESETS"], onBall(() => createXRayMaterial({ preset: id })))),
  surface("clear-glass", ["clearGlass"], (stage) => behindGlass(stage, mesh(new THREE.BoxGeometry(2.6, 1.7, 0.06), clearGlass({ color: 0xcfe8e2 }), [0, 0.95, 0]))),
  surface("liquid-and-glass-edge", ["createLiquidMeniscus", "createGlassEdge"], async ({ scene, camera }) => {
    scene.environment = await daySky();
    scene.background = new THREE.Color(0x9fb0bf);
    const liquid = createLiquidMeniscus({ radius: 0.4, bottomY: 0.05, topY: 0.7, color: 0xb5651d, surfaceColor: 0xd98a3a });
    const glass = createGlassEdge({ profile: [[0, 0], [0.42, 0], [0.44, 0.05], [0.46, 1.1], [0.43, 1.12], [0.41, 0.06], [0, 0.05]] });
    scene.add(liquid.group, glass.mesh, floor(plain(0xd8d2c6)), sunlight());
    look(camera, [0.9, 1.3, 2.2], [0, 0.5, 0]);
  }),
  surface("safety-dots", ["createSafetyDots"], (stage) => {
    const dots = createSafetyDots({ width: 2.4 });
    dots.mesh.position.y = 1;
    behindGlass(stage, dots.mesh);
  }),
  surface("rain-glass", ["createRainGlassMaterial"], (stage) => {
    const rain = createRainGlassMaterial({ seed: 3, dropDensity: 1, intensity: 1, backgroundTexture: checker(12) });
    behindGlass(stage, mesh(new THREE.PlaneGeometry(2.6, 1.7), rain.material, [0, 0.95, 0]));
    return eachTime(stage, rain.update);
  }, [0.5, 3]),
  surface("interior-window", ["createInteriorWindowMaterial"], ({ scene, camera }) => {
    scene.background = new THREE.Color(0x1a2230);
    scene.add(new THREE.HemisphereLight(0xbcd0ff, 0x33291f, 1.2), sunlight());
    for (let i = 0; i < 6; i++) {
      const { material } = createInteriorWindowMaterial({ planeSize: [1.2, 1.2], depth: 1.4, windowId: [i, 2, 3], litRatio: 0.8, seed: 4 });
      scene.add(mesh(new THREE.PlaneGeometry(1.2, 1.2), material, [((i % 3) - 1) * 1.4, i < 3 ? 0.7 : -0.7, 0]));
    }
    look(camera, [1.6, 0.4, 5], [0, 0, 0]);
  }),
  surface("room-panes", ["RoomPaneBatch", "createRoomGlass"], async ({ scene, camera }) => {
    scene.environment = await daySky();
    scene.background = new THREE.Color(0x222a36);
    const panes = new RoomPaneBatch();
    for (let i = 0; i < 6; i++) panes.add(((i % 3) - 1) * 1.6, i < 3 ? 0.8 : -0.8, 0, 1.4, 1.4, i * 0.37 + 0.1);
    scene.add(panes.mesh(createRoomGlass({ roomDepth: 2, emissiveGain: 2 })));
    look(camera, [1.4, 0.3, 6], [0, 0, 0]);
  }),
  surface("weather-streaks", ["applyWeatherStreaks"], async ({ scene, camera }) => {
    scene.environment = scene.background = await daySky();
    const facade = applyWeatherStreaks(bare(0xd8cfbd, 0.9), { groundY: 0, floorHeight: 1.5, floors: 3, seed: 2, streakStrength: 1.2, sootStrength: 1 });
    scene.add(mesh(new THREE.BoxGeometry(6, 4.5, 0.4), facade, [0, 2.25, 0]), floor(plain(0x8d8b84)), sunlight());
    look(camera, [2, 2, 9], [0, 2.1, 0]);
  }),
  surface("jointed-grout", ["applyJointedGrout"], onFloor((material) => {
    material.map = null;
    material.color.set(0xb7a78c);
    applyJointedGrout(material, { slabSize: 0.8, stripWidth: 0.05, projection: "triplanar", recessNormal: 1, tileTintJitter: 0.3, chipRate: 0.4 });
  })),
  surface("stone-slab", ["createStoneSlab"], (stage) => showcase(stage, createStoneSlab(bare(), { width: 2, depth: 1.2, seed: 3 }))),
  surface("road-paint", ["applyRoadPaint"], async ({ scene, camera }) => {
    scene.background = scene.environment = await daySky();
    const road = applyRoadPaint(bare(0x3b3d40, 0.9), { laneWidth: 3, laneCount: 2, stopX: 4, zebraRange: [5, 8] });
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(40, 12).rotateX(-Math.PI / 2), road), sunlight());
    look(camera, [-8, 5, 7], [2, 0, 0]);
  }),
  surface("sea-timber", ["applySeaTimber"], (stage) => {
    const post = mesh(new THREE.CylinderGeometry(0.4, 0.4, 3, 48, 24), bare(0x8d6a45, 0.8), [0, 1.5, 0]);
    applySeaTimber(materialOf(post), { deckY: 3, tideRange: [0.4, 1.6] }).setGlow(0);
    return showcase(stage, post);
  }),
  surface("grazing-fade", ["applyGrazingSilhouetteFade"], onBall(() => applyGrazingSilhouetteFade(new THREE.MeshStandardMaterial({ color: 0x3a9ad9, transparent: true }), { low: 0.1, high: 0.6 }))),

  ...each(SSS_PRESET_IDS, (preset) =>
    shader(`sss/${preset}`, ["applySubsurfaceTranslucency", "SSS_PRESETS", "SSS_PRESET_IDS"], onBall(() => applySubsurfaceTranslucency(new THREE.MeshPhysicalMaterial({ color: 0xd8a184, roughness: 0.5 }), { preset, thickness: 0.5 }))),
  ),
  shader("water-absorption", ["applyWaterAbsorption"], onFloor((material) => void applyWaterAbsorption(material, { surfaceY: 1.4, fogDensity: 0.25 }))),
  shader("under-furniture-ao", ["applyUnderFurnitureAO"], onFloor((material) => void applyUnderFurnitureAO(material, { minX: -1.5, maxX: 1.5, minZ: 0.6, maxZ: 2, height: 0.5, strength: 1 }))),
  shader("patchy-anti-tiling", ["applyPatchyAntiTiling"], onFloor((material) => void applyPatchyAntiTiling(material, { scale: 0.6, tintStrength: 0.8, roughnessSpread: 0.4 }))),
  shader("stochastic-tiling", ["applyStochasticTiling"], onFloor((material) => void applyStochasticTiling(material, { scale: 1, rotationStrength: 1, contrast: 0.6 }))),
  shader("height-fog", ["applyHeightFog"], onFloor((material) => void applyHeightFog(material, { density: 0.35, heightFalloff: 0.8, color: "#c9d8ea", sunDir: [-0.5, 0.5, 0.6], sunScatter: 0.6 }))),
  ...each(["grain", "plaster", "brushed", "stone", "cracks"] as const, (mode) => shader(`relief/${mode}`, ["applyProceduralRelief"], onBall(() => applyProceduralRelief(bare(), { mode, scale: 6, strength: 1.2, roughnessJitter: 0.3 })))),
  ...each(["wetBand", "grime", "rainRipples", "snow", "edgeWear", "peelingPaint"] as const, (kind) =>
    shader(`weathering/${kind}`, ["applySurfaceWeathering", "updateSurfaceWeatheringTime"], onFloor((material) => {
      material.map = null;
      material.color.set(0x8d5b40);
      applySurfaceWeathering(material, { [kind]: kind === "wetBand" ? { height: 0.7, fadeHeight: 0.3, darken: 0.6, roughness: 0.1 } : { strength: 1 } });
      return (t) => updateSurfaceWeatheringTime(material, t);
    }), kind === "rainRipples" ? [0.3, 1.1] : undefined),
  ),
  ...each(["wind", "underwater"] as const, (mode) =>
    shader(`foliage-wind/${mode}`, ["applyFoliageWind", "film-stage/material-hooks#shadowLike"], async (stage) => {
      const { scene, camera } = stage;
      const material = new THREE.MeshStandardMaterial({ color: 0x5c8a35, side: THREE.DoubleSide });
      const reeds = shadowed(new THREE.InstancedMesh(new THREE.PlaneGeometry(0.12, 1.6, 1, 12).translate(0, 0.8, 0), material, 60));
      for (let i = 0; i < 60; i++) reeds.setMatrixAt(i, new THREE.Matrix4().makeRotationY(i * 1.7).setPosition(((i % 12) - 5.5) * 0.28, 0, Math.floor(i / 12) * 0.35 - 0.7));
      const wind = applyFoliageWind(material, { mode, strength: 0.35, heightScale: 1.6, gustiness: 0.6 });
      scene.background = new THREE.Color(0x9fb8c8);
      scene.environment = await daySky();
      scene.add(reeds, floor(plain(0xa8a08c)), sunlight());
      wind.attachShadows(reeds);
      look(camera, [0, 1.5, 5], [0, 0.7, 0]);
      return eachTime(stage, wind.update);
    }, [0, 1.3]),
  ),
  ...each(["lace", "analytic"] as const, (mode) =>
    shader(`water-caustics/${mode}`, ["applyWaterCaustics"], onFloor((material) => applyWaterCaustics(material, { mode, surfaceY: 3, maxDepth: 5, scale: 1, intensity: 1.6 }).update), [0, 1.4]),
  ),
  shader("box-projected-ibl", ["applyBoxProjectedIBL"], (stage) => {
    const { ball, bounds } = cornell(stage);
    const probe = bakeBoxProbe(stage.renderer, stage.scene, { boxMin: bounds.min, boxMax: bounds.max, probePos: bounds.probe, hide: [ball] });
    ball.material = applyBoxProjectedIBL(new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.05, envMap: probe.texture }), probe);
  }),
  shader("parallax-occlusion", ["applyParallaxOcclusion"], async ({ scene, camera }) => {
    scene.environment = await daySky();
    const height = checker(6, 256, "#ffffff", "#000000");
    height.colorSpace = THREE.NoColorSpace;
    const bricks = applyParallaxOcclusion(new THREE.MeshStandardMaterial({ map: checker(6), roughness: 0.8 }), height, { scale: 0.08, selfShadow: true, lightDir: [0.6, 0.5, 0.6] });
    scene.add(mesh(new THREE.PlaneGeometry(3, 3), bricks), sunlight());
    look(camera, [2.2, 1.2, 3.2], [0, 0, 0]);
  }),
  shader("triplanar-splat", ["applyTriplanarSplat"], async ({ scene, camera }) => {
    const hill = new THREE.PlaneGeometry(8, 8, 64, 64).rotateX(-Math.PI / 2);
    const at = hill.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < at.count; i++) at.setY(i, Math.sin(at.getX(i)) * Math.cos(at.getZ(i) * 0.8) * 0.9);
    hill.computeVertexNormals();
    scene.background = scene.environment = await daySky();
    const ground = applyTriplanarSplat(bare(0xffffff, 0.9), { albedoArray: layers([0x5a7a35, 0x8a7a66, 0x6b4a2f, 0xd8d8dc]), splatWeights: [0.7, 0.1, 0.1, 0.1], worldScale: 0.8, slopeThreshold: 0.6 });
    scene.add(mesh(hill, ground), sunlight());
    look(camera, [0, 4, 7], [0, 0, 0]);
  }),
  shader("iridescence", ["patchIridescence"], onBall(() => {
    const film = new THREE.MeshPhysicalMaterial({ color: 0x222222, metalness: 1, roughness: 0.15, iridescence: 1, iridescenceIOR: 1.6, iridescenceThicknessRange: [200, 600] });
    return patchIridescence(film, { intensityBoost: 1.5 });
  })),
  shader("realism-defaults", ["applyRealismDefaults"], (stage) => {
    yard(stage);
    applyRealismDefaults(stage.scene, { relief: { mode: "plaster", scale: 5, strength: 1 }, weathering: { grime: { strength: 1 } } });
  }),
  ...each(["quartic", "linear"] as const, (mode) =>
    shader(`specular-aa/${mode}`, ["applySpecularAA"], onBall(() => applySpecularAA(applyProceduralRelief(bare(0x999999, 0.12), { mode: "grain", scale: 30, strength: 2 }), { mode, strength: 1 }))),
  ),
  shader("foliage-cutout", ["applyFoliageCutout"], (stage) => {
    yard(stage);
    const material = new THREE.MeshStandardMaterial({ color: 0x4f7a35, side: THREE.DoubleSide });
    const cut = applyFoliageCutout(material, { radius: 0.25, maxOpen: 1, resolution: [stage.width, stage.height] });
    stage.scene.add(mesh(new THREE.PlaneGeometry(4, 2.4), material, [0, 1.2, 2]));
    return eachTime(stage, () => cut.update([0.5, 0.5], 5, 0, stage.width, stage.height));
  }),
  shader("dot-grid", ["applySurfaceDotGrid"], onFloor((material) => {
    material.map = null;
    applySurfaceDotGrid(material, { cellCount: 3, radius: 0.2, color: "#2266ff", opacity: 1, coordinateSpace: "worldXZ" });
  })),
  shader("wireframe-scan", ["applyWireframeScanReveal"], (stage) => {
    const { box, ball } = yard(stage);
    const pair = new THREE.Group().add(box, ball);
    stage.scene.add(pair);
    stage.scene.updateMatrixWorld(true);
    return eachTime(stage, applyWireframeScanReveal(pair, { origin: [-2, 0, 0], maxRadius: 5 }).update);
  }, [0.35, 0.7]),
  area("film-stage", "material-hooks")("keep-out-of-depth", ["keepOutOfDepthPasses"], (stage) => void keepOutOfDepthPasses(yard(stage).ball)),

  ...listPhysicalMaterialNames().map((name) => pbr(`calibrated/${name}`, ["createCalibratedMaterial", "getPhysicalMaterialData", "listPhysicalMaterialNames"], onBall(() => createCalibratedMaterial(name)))),
  pbr("car-paint", ["createCarPaintMaterial"], onBall(() => createCarPaintMaterial({ color: 0x14499a, seed: 2 }))),
  ...each(["cloth", "wood", "metal", "paper"] as const, (kind) => pbr(`macro/${kind}`, ["createMacroMaterial"], onBall(() => createMacroMaterial(kind, { repeat: 3, seed: 2 })))),

  ...each(["keyaki", "sugi", "hinoki", "kuri", "charred"] as const, (species) => made(`wood/${species}`, ["createProceduralWood"], onBall(({ renderer }) => createProceduralWood({ species, seed: 2, renderer })))),
  ...each(["raw", "oil", "wax", "urushi"] as const, (finish) => made(`wood-finish/${finish}`, ["createProceduralWood"], onBall(({ renderer }) => createProceduralWood({ finish, seed: 2, renderer })))),
  ...each(["steel", "brass", "gold", "copper"] as const, (alloy) => made(`metal/${alloy}`, ["createProceduralMetal"], onBall(() => createProceduralMetal({ alloy, finish: "brushed" })))),
  ...each(["polished", "aged"] as const, (finish) => made(`metal-finish/${finish}`, ["createProceduralMetal"], onBall(() => createProceduralMetal({ alloy: "copper", finish, edgeWear: true })))),
  ...each(["linen", "silk", "wool"] as const, (preset) => made(`cloth/${preset}`, ["createProceduralCloth"], onBall(() => createProceduralCloth({ preset, seed: 2 })))),
  ...each(["washi", "cotton", "kraft"] as const, (stock) => made(`paper/${stock}`, ["createProceduralPaper"], onBall(({ renderer }) => createProceduralPaper({ stock, seed: 2, renderer })))),
  ...each(["limestone", "travertine", "aggregate"] as const, (kind) => made(`stone/${kind}`, ["createProceduralStone"], onBall(() => createProceduralStone({ kind, seed: 2, repeat: 3 })))),
  made("pool-tile", ["createProceduralPoolTile"], onBall(() => createProceduralPoolTile({ seed: 2, repeat: 2, chipStrength: 0.6 }))),
  made("plaster", ["createProceduralPlaster"], onBall(() => createProceduralPlaster({ seed: 2, repeat: 2, trowelStrength: 1, age: 0.5 }))),
  made("metal-studio-cards", ["createMetalStudioCards"], ({ renderer, scene, camera }) => {
    scene.environment = scene.background = createMetalStudioCards(renderer).texture;
    scene.add(mesh(new THREE.TorusKnotGeometry(0.8, 0.28, 256, 48), new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.2 })));
    look(camera, [0, 0.5, 5], [0, 0, 0]);
  }),
  made("noise-field", ["acquireProceduralNoiseField"], (stage) => pinned(stage, acquireProceduralNoiseField(stage.renderer, 512))),
  made("periodic-noise-3d", ["createPeriodicNoise3D"], (stage) => pinned(stage, slice(createPeriodicNoise3D({ size: 32, seed: 2 })))),
];

