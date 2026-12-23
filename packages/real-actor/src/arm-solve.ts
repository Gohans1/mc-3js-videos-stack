import * as THREE from "three";

import { limbRadius, type Obstacle } from "./body-solids";
import type { HandSide } from "./ik";
import { soft } from "./joint-limits";

const TURNS = 24;
const TEMPER = 0.5;
const FREE_REACH = 0.94;
const LOCKED_REACH = 0.99;
const LEAVES_CLIP_BY = 0.5;
const STEADY_ROLL = 0.3;
const SEAM = -0.75 * Math.PI;
const ARRIVING = 0.85;
const UP = new THREE.Vector3(0, 1, 0);
const { clamp, lerp, smoothstep } = THREE.MathUtils;

export interface ArmGoal {
  wrist: THREE.Vector3;
  along: THREE.Vector3;
  weight: number;
  elbow?: THREE.Vector3;
  solids: readonly Obstacle[];
  contact?: THREE.Vector3;
  turnHand: () => void;
}

export interface ArmRig {
  person: THREE.Object3D;
  side: HandSide;
  prefix: string;
  chest: THREE.Object3D;
  left: THREE.Vector3;
  ahead: THREE.Vector3;
  reach: (target: THREE.Vector3, pole: THREE.Vector3, weight: number) => void;
}

interface Sample {
  at: THREE.Vector3;
  radius: number;
  share: number;
  hand: boolean;
}

const sunk = (depth: number, ease: number) =>
  depth <= 0 ? 0 : depth < ease ? (depth * depth) / (2 * ease) : depth - ease / 2;

function setTurn(bone: THREE.Object3D, world: THREE.Quaternion) {
  const parent = bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
  bone.quaternion.copy(parent.multiply(world)).normalize();
  bone.updateMatrixWorld(true);
}

const turnOf = (bone: THREE.Object3D) => bone.getWorldQuaternion(new THREE.Quaternion());

const swung = (world: THREE.Quaternion, from: THREE.Vector3, to: THREE.Vector3) =>
  new THREE.Quaternion().setFromUnitVectors(from.normalize(), to.normalize()).multiply(world);

const rolled = (world: THREE.Quaternion, along: THREE.Vector3, roll: number) =>
  new THREE.Quaternion().setFromAxisAngle(along.clone().normalize(), roll).multiply(world);

function rollBetween(from: THREE.Quaternion, to: THREE.Quaternion, along: THREE.Vector3) {
  const by = to.clone().multiply(from.clone().invert());
  const angle = 2 * Math.atan2(new THREE.Vector3(by.x, by.y, by.z).dot(along.clone().normalize()), by.w);
  return angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
}

function marchOut(solid: Obstacle, p: THREE.Vector3, from: THREE.Vector3, radius: number) {
  const way = from.clone().sub(p).normalize();
  if (solid(p) >= radius) return way.set(0, 0, 0);
  const q = new THREE.Vector3();
  const gap = (t: number) => radius - solid(q.copy(p).addScaledVector(way, t));
  let inside = 0;
  let out = 0;
  for (let i = 0; i < 64; i++) {
    const short = gap(out);
    if (short <= 0) break;
    inside = out;
    out += Math.max(short, 0.004);
  }
  for (let i = 0; i < 10; i++) {
    const middle = (inside + out) / 2;
    if (gap(middle) > 0) inside = middle;
    else out = middle;
  }
  return way.multiplyScalar(out);
}

export function armSolve({ person, side, prefix, chest, left, ahead, reach }: ArmRig) {
  const find = (name: string) =>
    person.getObjectByName(`${prefix}${side}${name}`) ?? person.getObjectByName(`${side}${name}`);
  const [upper, fore, wrist] = [find("Arm")!, find("ForeArm")!, find("Hand")!];
  const knuckle = find("HandMiddle1") ?? wrist;
  const tip = find("HandMiddle3") ?? knuckle;
  const s = side === "Left" ? 1 : -1;
  const size = person.getWorldScale(new THREE.Vector3()).x;
  person.updateMatrixWorld(true);
  const base = wrist.getWorldPosition(new THREE.Vector3());
  const [knuckles, fingers] = [knuckle, tip].map((o) => o.getWorldPosition(new THREE.Vector3()).distanceTo(base)) as [
    number,
    number,
  ];
  let radii: { fore: number; upper: number } | undefined;

  return (goal: ArmGoal) => {
    radii ??= {
      fore: limbRadius(person, `${side}ForeArm`, `${side}Hand`, prefix),
      upper: limbRadius(person, `${side}Arm`, `${side}ForeArm`, prefix),
    };
    const thick = radii.fore;
    const girth = radii.upper;
    const weight = Math.min(goal.weight, 1);
    upper.updateWorldMatrix(true, true);
    const bones = [upper, fore, wrist];
    const clip = bones.map((o) => o.quaternion.clone());
    const S = upper.getWorldPosition(new THREE.Vector3());
    const E0 = fore.getWorldPosition(new THREE.Vector3());
    const W0 = wrist.getWorldPosition(new THREE.Vector3());
    const L1 = S.distanceTo(E0);
    const L2 = E0.distanceTo(W0);
    const length = L1 + L2;
    const out = left.clone().multiplyScalar(s);
    const centre = chest.getWorldPosition(new THREE.Vector3());
    const solids = goal.solids.map((solid) => solid.snapshot?.() ?? solid);
    const spot = goal.contact;
    const wayOut = (solid: Obstacle, p: THREE.Vector3, radius: number) =>
      solid.exit ? solid.exit(p, S, radius) : marchOut(solid, p, S, radius);
    const touched = spot
      ? solids.map((solid) => ({
          skin: solid(spot),
          counts: 1 - smoothstep(wayOut(solid, spot, 0).length() - (solid.flesh ?? 0.01 * size), 0, 0.05 * size),
        }))
      : [];

    const room = (i: number, p: THREE.Vector3, radius: number, hand: boolean) => {
      if (!spot) return radius;
      const { skin } = touched[i]!;
      const counts = touched[i]!.counts * (1 - smoothstep(p.distanceTo(spot), 0.1 * size, 0.4 * size));
      return hand ? lerp(radius, Math.min(radius, skin), counts) : radius + Math.min(0, skin) * counts;
    };
    const press = (samples: readonly Sample[]) => {
      const push = new THREE.Vector3();
      let most = 0;
      let total = 0;
      for (const { at, radius, share, hand } of samples)
        solids.forEach((solid, i) => {
          const clear = room(i, at, radius, hand);
          const way = wayOut(solid, at, clear);
          const need = sunk(way.length(), 0.012 * size) / share;
          if (need <= 0) return;
          push.addScaledVector(way.normalize(), need * need);
          most = Math.max(most, need);
          total += need * need;
        });
      return total > 0 ? push.divideScalar(total).normalize().multiplyScalar(most) : push;
    };

    const reachable = (p: THREE.Vector3) => {
      const far = S.distanceTo(p);
      const free = FREE_REACH * length;
      if (far <= free) return p;
      const stop = free + soft(far - free, (LOCKED_REACH - FREE_REACH) * length, 0);
      return p.sub(S).setLength(stop).add(S);
    };

    const longest = Math.max(LOCKED_REACH * length, S.distanceTo(W0));
    const within = (p: THREE.Vector3) => (S.distanceTo(p) <= longest ? p : p.sub(S).setLength(longest).add(S));

    const polar = (p: THREE.Vector3) => {
      const rel = p.clone().sub(centre);
      const x = rel.dot(out);
      const z = rel.dot(ahead);
      const angle = Math.atan2(x, z);
      return { angle: angle < SEAM ? angle + 2 * Math.PI : angle, far: Math.hypot(x, z), up: rel.dot(UP), z };
    };
    const behind = (z: number) => smoothstep(-z, -0.02 * size, 0.07 * size);
    const roundTrunk = (to: THREE.Vector3, weight: number) => {
      const a = polar(W0);
      const b = polar(to);
      const firm = (c: typeof a) =>
        smoothstep(Math.min(c.angle - SEAM, SEAM + 2 * Math.PI - c.angle), 0, 0.5) *
        smoothstep(c.far, 0.02 * size, 0.07 * size);
      const angle = lerp(a.angle, b.angle, weight);
      const arc = 4 * weight * (1 - weight);
      const high = smoothstep(to.y - S.y, -0.15 * size, 0.1 * size);
      const far = lerp(a.far, b.far, weight) + 0.1 * size * behind(b.z) * arc;
      const round = centre
        .clone()
        .addScaledVector(out, far * Math.sin(angle))
        .addScaledVector(ahead, far * Math.cos(angle))
        .addScaledVector(UP, lerp(a.up, b.up, weight));
      const flat = W0.clone().lerp(to, weight).lerp(round, firm(a) * firm(b));
      if (high <= 0) return flat;
      const from = W0.clone().sub(S);
      const goal = to.clone().sub(S);
      const radius = lerp(from.length(), goal.length(), weight);
      const by = out.clone().multiplyScalar(0.6).add(ahead).normalize();
      const over = from
        .normalize()
        .multiplyScalar((1 - weight) ** 2)
        .addScaledVector(by, arc / 2)
        .addScaledVector(goal.normalize(), weight ** 2)
        .setLength(radius)
        .add(S);
      return flat.lerp(over, high);
    };

    const preferred = (at: THREE.Vector3) => {
      const way = goal.elbow ? goal.elbow.clone().sub(S).normalize() : new THREE.Vector3();
      if (!goal.elbow) {
        const towards = (o: number, u: number, f: number) =>
          out.clone().multiplyScalar(o).addScaledVector(UP, u).addScaledVector(ahead, f);
        const high = smoothstep(at.y - S.y, -0.2 * size, 0);
        const across = smoothstep(S.clone().sub(at).dot(out) / length, -0.3, 0.8);
        way.copy(towards(0.7, -0.7, -0.1).lerp(towards(0.45, -0.6, 0.65), across));
        way.lerp(towards(0.6, -0.2, -0.75).lerp(towards(0.75, 0.5, 0.45), high), behind(polar(at).z)).normalize();
      }
      return way;
    };

    const rest = ahead.clone().addScaledVector(out, 0.3).addScaledVector(UP, -0.2).normalize();
    const down = out.clone().multiplyScalar(0.5).addScaledVector(UP, -0.85).projectOnPlane(rest).normalize();
    const along = goal.along.clone().normalize();
    const over = (x: number, limit: number) => Math.max(0, x - limit) ** 2;

    const elbowFor = (at: THREE.Vector3, pref: THREE.Vector3) => {
      const dir = at.clone().sub(S);
      const d = clamp(dir.length(), Math.abs(L1 - L2) + 1e-4, length * 0.9999);
      dir.normalize();
      const cos = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
      const radius = L1 * Math.sqrt(1 - cos * cos);
      const hub = S.clone().addScaledVector(dir, L1 * cos);
      const first = down.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(rest, dir));
      const aside = pref.clone().projectOnPlane(dir);
      const second = new THREE.Vector3().crossVectors(dir, first);
      const hand = S.clone().addScaledVector(dir, d);
      const E = new THREE.Vector3();
      const p = new THREE.Vector3();
      const U = new THREE.Vector3();
      const F = new THREE.Vector3();
      const deep = (radius: number) => {
        let cost = 0;
        for (let i = 0; i < solids.length; i++)
          cost += (sunk(room(i, p, radius, false) - solids[i]!(p), 0.012 * size) / (0.04 * size)) ** 2;
        return cost;
      };
      const turns: number[] = [];
      const costs: number[] = [];
      for (let k = 0; k < TURNS; k++) {
        const turn = ((k + 0.5) / TURNS - 0.5) * 2 * Math.PI;
        const u = first.clone().multiplyScalar(Math.cos(turn)).addScaledVector(second, Math.sin(turn));
        E.copy(hub).addScaledVector(u, radius);
        U.copy(E).sub(S).divideScalar(L1);
        F.copy(hand).sub(E).divideScalar(L2);
        let cost = 1 - u.dot(pref);
        cost += 12 * over(-U.dot(ahead), 0.75) + 12 * over(-U.dot(out), 0.6);
        cost += 6 * over(U.y, 0.3 + Math.max(0, (hand.y - S.y) / length));
        cost += 2 * over(F.angleTo(along), 1.3);
        p.copy(E);
        cost += deep(thick * 0.9);
        p.copy(S).lerp(E, 0.6);
        cost += deep(girth * 0.7);
        for (const [t, share] of [
          [0.25, 0.85],
          [0.5, 0.75],
          [0.75, 0.65],
        ] as const) {
          p.copy(E).lerp(hand, t);
          cost += deep(thick * share);
        }
        turns.push(turn);
        costs.push(cost);
      }
      const least = Math.min(...costs);
      let sum = 0;
      let total = 0;
      turns.forEach((turn, k) => {
        const share = Math.exp((least - costs[k]!) / (TEMPER + 0.1 * least));
        sum += turn * share;
        total += share;
      });
      const bend = first.multiplyScalar(Math.cos(sum / total)).addScaledVector(second, Math.sin(sum / total));
      return hub.addScaledVector(bend, radius).addScaledVector(aside, STEADY_ROLL * size);
    };

    const full = reachable(goal.wrist.clone());
    const pref = preferred(full);
    const [turnedUpper] = bones.map(turnOf) as [THREE.Quaternion];
    const restore = () => {
      bones.forEach((o, i) => o.quaternion.copy(clip[i]!));
      upper.updateMatrixWorld(true);
    };
    const aim = (at: THREE.Vector3, elbow: THREE.Vector3) => {
      restore();
      setTurn(upper, swung(turnedUpper, E0.clone().sub(S), elbow.clone().sub(S)));
      const joint = fore.getWorldPosition(new THREE.Vector3());
      const end = wrist.getWorldPosition(new THREE.Vector3());
      setTurn(fore, swung(turnOf(fore), end.sub(joint), at.clone().sub(joint)));
    };
    const solveAt = (weight: number) => {
      restore();
      const leaving = smoothstep(weight, 0, LEAVES_CLIP_BY);
      const arrived = smoothstep(weight, ARRIVING, 1);
      let at = within(roundTrunk(full, weight));
      const hold = [
        { at, radius: thick * 0.5, share: 1, hand: true },
        { at: at.clone().addScaledVector(along, knuckles), radius: 0.01 * size, share: 1, hand: true },
        { at: at.clone().addScaledVector(along, fingers), radius: 0.006 * size, share: 1, hand: true },
      ];
      const push = press(arrived > 0 ? hold : hold.slice(0, 1)).multiplyScalar(leaving);
      if (arrived > 0 && arrived < 1) push.lerp(press(hold.slice(0, 1)).multiplyScalar(leaving), 1 - arrived);
      at = within(at.clone().add(push));
      let elbow = elbowFor(at, pref);
      const stuck = press(
        [0.5, 0.75].map((t) => ({
          at: elbow.clone().lerp(at, t),
          radius: thick * (t > 0.6 ? 0.65 : 0.75),
          share: t,
          hand: false,
        })),
      );
      const free = spot
        ? 1 -
          Math.max(0, ...touched.map((t) => t.counts * (1 - smoothstep(t.skin, 0.01 * size, 0.05 * size)))) *
            (1 - smoothstep(at.distanceTo(spot), 0.1 * size, 0.4 * size))
        : 1;
      stuck.multiplyScalar(leaving * free);
      if (stuck.lengthSq() > 0) {
        stuck.setLength(soft(stuck.length(), 0.25 * size, 0));
        at = within(at.clone().add(stuck));
        elbow = elbowFor(at, pref);
      }

      const pose = () => {
        const span = at.clone().sub(S).normalize();
        const hub = S.clone().addScaledVector(span, elbow.clone().sub(S).dot(span));
        const radius = elbow.distanceTo(hub);
        const bend = E0.clone().lerp(elbow, leaving).sub(hub).projectOnPlane(span);
        if (bend.lengthSq() > 1e-10) elbow.copy(hub).addScaledVector(bend.normalize(), radius);
        reach(at, elbow, 1);
        goal.turnHand();
      };
      pose();
      const fingersIn = press(
        [knuckle, tip].map((o, i) => ({
          at: o.getWorldPosition(new THREE.Vector3()),
          radius: (i ? 0.012 : 0.016) * size,
          share: 1,
          hand: true,
        })),
      ).multiplyScalar(leaving * free * arrived);
      if (fingersIn.lengthSq() > 0) {
        restore();
        at = within(at.clone().add(fingersIn));
        elbow = elbowFor(at, pref);
        pose();
        push.add(fingersIn);
      }
      fore.getWorldPosition(elbow);
      wrist.getWorldPosition(at);
      const solved = [turnOf(upper), turnOf(fore)] as const;
      const hand = wrist.quaternion.clone();
      aim(at, elbow);
      const rolls = [
        rollBetween(turnOf(upper), solved[0], elbow.clone().sub(S)),
        rollBetween(turnOf(fore), solved[1], at.clone().sub(elbow)),
      ] as const;
      return { at, elbow, rolls, hand, blocked: push.add(stuck).length() };
    };

    const now = solveAt(weight);
    const there = weight < 1 ? solveAt(1) : now;
    aim(now.at, now.elbow);
    const swungTurns = [turnOf(upper), turnOf(fore)] as const;
    setTurn(upper, rolled(swungTurns[0], now.elbow.clone().sub(S), there.rolls[0] * weight));
    setTurn(fore, rolled(swungTurns[1], now.at.clone().sub(now.elbow), there.rolls[1] * weight));
    wrist.quaternion.slerpQuaternions(clip[2]!, there.hand, weight);
    upper.updateMatrixWorld(true);
    return { beyond: S.distanceTo(goal.wrist) - length, blocked: now.blocked };
  };
}
