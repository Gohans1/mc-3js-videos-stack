import type { SetHandle } from "film-props/sets";
import { preloadPropTextures } from "film-props/materials";
import { createAreaLight } from "film-stage/lights";
import { createSkyDome } from "film-stage/sky";
import { drawScene } from "golden/side";
import * as THREE from "three";

import { area, daySky, look, onBall, shadowed, sunlight, type V3, v } from "../kit";
import { refuseUnmoved } from "../shelf";
import type { Scene, Stage } from "../stage";

type Sets = typeof import("film-props/sets");
type Maker = { [K in keyof Sets]: K extends `create${string}Set` ? K : never }[keyof Sets];
type Eye = { from: V3; at: V3; fov?: number };
type Kind = "indoors" | "outdoors";

/** The lamps a set asks for. */
function lampsOf(set: SetHandle, night: boolean): THREE.Object3D[] {
  return (set.recommendedLights ?? []).flatMap((hint): THREE.Object3D[] => {
    const target = hint.target ?? v(hint.pos.x, 0, hint.pos.z);
    const intensity = night ? (hint.nightIntensity ?? hint.intensity) : hint.intensity;
    if (hint.kind === "area") {
      const [width, height] = hint.size ?? [1, 1];
      return [createAreaLight({ color: hint.color, intensity, width, height, at: hint.pos.toArray(), lookAt: target.toArray() })];
    }
    if (hint.kind === "point") {
      const lamp = new THREE.PointLight(hint.color, intensity);
      lamp.position.copy(hint.pos);
      return [lamp];
    }
    const lamp = new THREE.SpotLight(hint.color, intensity, 0, hint.angle ?? 0.7, 0.8);
    lamp.position.copy(hint.pos);
    lamp.target.position.copy(target);
    lamp.castShadow = hint.castShadow ?? false;
    return [lamp, lamp.target];
  });
}

/** Rooms whose bounds reach past their walls: a closet, a window sill, the rooms along a corridor. */
const APARTMENT: Eye = { from: [1.35, 1.5, 1.3], at: [-0.5, 0.9, -0.6], fov: 76 };
const CORRIDOR: Eye = { from: [0.2, 1.5, 9.4], at: [-0.05, 1.2, 0], fov: 60 };

/** Indoors the default eye stands in a corner; outdoors it stands on the near edge. */
function eyeOf({ bounds }: SetHandle, kind: Kind): Eye {
  const size = bounds.getSize(new THREE.Vector3());
  const middle = bounds.getCenter(new THREE.Vector3());
  if (kind === "indoors") return { from: [bounds.max.x - size.x * 0.12, 1.65, bounds.max.z - size.z * 0.08], at: [middle.x, 1.05, middle.z - size.z * 0.15], fov: 66 };
  return { from: [middle.x + size.x * 0.12, 2.2, bounds.max.z - size.z * 0.1], at: [middle.x, 1.2, middle.z], fov: 55 };
}

const place = area("film-props", "sets");

type Showing<K extends Maker> = {
  as?: string;
  options?: Parameters<Sets[K]>[0];
  eye?: Eye;
  times?: number[];
  /** Moves the set to second `t`; its own `update` when absent. */
  act?: (set: SetHandle, t: number) => void;
  night?: boolean;
  also?: string[];
};

/** A whole set seen from inside, lit by its own lamps or by a day sky. */
const whole = <K extends Maker>(name: K, kind: Kind, { as, options, eye, times, act = (set, t) => set.update?.(t), night = false, also = [] }: Showing<K> = {}): Scene =>
  place(
    `${name}${as ? `/${as}` : ""}`,
    [name, ...also],
    async (stage: Stage) => {
      const { renderer, scene, camera } = stage;
      await preloadPropTextures();
      const make = (await import("film-props/sets"))[name] as (options?: unknown) => SetHandle | Promise<SetHandle>;
      const set = await make(options);
      refuseUnmoved(name, set, Boolean(times));
      if (night) set.setDaylight!(0);
      const { from, at, fov } = eye ?? eyeOf(set, kind);
      look(camera, from, at, fov);
      camera.near = 0.05;
      camera.far = 1500;
      scene.environment = await daySky();
      scene.environmentIntensity = night ? 0.03 : kind === "indoors" ? 0.35 : 0.7;
      scene.add(shadowed(set.group));
      if (kind === "outdoors") {
        const sun = sunlight(0xfff1dc, 3, [18, 26, 14], 22);
        sun.shadow.camera.far = 90;
        scene.add(createSkyDome({ preset: "golden-hour", radius: 700 }).mesh, sun, new THREE.HemisphereLight(0xb8d4f5, 0x4a4233, 0.6));
      } else {
        const lamps = lampsOf(set, night);
        const middle = set.bounds.getCenter(v(0, 0, 0));
        const lamp = new THREE.PointLight(0xffe8c8, 24);
        lamp.position.set(middle.x, Math.min(2.2, set.bounds.max.y - 0.3), middle.z);
        scene.background = new THREE.Color(night ? 0x0b1020 : 0x9fb4c8);
        scene.add(new THREE.HemisphereLight(0xdfe8f2, 0x6b5a48, night ? 0.08 : 0.7), ...(lamps.length ? lamps : [lamp]));
      }
      return (t) => {
        act(set, t);
        drawScene(renderer, scene, camera);
      };
    },
    times,
  );

export const scenes: Scene[] = [
  ...(["tatami", "modern"] as const).map((style) => whole("createApartmentRoomSet", "indoors", { as: style, options: { style }, eye: APARTMENT, times: [0, 1.4] })),
  whole("createApartmentRoomSet", "indoors", { as: "paper-burst", options: { paperBurst: true }, eye: APARTMENT, times: [0.4, 0.9] }),
  whole("createConstructionSiteSet", "outdoors", { times: [0, 3] }),
  whole("createExecutiveOfficeSet", "indoors", { times: [0, 20] }),
  whole("createExecutiveOfficeSet", "indoors", { as: "jolt", times: [0.1, 0.5], act: (set, t) => set.jolt!(t) }),
  whole("createFarmSet", "outdoors", { times: [0, 1.5] }),
  whole("createForestClearingSet", "outdoors", { times: [0.5, 1.5], also: ["clearingGroundHeight"] }),
  whole("createLivingRoomHomeSet", "indoors", { times: [0.8, 1.6] }),
  whole("createMangroveRiverSet", "outdoors", { times: [0.5, 2], also: ["mangroveRiverX", "mangroveShoreDistance", "mangroveRiverShare", "mangroveRiverHeight", "mangroveForestDepth"] }),
  whole("createParkSet", "outdoors", { times: [0.5, 2] }),
  whole("createPoliceStationSet", "indoors", { times: [0, 20] }),
  whole("createPoliceStationSet", "indoors", { as: "jolt", times: [0.1, 0.5], act: (set, t) => set.jolt!(t) }),
  whole("createSavannaEnclosureSet", "outdoors", { times: [0.5, 2], also: ["enclosureGroundHeight", "enclosureGrassAt"] }),
  whole("createSavannaPlainsSet", "outdoors", { times: [0.5, 2], also: ["savannaGroundHeight"] }),
  whole("createScienceLabSet", "indoors", { times: [0, 1.5] }),
  whole("createTenementCorridorSet", "indoors", { eye: CORRIDOR, times: [0, 1.2] }),
  whole("createApartmentRoomSet", "indoors", { as: "night", eye: APARTMENT, night: true, times: [0] }),
  whole("createTenementCorridorSet", "indoors", { as: "night", eye: CORRIDOR, night: true, times: [0] }),
  ...(["createExecutiveOfficeSet", "createPoliceStationSet"] as const).map((name) => whole(name, "indoors", { as: "night", night: true, times: [0] })),
  whole("createTropicalBeachSet", "outdoors", { times: [0.5, 2], also: ["tropicalBeachShoreZ", "tropicalBeachInland", "tropicalBeachHeight"] }),
  place("fixLeafCutout", ["fixLeafCutout"], onBall(async () => {
    const { fixLeafCutout } = await import("film-props/sets");
    const leaf = new THREE.MeshStandardMaterial({ color: 0x5f8f3c, transparent: true, alphaMap: leafHoles(), side: THREE.DoubleSide });
    const [fixed] = [fixLeafCutout(new THREE.Mesh(new THREE.PlaneGeometry(), leaf))];
    return (fixed as THREE.Mesh).material as THREE.Material;
  })),
];

function leafHoles() {
  const sheet = document.createElement("canvas");
  sheet.width = sheet.height = 256;
  const pen = sheet.getContext("2d")!;
  pen.fillStyle = "#000";
  pen.fillRect(0, 0, 256, 256);
  pen.fillStyle = "#fff";
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) pen.fillRect(x * 32 + 4, y * 32 + 4, 22, 22);
  return new THREE.CanvasTexture(sheet);
}
