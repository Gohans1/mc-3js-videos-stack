import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { zipSync } from "fflate";
import sharp from "sharp";

import stock from "../real-asset/stock/files.json";

const CLI = join(import.meta.dir, "../real-asset.ts");
const dirs: string[] = [];
const tempDir = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const tga = (side: number) => {
  const header = new Uint8Array(18);
  header[2] = 2;
  header[12] = side;
  header[14] = side;
  header[16] = 32;
  header[17] = 8;
  const pixels = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++)
      pixels.set(y < side / 2 ? [255, 0, 0, 128] : [0, 0, 255, 255], (y * side + x) * 4);
  const out = new Uint8Array(18 + pixels.length);
  out.set(header);
  out.set(pixels, 18);
  return out;
};

const shelvedZip = (size: number) => {
  const zip = (pad: number) =>
    zipSync(
      { "Explosion02HD_5x5.tga": tga(40), "pad.exr": new Uint8Array(pad) },
      { level: 0 },
    );
  return zip(size - zip(0).length);
};

test("get unity:<effect> turns the shelved TGA sheet into a WebP named by its grid, with its licence", async () => {
  const ext = tempDir("ra-unity-");
  mkdirSync(join(ext, "real/unity-vfx"), { recursive: true });
  const { size } = stock.find((f) => f.to === "unity-vfx/Explosion02HD-flipbooks.zip")!;
  writeFileSync(join(ext, "real/unity-vfx/Explosion02HD-flipbooks.zip"), shelvedZip(size!));
  const film = tempDir("ra-unity-film-");
  mkdirSync(join(film, "src"));
  writeFileSync(join(film, "src/scene.ts"), "");

  const got = Bun.spawnSync(["bun", CLI, "get", "unity:explosion02hd", "--film", film], {
    env: { ...process.env, MC_VAULT_EXTERNAL: ext },
  });

  expect(got.stderr.toString()).toBe("");
  expect(got.exitCode).toBe(0);
  const sheet = join(film, "assets/public/vfx/Explosion02HD_5x5.webp");
  expect(existsSync(sheet)).toBe(true);
  const { data, info } = await sharp(readFileSync(sheet)).raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height, info.channels]).toEqual([40, 40, 4]);
  expect([data[0]! > 215, data[2]! < 40]).toEqual([true, true]);
  const bottom = (39 * 40 + 0) * 4;
  expect([data[bottom]! < 40, data[bottom + 2]! > 215]).toEqual([true, true]);
  expect([data[3], data[bottom + 3]]).toEqual([255, 128]);
  const ledger = JSON.parse(readFileSync(join(film, "assets/public/vfx/SOURCES.json"), "utf8"));
  expect(ledger["Explosion02HD_5x5.webp"].license).toBe("CC0 1.0");
});

test("get takes several ids, gives the next step once per source and goes on past a bad one", () => {
  const ext = tempDir("ra-unity-");
  mkdirSync(join(ext, "real/unity-vfx"), { recursive: true });
  const { size } = stock.find((f) => f.to === "unity-vfx/Explosion02HD-flipbooks.zip")!;
  writeFileSync(join(ext, "real/unity-vfx/Explosion02HD-flipbooks.zip"), shelvedZip(size!));
  const film = tempDir("ra-unity-film-");
  mkdirSync(join(film, "src"));
  writeFileSync(join(film, "src/scene.ts"), "");

  const got = Bun.spawnSync(
    ["bun", CLI, "get", "unity:nope", "unity:Explosion02HD", "unity:explosion02hd", "--film", film],
    { env: { ...process.env, MC_VAULT_EXTERNAL: ext } },
  );

  expect(got.exitCode).toBe(1);
  expect(got.stderr.toString()).toContain("1 of 3 failed");
  expect(got.stderr.toString()).toContain("unity:nope");
  expect(existsSync(join(film, "assets/public/vfx/Explosion02HD_5x5.webp"))).toBe(true);
  expect(got.stdout.toString().match(/^next/gm)).toHaveLength(1);
});
