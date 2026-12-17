import { bakeSim, createSim } from "../bake.ts";
import type { MaterialName, PhysicsTrack, ShapeSpec, Vec3Tuple } from "../types.ts";

export interface DoorClutterSpec {
  name?: string;
  shape?: ShapeSpec;
  size?: Vec3Tuple;
  pos: Vec3Tuple;
  material?: MaterialName;
  mass?: number;
}

export interface DoorSplintersOptions {
  count?: number;
  spread?: number;
  speed?: number;
  sizeRange?: [number, number];
}

export interface DoorKickOptions {
  duration?: number;
  hz?: number;
  seed?: number;
  mode?: "hinged" | "breakOff";
  size?: Vec3Tuple;
  pos?: Vec3Tuple;
  floorY?: number;
  material?: MaterialName;
  mass?: number;
  hingeSide?: "left" | "right" | "bottom" | "top";
  openDir?: 1 | -1;
  kickAt?: number;
  kickImpulse?: Vec3Tuple;
  kickPointOffset?: Vec3Tuple;
  latchBreak?: boolean | { impulseThreshold?: number; breakAt?: number };
  wallStopAngle?: number;
  wallRestitution?: number;
  hingeDamping?: number;
  splinters?: boolean | DoorSplintersOptions;
  clutter?: DoorClutterSpec[];
}

export async function bakeDoorKick(opts: DoorKickOptions = {}): Promise<PhysicsTrack> {
  const duration = opts.duration ?? 2.6;
  const hz = opts.hz ?? 60;
  const seed = opts.seed ?? 1;
  const mode = opts.mode ?? "hinged";
  const size = opts.size ?? [0.9, 2.05, 0.05];
  const [w, h, t] = size;
  const floorY = opts.floorY ?? 0;
  const doorPos: Vec3Tuple = opts.pos ?? [0, floorY + h * 0.5 + 0.008, 0];
  const hingeSide = opts.hingeSide ?? (mode === "breakOff" ? "bottom" : "left");
  const openDir = opts.openDir ?? 1;
  const kickAt = opts.kickAt ?? 0.2;
  const kickImpulse: Vec3Tuple = opts.kickImpulse ?? [0, 0, openDir * 65];
  const wallStopAngle = opts.wallStopAngle ?? Math.PI * 0.56;
  const wallRestitution = opts.wallRestitution ?? 0.28;
  const hingeDamping = opts.hingeDamping ?? 1.4;
  const doorMaterial = opts.material ?? "wood";
  const doorMass = opts.mass ?? 22;

  const hingeLocal: Vec3Tuple =
    hingeSide === "left"
      ? [-w * 0.5, 0, openDir * t * 0.5]
      : hingeSide === "right"
        ? [w * 0.5, 0, openDir * t * 0.5]
        : hingeSide === "bottom"
          ? [0, -h * 0.5, openDir * t * 0.5]
          : [0, h * 0.5, openDir * t * 0.5];

  const latchLocal: Vec3Tuple =
    hingeSide === "left"
      ? [w * 0.5, 0, 0]
      : hingeSide === "right"
        ? [-w * 0.5, 0, 0]
        : hingeSide === "bottom"
          ? [0, h * 0.5, 0]
          : [0, -h * 0.5, 0];

  const kickPointOffset: Vec3Tuple = opts.kickPointOffset ?? [
    latchLocal[0] * 0.7,
    hingeSide === "bottom" ? 0.15 : -0.1,
    0,
  ];

  const hingeWorld: Vec3Tuple = [
    doorPos[0] + hingeLocal[0],
    doorPos[1] + hingeLocal[1],
    doorPos[2] + hingeLocal[2],
  ];
  const latchWorld: Vec3Tuple = [
    doorPos[0] + latchLocal[0],
    doorPos[1] + latchLocal[1],
    doorPos[2] + latchLocal[2],
  ];

  const baseAxis: Vec3Tuple =
    hingeSide === "left" || hingeSide === "right" ? [0, 1, 0] : [1, 0, 0];
  const rKick: Vec3Tuple = [
    kickPointOffset[0] - hingeLocal[0],
    kickPointOffset[1] - hingeLocal[1],
    kickPointOffset[2] - hingeLocal[2],
  ];
  const torqueX = rKick[1] * kickImpulse[2] - rKick[2] * kickImpulse[1];
  const torqueY = rKick[2] * kickImpulse[0] - rKick[0] * kickImpulse[2];
  const torqueZ = rKick[0] * kickImpulse[1] - rKick[1] * kickImpulse[0];
  const dot = torqueX * baseAxis[0] + torqueY * baseAxis[1] + torqueZ * baseAxis[2];
  const axisSign = dot >= 0 ? 1 : -1;
  const hingeAxis: Vec3Tuple = [
    baseAxis[0] * axisSign,
    baseAxis[1] * axisSign,
    baseAxis[2] * axisSign,
  ];

  const sim = createSim({
    duration,
    hz,
    seed,
    substeps: 6,
    solverIterations: 12,
    internalPgsIterations: 4,
    minImpactSpeed: 0.25,
  });

  sim.addFloor(floorY, { material: "concrete", collisionGroup: 0x0001, collisionMask: 0xffff });

  sim.addStatic("hinge_post", {
    shape: { kind: "box", size: [0.06, 0.2, 0.06] },
    pos: hingeWorld,
    collisionGroup: 0x0004,
    collisionMask: 0x0000,
  });

  sim.addStatic("latch_post", {
    shape: { kind: "box", size: [0.06, 0.2, 0.06] },
    pos: latchWorld,
    collisionGroup: 0x0004,
    collisionMask: 0x0000,
  });

  const framePostW = 0.08;
  const frameDepth = Math.max(0.1, t * 2.2);
  const frameGap = Math.max(0.02, t * 0.6);
  if (hingeSide === "left" || hingeSide === "right") {
    const postOffsetX =
      hingeSide === "left"
        ? -w * 0.5 - framePostW * 0.5 - frameGap
        : w * 0.5 + framePostW * 0.5 + frameGap;
    const latchOffsetX = -postOffsetX;
    sim.addStatic("frame_hinge", {
      shape: { kind: "box", size: [framePostW, h + 0.08, frameDepth] },
      pos: [doorPos[0] + postOffsetX, doorPos[1] + 0.02, doorPos[2]],
      material: "wood",
      collisionGroup: 0x0001,
      collisionMask: 0xffff,
    });
    sim.addStatic("frame_latch", {
      shape: { kind: "box", size: [framePostW, h + 0.08, frameDepth] },
      pos: [doorPos[0] + latchOffsetX, doorPos[1] + 0.02, doorPos[2]],
      material: "wood",
      collisionGroup: 0x0001,
      collisionMask: 0xffff,
    });
    sim.addStatic("frame_lintel", {
      shape: { kind: "box", size: [w + framePostW * 2 + frameGap * 2, 0.08, frameDepth] },
      pos: [doorPos[0], doorPos[1] + h * 0.5 + 0.05 + frameGap, doorPos[2]],
      material: "wood",
      collisionGroup: 0x0001,
      collisionMask: 0xffff,
    });
  }

  sim.addBody("door", {
    type: "dynamic",
    shape: { kind: "box", size: [w, h, t] },
    pos: doorPos,
    material: doorMaterial,
    mass: doorMass,
    angularDamping: hingeDamping,
    linearDamping: mode === "hinged" ? hingeDamping * 0.8 : 0.05,
    ccd: true,
    extraSolverIterations: 8,
    collisionGroup: 0x0008,
    collisionMask: 0x0001,
  });

  if (mode === "hinged") {
    sim.addJoint("hinge", {
      type: "revolute",
      bodyA: "hinge_post",
      bodyB: "door",
      anchorA: [0, 0, 0],
      anchorB: hingeLocal,
      axis: hingeAxis,
      limits: [-0.02, wallStopAngle + 0.12],
      contactsEnabled: false,
    });

    if (hingeSide === "left" || hingeSide === "right") {
      const signedAngle = axisSign * wallStopAngle;
      const span = w * 0.72;
      const dirX = hingeSide === "left" ? 1 : -1;
      const cosA = Math.cos(signedAngle);
      const sinA = Math.sin(signedAngle);
      const lx = dirX * span;
      const lz = -openDir * t * 0.5;
      const stopWorldX = hingeWorld[0] + lx * cosA + lz * sinA;
      const stopWorldZ = hingeWorld[2] - lx * sinA + lz * cosA;
      const normalX = openDir * sinA;
      const normalZ = openDir * cosA;
      const bumperDepth = 0.08;
      const offset = t * 0.5 + bumperDepth * 0.5;
      sim.addStatic("wall_stop", {
        shape: { kind: "box", size: [0.16, h * 0.9, bumperDepth] },
        pos: [
          stopWorldX + normalX * offset,
          doorPos[1],
          stopWorldZ + normalZ * offset,
        ],
        rot: [0, signedAngle, 0],
        material: "concrete",
        restitution: wallRestitution,
        collisionGroup: 0x0001,
        collisionMask: 0xffff,
      });
    } else {
      const signedAngle = axisSign * wallStopAngle;
      const span = h * 0.72;
      const dirY = hingeSide === "bottom" ? 1 : -1;
      const cosA = Math.cos(signedAngle);
      const sinA = Math.sin(signedAngle);
      const ly = dirY * span;
      const lz = -openDir * t * 0.5;
      const stopWorldY = hingeWorld[1] + ly * cosA - lz * sinA;
      const stopWorldZ = hingeWorld[2] + ly * sinA + lz * cosA;
      const normalY = -openDir * sinA;
      const normalZ = openDir * cosA;
      const bumperDepth = 0.08;
      const offset = t * 0.5 + bumperDepth * 0.5;
      sim.addStatic("wall_stop", {
        shape: { kind: "box", size: [w * 0.9, 0.16, bumperDepth] },
        pos: [
          doorPos[0],
          stopWorldY + normalY * offset,
          stopWorldZ + normalZ * offset,
        ],
        rot: [signedAngle, 0, 0],
        material: "concrete",
        restitution: wallRestitution,
        collisionGroup: 0x0001,
        collisionMask: 0xffff,
      });
    }
  } else if (hingeSide === "bottom") {
    sim.addJoint("hinge", {
      type: "revolute",
      bodyA: "hinge_post",
      bodyB: "door",
      anchorA: [0, 0, 0],
      anchorB: hingeLocal,
      axis: hingeAxis,
      limits: [-0.02, Math.PI * 0.52],
      contactsEnabled: false,
    });
  }

  const latchCfg = opts.latchBreak;
  const hasLatch = latchCfg !== false;
  const impulseThreshold =
    typeof latchCfg === "object" ? (latchCfg.impulseThreshold ?? 5) : 5;
  const explicitBreakAt = typeof latchCfg === "object" ? latchCfg.breakAt : undefined;
  const kickMag = Math.hypot(kickImpulse[0], kickImpulse[1], kickImpulse[2]);

  if (hasLatch) {
    sim.addJoint("latch", {
      type: "fixed",
      bodyA: "latch_post",
      bodyB: "door",
      anchorA: [0, 0, 0],
      anchorB: latchLocal,
      contactsEnabled: false,
      breakAt: explicitBreakAt,
    });
  }

  const splintersOpt = opts.splinters ?? true;
  const splintersCfg = typeof splintersOpt === "object" ? splintersOpt : {};
  const splinterCount = splintersOpt === false ? 0 : (splintersCfg.count ?? 14);
  const splinterNames: string[] = [];

  if (splinterCount > 0) {
    const [minS, maxS] = splintersCfg.sizeRange ?? [0.03, 0.11];
    for (let i = 0; i < splinterCount; i++) {
      const sx = sim.range(minS, maxS);
      const sy = sim.range(minS * 0.4, maxS * 0.7);
      const sz = sim.range(minS * 0.3, maxS * 0.6);
      const sName = `splinter_${i}`;
      splinterNames.push(sName);
      sim.addBody(sName, {
        type: "dynamic",
        shape: { kind: "box", size: [sx, sy, sz] },
        pos: [
          latchWorld[0] + sim.range(-0.04, 0.04),
          latchWorld[1] + sim.range(-0.22, 0.22),
          latchWorld[2] + openDir * 0.05,
        ],
        rot: [sim.range(0, 3.14), sim.range(0, 3.14), sim.range(0, 3.14)],
        material: "wood",
        group: "splinters",
        scale: [sx, sy, sz],
        spawnAt: duration + 1,
        collisionGroup: 0x0002,
        collisionMask: 0x0001,
      });
    }
  }

  if (opts.clutter) {
    opts.clutter.forEach((item, idx) => {
      const cName = item.name ?? `clutter_${idx}`;
      const cShape: ShapeSpec = item.shape ?? {
        kind: "box",
        size: item.size ?? [0.24, 0.32, 0.16],
      };
      sim.addBody(cName, {
        type: "dynamic",
        shape: cShape,
        pos: item.pos,
        material: item.material ?? "cardboard",
        mass: item.mass,
        startAsleep: true,
        group: "clutter",
        collisionGroup: 0x0001,
        collisionMask: 0xffff,
      });
    });
  }

  let stopEmitted = false;
  let prevDoorAngSpeed = 0;

  sim.at(kickAt, (ctx) => {
    if (hasLatch && explicitBreakAt === undefined && kickMag >= impulseThreshold) {
      ctx.breakJoint("latch", {
        speed: kickMag / Math.max(0.1, doorMass),
        impulse: kickMag,
      });
    }
    const kickWorld: Vec3Tuple = [
      doorPos[0] + kickPointOffset[0],
      doorPos[1] + kickPointOffset[1],
      doorPos[2] + kickPointOffset[2],
    ];
    ctx.applyImpulse("door", kickImpulse, kickWorld);

    if (splinterNames.length > 0 && (!hasLatch || kickMag >= impulseThreshold)) {
      const spread = splintersCfg.spread ?? 0.85;
      const baseSpeed = splintersCfg.speed ?? 4.8;
      const kLen = Math.max(1e-4, kickMag);
      const dirX = kickImpulse[0] / kLen;
      const dirY = kickImpulse[1] / kLen;
      const dirZ = kickImpulse[2] / kLen;
      for (const sName of splinterNames) {
        const vx = (dirX + ctx.range(-spread, spread)) * baseSpeed * ctx.range(0.55, 1.35);
        const vy = (dirY + ctx.range(0.05, spread)) * baseSpeed * ctx.range(0.5, 1.2);
        const vz = (dirZ + ctx.range(-spread * 0.4, spread * 0.6)) * baseSpeed * ctx.range(0.6, 1.4);
        ctx.spawn(sName, {
          linvel: [vx, vy, vz],
          angvel: [ctx.range(-18, 18), ctx.range(-18, 18), ctx.range(-18, 18)],
        });
      }
    }
  });

  if (mode === "hinged") {
    sim.onStep((ctx) => {
      const door = ctx.body("door");
      if (!door) return;
      const wVel = door.angvel();
      const angSpeed = Math.hypot(wVel.x, wVel.y, wVel.z);
      const wAlong =
        wVel.x * hingeAxis[0] + wVel.y * hingeAxis[1] + wVel.z * hingeAxis[2];
      if (!stopEmitted && ctx.t > kickAt + 0.05 && prevDoorAngSpeed > 0.8 && wAlong <= 0.1) {
        stopEmitted = true;
        const p = door.translation();
        ctx.emit({
          kind: "stop",
          body: "door",
          other: "wall_stop",
          speed: prevDoorAngSpeed,
          impulse: prevDoorAngSpeed * door.mass(),
          pos: [p.x, p.y, p.z],
          tag: "wall_stop",
        });
      }
      prevDoorAngSpeed = Math.max(0, wAlong > 0 ? angSpeed : 0);
    });
  }

  return bakeSim(sim);
}
