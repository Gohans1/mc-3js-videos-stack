import * as THREE from "three";

import type { WorldHandle } from "../types";
import { type Area, type Daylight, leaveGpu } from "./area";
import { type AreaName, AREAS } from "./areas";
import { peopleOf } from "./extras";
import { type AreaLight, lightArea, loadOutside } from "./light";
import type { LookdevHandle } from "./lookdev";
import { makePeople, type People } from "./people";
import { reword } from "./signs";
import { orInstall } from "./url";
import { letItWeather, type Weather } from "./weather";

const ON_GPU = 3;

export type Hour = Daylight | "dark";

export interface AirportOptions {
  areas: readonly AreaName[];
  daylight?: Hour | Partial<Record<AreaName, Hour>>;
  /** What falls outside; without an hour of its own the area is then under an overcast sky. */
  weather?: Weather | Partial<Record<AreaName, Weather>>;
  people?: boolean | readonly AreaName[];
  words?: Readonly<Record<string, string>>;
}

export interface Airport extends WorldHandle {
  near: number;
  far: number;
  area: (name: AreaName) => Area;
  place: (name: AreaName, object: THREE.Object3D, label?: string) => void;
  ready: (scene: THREE.Scene, renderer: THREE.WebGLRenderer, hide?: readonly THREE.Object3D[]) => void;
  show: (name: AreaName) => void;
  light: (lookdev: LookdevHandle, scene: THREE.Scene) => void;
  afterCamera: (camera: THREE.Camera) => void;
  dispose: () => void;
}

export async function buildAirport(renderer: THREE.WebGLRenderer, { areas: names, daylight, weather, people = false, words = {} }: AirportOptions): Promise<Airport> {
  reword(words);
  const group = new THREE.Group();
  group.name = "Airport";
  const built = new Map<AreaName, { area: Area; sky: THREE.DataTexture | null; people?: People; light?: AreaLight }>();
  const load = async (name: AreaName) => {
    const falls = typeof weather === "string" ? weather : weather?.[name];
    const hour = (typeof daylight === "string" ? daylight : daylight?.[name]) ?? (falls ? "overcast" : "day");
    const area = await AREAS[name].build(renderer, hour === "dark" ? { daylight: "night", lampsOff: true } : { daylight: hour });
    if (falls) letItWeather(renderer, area, falls);
    area.group.visible = false;
    group.add(area.group);
    const extras = (people === true || (Array.isArray(people) && people.includes(name))) && peopleOf(name, area.daylight);
    const crowd = extras ? await makePeople(extras, area.objects) : undefined;
    if (crowd) area.cast.add(crowd.group);
    built.set(name, { area, sky: await loadOutside(area), people: crowd });
  };
  for (const name of new Set(names)) await orInstall(`--area ${name}`, load(name));
  const find = (name: AreaName) => {
    const entry = built.get(name);
    if (!entry) throw new Error(`airport: "${name}" was not built; add it to areas`);
    return entry;
  };
  const objects = [...built.values()].flatMap(({ area, people: crowd }) => [[area.group, area.name] as [THREE.Object3D, string], ...area.objects, ...(crowd?.objects ?? [])]);
  let stage: THREE.Scene | undefined;
  let shown: AreaName | undefined;
  let recent: AreaName[] = [];

  const show = (name: AreaName) => {
    if (name === shown) return;
    const next = find(name);
    if (!stage || !next.light) throw new Error("airport: call ready(scene, renderer) before the first show");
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
    far: 600,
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
        entry.light = lightArea(gl, scene, entry.area, entry.sky, entry.people ? [...hide, entry.people.group] : hide);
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
    light(lookdev, scene) {
      if (!shown) return;
      const { area, light } = find(shown);
      light!.dress(scene);
      lookdev.post.setExposure(lookdev.renderer.toneMappingExposure * area.exposure);
    },
    afterCamera(camera) {
      if (!shown || !(camera instanceof THREE.PerspectiveCamera)) return;
      const { area, light } = find(shown);
      const { near = 0.05, far = 600 } = area;
      if (camera.near !== near || camera.far !== far) {
        Object.assign(camera, { near, far });
        camera.updateProjectionMatrix();
      }
      light!.follow(camera);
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
