import * as THREE from "three";

import type { WorldHandle } from "../types";
import type { Area, Daylight } from "./area";
import { type AreaName, AREAS } from "./areas";
import { type AreaLight, lightArea, loadOutside } from "./light";
import type { LookdevHandle } from "./lookdev";

export interface AirportOptions {
  /** The areas this film uses. Each takes GPU memory of its own, so name only those a shot shows. */
  areas: readonly AreaName[];
  /** Time of day for all of them, or area by area. */
  daylight?: Daylight | Partial<Record<AreaName, Daylight>>;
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
export async function buildAirport(renderer: THREE.WebGLRenderer, { areas: names, daylight = "day" }: AirportOptions): Promise<Airport> {
  const group = new THREE.Group();
  group.name = "Airport";
  const built = new Map<AreaName, { area: Area; sky: THREE.DataTexture | null; light?: AreaLight }>();
  // One after another: loading them together would hold every unpacked picture in memory at once.
  for (const name of new Set(names)) {
    const area = await AREAS[name].build(renderer, { daylight: typeof daylight === "string" ? daylight : daylight[name] });
    area.group.visible = false;
    group.add(area.group);
    built.set(name, { area, sky: await loadOutside(area) });
  }
  const find = (name: AreaName) => {
    const entry = built.get(name);
    if (!entry) throw new Error(`airport: "${name}" was not built; add it to areas`);
    return entry;
  };
  const objects = [...built.values()].flatMap(({ area }) => [[area.group, area.name] as [THREE.Object3D, string], ...area.objects]);
  let stage: THREE.Scene | undefined;
  let shown: AreaName | undefined;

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
  };

  return {
    group,
    objects,
    warnings: [],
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
        entry.light = lightArea(gl, scene, entry.area, entry.sky, hide);
        entry.light.deactivate(scene);
        entry.area.group.visible = false;
      }
      show(names[0]!);
    },
    show,
    update(t) {
      if (shown) find(shown).area.update(t);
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
      for (const { area, light, sky } of built.values()) {
        light?.dispose();
        sky?.dispose();
        area.dispose();
      }
    },
  };
}
