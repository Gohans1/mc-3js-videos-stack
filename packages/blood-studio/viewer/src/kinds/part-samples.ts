import type { SheepSpot } from "film-props/farm";
import * as THREE from "three";

const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const painted = (color: THREE.ColorRepresentation, roughness = 0.7) => new THREE.MeshStandardMaterial({ color, roughness });

function block(w: number, h: number, d: number, color: THREE.ColorRepresentation, y = h / 2): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), painted(color));
  mesh.position.y = y;
  return mesh;
}

const car = (color: THREE.ColorRepresentation) => new THREE.Group().add(block(1.8, 0.7, 4.3, color, 0.65), block(1.55, 0.55, 2.1, "#20242a", 1.27));

const FLOCK: SheepSpot[] = Array.from({ length: 9 }, (_, i) => ({
  x: (i % 3) * 1.5 + (i % 2) * 0.4,
  z: Math.floor(i / 3) * 1.6,
  yaw: i * 1.3,
  pose: (["graze", "browse", "alert"] as const)[i % 3]!,
}));

const TREES = Array.from({ length: 9 }, (_, i) => ({ x: i * 2.4, z: (i % 3) * 1.4, height: 5 + (i % 4) * 0.7, yaw: i }));

const LOOSE_CORD = [at(-0.3, 0.01, 0.1), at(-0.12, 0.01, -0.08), at(0.02, 0.06, 0.04), at(0.14, 0.01, 0.1), at(0.3, 0.01, -0.06)];

function painting(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 400;
  const paint = canvas.getContext("2d")!;
  const band = (top: string, bottom: string, from: number, to: number) => {
    const fill = paint.createLinearGradient(0, from, 0, to);
    fill.addColorStop(0, top);
    fill.addColorStop(1, bottom);
    paint.fillStyle = fill;
  };
  band("#6f93b5", "#f0d9b0", 0, 250);
  paint.fillRect(0, 0, 640, 250);
  for (const [height, top, bottom] of [[210, "#7d8fa0", "#93a0a2"], [260, "#5d7a5a", "#7d8f56"], [320, "#3f5a34", "#2a3d24"]] as const) {
    band(top, bottom, height, height + 110);
    paint.beginPath();
    paint.moveTo(0, 400);
    for (let x = 0; x <= 640; x += 8) paint.lineTo(x, height + Math.sin(x / 90 + height) * 22 + Math.sin(x / 37 + height * 2) * 8);
    paint.lineTo(640, 400);
    paint.fill();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

export const FACES_DOWN: ReadonlySet<string> = new Set(["createTiledCeiling"]);

export const PART_SAMPLES: Record<string, (renderer: THREE.WebGLRenderer) => unknown[] | Promise<unknown[]>> = {
  createFlagCloth: () => [1.5, 1, { color: "#a8322c" }],
  createConformalTape: () => [0.6, 0.05],
  createPictureFrame: () => [painting(), 0.8, 0.5],
  createVenetianBlinds: () => [1.2, 1.4],
  createTiledCeiling: () => [3.6, 2.4],
  createCorkBoard: () => [1.2, 0.8],
  createNameplate: () => ["DIRECTOR"],
  buildProceduralEgrets: () => [
    [
      { x: -0.5, y: 0, z: 0, yaw: 0.5, tall: 0.85 },
      { x: 0.2, y: 0, z: 0.3, yaw: -0.4, tall: 0.95 },
      { x: 0.7, y: 0, z: -0.3, yaw: 1.2, tall: 0.8 },
    ],
  ],
  createDistantBirdFlock: () => [{ origin: [-4, 0, 0], speed: [1, 0, 0.3] }],
  createFishSchool: () => [{ count: 160, heroCount: 10, heroScaleMin: 1.5, heroScaleMax: 2.4 }],
  createInsectSwarm: () => [{ count: 90, radius: 0.5, bodyLength: 0.06, motionStreak: false }],
  createGuardRail: () => [6],
  createWallFlag: () => [at(0, 2, 0), at(0, 0, 1)],
  createProceduralPalmSpecies: () => [[]],
  createProceduralMangroveSpecies: () => [[]],
  createBanquetDrinks: () => [
    ["#c81f3a", "#e2b417", "#f4efe2", "#b7552a", "#5a9a2c", "#7a2fc4"].map((color, i) => ({ position: [(i % 3) * 0.14, 0, Math.floor(i / 3) * 0.14], color })),
  ],
  createBraidedCord: () => [LOOSE_CORD],
  createPowerCord: () => [LOOSE_CORD],
  createMetalHeapEnv: (renderer) => [renderer],
  createStringLights: () => [[[at(-2, 2.4, 0), at(0, 2.6, 0.4)], [at(0, 2.6, 0.4), at(2, 2.4, 0)]]],
  createBunting: () => [[at(-1.6, 2, 0), at(0, 2.1, 0), at(1.6, 2, 0)]],
  createBenchGlassware: () => [new THREE.Mesh(new THREE.BoxGeometry(8, 0.05, 10).translate(0, 1, 0), painted("#d9dcdf")), { bays: 1 }],
  createCatenaryWire: () => [at(-3, 3, 0), at(3, 3, 0), { sag: 0.5, radius: 0.03 }],
  createRazorWireCoil: () => [2.4],
  createTrafficFlow: () => [
    [
      { x: -1.8, dirZ: 1, zMin: -16, zMax: 16, speed: 8, count: 3 },
      { x: 1.8, dirZ: -1, zMin: -16, zMax: 16, speed: 8, count: 3 },
    ],
    ["#b8322c", "#dfe3e6", "#2f5f9e"].map(car),
  ],
  createRibbedSheet: () => [new THREE.Vector2(1.2, 0.2), new THREE.Vector2(-1.2, 1.2), -1.5, 1.5],
  createBarnDoor: () => [{ width: 3, height: 3, open: 0.25 }, painted("#8e2f28"), painted("#ece7dc")],
  createCropRows: () => [{ x0: -3, x1: 3, z0: -2, z1: 2 }],
  createPaddockFence: () => [{ path: [[-4, -3], [4, -3], [4, 3], [-4, 3]], closed: true }],
  createSheepFlock: () => [{ spots: FLOCK }],
  createVolumetricExplosion: () => [{ origin: [0, 1.6, 0], triggerAt: 0.2, duration: 3, radius: 1.6 }],
  createElectricalArc: () => [{ start: [-1, 0.6, 0], end: [1, 1.1, 0] }],
  createFftOcean: (renderer) => [renderer, { size: 60, sunDir: [-0.5, 0.45, -0.7] }],
  createSandBurst: () => [{ hits: [{ t: 0.2, x: 0, z: 0, speed: 6, bulk: 1 }], centre: { x: 0, z: 0 }, heightAt: () => 0 }],
  createTreeBelt: async () => [{ variants: await (await import("film-props/farm")).growTreeVariants(["Oak Medium", "Ash Medium"]), spots: TREES }],
};

type Point = [x: number, y: number, z: number];

export interface PartView {
  from?: Point;
  ground?: number;
  bounds?: [least: Point, most: Point];
  seconds?: number;
  exposure?: number;
  backdrop?: number;
  eye?: Point;
  look?: Point;
  fov?: number;
  roofAbove?: number;
}

type Handle = { update(time: number): unknown };

type Listed = { set(list: readonly object[]): void };

const move = (handle: unknown, time: number) => void (handle as Handle).update(time);

export const PART_MOVES: Record<string, (handle: unknown, time: number) => void> = {
  createDistantBirdFlock: move,
  createFishSchool: move,
  createInsectSwarm: move,
  createTrafficFlow: move,
  createWaterJet: move,
  createAcaciaTree: move,
  createSpruceTree: move,
  createVolumetricFire: move,
  createVolumetricExplosion: move,
  createElectricalArc: move,
  createFftOcean: move,
  createSandBurst: move,
  createWaterSplashes: (handle, time) => (handle as Listed).set([{ x: 0, z: 0, age: time, strength: 1 }]),
  createWaterSpray: (handle, time) => (handle as Listed).set([{ x: 0, z: 0, age: time, strength: 1, dirX: 1, dirZ: 0 }]),
  createFlagCloth: (handle, time) => (handle as { wave(time: number): void }).wave(time),
};

const FROM_BELOW: Point = [0.35, -0.75, 0.75];
const FROM_FRONT: Point = [1, 0.12, 0.25];
const TOWER_FRONT: Point = [0.45, -0.12, -1];
const LIGHT_GROUND = 0xb9b4aa;
const STRETCH: [Point, Point] = [[-20, 0, -26], [20, 3, 26]];
const BEHIND_GLASS = 0x8b949c;
const BY_NIGHT = 0x12161c;

const STAFF_ROOM_VIEW: PartView = { eye: [1.9, 2.05, 1.1], look: [-0.7, 0.85, -1.5], fov: 62 };

export const PART_VIEWS: Record<string, PartView> = {
  "film-props:office:acoustic-ceiling": { from: FROM_BELOW },
  "film-props:outdoor-kit:water-jet": { bounds: [[-0.9, 0, -0.2], [0.9, 1.9, 6.4]], from: [1, 0.35, 0.35] },
  "film-stage:volumetric-fx#createVolumetricExplosion": { bounds: [[-2, 0, -2], [2, 3.4, 2]], seconds: 2.4, backdrop: BY_NIGHT },
  "film-stage:volumetric-fx#createVolumetricFire": { backdrop: BY_NIGHT },
  "film-stage:volumetric-fx#createElectricalArc": { bounds: [[-1.1, 0, -0.3], [1.1, 1.6, 0.3]], backdrop: BY_NIGHT },
  "film-stage:water-fft#createFftOcean": { bounds: [[-9, -0.5, -9], [9, 0.8, 9]], from: [0.3, 0.22, 1], backdrop: 0x9fb8cc },
  "film-stage:particles#createSandBurst": { bounds: [[-1.6, 0, -1.6], [1.6, 2, 1.6]], seconds: 1.6, ground: 0xc9b083 },
  "film-stage:particles#createWaterSplashes": { bounds: [[-0.5, 0, -0.5], [0.5, 0.8, 0.5]], seconds: 0.8, backdrop: BEHIND_GLASS },
  "film-stage:particles#createWaterSpray": { bounds: [[-1.2, 0, -1.2], [1.8, 1.4, 1.2]], seconds: 1, backdrop: BEHIND_GLASS },
  "film-worlds:savanna-highway:tree-shade": { ground: LIGHT_GROUND },
  "film-worlds:grand-buffet:walking-shade": { ground: LIGHT_GROUND },
  "film-worlds:grand-buffet:car-shadow": { ground: LIGHT_GROUND },
  "film-worlds:office-tower:desk-shade": { ground: LIGHT_GROUND },
  "film-worlds:office-tower:round-shade": { ground: LIGHT_GROUND },
  "film-worlds:office-tower:foot-shadow": { ground: LIGHT_GROUND },
  "film-worlds:office-tower:owen-office": { eye: [1.9, 2.05, 0.1], look: [-0.7, 0.85, -2.5], fov: 62 },
  "film-worlds:office-tower:clara-office": { eye: [2, 2.05, 0], look: [-0.6, 0.85, -2.6], fov: 62 },
  "film-worlds:office-tower:derek-office": { eye: [0.9, 2.1, 0.1], look: [-0.4, 0.85, -2.6], fov: 62 },
  "film-worlds:office-tower:boss-room": { eye: [-2.4, 2.2, 3], look: [0.8, 0.8, -1.3], fov: 62 },
  "film-worlds:office-tower:boss-room-wall": { eye: [2.3, 2.3, -3.4], look: [-2.3, 1.1, 2.4], fov: 62 },
  "film-worlds:office-tower:corridor": { eye: [7.2, 1.8, 1.6], look: [-6, 1, 1.5], fov: 62 },
  "film-worlds:office-tower:corridor-wall": { eye: [6.3, 1.8, 0], look: [-6, 1, 0], fov: 62 },
  "film-worlds:office-tower:office-floor": { from: [0.25, 1, 0.75], roofAbove: 2.75 },
  "film-worlds:office-tower:office-tower": { from: TOWER_FRONT },
  "film-worlds:office-tower:tower-facade": { from: TOWER_FRONT },
  "film-worlds:office-tower:tower-floor-clara": STAFF_ROOM_VIEW,
  "film-worlds:office-tower:tower-floor-derek": STAFF_ROOM_VIEW,
  "film-worlds:office-tower:tower-floor-yuna": STAFF_ROOM_VIEW,
  "film-worlds:office-tower:tower-floor-leo": STAFF_ROOM_VIEW,
  "film-worlds:office-tower:tower-floor-owen": STAFF_ROOM_VIEW,
  "film-worlds:office-tower:elevator": { from: FROM_FRONT },
  "film-worlds:grand-buffet:light-street": { exposure: 0.6 },
  "film-worlds:grand-buffet:light-hall": { exposure: 0.6 },
  "film-worlds:grand-buffet:light-kitchen": { exposure: 0.6 },
  "film-worlds:grand-buffet:window": { backdrop: BEHIND_GLASS },
  "film-worlds:office-tower:window-wall": { backdrop: BEHIND_GLASS },
  "film-worlds:office-tower:glass-partition": { backdrop: BEHIND_GLASS },
  "film-worlds:office-tower:glass-door": { backdrop: BEHIND_GLASS },
  "film-worlds:office-tower:broken-door-glass": { backdrop: BEHIND_GLASS },
  "film-worlds:savanna-highway:freeway-traffic": { bounds: STRETCH, from: [0.9, 0.5, 0.75] },
  "film-worlds:savanna-highway:car-crash": { bounds: STRETCH, from: [0.9, 0.5, 0.75] },
};
