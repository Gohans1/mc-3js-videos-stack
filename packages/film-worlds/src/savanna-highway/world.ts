import { applySetLight, type SetLightSpec } from "film-stage/lights";
import type { LookdevHandle } from "film-stage/lookdev";
import { snapShadowCamera } from "film-stage/shadows";
import { setFurPixelScale } from "real-actor/fur";
import * as THREE from "three";

import type { WorldHandle } from "../types";
import { castBuilder } from "./builder";
import { castAnimals } from "./cast";
import { stageCrash } from "./crash";
import { buildLand, type LandOptions } from "./land";
import { BRIDGE, LANES, TUNNEL_Z, natural } from "./layout";
import { buildRoad, type CrossingSignText, type Road } from "./road";
import { createTube } from "./roof";
import { buildSky } from "./sky";
import { CRASH, MOODS, footY, lampsOn, lightAt, practicalsAt, shadowSubjectAt, SPAN, stage, standingY, underpassLights, type StoryOptions } from "./story";
import { buildTraffic, type Traffic } from "./traffic";

export const SET_TARGET: [number, number, number] = [30, 0.5, 160];

export const SAVANNA_LOOK = {
  lighting: { target: SET_TARGET, distance: 18, shadowExtent: 8, shadowMapSize: 4096 },
  profile: "photoreal",
  toneMapping: "agx",
  agxLook: "punchy",
} as const;

export const LIGHTS = { target: [0, 0, 0] as [number, number, number], keys: [] };

export type MoodName = keyof typeof MOODS;
export const MOOD_AZIMUTH: Record<MoodName, number> = { gold: -8, lit: -8, dusk: -8, night: 140 };

export const BUILD_STATES = ["nothing", "sign", "fence", "culvert", "underpass", "bridge", "walls", "planted"] as const;
export type BuildState = (typeof BUILD_STATES)[number];

export type Area = "road" | "fences" | "signs" | "tunnel" | "bridge" | "traffic" | "crash" | "animals" | "people" | "overlays";

export interface SavannaHighwayOptions extends Pick<LandOptions, "focus" | "lens"> {
  without?: Area[];
  built?: BuildState;
  time?: number;
  mood?: MoodName;
  signs?: CrossingSignText & Pick<StoryOptions, "distance">;
  grass?: LandOptions["grass"];
}

export const PRESETS = {
  film: { grass: "film" },
  savanna: { without: ["road"], mood: "gold" },
  freeway: { built: "nothing", mood: "gold" },
} satisfies Record<string, SavannaHighwayOptions>;

export async function buildSavannaHighway(renderer: THREE.WebGLRenderer, scene: THREE.Scene | null = null, options: SavannaHighwayOptions = PRESETS.film) {
  const out = new Set(options.without);
  const has = (area: Area) => !out.has(area);
  const road = has("road");
  const story = road && options.built === undefined;
  const rank = BUILD_STATES.indexOf(options.built ?? "planted");
  const held = (t: number) => options.time ?? t;
  const tube = createTube();
  let now = 0;
  const omitted = { tunnel: !has("tunnel"), bridge: !has("bridge") };
  const foot = (x: number, z: number, t: number) => footY(x, z, t, omitted);
  const dug = rank >= 4 ? 2 : rank === 3 ? 1 : 0;
  const ground = !road ? (x: number, z: number) => natural(x, z) : story ? (x: number, z: number) => foot(x, z, now) : (x: number, z: number) => standingY(x, z, has("tunnel") ? dug : 0, has("bridge") && rank >= 5 ? 1 : 0);
  const sowing = options.grass ?? (story ? "film" : "follow");
  const [land, freeway, traffic, sky, animals, builder] = await Promise.all([
    buildLand(tube, { road, focus: options.focus, lens: options.lens, grass: sowing }),
    road ? buildRoad(tube, options.signs) : undefined,
    road && has("traffic") ? buildTraffic() : undefined,
    buildSky(renderer),
    story ? castAnimals() : undefined,
    story && has("people") ? castBuilder(ground) : undefined,
  ]);
  const start = new THREE.PerspectiveCamera();
  start.position.set(SET_TARGET[0], SET_TARGET[1] + 2, SET_TARGET[2]);
  land.see(start);
  const group = new THREE.Group();
  group.name = "World";
  group.add(land.group);
  if (freeway) group.add(freeway.group);
  if (traffic) group.add(traffic.group);
  group.add(sky.dome);
  const cast = new THREE.Group();
  cast.name = "Animals";
  if (animals) {
    cast.add(...animals.herd.map((d) => d.root), ...animals.elk.map((d) => d.root), ...animals.cougars.map((c) => c.root), animals.coyote.root);
    group.add(cast);
    cast.visible = has("animals");
  }
  const crash = traffic && story && has("crash") && options.time === undefined ? stageCrash(traffic, CRASH) : undefined;
  if (traffic && story) packOverTunnel(traffic);
  const props = freeway && animals ? stage(freeway, land, animals, { distance: options.signs?.distance, overlays: has("overlays"), ground: foot }) : undefined;
  if (props) group.add(props.group);
  if (crash) group.add(crash.group);
  if (builder) group.add(builder.group);
  scene?.add(group);

  const leaveOut = () => {
    if (!freeway) return;
    if (!has("fences")) {
      freeway.fence(-1);
      freeway.links(-1);
      freeway.eastFunnel(-1);
    }
    if (!has("signs")) freeway.deerSign.visible = freeway.money.visible = false;
    if (!has("tunnel")) {
      land.dig(0);
      land.scatterRocks(0);
      land.cutGrass(0);
      freeway.tunnel(0, 0.5);
      freeway.xray(0);
    }
    if (!has("bridge")) {
      land.fill(0);
      land.fillPlants(0);
      land.deck.visible = false;
      freeway.crossing.group.visible = freeway.crossing.base.visible = false;
    }
  };
  if (freeway && !story) {
    applyBuild(freeway, land, rank);
    leaveOut();
  }

  const objects: [THREE.Object3D, string][] = [
    ...(animals
      ? [
          ...animals.herd.map((d, i): [THREE.Object3D, string] => [d.root, `Deer ${i + 1}`]),
          ...animals.elk.map((d, i): [THREE.Object3D, string] => [d.root, `Elk ${i + 1}`]),
          ...animals.cougars.map((c, i): [THREE.Object3D, string] => [c.root, `Mountain lion ${i + 1}`]),
          [animals.coyote.root, "Coyote"] as [THREE.Object3D, string],
        ]
      : []),
    ...(freeway ? [[freeway.crossing.group, "Wildlife crossing"] as [THREE.Object3D, string], [freeway.money, "Crossing sign"] as [THREE.Object3D, string]] : []),
    ...(builder ? [[builder.group, "Builder"] as [THREE.Object3D, string]] : []),
  ];
  const size = new THREE.Vector2();
  const ahead = new THREE.Vector3();
  const warnings = [...(builder?.warnings ?? []), `sun of the clear sky at azimuth ${sky.sun("clear").azimuth.toFixed(1)}`];
  const fixed = options.mood ?? (story ? undefined : "gold");
  const lightNow = (t: number) => (fixed ? { mood: MOODS[fixed], sky: { from: MOODS[fixed].skyName, to: MOODS[fixed].skyName, k: 0 }, azimuth: MOOD_AZIMUTH[fixed], keyShare: 1 } : lightAt(t));

  return {
    group,
    objects,
    warnings,
    near: 0.08,
    far: 6000,
    lighting: { shadowMapSize: 4096 },
    land,
    road: freeway,
    traffic,
    skyDome: sky,
    animals,
    builder,
    heightAt: ground,
    update(t: number) {
      setFurPixelScale(renderer.getDrawingBufferSize(size).y);
      now = held(t);
      land.update(t);
      props?.act(now);
      if (props && freeway && sowing === "follow") freeway.crossing.group.visible = now >= SPAN.from;
      if (props) leaveOut();
      builder?.draw(now);
    },
    afterCamera(cam: THREE.Camera, t: number) {
      land.see(cam);
      traffic?.update(t, cam);
      crash?.update(t, cam);
      props?.afterCamera(held(t), cam);
    },
    light(look: LookdevHandle, frame: THREE.Scene, cam: THREE.Camera, clock: number) {
      const t = held(clock);
      const { mood, sky: skies, azimuth, keyShare } = lightNow(t);
      cam.getWorldDirection(ahead);
      const height = Math.max(1, cam.position.y - (road ? (story ? foot(cam.position.x, cam.position.z, t) : ground(cam.position.x, cam.position.z)) : natural(cam.position.x, cam.position.z)));
      const aloft = THREE.MathUtils.smoothstep(height, 15, 28);
      const cap = THREE.MathUtils.lerp(70, 170, aloft);
      const reachOut = ahead.y < -0.02 ? Math.min(cap, height / -ahead.y) : 70;
      const low = 1 - THREE.MathUtils.smoothstep(height, 8, 25);
      const along = reachOut * THREE.MathUtils.lerp(1, 0.5, low);
      const subject = story ? shadowSubjectAt(t) : { x: (BRIDGE.west + BRIDGE.east) / 2, z: BRIDGE.z, reach: 70, k: 0 };
      const fx = THREE.MathUtils.lerp(cam.position.x + ahead.x * along, subject.x, subject.k);
      const fz = THREE.MathUtils.lerp(cam.position.z + ahead.z * along, subject.z, subject.k);
      const reach = THREE.MathUtils.lerp(THREE.MathUtils.clamp(THREE.MathUtils.lerp(reachOut * 0.55 + height * 0.25, reachOut * 0.5 + 8, low), 16, THREE.MathUtils.lerp(60, 110, aloft)), subject.reach, subject.k);
      land.focus(fx, fz, reach);
      const underpass = freeway && !story && has("tunnel") && rank >= 4;
      const spec: SetLightSpec = {
        key: { color: mood.key, intensity: mood.power * keyShare, azimuth, elevation: mood.el, castShadow: true, shadowExtent: reach, shadowRadius: mood.soft, ...(sowing === "follow" && { distance: reach * 2.5 }) },
        fill: { color: mood.ground, intensity: mood.uplift * tube.openAt(cam.position), azimuth: azimuth + 180, elevation: -40 },
        hemi: { sky: mood.sky, ground: mood.ground, intensity: mood.bounce },
        fog: { mode: "exp2", color: mood.fog, density: mood.density },
        practicals: underpass ? underpassLights(THREE.MathUtils.lerp(1, 0.3, THREE.MathUtils.clamp((mood.power - 0.75) / 5.45, 0, 1)), freeway.wide) : freeway && story ? practicalsAt(t, freeway.wide) : [],
      };
      applySetLight(look.lightingRig, spec, [fx, 0, fz], undefined, { t: clock });
      snapShadowCamera(look.lightingRig.key);
      land.setSun(azimuth, mood.el, (mood.power * keyShare) / MOODS.gold.power);
      look.post.setExposure(mood.exposure);
      traffic?.setLamps(mood.lamps, THREE.MathUtils.clamp((1.6 - mood.power) / 0.85, 0, 1));
      const towards = skies.k > 0.5;
      sky.set(frame, {
        name: towards ? skies.to : skies.from,
        to: towards ? skies.from : skies.to,
        mix: towards ? 1 - skies.k : skies.k,
        sunAzimuth: azimuth,
        gain: mood.gain,
        tint: mood.tint,
        haze: mood.haze,
        hazeAmount: mood.hazeAmount,
        env: mood.env,
      });
    },
    dispose() {
      land.dispose();
      freeway?.dispose();
      traffic?.dispose();
      sky.dispose();
      animals?.dispose();
      builder?.dispose();
      props?.dispose();
      crash?.dispose();
    },
  } satisfies WorldHandle & Record<string, unknown>;

  function applyBuild(way: Road, valley: typeof land, state: number) {
    way.deerSign.visible = state >= 1;
    way.fence(state >= 2 ? 1e5 : -1);
    way.links(state >= 7 ? 1e5 : -1);
    way.eastFunnel(state >= 7 ? 1e5 : -1);
    valley.dig(dug);
    valley.scatterRocks(state >= 4 ? 1 : 0);
    valley.cutGrass(state >= 4 ? 1 : 0);
    way.tunnel(dug, 0.5);
    way.xray(0);
    way.wide.glow(state >= 4 ? lampsOn(Infinity) : 0);
    const spanned = state >= 5 ? 1 : 0;
    valley.fill(spanned);
    valley.fillPlants(spanned);
    way.crossing.group.visible = way.crossing.base.visible = state >= 5;
    way.money.visible = state >= 5;
    way.crossing.fill(spanned);
    way.crossing.extend(spanned);
    way.crossing.walls(Array.from({ length: 20 }, () => (state >= 6 ? 1 : 0)));
    way.crossing.grow(state >= 7 ? 1 : 0);
    valley.deck.visible = state >= 7;
    valley.deck.scale.set(1, 1, 1);
    valley.deck.position.y = 0;
  }
}
export type SavannaHighway = Awaited<ReturnType<typeof buildSavannaHighway>>;

function packOverTunnel(traffic: Traffic) {
  const paints = ["#e9e9e6", "#0d0e10", "#5d6166", "#a7abae", "#7a1010", "#1c2f57"];
  let n = 0;
  for (const side of [1, -1] as const)
    for (let lane = 0; lane < LANES; lane++)
      for (let k = -2; k <= 2; k++, n++) traffic.hero({ lane, side, t: 21.2, z: TUNNEL_Z + k * 12 + lane * 2.6 * side, paint: paints[n % paints.length]!, model: n % 5 });
}
