import { PARTS as buffetParts } from "film-worlds/grand-buffet/parts";
import { PARTS as officeParts } from "film-worlds/office-tower/parts";
import { PARTS as savannaParts } from "film-worlds/savanna-highway/parts";
import { drawScene } from "golden/side";
import buffetFiles from "repo/packages/film-worlds/src/grand-buffet/parts.json";
import * as THREE from "three";

import { area, boundsOf, daySky, look, mesh, plain, shadowed, sunlight, type V3, v } from "../kit";
import { display } from "../shelf";
import type { Scene, Stage } from "../stage";

const buffet = area("film-worlds", "grand-buffet");
const office = area("film-worlds", "office-tower");
const savanna = area("film-worlds", "savanna-highway");

type View = readonly [from: V3, at: V3, fov: number];
type Moves = { times?: number[]; view?: View };
type World = {
  scene: typeof buffet;
  parts: Record<string, { area: string }>;
  load: () => Promise<{ loadPart: (renderer: never, id: string) => Promise<THREE.Object3D> }>;
  /** The parts that move by themselves, at times when each has left its start. Sparks and rain get a fixed eye: they have no size at rest. */
  moving: [parts: RegExp, moves: Moves & { times: number[] }][];
};

const WIND = [0, 1.3];
const GAIT = [0.15, 0.4];
const WORLDS: World[] = [
  {
    scene: buffet,
    parts: buffetParts,
    load: () => import("film-worlds/grand-buffet"),
    moving: [
      [/^act-/, { times: [0.4, 1.6] }],
      [/^(show-kitchen|char-grill|rotisserie)$/, { times: [0.4, 1.7] }],
      [/^street$/, { times: [0, 2] }],
      [/^steam$/, { times: [1.3, 2.4], view: [[0, 0.35, 1.3], [0, 0.22, 0], 34] }],
    ],
  },
  {
    scene: office,
    parts: officeParts,
    load: () => import("film-worlds/office-tower"),
    // Story seconds: the door is kicked at -3.52 and whole again at 0; the fist meets the desk at 27.65.
    moving: [
      [/^(glass-door|broken-door-glass)$/, { times: [-3.6, -3.35, -3] }],
      [/^boss-desk-slam$/, { times: [27.66, 27.78, 28.1] }],
    ],
  },
  {
    scene: savanna,
    parts: savannaParts,
    load: () => import("film-worlds/savanna-highway"),
    moving: [
      [/^(wild-oats|short-dry-grass|dry-meadow|valley-oak.*|chaparral-bush|sage-bush|chamise-bush|scrub-oak|toyon-shrub|coffeeberry-shrub|far-oak-grove|crossing-planting)$/, { times: WIND }],
      // Lanes run along z. The pickup hits the braking car 3.62 s after the flow starts.
      [/^freeway-traffic$/, { times: [0, 0.8], view: [[27, 7, 18], [6, 0.5, -4], 55] }],
      [/^car-crash$/, { times: [2.8, 3.8, 5], view: [[27, 7, 18], [13, 0.8, 0], 50] }],
      [/^mule-deer-(running|walking)$|^mountain-lion-running$/, { times: GAIT }],
      [/^struck-deer$/, { times: [0.2, 0.6, 1.4] }],
      [/^kicking-deer$/, { times: [0.05, 0.3] }],
      [/^(mule-deer|mule-deer-grazing|deer-herd|elk-.*|mountain-lion|mountain-lion-rearing|coyote|builder|builder-digging)$/, { times: [0.4, 1.6] }],
      [/^builder-dancing$/, { times: [0.3, 1.5, 3] }],
      [/^dust-puff$/, { times: [0.25, 0.8, 1.45], view: [[0, 0.9, 5], [0, 0.6, 0], 34] }],
      [/^crash-debris$/, { times: [0.12, 0.5, 2.3], view: [[0, 1.6, 8], [0, 1.2, 0], 34] }],
      [/^(rain-shower|drizzle)$/, { times: [0.4, 1.1], view: [[0, 2, 12], [0, 3, 0], 40] }],
      [/^rain-overhead$/, { times: [0.4, 1.1], view: [[0, 6, 14], [0, 6, 0], 40] }],
    ],
  },
];

type Moving = (t: number, camera: THREE.Camera) => void;

const SURROUNDS = /^sky$|^sky-(?!coated)|^light-(?!switch)|^underpass-led-lights$/;

/** Skies and lights surround the camera; everything else is looked at from outside. */
async function shown(stage: Stage, id: string, object: THREE.Object3D, { times, view }: Moves) {
  const { scene, camera } = stage;
  const update = object.userData.update as Moving | undefined;
  if (times && !update) throw new Error(`${id} has times but no userData.update`);
  if (view) {
    look(camera, view[0], view[1], view[2]);
    camera.far = 600;
    scene.background = new THREE.Color(0x2b323c);
    scene.environment = await daySky();
    scene.environmentIntensity = 0.65;
    scene.add(object, sunlight(0xfff2dc, 2.6, [12, 16, 14], 24));
  } else if (SURROUNDS.test(id)) {
    const around = object.userData.environment as { map: THREE.Texture; rotation?: THREE.Euler; intensity: number; background?: THREE.Texture } | undefined;
    if (around) {
      scene.environment = around.map;
      scene.environmentIntensity = around.intensity;
      if (around.rotation) scene.environmentRotation.copy(around.rotation);
      scene.background = around.background ?? null;
    }
    scene.add(object, new THREE.Mesh(new THREE.SphereGeometry(0.8, 64, 48), new THREE.MeshStandardMaterial({ color: 0xb8b2a8, roughness: 0.5 })));
    look(camera, [0, 1, 5], [0, 0.9, 0], 60);
    camera.far = 20_000;
  } else {
    // Everywhere the part goes has to fit, so that a tumbling deer does not leave the picture.
    const box = boundsOf(object);
    for (const t of times ?? []) {
      update!(t, camera);
      box.union(boundsOf(object));
    }
    const size = box.getSize(new THREE.Vector3());
    const flat = size.y < Math.min(size.x, size.z) * 0.1;
    const upright = size.z < Math.min(size.x, size.y) * 0.1;
    await display(stage, object, { box, from: flat ? [0.2, 1, 0.5] : upright ? [0.3, 0.12, 1] : undefined });
  }
  return (t: number) => {
    camera.updateMatrixWorld();
    update?.(t, camera);
    drawScene(stage.renderer, scene, camera);
  };
}

const alone = ({ scene: world, load, moving }: World, id: string): Scene => {
  const moves: Moves = moving.find(([parts]) => parts.test(id))?.[1] ?? {};
  return world(`part/${id}`, ["loadPart", "PARTS"], async (stage) => shown(stage, id, await (await load()).loadPart(stage.renderer as never, id), moves), moves.times);
};

/** How many parts of an area share one picture. */
const PER_SHEET: Record<string, number> = { materials: 12, people: 3, buildings: 4 };
/** Rooms and whole fronts: too much to see in one cell. */
const ROOMS = /^(drinks-wall|hall-shell|slatted-ceiling|pass-counter|dining-room|show-kitchen|kitchen-room|back-kitchen-room|air-duct|street|restaurant-building)$/;
const CELL_FILL = 0.88;

/**
 * Several parts side by side, each turned towards the eye and scaled to its own cell, so a spoon shows as large as a
 * car. Parts that need no file stay apart from those that do: a missing file must not cost a picture that can be drawn.
 */
function sheet(id: string, parts: string[]): Scene {
  return buffet(`sheet/${id}`, ["loadPart", "PARTS"], async (stage) => {
    const { scene, camera } = stage;
    const { loadPart } = await import("film-worlds/grand-buffet");
    const columns = Math.ceil(Math.sqrt(parts.length * 1.2));
    const rows = Math.ceil(parts.length / columns);
    const [wide, tall] = [(rows * camera.aspect) / columns, 1];
    for (const [i, name] of parts.entries()) {
      const part = await loadPart(stage.renderer as never, name).catch((cause) => {
        throw new Error(`the part ${name}: ${cause instanceof Error ? cause.message : cause}`, { cause });
      });
      part.traverse((child) => {
        if (typeof child.userData.update === "function") throw new Error(`the part ${name} moves, so it needs times and a picture of its own`);
      });
      const size = boundsOf(part).getSize(new THREE.Vector3());
      const flat = size.y < Math.min(size.x, size.z) * 0.1;
      const upright = size.z < Math.min(size.x, size.y) * 0.1;
      const turned = new THREE.Group().add(shadowed(part));
      turned.rotation.set(flat ? 1 : upright ? 0.1 : 0.42, flat || upright ? -0.25 : -0.65, 0);
      const box = boundsOf(turned);
      const seen = box.getSize(new THREE.Vector3());
      if (!(Math.max(seen.x, seen.y) > 0)) throw new Error(`the part ${name} has nothing visible`);
      const scale = CELL_FILL * Math.min(wide / Math.max(seen.x, 1e-6), tall / Math.max(seen.y, 1e-6));
      const cell = new THREE.Group().add(turned);
      cell.scale.setScalar(scale);
      const middle = box.getCenter(new THREE.Vector3()).multiplyScalar(scale);
      cell.position.set(((i % columns) - (columns - 1) / 2) * wide - middle.x, ((rows - 1) / 2 - Math.floor(i / columns)) * tall - middle.y, -middle.z);
      scene.add(cell);
    }
    scene.background = new THREE.Color(0x8fa3b5);
    scene.environment = await daySky();
    scene.environmentIntensity = 0.65;
    scene.add(mesh(new THREE.PlaneGeometry(rows * 6, rows * 4), plain(0x9a958c, 0.85), [0, 0, -1.6]), sunlight(0xfff2dc, 2.6, [-3, 5, 6], rows * 1.4));
    camera.position.copy(v(0, 0, rows / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))));
    camera.near = 0.5;
    camera.lookAt(0, 0, 0);
  });
}

/** The buffet has hundreds of small things. What moves, lights or fills a room is drawn alone, the rest on sheets. */
function buffetScenes(world: World): Scene[] {
  const files = buffetFiles as unknown as Record<string, { files: string[] } | undefined>;
  const single: string[] = [];
  const sheets = new Map<string, string[]>();
  for (const [id, { area: place }] of Object.entries(world.parts)) {
    if (place === "light" || ROOMS.test(id) || world.moving.some(([parts]) => parts.test(id))) single.push(id);
    else {
      const key = files[id]?.files.length ? place : `${place}/no-files`;
      sheets.set(key, [...(sheets.get(key) ?? []), id]);
    }
  }
  const grouped = [...sheets].flatMap(([key, parts]) => {
    const most = PER_SHEET[key.split("/")[0]!] ?? 6;
    return Array.from({ length: Math.ceil(parts.length / most) }, (_, i) => sheet(`${key}/${i + 1}`, parts.slice(i * most, (i + 1) * most)));
  });
  return [...single.map((id) => alone(world, id)), ...grouped];
}

const lit = async ({ scene }: Stage, sunAt: V3) => {
  scene.background = scene.environment = await daySky();
  scene.environmentIntensity = 0.6;
  scene.add(sunlight(0xfff1dc, 3, sunAt, 30), new THREE.HemisphereLight(0xc8dcf5, 0x6b5a48, 0.8));
};

const BUFFET_EYES = { street: [[33, 21, 47], [2, 5, 8], 52], islands: [[5.6, 1.95, 9.6], [2.5, 0.85, 6.6], 52], counter: [[5.7, 1.6, 7.7], [9.1, 1.3, 10.2], 50], kitchen: [[-3.6, 1.75, -5.95], [4, 1.1, -7.2], 60] } as const;
/** Each place at story seconds a moment apart, so that what moves there has moved. */
const OFFICE_EYES = { tower: [[25.6, 26.4], [303.2, 7.4, -22.4], [300, 7.5, -4], 50], office: [[19.05, 19.85], [-2.05, 2.25, -4.15], [0.1, 0.85, -1], 55] } as const;
const SAVANNA_EYES = { valley: [[4.98, 5.8], [20, 8, 160], [-150, 40, 100], 55], crossing: [[37.02, 37.8], [70, 16, -60], [0, 8, -60], 55], bridge: [[38.02, 38.8], [65, 40, 45], [5, 3, -55], 55] } as const;

const entries = <T extends object>(table: T) => Object.entries(table) as { [K in keyof T]: [K & string, T[K]] }[keyof T][];

export const scenes: Scene[] = [
  ...WORLDS.flatMap((world) => (world.scene === buffet ? buffetScenes(world) : Object.keys(world.parts).map((id) => alone(world, id)))),
  ...entries(BUFFET_EYES).map(([id, [from, at, fov]]) =>
    buffet(`place/${id}`, ["buildGrandBuffet"], async (stage) => {
      const { buildGrandBuffet } = await import("film-worlds/grand-buffet");
      const world = await buildGrandBuffet(stage.renderer as never, {});
      await lit(stage, [20, 26, 24]);
      look(stage.camera, [...from], [...at], fov);
      stage.camera.far = 3000;
      stage.scene.add(world.group);
      return (t) => {
        world.update(t);
        drawScene(stage.renderer, stage.scene, stage.camera);
      };
    }, [1, 1.8]),
  ),
  ...entries(OFFICE_EYES).map(([id, [seconds, from, at, fov]]) =>
    office(`place/${id}`, ["buildOfficeTower", "shotAt", "loadDaySky", "reflectSky"], async (stage) => {
      const { buildOfficeTower, shotAt } = await import("film-worlds/office-tower");
      const world = await buildOfficeTower(stage.renderer as never, {});
      await lit(stage, [20, 26, -24]);
      look(stage.camera, [...from], [...at], fov);
      stage.camera.far = 3000;
      stage.scene.add(world.group);
      world.ready(stage.scene);
      return (second) => {
        world.update(second, shotAt(second));
        world.afterCamera?.(stage.camera, second);
        drawScene(stage.renderer, stage.scene, stage.camera);
      };
    }, [...seconds]),
  ),
  ...entries(SAVANNA_EYES).map(([id, [seconds, from, at, fov]]) =>
    savanna(`place/${id}`, ["buildSavannaHighway", "lightAt", "footY", "standingY", "natural", "patchesAt"], async (stage) => {
      const { buildSavannaHighway } = await import("film-worlds/savanna-highway");
      const world = await buildSavannaHighway(stage.renderer as never, stage.scene);
      await lit(stage, [40, 30, 20]);
      look(stage.camera, [...from], [...at], fov);
      stage.camera.far = 6000;
      stage.scene.add(world.group);
      return (second) => {
        world.update(second);
        stage.camera.updateMatrixWorld();
        world.afterCamera(stage.camera, second);
        drawScene(stage.renderer, stage.scene, stage.camera);
      };
    }, [...seconds]),
  ),
];
