import { expect, test } from "bun:test";

import { idle } from "../src/idle";
import { fly, jumpArc, MC, mcBody, TPS } from "../src/mcmotion";
import { posture } from "../src/posture";
import { SIGH, sighLength, sighLungs, sighTimes } from "../src/sigh";
import { contacts, STEP, stepSounds } from "../src/steps";
import { TOUCH, touches } from "../src/touch";
import { YAWN, yawnPose, yawns, yawnTimes } from "../src/yawn";

test("mcmotion: jump arc, knockback slide, death tip/removal, arrow stick & item bounce", () => {
  const j = jumpArc();
  expect(j.height).toBeCloseTo(1.2522, 3);
  expect(j.ticks).toBe(12);

  const b = mcBody([0, 0, 0], [{ t: 1, from: [0, -1] }], { end: 5 });
  expect(b(1 + 9 / TPS).red).toBe(true);
  expect(b(1 + 11 / TPS).red).toBe(false);
  expect(b(4).p[2]).toBeGreaterThan(2);
  expect(b(4).p[2]).toBeLessThan(4);

  const sideHit = mcBody(
    [0, 0, 0],
    [
      { t: 0.5, from: [0, -1] as [number, number] },
      { t: 3, from: [-1, 0] as [number, number] },
    ],
    { end: 6 },
  );
  expect(sideHit(5.5).p[0]).toBeGreaterThan(1.5);

  const dead = mcBody([0, 0, 0], [{ t: 1, die: true }], { end: 3 });
  expect(dead(1 + 6 / TPS).roll).toBeGreaterThan(0);
  expect(dead(1 + 19 / TPS).gone).toBe(false);
  expect(dead(1 + MC.death / TPS).gone).toBe(true);

  const a = fly("arrow", [0, 1.5, 0], [0.9, 0.2, 0], { ground: 0 });
  const land = a.landings[0].t;
  expect(a(land + 1).p).toEqual(a(land + 3).p);
  const it = fly("item", [0, 1, 0], [0.05, 0.2, 0], { ground: 0 });
  expect(it(30).p[1]).toBeCloseTo(0, 6);
  expect(it(30).p[0]).toBeCloseTo(it(40).p[0], 6);
});

test("steps: detects sole heel strikes, avoids consecutive repeat variants, layers carpet", () => {
  const sole = (phase: number) => (t: number) => {
    const n = Math.floor((t + phase) / 0.8),
      u = Math.min(1, ((t + phase) % 0.8) / 0.3);
    return [1.2 * (n + u * u * (3 - 2 * u)), u < 1 ? 0.08 * Math.sin(Math.PI * u) : 0, 0] as [
      number,
      number,
      number,
    ];
  };
  const s = contacts({ L: sole(0), R: sole(0.4) }, 8, { ground: 0 });
  expect(s.length).toBeGreaterThan(15);
  const sounds = stepSounds(s, () => "stone");
  for (let i = 1; i < sounds.length; i++) expect(sounds[i].variant).not.toBe(sounds[i - 1].variant);
  const carpet = stepSounds(s.slice(0, 1), (_x, y) => (y > -0.5 ? "white_carpet" : "stone"));
  expect(carpet.length).toBe(2);
  expect(carpet[1].volume).toBeCloseTo(STEP.volume * STEP.layered.volume, 6);
});

test("yawn, sigh & idle breath priority: gasp > yawn > sigh", () => {
  const y = yawns([{ t: 2 }]);
  const acme = y(2 + YAWN.inhale + YAWN.acme * 0.6)!;
  expect(acme.phase).toBe("acme");
  expect(acme.lids).toBeGreaterThan(0.95);
  expect(yawnPose(acme).head![0]).toBeLessThan(-0.9 * YAWN.neck);
  expect(yawns([{ t: 2 }], { gasps: [{ t: 4 }] })(3)).toBeNull();
  expect(yawnTimes(600, () => 0).length).toBe(0);
  expect(yawnTimes(600, () => 1).length).toBeGreaterThan(4);

  const top = sighLungs(SIGH.first + SIGH.second + SIGH.hold / 2, 0);
  expect(top).toBeGreaterThanOrEqual(2);
  expect(sighLungs(SIGH.first + SIGH.second + SIGH.hold + SIGH.out, 0)).toBeCloseTo(SIGH.low, 6);
  expect(sighLungs(sighLength(), 0)).toBeCloseTo(0, 6);
  expect(sighTimes(3600 * 2, () => SIGH.rate.rest).length / 2).toBeGreaterThan(6);

  const life = idle(() => ({}), 40, {
    gasps: [{ t: 2 }],
    sighs: [{ t: 2.5 }, { t: 11 }, { t: 25 }],
    yawns: yawns([{ t: 10 }]),
  });
  expect(life.windows.map((w) => w.kind)).toEqual(["gasp", "yawn", "sigh"]);
  expect(life.breath(26)).toBe("sigh");
});

test("posture & touch: sad hangs head vs joy lifts it; touches wait for free hand", () => {
  const p = posture([
    { t: 0, mood: "neutral" },
    { t: 5, mood: "sad" },
    { t: 20, mood: "happy" },
  ]);
  expect(p(4).head).toBeUndefined();
  expect(p(15).head![0]).toBeGreaterThan(0);
  expect(p(30).head![0]).toBeLessThan(0);

  const T = touches(1200, { free: (t) => !(t >= 100 && t < 300) });
  expect(T.list.some((x) => x.t < 300 && x.end > 100)).toBe(false);
  expect(T.list.filter((x) => x.t >= 300 && x.t < 301).length).toBe(0);
  const k = touches(30, { keys: [{ t: 5, spot: "chin", side: "L", hold: 2 }], rate: () => 0 });
  expect(k(5 + TOUCH.reach + 1)!.w).toBe(1);
  expect(k(5 + TOUCH.reach + 2 + TOUCH.back + 0.01)).toBeNull();
});
