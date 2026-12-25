import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/renderer-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test("the film renderer runs on WebGPU with PCF shadows and no tone mapping of its own", async () => {
  expect(await page.run<unknown>("describe()")).toEqual({
    webgpu: true,
    shadow: true,
    toneMapping: true,
    size: [320, 180],
    picture: [320, 180],
  });
}, 60_000);

test("the same second gives identical bytes whatever was drawn before it, and the canvas shows them", async () => {
  const at = await page.run<Record<string, string[]>>("jump()");
  for (const runs of Object.values(at)) {
    expect(new Set(runs).size).toBe(1);
    expect(runs[0]).toEndWith("canvas differs by 0");
  }
  expect(at["1"]).toHaveLength(3);
  expect(new Set([at["0"]![0], at["1"]![0], at["7.25"]![0]]).size).toBe(3);
}, 60_000);

test("a half-black overlay halves the encoded pixel, and leaves the rest alone", async () => {
  const { before, after } =
    await page.run<Record<"before" | "after", Record<"left" | "right" | "leftFloor", number[]>>>(
      "veil()",
    );
  expect(after.right).toEqual(before.right);
  for (const spot of ["left", "leftFloor"] as const)
    after[spot].forEach((v, i) =>
      expect(Math.abs(v - before[spot][i]! / 2)).toBeLessThanOrEqual(1),
    );
}, 60_000);

test("drawInto sends a whole draw to another picture and restores the first", async () => {
  expect(await page.run<unknown>("drawInto()")).toEqual({ kept: true, differs: true });
}, 60_000);

test("a compute pass fills a storage buffer from the second alone, and it reads back", async () => {
  const [half, two, again] = await page.run<number[][]>("compute()");
  const xy = (values: number[]) =>
    Array.from({ length: 6 }, (_, i) => [values[i * 4], values[i * 4 + 1]]);
  expect(xy(half!)).toEqual([0, 1, 2, 3, 4, 5].map((i) => [i - 2.5, i * 0.5]));
  expect(xy(two!)).toEqual([0, 1, 2, 3, 4, 5].map((i) => [i - 2.5, i * 2]));
  expect(again).toEqual(half!);
}, 60_000);

test("a broken material makes read() and the next beginFrame throw, in its own renderer only", async () => {
  const r = await page.run<Record<string, unknown>>("brokenMaterial()");
  for (const message of [r.read, r.nextFrame]) {
    expect(message).toStartWith("WebGpuError: ");
    expect(message).toContain("notThere");
  }
  expect(r.other).toBe("no error");
  expect(r.white).toBe(true);
}, 60_000);

test("pictures read while the next ones are drawn are the right ones, and their buffers are used again", async () => {
  const r = await page.run<Record<string, any>>("readsInFlight()");
  expect(new Set(r.alone).size).toBe(3);
  expect(r.together).toEqual(r.alone);
  expect(r.again).toEqual(r.alone);
  expect(r.first).toBeLessThanOrEqual(3);
  expect(r.later).toBe(0);
}, 60_000);

test("a GPU error, a lost device and a missing GPU all throw instead of drawing nothing", async () => {
  expect(await page.run<string>("badShader()")).toMatch(/^WebGpuError: GPUValidationError: /);
  const lost = await page.run<Record<"draw" | "read", string>>("lost()");
  expect(lost.draw).toMatch(/^WebGpuError: WebGPU device lost \(destroyed\)/);
  expect(lost.read).toBe(lost.draw);
  expect(await page.run<string>("outOfMemory()")).toBe(
    "WebGpuError: GPUOutOfMemoryError: no room for the picture",
  );
  expect(await page.run<string>("nothingDrawn()")).toContain("Nothing was drawn into this picture");
  const [missing, noAdapter] = await page.run<string[]>("noGpu()");
  expect(missing).toContain("navigator.gpu is undefined");
  expect(noAdapter).toContain("no adapter");
}, 60_000);
