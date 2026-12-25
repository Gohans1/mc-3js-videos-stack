import { applyIblDiffuseScale } from "film-stage/bounce";
import { addMaterialHook, hasMaterialHook, type MaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

import { attachBakedLight } from "./baked-light";
import { Kit } from "./kit";
import { loadMaterials, type MaterialSet } from "./materials";

export type Daylight = "day" | "sunset" | "night";

export interface SkyLight {
  sky?: { file: string; strength: number };
  sun?: { irradiance: number; colour: [number, number, number]; to: [number, number, number] };
  ambient?: [number, number, number];
  spots?: { at: [number, number, number]; to: [number, number, number]; candela: number; colour: [number, number, number]; angle: number }[];
  /** Haze over distance: colour and density per metre. */
  haze?: { colour: string; density: number };
  /** Dimmer and tint of the lamps drawn with "mood<n>" keys, such as cabin lighting. */
  mood?: [number, number, number];
}

/** Sun and sky shared by every area with windows. x and z follow the site plan: airside is -z. */
export const OUTSIDE: Record<Daylight, SkyLight> = {
  day: { sky: { file: "sky/day.hdr", strength: 1 }, sun: { irradiance: 4.6, colour: [1, 0.97, 0.92], to: [-0.497, 0.743, -0.448] } },
  sunset: { sky: { file: "sky/sunset.hdr", strength: 0.42 }, sun: { irradiance: 3.4, colour: [1, 0.6, 0.3], to: [-0.372, 0.105, -0.922] } },
  night: { sky: { file: "sky/night.hdr", strength: 0.012 } },
};

export interface AreaSpec {
  name: string;
  /** Inside size of the room in its own metres, used to place light probes and fit reflections. */
  room: { min: [number, number, number]; max: [number, number, number] };
  /** Where people and loose things get their light, when that reaches past the room: a yard or pavement before its doors. */
  probes?: { min: [number, number, number]; max: [number, number, number] };
  /** Height of the floor in the area's own metres, when that is not 0: the whole area is lowered by it, so that cameras and people have the floor at 0. */
  floor?: number;
  /** Where the reflection picture is taken, at about eye height in the open. */
  eye: [number, number, number];
  /** Nearest and farthest metres a camera must draw here; 0.05 and 600 when left out. */
  near?: number;
  far?: number;
  /** Metres between light probes for people and loose things. */
  spacing?: number;
  /** Brings the picture to a normal level; the baked light keeps real ratios between lamps, windows and shade. */
  exposure: number | Record<Daylight, number>;
  /** Outdoor areas: sun and spots are drawn live, with sharp shadows inside this circle; the bake holds only what they bounce. */
  live?: { centre: [number, number, number]; radius: number };
  /** Light from outside per time of day; a room without windows needs only "day". */
  outside: Partial<Record<Daylight, SkyLight>>;
}

export interface Area extends Omit<AreaSpec, "exposure"> {
  exposure: number;
  daylight: Daylight;
  group: THREE.Group;
  /** Everything in the light map, one mesh per material. */
  fixed: THREE.Mesh[];
  /** Everything lit by probes: signs, screens, trays, bags, people. */
  loose: THREE.Group;
  /** The loose things that never move, whose shadow is already in the baked floor. */
  still: THREE.Group[];
  /** Holds people and what a film adds, in the metres cameras use: floor at y 0. */
  cast: THREE.Group;
  objects: [THREE.Object3D, string][];
  update: (t: number) => void;
  dispose: () => void;
}

/** What an area draws with: `kit` goes into the light map, `loose` stays movable. */
export class Stage {
  readonly kit = new Kit();
  readonly loose = new THREE.Group();
  readonly objects: [THREE.Object3D, string][] = [];
  private readonly movable: { kit: Kit; group: THREE.Group }[] = [];
  private readonly repeated: { name: string; kit: Kit; places: readonly THREE.Matrix4[] }[] = [];
  private readonly ticks: ((t: number) => void)[] = [];

  /** Stands an object in the area at a place, turned about its upright axis. */
  put(object: THREE.Object3D, at: readonly [number, number, number], ry = 0, name?: string) {
    object.position.set(...at);
    object.rotation.y = ry;
    return this.add(object, name);
  }

  /** A movable thing made of kit pieces, named in the studio when `name` is given. */
  piece(name: string, draw: (kit: Kit) => void, at: readonly [number, number, number] = [0, 0, 0], ry = 0) {
    const kit = new Kit();
    draw(kit);
    const group = new THREE.Group();
    group.name = name;
    group.position.set(...at);
    group.rotation.y = ry;
    this.movable.push({ kit, group });
    this.loose.add(group);
    this.objects.push([group, name]);
    return group;
  }

  /**
   * Furniture that stands in many places [x, y, z, turn], drawn once: fine shapes that a light map would smear take their light from the probes instead.
   * In a bake it still blocks and bounces light where it stands.
   */
  repeat(name: string, draw: (kit: Kit) => void, places: readonly (readonly [number, number, number, number])[]) {
    const kit = new Kit();
    draw(kit);
    this.repeated.push({ name, kit, places: places.map(([x, y, z, ry]) => new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z)) });
  }

  add(object: THREE.Object3D, name?: string) {
    this.loose.add(object);
    if (name) this.objects.push([object, name]);
    return object;
  }

  tick(update: (t: number) => void) {
    this.ticks.push(update);
  }

  async finish(renderer: THREE.WebGLRenderer, spec: AreaSpec, opts: { baked?: boolean; daylight?: Daylight } = {}): Promise<Area> {
    const group = new THREE.Group();
    group.name = spec.name;
    const looseKeys = new Set([...this.movable, ...this.repeated].flatMap((m) => m.kit.keys));
    const daylight = opts.daylight ?? "day";
    const mood = spec.outside[daylight]?.mood;
    const [fixedSet, looseSet] = await Promise.all([loadMaterials(this.kit.keys, mood), loadMaterials(looseKeys, mood)]);
    const fixed = this.kit.build(fixedSet.get);
    for (const { kit, group: g } of this.movable) for (const mesh of kit.build(looseSet.get)) g.add(mesh);
    for (const mesh of fixed) group.add(mesh);
    group.add(this.loose);
    const cast = new THREE.Group();
    cast.name = "Cast";
    group.position.y = -(spec.floor ?? 0);
    cast.position.y = spec.floor ?? 0;
    this.loose.add(cast);
    const still = this.repeated.map(({ name, kit, places }) => {
      const thing = new THREE.Group();
      thing.name = name;
      for (const mesh of kit.build(looseSet.get)) {
        const copies = new THREE.InstancedMesh(mesh.geometry, mesh.material, places.length);
        for (const [i, m] of places.entries()) copies.setMatrixAt(i, m);
        copies.name = mesh.name;
        copies.castShadow = mesh.castShadow;
        copies.receiveShadow = true;
        thing.add(copies);
      }
      this.loose.add(thing);
      return thing;
    });
    const light = opts.baked === false ? null : await attachBakedLight(renderer, spec.name, fixed, daylight === "day" ? "" : `-${daylight}`);
    for (const mesh of fixed) if (mesh.name.startsWith("glass")) mesh.renderOrder = 5;
    return {
      ...spec,
      exposure: typeof spec.exposure === "number" ? spec.exposure : spec.exposure[daylight],
      daylight,
      group,
      fixed,
      loose: this.loose,
      cast,
      still,
      objects: this.objects,
      update: (t) => {
        for (const tick of this.ticks) tick(t);
      },
      dispose: () => disposeArea(group, light?.dispose, [fixedSet, looseSet]),
    };
  }
}

function disposeArea(group: THREE.Group, light: (() => void) | undefined, sets: MaterialSet[]) {
  light?.();
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) o.geometry.dispose();
  });
  for (const s of sets) s.dispose();
  group.removeFromParent();
}

/** Takes an area's pictures and shapes off the graphics card; three.js sends them again when the area is next drawn. */
export function leaveGpu(root: THREE.Object3D) {
  // The plain versions: the asset cache puts its own dispose on a copy, which would also throw the picture away.
  const { dispose: unload } = THREE.Texture.prototype;
  const { dispose: drop } = THREE.BufferGeometry.prototype;
  const pictures = new Set<THREE.Texture>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    drop.call(o.geometry);
    if (o instanceof Reflector) o.getRenderTarget().dispose();
    for (const m of [o.material].flat()) for (const v of Object.values(m)) if (v instanceof THREE.Texture && !v.isRenderTargetTexture) pictures.add(v);
  });
  for (const p of pictures) unload.call(p);
}

/** Lamps are drawn dimmed; probes must see them at full strength. Returns the undo. */
export function lampsAtFullPower(root: THREE.Object3D): () => void {
  const undo: (() => void)[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.MeshBasicMaterial;
    const radiance = m.userData?.radiance as THREE.Color | undefined;
    if (!radiance) return;
    const drawn = m.color.clone();
    m.color.copy(radiance);
    undo.push(() => m.color.copy(drawn));
  });
  return () => {
    for (const u of undo) u();
  };
}

/** Loose things take diffuse light from the probe grid, so the reflection picture must not add its own. */
export function lightByProbes(root: THREE.Object3D) {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of [o.material].flat()) if (m instanceof THREE.MeshStandardMaterial && !m.lightMap) {
      applyIblDiffuseScale(m, 0).value = 0;
      if (!hasMaterialHook(m, REACH)) addMaterialHook(m, { id: REACH, key: REACH, onBeforeCompile: reachPastTheGrid });
    }
  });
}

const REACH = "airport-probe-reach";
/**
 * three.js r187 gives no probe light at all to a point whose half-cell offset along its normal leaves the grid: undersides near the
 * floor, sides facing a wall and everything beyond the room turn black. Here they take the nearest probe.
 */
const reachPastTheGrid: MaterialHook["onBeforeCompile"] = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace("#include <lights_pars_begin>", "#include <lights_pars_begin>\n#define isInsideLightProbeGrid(a, b, c, d, e) true");
};
