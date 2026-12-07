import { expect, test } from "bun:test";

import { balance } from "../src/balance";
import { EYE, gaze } from "../src/gaze";
import { idle } from "../src/idle";
import { JOLT, startle } from "../src/startle";
import { steer } from "../src/steer";

const j = (p: Record<string, unknown>, k: string, c = 0) =>
  ((p[k] as number[] | undefined) ?? [0, 0, 0])[c];

test("startle: blink > head > arms > trunk > knees order; repeats fade body, not blink", () => {
  const jolt = startle([
    { t: 1, k: 1 },
    { t: 10, k: 1 },
  ]);
  const first = (f: (t: number) => number) => {
    for (let t = 1; t < 2; t += 0.002) if (f(t) > 0.05) return t;
    return 9;
  };
  const blink = first((t) => jolt(t).blink),
    head = first((t) => j(jolt(t).pose, "head") / JOLT.head[0]),
    arms = first((t) => j(jolt(t).pose, "laR") / JOLT.laR[0]),
    trunk = first((t) => j(jolt(t).pose, "chest") / JOLT.chest[0]),
    knees = first((t) => -(jolt(t).pose.root!.y ?? 0) / JOLT.sink);
  expect(blink).toBeLessThan(head);
  expect(head).toBeLessThan(arms);
  expect(arms).toBeLessThan(trunk);
  expect(trunk).toBeLessThan(knees);
  const peak = (t0: number, k: string) => {
    let m = 0;
    for (let t = t0; t < t0 + 1; t += 0.005) m = Math.max(m, j(jolt(t).pose, k));
    return m;
  };
  expect(peak(10, "chest") / peak(1, "chest")).toBeCloseTo(0.55, 1);
  let b = 0;
  for (let t = 10; t < 10.5; t += 0.005) b = Math.max(b, jolt(t).blink);
  expect(b).toBe(1);
});

test("idle gasps: sharp breath in, held, relief exhale below rest, then back to breathing", () => {
  const life = idle(() => ({}), 30, { sway: 0, settle: 0, gasps: [{ t: 10, k: 1 }] });
  expect(life.gasp(10.2)).toBe("in");
  expect(life.gasp(11.5)).toBe("held");
  expect(Math.abs(life.lungs(12.5) - life.lungs(10.5))).toBeLessThan(0.08);
  expect(life.gasp(13.5)).toBe("relief");
  let low = 9;
  for (let t = 13; t < 16; t += 1 / 60) low = Math.min(low, life.lungs(t));
  expect(low).toBeLessThan(-0.25);
  expect(life.gasp(16.5)).toBe(null);
  expect(life.effort(16.5)).toBeGreaterThan(0.25);
});

test("gaze pursuit & think: pursuit lags then glides; think averts mostly up/down", () => {
  const yawAt = (x: number) => (x < 1 ? 0 : x < 3 ? 20 * (x - 1) : 40);
  const eyes = gaze([], 6, { pursuit: [[1, 3]] });
  const aim = (f: number, off: [number, number], mode?: string): [number, number] =>
    mode === "pursue" ? [yawAt(f), 0] : [yawAt(f + 0.06) + off[0] / 3, off[1] / 3];
  const yaw = (t: number) => eyes(t, aim).look[0] * EYE.yaw;
  expect(eyes(2, aim).pursuing).toBe(true);
  expect(Math.abs(yaw(1.1) - yaw(1.0))).toBeLessThan(1);
  expect(yawAt(2) - yaw(2)).toBeGreaterThan(1);

  const modes = new Map<number, [number, number]>();
  const thinkEyes = gaze([], 40, { think: (t) => (t > 5 && t < 35 ? 1 : 0) });
  const thinkAim = (f: number, off: [number, number], mode?: string): [number, number] => {
    if (mode === "avert") modes.set(f, off);
    return off;
  };
  for (let t = 5.5; t < 35; t += 0.1) thinkEyes(t, thinkAim);
  const away = [...modes.values()].filter(([a, b]) => a !== 0 || b !== 0);
  expect(away.length / modes.size).toBeGreaterThan(0.65);
  expect(away.filter(([, b]) => b > 8).length / away.length).toBeGreaterThan(0.25);
});

test("steer & balance: looks ahead into bends, counters carry mass only while standing", () => {
  const path = (t: number) =>
    t < 3
      ? { x: 1.3 * t, z: 0, speed: 1.3 }
      : { x: 3.9 + 1.3 * Math.sin(t - 3), z: 1.3 * (1 - Math.cos(t - 3)), speed: 1.3 };
  const look = steer(path);
  const a = look(1)!;
  expect(a.at[0] - 1.3).toBeCloseTo(1.95, 2);
  expect((Math.atan2(1.5 - a.at[1], 1.95) * 180) / Math.PI).toBeCloseTo(20, 0);
  expect(look(2.7)!.at[2]).toBeGreaterThan(0.1);
  expect(steer(() => ({ x: 0, z: 0, speed: 0 }))(1)).toBe(null);

  const bal = balance((t) => (t < 1 ? [0, 0] : [0, 0.05]), 4);
  expect(bal(1.05).root!.z).toBeGreaterThan(-0.03);
  expect(bal(3).root!.z).toBeCloseTo(-0.05 / 0.678, 3);
  expect(balance(() => [0, 0.05], 2, { standing: () => 0 })(1.5).root!.z).toBeCloseTo(0, 5);
});
