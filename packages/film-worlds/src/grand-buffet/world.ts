import { loadSky } from "film-stage/assets";
import { addMaterialHook } from "film-stage/material-hooks";
import { createParticleEmitter } from "film-stage/particles";
import { applyBoxProjectedIBL } from "film-stage/shaders";
import { installStablePCF } from "film-stage/shadows";
import * as THREE from "three";

import { reportBakeProgress } from "../bake-progress";
import { asset } from "./assets";
import { buildCast, type Role } from "./cast";
import { contactShade, type Ground, softSpots } from "./contact";
import { crockery, eatenBowl, loadFood } from "./food";
import { readGpuPictures } from "./gpu";
import { flock, pose } from "./kit";
import { BACK_OF_HOUSE_Z, COUNTER_TOP, HALL, HERO_TABLE, KITCHEN, type StationName, STATIONS, STREET, TABLE_TOP } from "./layout";

import { CAMERA, LIGHTING, LIGHTS, POST } from "./look";
import { applyHexTiling, bakeSceneProbe, type LookdevHandle, setupIndoorGI } from "./lookdev";
import { loadMaterials, type Materials } from "./materials";
import { buildDrinks, loadDrinks } from "./sets/drinks";
import { buildEntrance, buildGags } from "./sets/entrance";
import { buildFurniture } from "./sets/furniture";
import { MEAT_BOWLS } from "./recipes";
import { buildKitchen } from "./sets/kitchen";
import { buildShell } from "./sets/shell";
import { type BoardText, type LiveBoard, liveBoard } from "./sets/signs";
import * as sets from "./sets/stations";
import { buildStreet } from "./sets/street";
import { held, ramp, slide, stagedWith, type Staging } from "./staging";
import { loadTableware } from "./tableware";
import { drawnWords, setWords } from "./words";

const MAX_BOWLS = 100;

const SKY_FILL = 1.5;
const SKY_FROM_INDOORS = 1.6;
const SKY_ON_LEAVES = 1.1;
function outdoors(m: Materials, sky: THREE.Texture, rotation: THREE.Euler) {
  const copies = Object.entries(m).map(([name, material]) => {
    const copy = underSky(material.clone(), sky, rotation);
    return [name, material.userData.hexTiling ? applyHexTiling(copy) : copy];
  });
  return Object.fromEntries(copies) as Materials;
}
export function underSky<T extends THREE.Material>(material: T, sky: THREE.Texture, rotation: THREE.Euler): T {
  if (material instanceof THREE.MeshStandardMaterial) {
    material.envMap = sky;
    material.envMapRotation.copy(rotation);
    material.envMapIntensity = SKY_FILL;
  }
  return material;
}

const HALL_PROBE: [number, number, number] = [1, 1.9, 4.6];
const COOKLINE_PROBE: [number, number, number] = [3, 1.5, -6.7];
const BACK_PROBE: [number, number, number] = [-6.4, 1.5, -11.2];
const POLISH = 1;
function polished(material: THREE.MeshStandardMaterial) {
  applyBoxProjectedIBL(material, { boxMin: new THREE.Vector3(HALL.x0, 0, HALL.z0), boxMax: new THREE.Vector3(HALL.x1, HALL.h, HALL.z1), probePos: new THREE.Vector3(...HALL_PROBE) });
  addMaterialHook(material, {
    id: "mirror-only",
    key: "mirror-only",
    onBeforeCompile: (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <lights_fragment_maps>",
        THREE.ShaderChunk.lights_fragment_maps.replace("iblIrradiance += getIBLIrradiance( geometryNormal );", "iblIrradiance += 0.3 * getIBLIrradiance( geometryNormal );"),
      );
      shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\nreflectedLight.directSpecular = vec3( 0.0 );");
    },
  });
}

const LAMPS_IN_BOUNCE = 0.1;

function plainSurfaces(scene: THREE.Scene) {
  const plain = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const swap = (m: THREE.Material) => {
    if (!(m instanceof THREE.MeshStandardMaterial)) return m;
    if (!plain.has(m)) {
      const p = new THREE.MeshStandardMaterial({ color: m.color, map: m.map, emissive: m.emissive, emissiveIntensity: m.emissiveMap ? 0 : m.emissiveIntensity * LAMPS_IN_BOUNCE, side: m.side, alphaTest: m.alphaTest });
      plain.set(m, p);
    }
    return plain.get(m)!;
  };
  const changed: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
  const glass: THREE.Mesh[] = [];
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    changed.push([o, o.material]);
    if (o.visible && [o.material].flat().every((m: THREE.Material) => m.transparent)) glass.push(o);
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });
  for (const o of glass) o.visible = false;
  return {
    lampsOn: () => {
      for (const [m, p] of plain) p.emissiveIntensity *= (m.name === "led line" ? 2.5 : 1) / LAMPS_IN_BOUNCE;
    },
    restore: () => {
      for (const [o, m] of changed) o.material = m;
      for (const o of glass) o.visible = true;
      for (const p of plain.values()) p.dispose();
    },
  };
}

function steadySpotShadows(scene: THREE.Scene) {
  scene.traverse((o) => {
    if (!(o instanceof THREE.SpotLight) || !o.castShadow) return;
    o.shadow.mapSize.set(2048, 2048);
    o.shadow.normalBias = 0.02;
    o.shadow.bias = -0.001;
    o.shadow.radius = 8;
    o.shadow.intensity = 0.85;
    o.shadow.camera.near = 6;
  });
}

export type Area = StationName | "street" | "dining" | "kitchen" | "entrance" | "gags";

export interface GrandBuffetOptions {
  people?: boolean | ((role: Role) => boolean);
  without?: Area[];
  staging?: Partial<Staging>;
  words?: Record<string, string>;
}

export function steamOver(parent: THREE.Object3D, spots: [number, number, number][], strength = 1) {
  return spots.map((origin, i) => {
    const puff = createParticleEmitter({ preset: "steam-jet", origin, direction: [0, 1, 0], spread: 0.3, speed: [0.05, 0.13], gravity: 0, drag: 0.2, lifetime: 2.6, size: [0.05, 0.14, 0.24], count: 12, opacity: 0.075 * strength, seed: i * 7 + 3 });
    puff.mesh.name = "Steam";
    puff.mesh.frustumCulled = false;
    parent.add(puff.mesh);
    return puff;
  });
}

const FROM_ABOVE = [0.12, 1, 0.08] as const;
const indoorsAt = (p: THREE.Vector3) => p.x > HALL.x0 && p.x < HALL.x1 && p.z > KITCHEN.z0 && p.z < HALL.z1;

const STAND_BOARDS: Record<string, { board: string; size: [number, number]; at: [number, number, number] }> = {
  "Sign stand": { board: "stand", size: [0.46, 0.64], at: [0, 1.44, 0.0135] },
  "Weigh scale": { board: "scale", size: [0.3, 0.16], at: [0, 1.26, -0.289] },
  "Table timer": { board: "timer", size: [0.18, 0.08], at: [0, 0.05, 0.026] },
};

export function standBoard(gag: THREE.Object3D, prop: string) {
  const stand = STAND_BOARDS[prop];
  if (!stand) return null;
  const board = liveBoard(...stand.size, { glow: 0.5, px: 1100 });
  board.mesh.position.set(...stand.at);
  gag.add(board.mesh);
  return { ...board, name: stand.board };
}

export async function buildGrandBuffet(renderer: THREE.WebGLRenderer, opts: GrandBuffetOptions = {}) {
  setWords(opts.words);
  const staging = stagedWith(opts.staging);
  const left = new Set(opts.without);
  const stays = (r: Role) => {
    if (opts.people === false || (typeof opts.people === "function" && !opts.people(r))) return false;
    const z = r.at?.[1] ?? r.route?.points[0]![1];
    if ((r.crew && left.has(r.crew)) || (r.area && left.has(r.area))) return false;
    if (r.outside) return !left.has("street");
    if (r.seat) return !left.has("dining");
    return !(left.has("kitchen") && z !== undefined && z < HALL.z0);
  };
  readGpuPictures(renderer);
  installStablePCF({ samples: 24 });
  const group = new THREE.Group();
  group.name = "World";
  const [sky, m, food] = await Promise.all([
    loadSky(renderer, asset("hdri/kloofendal_48d_partly_cloudy_puresky_4k.hdr"), { backdrop: "none", sun: "key", rotationDeg: -33, keepEquirect: true }),
    loadMaterials(),
    loadFood(),
  ]);
  const underThisSky = (scene: THREE.Scene) => {
    sky.apply(scene);
    scene.background = sky.equirect;
    scene.backgroundRotation.copy(scene.environmentRotation);
    scene.backgroundIntensity = 1.7;
  };
  const skyStage = new THREE.Scene();
  underThisSky(skyStage);
  const china = crockery(m);
  const ware = await loadTableware(m);
  const shop: sets.Shop = { m, food, china, ware };
  const shell = buildShell(m);
  const [furniture, entrance, gags, kitchen, drinks, street] = await Promise.all([
    buildFurniture(m, ware),
    buildEntrance(m),
    buildGags(m),
    buildKitchen(shop),
    loadDrinks(m).then((bar) => buildDrinks(m, bar)),
    left.has("street") ? null : buildStreet(outdoors(m, sky.env, skyStage.environmentRotation)),
  ]);
  const ownGlass = new Set(Object.values(m) as THREE.Material[]);
  street?.group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const material of [o.material].flat()) if (!ownGlass.has(material)) underSky(material, sky.env, skyStage.environmentRotation);
  });

  const homes = Object.fromEntries(
    (Object.keys(STATIONS) as StationName[]).map((name) => [name, staging.stations[name]?.length ? staging.stations[name]! : [{ t: 0, ...(STATIONS[name] as { at: [number, number]; yaw: number }) }]]),
  ) as Record<StationName, NonNullable<Staging["stations"][StationName]>>;
  const moved = (name: StationName, t: number) => {
    const [from, to] = [STATIONS[name], slide(homes[name], t)];
    return pose([to.x, 0, to.z], [0, to.yaw, 0]).multiply(pose([from.at[0], 0, from.at[1]], [0, from.yaw, 0]).invert());
  };
  const passersby = new Set<THREE.MeshStandardMaterial>();
  const cast = await buildCast(shop, furniture, {
    only: stays,
    moved,
    outdoors: (material) => {
      if (material instanceof THREE.MeshStandardMaterial) passersby.add(material);
      return underSky(material, sky.env, skyStage.environmentRotation);
    },
  });

  const plates = sets.buildPlates(shop);
  const stations: Record<StationName, THREE.Group> = {
    plates: plates.group,
    fillers: new THREE.Group(),
    salad: new THREE.Group(),
    hot: new THREE.Group(),
    dessert: new THREE.Group(),
    carving: new THREE.Group(),
    seafood: new THREE.Group(),
    sushi: new THREE.Group(),
    drinks: drinks.group,
  };
  const served = {
    fillers: sets.buildFillers(shop),
    salad: sets.buildSalad(shop),
    hot: sets.buildHot(shop),
    dessert: sets.buildDessert(shop),
    carving: sets.buildCarving(shop),
    seafood: sets.buildSeafood(shop),
    sushi: sets.buildSushi(shop),
  };
  for (const [name, made] of Object.entries(served)) stations[name as keyof typeof served] = made.group;

  const boards: Record<string, LiveBoard> = { price: entrance.price, drinks: drinks.board };
  for (const [prop, { board }] of Object.entries(STAND_BOARDS)) boards[board] = standBoard(gags[prop]!, prop)!;

  const steam = [...Object.values(served).flatMap((s) => steamOver(s.group, s.steam)), ...steamOver(kitchen.group, kitchen.steam, 1.6)];

  const bowlSpots: THREE.Matrix4[] = [];
  const [hx, hz] = HERO_TABLE.at;
  for (let i = 0; i < MAX_BOWLS; i++) {
    const column = Math.floor(i / 10);
    const [cx, cz] = [hx - 0.28 + (column % 2) * 0.17, hz + (column % 2 ? 1 : -1) * 0.02 + [-0.68, 0.68, -0.5, 0.5, -0.32][Math.floor(column / 2)]!];
    bowlSpots.push(pose([cx + Math.sin(i * 5.1) * 0.003, TABLE_TOP + (i % 10) * 0.0175, cz + Math.cos(i * 3.7) * 0.003], [0, i, 0]));
  }
  const bowls = flock(eatenBowl(china), bowlSpots, "Empty bowls");
  const underBowls = softSpots(MAX_BOWLS / 10, "Shade under the bowls");
  const underFeet = softSpots(cast.shade.soles.length * 2, "Shade under walking feet");
  const feast = new THREE.Group();
  feast.name = "Bowls of meat";
  for (const [make, x, z] of [[MEAT_BOWLS.pork, -0.02, -0.17], [MEAT_BOWLS.beef, -0.21, -0.02], [MEAT_BOWLS.drumsticks, -0.03, 0.31], [MEAT_BOWLS.meatballs, 0.18, -0.33]] as const) {
    const bowl = new THREE.Group();
    bowl.position.set(hx + x, TABLE_TOP, hz + z);
    const full = make(food);
    bowl.add(china.soupBowl.clone(), full);
    feast.add(bowl);
  }

  const unless = (area: Area, ...objects: THREE.Object3D[]) => (left.has(area) ? [] : objects);
  if (street) group.add(street.group);
  group.add(
    shell.group,
    ...unless("dining", furniture.group),
    ...unless("entrance", entrance.group),
    ...unless("kitchen", kitchen.group),
    cast.group,
    ...unless("dining", bowls, underBowls.mesh),
    underFeet.mesh,
    ...unless("dining", feast),
    ...Object.entries(stations).flatMap(([name, station]) => unless(name as StationName, station)),
    ...unless("gags", ...Object.values(gags)),
  );
  const inWorld = (o: THREE.Object3D | null): boolean => o === group || (o !== null && inWorld(o.parent));

  const named: [THREE.Object3D, string][] = [
    ...Object.entries(stations).map(([name, o]) => [o, `${name[0]!.toUpperCase()}${name.slice(1)} station`] as [THREE.Object3D, string]),
    ...Object.entries(gags).map(([name, o]) => [o, name] as [THREE.Object3D, string]),
    [entrance.desk, "Front desk"],
    [entrance.price.mesh, "Price board"],
    [furniture.group, "Dining room"],
    [kitchen.group, "Kitchen"],
    ...(street ? [[street.group, "City"] as [THREE.Object3D, string]] : []),
    [cast.group, "People"],
    [bowls, "Empty bowls"],
    [feast, "Bowls of meat"],
    ...shell.doors.map((d) => [d, d.name] as [THREE.Object3D, string]),
  ];
  const objects = named.filter(([o]) => inWorld(o));

  const boardTexts = Object.values(staging.boards).flatMap((keys) => keys.flatMap((text) => [text.title, text.big, ...(text.lines ?? [])])).filter((text) => text !== undefined);
  const signTexts = [...new Set([...drawnWords(), ...boardTexts])].filter(Boolean);
  const strangers = Object.keys(opts.words ?? {}).filter((text) => !signTexts.includes(text));
  const warnings = [...cast.warnings, ...strangers.map((text) => `words: no sign says "${text}"; the signs here say ${signTexts.map((sign) => `"${sign}"`).join(", ")}`)];

  const update = (t: number) => {
    for (const [name, o] of Object.entries(stations)) {
      const at = slide(homes[name as StationName], t);
      o.position.set(at.x, 0, at.z);
      o.rotation.y = at.yaw;
    }
    for (const [name, made] of Object.entries(served)) {
      const all = ramp(staging.fill[name], t);
      for (const [dish, d] of Object.entries(made.dishes)) d.fill(Math.min(all, ramp(staging.fill[`${name}/${dish}`], t)));
    }
    const size = held(staging.plate, t)?.size ?? "plate";
    for (const [kind, pile] of Object.entries(plates.piles)) pile.visible = kind === size;
    for (const [name, board] of Object.entries(boards)) {
      const text = held(staging.boards[name], t) as BoardText | undefined;
      if (text) board.show({ title: text.title, big: text.big, lines: text.lines, accent: text.accent, bg: text.bg });
    }
    for (const [name, o] of Object.entries(gags)) {
      const now = held(staging.props[name], t);
      o.visible = Boolean(now?.on && now.t <= t);
      if (now?.at) o.position.set(...now.at);
      if (now?.yaw !== undefined) o.rotation.y = now.yaw;
    }
    const eaten = held(staging.bowls, t)?.count ?? 0;
    bowls.show(eaten);
    for (let i = 0; i < MAX_BOWLS / 10; i++) {
      const { elements: e } = bowlSpots[i * 10]!;
      underBowls.set(i, [e[12]!, TABLE_TOP + 0.0085, e[14]!], 0.235, 0.235, 0, eaten > i * 10 ? 0.75 : 0);
    }
    const open = THREE.MathUtils.smoothstep(ramp(staging.doors, t, 0), 0, 1) * 1.45;
    shell.doors.forEach((d, i) => (d.rotation.y = i ? open : -open));
    kitchen.update(t);
    street?.update(t);
  };
  const openAir = new Map<THREE.MeshStandardMaterial, number>();
  const [toe, heelward] = [new THREE.Vector3(), new THREE.Vector3()];
  const shadeFeet = () => {
    const { soles } = cast.shade;
    soles.forEach((sole, i) => {
      sole.getWorldPosition(toe);
      sole.parent!.getWorldPosition(heelward);
      const ground = toe.z > HALL.z1 ? STREET.curb : 0;
      const up = toe.y - ground;
      const [dx, dz] = [toe.x - heelward.x, toe.z - heelward.z];
      const k = 1 - THREE.MathUtils.smoothstep(up, 0.04, 0.2);
      const mid: [number, number, number] = [toe.x - dx * 0.35, ground + 0.009, toe.z - dz * 0.35];
      underFeet.set(i, mid, 0.17, 0.4, Math.atan2(dx, dz), 0.7 * k);
      underFeet.set(soles.length + i, mid, 0.75, 0.75, 0, 0.1 + 0.12 * k);
    });
  };
  const afterCamera = (camera: THREE.Camera, t: number) => {
    camera.updateMatrixWorld();
    const { x, z } = camera.position;
    const indoors = THREE.MathUtils.smoothstep(Math.min(x - HALL.x0, HALL.x1 - x, HALL.z1 - z, z - KITCHEN.z0), -1.5, 1.5);
    for (const [material, strength] of openAir) material.envMapIntensity = strength * THREE.MathUtils.lerp(1, SKY_FROM_INDOORS, indoors);
    cast.update(t, camera);
    shadeFeet();
    for (const puff of steam) puff.update(t, camera);
  };

  const shadeGrounds = (scene: THREE.Scene) => {
    const { crew, moving } = cast.shade;
    const all = new Set<THREE.Object3D>(Object.values(stations));
    const props = new Set<THREE.Object3D>([bowls, ...Object.values(gags)]);
    const depth = HALL.z1 - HALL.z0;
    const floors: Ground[] = [
      { name: "the hall floor", parent: group, at: [0, 0, HALL.z0 + depth / 2], w: HALL.x1 - HALL.x0, d: depth, reach: 0.6, px: 3584, hide: (o) => all.has(o) || moving.has(o) || props.has(o) },
      { name: "the cookline floor", parent: group, at: [0, 0, (HALL.z0 + BACK_OF_HOUSE_Z) / 2], w: HALL.x1 - HALL.x0, d: HALL.z0 - BACK_OF_HOUSE_Z, reach: 0.6, px: 2560, hide: (o) => all.has(o) || moving.has(o) },
      { name: "the back floor", parent: group, at: [0, 0, (BACK_OF_HOUSE_Z + KITCHEN.z0) / 2], w: HALL.x1 - HALL.x0, d: BACK_OF_HOUSE_Z - KITCHEN.z0, reach: 0.6, px: 2048 },
    ];
    const box = new THREE.Box3();
    const tops = Object.entries(stations).filter(([, station]) => inWorld(station)).flatMap(([name, station]): Ground[] => {
      const mine = new Set(crew(name as StationName));
      const hide = (o: THREE.Object3D) => (o.parent === group && o !== station && o !== cast.group) || (o.parent === cast.group && !mine.has(o));
      const yaw = station.rotation.y;
      station.rotation.y = 0;
      station.updateMatrixWorld(true);
      box.makeEmpty();
      for (const part of station.children) if (part.name !== "Steam" && !(part instanceof THREE.Light)) box.expandByObject(part);
      station.rotation.y = yaw;
      station.updateMatrixWorld(true);
      const [w, d] = [box.max.x - box.min.x, box.max.z - box.min.z];
      const at = (y: number): [number, number, number] => [(box.min.x + box.max.x) / 2 - station.position.x, y, (box.min.z + box.max.z) / 2 - station.position.z];
      return [
        { name: `the floor at the ${name}`, parent: station, at: at(0), w: w + 1.4, d: d + 1.4, reach: 0.6, px: 1024, hide },
        { name: `the ${name} top`, parent: station, at: at(name === "drinks" ? 0.9 : COUNTER_TOP), w, d, reach: 0.16, px: 1536, hide: (o) => hide(o) || o.parent === cast.group },
      ];
    });
    const tables = (inWorld(furniture.group) ? furniture.tables : []).map((table): Ground => ({ name: `table ${table.id}`, parent: group, at: [table.at[0], TABLE_TOP, table.at[1]], w: table.w, d: table.d, reach: 0.16, px: 320, hide: (o) => (o.parent === cast.group && o.name.endsWith("'s place")) || o === bowls }));
    contactShade(renderer, scene, [...floors, ...tops, ...tables]);
  };

  const bakeRoom = async (lookdev: LookdevHandle, camera: THREE.Camera, scene: THREE.Scene, shadersReady: () => void) => {
    underThisSky(scene);
    update(0);
    cast.update(0);
    lookdev.updateLighting(LIGHTS, LIGHTS.keys!.at(-1)!.t);
    steadySpotShadows(scene);
    const picture = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    const shaders = async () => {
      renderer.setRenderTarget(picture);
      await renderer.compileAsync(scene, camera);
      renderer.setRenderTarget(null);
      shadersReady();
    };
    const bare = plainSurfaces(scene);
    scene.environment = null;
    await shaders();
    kitchen.fire(false);
    const depth = HALL.z1 - KITCHEN.z0;
    const gi = setupIndoorGI(renderer, scene, {
      center: [0, 2.06, HALL.z1 - depth / 2],
      size: [HALL.x1 - HALL.x0 + 0.3, 4.32, depth + 0.3],
      inset: 0,
      spacing: [2.4, 2.16, 2.4],
      bounces: 2,
      cubemapSize: 8,
      far: 60,
      sky: sky.equirect,
      reflection: false,
      environmentIntensity: 0.35,
      hide: [...Object.values(served).map((s) => s.group), ...(street ? [street.distant] : []), cast.group],
    });
    gi.activate(scene);
    bare.lampsOn();
    cast.group.visible = false;
    scene.environment = null;
    await shaders();
    const hall = bakeSceneProbe(renderer, scene, { position: HALL_PROBE, far: 60, size: 512 });
    const cookline = bakeSceneProbe(renderer, scene, { position: COOKLINE_PROBE, far: 60, size: 512 });
    const backroom = bakeSceneProbe(renderer, scene, { position: BACK_PROBE, far: 60, size: 512 });
    kitchen.fire(true);
    scene.environment = sky.env;
    scene.environmentIntensity = 1;
    if (street) await shaders();
    const corner = street ? bakeSceneProbe(renderer, scene, { position: [20, 4, 23], far: 600, size: 256 }) : null;
    cast.group.visible = true;
    bare.restore();
    scene.environment = hall.texture;
    const mirrors = (list: THREE.MeshStandardMaterial[], probe: THREE.Texture, strength: number) => list.forEach((shiny) => Object.assign(shiny, { envMap: probe, envMapIntensity: strength }));
    mirrors([m.brass, m.copper, m.chrome, m.rim, m.black, m.glass, m.windowGlass], hall.texture, 1);
    mirrors([m.guard], hall.texture, 0.5);
    mirrors([m.tumblerGlass, m.tumblerEdge, m.water, m.meniscus], hall.texture, 1.5);
    for (const stone of [m.terrazzo, m.marble, m.cream, m.granite, m.parquet]) {
      mirrors([stone], hall.texture, POLISH);
      polished(stone);
    }
    mirrors([m.steel, m.applianceSteel, m.hoodSteel], cookline.texture, 0.85);
    mirrors([m.backSteel], backroom.texture, 1.15);
    const mirrorRoom = (shiny: THREE.Material, z0: number, z1: number, at: [number, number, number]) => applyBoxProjectedIBL(shiny, { boxMin: new THREE.Vector3(KITCHEN.x0, 0, z0), boxMax: new THREE.Vector3(KITCHEN.x1, KITCHEN.h, z1), probePos: new THREE.Vector3(...at) });
    for (const shiny of [m.applianceSteel, m.hoodSteel]) mirrorRoom(shiny, BACK_OF_HOUSE_Z, KITCHEN.z1, COOKLINE_PROBE);
    mirrorRoom(m.backSteel, KITCHEN.z0, BACK_OF_HOUSE_Z, BACK_PROBE);
    if (corner) {
      const cars = new Set<THREE.Object3D>();
      street!.cars.traverse((o) => cars.add(o));
      const reflect = (o: THREE.Object3D) => {
        if (!(o instanceof THREE.Mesh) || cars.has(o)) return;
        for (const material of [o.material].flat() as THREE.MeshStandardMaterial[])
          if (material.envMap === sky.env && (material.roughness < 0.5 || material.metalness > 0.4)) {
            material.envMap = corner.texture;
            material.envMapRotation.set(0, 0, 0);
            material.envMapIntensity = material.name.startsWith("flat window") ? 2.6 : 1;
          }
      };
      street!.group.traverse(reflect);
      mirrors([m.streetGlass], corner.texture, 2.6);
    }
    street?.group.traverse((o) => {
      if (o instanceof THREE.Mesh) for (const material of [o.material].flat()) if (material instanceof THREE.MeshStandardMaterial && !ownGlass.has(material)) openAir.set(material, material.envMapIntensity);
    });
    for (const material of passersby) openAir.set(material, material.envMapIntensity);
    for (const material of openAir.keys()) if (/leaves|leaf/i.test(material.name)) openAir.set(material, SKY_ON_LEAVES / SKY_FROM_INDOORS);
    shadeGrounds(scene);
    await shaders();
    picture.dispose();
  };
  const bake = async (lookdev: LookdevHandle, camera: THREE.Camera) => {
    const scene = group.parent;
    if (!(scene instanceof THREE.Scene)) throw new Error("add world.group to the scene before bake()");
    const progress = reportBakeProgress(lookdev.renderer);
    try {
      await bakeRoom(lookdev, camera, scene, progress.step);
    } finally {
      progress.end();
    }
  };
  const light = (lookdev: LookdevHandle, _scene: THREE.Scene, camera: THREE.Camera) => lookdev.post.setContactShadowSun(indoorsAt(camera.position) ? FROM_ABOVE : lookdev.lightingRig.key);
  return { group, sky: { sun: sky.sun, sunGoes: sky.sunGoes }, objects, update, afterCamera, bake, light, people: cast.people, signTexts, warnings, ...CAMERA, lighting: LIGHTING, post: POST };
}
