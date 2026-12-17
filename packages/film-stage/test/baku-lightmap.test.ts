import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";

import sharp from "sharp";
import * as THREE from "three";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import {
  clearSurfaceTextureLoader,
  getSurfaceTextureLoader,
  setSurfaceTextureLoader,
} from "../src/assets";
import {
  applyDirectionalLightMap,
  applyIblDiffuseScale,
  attachBakedLightmap,
  type BakedLightmapHandle,
  loadBakedLightmap,
} from "../src/bounce";
import { hasMaterialHook } from "../src/material-hooks";
import { openPage } from "./gpu";

function encodeOpenExrHalfRgba(width: number, height: number, topBright: boolean): Uint8Array {
  const parts: Uint8Array[] = [];
  const pushBytes = (bytes: Uint8Array) => parts.push(bytes);
  const pushStr = (s: string) => pushBytes(Buffer.from(s, "ascii"));
  const pushCstr = (s: string) => {
    pushStr(s);
    pushBytes(new Uint8Array([0]));
  };
  const pushU32 = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, true);
    pushBytes(b);
  };
  const pushI32 = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v, true);
    pushBytes(b);
  };
  const pushF32 = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, v, true);
    pushBytes(b);
  };
  const pushAttr = (name: string, type: string, payload: () => void) => {
    pushCstr(name);
    pushCstr(type);
    const lenIdx = parts.length;
    pushU32(0);
    const before = parts.length;
    payload();
    let size = 0;
    for (let i = before; i < parts.length; i++) size += parts[i]!.byteLength;
    new DataView(parts[lenIdx]!.buffer).setUint32(0, size, true);
  };

  pushU32(20000630);
  pushBytes(new Uint8Array([2, 0, 0, 0]));

  pushAttr("channels", "chlist", () => {
    for (const ch of ["A", "B", "G", "R"]) {
      pushCstr(ch);
      pushI32(1);
      pushBytes(new Uint8Array([0, 0, 0, 0]));
      pushI32(1);
      pushI32(1);
    }
    pushBytes(new Uint8Array([0]));
  });
  pushAttr("compression", "compression", () => pushBytes(new Uint8Array([0])));
  pushAttr("dataWindow", "box2i", () => {
    pushI32(0);
    pushI32(0);
    pushI32(width - 1);
    pushI32(height - 1);
  });
  pushAttr("displayWindow", "box2i", () => {
    pushI32(0);
    pushI32(0);
    pushI32(width - 1);
    pushI32(height - 1);
  });
  pushAttr("lineOrder", "lineOrder", () => pushBytes(new Uint8Array([0])));
  pushAttr("pixelAspectRatio", "float", () => pushF32(1));
  pushAttr("screenWindowCenter", "v2f", () => {
    pushF32(0);
    pushF32(0);
  });
  pushAttr("screenWindowWidth", "float", () => pushF32(1));
  pushBytes(new Uint8Array([0]));

  let headerBytes = 0;
  for (const p of parts) headerBytes += p.byteLength;
  const rowDataBytes = width * 4 * 2;
  const scanlineBlockBytes = 8 + rowDataBytes;
  let offset = headerBytes + height * 8;
  for (let y = 0; y < height; y++) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, BigInt(offset), true);
    pushBytes(b);
    offset += scanlineBlockBytes;
  }

  const halfOne = THREE.DataUtils.toHalfFloat(1.0);
  const halfBright = THREE.DataUtils.toHalfFloat(0.95);
  const halfDark = THREE.DataUtils.toHalfFloat(0.001);

  for (let y = 0; y < height; y++) {
    const isTop = y < height / 2;
    const rgbVal = topBright ? (isTop ? halfBright : halfDark) : isTop ? halfDark : halfBright;
    pushI32(y);
    pushI32(rowDataBytes);
    const row = new Uint8Array(rowDataBytes);
    const dv = new DataView(row.buffer);
    for (let x = 0; x < width; x++) dv.setUint16(x * 2, halfOne, true);
    for (let c = 1; c < 4; c++) {
      for (let x = 0; x < width; x++) dv.setUint16((c * width + x) * 2, rgbVal, true);
    }
    pushBytes(row);
  }

  return Buffer.concat(parts);
}

function encodeRgbeHdrTopBright(width: number, height: number): Uint8Array {
  const header = Buffer.from(
    `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`,
    "ascii",
  );
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const isTop = y < height / 2;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if (isTop) {
        pixels[idx] = 240;
        pixels[idx + 1] = 240;
        pixels[idx + 2] = 240;
        pixels[idx + 3] = 128;
      } else {
        pixels[idx] = 0;
        pixels[idx + 1] = 0;
        pixels[idx + 2] = 0;
        pixels[idx + 3] = 0;
      }
    }
  }
  return Buffer.concat([header, pixels]);
}

async function encodePngTopBright(width: number, height: number): Promise<Uint8Array> {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const val = y < height / 2 ? 245 : 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      rgba[i] = val;
      rgba[i + 1] = val;
      rgba[i + 2] = val;
      rgba[i + 3] = 255;
    }
  }
  return new Uint8Array(
    await sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer(),
  );
}

function decodeRgb(b64: string, w: number) {
  const px = Buffer.from(b64, "base64");
  const meanLuma = (x0: number, y0: number, x1: number, y1: number) => {
    let sum = 0;
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (y * w + x) * 3;
        sum += 0.2126 * px[idx]! + 0.7152 * px[idx + 1]! + 0.0722 * px[idx + 2]!;
        n++;
      }
    }
    return sum / n;
  };
  return { meanLuma };
}

describe("attachBakedLightmap unit contracts", () => {
  test("synthesizes uv1 from uv, updates applyIblDiffuseScale on repeat calls, and guards directional-lightmap", () => {
    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const handle: BakedLightmapHandle = {
      texture: tex,
      format: "png",
      intensity: 1.25,
      dispose: () => tex.dispose(),
    };

    const gNoUv1 = new THREE.PlaneGeometry(1, 1);
    gNoUv1.deleteAttribute("uv1");
    const gHasUv1 = new THREE.PlaneGeometry(1, 1);
    const existingUv1 = new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2);
    gHasUv1.setAttribute("uv1", existingUv1);

    const mShared = new THREE.MeshStandardMaterial();
    const meshA = new THREE.Mesh(gNoUv1, mShared);
    const meshB = new THREE.Mesh(gHasUv1, mShared);
    const root = new THREE.Group();
    root.add(meshA, meshB);

    const r1 = attachBakedLightmap(root, handle, { iblDiffuseScale: 0.3 });
    expect(r1.meshesUpdated).toBe(2);
    expect(r1.materialsUpdated).toBe(1);
    expect(r1.uv1Synthesized).toBe(1);
    expect(gNoUv1.getAttribute("uv1")).toBe(gNoUv1.getAttribute("uv"));
    expect(gHasUv1.getAttribute("uv1")).toBe(existingUv1);
    expect(mShared.lightMap).toBe(tex);
    expect(mShared.lightMapIntensity).toBeCloseTo(1.25, 5);
    expect(applyIblDiffuseScale(mShared).value).toBeCloseTo(0.3, 5);

    const r2 = attachBakedLightmap(root, handle, { intensity: 0.8, iblDiffuseScale: 0.65 });
    expect(r2.materialsUpdated).toBe(1);
    expect(mShared.lightMapIntensity).toBeCloseTo(0.8, 5);
    expect(applyIblDiffuseScale(mShared).value).toBeCloseTo(0.65, 5);

    r2.dispose();
    r1.dispose();
    expect(mShared.lightMap).toBeNull();

    const dirMat = applyDirectionalLightMap(new THREE.MeshStandardMaterial());
    const okMat = new THREE.MeshStandardMaterial();
    const okGeom = new THREE.PlaneGeometry(1, 1);
    okGeom.deleteAttribute("uv1");
    const okMesh = new THREE.Mesh(okGeom, okMat);
    const dirMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), dirMat);
    const mixedRoot = new THREE.Group();
    mixedRoot.add(okMesh, dirMesh);
    expect(() => attachBakedLightmap(mixedRoot, handle, { cloneMaterials: true, iblDiffuseScale: 0.4 })).toThrow(
      /directional-lightmap/,
    );
    expect(okMesh.material).toBe(okMat);
    expect(okMat.lightMap).toBeNull();
    expect(okGeom.getAttribute("uv1")).toBeUndefined();
    expect(hasMaterialHook(okMat, "room-ibl-diffuse")).toBe(false);

    const noIblBind = attachBakedLightmap(okMesh, handle);
    applyIblDiffuseScale(okMat, 0.4).value = 0.4;
    noIblBind.dispose();
    expect(okMat.lightMap).toBeNull();
    expect(hasMaterialHook(okMat, "room-ibl-diffuse")).toBe(true);
    expect(applyIblDiffuseScale(okMat).value).toBeCloseTo(0.4, 5);

    gNoUv1.dispose();
    gHasUv1.dispose();
    okGeom.dispose();
    okMat.dispose();
    mShared.dispose();
    dirMat.dispose();
    dirMesh.geometry.dispose();
    handle.dispose();
  });

  test("loadBakedLightmap guards CompressedTexture (KTX2) mipmaps and flipY for 1-mip and multi-mip textures", async () => {
    const prevLoader = getSurfaceTextureLoader();
    const makeCompressed = (mipCount: number) => {
      const mips = Array.from({ length: mipCount }, (_, i) => ({
        data: new Uint8Array(Math.max(4, 16 >> (i * 2))),
        width: Math.max(1, 4 >> i),
        height: Math.max(1, 4 >> i),
      }));
      const tex = new THREE.CompressedTexture(mips as unknown as THREE.CompressedTexture["mipmaps"], 4, 4);
      tex.flipY = false;
      return tex;
    };

    let nextTex = makeCompressed(1);
    const stubLoader = {
      loadAsync: async () => nextTex,
    } as unknown as KTX2Loader;
    setSurfaceTextureLoader(stubLoader);

    try {
      const single = await loadBakedLightmap("https://example.invalid/lm-1mip.ktx2");
      expect(single.format).toBe("ktx2");
      expect(single.texture.generateMipmaps).toBe(false);
      expect(single.texture.minFilter).toBe(THREE.LinearFilter);
      expect(single.texture.flipY).toBe(false);
      single.dispose();

      nextTex = makeCompressed(3);
      const multi = await loadBakedLightmap("https://example.invalid/lm-3mip.ktx2");
      expect(multi.texture.generateMipmaps).toBe(false);
      expect(multi.texture.minFilter).toBe(THREE.LinearMipmapLinearFilter);
      multi.dispose();

      nextTex = makeCompressed(3);
      const multiDisabled = await loadBakedLightmap("https://example.invalid/lm-3mip.ktx2", {
        generateMipmaps: false,
      });
      expect(multiDisabled.texture.generateMipmaps).toBe(false);
      expect(multiDisabled.texture.minFilter).toBe(THREE.LinearFilter);
      multiDisabled.dispose();
    } finally {
      clearSurfaceTextureLoader(stubLoader, prevLoader);
    }
  });

  test("cloneMaterials disposes cloned materials while preserving caller-owned shared material and handle", () => {
    const tex = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
    let handleDisposed = false;
    const handle: BakedLightmapHandle = {
      texture: tex,
      format: "exr",
      intensity: 1,
      dispose: () => {
        handleDisposed = true;
        tex.dispose();
      },
    };
    const sharedMat = new THREE.MeshStandardMaterial({ color: 0xabcdef });
    let sharedDisposeCount = 0;
    const origDispose = sharedMat.dispose.bind(sharedMat);
    sharedMat.dispose = () => {
      sharedDisposeCount++;
      origDispose();
    };
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), sharedMat);
    const res = attachBakedLightmap(mesh, handle, { cloneMaterials: true, iblDiffuseScale: 0.25 });
    expect(mesh.material).not.toBe(sharedMat);
    const clonedMat = mesh.material as THREE.MeshStandardMaterial;
    expect(clonedMat.lightMap).toBe(tex);
    expect(sharedMat.lightMap).toBeNull();

    res.dispose();
    expect(mesh.material).toBe(sharedMat);
    expect(sharedDisposeCount).toBe(0);
    expect(handleDisposed).toBe(false);

    mesh.geometry.dispose();
    sharedMat.dispose();
    handle.dispose();
  });
});

describe("real Chrome WebGL2 lightmap orientation & mipmap guards", () => {
  let page: Awaited<ReturnType<typeof openPage>>;
  let exrBytes: Uint8Array;
  let hdrBytes: Uint8Array;
  let pngBytes: Uint8Array;

  beforeAll(async () => {
    exrBytes = encodeOpenExrHalfRgba(8, 8, true);
    hdrBytes = encodeRgbeHdrTopBright(8, 8);
    pngBytes = await encodePngTopBright(8, 8);

    page = await openPage(join(import.meta.dir, "gpu/baku-lightmap-page.ts"), (req) => {
      const p = new URL(req.url).pathname;
      if (p === "/fixtures/top-bright.exr") {
        return new Response(exrBytes, { headers: { "content-type": "application/octet-stream" } });
      }
      if (p === "/fixtures/top-bright.hdr") {
        return new Response(hdrBytes, { headers: { "content-type": "application/octet-stream" } });
      }
      if (p === "/fixtures/top-bright.png") {
        return new Response(pngBytes, { headers: { "content-type": "image/png" } });
      }
      return undefined;
    });
  }, 60_000);

  afterAll(() => page?.close());

  test("EXR, PNG, and HDR lightmaps all place bright quadrant at TOP of glTF top-origin uv1 quad", async () => {
    const exr = await page.run<{
      w: number;
      rgb: string;
      glErrors: number[];
      texInfo: { flipY: boolean; isHalfFloatType: boolean; uv1Synthesized: number };
    }>(`renderLightmapQuad("/fixtures/top-bright.exr", { iblDiffuseScale: 0.35 })`);

    expect(exr.glErrors).toEqual([]);
    expect(exr.texInfo.flipY).toBe(true);
    expect(exr.texInfo.isHalfFloatType).toBe(true);
    expect(exr.texInfo.uv1Synthesized).toBe(1);
    const exrImg = decodeRgb(exr.rgb, exr.w);
    expect(exrImg.meanLuma(16, 8, 112, 52)).toBeGreaterThan(180);
    expect(exrImg.meanLuma(16, 76, 112, 120)).toBeLessThan(20);

    const png = await page.run<{
      w: number;
      rgb: string;
      glErrors: number[];
      texInfo: { flipY: boolean };
    }>(`renderLightmapQuad("/fixtures/top-bright.png")`);

    expect(png.glErrors).toEqual([]);
    expect(png.texInfo.flipY).toBe(false);
    const pngImg = decodeRgb(png.rgb, png.w);
    expect(pngImg.meanLuma(16, 8, 112, 52)).toBeGreaterThan(180);
    expect(pngImg.meanLuma(16, 76, 112, 120)).toBeLessThan(20);

    const hdr = await page.run<{
      w: number;
      rgb: string;
      glErrors: number[];
      texInfo: { flipY: boolean };
    }>(`renderLightmapQuad("/fixtures/top-bright.hdr")`);

    expect(hdr.glErrors).toEqual([]);
    expect(hdr.texInfo.flipY).toBe(false);
    const hdrImg = decodeRgb(hdr.rgb, hdr.w);
    expect(hdrImg.meanLuma(16, 8, 112, 52)).toBeGreaterThan(180);
    expect(hdrImg.meanLuma(16, 76, 112, 120)).toBeLessThan(20);
  }, 30_000);

  test("FloatType and HalfFloatType mipmap guards emit zero WebGL GL_INVALID_OPERATION errors", async () => {
    const floatRes = await page.run<{
      glErrors: number[];
      texInfo: { generateMipmaps: boolean; isLinearFilter: boolean; isFloatType: boolean };
    }>(
      `renderLightmapQuad("/fixtures/top-bright.exr", { dataType: 1015, generateMipmaps: true, useRenderer: true })`,
    );
    expect(floatRes.glErrors).toEqual([]);
    expect(floatRes.texInfo.isFloatType).toBe(true);
    expect(floatRes.texInfo.generateMipmaps).toBe(false);
    expect(floatRes.texInfo.isLinearFilter).toBe(true);

    const halfNoRenderer = await page.run<{
      glErrors: number[];
      texInfo: { generateMipmaps: boolean; isLinearFilter: boolean; isHalfFloatType: boolean };
    }>(
      `renderLightmapQuad("/fixtures/top-bright.exr", { generateMipmaps: true, useRenderer: false })`,
    );
    expect(halfNoRenderer.glErrors).toEqual([]);
    expect(halfNoRenderer.texInfo.isHalfFloatType).toBe(true);
    expect(halfNoRenderer.texInfo.generateMipmaps).toBe(false);
    expect(halfNoRenderer.texInfo.isLinearFilter).toBe(true);

    const halfWithRenderer = await page.run<{
      glErrors: number[];
      texInfo: { isHalfFloatType: boolean };
    }>(
      `renderLightmapQuad("/fixtures/top-bright.exr", { generateMipmaps: true, useRenderer: true })`,
    );
    expect(halfWithRenderer.glErrors).toEqual([]);
    expect(halfWithRenderer.texInfo.isHalfFloatType).toBe(true);
  }, 30_000);
});
