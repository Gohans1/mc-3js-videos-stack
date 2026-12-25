import {
  applyHexTiling, applySheetTexture, applyWorldUV, capTextures, loadModel, loadSky, loadSurface, loadTexture, metreBox, metreTexture, metreUv, normalizeAlbedo, pickPart, repaintAlbedo,
  sanitizeMaterials, scatterModel, standModel,
} from "film-stage/assets";
import { createCompressedOrFallbackTexture } from "film-stage/bc3";
import {
  bakeToStaticTexture, createCanvasTexture, createPaperSheet, createPhotoPrint, createPhotoSnapshot, createSoftSnapshot, createTextPlate, drawFittedText, drawPaperGrain, drawStamp,
  drawTextLines, drawWrappedText,
} from "film-stage/canvas";
import { mulberry32 } from "film-stage/random";
import {
  box, carveOut, createInstancedBoxBatch, createInstancedCopies, createPileGeometry, createTimberGeometry, cutFrom, flattenMeshes, GeometryBatch, hideWithin, shadowed as setShadows,
  splitMeshByPredicate, splitMeshClusters, stripBelow, TimberBuilder, wall,
} from "film-stage/set-kit";
import { buildVehicleRig, createTireContactShadows, createVehicleMotion, driveWaypoints } from "film-stage/vehicle-rig";
import { drawScene } from "golden/side";
import * as THREE from "three";

import { area, checker, daySky, each, floor, look, mesh, pinned, plain, showcase, sunlight, v, type V3 } from "../kit";
import type { Scene } from "../stage";

const kit = area("film-stage", "set-kit");
const sheet = area("film-stage", "canvas");
const asset = area("film-stage", "assets");

function toyCar() {
  const named = (part: THREE.Mesh, name: string) => {
    part.name = (part.material as THREE.Material).name = name;
    return part;
  };
  const root = new THREE.Group().add(
    named(mesh(new THREE.BoxGeometry(1.7, 0.6, 4), plain(0xb3261e, 0.3), [0, 0.65, 0]), "body"),
    named(mesh(new THREE.BoxGeometry(1.4, 0.5, 2), plain(0x20262e, 0.15), [0, 1.2, -0.1]), "cabin"),
    named(mesh(new THREE.BoxGeometry(1.4, 0.15, 0.05), new THREE.MeshStandardMaterial({ color: 0x551111, emissive: 0xff2200, emissiveIntensity: 0.2 }), [0, 0.75, -2.02]), "tail"),
  );
  for (const [x, z] of [[-0.82, 1.25], [0.82, 1.25], [-0.82, -1.25], [0.82, -1.25]] as const) {
    const wheel = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 8).rotateZ(Math.PI / 2);
    root.add(named(mesh(wheel, new THREE.MeshStandardMaterial({ color: 0x33363b, roughness: 0.8, flatShading: true }), [x, 0.34, z]), "tire"));
  }
  return root;
}

const spots = (count: number, at: (i: number) => V3) => Array.from({ length: count }, (_, i) => new THREE.Matrix4().makeTranslation(...at(i)));
const hemisphere = () => new THREE.HemisphereLight(0xffffff, 0x776655, 1);

export const scenes: Scene[] = [
  kit("boxes-and-walls", ["box", "wall", "shadowed", "GeometryBatch", "createInstancedBoxBatch"], ({ scene, camera }) => {
    scene.background = new THREE.Color(0x9fb0c0);
    scene.add(floor(), sunlight(), hemisphere());
    const house = wall(3, 2.2, 0.2, plain(0xd8cdb8), [{ u0: 0.4, u1: 1.2, v0: 0.8, v1: 1.6 }, { u0: 1.8, u1: 2.6, v0: 0, v1: 1.8 }]);
    house.position.set(-1.5, 0, -1);
    scene.add(house);
    box(0.6, 0.5, 0.6, plain(0xb5452e), [0.2, 0, 0.4], scene);
    const batch = createInstancedBoxBatch({ worldMetreUv: true });
    const blue = plain(0x3d6fa0);
    for (let i = 0; i < 5; i++) batch.add([-1.8 + i * 0.3, 0, 0.9], [0.22, 0.2 + i * 0.12, 0.22], blue);
    scene.add(batch.build());
    const welded = new GeometryBatch();
    for (let i = 0; i < 3; i++) welded.add("cone", new THREE.ConeGeometry(0.2, 0.6, 16), 1.2 + i * 0.4, 0.3, 0.9);
    welded.rod("cone", 0.03, v(1.1, 0.7, 0.9), v(2.1, 0.7, 0.9));
    scene.add(...welded.meshes({ cone: [new THREE.MeshStandardMaterial({ vertexColors: true }), 0x55803f] }, "cones"));
    setShadows(scene, { cast: true, receive: true });
    look(camera, [0.6, 2.2, 5.6], [0, 0.8, 0]);
  }),
  kit("timber-and-piles", ["createTimberGeometry", "createPileGeometry", "TimberBuilder"], (stage) => {
    const next = mulberry32(7);
    const wood = plain(0x9b7449, 0.8);
    const jetty = new THREE.Group();
    for (let i = 0; i < 6; i++) jetty.add(mesh(createTimberGeometry(0.28, 0.08, 2.4, next, 0.02), wood, [i * 0.31 - 0.78, 1, 0]));
    for (const x of [-0.8, 0.8]) for (const z of [-0.9, 0.9]) jetty.add(mesh(createPileGeometry(0.12, 1.2, next), wood, [x, 0, z]));
    const rail = new TimberBuilder(3).pile(wood, 0.06, 0.8, [-0.8, 1, 0.9]).pile(wood, 0.06, 0.8, [-0.8, 1, -0.9]).beam(wood, [-0.8, 1.7, -1.1], [-0.8, 1.7, 1.1], 0.09, 0.09);
    return showcase(stage, jetty.add(rail.done("rail")));
  }),
  kit("cutting", ["hideWithin", "carveOut", "cutFrom", "stripBelow", "splitMeshByPredicate", "splitMeshClusters", "flattenMeshes", "createInstancedCopies"], ({ scene, camera }) => {
    scene.background = new THREE.Color(0x9fb0c0);
    scene.add(sunlight(), hemisphere(), floor());
    const ball = (color: number) => mesh(new THREE.SphereGeometry(0.5, 48, 32), new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide }));
    const group = (...parts: THREE.Object3D[]) => {
      const made = new THREE.Group().add(...parts);
      made.updateMatrixWorld(true);
      return made;
    };
    const put = (object: THREE.Object3D, x: number) => {
      object.position.set(x, 0.55, 0);
      scene.add(object);
    };
    put(splitMeshByPredicate(ball(0xd45b3a), (a) => a.y < 0.15).partA, -2.4);
    const carved = group(ball(0x3d8fd6));
    carveOut(carved, new THREE.Box3(v(0, -1, 0), v(1, 1, 1)));
    put(carved, -1.2);
    put(cutFrom(group(ball(0x6aa84f)), new THREE.Box3(v(-1, -1, -1), v(0.1, 1, 1))), 0);
    const halves = splitMeshClusters(ball(0xe0b040), (at) => (at.x > 0 ? "right" : "left"));
    halves.get("left")!.position.x = -0.15;
    halves.get("right")!.position.x = 0.15;
    put(group(...halves.values()), 1.3);
    const lifted = group(ball(0x8d6fc0));
    stripBelow(lifted, 0.1);
    put(lifted, 2.6);
    const cone = group(mesh(new THREE.ConeGeometry(0.15, 0.4, 24), plain(0x333a44)));
    scene.add(createInstancedCopies(flattenMeshes(cone), spots(9, (i) => [(i - 4) * 0.6, 0.2, 1.3]), "cones"));
    const gone = group(mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), plain(0xff00ff), [0, 0.2, 2]));
    scene.add(gone);
    hideWithin(gone, new THREE.Box3(v(-0.5, -1, 1.5), v(0.5, 1, 2.5)));
    look(camera, [0, 2.4, 6.4], [0, 0.4, 0]);
  }),

  sheet(
    "drawn-sheets",
    ["createCanvasTexture", "createPaperSheet", "drawPaperGrain", "drawTextLines", "drawWrappedText", "drawFittedText", "createTextPlate", "drawStamp", "createPhotoPrint", "createCanvas"],
    ({ scene, camera }) => {
      scene.add(floor(plain(0x5d4633, 0.7)), sunlight(0xfff1dc, 2.4, [-2, 5, 2]), hemisphere());
      const lay = (object: THREE.Object3D, x: number, turn = 0) => {
        const flat = new THREE.Group().add(object);
        flat.rotation.set(-Math.PI / 2, 0, turn);
        flat.position.set(x, 0.02, 0);
        scene.add(flat);
      };
      const letter = createPaperSheet(1, 1.4, (pen, w, h) => {
        drawPaperGrain(pen, w, h, { seed: 2 });
        pen.fillStyle = "#222";
        pen.font = `bold ${h * 0.05}px sans-serif`;
        drawWrappedText(pen, "The quick brown fox jumps over the lazy dog", w * 0.1, h * 0.12, w * 0.8, h * 0.06);
        drawTextLines(pen, w * 0.1, h * 0.45, w * 0.8, 7, h * 0.05, { seed: 3 });
        drawStamp(pen, "PAID", w * 0.68, h * 0.84, { shape: "circle", radius: w * 0.13, color: "#b3261e", angleRad: -0.3 });
      }, { curl: 0.05, curlSegments: 12 });
      lay(letter, -1.25, 0.08);
      lay(createTextPlate(1, 0.5, ["EXIT", { text: "platform 9", size: 0.5 }], { bg: "#14532d", color: "#ffffff" }), 0.05);
      const fitted = createCanvasTexture(1, 1, (pen, w, h) => {
        pen.fillStyle = "#e8d8b0";
        pen.fillRect(0, 0, w, h);
        drawFittedText(pen, w * 0.1, h * 0.1, w * 0.8, h * 0.8, ["ONE", "TWO", "THREE"], { color: "#403020" });
      });
      lay(createPhotoPrint(fitted, 1, 1), 1.3, -0.12);
      look(camera, [0, 3.2, 2], [0, 0, 0]);
    },
  ),
  sheet("snapshots", ["bakeToStaticTexture", "createPhotoSnapshot", "createSoftSnapshot"], async ({ renderer, scene, camera }) => {
    const inner = new THREE.Scene();
    inner.background = new THREE.Color(0x3a6a8a);
    inner.add(mesh(new THREE.TorusKnotGeometry(0.6, 0.2, 128, 32), plain(0xe0a040)), sunlight());
    const eye = new THREE.PerspectiveCamera(40, 1, 0.1, 20);
    eye.position.z = 4;
    const build = (into: THREE.Scene) => {
      into.background = new THREE.Color(0x553333);
      into.add(mesh(new THREE.IcosahedronGeometry(1, 0), plain(0x60b080)), sunlight());
      return eye;
    };
    const baked = bakeToStaticTexture(renderer, 256, 256, () => renderer.render(inner, eye));
    const photo = await createPhotoSnapshot(renderer, 256, 256, build);
    const soft = await createSoftSnapshot(renderer, 256, 256, 3, build);
    [baked, photo, soft].forEach(({ texture: map }, i) => scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), new THREE.MeshBasicMaterial({ map })).translateX((i - 1) * 1.75)));
    look(camera, [0, 0, 5.6], [0, 0, 0]);
  }),

  asset("model-tools", ["loadModel", "standModel", "scatterModel", "pickPart", "sanitizeMaterials", "capTextures", "toFloatAttributes", "fixFalseMetals"], async ({ scene, camera }) => {
    scene.background = scene.environment = await daySky();
    const barrel = await loadModel("demo/barrel.glb", { sanitize: { minDielectricRoughness: 0.4 }, dequantize: true });
    sanitizeMaterials(barrel);
    capTextures(barrel, 512);
    standModel(barrel, 1.6);
    const rocks = await loadModel("demo/rocks.glb", "rocks");
    standModel(rocks, 0.4);
    const names: string[] = [];
    rocks.traverse((child) => void ((child as THREE.Mesh).isMesh && child.name && names.push(child.name)));
    const part = pickPart(rocks, names[0]!, { centerXZ: true });
    part.position.set(1.6, 0, 1);
    scene.add(barrel, scatterModel(rocks, { count: 12, radius: 3, seed: 4 }), part, floor(plain(0x8c8474)), sunlight());
    look(camera, [0, 2.2, 6], [0, 0.6, 0]);
  }),
  ...each(["grounded", "sphere"] as const, (backdrop) =>
    asset(`sky/${backdrop}`, ["loadSky", "keyOffSun"], async ({ renderer, scene, camera }) => {
      const sky = await loadSky(renderer, "demo/sky.hdr", { backdrop, cameraHeight: 1.7, groundRadius: 60 });
      sky.apply(scene);
      scene.add(sky.dome);
      scene.add(mesh(new THREE.SphereGeometry(0.7, 64, 48), new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.05 }), [0, 0.7, 0]));
      look(camera, [0, 1.6, 5], [0, 1, 0], 50);
    }),
  ),
  asset("surface", ["loadSurface", "applyHexTiling", "loadTexture", "loadImageBitmap"], async ({ scene, camera }) => {
    scene.background = scene.environment = await daySky();
    const mud = await loadSurface("golden/mud", { repeat: [4, 4], breakTiling: true, normalScale: 1.2 });
    const map = await loadTexture("vault/textures/snow_02/snow_02_diff_2k.jpg", { repeat: [2, 2], maxTextureSize: 512 });
    scene.add(floor(mud, 10), mesh(new THREE.BoxGeometry(1, 1, 1), applyHexTiling(new THREE.MeshStandardMaterial({ map })), [0, 0.5, 0]), sunlight());
    look(camera, [0, 2, 5], [0, 0.2, 0]);
  }),
  asset("metre-uvs", ["metreBox", "metreUv", "applyWorldUV", "metreTexture", "normalizeAlbedo", "repaintAlbedo", "applySheetTexture"], ({ scene, camera }) => {
    scene.background = new THREE.Color(0x9fb0c0);
    scene.add(floor(), sunlight(), hemisphere());
    const one = new THREE.MeshStandardMaterial({ map: metreTexture(checker(4), [2, 2]) });
    scene.add(mesh(metreBox(1, 1, 1), one, [-2.3, 0.5, 0]));
    const tall = new THREE.BoxGeometry(1, 1.4, 0.6);
    metreUv(tall, "box");
    scene.add(mesh(tall, normalizeAlbedo(one.clone(), "#d8b080"), [-0.8, 0.7, 0]));
    scene.add(mesh(applyWorldUV(new THREE.BoxGeometry(1, 0.8, 1), { size: [1, 0.8, 1], density: 1, seed: 3 }), repaintAlbedo(one.clone(), "#3f7fbf", { contrast: 0.8 }), [0.7, 0.4, 0]));
    scene.add(applySheetTexture(new THREE.Group().add(mesh(metreBox(0.8, 0.8, 0.8), one.clone(), [2.1, 0.4, 0]))));
    look(camera, [0, 1.8, 5.4], [0, 0.5, 0]);
  }),
  area("film-stage", "bc3")("compressed", ["createCompressedOrFallbackTexture", "encodeBC3", "encodeBC3Rows", "bc3ByteLength", "supportsBC3"], (stage) => {
    const pixels = (checker(8, 256).image as HTMLCanvasElement).getContext("2d")!.getImageData(0, 0, 256, 256);
    pinned(stage, createCompressedOrFallbackTexture(pixels.data, 256, 256, stage.renderer, { colorSpace: THREE.SRGBColorSpace }));
  }),

  area("film-stage", "vehicle-rig")(
    "rig-and-motion",
    ["buildVehicleRig", "createVehicleMotion", "createTireContactShadows", "driveWaypoints", "findWheelSpecs"],
    async ({ renderer, scene, camera }) => {
      scene.background = scene.environment = await daySky();
      const rig = buildVehicleRig(toyCar(), { name: "toy", length: 4, tires: /tire/, tail: /tail/ });
      const shade = createTireContactShadows(rig.wheels);
      scene.add(rig.group, floor(plain(0x6a6c70), 60), shade.group, sunlight(0xfff0dc, 3, [6, 8, 4], 9));
      const motion = createVehicleMotion(rig, [driveWaypoints(0, 4, [{ t: 0, v: 3, z: -4 }, { t: 2, v: 3 }, { t: 4, v: 0 }])]);
      return (t) => {
        motion.at(t);
        shade.update();
        const { z } = rig.group.position;
        look(camera, [5, 2.4, z + 5], [0, 0.6, z]);
        camera.updateMatrixWorld();
        drawScene(renderer, scene, camera);
      };
    },
    [1, 3.2],
  ),
];
