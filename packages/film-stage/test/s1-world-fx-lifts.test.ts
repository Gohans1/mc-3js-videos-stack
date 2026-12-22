import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { LightProbeGridWebGL } from "three/addons/lighting/LightProbeGridWebGL.js";

import {
  applySheetTexture,
  fixFalseMetals,
  metreTexture,
  normalizeAlbedo,
  repaintAlbedo,
} from "../src/assets";
import {
  applyIblDiffuseScale,
  bakeRoomField,
  createPolishedProbe,
  followRoomFields,
  furnishRoomField,
  mirrorRoomProbe,
} from "../src/bounce";
import {
  bakePoolGlow,
  bakeToeGlow,
  createDeskShade,
  createFloorShade,
  createFootShadows,
  createRoundShade,
  createSoftSpots,
  createTableShade,
} from "../src/contact";
import { buildImpostorForest, type ImpostorAtlas, type ImpostorSubject } from "../src/forest";
import * as stageLookdev from "../src/lookdev";
import { hasMaterialHook } from "../src/material-hooks";
import {
  AIR_CUSHION_GLOW,
  createAirCushion,
  createMuzzleFlash,
  createPuffCloud,
  createSandBurst,
  createWaterSplashes,
  createWaterSpray,
  popInEnvelope,
} from "../src/particles";
import {
  createTimberGeometry,
  GeometryBatch,
  splitMeshClusters,
  TimberBuilder,
} from "../src/set-kit";
import {
  applyGrazingSilhouetteFade,
  applyJointedGrout,
  applyRoadPaint,
  applySeaTimber,
  applyWeatherStreaks,
  createGlassEdge,
  createLiquidMeniscus,
  createRoomGlass,
  createSafetyDots,
  createStoneSlab,
  RoomPaneBatch,
} from "../src/surfaces";

function makeSolidDataTexture(r: number, g: number, b: number, a = 255): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

describe("stream 1 film-stage world, contact, bounce, particles, set-kit, assets, surfaces", () => {
  test("contact helpers and forest chunked impostors", () => {
    const root = new THREE.Group();
    const spots = createSoftSpots(4);
    spots.set(0, [1, 0.01, -1], 0.8, 1.2, 0.4, 0.75);
    expect(spots.mesh.count).toBe(4);
    spots.dispose();

    const toe = bakeToeGlow(root, 2, 1, 1.2);
    expect(toe.mesh.count).toBe(4);
    toe.dispose();

    const pool = bakePoolGlow(root, "pool", 0.9, [{ at: [0, 0.01, 0], w: 1, d: 1 }]);
    expect(pool.mesh.count).toBe(1);
    pool.dispose();

    const desk = createDeskShade(1.2, 0.6);
    expect(desk.userData.film).toBe(true);
    desk.geometry.dispose();
    desk.material.dispose();

    const round = createRoundShade(0.3, 0.005, 0.8);
    expect(round.position.y).toBeCloseTo(0.005, 5);
    round.geometry.dispose();

    const table = createTableShade(1, 0.8, (ctx) => {
      ctx.fillRect(-0.1, -0.1, 0.2, 0.2);
    });
    expect(table.userData.film).toBe(true);
    table.geometry.dispose();
    table.material.map?.dispose();
    table.material.dispose();

    const chair = new THREE.Group();
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.1), new THREE.MeshBasicMaterial());
    leg.position.set(0.3, 0.25, 0.3);
    chair.add(leg);
    createFloorShade(chair);
    expect(chair.children.some((c) => c.userData.film)).toBe(true);

    const rig = new THREE.Group();
    const lFoot = new THREE.Object3D();
    lFoot.name = "mixamorigLeftFoot";
    const lToe = new THREE.Object3D();
    lToe.name = "mixamorigLeftToeBase";
    const rFoot = new THREE.Object3D();
    rFoot.name = "mixamorigRightFoot";
    const rToe = new THREE.Object3D();
    rToe.name = "mixamorigRightToeBase";
    rig.add(lFoot, lToe, rFoot, rToe);
    const footShadows = createFootShadows(rig, root);
    footShadows.follow(0);
    footShadows.hide();
    footShadows.dispose();

    const tex = makeSolidDataTexture(90, 140, 70);
    const atlas: ImpostorAtlas = {
      colour: tex,
      normal: tex,
      rows: 1,
      around: 8,
      tilts: [4, 26, 58],
      cellSize: 64,
      dispose() {
        tex.dispose();
      },
    };
    const subjects: ImpostorSubject[] = [
      {
        name: "oak",
        parts: [{ geometry: new THREE.BoxGeometry(1, 2, 1), material: new THREE.MeshStandardMaterial() }],
        height: 4,
        width: 2.5,
      },
    ];
    const forest = buildImpostorForest(
      {} as THREE.WebGLRenderer,
      subjects,
      [
        { x: 0, y: 0, z: 0, turn: 0.2, size: 1, kind: 0, tone: 0.9 },
        { x: 120, y: 0, z: 0, turn: 1.1, size: 1.2, kind: 0, tone: 1.1 },
      ],
      { atlas, chunkSize: 64, fadeStart: 20, fadeEnd: 60 },
    );
    expect(forest.group.children.length).toBe(2);
    forest.update(3.5);
    expect(forest.uniforms.uTime.value).toBeCloseTo(3.5, 5);
    forest.setFadeRange(15, 45);
    expect(forest.uniforms.uFade.value.x).toBe(15);
    expect(forest.uniforms.uFade.value.y).toBe(45);
    forest.dispose();
    subjects[0]!.parts[0]!.geometry.dispose();
    subjects[0]!.parts[0]!.material.dispose();
    tex.dispose();
  });

  test("bounce multi-room fields, uIblDiffuse, polished probe, and non-shrinking room grid", () => {
    const roomRoot = new THREE.Group();
    const insideMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.5, 0.5),
      new THREE.MeshStandardMaterial({ name: "chair" }),
    );
    const outsideMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.5, 0.5),
      insideMesh.material,
    );
    outsideMesh.position.set(10, 0, 10);
    roomRoot.add(insideMesh, outsideMesh);

    const setRoom = furnishRoomField(roomRoot, {
      min: [-2, 0, -2],
      max: [2, 3, 2],
      probe: [0, 1.5, 0],
    });
    expect(insideMesh.material).not.toBe(outsideMesh.material);
    const insideMat = insideMesh.material as THREE.MeshStandardMaterial;
    expect(hasMaterialHook(insideMat, "room-ibl-diffuse")).toBe(true);
    expect((insideMat.userData.iblDiffuse as { value: number }).value).toBe(1);

    const dummyReflection = {
      texture: makeSolidDataTexture(255, 255, 255),
      dispose() {},
    };
    setRoom({ grid: {} as never, reflection: dummyReflection, box: new THREE.Box3(), dispose() {} });
    expect((insideMat.userData.iblDiffuse as { value: number }).value).toBe(0);
    setRoom(null);
    expect((insideMat.userData.iblDiffuse as { value: number }).value).toBe(1);

    const prop = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.2, 0.2),
      new THREE.MeshStandardMaterial(),
    );
    const followProp = followRoomFields(prop);
    followProp({ grid: {} as never, reflection: dummyReflection, box: new THREE.Box3(), dispose() {} });
    expect(((prop.material as THREE.MeshStandardMaterial).userData.iblDiffuse as { value: number }).value).toBe(0);

    const probeMat = new THREE.MeshStandardMaterial();
    expect(createPolishedProbe).toBe(mirrorRoomProbe);
    mirrorRoomProbe(probeMat, {
      boxMin: new THREE.Vector3(-2, 0, -2),
      boxMax: new THREE.Vector3(2, 3, 2),
      probePos: new THREE.Vector3(0, 1, 0),
    });
    expect(hasMaterialHook(probeMat, "polished-mirror-probe")).toBe(true);

    const origBake = LightProbeGridWebGL.prototype.bake;
    LightProbeGridWebGL.prototype.bake = function mockBake() {};
    const fakeRenderer = {
      setRenderTarget() {},
      getRenderTarget: () => null,
      compile() {},
    } as unknown as THREE.WebGLRenderer;
    const pmremOrig = THREE.PMREMGenerator.prototype.fromScene;
    const compileOrig = THREE.PMREMGenerator.prototype.compileCubemapShader;
    const disposeOrig = THREE.PMREMGenerator.prototype.dispose;
    THREE.PMREMGenerator.prototype.fromScene = () =>
      ({ texture: makeSolidDataTexture(200, 200, 200), dispose() {} }) as unknown as THREE.WebGLRenderTarget;
    THREE.PMREMGenerator.prototype.compileCubemapShader = () => {};
    THREE.PMREMGenerator.prototype.dispose = () => {};
    const scene = new THREE.Scene();
    try {
      const roomField = bakeRoomField(fakeRenderer, scene, {
        min: [-2, 0, -2],
        max: [2, 3, 2],
        probe: [0, 1.5, 0],
        spacing: 1,
        lampsInBounce: 0.4,
      });
      expect(roomField.grid.grid.boundingBox.min.x).toBeLessThanOrEqual(-2);
      expect(roomField.grid.grid.boundingBox.max.x).toBeGreaterThanOrEqual(2);
      roomField.dispose();
    } finally {
      LightProbeGridWebGL.prototype.bake = origBake;
      THREE.PMREMGenerator.prototype.fromScene = pmremOrig;
      THREE.PMREMGenerator.prototype.compileCubemapShader = compileOrig;
      THREE.PMREMGenerator.prototype.dispose = disposeOrig;
    }

    const iblMat = new THREE.MeshStandardMaterial();
    const uIbl = applyIblDiffuseScale(iblMat, 0.25);
    expect(uIbl.value).toBeCloseTo(0.25, 5);
    iblMat.dispose();
    probeMat.dispose();
    insideMat.dispose();
    (outsideMesh.material as THREE.MeshStandardMaterial).dispose();
    (prop.material as THREE.MeshStandardMaterial).dispose();
    dummyReflection.texture.dispose();
  });

  test("particles createPuffCloud, createWaterSplashes, createSandBurst, createWaterSpray, muzzleFlash, airCushion", () => {
    const puffs = createPuffCloud({ maxCount: 8, haze: "#788894" });
    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    cam.position.set(0, 2, 5);
    cam.updateMatrixWorld();
    puffs.light(cam, new THREE.Vector3(0, 1, 0));
    const list = [
      { x: 0, y: 1, z: 3, size: 1, opacity: 0.7, seed: 1, age: 0.5, soot: 0.1 },
      { x: 0, y: 1, z: -2, size: 1, opacity: 0.7, seed: 2, age: 0.5, soot: 0.8 },
    ];
    puffs.set(list, cam.position);
    expect(puffs.mesh.count).toBe(2);
    expect(puffs.mesh.visible).toBe(true);
    expect(puffs.material.uniforms.uLit!.value.toArray()).toEqual([1.12, 0.95, 0.74]);
    puffs.dispose();
    const snow = createPuffCloud({ litColor: "#ffffff", shadeColor: "#8090a0" });
    expect(snow.material.uniforms.uLit!.value.getHexString()).toBe("ffffff");
    expect(snow.material.uniforms.uShade!.value.getHexString()).toBe("8090a0");
    snow.dispose();

    const splashes = createWaterSplashes({ maxSplashes: 4, dropsPerSplash: 24 });
    expect(hasMaterialHook(splashes.dropsMesh.material, "film-stage-water-splash-4")).toBe(true);
    splashes.set([{ x: 1, z: -1, age: 0.2, strength: 1 }]);
    expect(splashes.group.visible).toBe(true);
    splashes.set([]);
    expect(splashes.group.visible).toBe(false);
    splashes.dispose();

    const burst = createSandBurst({
      hits: [{ t: 1.0, x: 0, z: 0, speed: 12, bulk: 0.4 }],
      centre: { x: 0, z: 0 },
      heightAt: () => 0,
      grainCount: 20,
      clodCount: 8,
      puffCount: 6,
    });
    burst.update(1.25);
    const mA = new THREE.Matrix4();
    const grainsMesh = burst.group.children[0] as THREE.InstancedMesh;
    grainsMesh.getMatrixAt(0, mA);
    burst.update(3.0);
    burst.update(1.25);
    const mB = new THREE.Matrix4();
    grainsMesh.getMatrixAt(0, mB);
    expect(mA.elements).toEqual(mB.elements);
    burst.dispose();

    const spray = createWaterSpray({ maxBursts: 2, dropsPerBurst: 24, puffsPerBurst: 4 });
    spray.set([{ x: 0, z: 0, age: 0.15, strength: 1, dirX: 1, dirZ: 0 }]);
    expect(spray.group.visible).toBe(true);
    spray.dispose();

    const flash = createMuzzleFlash();
    flash.set(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), 0.8, 3, 0.5, 1.2);
    expect(flash.sprite.visible).toBe(true);
    expect(flash.light.intensity).toBeGreaterThan(0);
    flash.dispose();

    const cushion = createAirCushion({ color: AIR_CUSHION_GLOW.air, maxStreaks: 16 });
    cushion.update(0.1, new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(0, 1, 0), {
      streakCount: 8,
    });
    expect(popInEnvelope(0.08, 0, 0.16)).toBeGreaterThan(1);
    expect(cushion.hoop.mesh.visible).toBe(true);
    expect(cushion.streaks.mesh.count).toBe(8);
    cushion.dispose();
  });

  test("set-kit GeometryBatch, TimberBuilder, splitMeshClusters and assets + surfaces lifts", () => {
    const batch = new GeometryBatch();
    batch.box("stone", 2, 1, 1, 0, 0, 0);
    batch.wall("stone", -1, 1, 0, 2, 0.5);
    const mat = new THREE.MeshStandardMaterial({ name: "stone" });
    const meshes = batch.meshes({ stone: [mat, "#aaaaaa"] }, "building");
    expect(meshes).toHaveLength(1);
    expect(meshes[0]!.geometry.getAttribute("color")).toBeDefined();
    meshes[0]!.geometry.dispose();

    const builder = new TimberBuilder(7);
    const gTimber = createTimberGeometry(0.15, 0.15, 2.0, builder.next);
    expect(gTimber.getAttribute("position").count).toBeGreaterThan(0);
    gTimber.dispose();
    const built = builder.timber(mat, 0.15, 0.15, 2, [0, 1, 0]).pile(mat, 0.4, 0.8, [1, 0, 0]).done("pier");
    expect(built.children).toHaveLength(1);
    (built.children[0] as THREE.Mesh).geometry.dispose();

    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
    const clusters = splitMeshClusters(box, (c) => (c.y >= 0 ? "top" : "bottom"));
    expect(clusters.has("top")).toBe(true);
    expect(clusters.has("bottom")).toBe(true);
    box.geometry.dispose();

    const falseMetalMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.2 }),
    );
    fixFalseMetals(falseMetalMesh, 0.85);
    expect((falseMetalMesh.material as THREE.MeshStandardMaterial).metalness).toBe(0);
    expect((falseMetalMesh.material as THREE.MeshStandardMaterial).roughness).toBeCloseTo(0.85, 5);
    falseMetalMesh.geometry.dispose();
    falseMetalMesh.material.dispose();

    const normTex = makeSolidDataTexture(64, 64, 64);
    const normMat = new THREE.MeshStandardMaterial({ map: normTex });
    normalizeAlbedo(normMat, "#ffffff");
    expect(normMat.color.r).toBeGreaterThan(1);
    const repainted = repaintAlbedo(normMat, "#804020", { size: 8, contrast: 1.1 });
    expect(repainted.map).toBeDefined();
    repainted.map?.dispose();
    normTex.dispose();
    normMat.dispose();

    const noUvGroup = new THREE.Group();
    const rawGeo = new THREE.BoxGeometry(1, 1, 1);
    rawGeo.deleteAttribute("uv");
    noUvGroup.add(new THREE.Mesh(rawGeo, mat));
    applySheetTexture(noUvGroup);
    expect((noUvGroup.children[0] as THREE.Mesh).geometry.getAttribute("uv")).toBeDefined();
    (noUvGroup.children[0] as THREE.Mesh).geometry.dispose();

    const texRepeat = metreTexture(makeSolidDataTexture(200, 200, 200), [2, 3]);
    expect(texRepeat.repeat.x).toBe(2);
    expect(texRepeat.repeat.y).toBe(3);
    texRepeat.dispose();

    const meniscus = createLiquidMeniscus({ radius: 0.04, bottomY: 0.01, topY: 0.08 });
    expect(meniscus.bodyMesh.geometry.getAttribute("position").count).toBeGreaterThan(0);
    expect(meniscus.capMesh.geometry.getAttribute("position").count).toBeGreaterThan(0);
    meniscus.dispose();

    const edge = createGlassEdge({
      profile: [
        [0.04, 0],
        [0.04, 0.14],
      ],
    });
    expect(edge.mesh.geometry.getAttribute("position").count).toBeGreaterThan(0);
    edge.dispose();
    const dots = createSafetyDots({ width: 1.2, pitch: 0.026 });
    expect(dots.mesh.geometry.getAttribute("position").count).toBeGreaterThan(0);
    dots.dispose();

    const panes = new RoomPaneBatch();
    panes.add(0, 2, 0, 1.5, 2.0, 1);
    const roomMat = createRoomGlass({ roomDepth: 3.5 });
    const paneMesh = panes.mesh(roomMat);
    expect(paneMesh.geometry.getAttribute("aRoom")).toBeDefined();
    expect(hasMaterialHook(roomMat, "rayboxed-room-glass")).toBe(true);
    paneMesh.geometry.dispose();
    roomMat.dispose();

    applyWeatherStreaks(mat);
    expect(hasMaterialHook(mat, "weather-streaks")).toBe(true);
    applyJointedGrout(mat, { slabSize: 2 });
    expect(hasMaterialHook(mat, "jointed-grout")).toBe(true);
    applyRoadPaint(mat, { stopX: -20 });
    expect(hasMaterialHook(mat, "road-paint-wear")).toBe(true);
    applyGrazingSilhouetteFade(mat, { low: 0.08, high: 0.4 });
    expect(hasMaterialHook(mat, "grazing-silhouette-fade")).toBe(true);

    const timberMat = new THREE.MeshStandardMaterial();
    const seaTimber = applySeaTimber(timberMat);
    seaTimber.setDent(0.2, -0.3, 0.1, 0.05);
    seaTimber.setGlow(0.4);
    expect(seaTimber.glow.value).toBeCloseTo(0.4, 5);
    timberMat.dispose();

    const groutA = applyJointedGrout(new THREE.MeshStandardMaterial(), { origin: [0, 0] });
    const groutB = applyJointedGrout(new THREE.MeshStandardMaterial(), { origin: [5, -3] });
    expect(groutA.customProgramCacheKey()).toBe(groutB.customProgramCacheKey());
    const shaderGroutB = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    groutB.onBeforeCompile(shaderGroutB, {} as THREE.WebGLRenderer);
    expect((shaderGroutB.uniforms.uGroutOrigin!.value as THREE.Vector2).x).toBe(5);
    groutA.dispose();
    groutB.dispose();

    const roadA = applyRoadPaint(new THREE.MeshStandardMaterial(), { stopX: -10, zebraRange: [-15, -12] });
    const roadB = applyRoadPaint(new THREE.MeshStandardMaterial(), { stopX: -25, zebraRange: [-30, -27] });
    expect(roadA.customProgramCacheKey()).toBe(roadB.customProgramCacheKey());
    const shaderRoadB = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    roadB.onBeforeCompile(shaderRoadB, {} as THREE.WebGLRenderer);
    expect(shaderRoadB.uniforms.uStopX?.value).toBe(-25);
    expect((shaderRoadB.uniforms.uZebraRange!.value as THREE.Vector2).x).toBe(-30);
    roadA.dispose();
    roadB.dispose();

    const timberA = new THREE.MeshStandardMaterial();
    const timberB = new THREE.MeshStandardMaterial();
    applySeaTimber(timberA, { deckY: 0.9, tideRange: [0.2, 0.5] });
    applySeaTimber(timberB, { deckY: 1.8, tideRange: [0.4, 0.9] });
    expect(timberA.customProgramCacheKey()).toBe(timberB.customProgramCacheKey());
    const shaderTimberB = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    timberB.onBeforeCompile(shaderTimberB, {} as THREE.WebGLRenderer);
    expect(shaderTimberB.uniforms.uTimberDeckY?.value).toBeCloseTo(1.8, 5);
    expect((shaderTimberB.uniforms.uTimberTide!.value as THREE.Vector3).y).toBeCloseTo(0.9, 5);
    timberA.dispose();
    timberB.dispose();

    const slabMat = new THREE.MeshStandardMaterial({ color: "#999999" });
    applyJointedGrout(slabMat);
    const slab = createStoneSlab(slabMat, { width: 1.2, depth: 0.8 });
    expect(hasMaterialHook(slabMat, "jointed-grout")).toBe(true);
    slab.geometry.dispose();
    slabMat.dispose();
    mat.dispose();

    expect(typeof stageLookdev.buildImpostorForest).toBe("function");
    expect(typeof stageLookdev.bakeContactShade).toBe("function");
    expect(typeof stageLookdev.createPuffCloud).toBe("function");
    expect(typeof stageLookdev.createAcaciaTree).toBe("function");
  });
});
