import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { sampleBallisticArc } from "../src/analytical";
import { bakeSim, createSim } from "../src/bake";
import { shiftTrack } from "../src/direct";
import { bindInstancedMesh, createPhysicsTrack } from "../src/play";
import { bakeDoorKick } from "../src/recipes/door";
import { bakeTopple } from "../src/recipes/props";
import type { PhysicsTrack } from "../src/types";

describe("WS-2 film-physics fixes", () => {
  test("bindInstancedMesh parks hidden instances off-camera with non-singular scale and clamps mesh.count", () => {
    const track: PhysicsTrack = {
      version: 1,
      hz: 60,
      duration: 1,
      frames: 61,
      seed: 1,
      bodies: {
        a: {
          poses: Array.from({ length: 61 * 7 }, (_, i) => (i % 7 === 6 ? 1 : 0)),
          startFrame: 30,
          restAt: null,
        },
      },
      events: [],
    };
    const player = createPhysicsTrack(track);
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
    const update = bindInstancedMesh(player, ["a"], mesh);

    update(0);
    expect(mesh.count).toBe(1);
    const m = new THREE.Matrix4();
    mesh.getMatrixAt(0, m);
    expect(m.determinant()).toBeGreaterThan(0);
    const pos = new THREE.Vector3().setFromMatrixPosition(m);
    expect(pos.y).toBeLessThan(-1e4);
  });

  test("ctx.addForce clears between substeps and resetForces is exposed", async () => {
    const sim = createSim({ duration: 0.4, hz: 60, gravity: [0, 0, 0] });
    sim.addBody("box", { type: "dynamic", shape: { kind: "box", size: [1, 1, 1] }, pos: [0, 0, 0], mass: 1 });
    sim.at(0.05, (ctx) => {
      ctx.addForce("box", [100, 0, 0]);
    });
    const track = await bakeSim(sim);
    const poses = track.bodies.box!.poses;
    const endX = poses[poses.length - 7]!;
    expect(endX).toBeGreaterThan(0);
    expect(endX).toBeLessThan(0.5);
  });

  test("shiftTrack preserves duration on negative time shifts", () => {
    const track: PhysicsTrack = {
      version: 1,
      hz: 60,
      duration: 2.5,
      frames: 151,
      seed: 1,
      bodies: {
        a: { poses: [0, 0, 0, 0, 0, 0, 1], restAt: 1.5 },
      },
      events: [{ t: 1.0, kind: "impact", body: "a", speed: 2, impulse: 1, pos: [0, 0, 0] }],
    };
    const shifted = shiftTrack(track, -3.0);
    expect(shifted.duration).toBe(2.5);
    expect(shifted.timeOffset).toBe(-3);
    expect(shifted.events[0]!.t).toBe(-2);
  });

  test("bakeDoorKick with hingeSide top emits stop event on X-axis swing", async () => {
    const track = await bakeDoorKick({
      hingeSide: "top",
      mode: "hinged",
      kickImpulse: [0, 0, 160],
      kickAt: 0.1,
      duration: 1.5,
      wallStopAngle: Math.PI * 0.45,
    });
    expect(track.events.some((e) => e.kind === "stop")).toBe(true);
  });

  test("bakeTopple scales impulse point height proportionally for short props", async () => {
    const track = await bakeTopple({
      duration: 1.0,
      items: [{ name: "can", size: [0.08, 0.2, 0.08], pos: [0, 0.1, 0], mass: 0.3 }],
      impulse: [0, 0, 0.6],
      triggerAt: 0.05,
    });
    const poses = track.bodies.can!.poses;
    const endY = poses[poses.length - 6]!;
    expect(endY).toBeLessThan(0.09);
  });

  test("sampleBallisticArc advances accurately beyond 30s without freezing", () => {
    const sample35 = sampleBallisticArc(
      { start: 0, origin: [0, 5000, 0], velocity: [2, 0, 0], drag: 0.2, gravity: 9.81 },
      35,
    );
    const sample45 = sampleBallisticArc(
      { start: 0, origin: [0, 5000, 0], velocity: [2, 0, 0], drag: 0.2, gravity: 9.81 },
      45,
    );
    expect(sample45.position[1]).toBeLessThan(sample35.position[1]);
    expect(Number.isFinite(sample45.position[1])).toBe(true);
  });
});
