import { describe, expect, test } from "bun:test";

import type * as THREE from "three";

import { play, rate } from "./foot-rig";
import { stand } from "./leg-rig";

const FLOOR = 0.02;

const stop = (gait: "run" | "dash", low: string, distance: number, arrives: number, seed: number) => {
  const cues = [stand(0, "narrow"), stand(0.5, gait), stand(arrives, low, distance)];
  const frames = play(cues, arrives + 0.6, { seed }).slice(Math.round((arrives - 1.2) * rate));
  const last = frames.at(-1)!.toes;
  const perFrame = (value: (toe: THREE.Vector3, before: THREE.Vector3, earlier: THREE.Vector3) => number) =>
    Math.max(
      ...frames.slice(2).flatMap(({ toes }, i) =>
        toes.map((toe, k) => value(toe, frames[i + 1]!.toes[k]!, frames[i]!.toes[k]!)),
      ),
    );
  let air = 0;
  return {
    sweepsFloor: perFrame((toe, { x, z }) => (toe.y < FLOOR ? Math.hypot(toe.x - x, toe.z - z) * rate : 0)),
    jumpsUp: perFrame((toe, before) => toe.y - before.y),
    jerks: perFrame((toe, before, earlier) => toe.clone().add(earlier).addScaledVector(before, -2).length()),
    stepsPast: Math.max(...frames.flatMap(({ toes }) => toes.map((toe, k) => toe.z - last[k]!.z))),
    hangs: Math.max(...frames.map(({ toes }) => (air = toes.every(({ y }) => y > 0.04) ? air + 1 : 0))) / rate,
  };
};

describe("a run that stops", () => {
  test("shortens its last strides, so no foot lands ahead of its place and slides back", () => {
    expect(stop("dash", "sit", 8, 3.5, 3).stepsPast).toBeLessThan(0.02);
    expect(stop("dash", "crouch", 3, 1.94, 1).sweepsFloor).toBeLessThan(0.3);
  });

  test("steps straight onto its spot when it ends in a crouch", () => {
    expect(stop("run", "crouch", 6, 3.73, 2).stepsPast).toBeLessThan(0.012);
  });

  test("lifts the swinging foot clear of the floor while the body sinks", () => {
    expect(stop("dash", "kneel", 5, 2.56, 2).sweepsFloor).toBeLessThan(2.6);
  });

  test("lets a foot in full swing coast into its closing step", () => {
    expect(stop("run", "sit", 1.6, 1.73, 1).jerks).toBeLessThan(0.05);
  });

  test("does not hang in the air to land on the foot the low pose has in front", () => {
    expect(stop("run", "kneel", 1.6, 1.73, 2).hangs).toBeLessThan(0.1);
  });

  test("never throws the landing foot up when the body sinks onto it", () => {
    expect(stop("run", "kneel", 1.6, 1.73, 2).jumpsUp).toBeLessThan(0.026);
  });
});
