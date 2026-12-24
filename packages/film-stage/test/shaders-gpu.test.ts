import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import recorded from "./fixtures/shader-functions.json";
import { openPage } from "./gpu";
import { SHOT_W as W, type ShotName } from "./gpu/shader-shots";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/shaders-page.ts"));
}, 60_000);
afterAll(() => page?.close());

type Box = readonly [x0: number, y0: number, x1: number, y1: number];

class Frame {
  constructor(readonly px: Buffer) {}
  rgb([x0, y0, x1, y1]: Box) {
    const sum = [0, 0, 0];
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++)
        for (let c = 0; c < 3; c++) sum[c]! += this.px[(y * W + x) * 4 + c]!;
    const count = (x1 - x0) * (y1 - y0);
    return sum.map((v) => v / count) as [number, number, number];
  }
  luma(box: Box) {
    const [r, g, b] = this.rgb(box);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  glints(box: Box) {
    let count = 0;
    for (let y = box[1]; y < box[3]; y++)
      for (let x = box[0]; x < box[2]; x++) if (this.luma([x, y, x + 1, y + 1]) > 190) count++;
    return count;
  }
  from(other: Frame) {
    let sum = 0;
    for (let i = 0; i < this.px.length; i++) sum += Math.abs(this.px[i]! - other.px[i]!);
    return sum / (this.px.length * 0.75);
  }
}

async function shoot(name: ShotName, t = 1.5): Promise<Frame> {
  const shot = await page.run<{ rgba: string; nonFinite: number; said: string[] }>(
    `shoot(${JSON.stringify(name)}, ${t})`,
  );
  expect({ name, nonFinite: shot.nonFinite, said: shot.said }).toEqual({
    name,
    nonFinite: 0,
    said: [],
  });
  return new Frame(Buffer.from(shot.rgba, "base64"));
}

test("every WGSL library function returns what the WebGL chunk it replaces returned", async () => {
  const values = await page.run<Record<string, number[][]>>("functionValues()");
  expect(Object.keys(values)).toEqual(Object.keys(recorded));
  for (const [name, { values: want }] of Object.entries(recorded))
    for (const [i, row] of want.entries())
      for (const [c, value] of row.entries()) {
        const off = Math.abs(values[name]![i]![c]! - value) / Math.max(1, Math.abs(value));
        expect({ name, i, c, close: off < 4e-3 }).toEqual({ name, i, c, close: true });
      }
}, 60_000);

test("a bump tilts with its slope and stops tilting where the slope gets wild", async () => {
  const [flat, gentle, steep, wild] = await page.run<number[]>("bumpFacing()");
  expect(flat).toBeCloseTo(1, 4);
  expect(gentle).toBeCloseTo(1 / Math.hypot(1, 0.2), 2);
  expect(steep).toBeCloseTo(1 / Math.hypot(1, 0.38), 2);
  expect(wild).toBeCloseTo(steep!, 4);
}, 60_000);

test("stochastic and patchy tiling break up a repeated map and its normals", async () => {
  const plain = await shoot("tilesPlain");
  const stochastic = await shoot("tilesStochastic");
  const patchy = await shoot("tilesPatchy");
  expect(stochastic.luma([40, 40, 216, 145])).toBeGreaterThan(25);
  expect(stochastic.from(plain)).toBeGreaterThan(5);
  expect(patchy.luma([40, 40, 216, 145])).toBeGreaterThan(25);
  expect(patchy.from(plain)).toBeGreaterThan(0.5);
}, 60_000);

test("weathering darkens the wet band, coats the top, and rain, snow, wear and soaking each show", async () => {
  const plain = await shoot("cratePlain");
  const weathered = await shoot("crateWeathered");
  const [lower, top]: Box[] = [
    [95, 108, 160, 142],
    [95, 22, 160, 46],
  ];
  expect(weathered.luma(lower!)).toBeLessThan(plain.luma(lower!) - 15);
  const greenOver = ([r, g, b]: readonly number[]) => g! - Math.max(r!, b!);
  expect(greenOver(weathered.rgb(top!))).toBeGreaterThan(greenOver(plain.rgb(top!)) + 12);
  expect((await shoot("crateSnow")).luma(top!)).toBeGreaterThan(plain.luma(top!) + 8);
  expect((await shoot("crateWorn")).from(plain)).toBeGreaterThan(1);
  expect((await shoot("crateSoaked")).from(plain)).toBeGreaterThan(1);
  const [early, late, again] = [
    await shoot("crateRain", 1.5),
    await shoot("crateRain", 9),
    await shoot("crateRain", 1.5),
  ];
  expect(early.from(late)).toBeGreaterThan(0.02);
  expect(early.px.equals(again.px)).toBe(true);
}, 60_000);

test("all five relief modes perturb the shading, each in its own way", async () => {
  const frames = [await shoot("ballPlain")];
  for (const name of [
    "reliefGrain",
    "reliefPlaster",
    "reliefBrushed",
    "reliefStone",
    "reliefCracks",
  ] as const) {
    const frame = await shoot(name);
    expect(frame.luma([80, 35, 176, 125])).toBeGreaterThan(20);
    for (const other of frames) expect(frame.from(other)).toBeGreaterThan(0.5);
    frames.push(frame);
  }
}, 60_000);

test("height fog takes the far low box more than the high one, and sun scatter stays bounded", async () => {
  const [plain, fogged] = [await shoot("fogNone"), await shoot("fogHeight")];
  const gain = (box: Box) => fogged.luma(box) - plain.luma(box);
  const low = gain([80, 90, 118, 132]);
  const high = gain([138, 26, 176, 66]);
  expect(low).toBeGreaterThan(35);
  expect(low).toBeGreaterThan(high + 15);
  const facing = await shoot("fogSun");
  expect(facing.luma([108, 84, 148, 122])).toBeGreaterThan(30);
}, 60_000);

test("skin and leaves glow when the sun, a bulb or a spot stands behind them", async () => {
  const face: Box = [85, 35, 170, 125];
  const dark = (await shoot("leafPlain")).luma(face);
  expect((await shoot("leafSss")).luma(face)).toBeGreaterThan(dark + 12);
  expect((await shoot("skinSss")).luma(face)).toBeGreaterThan(dark + 10);
  expect((await shoot("lampsSss")).luma(face)).toBeGreaterThan(
    (await shoot("lampsPlain")).luma(face) + 12,
  );
}, 60_000);

test("wind and current bend instances over time, and any second can be asked for in any order", async () => {
  for (const name of ["reedsWind", "reedsUnderwater"] as const) {
    const first = await shoot(name, 0);
    const later = await shoot(name, 1.2);
    const middle = await shoot(name, 1.5);
    const far = await shoot(name, 9);
    expect(first.from(later)).toBeGreaterThan(1.5);
    expect(middle.from(far)).toBeGreaterThan(1.5);
    expect((await shoot(name, 1.5)).px.equals(middle.px)).toBe(true);
    expect((await shoot(name, 0)).px.equals(first.px)).toBe(true);
  }
  expect((await shoot("reedsDome")).from(await shoot("reedsWind"))).toBeGreaterThan(0.5);
}, 60_000);

test("caustics light the pool floor in both modes, move, and repeat exactly", async () => {
  const plain = await shoot("poolPlain");
  for (const name of ["poolLace", "poolAnalytic"] as const) {
    const early = await shoot(name, 1.5);
    const late = await shoot(name, 9);
    const floor: Box = [60, 60, 196, 150];
    expect(early.luma(floor)).toBeGreaterThan(plain.luma(floor) + 1);
    expect(early.from(late)).toBeGreaterThan(1);
    expect((await shoot(name, 1.5)).px.equals(early.px)).toBe(true);
  }
}, 60_000);

test("water swallows red first and more of it with depth", async () => {
  const sunk = await shoot("waterAbsorption");
  const [shallow, deep] = [sunk.rgb([60, 60, 110, 70]), sunk.rgb([60, 135, 110, 150])];
  expect(deep[0]).toBeLessThan(shallow[0] - 5);
  expect(deep[0] / deep[2]).toBeLessThan(shallow[0] / shallow[2]);
}, 60_000);

test("a table darkens the floor under it and leaves the rest alone", async () => {
  const [plain, under] = [await shoot("floorPlain"), await shoot("floorUnderTable")];
  const [middle, corner]: Box[] = [
    [116, 70, 140, 78],
    [4, 140, 30, 156],
  ];
  expect(under.luma(middle!)).toBeLessThan(plain.luma(middle!) - 25);
  expect(Math.abs(under.luma(corner!) - plain.luma(corner!))).toBeLessThan(6);
}, 60_000);

test("a box-projected environment puts the lamp where the room has it", async () => {
  const [infinite, boxed] = [await shoot("mirrorInfinite"), await shoot("mirrorBox")];
  const near: Box = [36, 110, 66, 150];
  expect(boxed.from(infinite)).toBeGreaterThan(5);
  expect(boxed.luma(near)).toBeLessThan(infinite.luma(near) - 20);
}, 60_000);

test("parallax moves the brick joints, and its own shadow only darkens", async () => {
  const flat = await shoot("wallFlat");
  const deep = await shoot("wallParallax");
  const shaded = await shoot("wallParallaxShadow");
  expect(deep.from(flat)).toBeGreaterThan(1);
  const wall: Box = [40, 60, 216, 158];
  expect(shaded.luma(wall)).toBeLessThan(deep.luma(wall));
}, 60_000);

test("triplanar layers colour a shape without uvs, and their normals and slopes show", async () => {
  const [plain, splat, full] = [
    await shoot("hillPlain"),
    await shoot("hillSplat"),
    await shoot("hillSplatFull"),
  ];
  const [r, g, b] = splat.rgb([70, 20, 186, 140]);
  expect(g).toBeGreaterThan(b + 5);
  expect(r).toBeGreaterThan(b);
  expect(splat.from(plain)).toBeGreaterThan(10);
  expect(full.from(splat)).toBeGreaterThan(3);
}, 60_000);

test("maps without a filter work wherever filtered ones do", async () => {
  const [flat, deep, splat] = [
    await shoot("wallFlat"),
    await shoot("wallParallax"),
    await shoot("hillSplat"),
  ];
  for (const name of ["wallUnfiltered", "wallUnfilteredAo"] as const) {
    const hard = await shoot(name);
    expect(hard.from(deep)).toBeLessThan(hard.from(flat));
  }
  expect((await shoot("hillUnfiltered")).from(splat)).toBeLessThan(3);
}, 60_000);

test("spectral thin film stays close to three's own film", async () => {
  const [plain, spectral] = [await shoot("filmPlain"), await shoot("filmSpectral")];
  const difference = spectral.from(plain);
  expect(difference).toBeGreaterThan(0.01);
  expect(difference).toBeLessThan(12);
}, 60_000);

test("specular anti-aliasing widens the pin-sharp glints of a busy normal map", async () => {
  const ball: Box = [130, 40, 176, 130];
  const wild = (await shoot("glintsPlain")).glints(ball);
  expect(wild).toBeGreaterThan(10);
  expect((await shoot("glintsCalmed")).glints(ball)).toBeGreaterThan(wild * 1.3);
  expect((await shoot("glintsLinear")).glints(ball)).toBeGreaterThanOrEqual(wild);
}, 60_000);

test("a dot grid, a hole for the hero and a scan front land where they are asked for", async () => {
  const [floor, dots] = [await shoot("floorPlain"), await shoot("floorDots")];
  const wide: Box = [40, 50, 216, 150];
  expect(dots.rgb(wide)[2] - dots.rgb(wide)[0]).toBeGreaterThan(
    floor.rgb(wide)[2] - floor.rgb(wide)[0] + 15,
  );
  const cut = await shoot("cutout");
  const [hole, leaves] = [cut.rgb([98, 57, 106, 65]), cut.rgb([190, 110, 230, 150])];
  expect(hole[0]).toBeGreaterThan(hole[1]);
  expect(leaves[1]).toBeGreaterThan(leaves[0] + 30);
  const [r, , b] = (await shoot("scan", 0.6)).rgb([100, 18, 190, 48]);
  expect(b).toBeGreaterThan(r + 4);
  const statue: Box = [100, 90, 150, 150];
  expect((await shoot("scan", 0.05)).luma(statue)).toBeLessThan(
    (await shoot("scan", 0.6)).luma(statue) - 20,
  );
}, 60_000);
