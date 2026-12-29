import * as THREE from "three";
import type { LightProbeGridWebGL } from "three/addons/lighting/LightProbeGridWebGL.js";

import type { WorldHandle } from "../types";
import { type Area, type Daylight, leaveGpu } from "./area";
import { type AreaName, AREAS } from "./areas";
import { type AreaLight, lightArea, loadOutside } from "./light";
import { EXTRAS } from "./extras";
import type { LookdevHandle } from "./lookdev";
import { makePeople, type People } from "./people";
import { loadProbes } from "./probes";
import { reword } from "./signs";
import { orInstall } from "./url";

const ON_GPU = 3;

export interface KoreaBorderOptions {
  areas: readonly AreaName[];
  daylight?: Daylight | Partial<Record<AreaName, Daylight>>;
  people?: boolean | readonly AreaName[];
  words?: Readonly<Record<string, string>>;
}

export interface KoreaBorder extends WorldHandle {
  near: number;
  far: number;
  area: (name: AreaName) => Area;
  place: (name: AreaName, object: THREE.Object3D, label?: string) => void;
  ready: (scene: THREE.Scene, renderer: THREE.WebGLRenderer, hide?: readonly THREE.Object3D[]) => void;
  show: (name: AreaName) => void;
  light: (lookdev: LookdevHandle, scene: THREE.Scene, camera: THREE.Camera) => void;
  afterCamera: (camera: THREE.Camera) => void;
  dispose: () => void;
}

const CONTACT_REACH = 0.3;

function roomDepth({ rooms }: Area, camera: THREE.Camera) {
  const eye = camera.getWorldPosition(new THREE.Vector3());
  const deep = Math.max(0, ...rooms.filter((r) => r.box.containsPoint(eye)).map(({ box }) => Math.min(eye.x - box.min.x, box.max.x - eye.x, eye.z - box.min.z, box.max.z - eye.z)));
  return THREE.MathUtils.smoothstep(deep, 0, 1.2);
}

export async function buildKoreaBorder(renderer: THREE.WebGLRenderer, { areas: names, daylight = "day", people = false, words = {} }: KoreaBorderOptions): Promise<KoreaBorder> {
  reword(words);
  const group = new THREE.Group();
  group.name = "KoreaBorder";
  const built = new Map<AreaName, { area: Area; sky: THREE.DataTexture | null; probes: LightProbeGridWebGL[]; people?: People; light?: AreaLight }>();
  const load = async (name: AreaName) => {
    const hour = typeof daylight === "string" ? daylight : daylight[name];
    const area = await AREAS[name].build(renderer, { daylight: hour });
    area.group.visible = false;
    group.add(area.group);
    const extras = (people === true || (Array.isArray(people) && people.includes(name))) && EXTRAS[name];
    const crowd = extras ? await makePeople(extras) : undefined;
    if (crowd) area.cast.add(crowd.group);
    built.set(name, { area, sky: await loadOutside(area), probes: area.baked ? await loadProbes(area) : [], people: crowd });
  };
  for (const name of new Set(names)) await orInstall(`--area ${name}`, load(name));
  const find = (name: AreaName) => {
    const entry = built.get(name);
    if (!entry) throw new Error(`korea-border: "${name}" was not built; add it to areas`);
    return entry;
  };
  const objects = [...built.values()].flatMap(({ area, people: crowd }) => [[area.group, area.name] as [THREE.Object3D, string], ...area.objects, ...(crowd?.objects ?? [])]);
  let stage: THREE.Scene | undefined;
  let shown: AreaName | undefined;
  let recent: AreaName[] = [];

  const show = (name: AreaName) => {
    if (name === shown) return;
    const next = find(name);
    if (!stage || !next.light) throw new Error("korea-border: call ready(scene, renderer) before the first show");
    if (shown) {
      const last = find(shown);
      last.area.group.visible = false;
      last.light!.deactivate(stage);
    }
    next.area.group.visible = true;
    next.light.activate(stage);
    shown = name;
    recent = [name, ...recent.filter((n) => n !== name)];
    for (const old of recent.splice(ON_GPU)) leaveGpu(find(old).area.group);
  };

  return {
    group,
    objects,
    warnings: [...built.values()].flatMap((b) => b.people?.warnings ?? []),
    near: 0.05,
    far: 9000,
    area: (name) => find(name).area,
    place(name, object, label) {
      find(name).area.cast.add(object);
      if (label) objects.push([object, label]);
    },
    ready(scene, gl, hide = []) {
      stage = scene;
      for (const entry of built.values()) {
        entry.area.group.visible = true;
        entry.area.update(0);
        entry.people?.update(0);
        entry.light = lightArea(gl, scene, entry.area, entry.sky, entry.probes, entry.people ? [...hide, entry.people.group] : hide);
        entry.light.deactivate(scene);
        entry.area.group.visible = false;
        leaveGpu(entry.area.group);
      }
      show(names[0]!);
    },
    show,
    update(t) {
      if (!shown) return;
      const { area, people: crowd } = find(shown);
      area.update(t);
      crowd?.update(t);
    },
    light(lookdev, scene, camera) {
      if (!shown) return;
      const { area, light } = find(shown);
      light!.dress(scene);
      const { rooms, sun } = area.outside[area.daylight] ?? {};
      const inside = area.baked ? roomDepth(area, camera) : 0;
      lookdev.post.setExposure(lookdev.renderer.toneMappingExposure * area.exposure * (1 + ((rooms?.exposure ?? 1) - 1) * inside));
      const { contactShadow } = lookdev.post;
      if (contactShadow && area.baked) contactShadow.maxDistance = CONTACT_REACH;
      lookdev.post.setContactShadowSun((area.baked && !inside && sun?.to) || null);
    },
    afterCamera(camera) {
      if (!shown || !(camera instanceof THREE.PerspectiveCamera)) return;
      const { area } = find(shown);
      const { near = 0.05, far = 600 } = area;
      if (camera.near !== near || camera.far !== far) {
        Object.assign(camera, { near, far });
        camera.updateProjectionMatrix();
      }
    },
    dispose() {
      for (const { area, light, sky, people: crowd } of built.values()) {
        crowd?.dispose();
        light?.dispose();
        sky?.dispose();
        area.dispose();
      }
    },
  };
}
