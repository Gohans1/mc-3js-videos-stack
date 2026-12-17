import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

import { ASSETS_CATALOG } from "./assets/catalog";
import { DANCE_CATALOG } from "./dances/catalog.generated";
import { PRESETS } from "./presets";
import { getAssetThumbUrl, getCameraThumbUrl, getDanceThumbUrl } from "./thumbs";

const PUBLIC_DIR = resolve(import.meta.dir, "../public");
const THUMBS_DIR = resolve(PUBLIC_DIR, "thumbs");
const MIN_WEBP_BYTES = 800;

function assertValidWebp(relUrl: string): void {
  const filePath = resolve(PUBLIC_DIR, relUrl.replace(/^\/+/, ""));
  expect(existsSync(filePath)).toBe(true);
  const size = statSync(filePath).size;
  expect(size).toBeGreaterThan(MIN_WEBP_BYTES);
  const buf = readFileSync(filePath);
  expect(buf.subarray(0, 4).toString("ascii")).toBe("RIFF");
  expect(buf.subarray(8, 12).toString("ascii")).toBe("WEBP");
}

function assertNoOrphans(subdir: "assets" | "dances" | "camera", expectedIds: readonly string[]): void {
  const files = readdirSync(resolve(THUMBS_DIR, subdir));
  const expected = new Set(expectedIds.map((id) => `${id}.webp`));
  for (const file of files) {
    expect(file.endsWith(".webp")).toBe(true);
    expect(expected.has(file)).toBe(true);
  }
  expect(files.length).toBe(expected.size);
}

describe("Camera Lab thumbnails", () => {
  test("builds deterministic URLs for assets, dances, and camera presets", () => {
    expect(getAssetThumbUrl("set-executive-office")).toBe("/thumbs/assets/set-executive-office.webp");
    expect(getDanceThumbUrl("floss")).toBe("/thumbs/dances/floss.webp");
    expect(getCameraThumbUrl("dolly-zoom")).toBe("/thumbs/camera/dolly-zoom.webp");
  });

  test("has valid WebP thumbnails for all 50 camera presets and zero orphans", () => {
    expect(PRESETS.length).toBe(50);
    for (const preset of PRESETS) {
      assertValidWebp(getCameraThumbUrl(preset.id));
    }
    assertNoOrphans(
      "camera",
      PRESETS.map((p) => p.id),
    );
  });

  test("has valid WebP thumbnails for all 17 dances and zero orphans", () => {
    expect(DANCE_CATALOG.length).toBe(17);
    for (const dance of DANCE_CATALOG) {
      assertValidWebp(getDanceThumbUrl(dance.id));
    }
    assertNoOrphans(
      "dances",
      DANCE_CATALOG.map((d) => d.id),
    );
  });

  test("has valid WebP thumbnails for all 111 assets and zero orphans", () => {
    expect(ASSETS_CATALOG.length).toBe(111);
    for (const asset of ASSETS_CATALOG) {
      assertValidWebp(getAssetThumbUrl(asset.id));
    }
    assertNoOrphans(
      "assets",
      ASSETS_CATALOG.map((a) => a.id),
    );
  });
});
