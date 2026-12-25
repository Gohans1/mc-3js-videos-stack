import type RAPIER from "@dimforge/rapier3d-compat";

import type { PhysicsEvent, Vec3Tuple } from "../types.ts";
import type { LiveBody } from "./body.ts";
import { makeEvent } from "./record.ts";
import type { PhysicsSim } from "./sim.ts";

export interface ContactWatch {
  /** Collisions that began in this step, then touching bodies that were pressed hard. */
  afterStep(t: number): void;
  /** Whether a body that moves touches `b`. */
  isPushed(b: LiveBody): boolean;
}

export function watchContacts(
  world: RAPIER.World,
  queue: RAPIER.EventQueue,
  bodies: readonly LiveBody[],
  opts: PhysicsSim["options"],
  events: PhysicsEvent[],
  onImpact: (a: LiveBody, b: LiveBody, speed: number, impulse: number) => void,
): ContactWatch {
  const owner = new Map<number, LiveBody>();
  for (const b of bodies) for (const c of b.colliders) owner.set(c.handle, b);

  const pairOf = (a: LiveBody, b: LiveBody) =>
    a.index < b.index ? a.index * bodies.length + b.index : b.index * bodies.length + a.index;
  let now = 0;
  const lastAt = new Map<number, number>();
  const handled = new Set<number>();
  const isQuiet = (pair: number) =>
    now - (lastAt.get(pair) ?? -Infinity) < opts.contactDebounceS;

  const p1 = { x: 0, y: 0, z: 0 };
  const p2 = { x: 0, y: 0, z: 0 };
  const normal = { x: 0, y: 1, z: 0 };
  const point: Vec3Tuple = [0, 0, 0];
  const solverPoint = { x: 0, y: 0, z: 0 };
  let touching = false;
  let hasPoint = false;
  let pressed = 0;

  const readManifold = (manifold: RAPIER.TempContactManifold) => {
    touching = true;
    // the sign of the normal does not matter: only the size of the speed along it is used
    manifold.normal(normal);
    const count = manifold.numContacts();
    for (let i = 0; i < count; i++) pressed += Math.abs(manifold.contactImpulse(i));
    if (hasPoint || manifold.numSolverContacts() === 0) return;
    if (!manifold.solverContactPoint(0, solverPoint)) return;
    hasPoint = true;
    point[0] = solverPoint.x;
    point[1] = solverPoint.y;
    point[2] = solverPoint.z;
  };
  const readContact = (h1: number, h2: number) => {
    touching = hasPoint = false;
    pressed = 0;
    world.narrowPhase.contactPair(h1, h2, world.bodies, readManifold);
  };

  /** How fast the two came together at the contact, before the step solved it. */
  const closingSpeed = (b1: LiveBody, b2: LiveBody) => {
    b1.rb.translation(p1);
    b2.rb.translation(p2);
    if (!hasPoint) {
      point[0] = (p1.x + p2.x) * 0.5;
      point[1] = (p1.y + p2.y) * 0.5;
      point[2] = (p1.z + p2.z) * 0.5;
    }
    const r1x = point[0] - p1.x;
    const r1y = point[1] - p1.y;
    const r1z = point[2] - p1.z;
    const r2x = point[0] - p2.x;
    const r2y = point[1] - p2.y;
    const r2z = point[2] - p2.z;
    const { prevVel: v1, prevSpin: w1 } = b1;
    const { prevVel: v2, prevSpin: w2 } = b2;
    const x = v1.x + (w1.y * r1z - w1.z * r1y) - (v2.x + (w2.y * r2z - w2.z * r2y));
    const y = v1.y + (w1.z * r1x - w1.x * r1z) - (v2.y + (w2.z * r2x - w2.x * r2z));
    const z = v1.z + (w1.x * r1y - w1.y * r1x) - (v2.z + (w2.x * r2y - w2.y * r2x));
    const raw = Math.hypot(x, y, z);
    const along = touching ? Math.abs(x * normal.x + y * normal.y + z * normal.z) : raw;
    return Math.max(along, raw * 0.35);
  };

  const effectiveMass = (b1: LiveBody, b2: LiveBody) => {
    const inv1 = b1.type === "dynamic" && b1.mass > 0 ? 1 / b1.mass : 0;
    const inv2 = b2.type === "dynamic" && b2.mass > 0 ? 1 / b2.mass : 0;
    return inv1 + inv2 > 0 ? 1 / (inv1 + inv2) : 0;
  };

  const report = (a: LiveBody, b: LiveBody, pair: number, speed: number, impulse: number) => {
    lastAt.set(pair, now);
    events.push(
      makeEvent(now, "contact", a.name, b.name, speed, impulse, point, opts.precision),
    );
  };

  const onCollision = (h1: number, h2: number, started: boolean) => {
    if (!started) return;
    const b1 = owner.get(h1);
    const b2 = owner.get(h2);
    if (!b1 || !b2 || b1 === b2) return;
    if (b1.type === "fixed" && b2.type === "fixed") return;

    readContact(h1, h2);
    const speed = closingSpeed(b1, b2);
    const bounce = 1 + Math.max(b1.restitution, b2.restitution);
    const impulse = Math.max(pressed, effectiveMass(b1, b2) * speed * bounce);
    onImpact(b1, b2, speed, impulse);
    if (speed < opts.minImpactSpeed) return;

    const pair = pairOf(b1, b2);
    handled.add(pair);
    if (isQuiet(pair)) return;
    if (b1.type !== "fixed") report(b1, b2, pair, speed, impulse);
    else report(b2, b1, pair, speed, impulse);
  };

  const isLoose = (b: LiveBody) =>
    b.type === "dynamic" && b.spawned && !b.despawned && !b.holdAsleep;

  let body = bodies[0]!;
  let handle = 0;
  const onTouch = (other: number) => {
    const b2 = owner.get(other);
    if (!b2 || body === b2) return;
    // seen from the other body already, with the same outcome
    if (b2.index < body.index && isLoose(b2)) return;
    const pair = pairOf(body, b2);
    if (handled.has(pair) || isQuiet(pair)) return;

    readContact(handle, other);
    if (pressed <= 0) return;
    const mass = effectiveMass(body, b2);
    if (mass <= 0) return;
    const pressedSpeed = pressed / mass;
    if (pressedSpeed < opts.minImpactSpeed) return;
    const speed = closingSpeed(body, b2);
    if (speed < opts.minImpactSpeed) return;

    handled.add(pair);
    report(body, b2, pair, Math.max(speed, pressedSpeed), pressed);
  };

  let pushed = false;
  const onNeighbour = (other: number) => {
    const b = owner.get(other);
    if (!b || b.holdAsleep || b.type === "fixed") return;
    const v = b.rb.linvel(p1);
    const w = b.rb.angvel(p2);
    if (Math.hypot(v.x, v.y, v.z) > 0.05 || Math.hypot(w.x, w.y, w.z) > 0.05) pushed = true;
  };

  return {
    afterStep(t) {
      now = t;
      handled.clear();
      queue.drainCollisionEvents(onCollision);
      for (const b of bodies) {
        if (!isLoose(b)) continue;
        body = b;
        for (const c of b.colliders) {
          handle = c.handle;
          world.narrowPhase.contactPairsWith(handle, onTouch);
        }
      }
    },
    isPushed(b) {
      pushed = false;
      for (const c of b.colliders) world.narrowPhase.contactPairsWith(c.handle, onNeighbour);
      return pushed;
    },
  };
}
