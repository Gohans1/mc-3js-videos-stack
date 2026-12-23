import { createParticleEmitter, type ParticleEmitterHandle } from "film-stage/particles";
import * as THREE from "three";

import { laneX, smooth } from "./layout";
import type { Car, Traffic } from "./traffic";

const STEP = 1 / 240;
const SUV = { model: 1, paint: "#e9e9e6", mass: 2100, grip: 9.2 };
const PICKUP = { model: 5, paint: "#ffffff", mass: 2000, grip: 7.8 };
const BOUNCE = 0.15;
const PULL = { accel: 2.4, lag: 0.9 };

interface Sample { lost: number; veer: number; yaw: number; pitch: number }

interface Run {
  suv: Sample[];
  pickup: Sample[];
  hit: number;
  at: { suv: number; pickup: number };
}

function simulate(speed: number, from: number, end: number, gap: number, brakeSuv: number, brakePickup: number, knock: number, resume: number): Run {
  const run: Run = { suv: [], pickup: [], hit: Infinity, at: { suv: 0, pickup: 0 } };
  const body = (grip: number, brake: number, go: number, out: Sample[]) => ({ s: 0, v: speed, grip, brake, go, yaw: 0, spin: 0, veer: 0, pitch: 0, nod: 0, out });
  const suv = body(SUV.grip, brakeSuv, resume, run.suv);
  const pickup = body(PICKUP.grip, brakePickup, resume + PULL.lag, run.pickup);
  const cars = [suv, pickup];
  let knocked = false;
  for (let t = from; t <= end + 1e-9; t += STEP) {
    if (!knocked && t >= knock) {
      knocked = true;
      suv.v = Math.max(0, suv.v - 1.2);
      suv.nod -= 0.18;
    }
    for (const c of cars) {
      c.out.push({ lost: speed * (t - from) - c.s, veer: c.veer, yaw: c.yaw, pitch: c.pitch });
      const going = smooth(t, c.go, c.go + 0.5);
      const decel = c.v > 0 && t < c.go ? c.grip * smooth(t, c.brake, c.brake + 0.22) : 0;
      c.v = Math.min(speed, Math.max(0, c.v - decel * STEP) + PULL.accel * going * STEP);
      if (going > 0) {
        c.spin = 0;
        c.yaw += (THREE.MathUtils.clamp(-0.06 * c.veer, -0.08, 0.08) - c.yaw) * Math.min(1, 2.5 * going * STEP);
      }
      c.s += c.v * STEP;
      c.veer += c.v * Math.sin(c.yaw) * STEP;
      c.spin *= Math.exp(-3.2 * STEP);
      c.yaw += c.spin * STEP;
      const dive = 0.0045 * decel;
      const pull = -60 * (c.pitch - dive) - 7 * c.nod;
      c.nod += pull * STEP;
      c.pitch += c.nod * STEP;
    }
    if (run.hit === Infinity && gap + suv.s - pickup.s <= 0 && pickup.v > suv.v) {
      run.hit = t;
      run.at = { suv: suv.s, pickup: pickup.s };
      const close = pickup.v - suv.v;
      const total = SUV.mass + PICKUP.mass;
      const momentum = SUV.mass * suv.v + PICKUP.mass * pickup.v;
      suv.v = (momentum + PICKUP.mass * BOUNCE * close) / total;
      pickup.v = (momentum - SUV.mass * BOUNCE * close) / total;
      suv.spin = 0.05 * close;
      pickup.spin = -0.02 * close;
      suv.nod += 0.012 * close;
      pickup.nod += 0.02 * close;
    }
  }
  return run;
}

const travelled = (run: Run, speed: number, from: number, t: number) => speed * (t - from) - run.suv[Math.round((t - from) / STEP)]!.lost;

export interface CrashPlan {
  lane: number;
  side: 1 | -1;
  from: number;
  until: number;
  meet: { t: number; z: number };
  brakeSuv: number;
  brakePickup: number;
  hitAt: number;
  resume: number;
}

export const crashBurst = (bumper: readonly [number, number, number], t: number): ParticleEmitterHandle[] => [
  createParticleEmitter({ preset: "dust-puff", triggerAt: t, origin: [...bumper], count: 34, size: 0.55, lifetime: 1.6, speed: [0.8, 3], spread: 2.4, color: "#bfb6a6", opacity: 0.28, seed: 41 }),
  createParticleEmitter({ preset: "debris", triggerAt: t, origin: [bumper[0], 0.6, bumper[2]], count: 36, size: 0.05, speed: [2, 6], color: "#2a2a2c", seed: 43 }),
];

export function stageCrash(traffic: Traffic, o: CrashPlan) {
  const speed = traffic.cars.find((c) => c.lane === o.lane && c.side === o.side)!.speed;
  const sim = (gap: number) => simulate(speed, o.from, o.until, gap, o.brakeSuv, o.brakePickup, o.meet.t, o.resume);
  let lo = 0.3;
  let hi = 25;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (sim(mid).hit < o.hitAt) lo = mid;
    else hi = mid;
  }
  const gap = (lo + hi) / 2;
  const run = sim(gap);
  if (run.hit === Infinity) throw new Error(`stageCrash: the pickup never reaches the SUV by ${o.until}s`);
  const lengths = { suv: traffic.carLength(SUV.model), pickup: traffic.carLength(PICKUP.model) };
  const zFrom = o.meet.z + (o.side * lengths.suv) / 2 + o.side * travelled(run, speed, o.from, o.meet.t);
  const suv = traffic.hero({ lane: o.lane, side: o.side, t: o.from, z: zFrom, paint: SUV.paint, model: SUV.model });
  const pickup = traffic.hero({ lane: o.lane, side: o.side, t: o.from, z: zFrom + o.side * (lengths.suv / 2 + gap + lengths.pickup / 2), paint: PICKUP.paint, model: PICKUP.model });
  const sample = (list: Sample[], t: number) => list[Math.min(list.length - 1, Math.round((t - o.from) / STEP))]!;
  const drive = (list: Sample[], length: number) => (t: number, at: THREE.Vector3, turn: THREE.Euler) => {
    if (t < o.from) return;
    const s = sample(list, t);
    at.z += o.side * s.lost;
    at.x -= o.side * s.veer;
    at.y += Math.abs(s.pitch) * length * 0.25;
    turn.set(s.pitch, s.yaw, 0);
  };
  suv.drive = drive(run.suv, lengths.suv);
  pickup.drive = drive(run.pickup, lengths.pickup);
  followWreck(traffic, o, [suv, pickup], speed, (t) => sample(run.pickup, t).lost, lengths.pickup);

  const where = (list: Sample[], t: number, length: number, end: 1 | -1) => {
    const s = sample(list, t);
    const car = list === run.suv ? suv : pickup;
    const z = traffic.place(car, t, new THREE.Vector3()).z + o.side * s.lost;
    return [laneX(o.lane, o.side) - o.side * s.veer, 0.35, z + end * o.side * length * 0.45] as const;
  };
  const group = new THREE.Group();
  group.name = "Crash";
  const bumper = where(run.suv, run.hit, lengths.suv, 1);
  const emitters = crashBurst(bumper, run.hit);
  for (const e of emitters) group.add(e.mesh);
  return {
    group,
    hit: run.hit,
    nose(t: number) {
      const [x, , z] = where(run.suv, t, lengths.suv, -1);
      return [x, z] as const;
    },
    update(t: number, camera: THREE.Camera) {
      group.visible = t >= o.from && t < o.hitAt + 4;
      if (group.visible) for (const e of emitters) e.update(t, camera);
    },
    dispose() {
      for (const e of emitters) e.dispose();
    },
  };
}

function followWreck(traffic: Traffic, o: CrashPlan, heroes: Car[], heroSpeed: number, pickupLost: (t: number) => number, pickupLength: number) {
  const KRAUSS = { tau: 0.5, brake: 6, accel: PULL.accel, standstill: 1.8 };
  const pos = new THREE.Vector3();
  const along = (c: Car) => -o.side * traffic.place(c, o.from, pos).z;
  const pickup = heroes[1]!;
  const lead0 = along(pickup);
  const followers = traffic.cars
    .filter((c) => c.lane === o.lane && c.side === o.side && !heroes.includes(c))
    .map((c) => ({ c, u: along(c), length: traffic.carLength(c.model) }))
    .filter((f) => f.u < lead0 && lead0 - f.u < f.c.speed * (o.until - o.from))
    .sort((a, b) => b.u - a.u);
  const steps = Math.ceil((o.until - o.from) / STEP) + 1;
  const runs = followers.map((f) => ({ ...f, s: 0, v: f.c.speed, lost: new Float32Array(steps), dive: new Float32Array(steps) }));
  const pitch = runs.map(() => 0);
  for (let i = 0; i < steps; i++) {
    const t = o.from + i * STEP;
    let lead = { u: lead0 + heroSpeed * (t - o.from) - pickupLost(t), v: heroSpeed, length: pickupLength };
    if (i > 0) lead.v = (heroSpeed * STEP - (pickupLost(t) - pickupLost(t - STEP))) / STEP;
    runs.forEach((r, k) => {
      r.lost[i] = r.c.speed * (t - o.from) - r.s;
      r.dive[i] = pitch[k]!;
      const gap = lead.u - (r.u + r.s) - (lead.length + r.length) / 2 - KRAUSS.standstill;
      const safe = lead.v + (gap - lead.v * KRAUSS.tau) / ((r.v + lead.v) / (2 * KRAUSS.brake) + KRAUSS.tau);
      const v = Math.max(0, Math.min(r.v + KRAUSS.accel * STEP, r.c.speed, safe));
      pitch[k] = pitch[k]! + (0.0045 * Math.max(0, (r.v - v) / STEP) - pitch[k]!) * Math.min(1, 8 * STEP);
      r.v = v;
      r.s += v * STEP;
      lead = { u: r.u + r.s, v, length: r.length };
    });
  }
  for (const r of runs) {
    r.c.drive = (t, at, turn) => {
      if (t < o.from) return;
      const i = Math.min(steps - 1, Math.round((t - o.from) / STEP));
      at.z += o.side * r.lost[i]!;
      turn.x = Math.min(0.03, r.dive[i]!);
    };
  }
}
