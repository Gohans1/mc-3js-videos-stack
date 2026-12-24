import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Stage } from "../area";
import type { Kit } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";
import { AIRCRAFT, airliner, mainGear, noseGear } from "./aircraft";

/**
 * Runway, taxiway, lights and signs in metres after FAA AC 150/5340-1M (markings), 150/5340-18 (signs) and the Aeronautical
 * Information Manual 2-1 and 2-3. A runway starts at z = 0 and runs to -z; landing traffic comes from +z.
 */
export const RUNWAY = { length: 2600, half: 22.5, edge: 30, taxiway: 122, taxiwayHalf: 7.5, hold: 76, touchdown: 400, papi: 310 } as const;

const WHITE = "paint#d9d9d3";
const YELLOW = "paint#d8a512";

/** Paint on the ground, `x` and `z` its middle. */
const mark = (k: Kit, mat: string, w: number, d: number, x: number, z: number, ry = 0, y = 0.012) => k.box(mat, w, 0.004, d, x, y, z, { bevel: 0, ry });

/** Runway numbers are 18.3 m tall and read by a pilot on approach, so their top is at -z. */
function designator(k: Kit, words: string, z: number, ry: number) {
  const [w, h] = [words.length * 8.6, 18.3];
  const key = drawnKey(`runway_${words}`, { w, h, pxPerM: 40, roughness: 0.8, draw: (c, pw, ph) => {
    c.fillStyle = "#4c4b48";
    c.fillRect(0, 0, pw, ph);
    c.save();
    c.translate(pw / 2, ph / 2);
    c.scale(0.62, 1);
    text(c, words, 0, ph * 0.045, ph * 1.32, { align: "center", colour: "#d9d9d3", weight: 700, font: "Arial, sans-serif" });
    c.restore();
  } });
  k.print(key, w, h, 0, 0.013, z, { rx: -Math.PI / 2, ry });
}

/** Everything painted on a 45 m precision runway, numbers at both ends. */
export function runwayMarkings(k: Kit, numbers: readonly [string, string] = ["27", "9"]) {
  const L = RUNWAY.length;
  for (const [end, dir] of [[0, -1], [-L, 1]] as const) {
    const at = (d: number) => end + dir * d;
    for (const s of [-1, 1]) {
      for (let i = 0; i < 6; i++) mark(k, WHITE, 1.75, 45.7, s * (1.75 + 0.875 + i * 3.5), at(6 + 22.85));
      mark(k, WHITE, 9.1, 45.7, s * (10.95 + 4.55), at(311 + 22.85));
      // Touchdown zone: three, two, two, one, one bars a side, 152 m apart.
      for (const [n, d] of [[3, 152], [2, 457], [2, 610], [1, 762], [1, 914]] as const)
        for (let i = 0; i < n; i++) mark(k, WHITE, 1.8, 22.9, s * (10.8 + 0.9 + i * 3.3), at(d + 11.45));
    }
    designator(k, dir < 0 ? numbers[0] : numbers[1], at(6 + 45.7 + 12 + 9.15), dir < 0 ? 0 : Math.PI);
  }
  for (let z = 98; z < L - 98; z += 60.8) mark(k, WHITE, 0.9, 36.5, 0, -z - 18.25);
  for (const s of [-1, 1]) mark(k, WHITE, 0.9, L, s * (RUNWAY.half - 0.45), -L / 2);
  mark(k, WHITE, 2 * RUNWAY.half, 0.9, 0, 0);
  mark(k, WHITE, 2 * RUNWAY.half, 0.9, 0, -L);
  // Chevrons on the blast pads before both ends.
  for (const [end, dir] of [[0, 1], [-L, -1]] as const)
    for (let i = 0; i < 3; i++) for (const s of [-1, 1]) mark(k, YELLOW, 0.9, 25, s * 8.7, end + dir * (16 + i * 18), dir * s * -0.785);
  // Rubber laid down by the main wheels where aircraft touch, thinning out along the roll.
  const random = mulberry32(27);
  for (let i = 0; i < 150; i++) {
    const d = 170 + random() ** 1.6 * 640;
    const x = (random() < 0.5 ? -1 : 1) * (2.9 + random() * 2.4) + (random() - 0.5) * 3;
    k.stain("stain_tyre", 0.7 + random() * 0.8, 30 + random() * 70, x, -d, 0.016 + i * 0.00002, (random() - 0.5) * 0.006);
  }
}

/** Yellow centreline through points, with the double edge line of a paved shoulder when `half` is given. */
export function taxiLine(k: Kit, points: readonly (readonly [number, number])[], half = 0) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, "centripetal");
  const n = Math.max(2, Math.ceil(curve.getLength() / 1.5));
  const pts = curve.getSpacedPoints(n);
  const run = (offset: number, width: number, mat: string, y: number) => {
    const line = pts.map((p, i) => {
      const t = pts[Math.min(i + 1, n)]!.clone().sub(pts[Math.max(i - 1, 0)]!).normalize();
      return [p.x - t.z * offset, y, p.z + t.x * offset] as const;
    });
    k.strap(mat, line, width, [0, 1, 0], 0.003);
  };
  run(0, 0.5, "paint#24262a", 0.01);
  run(0, 0.16, YELLOW, 0.014);
  if (half) for (const s of [-1, 1]) for (const d of [0, 0.3]) run(s * (half - d), 0.15, YELLOW, 0.012);
}

/** Hold position marking across a taxiway along z at x = `x`: solid lines on the side aircraft wait, dashed towards the runway (at -x). */
export function holdLine(k: Kit, x: number, z0: number, z1: number) {
  mark(k, "paint#24262a", 2.6, z1 - z0, x, (z0 + z1) / 2, 0, 0.012);
  for (const [i, dashed] of [true, true, false, false].entries()) {
    const at = x + (i - 1.5) * 0.6;
    if (!dashed) mark(k, YELLOW, 0.3, z1 - z0, at, (z0 + z1) / 2, 0, 0.015);
    else for (let z = z0; z < z1; z += 1.8) mark(k, YELLOW, 0.3, 0.9, at, z + 0.45, 0, 0.015);
  }
}

type SignPart = { words: string; kind: "location" | "direction" | "mandatory" };
const SIGN_COLOURS = { location: ["#15171a", "#ffc81e"], direction: ["#ffc81e", "#15171a"], mandatory: ["#b5161c", "#ffffff"] } as const;

/** Lit airfield sign on frangible legs, its front to +z; parts side by side as on the real boards. */
export function taxiSign(k: Kit, parts: readonly SignPart[], back?: readonly SignPart[]) {
  const h = 0.76;
  const width = (list: readonly SignPart[]) => list.reduce((w, p) => w + 0.42 + [...p.words].length * 0.36, 0);
  const w = Math.max(width(parts), back ? width(back) : 0);
  for (const s of [-1, 1]) {
    k.cyl("paint#d8a512", 0.03, 0.34, s * (w / 2 - 0.25), 0, 0, { sides: 14 });
    k.cyl("concrete", 0.16, 0.03, s * (w / 2 - 0.25), 0, 0, { sides: 20 });
  }
  k.box("paint#cfd1cf", w + 0.08, h + 0.08, 0.24, 0, 0.32, 0, { bevel: 0.015 });
  for (const [list, ry] of [[parts, 0], ...(back ? [[back, Math.PI] as const] : [])] as const) {
    const name = list.map((p) => `${p.kind}-${p.words}`).join("_").replace(/[^A-Za-z0-9-]/g, (c) => `u${c.charCodeAt(0)}`);
    const key = drawnKey(`taxi_${name}`, { w, h, pxPerM: 260, roughness: 0.4, lit: 1.5, draw: (c, pw, ph) => {
      const scale = pw / width(list);
      let x = 0;
      for (const p of list) {
        const step = (0.42 + [...p.words].length * 0.36) * scale;
        const [ground, ink] = SIGN_COLOURS[p.kind];
        c.fillStyle = ground;
        c.fillRect(x, 0, step, ph);
        if (p.kind === "location") {
          c.strokeStyle = ink;
          c.lineWidth = ph * 0.05;
          c.strokeRect(x + ph * 0.09, ph * 0.09, step - ph * 0.18, ph * 0.82);
        }
        text(c, p.words, x + step / 2, ph * 0.53, ph * 0.66, { align: "center", colour: ink, weight: 700, max: step * 0.84 });
        x += step;
      }
    } });
    k.print(key, w, h, 0, 0.36 + h / 2, ry ? -0.123 : 0.123, { ry });
  }
}

export interface FieldLight {
  at: readonly [number, number, number];
  colour: string;
  /** Unit direction the lamp shines; left out it is seen from all round. */
  to?: readonly [number, number, number];
  /** Approach-slope lamp: white seen from above this angle in degrees, red from below. */
  slope?: number;
  power?: number;
}

/**
 * Lamps of an airfield as points that stay visible for kilometres, the way real ones do, though each is only 20 cm wide.
 * `gain` is their brightness: about 3 by day, 9 at night.
 */
export function fieldLights(lights: readonly FieldLight[], gain: number) {
  const g = new THREE.BufferGeometry();
  const c = new THREE.Color();
  g.setAttribute("position", new THREE.Float32BufferAttribute(lights.flatMap((l) => l.at), 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(lights.flatMap((l) => c.set(l.colour).multiplyScalar(l.power ?? 1).toArray()), 3));
  g.setAttribute("aim", new THREE.Float32BufferAttribute(lights.flatMap((l) => [...(l.to ?? [0, 0, 0]), l.slope === undefined ? -1 : Math.sin((l.slope * Math.PI) / 180)]), 4));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uGain: { value: gain }, uScale: { value: 1000 } },
    vertexShader: `
attribute vec3 color; attribute vec4 aim; uniform float uGain; uniform float uScale; varying vec3 vLamp;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 mvPosition = viewMatrix * world;
  gl_Position = projectionMatrix * mvPosition;
  vec3 look = cameraPosition - world.xyz;
  float far = length(look);
  look /= max(far, 0.01);
  float seen = dot(aim.xyz, aim.xyz) > 0.5 ? smoothstep(0.1, 0.55, dot(look, normalize(aim.xyz))) : 1.0;
  vec3 tint = aim.w > 0.0 ? mix(vec3(1.0, 0.05, 0.02), vec3(1.0, 0.93, 0.82), smoothstep(aim.w - 0.0008, aim.w + 0.0008, look.y)) : color;
  float size = uScale * 0.34 / max(far, 0.5);
  gl_PointSize = clamp(size, 3.0, 60.0);
  vLamp = tint * uGain * seen * min(1.0, 0.35 + size / 3.0) * exp(-far * 0.00035);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `
varying vec3 vLamp;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vLamp * smoothstep(1.0, 0.25, r), 1.0);
}`,
  });
  const points = new THREE.Points(g, material);
  points.name = "airfield lights";
  points.frustumCulled = false;
  const size = new THREE.Vector2();
  points.onBeforeRender = (renderer, _scene, camera) => {
    renderer.getDrawingBufferSize(size);
    material.uniforms.uScale!.value = size.y * 0.5 * (camera as THREE.PerspectiveCamera).projectionMatrix.elements[5]!;
  };
  return points;
}

const [LAMP, GREEN, RED, BLUE] = ["#fff1d6", "#2bff7a", "#ff2414", "#3560ff"];

/** Edge, threshold, centreline, touchdown and approach lamps of the runway, with its two approach-slope units. */
export function runwayLights(): FieldLight[] {
  const L = RUNWAY.length;
  const list: FieldLight[] = [];
  const [ahead, back] = [[0, 0.05, -1], [0, 0.05, 1]] as const;
  for (let z = 0; z <= L; z += 60) for (const s of [-1, 1]) {
    // The last 600 m show amber to the pilot running towards them.
    list.push({ at: [s * (RUNWAY.half + 1.5), 0.35, -z], colour: z > L - 600 ? "#ffb52e" : LAMP, to: back, power: 0.7 });
    list.push({ at: [s * (RUNWAY.half + 1.5), 0.35, -z], colour: z < 600 ? "#ffb52e" : LAMP, to: ahead, power: 0.7 });
  }
  for (let x = -21; x <= 21; x += 3) for (const [z, out, into] of [[1.5, back, ahead], [-L - 1.5, ahead, back]] as const) {
    list.push({ at: [x, 0.3, z], colour: GREEN, to: out });
    if (Math.abs(x) > 8) list.push({ at: [x, 0.3, z], colour: RED, to: into });
  }
  for (let z = 22; z < L; z += 15) list.push({ at: [0.6, 0.03, -z], colour: z > L - 300 || (z > L - 900 && Math.round(z / 15) % 2) ? RED : LAMP, to: back, power: 0.5 });
  for (let z = 60; z < 900; z += 30) for (const s of [-1, 1]) for (const d of [0, 1.5, 3]) list.push({ at: [s * (11 + d), 0.03, -z], colour: LAMP, to: back, power: 0.4 });
  // Approach lamps: bars of five every 60 m out to 730 m, a wide bar at 300 m.
  for (let z = 60; z <= 732; z += 61) for (let i = -2; i <= 2; i++) list.push({ at: [i, approachHeight(z), z], colour: LAMP, to: back });
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) list.push({ at: [s * (5 + i * 1.5), approachHeight(305), 305], colour: LAMP, to: back });
  for (const [i, slope] of [3.5, 3.17, 2.83, 2.5].entries()) for (const d of [-0.18, 0.18]) list.push({ at: [-(RUNWAY.half + 15 + i * 9) + d, 0.62, -RUNWAY.papi + 0.75], colour: LAMP, slope, to: back, power: 1.5 });
  return list;
}

const approachHeight = (z: number) => 0.4 + Math.max(0, z - 120) * 0.0028;

/** The hardware the lamps sit in: approach bars on frangible masts, slope units, edge lamps near `around`. */
export function lampFittings(k: Kit, around: readonly [number, number], reach: number) {
  for (let z = 60; z <= 732; z += 61) {
    const h = approachHeight(z) - 0.12;
    for (const x of z === 304 ? [-8, 0, 8] : [0]) {
      for (const s of [-1.2, 1.2]) k.cyl("paint#c9421c", 0.03, h, x + s, 0, z, { sides: 10 });
      k.box("paint#c9421c", 4.6, 0.05, 0.05, x, h, z, { bevel: 0.006 });
    }
    for (let i = -2; i <= 2; i++) k.cyl("paint#2b2d30", 0.09, 0.16, i, h + 0.12, z, { axis: "z", sides: 16 });
  }
  for (let i = 0; i < 4; i++) k.at(-(RUNWAY.half + 15 + i * 9), 0, -RUNWAY.papi, 0, () => {
    k.box("concrete", 1.7, 0.08, 1.9, 0, -0.02, 0, { bevel: 0.01 });
    for (const [x, z] of [[-0.45, 0.4], [0.45, 0.4], [0, -0.5]] as const) k.cyl("paint#d8a512", 0.03, 0.42, x, 0.05, z, { sides: 10 });
    k.box("paint#d9762a", 1.15, 0.34, 1.45, 0, 0.45, 0, { bevel: 0.02 });
    for (const s of [-1, 1]) k.cyl("glassDark", 0.1, 0.02, s * 0.18, 0.62, 0.73, { axis: "z", sides: 20 });
  });
  const near = (x: number, z: number) => Math.hypot(x - around[0], z - around[1]) < reach;
  for (let z = 0; z <= RUNWAY.length; z += 60) for (const s of [-1, 1]) if (near(s * 24, -z)) edgeLamp(k, s * (RUNWAY.half + 1.5), -z, "#e9e4d4");
}

/** Elevated edge lamp: base plate, yellow stem, glass dome. */
export function edgeLamp(k: Kit, x: number, z: number, glass: string) {
  k.cyl("steel#8d9190", 0.13, 0.02, x, 0, z, { sides: 18 });
  k.cyl("paint#d8a512", 0.025, 0.2, x, 0.02, z, { sides: 12 });
  k.cyl("paint#2b2d30", 0.055, 0.07, x, 0.2, z, { sides: 16 });
  k.lathe(`gloss${glass}`, [[0.05, 0], [0.055, 0.05], [0.04, 0.1], [0, 0.12]], x, 0.27, z, { sides: 18 });
}

/** Orange and white windsock on a mast, streaming to +x. */
export function windsock(k: Kit) {
  k.cyl("paint#e6e6e1", 0.06, 6, 0, 0, 0, { r2: 0.04, sides: 16 });
  for (let i = 0; i < 5; i++) k.geo(i % 2 ? "fabric#e4e2da" : "fabric#d9571c", new THREE.CylinderGeometry(0.45 - (i + 1) * 0.045, 0.45 - i * 0.045, 0.74, 28, 1, true).rotateZ(-Math.PI / 2 - 0.12), new THREE.Matrix4().setPosition(0.5 + i * 0.73, 5.85 - i * 0.09, 0));
  k.geo("steel", new THREE.TorusGeometry(0.45, 0.012, 8, 32).rotateY(Math.PI / 2), new THREE.Matrix4().setPosition(0.12, 5.9, 0));
  for (let i = 0; i < 12; i++) k.box(i % 2 ? "concrete#d9d9d3" : "paint#d9571c", 1.2, 0.03, 0.35, Math.cos((i / 12) * 6.283) * 4.5, 0, Math.sin((i / 12) * 6.283) * 4.5, { ry: -(i / 12) * 6.283 + Math.PI / 2, bevel: 0.004 });
}

/** Landing-system aerials: a row of orange frames across the far end. */
export function localizer(k: Kit) {
  for (let i = -7; i <= 7; i++) {
    for (const z of [-0.5, 0.5]) k.pipe("paint#d9571c", [[i * 2.2, 0, z], [i * 2.2, 2.4, 0]], 0.03, { sides: 8 });
    k.box("paint#d9571c", 0.08, 0.08, 2.6, i * 2.2, 2.4, 0, { bevel: 0.01 });
    for (let j = 0; j < 5; j++) k.box("paint#e6e6e1", 1 - j * 0.12, 0.03, 0.03, i * 2.2, 2.44, -1.2 + j * 0.6, { bevel: 0 });
  }
  k.box("paint#d9571c", 3, 2.4, 2.4, 22, 0, -4, { bevel: 0.03 });
}

/** Ragged clumps of trees along x. */
export function treeLine(k: Kit, x0: number, x1: number, z: number, n: number, seed: number) {
  const random = mulberry32(seed);
  for (let i = 0; i < n; i++) {
    const x = x0 + (i / n) * (x1 - x0) + random() * 6;
    const h = 7 + random() * 8;
    k.geo(`grass${["#2f3b22", "#384628", "#29351f"][i % 3]}`, crown(h * 0.55, h, i), new THREE.Matrix4().setPosition(x, 0, z - random() * 60));
  }
}

/** The open field as a building beside it sees it: apron slabs, one taxiway, grass, trees and a hill, all towards -z from z = 0. */
export function openField(k: Kit, y = -0.01, half = 90) {
  k.floor("slab#8f8d86", -half, -70, half, 0, y);
  for (let x = -half; x < half; x += 7.5) k.box("rubber#4c4b48", 0.022, 0.002, 70, x, y - 0.0008, -35, { bevel: 0 });
  for (let z = -67.5; z < -1; z += 7.5) k.box("rubber#4c4b48", half * 2, 0.002, 0.022, 0, y - 0.0008, z, { bevel: 0 });
  k.floor("asphalt#504f4b", -500, -100, 500, -70, y - 0.002);
  k.box("paint#d8a512", 1000, 0.003, 0.2, 0, y - 0.0015, -85, { bevel: 0 });
  k.floor("grass#56613a", -500, -700, 500, -100, y - 0.02);
  k.floor("grass#56613a", -500, -70, -half, 60, y - 0.02);
  k.floor("grass#56613a", half, -70, 500, 60, y - 0.02);
  treeLine(k, -420, 420, -360, 150, 31);
  ridge(k, -640, 60, "#5d6d72", 5, 700);
}

/** A flat outline of hills along x, `h` metres high. */
export function ridge(k: Kit, z: number, h: number, colour: string, seed: number, half = 1300) {
  const shape = new THREE.Shape([new THREE.Vector2(-half, -4)]);
  for (let i = 0; i <= 80; i++) {
    const u = i / 80;
    shape.lineTo(-half + u * half * 2, h * (0.35 + 0.3 * Math.sin(u * 7 + seed) + 0.2 * Math.sin(u * 17 + seed * 2) + 0.08 * Math.sin(u * 43 + seed)));
  }
  shape.lineTo(half, -4);
  k.extrude(`grass${colour}`, shape, 1, { bevel: 0, matrix: new THREE.Matrix4().setPosition(0, 0, z) });
}

function crown(r: number, h: number, seed: number) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.getAttribute("position");
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = 1 + 0.22 * Math.sin(v.x * 5 + seed) * Math.sin(v.y * 6 + seed * 1.7) + 0.16 * Math.sin(v.z * 9 + seed * 2.3);
    p.setXYZ(i, v.x * r * n, h * 0.5 + v.y * h * 0.52 * n, v.z * r * n);
  }
  g.computeVertexNormals();
  return g;
}

/** Where an aircraft is: main wheels' contact point, compass turn about y (0 flies to -z), nose-up pitch, gear 0 down to 1 up. */
export interface FlightPose {
  at: readonly [number, number, number];
  turn: number;
  pitch: number;
  gear: number;
  shown: boolean;
}

/** The airliner as a thing that flies and rolls: gear that folds, lamps that flash. `pose` is asked at every frame. */
export function flyer(stage: Stage, name: string, flaps: number, pose: (t: number) => FlightPose) {
  const root = new THREE.Group();
  root.rotation.order = "YXZ";
  const inner = new THREE.Group();
  inner.position.z = -AIRCRAFT.main;
  root.add(inner);
  const hinge = { nose: 1.55, main: 1.95 };
  inner.add(stage.piece("", (k) => airliner(k, { gear: false, flaps })));
  const nose = stage.piece("", (k) => k.at(0, -hinge.nose, 0, 0, () => noseGear(k)), [0, hinge.nose, AIRCRAFT.nose]);
  const mains = [-1, 1].map((s) => stage.piece("", (k) => k.at(0, -hinge.main, 0, 0, () => mainGear(k, s)), [s * AIRCRAFT.track, hinge.main, AIRCRAFT.main]));
  const lamp = (key: string, spots: readonly (readonly [number, number, number])[], r: number) => {
    const p = stage.piece("", (k) => { for (const [x, y, z] of spots) k.geo(key, new THREE.SphereGeometry(r, 12, 8), new THREE.Matrix4().setPosition(x, y, z)); });
    inner.add(p);
    return p;
  };
  const landing = lamp("glow60#fff6e6", [[-1.75, 2.02, 14.75], [1.75, 2.02, 14.75]], 0.09);
  const strobe = lamp("glow60#f4f8ff", [[-16.95, 4.2, 23.6], [16.95, 4.2, 23.6], [0, 4.2, 38.2]], 0.07);
  const beacon = lamp("glow30#ff2010", [[0, 5.24, 14.5], [0, 0.98, 15.5]], 0.08);
  inner.add(nose, ...mains);
  stage.add(root, name);
  stage.tick((t) => {
    const p = pose(t);
    root.visible = p.shown;
    root.position.set(...p.at);
    root.rotation.set(p.pitch, p.turn, 0);
    nose.rotation.x = p.gear * 1.62;
    for (const [i, m] of mains.entries()) m.rotation.z = (i ? -1 : 1) * p.gear * 1.52;
    landing.visible = p.at[1] < 3000;
    strobe.visible = t % 1.1 < 0.05 || (t % 1.1 > 0.12 && t % 1.1 < 0.17);
    beacon.visible = (t + 0.4) % 1.25 < 0.12;
  });
  return root;
}

const ramp = THREE.MathUtils.smoothstep;
const DEG = Math.PI / 180;

/** Follows points on the ground at a steady speed. */
function follow(points: readonly (readonly [number, number])[]) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, "centripetal");
  const length = curve.getLength();
  return (s: number) => {
    const u = Math.min(1, Math.max(0, s / length));
    const [p, d] = [curve.getPointAt(u), curve.getTangentAt(u)];
    return { x: p.x, z: p.z, turn: Math.atan2(-d.x, -d.z), length };
  };
}

const EXIT = follow([[0, -1440], [9, -1505], [60, -1600], [108, -1690], [122, -1770], [122, -1850], [150, -1900], [330, -1905]]);

/**
 * One landing, `u` seconds after the main wheels touch: a 3 degree path at 70 m/s (136 knots) over the threshold at 15 m, a flare
 * from 8.5 m, 2.2 m/s² of braking, and off to the right at a fast exit after 1040 m.
 */
export function landing(u: number): FlightPose {
  const v = 69;
  if (u < 0) {
    const h = u > -4 ? -0.6 * u + (3.07 / 8) * u * u : 8.54 - 3.67 * (u + 4);
    return { at: [0, h, -RUNWAY.touchdown - v * u], turn: 0, pitch: (2.6 + 2.9 * ramp(u, -4, 0)) * DEG, gear: 0, shown: u > -75 };
  }
  const braked = Math.min(u, (v - 15) / 2.2);
  const run = v * braked - 1.1 * braked * braked;
  const pitch = 5.5 * DEG * (1 - ramp(u, 0.8, 5.5));
  if (u <= braked) return { at: [0, 0, -RUNWAY.touchdown - run], turn: 0, pitch, gear: 0, shown: true };
  const p = EXIT(12.5 * (u - braked) - (1440 - RUNWAY.touchdown - run));
  if (-RUNWAY.touchdown - run - 12.5 * (u - braked) > -1440) return { at: [0, 0, -RUNWAY.touchdown - run - 12.5 * (u - braked)], turn: 0, pitch: 0, gear: 0, shown: true };
  return { at: [p.x, 0, p.z], turn: p.turn, pitch: 0, gear: 0, shown: 12.5 * (u - braked) < p.length };
}

/**
 * One take-off, `u` seconds after the brakes come off at z = -90: 2.3 m/s² to 75 m/s (146 knots), nose up at 3 degrees a second to 15,
 * wheels leave the ground at 8 degrees, gear up once it climbs.
 */
export function takeOff(u: number): FlightPose {
  const a = 2.3;
  const rotate = 75 / a;
  if (u <= 0) return { at: [0, 0, -90], turn: 0, pitch: 0, gear: 0, shown: true };
  const z = u < rotate ? 0.5 * a * u * u : 0.5 * a * rotate * rotate + 75 * (u - rotate) + 0.45 * (u - rotate) ** 2;
  const pitch = 15 * ramp(u, rotate, rotate + 6.5);
  const up = Math.max(0, u - rotate - 3.2);
  const height = up < 6 ? (14 / 12) * up * up : 42 + 14 * (up - 6);
  return { at: [0, height, -90 - z], turn: 0, pitch: pitch * DEG, gear: ramp(up, 3, 10), shown: height < 900 };
}

const QUEUE = follow([[RUNWAY.taxiway, -330], [RUNWAY.taxiway, -120], [RUNWAY.taxiway, -56], [118, -36], [109, -26.5], [97, -25]]);
const LINE_UP = follow([[97, -25], [40, -25], [14, -31], [2, -52], [0, -90]]);

/** The whole run of a departure, `t` seconds into the cycle: waits at the line, lines up behind the landing, goes once the runway is clear; then the next one rolls up. */
export function departure(t: number): FlightPose {
  const onGround = (p: { x: number; z: number; turn: number }): FlightPose => ({ at: [p.x, 0, p.z], turn: p.turn, pitch: 0, gear: 0, shown: true });
  const ease = (x: number) => x * x * (3 - 2 * x);
  if (t < 24) return onGround(QUEUE(1e6));
  if (t < 54) {
    const p = LINE_UP(0);
    return onGround(LINE_UP(p.length * ease((t - 24) / 30)));
  }
  if (t < 126) return takeOff(t - 66);
  const p = QUEUE(0);
  return onGround(QUEUE(p.length * (1 - (1 - Math.min(1, (t - 126) / 32)) ** 1.6)));
}

export const CYCLE = 160;
/** The landing of the same cycle touches down at t = 22. */
export const arrival = (t: number) => landing(((t + 38) % CYCLE) - 60);
