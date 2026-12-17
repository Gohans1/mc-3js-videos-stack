import { bindInstancedMesh, bindMeshes, createPhysicsTrack, verifyRewind } from "film-physics/play";
import type { PhysicsTrack } from "film-physics/types";
import { disposeObject3D } from "film-props/shared";
import { makeTitles } from "film-stage/titles";
import { canvas, config, done, log, still } from "live-studio/lab";
import * as THREE from "three";

import {
  applySetLight,
  createEnvironment,
  createHighlight,
  createPhysicalMaterial,
  setupLookdev,
} from "../src/lookdev";
import trackData from "./physics-track.json";

const cfg = await config();
const element = canvas();
if (!(element instanceof HTMLCanvasElement)) throw new Error("The lab has no render canvas");

const scene = new THREE.Scene();
scene.background = new THREE.Color("#1d232c");
const camera = new THREE.PerspectiveCamera(44, cfg.W / cfg.H, 0.05, 100);
camera.position.set(1.85, 1.62, 4.45);
camera.lookAt(-0.08, 0.92, 0.55);
scene.add(camera);

const lookdev = setupLookdev({
  canvas: element,
  width: cfg.W,
  height: cfg.H,
  scene,
  camera,
  draft: true,
  profile: "cinematic",
  lighting: { target: [-0.08, 0.92, 0.55], distance: 16, shadowExtent: 5 },
});
let env: ReturnType<typeof createEnvironment> | undefined;
let doorHighlight: ReturnType<typeof createHighlight> | undefined;
let titles: ReturnType<typeof makeTitles> | undefined;

try {
env = createEnvironment(lookdev.renderer, { preset: "interior-warm" });
scene.environment = env.texture;
scene.environmentIntensity = 0.6;

applySetLight(
  lookdev.lightingRig,
  {
    key: {
      color: "#ffd9a8",
      intensity: 5.2,
      azimuth: 205,
      elevation: 26,
      castShadow: true,
      shadowExtent: 5,
      shadowRadius: 2.2,
    },
    fill: { color: "#9db8db", intensity: 1.15, azimuth: 35, elevation: 32 },
    rim: { color: "#ffe5c2", intensity: 1.5, azimuth: 168, elevation: 18 },
    hemi: { sky: "#b8cbe0", ground: "#3b2c20", intensity: 0.45 },
  },
  [-0.08, 0.92, 0.55],
);

const concreteMat = createPhysicalMaterial("concrete", { color: "#5d6268", roughness: 0.78 });
const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(14, 0.2, 14), concreteMat);
floorMesh.position.set(0, -0.1, 0);
floorMesh.receiveShadow = true;
scene.add(floorMesh);

const plasterMat = createPhysicalMaterial("matte-plaster", { color: "#4d5560", roughness: 0.9 });
const leftWall = new THREE.Mesh(new THREE.BoxGeometry(4.0, 3.6, 0.14), plasterMat);
leftWall.position.set(-2.56, 1.8, 0);
leftWall.castShadow = true;
leftWall.receiveShadow = true;

const rightWall = new THREE.Mesh(new THREE.BoxGeometry(4.0, 3.6, 0.14), plasterMat);
rightWall.position.set(2.56, 1.8, 0);
rightWall.castShadow = true;
rightWall.receiveShadow = true;

const headerWall = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.42, 0.14), plasterMat);
headerWall.position.set(0, 2.89, 0);
headerWall.castShadow = true;
headerWall.receiveShadow = true;

const backHallWall = new THREE.Mesh(
  new THREE.BoxGeometry(8, 4.5, 0.2),
  createPhysicalMaterial("matte-plaster", { color: "#d6b892", roughness: 0.85 }),
);
backHallWall.position.set(0, 2.25, -3.2);
backHallWall.receiveShadow = true;
scene.add(leftWall, rightWall, headerWall, backHallWall);

const frameMat = createPhysicalMaterial("raw-wood", { color: "#5c3b23", roughness: 0.74 });
const frameHinge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.13, 0.16), frameMat);
frameHinge.position.set(-0.52, 1.053, 0);
frameHinge.castShadow = true;
frameHinge.receiveShadow = true;

const frameLatch = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.13, 0.16), frameMat);
frameLatch.position.set(0.52, 1.053, 0);
frameLatch.castShadow = true;
frameLatch.receiveShadow = true;

const frameLintel = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.08, 0.16), frameMat);
frameLintel.position.set(0, 2.138, 0);
frameLintel.castShadow = true;
frameLintel.receiveShadow = true;

const brassMat = createPhysicalMaterial("brass", { color: "#b8903e", roughness: 0.34 });
const thresholdMat = createPhysicalMaterial("brushed-metal", { color: "#4e4130", roughness: 0.58, metalness: 0.65 });
const kickPlateMat = createPhysicalMaterial("raw-wood", { color: "#8c6d36", metalness: 0.45, roughness: 0.58 });
const thresholdStrip = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.004, 0.14), thresholdMat);
thresholdStrip.position.set(0, 0.002, 0);
thresholdStrip.receiveShadow = true;

const strikePlate = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.12, 0.036), brassMat);
strikePlate.position.set(0.478, 1.033, 0);
scene.add(frameHinge, frameLatch, frameLintel, thresholdStrip, strikePlate);

for (const y of [0.35, 1.03, 1.75]) {
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.08, 12), brassMat);
  barrel.position.set(-0.45, y, 0.028);
  barrel.castShadow = true;
  scene.add(barrel);
}

const stopBumper = new THREE.Mesh(
  new THREE.BoxGeometry(0.16, 0.12, 0.08),
  createPhysicalMaterial("rubber", { color: "#1d1f24", roughness: 0.85 }),
);
stopBumper.position.set(-0.611, 0.06, 0.654);
stopBumper.rotation.y = -Math.PI * 0.56;
stopBumper.castShadow = true;
stopBumper.receiveShadow = true;
const stopPin = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.026, 0.1, 16), brassMat);
stopPin.position.set(-0.635, 0.05, 0.688);
stopPin.castShadow = true;
scene.add(stopBumper, stopPin);

const doorGroup = new THREE.Group();
const doorWoodMat = createPhysicalMaterial("polished-wood", { color: "#7d4c2a", roughness: 0.45 });
const doorTrimMat = createPhysicalMaterial("raw-wood", { color: "#643b1e", roughness: 0.86 });
const doorSlab = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.05, 0.05), doorWoodMat);
doorSlab.castShadow = true;
doorSlab.receiveShadow = true;

const topPanelFront = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.7, 0.012), doorTrimMat);
topPanelFront.position.set(0, 0.44, 0.029);
topPanelFront.castShadow = true;
topPanelFront.receiveShadow = true;

const topPanelBack = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.7, 0.012), doorTrimMat);
topPanelBack.position.set(0, 0.44, -0.029);
topPanelBack.castShadow = true;
topPanelBack.receiveShadow = true;

const botPanelFront = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.64, 0.012), doorTrimMat);
botPanelFront.position.set(0, -0.4, 0.029);
botPanelFront.castShadow = true;
botPanelFront.receiveShadow = true;

const botPanelBack = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.64, 0.012), doorTrimMat);
botPanelBack.position.set(0, -0.4, -0.029);
botPanelBack.castShadow = true;
botPanelBack.receiveShadow = true;

const kickPlateFront = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.18, 0.006), kickPlateMat);
kickPlateFront.position.set(0, -0.92, 0.026);
kickPlateFront.castShadow = true;

const kickPlateBack = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.18, 0.006), kickPlateMat);
kickPlateBack.position.set(0, -0.92, -0.026);
kickPlateBack.castShadow = true;

const handleRose = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.072, 16), brassMat);
handleRose.rotation.x = Math.PI / 2;
handleRose.position.set(0.36, -0.04, 0);

const handleLeverFront = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.022), brassMat);
handleLeverFront.position.set(0.32, -0.04, 0.048);
const handleLeverBack = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.022), brassMat);
handleLeverBack.position.set(0.32, -0.04, -0.048);

doorGroup.add(
  doorSlab,
  topPanelFront,
  topPanelBack,
  botPanelFront,
  botPanelBack,
  kickPlateFront,
  kickPlateBack,
  handleRose,
  handleLeverFront,
  handleLeverBack,
);
scene.add(doorGroup);

const crateMesh = new THREE.Mesh(
  new THREE.BoxGeometry(0.34, 0.34, 0.28),
  createPhysicalMaterial("raw-wood", { color: "#b68c5d", roughness: 0.88 }),
);
crateMesh.castShadow = true;
crateMesh.receiveShadow = true;
const crateTape = new THREE.Mesh(
  new THREE.BoxGeometry(0.348, 0.045, 0.288),
  createPhysicalMaterial("matte-plastic", { color: "#d5be95", roughness: 0.55 }),
);
crateMesh.add(crateTape);

const parcelMesh = new THREE.Mesh(
  new THREE.BoxGeometry(0.26, 0.24, 0.22),
  createPhysicalMaterial("raw-wood", { color: "#8c613a", roughness: 0.82 }),
);
parcelMesh.castShadow = true;
parcelMesh.receiveShadow = true;
scene.add(crateMesh, parcelMesh);

const track = trackData as unknown as PhysicsTrack;
const player = createPhysicsTrack(track);
const splinterNames = player.groups.splinters ?? [];
const splintersMesh = new THREE.InstancedMesh(
  new THREE.BoxGeometry(1, 1, 1),
  createPhysicalMaterial("raw-wood", { color: "#c99a63", roughness: 0.78 }),
  Math.max(1, splinterNames.length),
);
splintersMesh.castShadow = true;
splintersMesh.receiveShadow = true;
scene.add(splintersMesh);

const updateMeshes = bindMeshes(player, {
  door: doorGroup,
  crate_box: crateMesh,
  parcel_box: parcelMesh,
});
const updateSplinters = bindInstancedMesh(player, "splinters", splintersMesh);

const breakEvent = player.firstEvent({ kind: "break" });
const stopEvent = player.firstEvent({ kind: "stop" });
const breakT = breakEvent?.t ?? 0.25;
const stopT = stopEvent?.t ?? 0.54;

doorHighlight = createHighlight(doorGroup, { color: "#ffaa3b", intensity: 0.24 });
const stopSpan = [{ start: stopT - 0.015, end: stopT + 0.16, rampIn: 0.015, rampOut: 0.12 }];

const labels = [
  {
    kind: "text",
    preset: null,
    text: "DOOR KICK-IN · FILM-PHYSICS",
    font: "sans",
    weight: 700,
    x: 0.5,
    y: 0.08,
    from: 0,
    to: 3,
    size: 36,
    color: "#f4f6f8",
    stroke: { color: "#0b0e14", width: 5 },
  },
  {
    kind: "text",
    preset: null,
    text: `LATCH SNAP ${breakT.toFixed(2)}s · WALL STOP ${stopT.toFixed(2)}s`,
    font: "sans",
    weight: 600,
    x: 0.5,
    y: 0.86,
    from: breakT,
    to: 3,
    size: 26,
    color: "#ffe475",
    stroke: { color: "#0b0e14", width: 4 },
  },
];
titles = makeTitles(lookdev.renderer, cfg.W, cfg.H, { items: labels });
await titles.ready;

const draw = (t: number) => {
  updateMeshes(t);
  updateSplinters(t);
  doorHighlight!.apply(t, stopSpan);
  lookdev.post.render(camera);
  titles!(labels, t, camera, undefined, undefined);
};

const tClosed = 0.1;
const tKick = breakT + 0.11;
const tWallStop = stopT;
const tSettled = 1.95;

  verifyRewind(draw, () => element.toDataURL(), [tClosed, tKick, tWallStop, tSettled]);
  await log(
    `verifyRewind passed across [${[tClosed, tKick, tWallStop, tSettled].map((v) => v.toFixed(3)).join(", ")}]`,
  );
  for (const [name, t] of [
    ["closed", tClosed],
    ["kick", tKick],
    ["wall-stop", tWallStop],
    ["settled", tSettled],
  ] as const) {
    draw(t);
    await still(`physics-${name}.png`, element);
  }
  await done();
} finally {
  titles?.disposeTitles();
  doorHighlight?.dispose();
  disposeObject3D(scene);
  env?.dispose();
  lookdev.dispose();
}
