import { describe, expect, test } from "bun:test";

import {
  CREATIVE_FLIGHT,
  CREATIVE_WALK,
  createCreativePlayer,
  type GroundProbe,
} from "../src/flight.ts";

const flat: GroundProbe = () => 0;

const spawn = (ground: GroundProbe = flat, mode: "creative" | "spectator" = "creative") => {
  const player = createCreativePlayer(mode);
  const eye = { x: 0, y: ground(0, 0, Infinity) + CREATIVE_WALK.eyeHeight, z: 0 };
  let peak = eye.y;
  const run = (seconds: number, fps = 60) => {
    const start = { ...eye };
    for (let i = 0; i < Math.round(seconds * fps); i++) {
      const d = player.step(1 / fps, eye, 0, 1, ground);
      if (!d) continue;
      eye.x += d[0];
      eye.y += d[1];
      eye.z += d[2];
      peak = Math.max(peak, eye.y);
    }
    return [eye.x - start.x, eye.y - start.y, eye.z - start.z];
  };
  return { player, eye, run, peak: () => peak };
};

describe("Minecraft creative player", () => {
  test("walks, sprints and sneaks at the wiki speeds on the ground", () => {
    const walker = spawn();
    walker.player.press("KeyW", 0);
    walker.run(2);
    expect(walker.run(1)[2]).toBeCloseTo(CREATIVE_WALK.walk, 1);
    expect(walker.eye.y).toBeCloseTo(CREATIVE_WALK.eyeHeight, 6);

    const sprinter = spawn();
    sprinter.player.press("KeyW", 0);
    sprinter.player.release("KeyW");
    sprinter.player.press("KeyW", 0.2);
    sprinter.run(2);
    expect(sprinter.run(1)[2]).toBeCloseTo(CREATIVE_WALK.walk * CREATIVE_WALK.sprint, 1);

    const sneaker = spawn();
    sneaker.player.press("ShiftLeft", 0);
    sneaker.player.press("KeyW", 0);
    sneaker.run(2);
    expect(sneaker.run(1)[2]).toBeCloseTo(CREATIVE_WALK.walk * CREATIVE_WALK.sneak, 1);
    expect(sneaker.eye.y).toBeCloseTo(CREATIVE_WALK.sneakEyeHeight, 3);
  });

  test("Space jumps the wiki jump height and lands back on the ground", () => {
    const jumper = spawn();
    jumper.player.press("Space", 0);
    jumper.run(0.1);
    jumper.player.release("Space");
    jumper.run(2);
    expect(jumper.peak() - CREATIVE_WALK.eyeHeight).toBeCloseTo(CREATIVE_WALK.jumpHeight, 2);
    expect(jumper.eye.y).toBeCloseTo(CREATIVE_WALK.eyeHeight, 6);
    expect(jumper.player.flying()).toBe(false);
  });

  test("double-tapped Space starts flying and double-tapped again drops back down", () => {
    const flyer = spawn();
    flyer.player.press("Space", 0);
    flyer.player.release("Space");
    flyer.player.press("Space", 0.2);
    expect(flyer.player.flying()).toBe(true);
    flyer.run(2);
    expect(flyer.run(1)[1]).toBeCloseTo(CREATIVE_FLIGHT.vertical, 1);

    flyer.player.release("Space");
    flyer.run(1);
    const hovering = flyer.eye.y;
    expect(flyer.run(1)[1]).toBeCloseTo(0, 6);
    expect(hovering).toBeGreaterThan(10);

    flyer.player.press("Space", 5);
    flyer.player.release("Space");
    flyer.player.press("Space", 5.2);
    flyer.player.release("Space");
    expect(flyer.player.flying()).toBe(false);
    flyer.run(5);
    expect(flyer.eye.y).toBeCloseTo(CREATIVE_WALK.eyeHeight, 6);
  });

  test("flying down onto the ground ends the flight", () => {
    const flyer = spawn();
    flyer.player.setFlying(true);
    flyer.eye.y = 6;
    flyer.player.press("ShiftLeft", 0);
    flyer.run(2);
    expect(flyer.player.flying()).toBe(false);
    expect(flyer.eye.y).toBeCloseTo(CREATIVE_WALK.sneakEyeHeight, 3);
  });

  test("flying up past a low ledge lifts over it without landing", () => {
    const ledge: GroundProbe = (_x, _z, fromY) => (fromY >= 1 ? 1 : 0);
    const flyer = spawn(ledge);
    flyer.player.setFlying(true);
    flyer.eye.y = 0.7 + CREATIVE_WALK.eyeHeight;
    flyer.player.press("Space", 0);
    flyer.run(0.5);
    expect(flyer.player.flying()).toBe(true);
    expect(flyer.eye.y).toBeGreaterThan(1 + CREATIVE_WALK.eyeHeight + 2);
  });

  test("steps up low ledges and falls off high ones", () => {
    const step: GroundProbe = (_x, z, fromY) => (z > 1 && fromY >= 0.5 ? 0.5 : 0);
    const climber = spawn(step);
    climber.player.press("KeyW", 0);
    climber.run(1);
    expect(climber.eye.y).toBeCloseTo(0.5 + CREATIVE_WALK.eyeHeight, 6);

    const cliff: GroundProbe = (_x, z) => (z < 1 ? 3 : 0);
    const faller = spawn(cliff);
    faller.player.press("KeyW", 0);
    faller.run(2);
    expect(faller.eye.y).toBeCloseTo(CREATIVE_WALK.eyeHeight, 6);
  });

  test("spectator flies through the ground and ignores double-tapped Space", () => {
    const ghost = spawn(flat, "spectator");
    expect(ghost.player.flying()).toBe(true);
    ghost.player.press("Space", 0);
    ghost.player.release("Space");
    ghost.player.press("Space", 0.2);
    ghost.player.release("Space");
    expect(ghost.player.flying()).toBe(true);
    ghost.player.press("ShiftLeft", 1);
    ghost.run(2);
    expect(ghost.eye.y).toBeLessThan(-5);
  });

  test("walking distance does not depend on the frame rate", () => {
    const at30 = spawn();
    const at144 = spawn();
    at30.player.press("KeyW", 0);
    at144.player.press("KeyW", 0);
    expect(at30.run(2, 30)[2]).toBeCloseTo(at144.run(2, 144)[2], 6);
  });
});
