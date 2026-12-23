import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRTextureBasisu } from "@gltf-transform/extensions";
import sharp from "sharp";

import { checkText, type ModelCheckReport } from "../real-asset/check";
import { encodeKtx2Fallback } from "../real-asset/compress";

const CLI = join(import.meta.dir, "../real-asset.ts");
const temps: string[] = [];
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), "real-asset-maps-test-"));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

const solid = (rgb: [number, number, number]) =>
  sharp({ create: { width: 32, height: 16, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } });

const redOverBlue = async (size: number) => {
  const half = (b: number) =>
    sharp({ create: { width: size, height: size / 2, channels: 4, background: { r: 230 - b, g: 20, b: 20 + b, alpha: 1 } } })
      .png()
      .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: "#000" } }).composite([
    { input: await half(0), top: 0, left: 0 },
    { input: await half(210), top: size / 2, left: 0 },
  ]);
};

function check(model: string, out: string): ModelCheckReport {
  const run = Bun.spawnSync([process.execPath, CLI, "check", model, "--out", out, "--json"], { timeout: 150_000 });
  const stdout = run.stdout.toString();
  if (!stdout.startsWith("{")) throw new Error(`check printed no report: ${stdout}${run.stderr.toString()}`);
  return JSON.parse(stdout) as ModelCheckReport;
}

async function writeModel(path: string, materials: { name: string; image: Uint8Array; mime: string }[]) {
  const doc = new Document();
  if (materials.some((m) => m.mime === "image/ktx2")) doc.createExtension(KHRTextureBasisu).setRequired(true);
  const buf = doc.createBuffer();
  const accessor = (type: "VEC2" | "VEC3", array: number[]) =>
    doc.createAccessor().setType(type).setArray(new Float32Array(array)).setBuffer(buf);
  const position = accessor("VEC3", [0, 0, 0, 1, 0, 0, 0.5, 1, 0]);
  const uv = accessor("VEC2", [0, 1, 1, 1, 0.5, 0]);
  const textures = new Map<Uint8Array, ReturnType<Document["createTexture"]>>();
  const mesh = doc.createMesh("tris");
  materials.forEach(({ name, image, mime }, i) => {
    let texture = textures.get(image);
    if (!texture) {
      texture = doc.createTexture(`map${i}`).setImage(image).setMimeType(mime);
      textures.set(image, texture);
    }
    mesh.addPrimitive(
      doc
        .createPrimitive()
        .setAttribute("POSITION", position)
        .setAttribute("TEXCOORD_0", uv)
        .setMaterial(doc.createMaterial(name).setBaseColorTexture(texture).setDoubleSided(true)),
    );
  });
  doc.createScene().addChild(doc.createNode("tris").setMesh(mesh));
  await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(path, doc);
}

async function pixels(path: string) {
  const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rows = (match: (r: number, g: number, b: number) => boolean) => {
    const found: number[] = [];
    for (let y = 0; y < info.height; y++) {
      let hits = 0;
      for (let x = 0; x < info.width; x++) {
        const i = (y * info.width + x) * 3;
        if (match(data[i]!, data[i + 1]!, data[i + 2]!)) hits++;
      }
      if (hits > 40) found.push(y);
    }
    return found;
  };
  return {
    red: rows((r, g, b) => r > 120 && g < 70 && b < 70),
    blue: rows((r, g, b) => b > 120 && r < 70 && g < 70),
  };
}

const ktx2 = async (size: number) => {
  const raw = await (await redOverBlue(size)).raw().toBuffer();
  return (await encodeKtx2Fallback(new Uint8Array(raw), size, size, true))!;
};

describe("real-asset check colour-map sheet", () => {
  test("lists each map of a 60-material .gltf once with every material on it, and names the unreadable ones", async () => {
    const dir = makeTemp();
    const shared = await solid([200, 40, 40]).png().toBuffer();
    const materials = [
      { name: "doorL", image: shared, mime: "image/png" },
      { name: "doorR", image: shared, mime: "image/png" },
      { name: "sign", image: await solid([40, 200, 40]).webp().toBuffer(), mime: "image/webp" },
      { name: "badge", image: await ktx2(32), mime: "image/ktx2" },
      { name: "rotten", image: new Uint8Array(await ktx2(32)).slice(0, 90), mime: "image/ktx2" },
    ];
    for (let i = materials.length; i < 60; i++)
      materials.push({ name: `trim${i}`, image: await solid([i * 4, 90, 255 - i * 4]).png().toBuffer(), mime: "image/png" });
    const model = join(dir, "kit.gltf");
    await writeModel(model, materials);

    const report = check(model, join(dir, "kit.jpg"));

    const maps = report.colourMaps!;
    expect(maps.length).toBe(59);
    expect(maps.find((m) => m.materials.includes("doorL"))).toEqual({ materials: ["doorL", "doorR"], width: 32, height: 16 });
    expect(maps.find((m) => m.materials.includes("sign"))).toEqual({ materials: ["sign"], width: 32, height: 16 });
    expect(maps.find((m) => m.materials.includes("badge"))).toEqual({ materials: ["badge"], width: 32, height: 32 });
    expect(maps.filter((m) => m.unreadable).map((m) => m.materials)).toEqual([["rotten"]]);
    expect(report.warnings.find((w) => w.code === "unreadable-colour-map")?.message).toContain("rotten");
    expect(report.mapSheet).toBe(join(dir, "kit-maps.jpg"));
    expect((await sharp(report.mapSheet!).metadata()).width).toBeGreaterThan(1500);
    expect(checkText(report)).toContain(report.mapSheet!);
  }, 180_000);

  test("draws a KTX2 map the right way up", async () => {
    const dir = makeTemp();
    const model = join(dir, "flag.glb");
    await writeModel(model, [{ name: "flag", image: await ktx2(64), mime: "image/ktx2" }]);

    const report = check(model, join(dir, "flag.jpg"));

    const { red, blue } = await pixels(report.mapSheet!);
    expect(red.length).toBeGreaterThan(20);
    expect(blue.length).toBeGreaterThan(20);
    expect(red.at(-1)!).toBeLessThan(blue[0]!);
  }, 180_000);
});
