import { loadSky } from "film-stage/assets";
import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

import { reportBakeProgress } from "../bake-progress";
import type { WorldHandle } from "../types";
import shots from "./data/shots.json";
import { HOOK } from "./hook-plan";
import { asWritten, type Say } from "./kit";
import { type Area, BOSS_ROOM, CEILING, CORRIDOR, PRISON_X, SET_TARGET, TOWER_X } from "./layout";
import {
  bakeSceneProbe,
  type IndoorGIHandle,
  type LookdevHandle,
  OFFICE_TOWER_LIGHTING,
  OFFICE_TOWER_LIGHTS,
  setupIndoorGI,
} from "./lookdev";
import { buildStage } from "./stage";
import { SCENE } from "./story-plan";
import { capTextures } from "./texture-budget";
import { worldUrl } from "./url";

export type SetName = "office" | "tower" | "prison";
export const SHOTS = shots as { t: number; set: SetName; name: string }[];
export const END = 39.5;
export const shotAt = (t: number) => Math.max(0, SHOTS.filter((s) => t >= s.t).length - 1);

export const SIGNS = [
  "CLARA VOSS",
  "OWEN HARTLEY",
  "DEREK HALE",
  "YUNA PARK",
  "LEO BRANDT",
  "Product Engineering",
  "CHIEF EXECUTIVE",
  "TOP CEO",
  "CERTIFICATE OF EXCELLENCE",
  "EXECUTIVE OF THE YEAR",
  "MASTER OF BUSINESS ADMINISTRATION",
  "BOARD OF DIRECTORS AWARD",
  "FEDERAL AGENT",
  "▼ 12",
] as const;
export type Sign = (typeof SIGNS)[number];
export const signsAs = (signs: Partial<Record<Sign, string>> = {}): Say =>
  Object.keys(signs).length ? (text) => signs[text as Sign] ?? text : asWritten;

export type LeftOut = "tower" | "prison" | "boss" | "corridor" | "neighbours" | "city";
const AREAS: Partial<Record<LeftOut, readonly Area[]>> = { boss: ["boss"], corridor: ["corridor"], neighbours: ["left", "right"], city: ["outside"] };

export interface OfficeTowerOptions {
  people?: boolean;
  without?: readonly LeftOut[];
  signs?: Partial<Record<Sign, string>>;
}

export interface OfficeTower extends WorldHandle {
  near: number;
  far: number;
  lighting: typeof OFFICE_TOWER_LIGHTING;
  ready: (scene: THREE.Scene) => void;
  update: (t: number, shot?: number) => void;
  bake: (lookdev: LookdevHandle, camera: THREE.Camera) => Promise<void>;
}

export function reflectSky(
  renderer: THREE.WebGLRenderer,
  day: { equirect: THREE.Texture },
  city: THREE.Mesh | undefined,
  glazing: readonly THREE.MeshStandardMaterial[],
  turn: number,
) {
  const outdoors = new THREE.Scene();
  outdoors.background = day.equirect;
  outdoors.backgroundRotation.y = THREE.MathUtils.degToRad(turn);
  if (city) {
    const reflected = city.clone();
    const fade = createCanvasTexture(1, 1, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      for (const [at, tone] of [[0, "#000000"], [0.3, "#ffffff"], [1, "#ffffff"]] as const) g.addColorStop(at, tone);
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    }, { pxPerM: 128 });
    reflected.material = Object.assign((reflected.material as THREE.Material).clone(), { transparent: true, alphaMap: fade });
    reflected.position.set(0, 0, 0);
    outdoors.add(reflected);
  }
  const opposite = bakeSceneProbe(renderer, outdoors, { far: 400, size: 1024, sigma: 0 });
  for (const glass of glazing) glass.envMap = opposite.texture;
}

export const SKY = { file: "hdri/kloofendal_48d_partly_cloudy_puresky_4k.hdr", rotationDeg: 35 } as const;
export const loadDaySky = (renderer: THREE.WebGLRenderer, { keepEquirect = false } = {}) =>
  loadSky(renderer, worldUrl(SKY.file), { backdrop: "none", sun: "key", rotationDeg: SKY.rotationDeg, keepEquirect });

export const SET_SKIES: Record<SetName, { turn: number; view: number }> = {
  office: { turn: 35, view: 1.0 },
  tower: { turn: 60, view: 0.4 },
  prison: { turn: 0, view: 0.25 },
};

export async function buildOfficeTower(renderer: THREE.WebGLRenderer, opts: OfficeTowerOptions = {}): Promise<OfficeTower> {
  const without = opts.without ?? [];
  const group = new THREE.Group();
  group.name = "World";
  const [day, stage] = await Promise.all([
    loadDaySky(renderer),
    buildStage(renderer, { people: opts.people, tower: !without.includes("tower"), prison: !without.includes("prison"), say: signsAs(opts.signs) }),
  ]);
  const gone = without.flatMap((w) => AREAS[w] ?? []);
  const doomed: THREE.Object3D[] = [];
  stage.building.group.traverse((o) => {
    const areas = o.userData.areas as Area[] | undefined;
    if (areas?.every((a) => gone.includes(a))) doomed.push(o);
  });
  for (const o of doomed) o.removeFromParent();
  const sets: Record<SetName, THREE.Group> = { office: stage.building.group, tower: stage.tower.group, prison: stage.prison.group };
  for (const s of Object.values(sets)) group.add(s);
  group.add(stage.cast);
  capTextures(group, 1024, "data");
  reflectSky(renderer, day, without.includes("city") ? undefined : stage.building.city, stage.tower.glazing, SET_SKIES.tower.turn);
  const gi: Partial<Record<SetName, IndoorGIHandle>> = {};
  let shown: SetName | null = null;
  let stageScene: THREE.Scene | null = null;
  const readyScene = () => {
    if (!stageScene) throw new Error("office-tower: call ready(scene) before update or bake");
    return stageScene;
  };
  const showSet = (name: SetName) => {
    const scene = readyScene();
    if (name === shown) return;
    shown = name;
    const { turn: degrees, view } = SET_SKIES[name];
    for (const [n, s] of Object.entries(sets)) s.visible = n === name;
    const turn = THREE.MathUtils.degToRad(degrees);
    scene.background = day.equirect;
    scene.backgroundIntensity = view;
    scene.backgroundRotation.set(0, turn, 0);
    for (const [n, handle] of Object.entries(gi)) if (n !== name) handle.deactivate(scene);
    const handle = gi[name];
    if (handle) handle.activate(scene);
    scene.environment = handle?.env?.texture ?? day.env;
    scene.environmentRotation.set(0, handle?.env ? 0 : turn, 0);
  };
  const update = (t: number, shot = shotAt(t)) => {
    const set = SHOTS[shot]?.set ?? "office";
    showSet(set);
    stage.update(t - HOOK, shot);
    stage.cast.visible = !without.includes(set as LeftOut);
  };
  const ready = (scene: THREE.Scene) => {
    stageScene = scene;
  };
  const bakeRooms = (lookdev: LookdevHandle) => {
    const rooms: Record<SetName, { t: number; center: [number, number, number]; size: [number, number, number]; spacing: number }> = {
      office: { t: 0, center: [(CORRIDOR.x0 - 1.6 + BOSS_ROOM.x1) / 2, CEILING / 2, -0.55], size: [BOSS_ROOM.x1 - CORRIDOR.x0 + 1.6, CEILING, 7.7], spacing: 0.95 },
      tower: { t: SCENE.floors + 0.5, center: [TOWER_X, 8.4, -1.1], size: [4.4, 16.8, 6.2], spacing: 0.9 },
      prison: { t: SCENE.prison + 0.5, center: [PRISON_X, 1.35, -0.35], size: [4.5, 2.7, 5.3], spacing: 0.9 },
    };
    stage.cast.visible = false;
    for (const name of ["office", "tower", "prison"] as const) {
      if (without.includes(name as LeftOut)) continue;
      const r = rooms[name];
      shown = null;
      showSet(name);
      lookdev.updateLighting(OFFICE_TOWER_LIGHTS, r.t + HOOK);
      gi[name] = setupIndoorGI(renderer, readyScene(), {
        center: r.center,
        size: r.size,
        spacing: r.spacing,
        bounces: 2,
        cubemapSize: 8,
        inset: 0,
        far: 400,
        reflection: name === "office" ? [0, 1.5, 1.1] : name === "tower" ? false : [PRISON_X, 1.4, 0.6],
        probeSize: 256,
      });
      gi[name].deactivate(readyScene());
    }
    stage.cast.visible = true;
    shown = null;
  };
  const linkShaders = async (lookdev: LookdevHandle, camera: THREE.Camera, linked: () => void) => {
    const scene = readyScene();
    const everything = group.children;
    const target = renderer.getRenderTarget();
    const picture = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    let done = 0;
    const watch = setInterval(() => {
      const now = (renderer.info.programs as unknown as { isReady: () => boolean }[]).filter((p) => p.isReady()).length;
      if (now > done) linked();
      done = now;
    }, 10_000);
    try {
      for (const key of OFFICE_TOWER_LIGHTS.keys) {
        if (without.includes(SHOTS[shotAt(key.t)]!.set as LeftOut)) continue;
        update(key.t);
        lookdev.updateLighting(OFFICE_TOWER_LIGHTS, key.t);
        group.children = everything.filter((child) => child.visible);
        renderer.setRenderTarget(picture);
        await renderer.compileAsync(scene, camera);
        group.children = everything;
        linked();
      }
    } finally {
      clearInterval(watch);
      group.children = everything;
      renderer.setRenderTarget(target);
      picture.dispose();
    }
    update(SHOTS[0]!.t);
  };
  const bake = async (lookdev: LookdevHandle, camera: THREE.Camera) => {
    const progress = reportBakeProgress(lookdev.renderer);
    try {
      bakeRooms(lookdev);
      await linkShaders(lookdev, camera, progress.step);
    } finally {
      progress.end();
    }
  };
  return {
    group,
    near: 0.05,
    far: 500,
    lighting: OFFICE_TOWER_LIGHTING,
    objects: stage.objects,
    ready,
    update,
    bake,
    afterCamera: (camera: THREE.Camera, t: number) => stage.afterCamera(camera, t - HOOK),
    warnings: stage.warnings,
  };
}

export { SET_TARGET };
