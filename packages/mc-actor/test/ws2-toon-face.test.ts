import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { colorsFromSkin } from "../src/toon-face";

describe("WS-2 mc-actor toon-face sRGB brow derivation", () => {
  test("colorsFromSkin derives eyebrows darker than dark hair in sRGB space", () => {
    const pixels = new Uint8ClampedArray(64 * 64 * 4);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const i = (y * 64 + x) * 4;
        if (y < 12) {
          pixels[i] = 43;
          pixels[i + 1] = 29;
          pixels[i + 2] = 20;
        } else {
          pixels[i] = 215;
          pixels[i + 1] = 175;
          pixels[i + 2] = 145;
        }
        pixels[i + 3] = 255;
      }
    }
    const fakeCtx = {
      canvas: { width: 64, height: 64 },
      getImageData: (sx: number, sy: number, sw: number, sh: number) => {
        const out = new Uint8ClampedArray(sw * sh * 4);
        for (let y = 0; y < sh; y++) {
          for (let x = 0; x < sw; x++) {
            const src = ((sy + y) * 64 + (sx + x)) * 4;
            const dst = (y * sw + x) * 4;
            out[dst] = pixels[src]!;
            out[dst + 1] = pixels[src + 1]!;
            out[dst + 2] = pixels[src + 2]!;
            out[dst + 3] = pixels[src + 3]!;
          }
        }
        return { data: out };
      },
    };

    const derived = colorsFromSkin(fakeCtx as unknown as CanvasRenderingContext2D);
    const hairHsl = { h: 0, s: 0, l: 0 };
    const browHsl = { h: 0, s: 0, l: 0 };
    new THREE.Color("#2b1d14").getHSL(hairHsl, THREE.SRGBColorSpace);
    new THREE.Color(derived.brow!).getHSL(browHsl, THREE.SRGBColorSpace);
    expect(browHsl.l).toBeLessThanOrEqual(hairHsl.l + 1e-3);
  });
});
