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

/** Parts whose only finished side looks down: they are stood up to face the viewer. */
export const FACES_DOWN: ReadonlySet<string> = new Set(["createTiledCeiling"]);

/** Arguments for the factories that cannot build without any. */
export const PART_SAMPLES: Record<string, (renderer: THREE.WebGLRenderer) => unknown[] | Promise<unknown[]>> = {
  createFlagCloth: () => [1.5, 1, { color: "#a8322c" }],
  createConformalTape: () => [0.6, 0.05],
  createPictureFrame: () => [painting(), 0.8, 0.5],
  createVenetianBlinds: () => [1.2, 1.4],
  createTiledCeiling: () => [3.6, 2.4],
  createCorkBoard: () => [1.2, 0.8],
  createNameplate: () => ["DIRECTOR"],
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
  createTreeBelt: async () => [{ variants: await (await import("film-props/farm")).growTreeVariants(["Oak Medium", "Ash Medium"]), spots: TREES }],
};
