import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/lean-composer-page.ts"));
}, 60_000);
afterAll(() => page?.close());

function pixelAt(b64: string, size: number, x: number, y: number): [number, number, number] {
  const px = Buffer.from(b64, "base64");
  const i = (y * size + x) * 3;
  return [px[i]!, px[i + 1]!, px[i + 2]!];
}

test("Wave-6 WebGL2: createWetGround skips reflection under overrideMaterial/dry and odd-width RGFormat mipmapped windowMasks sample .g cleanly", async () => {
  const r = await page.run<{
    size: number;
    callsOverride: number;
    callsDry: number;
    callsActive: number;
    glErrorsWet: number[];
    glErrorsMasks: number[];
    paintRgb: string;
    glassRgb: string;
  }>("verifyWave6WetGroundAndVehicleMasks()");

  expect(r.glErrorsWet).toEqual([]);
  expect(r.glErrorsMasks).toEqual([]);
  expect(r.callsOverride).toBe(2);
  expect(r.callsDry).toBe(2);
  expect(r.callsActive).toBeGreaterThan(r.callsOverride);

  const mid = Math.floor(r.size / 2);
  expect(pixelAt(r.paintRgb, r.size, 2, 2)[1]).toBeGreaterThan(200);
  expect(pixelAt(r.paintRgb, r.size, mid, mid)[1]).toBeLessThan(20);
  expect(pixelAt(r.glassRgb, r.size, 2, 2)[2]).toBeLessThan(20);
  expect(pixelAt(r.glassRgb, r.size, mid, mid)[2]).toBeGreaterThan(200);
}, 40_000);
