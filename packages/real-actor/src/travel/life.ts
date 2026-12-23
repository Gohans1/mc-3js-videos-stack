import { lidShut } from "film-kit/blinks";
import { hash } from "film-kit/hash";
import * as THREE from "three";

import type { BodyState } from "./bodies";

const eased = (x: number) => THREE.MathUtils.smoothstep(x, 0, 1);

function flick(t: number, seed: number, every: number, seconds: number): number {
  const slot = Math.floor(t / every);
  const u = (t / every - slot - 0.8 * hash(slot, seed)) * every;
  return u > 0 && u < seconds ? Math.sin((Math.PI * u) / seconds) : 0;
}

function glance(t: number, seed: number, every: number): number {
  const slot = Math.floor(t / every);
  const to = (n: number) => (hash(n, seed) < 0.45 ? 0 : (hash(n, seed + 1) - 0.5) * 1.1);
  return THREE.MathUtils.lerp(to(slot - 1), to(slot), eased(((t / every - slot) * every) / 0.7));
}

export function livenUp(s: BodyState, t: number, seed: number, nibbles: boolean): void {
  const offset = hash(seed, 1) * 23;
  const u = t + offset;
  s.idle = offset + t * (0.9 + 0.2 * hash(seed, 2));
  s.phase += hash(seed, 14);
  s.earL = Math.max(s.perk, flick(u, seed + 3, 2.7, 0.3));
  s.earR = Math.max(s.perk, flick(u, seed + 4, 3.3, 0.3));
  s.tail = 0.35 * flick(u, seed + 5, 3.9, 0.5) * (hash(Math.floor(u / 3.9), seed + 6) < 0.5 ? -1 : 1) + 0.05 * Math.sin(u * 1.3);
  s.tailUp = 0.12 * flick(u, seed + 7, 5.3, 0.6);
  s.neckSide += s.quiet * glance(u, seed + 8, 3.6 + 1.5 * hash(seed, 9));
  s.neckDown += s.quiet * 0.25 * glance(u, seed + 10, 4.7);
  s.blink = lidShut(u % (3 + 2 * hash(seed, 11)));
  if (nibbles) s.neckDown += s.graze * 0.12 * Math.sin(u * 2.3) * (0.6 + 0.4 * Math.sin(u * 0.7));
}

export function weightShift(t: number, seed: number): readonly [side: number, ahead: number] {
  const a = t * ((Math.PI * 2) / (7 + 3 * hash(seed, 12))) + hash(seed, 13) * 6;
  return [Math.sin(a), 0.5 * Math.sin(a * 0.61 + 2)];
}
