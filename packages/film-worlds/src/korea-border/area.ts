import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

import { attachBakedLight } from "./baked-light";
import { Kit, type RoomMark } from "./kit";
import { BAKED_HOURS } from "./lighting";
import { loadMaterials, type MaterialSet } from "./materials";

export type Daylight = "day" | "sunset" | "night";

export interface BuildOptions {
  daylight?: Daylight;
  light?: "baked" | "live" | "none";
}

export interface SkyLight {
  sky?: { file: string; strength: number; seen?: number };
  sun?: { irradiance: number; colour: [number, number, number]; to: [number, number, number] };
  ambient?: [number, number, number];
  spots?: { at: [number, number, number]; to: [number, number, number]; candela: number; colour: [number, number, number]; angle: number; shadow?: false | undefined }[];
  haze?: { colour: string; density: number; mist: number };
  rooms?: { lamps: number; exposure: number };
  mood?: [number, number, number];
  screens?: number;
}

export interface AreaSpec {
  name: string;
  room: { min: [number, number, number]; max: [number, number, number] };
  floor?: number;
  eye: [number, number, number];
  near?: number;
  far?: number;
  exposure: number | Record<Daylight, number>;
  live?: { centre: [number, number, number]; radius: number };
  probes: { min: [number, number, number]; max: [number, number, number]; spacing: [number, number, number] };
  outside: Partial<Record<Daylight, SkyLight>>;
}

export interface Area extends Omit<AreaSpec, "exposure"> {
  exposure: number;
  daylight: Daylight;
  group: THREE.Group;
  baked: boolean;
  fixed: THREE.Mesh[];
  rooms: RoomMark[];
  loose: THREE.Group;
  cast: THREE.Group;
  objects: [THREE.Object3D, string][];
  update: (t: number) => void;
  dispose: () => void;
}

export function levelsOf(spec: AreaSpec, time: Daylight) {
  const exposure = typeof spec.exposure === "number" ? spec.exposure : spec.exposure[time];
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
    const kit = new Kit(false);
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

  repeat(name: string, draw: (kit: Kit) => void, places: readonly (readonly [number, number, number, number] | THREE.Matrix4)[]) {
    if (!places.length) return;
    const kit = new Kit();
    draw(kit);
    this.repeated.push({ name, kit, places: places.map((p) => (p instanceof THREE.Matrix4 ? p : new THREE.Matrix4().makeRotationY(p[3]).setPosition(p[0], p[1], p[2]))) });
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
    for (const { kit, places } of this.repeated) {
      const baked = kit.takeBaked();
      for (const m of places) this.kit.with(m, () => void this.kit.stamp(baked));
    }
    const looseKeys = new Set([...this.movable, ...this.repeated].flatMap((m) => m.kit.keys));
    const daylight = opts.daylight && spec.outside[opts.daylight] ? opts.daylight : "day";
    const mood = spec.outside[daylight]?.mood;
    const light = opts.light ?? (BAKED_HOURS[spec.name]?.includes(daylight) ? "baked" : "live");
    const baked = light === "baked";
    if (light === "live") this.kit.lightUnbaked();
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
    for (const { name, kit, places } of this.repeated) {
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
    }
    for (const mesh of fixed) if (mesh.name.startsWith("glass")) mesh.renderOrder = 5;
    const { exposure, screens } = levelsOf(spec, daylight);
    const lightmap = baked ? await attachBakedLight(renderer, spec.name, fixed, daylight) : undefined;
    group.traverse((o) => {
      const { color, userData } = ((o as THREE.Mesh).material ?? {}) as THREE.MeshBasicMaterial;
      if (userData?.lit) color.setScalar(userData.lit * screens);
    });
    return {
      ...spec,
      exposure,
      daylight,
      group,
      baked,
      fixed,
      rooms: this.kit.rooms,
      loose: this.loose,
      cast,
      objects: this.objects,
      update: (t) => {
        for (const tick of this.ticks) tick(t);
      },
      dispose: () => {
        lightmap?.dispose();
        disposeArea(group, [fixedSet, looseSet]);
      },
    };
  }
}

function disposeArea(group: THREE.Group, sets: MaterialSet[]) {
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
    if (o.userData.mirror instanceof Reflector) o.userData.mirror.getRenderTarget().dispose();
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
