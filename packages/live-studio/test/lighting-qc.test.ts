import { describe, expect, test } from "bun:test";

import {
  evaluateLightingSequence,
  evaluateLightingStill,
  LIGHTING_QC,
  measureLightingFrame,
  type LightingFrameMetrics,
} from "../checks/lighting-qc.ts";

function makeGradientFrame(
  w: number,
  h: number,
  lo: number,
  hi: number,
  paint?: (x: number, y: number) => [number, number, number] | null,
): Uint8Array {
  const buf = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = Math.round(lo + ((hi - lo) * y) / Math.max(1, h - 1));
    for (let x = 0; x < w; x++) {
      const custom = paint?.(x, y);
      const o = (y * w + x) * 4;
      buf[o] = custom ? custom[0] : v;
      buf[o + 1] = custom ? custom[1] : v;
      buf[o + 2] = custom ? custom[2] : v;
      buf[o + 3] = 255;
    }
  }
  return buf;
}

function makeTimedFrames(
  count: number,
  fps: number,
  build: (i: number, t: number) => Uint8Array,
  w = 36,
  h = 36,
): Array<{ t: number; metrics: LightingFrameMetrics }> {
  const out: Array<{ t: number; metrics: LightingFrameMetrics }> = [];
  for (let i = 0; i < count; i++) {
    const t = i / fps;
    out.push({ t, metrics: measureLightingFrame(build(i, t), w, h) });
  }
  return out;
}

describe("measureLightingFrame", () => {
  test("computes AgX high-tail bins, percentiles, and 3x3 hotspot region", () => {
    const w = 36;
    const h = 36;
    const rgba = makeGradientFrame(w, h, 40, 180, (x, y) =>
      x >= 12 && x < 24 && y < 12 ? [242, 242, 242] : null,
    );
    const m = measureLightingFrame(rgba, w, h);

    expect(m.aboveWhitePct).toBe(0);
    expect(m.above245Pct).toBe(0);
    expect(m.above235Pct).toBeCloseTo(100 / 9, 1);
    expect(m.above220Pct).toBeCloseTo(100 / 9, 1);
    expect(m.hotspot.row).toBe(0);
    expect(m.hotspot.col).toBe(1);
    expect(m.hotspot.label).toBe("top-center");
    expect(m.hotspot.above235Pct).toBeCloseTo(100, 1);
    expect(m.hotspot.rect).toEqual([1 / 3, 0, 1 / 3, 1 / 3]);
    expect(m.spreadIre).toBeGreaterThan(35);
  });
});

describe("evaluateLightingStill", () => {
  test("passes balanced daylight and moody night stills", () => {
    const daylight = measureLightingFrame(makeGradientFrame(36, 36, 40, 195), 36, 36);
    const dayRes = evaluateLightingStill(daylight, "day.jpg");
    expect(dayRes.status).toBe("pass");
    expect(dayRes.findings).toEqual([]);

    const night = measureLightingFrame(makeGradientFrame(36, 36, 6, 130), 36, 36);
    const nightRes = evaluateLightingStill(night, "night.jpg");
    expect(nightRes.status).toBe("pass");
    expect(nightRes.findings).toEqual([]);
  });

  test("fails AgX blown ceiling hotspot even when aboveWhitePct is zero", () => {
    const rgba = makeGradientFrame(36, 36, 50, 185, (x, y) =>
      x >= 12 && x < 24 && y < 12 ? [244, 244, 244] : null,
    );
    const res = evaluateLightingStill(measureLightingFrame(rgba, 36, 36), "doya.jpg");
    expect(res.status).toBe("fail");
    const glare = res.findings.find((f) => f.kind === "blown-highlights");
    expect(glare?.severity).toBe("fail");
    expect(glare?.region?.label).toBe("top-center");
    expect(glare?.message).toContain("top-center");
  });

  test("warns on milky wash and lifted night shadow floor", () => {
    const milky = makeGradientFrame(36, 36, 65, 200, (x, y) =>
      y < 2 ? [228, 228, 228] : null,
    );
    const milkyRes = evaluateLightingStill(measureLightingFrame(milky, 36, 36), "office.jpg");
    expect(milkyRes.status).toBe("warn");
    expect(milkyRes.findings.some((f) => f.kind === "blown-highlights")).toBe(true);

    const muddyNight = makeGradientFrame(36, 36, 38, 108);
    const nightRes = evaluateLightingStill(measureLightingFrame(muddyNight, 36, 36), "alley.jpg");
    expect(nightRes.status).toBe("warn");
    expect(nightRes.findings.some((f) => f.kind === "lifted-blacks")).toBe(true);
  });

  test("fails flat contrast and crushed shadows", () => {
    const flat = makeGradientFrame(36, 36, 110, 135);
    const flatRes = evaluateLightingStill(measureLightingFrame(flat, 36, 36), "flat.jpg");
    expect(flatRes.status).toBe("fail");
    expect(flatRes.findings.some((f) => f.kind === "flat-contrast")).toBe(true);

    const crushed = makeGradientFrame(36, 36, 0, 120, (_x, y) => (y < 14 ? [0, 0, 0] : null));
    const crushRes = evaluateLightingStill(measureLightingFrame(crushed, 36, 36), "dark.jpg");
    expect(crushRes.status).toBe("fail");
    expect(crushRes.findings.some((f) => f.kind === "crushed-blacks")).toBe(true);
  });
});

describe("evaluateLightingSequence", () => {
  test("ignores opening fade-in, explicit fade windows, and brief dips below duration threshold", () => {
    const fps = 10;
    const frames = makeTimedFrames(30, fps, (i, t) => {
      if (t < 0.35) return makeGradientFrame(36, 36, 0, 0);
      if (t >= 1.0 && t <= 1.2) return makeGradientFrame(36, 36, 110, 125);
      if (t >= 2.0 && t <= 2.5) return makeGradientFrame(36, 36, 0, 0);
      if (i === 15) {
        return makeGradientFrame(36, 36, 50, 180, (x, y) => (y < 6 ? [248, 248, 248] : null));
      }
      return makeGradientFrame(36, 36, 30, 190);
    });
    const res = evaluateLightingSequence(frames, {
      fps,
      fadeWindows: [[1.95, 2.55]],
    });
    expect(res.status).toBe("pass");
    expect(res.findings).toEqual([]);
  });

  test("catches sustained blown highlights and sustained crushed blacks with exact span", () => {
    const fps = 10;
    const frames = makeTimedFrames(30, fps, (_i, t) => {
      if (t >= 0.6 && t <= 1.1) {
        return makeGradientFrame(36, 36, 40, 180, (x, y) =>
          x >= 12 && x < 24 && y < 12 ? [246, 246, 246] : null,
        );
      }
      if (t >= 1.8 && t <= 2.3) {
        return makeGradientFrame(36, 36, 0, 100, (_x, y) => (y < 14 ? [0, 0, 0] : null));
      }
      return makeGradientFrame(36, 36, 30, 190);
    });
    const res = evaluateLightingSequence(frames, { fps });
    expect(res.status).toBe("fail");
    const glare = res.findings.find((f) => f.kind === "blown-highlights" && f.severity === "fail");
    const crushed = res.findings.find((f) => f.kind === "crushed-blacks" && f.severity === "fail");
    expect(glare?.t).toBeCloseTo(0.6, 2);
    expect(glare?.to).toBeGreaterThanOrEqual(1.0);
    expect(glare?.region?.label).toBe("top-center");
    expect(crushed?.t).toBeCloseTo(1.8, 2);
  });

  test("catches sustained intra-shot lighting step jump but ignores cuts and brief occlusion pass-bys", () => {
    const fps = 15;
    const stepFrames = makeTimedFrames(30, fps, (i) =>
      i < 15 ? makeGradientFrame(36, 36, 20, 80) : makeGradientFrame(36, 36, 95, 205),
    );
    const failJump = evaluateLightingSequence(stepFrames, { fps, cuts: [] });
    expect(failJump.status).toBe("fail");
    const jumpFinding = failJump.findings.find((f) => f.kind === "lighting-jump");
    expect(jumpFinding?.severity).toBe("fail");
    expect(jumpFinding?.t).toBeCloseTo(1.0, 1);

    const cutAllowed = evaluateLightingSequence(stepFrames, { fps, cuts: [1.0] });
    expect(cutAllowed.findings.some((f) => f.kind === "lighting-jump")).toBe(false);

    const passByFrames = makeTimedFrames(30, fps, (i) =>
      i === 15 ? makeGradientFrame(36, 36, 10, 40) : makeGradientFrame(36, 36, 50, 185),
    );
    const passByRes = evaluateLightingSequence(passByFrames, { fps, cuts: [] });
    expect(passByRes.findings.some((f) => f.kind === "lighting-jump")).toBe(false);
    expect(LIGHTING_QC.jumpFailIre).toBe(22);
  });

  test("catches background blowout behind dark center subject, washed pastel frame missing dark anchor, and sustained low subject-vs-background separation", () => {
    const bgBlowRgba = makeGradientFrame(36, 36, 240, 248, (x, y) =>
      x >= 12 && x < 24 && y >= 12 && y < 24 ? [55, 55, 55] : null,
    );
    const bgBlowMetrics = measureLightingFrame(bgBlowRgba, 36, 36);
    expect(bgBlowMetrics.outerMeanIre).toBeGreaterThan(90);
    expect(bgBlowMetrics.centerMeanIre).toBeLessThan(25);
    const bgBlowStill = evaluateLightingStill(bgBlowMetrics, "bg-blow.jpg");
    expect(bgBlowStill.findings.some((f) => f.kind === "background-blowout")).toBe(true);

    const pastelRgba = makeGradientFrame(36, 36, 70, 225, (_x, y) =>
      y >= 10 ? [185, 185, 185] : null,
    );
    const pastelStill = evaluateLightingStill(measureLightingFrame(pastelRgba, 36, 36), "pastel.jpg");
    expect(pastelStill.findings.some((f) => f.kind === "washed-blacks")).toBe(true);

    const lowSepRgba = makeGradientFrame(36, 36, 95, 145);
    const lowSepStill = evaluateLightingStill(measureLightingFrame(lowSepRgba, 36, 36), "low-sep.jpg");
    expect(lowSepStill.findings.some((f) => f.kind === "low-separation")).toBe(true);

    const fps = 10;
    const seqFrames = makeTimedFrames(50, fps, (_i, t) => {
      if (t >= 0.6 && t <= 2.4) return pastelRgba;
      if (t >= 2.8 && t <= 4.6) return lowSepRgba;
      return makeGradientFrame(36, 36, 30, 190);
    });
    const seqRes = evaluateLightingSequence(seqFrames, { fps });
    expect(seqRes.findings.some((f) => f.kind === "washed-blacks")).toBe(true);
    expect(seqRes.findings.some((f) => f.kind === "low-separation")).toBe(true);

    const briefFrames = makeTimedFrames(30, fps, (_i, t) => {
      if (t >= 0.8 && t <= 1.5) return pastelRgba;
      if (t >= 1.8 && t <= 2.3) return lowSepRgba;
      return makeGradientFrame(36, 36, 30, 190);
    });
    const briefRes = evaluateLightingSequence(briefFrames, { fps });
    expect(briefRes.findings.some((f) => f.kind === "washed-blacks")).toBe(false);
    expect(briefRes.findings.some((f) => f.kind === "low-separation")).toBe(false);
  });
});
