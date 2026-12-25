import { readFile, writeFile } from "node:fs/promises";
import RAPIER from "@dimforge/rapier3d-compat";

import { createBody, enterWorld, holdInPlace, type LiveBody } from "./bake/body.ts";
import { watchContacts } from "./bake/contacts.ts";
import { anchorInWorld, createJointInWorld, type LiveJoint } from "./bake/joint.ts";
import { makeEvent, pushPose, trimTrailingRest } from "./bake/record.ts";
import type { PhysicsSim, SimContext } from "./bake/sim.ts";
import { createVehicle, type LiveVehicle, recordWheels, watchWheels } from "./bake/vehicle.ts";
import { toRapierQuat, toVec } from "./bake/vec.ts";
import { roundNum, toQuat } from "./materials.ts";
import type { PhysicsEvent, PhysicsTrack, Vec3Tuple } from "./types.ts";

export { createSim } from "./bake/sim.ts";
export type {
  FloorOptions,
  PhysicsSim,
  SimContext,
  SimHook,
  SimOptions,
  VehicleRuntime,
  VehicleSpec,
  VehicleWheelSpec,
} from "./bake/sim.ts";
export { MATERIALS, mulberry32, roundNum, toQuat } from "./materials.ts";
export { landOn, scoreRestTarget, shiftTrack, sweep } from "./direct.ts";

let rapierPromise: Promise<typeof RAPIER> | null = null;

export function initRapier(): Promise<typeof RAPIER> {
  if (!rapierPromise) {
    const pending = RAPIER.init()
      .then(() => RAPIER)
      .catch((err) => {
        if (rapierPromise === pending) rapierPromise = null;
        throw err;
      });
    rapierPromise = pending;
  }
  return rapierPromise;
}

const tuple = (v: RAPIER.Vector): Vec3Tuple => [v.x, v.y, v.z];

export async function bakeSim(sim: PhysicsSim): Promise<PhysicsTrack> {
  const rapier = await initRapier();
  const opts = sim.options;
  const { precision } = opts;
  const frames = Math.round(opts.duration * opts.hz) + 1;
  const dtFrame = 1 / opts.hz;
  const dtSub = dtFrame / opts.substeps;

  const world = new rapier.World(toVec(opts.gravity));
  world.timestep = dtSub;
  world.numSolverIterations = opts.solverIterations;
  world.numInternalPgsIterations = opts.internalPgsIterations;
  world.maxCcdSubsteps = opts.maxCcdSubsteps;

  const eventQueue = new rapier.EventQueue(true);
  const vehicles: LiveVehicle[] = [];
  let trapped = false;

  try {
    const events: PhysicsEvent[] = [];
    const bodies = sim._pendingBodies.map(({ name, spec }, index) =>
      createBody(rapier, world, name, index, spec, opts.hz),
    );
    const named = new Map(bodies.map((b) => [b.name, b]));

    const joints = new Map<string, LiveJoint>();
    for (const { name, spec, onBreak } of sim._pendingJoints) {
      const bodyA = named.get(spec.bodyA);
      const bodyB = named.get(spec.bodyB);
      if (!bodyA) throw new Error(`Joint "${name}" references unknown bodyA "${spec.bodyA}"`);
      if (!bodyB) throw new Error(`Joint "${name}" references unknown bodyB "${spec.bodyB}"`);
      joints.set(name, {
        name,
        spec,
        joint: createJointInWorld(rapier, world, spec, bodyA, bodyB),
        bodyA,
        bodyB,
        anchorA: spec.anchorA ?? [0, 0, 0],
        anchorB: spec.anchorB ?? [0, 0, 0],
        broken: false,
        onBreak,
      });
    }

    for (const spec of sim._pendingVehicles) {
      const chassis = named.get(spec.chassis);
      if (!chassis) throw new Error(`Vehicle references unknown chassis body "${spec.chassis}"`);
      vehicles.push(createVehicle(world, spec, chassis));
    }
    const runtimes = new Map(vehicles.map((v) => [v.name, v.runtime]));

    const scheduled = [...sim._atHooks].sort((a, b) => a.t - b.t);
    let nextHookIdx = 0;
    let currentT = 0;
    let currentStep = 0;
    let currentSubstep = 0;

    const reportSpawn = (b: LiveBody) => {
      const v = b.rb.linvel();
      const speed = Math.hypot(v.x, v.y, v.z);
      const pos = tuple(b.rb.translation());
      events.push(makeEvent(currentT, "spawn", b.name, undefined, speed, 0, pos, precision));
    };

    const breakJoint = (j: LiveJoint, speed: number, impulse: number) => {
      if (j.broken) return false;
      world.removeImpulseJoint(j.joint, true);
      j.broken = true;
      const [body, other] = j.bodyA.type !== "fixed" ? [j.bodyA, j.bodyB] : [j.bodyB, j.bodyA];
      const pos = anchorInWorld(j.bodyA, j.anchorA);
      const ev = makeEvent(
        currentT,
        "break",
        body.name,
        other.name,
        speed,
        impulse,
        pos,
        precision,
      );
      ev.tag = j.name;
      events.push(ev);
      j.onBreak?.(ctx, ev);
      return true;
    };

    const forced = new Set<LiveBody>();
    const torqued = new Set<LiveBody>();
    /** The body a hook acts on: it no longer waits in place. */
    const awake = (name: string) => {
      const b = named.get(name);
      if (b) b.holdAsleep = false;
      return b;
    };

    const ctx: SimContext = {
      get t() {
        return currentT;
      },
      dt: dtSub,
      get step() {
        return currentStep;
      },
      get substep() {
        return currentSubstep;
      },
      world,
      rapier,
      rand: sim.rand,
      range: sim.range,
      body: (name) => named.get(name)?.rb,
      bodyPos: (name) => {
        const rb = named.get(name)?.rb;
        return rb && tuple(rb.translation());
      },
      bodyVel: (name) => {
        const rb = named.get(name)?.rb;
        return rb && tuple(rb.linvel());
      },
      applyImpulse: (name, impulse, point) => {
        const b = awake(name);
        if (point) b?.rb.applyImpulseAtPoint(toVec(impulse), toVec(point), true);
        else b?.rb.applyImpulse(toVec(impulse), true);
      },
      applyTorqueImpulse: (name, torque) => {
        awake(name)?.rb.applyTorqueImpulse(toVec(torque), true);
      },
      addForce: (name, force, point) => {
        const b = awake(name);
        if (!b) return;
        forced.add(b);
        if (point) b.rb.addForceAtPoint(toVec(force), toVec(point), true);
        else b.rb.addForce(toVec(force), true);
      },
      addTorque: (name, torque) => {
        const b = awake(name);
        if (!b) return;
        torqued.add(b);
        b.rb.addTorque(toVec(torque), true);
      },
      resetForces: (name) => {
        const b = named.get(name);
        if (!b) return;
        b.rb.resetForces(false);
        forced.delete(b);
      },
      resetTorques: (name) => {
        const b = named.get(name);
        if (!b) return;
        b.rb.resetTorques(false);
        torqued.delete(b);
      },
      setLinvel: (name, vel) => {
        awake(name)?.rb.setLinvel(toVec(vel), true);
      },
      setAngvel: (name, vel) => {
        awake(name)?.rb.setAngvel(toVec(vel), true);
      },
      setNextKinematic: (name, pos, rot) => {
        const rb = named.get(name)?.rb;
        if (pos) rb?.setNextKinematicTranslation(toVec(pos));
        if (rot) rb?.setNextKinematicRotation(toRapierQuat(toQuat(rot)));
      },
      breakJoint: (name, how) => {
        const j = joints.get(name);
        return j ? breakJoint(j, how?.speed ?? 0, how?.impulse ?? 0) : false;
      },
      spawn: (name, how) => {
        const b = named.get(name);
        if (!b) return;
        b.rb.setEnabled(true);
        if (how?.pos) b.rb.setTranslation(toVec(how.pos), true);
        if (how?.rot) b.rb.setRotation(toRapierQuat(toQuat(how.rot)), true);
        enterWorld(b, how?.linvel, how?.angvel);
        b.startFrame = Math.min(b.startFrame, currentStep);
        reportSpawn(b);
      },
      emit: (ev) => {
        events.push({
          ...ev,
          t: roundNum(ev.t ?? currentT, 4),
          speed: roundNum(ev.speed, 4),
          impulse: roundNum(ev.impulse, 4),
          pos: [
            roundNum(ev.pos[0], precision),
            roundNum(ev.pos[1], precision),
            roundNum(ev.pos[2], precision),
          ],
        });
      },
      vehicle: (name) => runtimes.get(name),
    };

    const breakOnImpact = (b1: LiveBody, b2: LiveBody, speed: number, impulse: number) => {
      for (const j of joints.values()) {
        const rule = j.spec.breakOnImpact;
        if (j.broken || !rule) continue;
        if (b1 !== j.bodyA && b2 !== j.bodyA && b1 !== j.bodyB && b2 !== j.bodyB) continue;
        if (rule.body && b1.name !== rule.body && b2.name !== rule.body) continue;
        if (rule.minSpeed !== undefined && speed < rule.minSpeed) continue;
        if (rule.minImpulse !== undefined && impulse < rule.minImpulse) continue;
        breakJoint(j, speed, impulse);
      }
    };
    const breakByRule = () => {
      for (const j of joints.values()) {
        if (j.broken) continue;
        const { breakAt, breakDistance } = j.spec;
        let due = breakAt !== undefined && currentT >= breakAt;
        if (!due && breakDistance !== undefined) {
          const a = anchorInWorld(j.bodyA, j.anchorA);
          const b = anchorInWorld(j.bodyB, j.anchorB);
          due = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) >= breakDistance;
        }
        if (due) breakJoint(j, 0, 0);
      }
    };
    const contacts = watchContacts(world, eventQueue, bodies, opts, events, breakOnImpact);

    const p = { x: 0, y: 0, z: 0 };
    const q = { x: 0, y: 0, z: 0, w: 1 };
    const recordFrame = (frame: number) => {
      for (const b of bodies) {
        if (!b.record || frame < b.startFrame) continue;
        if (b.endFrame !== undefined && frame >= b.endFrame) continue;
        b.rb.translation(p);
        b.rb.rotation(q);
        pushPose(b.poses, p.x, p.y, p.z, q.x, q.y, q.z, q.w, precision);
      }
      for (const v of vehicles) recordWheels(v, precision);
    };

    const enterAndLeave = (frame: number) => {
      for (const b of bodies) {
        if (!b.spawned && frame >= b.startFrame) {
          b.rb.setEnabled(true);
          enterWorld(b);
          reportSpawn(b);
        }
        if (!b.despawned && b.endFrame !== undefined && frame >= b.endFrame) {
          b.rb.setEnabled(false);
          b.despawned = true;
        }
      }
    };

    const runScheduledHooks = () => {
      while (nextHookIdx < scheduled.length && scheduled[nextHookIdx]!.t <= currentT + 1e-7) {
        scheduled[nextHookIdx++]!.fn(ctx);
      }
    };

    const isHeld = (b: LiveBody) => b.holdAsleep && b.spawned && !b.despawned;
    const beforeStep = () => {
      for (const b of bodies) {
        if (!b.spawned || b.despawned || b.type === "fixed") continue;
        if (b.holdAsleep) holdInPlace(b);
        b.rb.linvel(b.prevVel);
        b.rb.angvel(b.prevSpin);
      }
    };
    const watchRest = () => {
      for (const b of bodies) {
        if (!b.record || !b.spawned || b.despawned || b.type !== "dynamic") continue;
        b.rb.linvel(p);
        b.rb.angvel(q);
        if (
          Math.hypot(p.x, p.y, p.z) <= opts.restLinSpeed &&
          Math.hypot(q.x, q.y, q.z) <= opts.restAngSpeed
        ) {
          b.restTime += dtSub;
          if (b.restAt === null && b.restTime >= opts.restHoldS) b.restAt = roundNum(currentT, 4);
        } else {
          b.restTime = 0;
          b.restAt = null;
        }
      }
    };

    enterAndLeave(0);
    runScheduledHooks();
    recordFrame(0);

    for (let frame = 1; frame < frames; frame++) {
      currentStep = frame;
      for (let sub = 0; sub < opts.substeps; sub++) {
        currentSubstep = sub;
        currentT = (frame - 1) * dtFrame + (sub + 1) * dtSub;

        runScheduledHooks();
        for (const hook of sim._stepHooks) hook(ctx);
        for (const v of vehicles) v.controller.updateVehicle(dtSub);
        beforeStep();

        try {
          world.step(eventQueue);
        } catch (cause) {
          trapped = true;
          throw new Error(`Rapier itself failed in its step at ${roundNum(currentT, 4)} s`, { cause });
        }

        for (const b of forced) b.rb.resetForces(false);
        forced.clear();
        for (const b of torqued) b.rb.resetTorques(false);
        torqued.clear();

        for (const b of bodies) {
          if (!isHeld(b)) continue;
          if (contacts.isPushed(b)) {
            b.holdAsleep = false;
            b.rb.wakeUp();
          } else holdInPlace(b);
        }
        contacts.afterStep(currentT);
        breakByRule();
        for (const v of vehicles) watchWheels(v, currentT, dtSub, events, precision);
        watchRest();
      }
      enterAndLeave(frame);
      recordFrame(frame);
    }

    const tracks: PhysicsTrack["bodies"] = {};
    for (const b of bodies) {
      if (!b.record || b.poses.length < 7) continue;
      if (opts.trimRest) trimTrailingRest(b.poses);
      const entry: PhysicsTrack["bodies"][string] = { poses: b.poses, restAt: b.restAt };
      if (b.startFrame > 0) entry.startFrame = b.startFrame;
      if (b.endFrame !== undefined) entry.endFrame = b.endFrame;
      if (b.spec.scale) entry.scale = b.spec.scale;
      if (b.spec.group) entry.group = b.spec.group;
      tracks[b.name] = entry;
    }
    for (const v of vehicles) {
      for (const w of v.wheels) {
        if (opts.trimRest) trimTrailingRest(w.poses);
        tracks[w.name] = {
          poses: w.poses,
          restAt: v.chassis.restAt,
          group: `${v.name}_wheels`,
        };
      }
    }

    events.sort((a, b) => a.t - b.t);

    const track: PhysicsTrack = {
      version: 1,
      hz: opts.hz,
      duration: roundNum(opts.duration, 5),
      frames,
      seed: opts.seed,
      bodies: tracks,
      events,
    };
    if (opts.meta) track.meta = opts.meta;
    return track;
  } finally {
    // Rapier still holds the world of a step that failed, and free() would throw over that error.
    if (!trapped) {
      for (const v of vehicles) world.removeVehicleController(v.controller);
      eventQueue.free();
      world.free();
    }
  }
}

export async function writeTrack(path: string | URL, track: PhysicsTrack): Promise<void> {
  await writeFile(path, `${JSON.stringify(track)}\n`, "utf8");
}

export async function readTrack(path: string | URL): Promise<PhysicsTrack> {
  return JSON.parse(await readFile(path, "utf8")) as PhysicsTrack;
}
