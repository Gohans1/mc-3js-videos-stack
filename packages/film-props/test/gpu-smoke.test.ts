import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import sharp from "sharp";

import { openPage } from "../../film-stage/test/gpu.ts";

let page: Awaited<ReturnType<typeof openPage>>;

beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/smoke-page.ts"));
}, 60_000);

afterAll(() => page?.close());

test("headless WebGL2 photoreal showcase renders set-kit, canvas, eyelids, and all 8 film-props modules cleanly", async () => {
  const result = await page.run<{
    w: number;
    h: number;
    rgb: string;
    glErrors: number[];
  }>("runSmokeRender()");

  expect(result.glErrors).toEqual([]);
  expect(result.w).toBe(640);
  expect(result.h).toBe(360);

  const px = Buffer.from(result.rgb, "base64");
  expect(px.length).toBe(result.w * result.h * 3);

  let nonBlackCount = 0;
  let lumaSum = 0;
  let nanCount = 0;
  const pixelCount = result.w * result.h;
  for (let i = 0; i < px.length; i += 3) {
    const r = px[i]!;
    const g = px[i + 1]!;
    const b = px[i + 2]!;
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) nanCount++;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luma > 4) nonBlackCount++;
    lumaSum += luma;
  }

  expect(nanCount).toBe(0);
  expect(nonBlackCount).toBeGreaterThan(pixelCount * 0.5);
  expect(lumaSum / pixelCount).toBeGreaterThan(18);

  const outPath = process.env.FILM_PROPS_SMOKE_OUT;
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    await sharp(px, { raw: { width: result.w, height: result.h, channels: 3 } })
      .jpeg({ quality: 92 })
      .toFile(outPath);
  }
}, 45_000);
