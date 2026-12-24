import { createGrassField } from "film-stage/grass";
import { fbm, mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type Area, type AreaSpec, type Daylight, OUTSIDE, type SkyLight, Stage } from "../area";
import type { Kit } from "../kit";
import { model } from "../models";
import { groundStation, siteTrailer } from "../things/dish";

/** Hilltop ground station: the dish at the origin, trailer to +x, track in from +z, hills falling away all round. The sun sets behind it at -z. */
export const HILL = { trailer: [8.6, 3.2, -0.5], generator: [5.4, 7.4], fence: 13 } as const;

const MOOD: Record<Daylight, [number, number, number]> = { day: [0.1, 0.1, 0.1], sunset: [0.8, 0.72, 0.62], night: [1, 0.95, 0.88] };
const HAZE: Record<Daylight, { colour: string; density: number }> = {
  day: { colour: "#a9bccb", density: 0.0009 },
  sunset: { colour: "#b98f79", density: 0.0011 },
  night: { colour: "#0b0f17", density: 0.0009 },
};
const outside = Object.fromEntries(Object.entries(OUTSIDE).map(([d, sky]) => [d, { ...sky, mood: MOOD[d as Daylight], haze: HAZE[d as Daylight] }])) as Record<Daylight, SkyLight>;

export const HILLTOP_SPEC: AreaSpec = {
  name: "hilltop",
  room: { min: [-16, -1, -16], max: [16, 11, 16] },
  eye: [4, 1.7, 9],
  spacing: 3,
  far: 3600,
  exposure: { day: 0.5, sunset: 0.95, night: 3.6 },
  live: { centre: [0, 3, 0], radius: 30 },
  outside,
};

/** Smooth noise from -1 to 1. */
const noise = (x: number, z: number) => fbm(x, z, 2, 17) * 2 - 1;

/** Height of the ground: level by the dish, then slopes, then ridges out to three kilometres. */
export function hillAt(x: number, z: number) {
  const r = Math.hypot(x, z);
  const near = 0.12 * noise(x * 0.13, z * 0.13) + 0.05 * noise(x * 0.5 + 9, z * 0.5);
  const fall = THREE.MathUtils.smoothstep(r, 13, 260);
  const ridge = noise(x * 0.0021 + 4, z * 0.0021) * 0.6 + noise(x * 0.006, z * 0.006 + 7) * 0.28 + noise(x * 0.02, z * 0.02) * 0.09;
  return near * THREE.MathUtils.smoothstep(r, 4, 12) - 105 * fall + ridge * 150 * THREE.MathUtils.smoothstep(r, 40, 700) + 34 * THREE.MathUtils.smoothstep(r, 900, 2800);
}

export async function hilltop(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  land(k);
  groundStation(k, [2.55, 0.62]);
  k.at(HILL.trailer[0], 0, HILL.trailer[1], HILL.trailer[2], () => siteTrailer(k));
  k.at(HILL.generator[0], 0, HILL.generator[1], 0.7, () => generator(k));
  k.at(-6.2, 0, 4.6, 0.4, () => mast(k));
  fence(k);
  clutter(k);
  scrub(stage);
  await planting(stage);
  return stage.finish(renderer, HILLTOP_SPEC, opts);
}

/** Rings of ground, finer near the middle: turf, then the far hills in the same sheet. */
function land(k: Kit) {
  const radii = [0, 2, 4, 6, 8, 10, 12, 14, 17, 21, 26, 33, 42, 54, 70, 90, 115, 145, 185, 235, 300, 380, 480, 600, 750, 940, 1170, 1450, 1800, 2200, 2700, 3300];
  const n = 144;
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (const r of radii) for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    position.push(x, hillAt(x, z), z);
    uv.push(x, -z);
  }
  for (let j = 0; j + 1 < radii.length; j++) for (let i = 0; i < n; i++) {
    const p = j * (n + 1) + i;
    index.push(p, p + 1, p + n + 1, p + 1, p + n + 2, p + n + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo("turf#6a6a40", g);
  // Gravel yard and the track down the hill, laid over the turf.
  const strip = (pts: [number, number][], width: number) => {
    const c = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const m = Math.round(c.getLength() / 1.2);
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    const cross = 6;
    for (let i = 0; i <= m; i++) {
      const p = c.getPointAt(i / m);
      const t = c.getTangentAt(i / m);
      for (let j = 0; j <= cross; j++) {
        const o = (j / cross - 0.5) * (width + 0.5 * noise(i * 0.4, j > cross / 2 ? 3 : 8));
        const [x, z] = [p.x + t.z * o, p.z - t.x * o];
        const rut = 0.05 * (Math.abs(Math.abs(o) - 0.85) < 0.3 ? 1 : 0);
        pos.push(x, hillAt(x, z) + 0.07 - rut - (j === 0 || j === cross ? 0.1 : 0), z);
        uvs.push(x, -z);
      }
      if (i) for (let j = 0; j < cross; j++) {
        const p0 = (i - 1) * (cross + 1) + j;
        idx.push(p0, p0 + cross + 1, p0 + 1, p0 + 1, p0 + cross + 1, p0 + cross + 2);
      }
    }
    const s = new THREE.BufferGeometry();
    s.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    s.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    s.setIndex(idx);
    s.computeVertexNormals();
    if (s.getAttribute("normal").getY(3) < 0) {
      s.index!.array.reverse();
      s.computeVertexNormals();
    }
    k.geo("gravel#8a8272", s);
  };
  strip([[1.5, 5.2], [3.5, 9], [3.2, 16], [-2, 28], [-14, 46], [-20, 74], [-6, 110]], 3.4);
  strip([[-3.5, 3.4], [2, 5.4], [8, 6.6], [12, 7.2]], 4.4);
}

function generator(k: Kit) {
  k.box("paint#c98a1c", 2.1, 1.15, 0.95, 0, 0.38, 0, { bevel: 0.03 });
  k.box("paint#2b2e30", 2.2, 0.16, 1.0, 0, 0.22, 0, { bevel: 0.01 });
  for (const s of [-1, 1]) for (let i = 0; i < 11; i++) k.box("rubber#1c1d1e", 0.72, 0.016, 0.01, s * 0.5, 0.62 + i * 0.06, 0.478, { bevel: 0 });
  k.cyl("steel#6f7375", 0.045, 0.35, -0.7, 1.53, 0.1, { sides: 16 });
  for (const s of [-1, 1]) {
    k.cyl("rubber#1a1b1c", 0.26, 0.17, 0.2, 0.26, s * 0.58, { axis: "z", sides: 32, bevel: 0.03 });
    k.cyl("steel#8d9190", 0.13, 0.18, 0.2, 0.26, s * 0.58, { axis: "z", sides: 24 });
  }
  k.pipe("paint#2b2e30", [[-1.05, 0.3, 0], [-1.8, 0.3, 0], [-1.85, 0, 0]], 0.035, { bend: 0.1, sides: 10 });
  k.box("plastic#1c1d1f", 0.36, 0.3, 0.02, 0.8, 1.05, 0.48, { bevel: 0.004 });
}

/** Lattice mast with whip antennas and a wind vane. */
function mast(k: Kit) {
  const h = 11;
  const leg = (i: number, y: number) => {
    const a = (i / 3) * Math.PI * 2;
    const r = 0.24;
    return [Math.cos(a) * r, y, Math.sin(a) * r] as const;
  };
  for (let i = 0; i < 3; i++) {
    k.pipe("steel#9b9f9f", [leg(i, 0), leg(i, h)], 0.02, { sides: 8 });
    for (let y = 0.2; y < h - 0.5; y += 0.5) {
      k.pipe("steel#9b9f9f", [leg(i, y), leg(i + 1, y + 0.5)], 0.008, { sides: 6 });
      k.pipe("steel#9b9f9f", [leg(i, y), leg(i + 1, y)], 0.008, { sides: 6 });
    }
    const a = (i / 3) * Math.PI * 2 + 0.5;
    k.pipe("steel#7d8285", [[0, h * 0.8, 0], [Math.cos(a) * 5.4, hillAt(-6.2 + Math.cos(a) * 5.4, 4.6 + Math.sin(a) * 5.4), Math.sin(a) * 5.4]], 0.006, { sides: 5 });
  }
  k.box("concrete#99958a", 0.9, 0.2, 0.9, 0, -0.08, 0, { bevel: 0.02 });
  for (const [x, l] of [[-0.4, 2.2], [0.45, 1.6]] as const) k.pipe("paint#dcdcd6", [[0, h - 1, 0], [x, h - 1, 0], [x, h - 1 + l, 0]], 0.014, { bend: 0.05, sides: 8 });
  k.lathe("glow5#ff2a1c", [[0, 0.14], [0.05, 0.12], [0.06, 0]], 0, h, 0, { sides: 16 });
}

/** Chain-link fence with barbed strands, open at the track. */
function fence(k: Kit) {
  const n = 28;
  const at = (i: number) => {
    const a = (i / n) * Math.PI * 2 + 0.25;
    const r = HILL.fence + (i % 2 ? 0.15 : 0);
    return [Math.cos(a) * r, Math.sin(a) * r] as const;
  };
  for (let i = 0; i < n; i++) {
    const [x, z] = at(i);
    const y = hillAt(x, z);
    k.cyl("steel#8d9190", 0.03, 2.5, x, y - 0.1, z, { sides: 12 });
    k.pipe("steel#8d9190", [[x, y + 2.35, z], [x * 1.022, y + 2.62, z * 1.022]], 0.02, { sides: 8 });
    if (i === 4) continue;
    const [x1, z1] = at((i + 1) % n);
    const y1 = hillAt(x1, z1);
    const [dx, dz] = [x1 - x, z1 - z];
    for (const h of [0.08, 1.2, 2.3]) k.pipe("steel#8d9190", [[x, y + h, z], [x1, y1 + h, z1]], h === 1.2 ? 0.004 : 0.014, { sides: 6 });
    for (const f of [1.008, 1.018]) k.pipe("steel#6f7375", [[x * f, y + 2.4 + (f - 1) * 12, z * f], [x1 * f, y1 + 2.4 + (f - 1) * 12, z1 * f]], 0.004, { sides: 5 });
    // Diamond mesh as real wire: two sets of slanting strands per bay.
    const l = Math.hypot(dx, dz);
    const step = 0.09;
    for (const s of [-1, 1]) for (let u = -2.2; u < l + 2.2; u += step) {
      const [u0, u1] = s > 0 ? [u, u + 2.2] : [u + 2.2, u];
      const f0 = Math.max(0, Math.min(1, s > 0 ? -u0 / 2.2 : (u0 - l) / 2.2));
      const f1 = Math.max(0, Math.min(1, s > 0 ? (l - u0) / 2.2 : u0 / 2.2));
      if (f1 - f0 < 0.02) continue;
      const p = (f: number) => {
        const v = u0 + (u1 - u0) * f;
        return [x + (dx * v) / l, y + ((y1 - y) * v) / l + 0.08 + f * 2.2, z + (dz * v) / l] as const;
      };
      const [a, b] = [p(f0), p(f1)];
      k.strap("steel#8d9190", [a, b], 0.0045, [dz / l, 0, -dx / l], 0.003);
    }
  }
}

function clutter(k: Kit) {
  const random = mulberry32(5);
  // Cable trench covers from dish to trailer, drums, cones of spare conduit, stones.
  for (let i = 0; i < 9; i++) k.box("concrete#918d82", 0.62, 0.06, 0.4, 2.2 + i * 0.43, 0.02, 1.4 + i * 0.12, { ry: -0.27, bevel: 0.008 });
  k.at(4.6, 0, -3.4, 0.5, () => {
    for (const s of [-1, 1]) k.cyl("timber#9b8566", 0.55, 0.05, 0, 0.55, s * 0.32, { axis: "z", sides: 40 });
    k.cyl("rubber#1c1d1e", 0.36, 0.6, 0, 0.55, 0, { axis: "z", sides: 36 });
  });
  k.at(6.3, 0, -1.6, 0.2, () => {
    for (let i = 0; i < 5; i++) k.cyl("plastic#b0562a", 0.055, 3, 0, 0.06 + Math.floor(i / 3) * 0.1, (i % 3) * 0.12 + (i > 2 ? 0.06 : 0), { axis: "x", sides: 18 });
  });
  for (let i = 0; i < 90; i++) {
    const [a, r] = [random() * 7, 5 + random() * 26];
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    const s = 0.05 + random() ** 3 * 0.42;
    const rock = new THREE.IcosahedronGeometry(s, 2);
    const p = rock.getAttribute("position");
    for (let j = 0; j < p.count; j++) {
      const f = 1 + 0.35 * noise(p.getX(j) * 3 / s + i, p.getZ(j) * 3 / s + p.getY(j) * 2 / s);
      p.setXYZ(j, p.getX(j) * f * 1.3, p.getY(j) * f * 0.7, p.getZ(j) * f);
    }
    rock.computeVertexNormals();
    k.geo("block#8b867a", rock, new THREE.Matrix4().makeRotationY(random() * 6).setPosition(x, hillAt(x, z) + s * 0.15, z));
  }
}

/** Low scrub in drifts over the slopes, from the fence out to a kilometre and a half: far too small there to need leaves. */
function scrub(stage: Stage) {
  const random = mulberry32(31);
  const bush = new THREE.IcosahedronGeometry(1, 3);
  const p = bush.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const f = 0.82 + 0.3 * noise(x * 2.6 + 5, z * 2.6 + y * 2.1) + 0.16 * noise(x * 7, z * 7 + y * 6);
    p.setXYZ(i, x * f, Math.max(-0.2, y * f * 0.72), z * f);
  }
  bush.computeVertexNormals();
  const COUNT = 5200;
  const field = new THREE.InstancedMesh(bush, new THREE.MeshStandardMaterial({ roughness: 1 }), COUNT);
  const place = new THREE.Object3D();
  const colour = new THREE.Color();
  for (let i = 0; i < COUNT; ) {
    const r = 24 + 1500 * random() ** 1.7;
    const a = random() * Math.PI * 2;
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    if (noise(x * 0.012 + 3, z * 0.012) + 0.5 * noise(x * 0.05, z * 0.05 + 8) < random() * 0.9 - 0.35) continue;
    if (r < 130 && z > 0 && Math.abs(x + 8) < 16) continue;
    const s = (0.5 + random() * 1.1) * (1 + Math.min(1.6, r / 300));
    place.position.set(x, hillAt(x, z) + s * 0.1, z);
    place.rotation.y = random() * 6;
    place.scale.set(s * (0.8 + random() * 0.6), s * (0.6 + random() * 0.5), s);
    place.updateMatrix();
    field.setMatrixAt(i, place.matrix);
    field.setColorAt(i, colour.setHSL(0.17 + random() * 0.07, 0.24 + random() * 0.14, 0.1 + random() * 0.09));
    i++;
  }
  field.frustumCulled = false;
  field.receiveShadow = true;
  stage.add(field);
}

async function planting(stage: Stage) {
  const random = mulberry32(12);
  for (let i = 0; i < 26; i++) {
    const [a, r] = [i * 2.4, 11 + (i % 7) * 3.2];
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    if (Math.abs(x - 2) < 3.4 && z > 4) continue;
    const bush = await model("shrub", 0.5 + random() * 0.7);
    bush.position.set(x, hillAt(x, z) - 0.03, z);
    bush.rotation.y = random() * 6;
    stage.add(bush);
  }
  const grass = createGrassField({
    nearCount: 90000,
    farCount: 60000,
    nearRadius: 13,
    farRadius: 34,
    bladeWidth: 0.014,
    bladeHeight: 0.26,
    heightVariance: 0.75,
    baseColor: "#4a4526",
    tipColor: "#a89a5c",
    windStrength: 0.35,
    heightAt: hillAt,
    maskAt: (x, z) => {
      if (Math.max(Math.abs(x), Math.abs(z)) < 3.3) return 0;
      if (Math.abs(x - 2.8) < 2.2 && z > 4 && z < 17) return 0;
      if (z > 2.6 && z < 9.4 && x > -4 && x < 13) return 0;
      return Math.max(0, Math.min(1, 0.55 + 0.9 * noise(x * 0.3, z * 0.3)));
    },
    seed: 9,
  });
  stage.add(grass.group);
  stage.tick((t) => grass.update(t));
}
