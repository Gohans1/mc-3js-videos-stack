import { expect, test } from "bun:test";

import { idle } from "../src/idle";
import { posture } from "../src/posture";
import { SIGH, sighLength, sighLungs, sighTimes } from "../src/sigh";
import { contacts, STEP, stepSounds } from "../src/steps";
import { TOUCH, touches } from "../src/touch";
import { YAWN, yawnPose, yawns, yawnTimes } from "../src/yawn";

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
