import type RAPIER from "@dimforge/rapier3d-compat";

import { toQuat } from "../materials.ts";
import type { JointSpec, PhysicsEvent, Vec3Tuple } from "../types.ts";
import type { LiveBody } from "./body.ts";
import type { SimContext } from "./sim.ts";
import { rotateVec, toRapierQuat, toVec } from "./vec.ts";

export interface LiveJoint {
  name: string;
  spec: JointSpec;
  joint: RAPIER.ImpulseJoint;
  bodyA: LiveBody;
  bodyB: LiveBody;
  anchorA: Vec3Tuple;
  anchorB: Vec3Tuple;
  broken: boolean;
  onBreak?: (ctx: SimContext, ev: PhysicsEvent) => void;
}

export function createJointInWorld(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  spec: JointSpec,
  bodyA: LiveBody,
  bodyB: LiveBody,
): RAPIER.ImpulseJoint {
  const a1 = toVec(spec.anchorA ?? [0, 0, 0]);
  const a2 = toVec(spec.anchorB ?? [0, 0, 0]);
  let data: RAPIER.JointData;
  switch (spec.type) {
    case "revolute":
      data =
        spec.axisA && spec.axisB
          ? rapier.JointData.revoluteWithAxes(a1, a2, toVec(spec.axisA), toVec(spec.axisB))
          : rapier.JointData.revolute(a1, a2, toVec(spec.axis ?? [0, 1, 0]));
      break;
    case "fixed":
      data = rapier.JointData.fixed(
        a1,
        toRapierQuat(toQuat(spec.frameA)),
        a2,
        toRapierQuat(toQuat(spec.frameB)),
      );
      break;
    case "prismatic":
      data = rapier.JointData.prismatic(a1, a2, toVec(spec.axis ?? [0, 1, 0]));
      break;
    case "spherical":
      data = rapier.JointData.spherical(a1, a2);
      break;
    case "rope":
      data = rapier.JointData.rope(spec.restLength ?? 1, a1, a2);
      break;
    case "spring":
      data = rapier.JointData.spring(
        spec.restLength ?? 1,
        spec.stiffness ?? 50,
        spec.damping ?? 4,
        a1,
        a2,
      );
      break;
  }

  const joint = world.createImpulseJoint(data, bodyA.rb, bodyB.rb, true);
  joint.setContactsEnabled(spec.contactsEnabled ?? false);

  if (spec.type === "revolute" || spec.type === "prismatic") {
    const unit = joint as RAPIER.UnitImpulseJoint;
    if (spec.limits) {
      unit.setLimits(spec.limits[0], spec.limits[1]);
    }
    if (spec.motor) {
      if (spec.motor.maxForce !== undefined) {
        unit.setMotorMaxForce(spec.motor.maxForce);
      }
      if (spec.motor.targetPos !== undefined && spec.motor.targetVel !== undefined) {
        unit.configureMotor(
          spec.motor.targetPos,
          spec.motor.targetVel,
          spec.motor.stiffness ?? 100,
          spec.motor.damping ?? 10,
        );
      } else if (spec.motor.targetPos !== undefined) {
        unit.configureMotorPosition(
          spec.motor.targetPos,
          spec.motor.stiffness ?? 100,
          spec.motor.damping ?? 10,
        );
      } else if (spec.motor.targetVel !== undefined) {
        unit.configureMotorVelocity(spec.motor.targetVel, spec.motor.damping ?? 10);
      }
    }
  }

  return joint;
}

/** Where the joint sits on one of its bodies, in the world. */
export function anchorInWorld(body: LiveBody, anchor: Vec3Tuple): Vec3Tuple {
  const p = body.rb.translation();
  const q = body.rb.rotation();
  const off = rotateVec([q.x, q.y, q.z, q.w], anchor);
  return [p.x + off[0], p.y + off[1], p.z + off[2]];
}
