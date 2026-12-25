import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/hooks-page.ts"));
}, 60_000);
afterAll(() => page?.close());

type Diff = { worst: number; count: number };

test("every stage that returns what it was given leaves the picture as it was", async () => {
  const diffs = await page.run<Record<string, Diff>>("identity()");
  expect(Object.keys(diffs)).toHaveLength(21);
  for (const [stage, { worst }] of Object.entries(diffs))
    expect({ stage, worst: worst <= 1 }).toEqual({ stage, worst: true });
}, 120_000);

test("hooks stack by priority, read live uniforms, clone apart and detach without a trace", async () => {
  const r = await page.run<Record<string, any>>("stacking()");
  expect(r.same).toBe(true);
  expect(r.ids).toEqual(["halve", "add"]);
  expect(r.both).toEqual([188, 255, 188]);
  expect(r.live).toEqual([137, 225, 137]);
  expect(r.copied).toEqual([0, 188, 0]);
  expect(r.original).toEqual(r.live);
  expect(r.copyIds).toEqual(r.ids);
  expect(r.restored).toBe(0);
  expect(r.clean).toBe(false);
}, 60_000);

test("two hooks that use the same uniform name keep a value each", async () => {
  expect(await page.run<unknown>("sameName()")).toEqual({
    apart: [255, 0, 255],
    live: [0, 255, 255],
  });
}, 60_000);

test("materials with the same hook key share one program and keep their own uniforms", async () => {
  const r = await page.run<{ seen: string[]; first: number; more: number }>("sharedProgram()");
  expect(r.seen).toEqual(["0,0,255", "0,255,0", "255,0,0"]);
  expect(r.first).toBeGreaterThan(0);
  expect(r.more).toBe(0);
}, 60_000);

test("a moved vertex moves its shadow too", async () => {
  const r = await page.run<Record<string, any>>("vertexAndShadow()");
  expect(r.unbuilt).toEqual([false, false]);
  expect(r.waiting).toBe("uncompiled");
  expect(r.built).toBe(true);
  expect(r.same.worst).toBeLessThanOrEqual(2);
}, 60_000);

test("position runs before the instance matrix and positionPlaced after it", async () => {
  const r = await page.run<Record<string, Diff>>("instances()");
  expect(r.beforeInstance!.worst).toBeLessThanOrEqual(2);
  expect(r.afterInstance!.worst).toBeLessThanOrEqual(2);
}, 60_000);

test("a mask and an alpha-tested colour cut the shadow as well as the surface", async () => {
  const r = await page.run<Record<string, Diff>>("maskAndAlphaShadows()");
  expect(r.mask!.count).toBeLessThan(300);
  expect(r.alpha!.count).toBeLessThan(300);
}, 60_000);

test("lighting, emissive and output stages change what they name", async () => {
  const r = await page.run<Record<string, any>>("stages()");
  expect(r.output).toEqual([255, 0, 0]);
  expect(r.noLight).toEqual([0, 0, 0]);
  expect(r.onlyRed[0]).toBeGreaterThan(20);
  expect(r.onlyRed.slice(1)).toEqual([0, 0]);
  expect(r.world).toEqual([188, 188, 188]);
  expect(r.emissive[1]).toBeGreaterThan(180);
  expect(r.lights[2]).toBeGreaterThan(150);
  expect(r.uvShift.worst).toBeLessThanOrEqual(3);
}, 60_000);

test("texture and array uniforms bind per material and can be swapped", async () => {
  expect(await page.run<unknown>("textureUniform()")).toEqual({
    first: [255, 0, 0],
    second: [0, 255, 0],
    third: [0, 0, 255],
  });
}, 60_000);

test("a uv hook moves every map it is asked about, the normal map too", async () => {
  type Moved = Record<string, { moved: number; off: Diff }>;
  const maps = await page.run<Moved>("movedMaps()");
  expect(Object.keys(maps)).toHaveLength(5);
  for (const [name, { moved, off }] of Object.entries(maps))
    expect({ name, moved: moved > 100, count: off.count < 30 }).toEqual({
      name,
      moved: true,
      count: true,
    });
}, 60_000);

test("a direct-light hook can ask for the light as it was before shadows", async () => {
  const r = await page.run<{ shadow: number; off: Diff }>("unshadowed()");
  expect(r.shadow).toBeGreaterThan(300);
  expect(r.off.worst).toBeLessThanOrEqual(1);
}, 60_000);

test("a hook reads the matrix of the instance it paints", async () => {
  expect(await page.run<unknown>("instanceMatrix()")).toEqual(["0,0,0", "0,255,0", "255,255,0"]);
}, 60_000);
