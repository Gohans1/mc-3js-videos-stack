import type RAPIER from "@dimforge/rapier3d-compat";

import { MATERIALS, toQuat } from "../materials.ts";
import type { BodySpec, QuatTuple, Vec3Tuple } from "../types.ts";
import { buildColliderDescs, packGroups } from "./shapes.ts";
import { maskVec3, toRapierQuat, toVec } from "./vec.ts";

export interface LiveBody {
  name: string;
  /** Its place in the order the film added bodies. */
  index: number;
  spec: BodySpec;
  rb: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
  type: "dynamic" | "kinematic" | "fixed";
  startFrame: number;
  endFrame?: number;
  spawned: boolean;
  despawned: boolean;
  record: boolean;
  poses: number[];
  restTime: number;
  restAt: number | null;
  holdAsleep: boolean;
  initialPos: Vec3Tuple;
  initialRot: QuatTuple;
  /** Linear and angular velocity just before the step: a contact has already changed them after. */
  prevVel: RAPIER.Vector;
  prevSpin: RAPIER.Vector;
  mass: number;
  restitution: number;
}

export function createBody(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  name: string,
  index: number,
  spec: BodySpec,
  hz: number,
): LiveBody {
  const type = spec.type ?? "dynamic";
  const startFrame = spec.spawnAt && spec.spawnAt > 0 ? Math.round(spec.spawnAt * hz) : 0;
  const endFrame = spec.despawnAt !== undefined ? Math.round(spec.despawnAt * hz) : undefined;
  const pos = spec.pos ?? [0, 0, 0];
  const quat = toQuat(spec.rot);
  const mat = MATERIALS[spec.material ?? "wood"];

  let rbDesc: RAPIER.RigidBodyDesc;
  if (type === "fixed") {
    rbDesc = rapier.RigidBodyDesc.fixed();
  } else if (type === "kinematic") {
    rbDesc =
      spec.kinematicMode === "velocity"
        ? rapier.RigidBodyDesc.kinematicVelocityBased()
        : rapier.RigidBodyDesc.kinematicPositionBased();
  } else {
    rbDesc = rapier.RigidBodyDesc.dynamic();
  }

  rbDesc.setTranslation(pos[0], pos[1], pos[2]);
  rbDesc.setRotation(toRapierQuat(quat));
  if (spec.linearDamping !== undefined) rbDesc.setLinearDamping(spec.linearDamping);
  if (spec.angularDamping !== undefined) rbDesc.setAngularDamping(spec.angularDamping);
  if (spec.gravityScale !== undefined) rbDesc.setGravityScale(spec.gravityScale);
  if (spec.ccd) rbDesc.setCcdEnabled(true);
  if (spec.softCcdPrediction !== undefined) rbDesc.setSoftCcdPrediction(spec.softCcdPrediction);
  if (spec.canSleep !== undefined) rbDesc.setCanSleep(spec.canSleep);
  if (spec.startAsleep) rbDesc.setSleeping(true);
  if (spec.dominance !== undefined) rbDesc.setDominanceGroup(spec.dominance);
  if (spec.extraSolverIterations !== undefined) {
    rbDesc.setAdditionalSolverIterations(spec.extraSolverIterations);
  }
  if (spec.lockTranslation) {
    rbDesc.enabledTranslations(
      !spec.lockTranslation[0],
      !spec.lockTranslation[1],
      !spec.lockTranslation[2],
    );
  }
  if (spec.lockRotation) {
    rbDesc.enabledRotations(
      !spec.lockRotation[0],
      !spec.lockRotation[1],
      !spec.lockRotation[2],
    );
  }
  if (startFrame > 0) rbDesc.setEnabled(false);
  else {
    if (spec.linvel) rbDesc.setLinvel(...maskVec3(spec.linvel, spec.lockTranslation));
    if (spec.angvel) rbDesc.setAngvel(toVec(maskVec3(spec.angvel, spec.lockRotation)));
  }

  const rb = world.createRigidBody(rbDesc);
  const parts = buildColliderDescs(rapier, spec.shape);
  const colliders: RAPIER.Collider[] = [];
  const partMass =
    spec.mass !== undefined ? spec.mass / Math.max(1, parts.length) : undefined;
  const friction = spec.friction ?? mat.friction;
  const restitution = spec.restitution ?? mat.restitution;

  for (const part of parts) {
    const desc = part.desc;
    if (part.localPos) desc.setTranslation(part.localPos[0], part.localPos[1], part.localPos[2]);
    if (part.localRot) desc.setRotation(toRapierQuat(part.localRot));
    desc.setFriction(friction);
    desc.setRestitution(restitution);
    if (partMass !== undefined) {
      desc.setMass(partMass);
    } else {
      desc.setDensity(spec.density ?? mat.density);
    }
    if (spec.collisionGroup !== undefined || spec.collisionMask !== undefined) {
      desc.setCollisionGroups(packGroups(spec.collisionGroup, spec.collisionMask));
    }
    if (spec.sensor) desc.setSensor(true);
    let activeEvents = rapier.ActiveEvents.COLLISION_EVENTS;
    if (spec.contactForceThreshold !== undefined) {
      activeEvents |= rapier.ActiveEvents.CONTACT_FORCE_EVENTS;
      desc.setContactForceEventThreshold(spec.contactForceThreshold);
    }
    desc.setActiveEvents(activeEvents);
    const col = world.createCollider(desc, rb);
    colliders.push(col);
  }

  return {
    name,
    index,
    spec,
    rb,
    colliders,
    type,
    startFrame,
    endFrame,
    spawned: startFrame === 0,
    despawned: false,
    record: spec.record ?? type !== "fixed",
    poses: [],
    restTime: 0,
    restAt: null,
    holdAsleep: Boolean(spec.startAsleep && type === "dynamic"),
    initialPos: [...pos] as Vec3Tuple,
    initialRot: [...quat] as QuatTuple,
    prevVel: { x: 0, y: 0, z: 0 },
    prevSpin: { x: 0, y: 0, z: 0 },
    mass: type === "dynamic" ? rb.mass() : Infinity,
    restitution,
  };
}

/** Lets a body that waited for its second into the world, moving as its spec says. */
export function enterWorld(b: LiveBody, linvel = b.spec.linvel, angvel = b.spec.angvel): void {
  if (linvel) b.rb.setLinvel(toVec(maskVec3(linvel, b.spec.lockTranslation)), true);
  if (angvel) b.rb.setAngvel(toVec(maskVec3(angvel, b.spec.lockRotation)), true);
  b.rb.wakeUp();
  b.spawned = true;
}

const STILL = { x: 0, y: 0, z: 0 };
export function holdInPlace(b: LiveBody): void {
  b.rb.setTranslation(toVec(b.initialPos), false);
  b.rb.setRotation(toRapierQuat(b.initialRot), false);
  b.rb.setLinvel(STILL, false);
  b.rb.setAngvel(STILL, false);
  b.rb.sleep();
}
