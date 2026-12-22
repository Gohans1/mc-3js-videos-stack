import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { zipSync } from "fflate";
import sharp from "sharp";

import stock from "../real-asset/stock/files.json";
import { unitySheet } from "../real-asset/unity";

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
}, 60_000);

test("get cut short by a browser it cannot open keeps what it did and names what it did not try", () => {
  const ext = tempDir("ra-unity-");
  mkdirSync(join(ext, "real/unity-vfx"), { recursive: true });
  const { size } = stock.find((f) => f.to === "unity-vfx/Explosion02HD-flipbooks.zip")!;
  writeFileSync(join(ext, "real/unity-vfx/Explosion02HD-flipbooks.zip"), shelvedZip(size!));
  const film = tempDir("ra-unity-film-");
  mkdirSync(join(film, "src"));
  writeFileSync(join(film, "src/scene.ts"), "");
  const quits = process.platform === "win32" ? "C:/Windows/System32/where.exe" : "/bin/false";

  const got = Bun.spawnSync(
    [
      "bun",
      CLI,
      "get",
      "unity:nope",
      "unity:Explosion02HD",
      "mixamo:11111111-1111-4111-8111-111111111111",
      "unity:explosion02hd",
      "--film",
      film,
    ],
    {
      env: {
        ...process.env,
        MC_VAULT_EXTERNAL: ext,
        REAL_BROWSER_CHROME: quits,
        REAL_BROWSER_PROFILE: join(ext, "profile"),
        REAL_BROWSER_PORT: "59993",
      },
    },
  );

  expect(got.exitCode).toBe(1);
  expect(got.stdout.toString()).toMatch(/^next.*Explosion02HD_5x5\.webp/m);
  expect(got.stderr.toString()).toContain("unity:nope");
  expect(got.stderr.toString()).toContain("not tried: unity:explosion02hd");
}, 60_000);

test("a sheet Unity ships without alpha gets it from its brightness, so black draws nothing", async () => {
  const side = 8;
  const rgb = new Uint8Array(18 + side * side * 3);
  rgb[2] = 2;
  rgb[12] = side;
  rgb[14] = side;
  rgb[16] = 24;
  for (let i = (side * side) / 2; i < side * side; i++) rgb.set([0, 64, 128], 18 + i * 3);
  const { webp } = await unitySheet(zipSync({ "FireBall01_1x1.tga": rgb }), "FireBall01");

  const { data } = await sharp(webp).raw().toBuffer({ resolveWithObject: true });
  const top = [...data.subarray(0, 4)];
  const bottom = [...data.subarray((side * side - 1) * 4, side * side * 4)];
  expect(Math.abs(top[3]! - 128)).toBeLessThan(6);
  expect([top[0]! > 240, Math.abs(top[1]! - 128) < 12, top[2]! < 20]).toEqual([true, true, true]);
  expect(bottom[3]).toBe(0);
});

test("search finds a Unity flipbook by what it shows, shelf lists the downloaded ones", () => {
  const ext = tempDir("ra-unity-");
  mkdirSync(join(ext, "real/unity-vfx"), { recursive: true });
  writeFileSync(join(ext, "real/unity-vfx/FireBall01-flipbooks.zip"), "");
  const rows = (...args: string[]) => {
    const got = Bun.spawnSync(["bun", CLI, ...args, "--json"], {
      env: { ...process.env, MC_VAULT_EXTERNAL: ext },
    });
    expect(got.exitCode).toBe(0);
    return JSON.parse(got.stdout.toString()).map((row: { id: string }) => row.id);
  };

  expect(rows("search", "explosion", "--source", "unity")).toContain("unity:Explosion02HD");
  expect(rows("search", "smoke", "--source", "unity")).not.toContain("unity:FireBall01");
  expect(rows("shelf", "--source", "unity")).toEqual(["unity:FireBall01"]);

  const listed = Bun.spawnSync(["bun", CLI, "search", "explosion", "--source", "unity"], {
    env: { ...process.env, MC_VAULT_EXTERNAL: ext },
  }).stdout.toString();
  expect(listed).not.toContain("real-asset info");
}, 60_000);

test("the two flame sheets Unity misnames get the grid their pixels hold", async () => {
  const zip = zipSync({ "Flame03-hollow_16x4.tga": tga(8) });
  expect(await unitySheet(zip, "Flame03-hollow")).toMatchObject({ cols: 16, rows: 5 });
});
