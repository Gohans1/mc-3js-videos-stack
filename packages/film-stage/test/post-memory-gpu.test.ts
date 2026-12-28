import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/post-memory-page.ts"));
}, 60_000);
afterAll(() => page?.close());

const fullSizeTarget = 320 * 180 * 8;

type Held = { rgb: string; textures: number; bytes: number };

test("resting effects hand their targets back, waking them costs no compile, and dispose leaves nothing but what it borrowed", async () => {
  const r = await page.run<{
    full: Held;
    quiet: Held;
    again: Held;
    large: Held;
    back: Held;
    compiled: number;
    left: number;
    borrowed: number[];
  }>("lifecycle()");
  expect(r.quiet.textures).toBeLessThan(r.full.textures - 10);
  expect(r.full.bytes - r.quiet.bytes).toBeGreaterThan(2 * fullSizeTarget);
  expect(r.quiet.rgb).not.toBe(r.full.rgb);
  expect(r.again).toEqual(r.full);
  expect(r.compiled).toBe(0);
  expect(r.large.textures).toBe(r.full.textures);
  expect(r.large.bytes).toBeGreaterThan(r.full.bytes * 1.5);
  expect(r.back).toEqual(r.full);
  expect(r.left).toBe(0);
  expect(r.borrowed).toEqual([0, 0, 0]);
}, 90_000);

test("a frame draws each shadow once however many hooks render the scene, and leaves a still lamp still", async () => {
  type Frame = { key: number; still: number; rgb: string };
  const r = await page.run<
    Record<"first" | "plain" | "hooked" | "after", Frame> & { failed: string; kept: boolean[] }
  >("shadowPasses()");
  expect([r.first.key, r.first.still]).toEqual([1, 1]);
  expect([r.plain.key, r.plain.still]).toEqual([1, 0]);
  expect([r.hooked.key, r.hooked.still]).toEqual([1, 0]);
  expect(r.hooked.rgb).toBe(r.plain.rgb);
  expect(r.failed).toBe("no mirror");
  expect(r.kept).toEqual([true, false, true]);
  expect(r.after).toEqual(r.plain);
}, 60_000);

test("a contact bake that fails half way puts the scene back and frees its targets", async () => {
  expect(await page.run<unknown>("contactBakeThatFails()")).toEqual({
    message: "the second drawing fails",
    calls: 2,
    override: true,
    visible: true,
    target: true,
    left: 0,
    films: 0,
  });
}, 30_000);
