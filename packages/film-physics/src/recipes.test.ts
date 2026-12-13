import { describe, expect, test } from "bun:test";

import { createPhysicsTrack } from "./play.ts";
import {
  bakeBuoyancy,
  bakeDoorKick,
  bakeDrop,
  bakePendulum,
  bakeScatter,
  bakeTopple,
  bakeVehicle,
} from "./recipes.ts";

describe("film-physics recipes", () => {
  test("bakeDoorKick hinged mode breaks latch, hits wall_stop, and spawns splinters", async () => {
    const track = await bakeDoorKick({
      mode: "hinged",
      duration: 2.2,
      kickAt: 0.15,
      kickImpulse: [0, 0, 65],
      wallRestitution: 0.35,
      hingeDamping: 1.4,
      splinters: { count: 10 },
      clutter: [{ name: "shoebox", pos: [0.2, 0.16, 0.55], size: [0.25, 0.32, 0.2] }],
    });

    const breakEv = track.events.find((e) => e.kind === "break");
    expect(breakEv).toBeDefined();
    expect(breakEv!.body).toBe("door");
    expect(breakEv!.other).toBe("latch_post");
    expect(breakEv!.speed).toBeGreaterThan(0);
    expect(breakEv!.impulse).toBeGreaterThan(0);
    expect(track.events.some((e) => e.kind === "stop")).toBe(true);
    expect(track.events.some((e) => e.kind === "contact" && e.body === "door" && e.other === "wall_stop")).toBe(true);

    const player = createPhysicsTrack(track);
    expect(player.groups.splinters?.length).toBe(10);
    expect(player.sample("splinter_0", 0.05).visible).toBe(false);
    expect(player.sample("splinter_0", 0.35).visible).toBe(true);

    const doorClosed = player.sample("door", 0.05);
    const doorOpen = player.sample("door", 0.9);
    expect(doorOpen.pos[2]).toBeGreaterThan(doorClosed.pos[2] + 0.15);
    let maxAngle = 0;
    for (let t = 0.15; t <= 1.2; t += 1 / 60) {
      const q = player.sample("door", t).quat;
      const angle = 2 * Math.atan2(Math.abs(q[1]), Math.abs(q[3]));
      if (angle > maxAngle) maxAngle = angle;
    }
    const qEnd = player.sample("door", 2.0).quat;
    const endAngle = 2 * Math.atan2(Math.abs(qEnd[1]), Math.abs(qEnd[3]));
    expect(maxAngle).toBeGreaterThan(endAngle + 0.08);
    expect(player.sample("shoebox", 1.5).pos[2]).toBeGreaterThan(0.6);
  });

  test("bakeDoorKick breakOff mode kicks door flat onto floor", async () => {
    const track = await bakeDoorKick({
      mode: "breakOff",
      hingeSide: "bottom",
      duration: 2.0,
      kickAt: 0.15,
      kickImpulse: [0, 0, 55],
      splinters: { count: 6 },
    });

    expect(track.events.some((e) => e.kind === "break")).toBe(true);
    expect(track.events.some((e) => e.kind === "contact" && e.body === "door")).toBe(true);

    const player = createPhysicsTrack(track);
    const closed = player.sample("door", 0.05);
    const flat = player.sample("door", 1.8);
    expect(flat.pos[1]).toBeLessThan(closed.pos[1] * 0.4);
  });

  test("bakeScatter bursts deterministic debris inside framing bounds", async () => {
    const opts = {
      mode: "blast" as const,
      count: 16,
      duration: 1.8,
      seed: 9,
      selfCollide: false,
      bounds: { minX: -2, maxX: 2, minZ: -2, maxZ: 2 },
    };
    const t1 = await bakeScatter(opts);
    const t2 = await bakeScatter(opts);
    expect(JSON.stringify(t1)).toBe(JSON.stringify(t2));

    const player = createPhysicsTrack(t1);
    expect(player.groups.debris?.length).toBe(16);
    const settled = player.sample("debris_0", 1.7);
    expect(settled.pos[0]).toBeGreaterThanOrEqual(-2.2);
    expect(settled.pos[0]).toBeLessThanOrEqual(2.2);
    expect(settled.pos[2]).toBeGreaterThanOrEqual(-2.2);
    expect(settled.pos[2]).toBeLessThanOrEqual(2.2);
  });

  test("bakeDrop drops multiple props onto floor and obstacles", async () => {
    const track = await bakeDrop({
      duration: 2.0,
      obstacles: [{ name: "table", shape: { kind: "box", size: [1.4, 0.2, 1.4] }, pos: [0, 0.7, 0] }],
      props: [
        { name: "bookA", size: [0.3, 0.06, 0.22], pos: [0, 1.8, 0], material: "paper" },
        { name: "bookB", size: [0.3, 0.06, 0.22], pos: [1.5, 1.8, 0], releaseAt: 0.25, material: "paper" },
      ],
    });
    const player = createPhysicsTrack(track);
    expect(player.sample("bookA", 1.8).pos[1]).toBeGreaterThan(0.75);
    expect(player.sample("bookB", 0.1).visible).toBe(false);
    expect(player.sample("bookB", 1.8).pos[1]).toBeLessThan(0.15);
  });

  test("bakeTopple stays asleep before triggerAt and knocks domino chain", async () => {
    const track = await bakeTopple({
      duration: 2.5,
      count: 4,
      spacing: 0.55,
      triggerAt: 0.3,
      impulse: [0, 0, 14],
    });
    const player = createPhysicsTrack(track);
    expect(player.sample("item_0", 0.25).pos[2]).toBeCloseTo(0, 4);
    expect(player.sample("item_3", 2.2).pos[1]).toBeLessThan(0.4);
  });

  test("bakePendulum swings under pokes and stays tethered to pivot", async () => {
    const pivot: [number, number, number] = [0, 2.5, 0];
    const length = 1.1;
    const track = await bakePendulum({
      duration: 2.5,
      pivot,
      length,
      pokes: [{ t: 0.2, impulse: [8, 0, 0] }],
    });
    const player = createPhysicsTrack(track);
    expect(track.events.some((e) => e.tag === "poke")).toBe(true);
    const swung = player.sample("pendulum", 0.55);
    const dist = Math.hypot(
      swung.pos[0] - pivot[0],
      swung.pos[1] - pivot[1],
      swung.pos[2] - pivot[2],
    );
    expect(dist).toBeCloseTo(length, 1);
    expect(Math.abs(swung.pos[0])).toBeGreaterThan(0.15);
  });

  test("bakeBuoyancy emits water_entry and floats body near waterLevel", async () => {
    const track = await bakeBuoyancy({
      duration: 3.0,
      pos: [0, 1.5, 0],
      waterLevel: (x, z, t) => 0.05 * Math.sin(x + z + t * 2),
      tether: { anchor: [0, 0, 0], maxDistance: 1.5 },
    });
    const entry = track.events.find((e) => e.kind === "water_entry");
    expect(entry).toBeDefined();
    expect(entry!.speed).toBeGreaterThan(2);

    const player = createPhysicsTrack(track);
    const settled = player.sample("floater", 2.8);
    expect(settled.pos[1]).toBeGreaterThan(-0.3);
    expect(settled.pos[1]).toBeLessThan(0.5);

    const metalTrack = await bakeBuoyancy({
      duration: 1.5,
      pos: [0, 0.5, 0],
      material: "metal",
      waterLevel: 0,
    });
    const metalPlayer = createPhysicsTrack(metalTrack);
    expect(metalPlayer.sample("floater", 1.4).pos[1]).toBeLessThan(-0.5);
  });

  test("bakeVehicle drives over speed bump and handles tire blowout", async () => {
    const track = await bakeVehicle({
      duration: 2.4,
      engineForce: 3200,
      heightFn: (x, z) => (z > 4 && z < 5.5 ? 0.28 * Math.sin(((z - 4) / 1.5) * Math.PI) : 0),
      terrainSize: [40, 60],
      terrainGrid: [61, 17],
      blowout: { at: 1.6, wheel: "fl", flatRadius: 0.18 },
    });
    const player = createPhysicsTrack(track);
    expect(player.bodyNames).toContain("chassis");
    expect(player.bodyNames).toContain("wheel_fl");
    expect(player.bodyNames).toContain("wheel_rr");
    expect(player.sample("chassis", 2.2).pos[2]).toBeGreaterThan(2.5);
    expect(track.events.some((e) => e.tag === "blowout")).toBe(true);
  });
});
