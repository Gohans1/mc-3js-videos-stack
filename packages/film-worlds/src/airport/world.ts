import * as THREE from "three";

import type { WorldHandle } from "../types";
import { type Area, type Daylight, leaveGpu } from "./area";
import { type AreaName, AREAS } from "./areas";
import { EXTRAS } from "./extras";
import { type AreaLight, lightArea, loadOutside } from "./light";
import type { LookdevHandle } from "./lookdev";
import { makePeople, type People } from "./people";
import { reword } from "./signs";

/** How many areas stay on the graphics card: cutting between them is instant, going back to an older one takes a moment. */
const ON_GPU = 3;

export interface AirportOptions {
  /** The areas this film uses. Each takes loading time and memory of its own, so name only those a shot shows. */
  areas: readonly AreaName[];
  /** Time of day for all of them, or area by area. */
  daylight?: Daylight | Partial<Record<AreaName, Daylight>>;
  /** The staff and passengers who belong in each area; true for all, or the areas that get them. */
  people?: boolean | readonly AreaName[];
  /** Other words on signs, screens and labels, by the exact line drawn now: `{ "Coral Heath": "Boston" }`. */
  words?: Readonly<Record<string, string>>;
}

export interface Airport extends WorldHandle {
  near: number;
  far: number;
  area: (name: AreaName) => Area;
  /** Puts a person or prop into an area. Do this before `ready`, which gives it the area's light. */
  place: (name: AreaName, object: THREE.Object3D, label?: string) => void;
  /** Lights every area. `hide` stays out of reflections and probes: people, and anything that moves. */
  ready: (scene: THREE.Scene, renderer: THREE.WebGLRenderer, hide?: readonly THREE.Object3D[]) => void;
  /** The one area on screen from now on. */
  show: (name: AreaName) => void;
  /** Exposure and sky of the area on screen, on top of the film's light timeline. */
  light: (lookdev: LookdevHandle, scene: THREE.Scene) => void;
  afterCamera: (camera: THREE.Camera) => void;
  dispose: () => void;
}

/** The airport as a set of rooms standing at the same origin, one visible at a time. */
export async function buildAirport(renderer: THREE.WebGLRenderer, { areas: names, daylight = "day", people = false, words = {} }: AirportOptions): Promise<Airport> {
  reword(words);
  const group = new THREE.Group();
  group.name = "Airport";
  const built = new Map<AreaName, { area: Area; sky: THREE.DataTexture | null; people?: People; light?: AreaLight }>();
  // One after another: loading them together would hold every unpacked picture in memory at once.
  for (const name of new Set(names)) {
    const area = await AREAS[name].build(renderer, { daylight: typeof daylight === "string" ? daylight : daylight[name] });
    area.group.visible = false;
    group.add(area.group);
    const extras = (people === true || (Array.isArray(people) && people.includes(name))) && EXTRAS[name];
    const crowd = extras ? await makePeople(extras, area.objects) : undefined;
    if (crowd) area.loose.add(crowd.group);
    built.set(name, { area, sky: await loadOutside(area), people: crowd });
  }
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
      find(name).area.loose.add(object);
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
      const { near = 0.05, far = 600 } = find(shown).area;
      if (camera.near === near && camera.far === far) return;
      Object.assign(camera, { near, far });
      camera.updateProjectionMatrix();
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
