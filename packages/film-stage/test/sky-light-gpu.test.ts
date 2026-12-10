import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { hdrSun } from "../src/hdri-sun";
import { openPage } from "./gpu";

const W = 64,
  H = 32;
const rgbe = ([r, g, b]: number[]) => {
  const e = Math.floor(Math.log2(Math.max(r!, g!, b!))) + 1;
  const scale = 256 / 2 ** e;
  return [Math.floor(r! * scale), Math.floor(g! * scale), Math.floor(b! * scale), e + 128];
};
const BLUE_SKY = [0.6, 1, 2];
const BROWN_GROUND = [0.2, 0.12, 0.05];
const PAST_HALF_FLOAT = [500_000, 500_000, 400_000];
const SUN_PIXEL = 4 * W + 20;
const skyAboveGround = (sun?: number[]) => {
  const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${H} +X ${W}\n`;
  const pixels = Array.from({ length: W * H }, (_, i) =>
    rgbe(sun && i === SUN_PIXEL ? sun : Math.floor(i / W) < H / 2 ? BLUE_SKY : BROWN_GROUND),
  ).flat();
  return Buffer.concat([Buffer.from(header, "ascii"), Buffer.from(pixels)]);
};

const sunnySky = skyAboveGround(PAST_HALF_FLOAT);

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  const skies: Record<string, Buffer> = { "/sky.hdr": skyAboveGround(), "/sun.hdr": sunnySky };
  page = await openPage(join(import.meta.dir, "gpu/sky-page.ts"), (req) => {
    const hdr = skies[new URL(req.url).pathname];
    return hdr ? new Response(hdr) : undefined;
  });
}, 60_000);
afterAll(() => page?.close());

test.each(["sky", "key"])(
  `with sun: "%s" the HDRI's bright sky lights a ball from above, not from below`,
  async (sun) => {
    const { top, bottom } = await page.run<{ top: number[]; bottom: number[] }>(
      `litBall(${JSON.stringify(sun)})`,
    );
    const brightness = (rgb: number[]) => rgb.reduce((sum, c) => sum + c, 0);
    expect(brightness(top)).toBeGreaterThan(brightness(bottom) * 1.15);
  },
);

test("the film reads the same sun out of an HDRI as real-asset sun does, though it shines past what a half float holds", async () => {
  const inFilm = await page.run<{ intensity: number; hard: boolean }>(`skySun("/sun.hdr")`);
  const inCli = hdrSun(sunnySky.buffer.slice(sunnySky.byteOffset) as ArrayBuffer);
  expect(inCli.hard).toBe(true);
  expect(inFilm.intensity).toBeCloseTo(inCli.intensity, 3);
});
