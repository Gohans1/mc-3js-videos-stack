import { applyIblDiffuseScale } from "film-stage/bounce";
import { addMaterialHook, hasMaterialHook, type MaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

import { attachBakedLight } from "./baked-light";
import { Kit } from "./kit";
import { loadMaterials, type MaterialSet } from "./materials";
import { polish } from "./shine";

export type ClearHour = "day" | "sunset" | "night";
export type SkyHour = ClearHour | "overcast";
/** Aircraft cabins also have "dawn" (wake-up light, breakfast) and "boarding" (parked at the gate, as "overcast" is too); other areas fall back to the nearest sky. */
export type Daylight = SkyHour | "dawn" | "boarding";

export const skyHour = (d: Daylight = "day"): SkyHour => (d === "dawn" ? "sunset" : d === "boarding" ? "day" : d);

export interface BuildOptions {
  baked?: boolean;
  daylight?: Daylight;
  lampsOff?: boolean;
}

export interface SkyLight {
  sky?: { file: string; strength: number; seen?: number };
  sun?: { irradiance: number; colour: [number, number, number]; to: [number, number, number] };
  ambient?: [number, number, number];
  spots?: { at: [number, number, number]; to: [number, number, number]; candela: number; colour: [number, number, number]; angle: number; shadow?: false; soft?: number }[];
  /** `up`: degrees above the horizon to which it veils the sky, 9 unless given. */
  haze?: { colour: string; density: number; up?: number };
  mood?: [number, number, number];
  wash?: [number, number, number];
  screens?: number;
}

export const OUTSIDE: Record<SkyHour, SkyLight> = {
  day: { sky: { file: "sky/day.hdr", strength: 1 }, sun: { irradiance: 4.6, colour: [1, 0.97, 0.92], to: [-0.497, 0.743, -0.448] } },
  sunset: { sky: { file: "sky/sunset.hdr", strength: 0.42 }, sun: { irradiance: 3.4, colour: [1, 0.6, 0.3], to: [-0.372, 0.105, -0.922] } },
  night: { sky: { file: "sky/night.hdr", strength: 0.012 } },
  overcast: { sky: { file: "sky/overcast.hdr", strength: 0.35 }, haze: { colour: "#8e9194", density: 0.0011 } },
};

export interface AreaSpec {
  name: string;
  room: { min: [number, number, number]; max: [number, number, number] };
  probes?: { min: [number, number, number]; max: [number, number, number] };
  floor?: number;
  eye: [number, number, number];
  near?: number;
  far?: number;
  spacing?: number;
  exposure: number | (Record<ClearHour, number> & Partial<Record<Daylight, number>>);
  dark?: number;
  /** Haze in the room itself, per metre: 0.003 in a public hall. The sky's own haze is `outside.*.haze`. */
  air?: number;
  live?: { centre: [number, number, number]; radius: number };
  outside: Partial<Record<Daylight, SkyLight>>;
  darkSpots?: SkyLight["spots"];
}

export interface Area extends Omit<AreaSpec, "exposure"> {
  exposure: number;
  daylight: Daylight;
  mean?: number;
  group: THREE.Group;
  fixed: THREE.Mesh[];
  loose: THREE.Group;
  still: THREE.Group[];
  cast: THREE.Group;
  objects: [THREE.Object3D, string][];
  update: (t: number) => void;
  dispose: () => void;
}

export function levelsOf(spec: AreaSpec, time: Daylight, lampsOff = false) {
  const exposure = lampsOff ? spec.dark! : typeof spec.exposure === "number" ? spec.exposure : (spec.exposure[time] ?? spec.exposure.day);
  return { exposure, screens: spec.outside[time]?.screens ?? Math.min(1, 1.5 / exposure) };
}

export class Stage {
  readonly kit = new Kit();
  readonly loose = new THREE.Group();
  readonly objects: [THREE.Object3D, string][] = [];
  private readonly movable: { kit: Kit; group: THREE.Group }[] = [];
  private readonly repeated: { name: string; kit: Kit; places: readonly THREE.Matrix4[] }[] = [];
  private readonly ticks: ((t: number) => void)[] = [];

  put(object: THREE.Object3D, at: readonly [number, number, number], ry = 0, name?: string) {
    object.position.set(...at);
    object.rotation.y = ry;
    return this.add(object, name);
  }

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

  async finish(renderer: THREE.WebGLRenderer, spec: AreaSpec, opts: BuildOptions = {}): Promise<Area> {
    const group = new THREE.Group();
    group.name = spec.name;
    const looseKeys = new Set([...this.movable, ...this.repeated].flatMap((m) => m.kit.keys));
    const lampsOff = Boolean(opts.lampsOff && spec.dark);
    const wanted = opts.daylight ?? "day";
    const daylight = [wanted, skyHour(wanted)].find((d) => spec.outside[d]) ?? "day";
    const lamps = { mood: spec.outside[daylight]?.mood, wash: spec.outside[daylight]?.wash, off: lampsOff };
    const [fixedSet, looseSet] = await Promise.all([loadMaterials(this.kit.keys, lamps), loadMaterials(looseKeys, lamps)]);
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
    const light = opts.baked === false ? null : await attachBakedLight(renderer, spec.name, fixed, lampsOff ? "-dark" : daylight === "day" ? "" : `-${daylight}`);
    const dull = polish(fixed.filter((m) => m.name === "terrazzo"));
    for (const mesh of fixed) if (mesh.name.startsWith("glass")) mesh.renderOrder = 5;
    const { exposure, screens } = levelsOf(spec, daylight, lampsOff);
    group.traverse((o) => {
      const { color, userData } = ((o as THREE.Mesh).material ?? {}) as THREE.MeshBasicMaterial;
      if (userData?.lit) color.setScalar(userData.lit * screens);
    });
    const outside = lampsOff && spec.darkSpots ? { ...spec.outside, night: { ...spec.outside.night, spots: spec.darkSpots } } : spec.outside;
    return {
      ...spec,
      outside,
      exposure,
      daylight,
      mean: light?.mean,
      group,
      fixed,
      loose: this.loose,
      cast,
      still,
      objects: this.objects,
      update: (t) => {
        for (const tick of this.ticks) tick(t);
      },
      dispose: () => {
        dull();
        disposeArea(group, light?.dispose, [fixedSet, looseSet]);
      },
    };
  }
}

function disposeArea(group: THREE.Group, light: (() => void) | undefined, sets: MaterialSet[]) {
  light?.();
  leaveGpu(group);
  group.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose();
  });
  for (const s of sets) s.dispose();
  group.removeFromParent();
}

export function leaveGpu(root: THREE.Object3D) {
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

export function lightByProbes(root: THREE.Object3D, mean = 0) {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (let p = o.parent; p; p = p.parent) if (p.userData.skyLit) return;
    for (const m of [o.material].flat()) if (m instanceof THREE.MeshStandardMaterial && !m.lightMap) {
      applyIblDiffuseScale(m, 0).value = 0;
      if (!hasMaterialHook(m, REACH)) addMaterialHook(m, { id: REACH, key: REACH, uniforms: { uProbeMean: { value: mean * Math.PI } }, onBeforeCompile: reachPastTheGrid });
    }
  });
}

const REACH = "airport-probe-reach";
const reachPastTheGrid: MaterialHook["onBeforeCompile"] = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace("#include <lights_pars_begin>", "#include <lights_pars_begin>\n#define isInsideLightProbeGrid(a, b, c, d, e) true\nuniform float uProbeMean;")
    .replace("#include <lights_fragment_maps>", `#include <lights_fragment_maps>
if (uProbeMean > 0.0) radiance *= clamp(pow(dot(irradiance, vec3(0.2126, 0.7152, 0.0722)) / uProbeMean, 0.7), 0.0, 1.15);`);
};
