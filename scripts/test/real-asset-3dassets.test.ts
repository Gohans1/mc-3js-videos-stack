import { expect, test } from "bun:test";
import sharp from "sharp";
import * as THREE from "three";
import { EXRExporter } from "three/examples/jsm/exporters/EXRExporter.js";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";

import { exrToHdr, turnGreen } from "../real-asset/convert";

test("an EXR sky becomes a .hdr that loadSky reads: upright, with the same light", async () => {
  const [width, height] = [16, 8];
  const sky = [0.5, 1, 40];
  const ground = [0.2, 0.1, 0.02];
  const texels = new Float32Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const isTop = Math.floor(i / width) >= height / 2;
    texels.set([...(isTop ? sky : ground), 1], i * 4);
  }
  const picture = new THREE.DataTexture(texels, width, height, THREE.RGBAFormat, THREE.FloatType);
  const exr = await new EXRExporter().parse(picture, { type: THREE.FloatType });

  const hdr = exrToHdr(exr);

  const read = new HDRLoader().setDataType(THREE.FloatType).parse(hdr.slice().buffer);
  expect([read.width, read.height]).toEqual([width, height]);
  const last = (width * height - 1) * 4;
  for (let c = 0; c < 3; c++) {
    expect(Math.abs(read.data[c]! - sky[c]!)).toBeLessThan(0.2);
    expect(Math.abs(read.data[last + c]! - ground[c]!)).toBeLessThan(0.002);
  }
});

test("a DirectX normal map turns into an OpenGL one, also when it is 16 bits deep", async () => {
  const pixels = Uint16Array.from([32768, 16384, 65535, 32768, 65535, 32768]);
  const deep = await sharp(pixels, { raw: { width: 2, height: 1, channels: 3 } })
    .toColourspace("rgb16")
    .png()
    .toBuffer();

  const turned = await sharp(await turnGreen(deep)).raw().toBuffer();

  for (const [i, want] of [128, 191, 255, 128, 0, 128].entries())
    expect(Math.abs(turned[i]! - want)).toBeLessThanOrEqual(1);
});
