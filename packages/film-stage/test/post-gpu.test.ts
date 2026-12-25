import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";
import { decodeRgb } from "./pixels";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/post-page.ts"));
}, 60_000);
afterAll(() => page?.close());

type Box = [number, number, number, number];
const luma = (rgb: string, ...box: Box) => decodeRgb(rgb).meanLuma(...box);
const run = <T>(name: string, ...args: unknown[]) =>
  page.run<T>(`${name}(${args.map((arg) => JSON.stringify(arg)).join(", ")})`);

test("createFilmRenderer turns on PCF shadows and leaves tone mapping to the post chain", async () => {
  expect(await run<unknown>("rendererDefaults")).toEqual({
    shadows: true,
    pcf: true,
    noToneMapping: true,
    size: [320, 180],
  });
});

test("createPostPipeline renders core lookdev profiles cleanly and respects explicit dimensions", async () => {
  for (const opts of [
    { profile: "explainer-clean" },
    { profile: "cinematic" },
    { profile: "neon-night", width: 200, height: 120 },
  ]) {
    const r = await run<{ rgb: string; buffer: number[]; hasVignette: boolean }>(
      "renderProfile",
      opts,
    );
    expect(r.hasVignette).toBe(opts.profile === "neon-night");
    expect(r.buffer).toEqual(opts.width ? [200, 120] : [320, 180]);
    expect(luma(r.rgb, 100, 50, 220, 140)).toBeGreaterThan(20);
  }
}, 60_000);

test("AO switches off and on without a trace, works in an orthographic view, and god rays rest there", async () => {
  const r = await run<Record<string, string> & { seen: boolean[] }>("orthoAndAoToggle");
  expect(luma(r.aoOn!, 40, 40, 280, 160)).toBeLessThan(luma(r.aoOff!, 40, 40, 280, 160));
  expect(r.aoBack).toBe(r.aoOn!);
  expect(luma(r.orthoPlain!, 80, 40, 240, 140)).toBeGreaterThan(20);
  expect(r.seen).toEqual([true, false, false, true]);
  expect(r.rays).not.toBe(r.aoOn!);
  expect(r.orthoRays).toBe(r.orthoPlain!);
  expect(r.raysBack).toBe(r.rays!);
  expect(luma(r.small!, 40, 40, 280, 160)).toBeGreaterThan(20);
}, 60_000);

test("afterToneMap effects see the finished picture, and an active grade brings its own dither", async () => {
  const base = await run<{ rgb: string }>("renderProfile", { profile: "cinematic" });
  const masked = await run<{ rgb: string; hasGodrays: boolean }>("renderProfile", {
    profile: "cinematic",
    masked: true,
    rays: true,
  });
  expect(masked.hasGodrays).toBe(true);
  expect(luma(base.rgb, 20, 4, 300, 35)).toBeGreaterThan(20);
  expect(luma(masked.rgb, 20, 4, 300, 35)).toBe(0);
  expect(luma(masked.rgb, 100, 80, 220, 150)).toBeGreaterThan(20);

  const r = await run<Record<string, string> & { active: boolean; inactive: boolean }>(
    "adjustAndDither",
  );
  expect([r.active, r.inactive]).toEqual([true, false]);
  const noise = (rgb: string) => {
    const green = decodeRgb(rgb)
      .box(40, 80, 280, 170)
      .map((c) => c[1]!);
    return Math.max(...green) - Math.min(...green);
  };
  expect(noise(r.before!)).toBeGreaterThan(0);
  expect(noise(r.before!)).toBeLessThanOrEqual(3);
  expect(noise(r.graded!)).toBeGreaterThan(noise(r.before!) + 2);
  expect(noise(r.graded!)).toBeLessThanOrEqual(9);
  expect(r.after).toBe(r.before!);
  expect(luma(r.graded!, 20, 4, 300, 35)).toBe(0);
}, 60_000);

test("createScreenEffect draws every preset the same way each time a second is visited", async () => {
  const r = await run<Record<string, { a: string; other: string; b: string }>>("screenEffects");
  expect(Object.keys(r)).toHaveLength(6);
  for (const { a, other, b } of Object.values(r)) {
    expect(b).toBe(a);
    expect(luma(a, 80, 40, 240, 140)).toBeGreaterThan(15);
    expect(luma(other, 80, 40, 240, 140)).toBeGreaterThan(15);
  }
  expect(r["vhs-crt"]!.other).not.toBe(r["vhs-crt"]!.a);
  const [nr, ng, nb] = decodeRgb(r["night-vision"]!.a).meanRgb(100, 60, 220, 130);
  expect(ng).toBeGreaterThan(Math.max(nr, nb) * 2);
  const [tr, , tb] = decodeRgb(r.thermal!.a).meanRgb(120, 70, 200, 120);
  expect(tr).toBeGreaterThan(tb);
}, 90_000);

test("a fused pass runs every effect once, however many are stacked", async () => {
  const { calls, effects } = await run<{ calls: number; effects: number }>("fusedShaderCalls");
  expect(effects).toBeGreaterThanOrEqual(8);
  expect(calls).toBe(effects);
}, 60_000);

test("AO crevice darkening is preserved behind additive glow and across ortho, fog and HiDPI", async () => {
  const glow = await run<Record<"on" | "off" | "behind", string>>("aoBehindGlow");
  const crevice: Box = [140, 105, 210, 155];
  expect(luma(glow.off, ...crevice) - luma(glow.on, ...crevice)).toBeGreaterThan(4);
  const { on, off, behind } = glow;
  const bright: Box = [225, 60, 235, 70];
  expect(luma(behind, ...bright)).toBeGreaterThan(luma(on, ...bright));
  expect(luma(behind, ...crevice)).toBeLessThan(luma(off, ...crevice) - 2);

  type Pairs = Record<"orthoOn" | "orthoOff" | "perspOn" | "perspOff", string>;
  const fog = await run<Pairs>("orthoWithFog");
  const middle: Box = [60, 50, 260, 165];
  expect(luma(fog.orthoOn, ...middle)).toBeLessThan(luma(fog.orthoOff, ...middle) - 2);
  expect(luma(fog.perspOn, ...middle)).toBeLessThan(luma(fog.perspOff, ...middle) - 2);

  const sharp = await run<Pairs & { size: number[] }>("hiDpi");
  const right: Box = [170, 50, 290, 150];
  expect(sharp.size).toEqual([320, 180]);
  expect(luma(sharp.perspOn, ...right)).toBeLessThan(luma(sharp.perspOff, ...right) - 2);
  expect(luma(sharp.orthoOn, ...right)).toBeLessThan(luma(sharp.orthoOff, ...right) - 2);
}, 90_000);

test("createOutlineHighlight outline and rim modes render visibly on static and SkinnedMesh targets", async () => {
  const lit = async (mode: string, gain: (now: number[], was: number[]) => boolean) => {
    const r = await run<{ off: string; on: string; count: number }>("highlight", mode);
    const off = decodeRgb(r.off).box(40, 25, 280, 155);
    const on = decodeRgb(r.on).box(40, 25, 280, 155);
    const sides = [0, 0];
    on.forEach((now, i) => {
      if (gain(now, off[i]!)) sides[i % 240 < 120 ? 0 : 1]!++;
    });
    return { sides, count: r.count };
  };
  const warm = ([r, g, b]: number[]) => (r! + g!) / 2 - b!;
  const outline = await lit("outline", (now, was) => warm(now) - warm(was) > 12);
  expect(outline.count).toBe(2);
  for (const side of outline.sides) expect(side).toBeGreaterThan(20);
  const cool = ([r, g, b]: number[]) => (g! + b!) / 2 - r!;
  const rim = await lit("rim", (now, was) => cool(now) - cool(was) > 18);
  for (const side of rim.sides) expect(side).toBeGreaterThan(25);
}, 60_000);

test("an ungraded adjust() adds no dither of its own: pure black stays (0,0,0)", async () => {
  const r = await run<{ rgb: string; active: boolean }>("pureBlack");
  expect(r.active).toBe(false);
  expect(decodeRgb(r.rgb).px.every((v) => v === 0)).toBe(true);
}, 30_000);

test("god rays follow the camera that renders, with nothing left from the views before", async () => {
  const r = await run<Record<"afterSwitch" | "straight" | "without", string>>(
    "godraysFollowTheCamera",
  );
  expect(r.afterSwitch).toBe(r.straight);
  expect(r.straight).not.toBe(r.without);
}, 60_000);

test("AO settings survive a camera switch, and racking focus compiles nothing new", async () => {
  const r = await run<{ kept: Record<string, number>; added: number }>("settingsCarryOver");
  expect(r.kept.intensity).toBeCloseTo(3.1, 6);
  expect(r.kept.aoRadius).toBeCloseTo(1.15, 6);
  expect(r.kept.distanceFalloff).toBeCloseTo(1.4, 6);
  expect(r.kept.color).toBe(0x112233);
  expect(r.added).toBe(0);
}, 60_000);

test("light brighter than white keeps its headroom, and the saturation trim runs after tone mapping", async () => {
  const r = await run<{ rgb: string; order: string[] }>("hdrHeadroom");
  expect(r.order.indexOf("saturation")).toBeGreaterThan(r.order.indexOf("tone mapping agx"));
  expect(r.order.indexOf("tone mapping agx")).toBeGreaterThanOrEqual(0);
  const white = luma(r.rgb, 35, 55, 85, 125);
  expect(white).toBeGreaterThan(185);
  expect(luma(r.rgb, 135, 55, 185, 125) - white).toBeGreaterThan(25);
}, 30_000);

test("setExposure changes pixels under AgX/Neutral/ACES, keeps bloom threshold post-exposure, and area practicals light PBR floors", async () => {
  const r = await run<{
    byToneMap: Record<string, string[]>;
    halo: string;
    haloStopped: string;
    area: string[];
  }>("exposureAndArea");
  expect(Object.keys(r.byToneMap)).toEqual(["agx", "neutral", "aces"]);
  for (const shots of Object.values(r.byToneMap)) {
    const [low, mid, high] = shots.map((rgb) => luma(rgb, 100, 50, 220, 140));
    expect(low!).toBeLessThan(mid! - 15);
    expect(high!).toBeGreaterThan(mid! + 15);
  }
  expect(luma(r.halo, 20, 40, 90, 140)).toBeGreaterThan(8);
  expect(luma(r.haloStopped, 20, 40, 90, 140)).toBeLessThan(1.5);
  const [off, on] = r.area.map((rgb) => luma(rgb, 80, 90, 240, 165));
  expect(off!).toBeLessThan(2);
  expect(on!).toBeGreaterThan(40);
}, 90_000);

test("Photoreal profile adds bloom only around emitters, supports agxLook punchy, and false colour leaves no trace", async () => {
  const r = await run<{ looks: [string, string] } & Record<string, string>>("photoreal");
  expect(luma(r.diffuse!, 20, 40, 90, 140)).toBeLessThan(0.5);
  expect(luma(r.emitter!, 20, 40, 90, 140)).toBeGreaterThan(6);

  const falseColor = decodeRgb(r.falseColor!);
  const [br, bg, bb] = falseColor.meanRgb(4, 4, 24, 24);
  expect(bb).toBeGreaterThan(br);
  expect(br).toBeGreaterThan(bg * 2);
  const [cr, cg, cb] = falseColor.meanRgb(145, 75, 175, 105);
  expect(cr).toBeGreaterThan(Math.max(cg, cb) * 2.5);
  const [sr, sg, sb] = decodeRgb(r.falseSecond!).meanRgb(145, 75, 175, 105);
  expect(sg).toBeGreaterThan(Math.max(sr, sb) * 1.8);
  expect(r.back).toBe(r.emitter!);
  expect(r.backAgain).toBe(r.emitter!);

  const [base, punchy] = r.looks.map((rgb) => luma(rgb, 100, 60, 220, 150));
  expect(punchy!).toBeLessThan(base! - 5);
}, 60_000);

test("debug views show the raw surface, drop the sky where it would lie, and leave the shot untouched", async () => {
  const r = await run<Record<string, string>>("debugModes");
  const middle = (rgb: string) => decodeRgb(rgb).meanRgb(145, 85, 175, 105);
  const corner = (rgb: string) => decodeRgb(rgb).meanRgb(4, 4, 24, 24);
  const [nr, ng, nb] = middle(r.normals!);
  expect(nb).toBeGreaterThan(Math.max(nr, ng) + 15);
  expect(corner(r.normals!)).toEqual([0, 0, 0]);
  const [ar, ag, ab] = middle(r.albedo!);
  expect(ar).toBeGreaterThan(ag * 1.5);
  expect(ag).toBeGreaterThan(ab);
  expect(corner(r.albedo!)[2]).toBeGreaterThan(60);
  const [rr, rg, rb] = middle(r.roughness!);
  expect(Math.max(rr, rg, rb) - Math.min(rr, rg, rb)).toBeLessThan(2);
  const [cr, cg, cb] = middle(r.clay!);
  expect(Math.max(cr, cg, cb) - Math.min(cr, cg, cb)).toBeLessThan(6);
  expect(corner(r.clay!)).toEqual([0, 0, 0]);
  expect(r.back).toBe(r.off!);
}, 60_000);

test("a surface with zero normals or a broken colour stays a hole and never spreads through bloom", async () => {
  const picture = decodeRgb(await run<string>("zeroNormals"));
  expect(picture.meanLuma(235, 75, 260, 105)).toBeGreaterThan(80);
  expect(picture.meanLuma(150, 4, 170, 24)).toBeLessThan(60);
  expect(picture.meanLuma(64, 132, 84, 144)).toBeLessThan(picture.meanLuma(235, 75, 260, 105));
}, 30_000);

test("objects that take no AO are all masked in the same number of passes, however many they are", async () => {
  const one = await run<{ passes: number; differs: boolean; kept: boolean[] }>("markedObjects", 1);
  const six = await run<{ passes: number; differs: boolean; kept: boolean[] }>("markedObjects", 6);
  expect(one.differs).toBe(true);
  expect(six.differs).toBe(true);
  expect(six.kept).toEqual(Array(6).fill(true));
  expect(six.passes).toBe(one.passes);
}, 60_000);

test("the chain compiles its own passes ahead, so the first draw has only shadows left", async () => {
  const r = await run<{
    cold: number;
    report: { ahead: number; late: number };
    same: boolean;
  }>("compiledAhead");
  expect(r.same).toBe(true);
  expect(r.report.ahead).toBeGreaterThan(10);
  expect(r.report.late).toBeLessThanOrEqual(2);
  expect(r.cold).toBeGreaterThanOrEqual(r.report.ahead + r.report.late);
}, 90_000);

test("SMAA smooths a slanted edge from the first frame and leaves the inside of the shape alone", async () => {
  const r = await run<Record<"off" | "on", { first: string; again: string }>>("smoothEdge");
  expect(r.on.first).toBe(r.on.again);
  const steps = (rgb: string) => new Set(decodeRgb(rgb).box(0, 0, 320, 180).map(([red]) => red));
  expect(steps(r.on.first).size).toBeGreaterThan(steps(r.off.first).size + 8);
  const middle = (rgb: string) => decodeRgb(rgb).meanLuma(140, 70, 180, 110);
  expect(middle(r.on.first)).toBeCloseTo(middle(r.off.first), 5);
}, 60_000);

test("god rays name the light whose shadow was never drawn", async () => {
  expect(await run<string>("raysWithoutShadow")).toContain(
    'the shadow map of "key light", which was never drawn',
  );
}, 60_000);

test("a small lamp glows as wide as it glows tall", async () => {
  const { meanLuma } = decodeRgb(await run<string>("smallLampGlow"));
  for (const [near, far] of [
    [4, 8],
    [12, 20],
    [20, 32],
  ] as const) {
    const beside = meanLuma(160 + near, 86, 160 + far, 94) + meanLuma(160 - far, 86, 160 - near, 94);
    const above = meanLuma(156, 90 - far, 164, 90 - near) + meanLuma(156, 90 + near, 164, 90 + far);
    expect(beside, `${near} to ${far} px`).toBeGreaterThan(4);
    expect(Math.abs(beside / above - 1), `${near} to ${far} px`).toBeLessThan(0.05);
  }
}, 30_000);

test("AO keeps its strength where a crease runs out of the frame", async () => {
  for (const halfRes of [false, true]) {
    const { on, off } = await run<{ on: string; off: string }>("creaseAcrossTheFrame", halfRes);
    const dark = (x0: number, x1: number) => {
      const crease: Box = [x0, 84, x1, 96];
      return luma(off, ...crease) - luma(on, ...crease);
    };
    const middle = dark(150, 170);
    expect(middle).toBeGreaterThan(15);
    for (const edge of [dark(0, 4), dark(316, 320)]) {
      expect(edge / middle, halfRes ? "half size" : "full size").toBeGreaterThan(0.85);
      expect(edge / middle, halfRes ? "half size" : "full size").toBeLessThan(1.35);
    }
  }
}, 60_000);

test("a second drawn alone is the same picture as after other seconds", async () => {
  const alone = await run<string>("sameSecond", [1.5]);
  expect(luma(alone, 0, 0, 320, 180)).toBeGreaterThan(20);
  expect(await run<string>("sameSecond", [0, 3.1, 0.7, 1.5])).toBe(alone);
}, 120_000);

test("the full 4x MSAA stack repeats a second exactly, holds a steady set of textures, resizes and frees them", async () => {
  const r = await run<{
    first: string;
    repeat: string;
    resized: string;
    falseColor: string;
    grown: number;
    freed: number;
  }>("everything");
  expect(r.repeat).toBe(r.first);
  expect(r.grown).toBe(0);
  expect(r.freed).toBeGreaterThan(5);
  for (const rgb of [r.first, r.resized, r.falseColor])
    expect(luma(rgb, 0, 0, 320, 180)).toBeGreaterThan(20);
}, 90_000);
