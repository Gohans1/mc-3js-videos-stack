import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/lean-composer-page.ts"));
}, 60_000);
afterAll(() => page?.close());

function meanLuma(b64: string, w: number, h: number): number {
  const px = Buffer.from(b64, "base64");
  let sum = 0;
  for (let i = 0; i < w * h; i++) {
    sum += 0.2126 * px[i * 3]! + 0.7152 * px[i * 3 + 1]! + 0.0722 * px[i * 3 + 2]!;
  }
  return sum / (w * h);
}

test("LeanEffectComposer 4x MSAA full stack (N8AO + merged SMAA/ContactShadow/NanScrub + SSS + Fog + DoF + Godrays + Halation + Flare + DetailEffect + FalseColor + setSize) renders cleanly on WebGL2", async () => {
  const r = await page.run<{
    isLean: boolean;
    hasDepthRenderTarget: boolean;
    storeMultisampledDepthBuffer: boolean;
    inputSamples: number;
    outputSamples: number;
    scratchSamples: number;
    scratchDepthBuffer: boolean;
    mergedPassCount: number;
    bothAllocated: boolean;
    bothReleasedOnDisable: boolean;
    scratchAfterResize: [number, number];
    onlySlot0Reallocated: boolean;
    slot0Resized: [number, number];
    rgbInitial: string;
    rgbResized: string;
    rgbFalseColor: string;
    glErrorsInitial: number[];
    glErrorsAfter: number[];
    disposeGlErrors: number[];
  }>("verifyFullMsaaStackAndDetailLifecycle()");

  expect(r.glErrorsInitial).toEqual([]);
  expect(r.glErrorsAfter).toEqual([]);
  expect(r.disposeGlErrors).toEqual([]);
  expect(r.isLean).toBe(true);
  expect(r.hasDepthRenderTarget).toBe(false);
  expect(r.storeMultisampledDepthBuffer).toBe(false);
  expect(r.inputSamples).toBe(4);
  expect(r.outputSamples).toBe(0);
  expect(r.scratchSamples).toBe(0);
  expect(r.scratchDepthBuffer).toBe(false);
  expect(r.mergedPassCount).toBe(1);
  expect(r.bothAllocated).toBe(true);
  expect(r.bothReleasedOnDisable).toBe(true);
  expect(r.scratchAfterResize).toEqual([320, 200]);
  expect(r.onlySlot0Reallocated).toBe(true);
  expect(r.slot0Resized).toEqual([320, 200]);
  expect(meanLuma(r.rgbInitial, 256, 160)).toBeGreaterThan(20);
  expect(meanLuma(r.rgbResized, 320, 200)).toBeGreaterThan(20);
  expect(meanLuma(r.rgbFalseColor, 320, 200)).toBeGreaterThan(20);
}, 40_000);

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
