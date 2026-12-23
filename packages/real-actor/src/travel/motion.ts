import * as THREE from "three";

import { type AnimalBody, type BodyState, FIELDS, type Gait, GAITS, turnTau } from "./bodies";
import { type AnimalCue, animalPath, turnSeconds, wrap } from "./path";

export const HZ = 60;
const G = 9.81;
const MOVING = 0.12;
const AFTER = 2.5;

export interface Motion {
  from: number;
  samples: number;
  state(t: number, out?: BodyState): BodyState;
}

const eased = (x: number) => THREE.MathUtils.smoothstep(x, 0, 1);
const bump = (x: number) => (x > 0 && x < 1 ? Math.sin(Math.PI * x) : 0);
const during = (t: number, from: number, to: number, rise: number, fall: number) =>
  eased((t - from) / rise) * (1 - eased((t - to + fall) / fall));

function smoothed(values: Float32Array, reach: number): Float32Array {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    let weight = 0;
    for (let k = -reach; k <= reach; k++) {
      const w = reach + 1 - Math.abs(k);
      sum += values[THREE.MathUtils.clamp(i + k, 0, values.length - 1)]! * w;
      weight += w;
    }
    out[i] = sum / weight;
  }
  return out;
}

interface Turn {
  from: number;
  seconds: number;
  angle: number;
  fast: boolean;
}

export function bakeMotion(body: AnimalBody, cues: readonly AnimalCue[], ground: (x: number, z: number) => number): Motion {
  const path = animalPath(cues);
  const from = cues[0]!.t;
  const n = Math.ceil((cues.at(-1)!.t + AFTER - from) * HZ) + 1;
  const h = body.hip;
  const time = (i: number) => from + i / HZ;
  const cueAt = (t: number) => {
    let i = 0;
    while (i < cues.length - 1 && cues[i + 1]!.t <= t + 1e-6) i++;
    return i;
  };

  const x = new Float32Array(n);
  const z = new Float32Array(n);
  const v = new Float32Array(n);
  const heading = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = path(time(i));
    x[i] = p.x;
    z[i] = p.z;
    v[i] = p.v;
    heading[i] = p.heading;
  }
  const moving = (i: number) => v[i]! > MOVING;
  const stops: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    if (moving(i)) continue;
    const a = i;
    while (i + 1 < n && !moving(i + 1)) i++;
    stops.push([a, i + 1]);
  }

  const turns: Turn[] = [];
  const raw = Float32Array.from(heading);
  for (const [a, b] of stops) {
    const arrive = a > 0 ? heading[a - 1]! : undefined;
    const depart = b < n ? heading[b]! : undefined;
    const inside = cues.filter((c) => c.t >= time(a) - 0.3 && c.t < time(b));
    const bolts = (t: number) => cues[cueAt(t)]!.act === "startle" || cues[Math.max(0, cueAt(t) - 1)]?.act === "startle";
    let facing = arrive ?? cues[0]!.yaw ?? depart ?? 0;
    const start = facing;
    const own: Turn[] = [];
    const to = (yaw: number, at: number, ending: boolean) => {
      const angle = wrap(yaw - facing);
      if (Math.abs(angle) < 0.02) return;
      const fast = bolts(at);
      const wanted = fast ? Math.abs(angle) / 7 + 0.2 : turnSeconds(angle);
      const room = Math.max(0.3, (b - a) / HZ + (a === 0 && ending ? 0.15 : 0.2));
      const seconds = Math.min(Math.max(0.3, wanted), room);
      own.push({ from: ending ? at - seconds : at, seconds, angle, fast });
      facing = yaw;
    };
    for (const c of inside) if (c.yaw !== undefined && !(a === 0 && c === cues[0])) to(c.yaw, Math.max(c.t, time(a)), false);
    if (depart !== undefined) to(depart, time(b) + 0.15, true);
    for (let i = a; i < b; i++) {
      raw[i] = own.reduce((yaw, k) => yaw + k.angle * eased((time(i) - k.from) / k.seconds), start);
    }
    turns.push(...own);
  }
  for (let i = 1; i < n; i++) raw[i] = raw[i - 1]! + wrap(raw[i]! - raw[i - 1]!);
  const yaw = smoothed(raw, 6);

  const fields = new Float32Array(n * FIELDS.length);
  const set = (i: number, key: keyof BodyState, value: number) => {
    fields[i * FIELDS.length + FIELDS.indexOf(key)] = value;
  };

  const available = (g: Gait): Gait => {
    if (body.gaits[g]) return g;
    return (g === "trot" ? (["run", "walk"] as const) : g === "run" ? (["trot", "walk"] as const) : (["walk"] as const)).find((k) => body.gaits[k])!;
  };
  const gaitFor = (speed: number, sneaking: boolean, was: Gait): Gait => {
    if (sneaking) return available("sneak");
    const fr = (speed * speed) / (G * h);
    const up = was === "walk" || was === "sneak" ? 1.15 : 0.85;
    if (fr < body.trotFrom * up) return "walk";
    return available(fr < body.runFrom * (was === "run" ? 0.8 : 1.1) ? "trot" : "run");
  };

  const weights: Record<Gait, number> = { walk: 1, trot: 0, run: 0, sneak: 0 };
  let gait: Gait = "walk";
  let phase = 0;
  const full = 0.22 * Math.sqrt(G * h);
  for (let i = 0; i < n; i++) {
    const sneaking = cues[cueAt(time(i))]!.act === "sneak";
    const speed = v[i]!;
    if (speed > MOVING) gait = gaitFor(speed, sneaking, gait);
    for (const g of GAITS) weights[g] = THREE.MathUtils.clamp(weights[g] + (g === gait ? 1 : -1) / (0.3 * HZ), 0, 1);
    const total = GAITS.reduce((a, g) => a + weights[g], 0) || 1;
    const move = THREE.MathUtils.smoothstep(speed, 0.02, full);
    const wanted = 2.3 * h * ((speed * speed) / (G * h)) ** 0.3;
    let warp = 0;
    let amp = 0;
    let stride = 0;
    for (const g of GAITS) {
      const share = weights[g] / total;
      if (share <= 0 || !body.gaits[g]) continue;
      const own = body.gaits[g]!.stride;
      const scale = own > 0 ? THREE.MathUtils.clamp(wanted / own, 0.6, 1.35) : 1;
      const clip = THREE.MathUtils.clamp(scale / 0.85, 0.7, 1);
      warp += share * (scale / clip);
      amp += share * clip;
      stride += share * (own > 0 ? scale * own : Math.max(0.6 * h, wanted));
      set(i, g, share * move * (body.kind === "dog" ? 1 : clip));
    }
    stride = Math.max(stride, 0.4 * h);
    phase += speed / (stride * Math.max(move, 0.5)) / HZ;
    set(i, "phase", phase);
    set(i, "warp", 1 + (warp - 1) * move * amp);
    set(i, "stride", stride);
  }

  const slow = smoothed(v, 9);
  const half = 0.6 * h;
  for (let i = 0; i < n; i++) {
    const t = time(i);
    const next = Math.min(n - 1, i + 1);
    const accel = (slow[next]! - slow[Math.max(0, i - 1)]!) * (HZ / 2);
    const spin = (yaw[Math.min(n - 1, i + 6)]! - yaw[Math.max(0, i - 6)]!) * (HZ / 12);
    const fx = Math.sin(yaw[i]!) * half;
    const fz = Math.cos(yaw[i]!) * half;
    const slope = Math.atan2(ground(x[i]! - fx, z[i]! - fz) - ground(x[i]! + fx, z[i]! + fz), 2 * half);
    set(i, "x", x[i]!);
    set(i, "y", ground(x[i]!, z[i]!));
    set(i, "z", z[i]!);
    set(i, "yaw", yaw[i]!);
    set(i, "pitch", slope - THREE.MathUtils.clamp(accel * 0.012, -0.07, 0.07));
    set(i, "roll", -THREE.MathUtils.clamp(Math.atan((slow[i]! * spin) / G) * 0.45, -0.18, 0.18));
    set(i, "spine", THREE.MathUtils.clamp((yaw[Math.min(n - 1, i + 12)]! - yaw[i]!) * 0.45, -0.3, 0.3));
    set(i, "neckSide", THREE.MathUtils.clamp((yaw[Math.min(n - 1, i + 18)]! - yaw[i]!) * 0.7, -0.5, 0.5));
    set(i, "arc", -1);
    const still = (k: number) => !moving(THREE.MathUtils.clamp(k, 0, n - 1));
    set(i, "quiet", still(i) && still(i - 30) && still(i + 30) ? 1 : 0);
    if (t < from) set(i, "quiet", 0);
  }

  const read = (i: number, key: keyof BodyState) => fields[i * FIELDS.length + FIELDS.indexOf(key)]!;
  const add = (i: number, key: keyof BodyState, value: number) => set(i, key, read(i, key) + value);
  const each = (a: number, b: number, work: (i: number, t: number) => void) => {
    for (let i = Math.max(0, Math.floor((a - from) * HZ)); i <= Math.min(n - 1, Math.ceil((b - from) * HZ)); i++) work(i, time(i));
  };

  if (body.turns) {
    for (const k of turns) {
      if (k.fast || k.seconds < 0.8 || Math.abs(k.angle) < 0.6) continue;
      const clip = k.angle > 0 ? body.turns.left : body.turns.right;
      each(k.from, k.from + k.seconds, (i, t) => {
        set(i, "turn", during(t, k.from, k.from + k.seconds, 0.2, 0.25));
        set(i, "turnTau", turnTau(clip, eased((t - k.from) / k.seconds)));
        set(i, "turnLeft", k.angle > 0 ? 1 : 0);
      });
    }
  }

  for (const [a, b] of stops) {
    if (a === 0 || b >= n || (b - a) / HZ < 0.3) continue;
    let top = 0;
    for (let i = b; i < n && moving(i); i++) top = Math.max(top, v[i]!);
    const g = gaitFor(top, cues[cueAt(time(b))]!.act === "sneak", "walk");
    const clip = body.starts?.[g];
    if (!clip || top < 0.5) continue;
    const go = time(b) - 0.1;
    each(go, go + clip.seconds + 0.15, (i, t) => {
      set(i, "start", during(t, go, go + clip.seconds + 0.15, 0.1, 0.22));
      set(i, "startTau", t - go);
      set(i, "startGait", GAITS.indexOf(g));
    });
  }

  let graze = 0;
  let began = 0;
  for (let i = 0; i < n; i++) {
    const t = time(i);
    let wants = cues[cueAt(t)]!.act === "graze" && !moving(i);
    for (let k = i; wants && k < Math.min(n, i + 0.8 * HZ); k++) wants = !moving(k);
    if (graze === 0) began = i;
    set(i, "grazeTau", (i - began) / HZ);
    graze = THREE.MathUtils.clamp(graze + (wants ? 1 : -1) / (0.9 * HZ), 0, 1);
    set(i, "graze", eased(graze));
    if (body.kind !== "deer") add(i, "neckDown", 0.9 * eased(graze));
    if (graze > 0) set(i, "quiet", read(i, "quiet") * (1 - eased(graze)));
  }

  cues.forEach((c, j) => {
    if (c.act === "startle") {
      const up = 0.14 * h;
      const air = Math.sqrt((8 * up) / G);
      const off = c.t + 0.09;
      each(c.t, c.t + 2.3, (i, t) => {
        const u = t - off;
        add(i, "dip", 0.09 * h * bump((t - c.t) / 0.09));
        if (u > 0 && u < air) {
          add(i, "y", (G / 2) * u * (air - u));
          set(i, "air", 1);
        }
        add(i, "dip", 0.11 * h * bump((u - air) / 0.32));
        const alert = during(t, c.t + 0.05, c.t + 2.2, 0.14, 0.6);
        set(i, "perk", Math.max(read(i, "perk"), alert));
        add(i, "neckDown", -0.35 * alert);
        set(i, "quiet", read(i, "quiet") * (1 - alert));
      });
    }
    const land = cues[j + 1];
    if (c.act !== "jump" || !land) return;
    const T = land.t - c.t;
    const y0 = ground(c.at[0], c.at[1]);
    const rise = (ground(land.at[0], land.at[1]) - y0 + (G * T * T) / 2) / T;
    const run = Math.hypot(land.at[0] - c.at[0], land.at[1] - c.at[1]) / T;
    const fall = Math.abs(rise - G * T);
    const give = h * THREE.MathUtils.clamp(0.1 * Math.sqrt(fall / Math.sqrt(G * h)), 0.05, 0.2);
    const clip = body.jumps;
    const tail = v[Math.min(n - 1, Math.round((land.t + 0.1 - from) * HZ))]! > full ? 0.05 : 0.5;
    each(c.t - 0.3, land.t + 0.5, (i, t) => {
      const u = t - c.t;
      if (u >= T) set(i, "arc", 1);
      if (u > 0 && u < T) {
        set(i, "y", y0 + rise * u - (G / 2) * u * u);
        set(i, "air", during(t, c.t, land.t, 0.08, 0.08) > 0.5 ? 1 : 0);
        set(i, "arc", u / T);
        const along = -Math.atan2(rise - G * u, Math.max(run, 0.5));
        if (!clip) set(i, "pitch", THREE.MathUtils.lerp(read(i, "pitch"), 0.55 * along, during(t, c.t, land.t, 0.12, 0.12)));
      }
      if (clip) set(i, "jumpTau", u < 0 ? clip.off + (0.22 * u) / 0.3 : u < T ? clip.off + ((clip.down - clip.off) * u) / T : clip.down + u - T);
      else {
        add(i, "dip", 0.14 * h * bump((u + 0.24) / 0.24));
        add(i, "dip", give * bump((t - land.t) / 0.36));
      }
      set(i, "jump", during(t, c.t - 0.3, land.t + tail, 0.15, 0.2));
      set(i, "quiet", 0);
    });
  });

  const lookYaw = new Float32Array(n);
  const lookDown = new Float32Array(n);
  const looking = new Float32Array(n);
  let target: AnimalCue["look"] = null;
  let cue = -1;
  let seen: THREE.Vector3 | null = null;
  let ay = 0;
  let ad = 0;
  let w = 0;
  for (let i = 0; i < n; i++) {
    while (cue < cues.length - 1 && cues[cue + 1]!.t <= time(i) + 1e-6) {
      cue++;
      const look = cues[cue]!.look;
      if (look !== undefined) target = look;
    }
    if (target) seen = Array.isArray(target) ? new THREE.Vector3(...target) : (target as THREE.Vector3);
    let wantYaw = 0;
    let wantDown = 0;
    let want = 0;
    if (target && seen) {
      const dx = seen.x - (x[i]! + Math.sin(yaw[i]!) * 0.9 * h);
      const dz = seen.z - (z[i]! + Math.cos(yaw[i]!) * 0.9 * h);
      const off = wrap(Math.atan2(dx, dz) - yaw[i]!);
      want = Math.abs(off) < 2.4 ? 1 : 0;
      wantYaw = THREE.MathUtils.clamp(off, -1.2, 1.2);
      wantDown = THREE.MathUtils.clamp(Math.atan2(read(i, "y") + 1.35 * h - seen.y, Math.hypot(dx, dz)), -0.6, 0.6);
    }
    if (w === 0) {
      ay = wantYaw;
      ad = wantDown;
    }
    ay += THREE.MathUtils.clamp(wantYaw - ay, -3 / HZ, 3 / HZ);
    ad += THREE.MathUtils.clamp(wantDown - ad, -2 / HZ, 2 / HZ);
    w = THREE.MathUtils.clamp(w + (want ? 1 : -1) / (0.45 * HZ), 0, 1);
    lookYaw[i] = ay;
    lookDown[i] = ad;
    looking[i] = eased(w);
  }
  const lookY = smoothed(lookYaw, 8);
  const lookD = smoothed(lookDown, 8);
  for (let i = 0; i < n; i++) {
    const k = looking[i]!;
    if (k <= 0) continue;
    set(i, "neckSide", THREE.MathUtils.lerp(read(i, "neckSide"), lookY[i]!, k));
    set(i, "neckDown", THREE.MathUtils.lerp(read(i, "neckDown"), lookD[i]!, k));
    set(i, "quiet", read(i, "quiet") * (1 - k));
  }
  const quiet = smoothed(Float32Array.from({ length: n }, (_, i) => read(i, "quiet")), 24);
  for (let i = 0; i < n; i++) set(i, "quiet", quiet[i]!);

  const scratch = Object.fromEntries(FIELDS.map((k) => [k, 0])) as BodyState;
  const unblended = new Set<keyof BodyState>(["turnLeft", "startGait", "air", "arc"]);
  return {
    from,
    samples: n,
    state(t, out = scratch) {
      const f = THREE.MathUtils.clamp((t - from) * HZ, 0, n - 1);
      const i = Math.min(n - 2, Math.floor(f));
      const k = f - i;
      for (let j = 0; j < FIELDS.length; j++) {
        const key = FIELDS[j]!;
        const a = fields[i * FIELDS.length + j]!;
        const b = fields[(i + 1) * FIELDS.length + j]!;
        out[key] = unblended.has(key) ? (k < 0.5 ? a : b) : a + (b - a) * k;
      }
      out.grazeTau += Math.max(0, t - from - (n - 1) / HZ);
      return out;
    },
  };
}
