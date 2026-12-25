import { describe, expect, test } from "bun:test";

import { bakeSim, createSim, readTrack, writeTrack } from "./bake.ts";
import { createPhysicsTrack } from "./play.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("bakeSim core engine", () => {
  test("produces byte-identical tracks across repeated runs", async () => {
    async function runOnce() {
      const sim = createSim({ duration: 2.8, hz: 60, seed: 77 });
      sim.addFloor(0);
      sim.addBody("crate", {
        shape: { kind: "box", size: [0.5, 0.5, 0.5] },
        pos: [0, 2.2, 0],
        rot: [0.2, 0.4, -0.1],
        linvel: [0.6, 0, -0.3],
        angvel: [1.5, -2.0, 0.8],
        material: "wood",
      });
      return bakeSim(sim);
    }
    const a = await runOnce();
    const b = await runOnce();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.events.some((e) => e.kind === "contact" && e.body === "crate")).toBe(true);
    expect(a.bodies.crate?.restAt).not.toBeNull();
  });

  test("captures pre-step closing speed even at zero restitution", async () => {
    const sim = createSim({ duration: 1.2, hz: 60, minImpactSpeed: 0.2 });
    sim.addFloor(0, { restitution: 0 });
    sim.addBody("slab", {
      shape: { kind: "box", size: [0.6, 0.4, 0.6] },
      pos: [0, 2.2, 0],
      restitution: 0,
      material: "concrete",
    });
    const track = await bakeSim(sim);
    const hit = track.events.find((e) => e.kind === "contact" && e.body === "slab");
    expect(hit).toBeDefined();
    expect(hit!.speed).toBeGreaterThan(5.0);
    expect(hit!.impulse).toBeGreaterThan(100);
  });

  test("supports revolute joints and breakable fixed latch via breakAt and breakOnImpact", async () => {
    const sim = createSim({ duration: 1.8, hz: 60, minImpactSpeed: 0.2 });
    sim.addFloor(0);
    sim.addStatic("anchor", { shape: { kind: "sphere", radius: 0.05 }, pos: [0, 2, 0], collisionGroup: 4, collisionMask: 0 });
    sim.addBody("arm", {
      shape: { kind: "box", size: [1.0, 0.2, 0.2] },
      pos: [0.5, 2, 0],
      material: "metal",
    });
    sim.addBody("latchTarget", {
      shape: { kind: "box", size: [0.2, 0.2, 0.2] },
      pos: [1.0, 2, 0],
      type: "fixed",
      collisionGroup: 4,
      collisionMask: 0,
    });
    sim.addJoint("hinge", {
      type: "revolute",
      bodyA: "anchor",
      bodyB: "arm",
      anchorA: [0, 0, 0],
      anchorB: [-0.5, 0, 0],
      axis: [0, 0, 1],
      limits: [-Math.PI * 0.5, 0.2],
    });
    sim.addJoint("latch", {
      type: "fixed",
      bodyA: "latchTarget",
      bodyB: "arm",
      anchorA: [0, 0, 0],
      anchorB: [0.5, 0, 0],
      breakAt: 0.25,
    });
    const track = await bakeSim(sim);
    const breakEv = track.events.find((e) => e.kind === "break" && e.tag === "latch");
    expect(breakEv).toBeDefined();
    expect(breakEv!.t).toBeCloseTo(0.25, 1);

    const player = createPhysicsTrack(track);
    expect(player.sample("arm", 0.1).pos[1]).toBeCloseTo(2, 1);
    expect(player.sample("arm", 1.2).pos[1]).toBeLessThan(1.7);
  });

  test("breaks joint on impact with breakOnImpact", async () => {
    const sim = createSim({ duration: 1.2, hz: 60, minImpactSpeed: 0.2 });
    sim.addStatic("post", { shape: { kind: "box", size: [0.1, 0.1, 0.1] }, pos: [0, 2, 0], collisionGroup: 4, collisionMask: 0 });
    sim.addBody("panel", {
      shape: { kind: "box", size: [0.8, 0.8, 0.1] },
      pos: [0, 2, 0],
      material: "wood",
    });
    sim.addJoint("pin", {
      type: "fixed",
      bodyA: "post",
      bodyB: "panel",
      breakOnImpact: { minSpeed: 4, body: "panel" },
    });
    sim.addBody("projectile", {
      shape: { kind: "sphere", radius: 0.15 },
      pos: [0, 2, -2],
      linvel: [0, 0, 18],
      material: "metal",
      ccd: true,
    });
    const track = await bakeSim(sim);
    const breakEv = track.events.find((e) => e.kind === "break" && e.tag === "pin");
    expect(breakEv).toBeDefined();
    expect(breakEv!.speed).toBeGreaterThan(4);
  });

  test("enforces CCD against thin walls and respects translation/rotation axis locks", async () => {
    const sim = createSim({ duration: 0.8, hz: 60, minImpactSpeed: 0.2 });
    sim.addStatic("thinWall", {
      shape: { kind: "box", size: [4, 4, 0.03] },
      pos: [0, 1, 0],
    });
    sim.addBody("bullet", {
      shape: { kind: "sphere", radius: 0.08 },
      pos: [0, 1, -2],
      linvel: [0, 0, 60],
      gravityScale: 0,
      ccd: true,
      material: "metal",
    });
    sim.addBody("locked", {
      shape: { kind: "box", size: [0.4, 0.4, 0.4] },
      pos: [1.5, 2, -1],
      linvel: [3, 0, 2],
      angvel: [4, 5, 6],
      lockTranslation: [true, false, true],
      lockRotation: [true, true, false],
      material: "plastic",
    });
    const track = await bakeSim(sim);
    const player = createPhysicsTrack(track);
    expect(player.sample("bullet", 0.5).pos[2]).toBeLessThan(0.1);
    expect(track.events.some((e) => e.body === "bullet" && e.other === "thinWall")).toBe(true);

    const lockedMid = player.sample("locked", 0.3);
    expect(lockedMid.pos[0]).toBeCloseTo(1.5, 4);
    expect(lockedMid.pos[2]).toBeCloseTo(-1, 4);
    expect(Math.abs(lockedMid.quat[0])).toBeLessThan(1e-3);
    expect(Math.abs(lockedMid.quat[1])).toBeLessThan(1e-3);
  });

  test("supports compound, roundBox, hull shapes and writeTrack/readTrack roundtrip", async () => {
    const sim = createSim({ duration: 0.8, hz: 60 });
    sim.addFloor(0);
    sim.addBody("comp", {
      shape: {
        kind: "compound",
        parts: [
          { shape: { kind: "roundBox", size: [0.4, 0.2, 0.4], radius: 0.03 }, pos: [0, 0, 0] },
          { shape: { kind: "sphere", radius: 0.12 }, pos: [0, 0.2, 0] },
        ],
      },
      pos: [0, 1.2, 0],
    });
    sim.addBody("hull", {
      shape: {
        kind: "hull",
        points: [-0.2, -0.2, -0.2, 0.2, -0.2, -0.2, 0, -0.2, 0.25, 0, 0.3, 0],
      },
      pos: [1, 1.2, 0],
    });
    const track = await bakeSim(sim);
    const dir = mkdtempSync(join(tmpdir(), "film-physics-"));
    try {
      const outPath = join(dir, "track.json");
      await writeTrack(outPath, track);
      const loaded = await readTrack(outPath);
      expect(loaded).toEqual(track);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("breaks joint when anchor separation exceeds breakDistance", async () => {
    const sim = createSim({ duration: 1.2, hz: 60 });
    sim.addStatic("ceiling", {
      shape: { kind: "box", size: [0.2, 0.2, 0.2] },
      pos: [0, 3, 0],
      collisionGroup: 4,
      collisionMask: 0,
    });
    sim.addBody("weight", {
      shape: { kind: "sphere", radius: 0.2 },
      pos: [0, 2.2, 0],
      material: "metal",
      mass: 40,
    });
    sim.addJoint("tether", {
      type: "spring",
      bodyA: "ceiling",
      bodyB: "weight",
      restLength: 0.8,
      stiffness: 80,
      damping: 2,
      breakDistance: 1.15,
    });
    const track = await bakeSim(sim);
    const breakEv = track.events.find((e) => e.kind === "break" && e.tag === "tether");
    expect(breakEv).toBeDefined();
    const player = createPhysicsTrack(track);
    expect(player.sample("weight", 1.1).pos[1]).toBeLessThan(0.5);
  });

  test("activates spawnAt on exact frame with axis locks and emits zero resting-stack contact spam", async () => {
    const spawnSim = createSim({ duration: 0.8, hz: 60 });
    spawnSim.addBody("late", {
      shape: { kind: "box", size: [0.3, 0.3, 0.3] },
      pos: [0, 2, 0],
      linvel: [5, -1, 0],
      lockTranslation: [true, false, false],
      spawnAt: 0.25,
    });
    const spawnTrack = await bakeSim(spawnSim);
    const spawnEv = spawnTrack.events.find((e) => e.kind === "spawn" && e.body === "late");
    expect(spawnEv?.t).toBeCloseTo(0.25, 4);
    const player = createPhysicsTrack(spawnTrack);
    expect(player.sample("late", 0.23).visible).toBe(false);
    const atSpawn = player.sample("late", 0.25);
    expect(atSpawn.visible).toBe(true);
    expect(atSpawn.pos[1]).toBeCloseTo(2, 4);
    expect(player.sample("late", 0.6).pos[0]).toBeCloseTo(0, 4);

    const stackSim = createSim({ duration: 1.5, hz: 60, substeps: 1, minImpactSpeed: 0.4 });
    stackSim.addFloor(0);
    for (let i = 0; i < 4; i++) {
      stackSim.addBody(`box_${i}`, {
        shape: { kind: "box", size: [0.5, 0.5, 0.5] },
        pos: [0, 0.25 + i * 0.5, 0],
        material: "concrete",
      });
    }
    const stackTrack = await bakeSim(stackSim);
    const lateSpam = stackTrack.events.filter((e) => e.kind === "contact" && e.t > 0.3);
    expect(lateSpam.length).toBe(0);
  });

  test("a failure inside Rapier's step is reported as that, not as the clean-up it breaks", async () => {
    const sim = createSim({ duration: 0.5, hz: 60 });
    sim.addFloor(0);
    sim.at(0.1, (ctx) => {
      ctx.world.step = () => {
        throw new Error("unreachable");
      };
    });
    await expect(bakeSim(sim)).rejects.toThrow(/Rapier itself failed in its step at 0\.1/);
  });
});
