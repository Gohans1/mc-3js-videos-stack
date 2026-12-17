import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  bc3ByteLength,
  createCompressedOrFallbackTexture,
  decodeBC3,
  encodeBC3,
  supportsBC3,
} from "../src/bc3";
import { buildPreservedFoliageMips } from "../src/foliage-mips";
import { createFoldedGrassBladeGeometry, createForest } from "../src/grass";
import {
  bakeCanopySkylightVertexColors,
  bakeOctahedralImpostorAtlas,
  buildOctahedralImpostorForest,
} from "../src/impostor-octahedral";
import { hasMaterialHook } from "../src/material-hooks";
import {
  applyLeafLighting,
  bleedLeaves,
  createBedTexture,
  createFoliageMaterial,
  createRiverWater,
} from "../src/nature";
import { applyFoliageCutout } from "../src/shaders";

function makeStubRenderer(
  opts: {
    w?: number;
    h?: number;
    bc3?: boolean;
    bc3Srgb?: boolean;
    readback?: boolean;
    onCaptureMesh?: (mesh: THREE.Mesh) => void;
  } = {},
) {
  let w = opts.w ?? 640;
  let h = opts.h ?? 360;
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  const renderer = {
    capabilities: { maxTextureSize: 4096, isWebGL2: true, logarithmicDepthBuffer: false },
    extensions: {
      has: (name: string) =>
        Boolean(
          (opts.bc3 && name === "WEBGL_compressed_texture_s3tc") ||
            (opts.bc3Srgb && name === "WEBGL_compressed_texture_s3tc_srgb"),
        ),
    },
    shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
    xr: { enabled: false },
    autoClear: true,
    getDrawingBufferSize: (out: THREE.Vector2) => out.set(w, h),
    getRenderTarget: () => currentTarget,
    setRenderTarget(t: THREE.WebGLRenderTarget | null) { currentTarget = t; },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (out: THREE.Color) => out.set(0x000000),
    getClearAlpha: () => 1,
    setClearColor() {},
    clear() {},
    render(scene: THREE.Scene) {
      if (opts.onCaptureMesh) {
        scene.traverse((obj) => { if (obj instanceof THREE.Mesh) opts.onCaptureMesh!(obj); });
      }
    },
    ...(opts.readback
      ? {
          readRenderTargetPixels(
            _rt: THREE.WebGLRenderTarget, _x: number, _y: number, rw: number, rh: number,
            buf: Uint8Array, _activeCubeFace?: number, textureIndex?: number,
          ) {
            for (let i = 0; i < rw * rh; i++) {
              const o = i * 4;
              if (textureIndex === 1) { buf[o] = 128; buf[o + 1] = 128; buf[o + 2] = 120; buf[o + 3] = 200; }
              else { buf[o] = 72; buf[o + 1] = 132; buf[o + 2] = 56; buf[o + 3] = 255; }
            }
          },
        }
      : {}),
  } as unknown as THREE.WebGLRenderer;
  return { renderer, resize(nw: number, nh: number) { w = nw; h = nh; } };
}

function makeFakeShader(mat: THREE.Material, isStandard = true): THREE.WebGLProgramParametersWithUniforms {
  const shader = {
    uniforms: {},
    vertexShader: isStandard ? THREE.ShaderLib.standard.vertexShader : THREE.ShaderLib.depth.vertexShader,
    fragmentShader: isStandard
      ? THREE.ShaderLib.standard.fragmentShader
      : THREE.ShaderLib.depth.fragmentShader,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

describe("SamG Phase 2B foliage, impostor, BC3, and water upgrades", () => {
  test("bc3 encodes/decodes RGBA8 blocks and falls back cleanly on SwiftShader or non-4x sizes", () => {
    const w = 16;
    const h = 16;
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const inside = x >= 2 && x <= 13 && y >= 2 && y <= 13;
        rgba[i] = inside ? 40 + x * 10 : 0;
        rgba[i + 1] = inside ? 150 + y * 5 : 0;
        rgba[i + 2] = inside ? 60 : 0;
        rgba[i + 3] = inside ? (x === 2 ? 128 : 255) : 0;
      }
    }
    expect(bc3ByteLength(w, h)).toBe(256);
    const encoded = encodeBC3(rgba, w, h);
    expect(encoded.byteLength).toBe(256);
    const decoded = decodeBC3(encoded, w, h);
    expect(decoded.byteLength).toBe(rgba.byteLength);
    expect(decoded[(5 * w + 5) * 4 + 3]).toBe(255);
    expect(decoded[3]).toBe(0);
    expect(Math.abs(decoded[(5 * w + 5) * 4 + 1]! - rgba[(5 * w + 5) * 4 + 1]!)).toBeLessThanOrEqual(8);

    const { renderer: s3tcRenderer } = makeStubRenderer({ bc3: true });
    const { renderer: s3tcSrgbRenderer } = makeStubRenderer({ bc3: true, bc3Srgb: true });
    const { renderer: swiftRenderer } = makeStubRenderer({ bc3: false });
    expect(supportsBC3(null)).toBe(false);
    expect(supportsBC3(swiftRenderer)).toBe(false);
    expect(supportsBC3(s3tcRenderer)).toBe(true);
    expect(supportsBC3(s3tcRenderer, true)).toBe(false);
    expect(supportsBC3(s3tcSrgbRenderer, true)).toBe(true);

    const srgbFallback = createCompressedOrFallbackTexture(rgba, w, h, s3tcRenderer, {
      colorSpace: THREE.SRGBColorSpace,
    });
    expect(srgbFallback).toBeInstanceOf(THREE.DataTexture);
    const srgbCompressed = createCompressedOrFallbackTexture(rgba, w, h, s3tcSrgbRenderer, {
      colorSpace: THREE.SRGBColorSpace,
    });
    expect(srgbCompressed).toBeInstanceOf(THREE.CompressedTexture);
    srgbFallback.dispose();
    srgbCompressed.dispose();

    const compressedTex = createCompressedOrFallbackTexture(rgba, w, h, s3tcRenderer);
    expect(compressedTex).toBeInstanceOf(THREE.CompressedTexture);
    expect(compressedTex.format).toBe(THREE.RGBA_S3TC_DXT5_Format);
    expect(compressedTex.userData.bc3Compressed).toBe(true);
    expect(compressedTex.userData.owned).toBe(true);

    const fallbackTex = createCompressedOrFallbackTexture(rgba, w, h, swiftRenderer);
    expect(fallbackTex).toBeInstanceOf(THREE.DataTexture);
    expect(fallbackTex.userData.bc3Compressed).toBe(false);
    expect(fallbackTex.userData.owned).toBe(true);

    const oddRgba = new Uint8Array(6 * 6 * 4).fill(255);
    const oddTex = createCompressedOrFallbackTexture(oddRgba, 6, 6, s3tcRenderer);
    expect(oddTex).toBeInstanceOf(THREE.DataTexture);

    compressedTex.dispose();
    fallbackTex.dispose();
    oddTex.dispose();
  });

  test("buildPreservedFoliageMips prepends level-0, preserves mip alpha coverage, and guards POT dimensions", () => {
    const size = 32;
    const rgba = new Uint8Array(size * size * 4);
    let level0Cov = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const on = (x + y) % 2 === 0;
        rgba[i] = on ? 60 : 10;
        rgba[i + 1] = on ? 180 : 40;
        rgba[i + 2] = on ? 50 : 10;
        rgba[i + 3] = on ? 220 : 0;
        if (on) level0Cov++;
      }
    }
    const tex4 = buildPreservedFoliageMips(rgba, size, size, { quadrants: 4, retainCrown: true });
    expect(tex4.generateMipmaps).toBe(false);
    expect(tex4.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(tex4.userData.preservedMips).toBe(true);
    expect(tex4.userData.owned).toBe(true);
    expect(tex4.mipmaps.length).toBe(6);
    expect(tex4.mipmaps[0]!.width).toBe(32);
    expect(tex4.mipmaps[0]!.data[3]).toBe(220);

    const mip2 = tex4.mipmaps[2]!.data as Uint8Array;
    let mip2Passed = 0;
    for (let i = 3; i < mip2.length; i += 4) {
      if (mip2[i]! >= Math.ceil(255 * 0.43)) mip2Passed++;
    }
    const mip2Frac = mip2Passed / (8 * 8);
    expect(mip2Frac).toBeGreaterThanOrEqual((level0Cov / (size * size)) * 0.7);
    expect(tex4.mipmaps[5]!.data[3]).toBeGreaterThanOrEqual(Math.ceil(255 * 0.43));

    const tex1 = buildPreservedFoliageMips(rgba, size, size, { quadrants: 1, retainCrown: true });
    expect(tex1.mipmaps.length).toBe(6);
    expect(tex1.mipmaps[5]!.data[3]).toBeGreaterThanOrEqual(Math.ceil(255 * 0.43));

    expect(() => buildPreservedFoliageMips(new Uint8Array(24 * 24 * 4), 24, 24)).toThrow(RangeError);
    expect(() => buildPreservedFoliageMips(new Uint8Array(4 * 4 * 4), 4, 4)).toThrow(RangeError);
    tex4.dispose();
    tex1.dispose();
  });

  test("impostor-octahedral uses MeshStandardMaterial + DoubleSide shadowSide + depth/distance ShaderMaterials + canopy bake", () => {
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.25, 2, 6),
      new THREE.MeshStandardMaterial({ color: 0x5c4028 }),
    );
    const crownGeo = new THREE.IcosahedronGeometry(1.5, 2);
    crownGeo.translate(0, 2.4, 0);
    bakeCanopySkylightVertexColors(crownGeo, { wood: trunk.geometry, radius: 0.05, density: 0.9 });
    const colorAttr = crownGeo.getAttribute("color");
    expect(colorAttr.itemSize).toBe(3);

    const posAttr = crownGeo.getAttribute("position");
    let topSum = 0;
    let topCount = 0;
    let botSum = 0;
    let botCount = 0;
    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i);
      if (y > 3.2) {
        topSum += colorAttr.getX(i);
        topCount++;
      } else if (y < 1.6) {
        botSum += colorAttr.getX(i);
        botCount++;
      }
    }
    expect(topSum / topCount).toBeGreaterThan(botSum / botCount);

    const crown = new THREE.Mesh(
      crownGeo,
      new THREE.MeshStandardMaterial({ color: 0x3b6e2e, alphaTest: 0.4 }),
    );
    crown.name = "leaf";
    crown.position.set(0, 1.8, 0);
    tree.add(trunk, crown);

    const captureVertexColors: boolean[] = [];
    let sawOffsetMatrix = false;
    const { renderer } = makeStubRenderer({
      bc3: true,
      readback: true,
      onCaptureMesh(m) {
        if (m.material instanceof THREE.ShaderMaterial && "uCapLeaf" in m.material.uniforms) {
          captureVertexColors.push(m.material.vertexColors);
          if (m.matrix.elements[13]! > 1.5) sawOffsetMatrix = true;
        }
      },
    });
    const atlas = bakeOctahedralImpostorAtlas(renderer, tree, { grid: 5, tile: 32, leafMask: true });
    expect(atlas.size).toBe(160);
    expect(atlas.center.y).toBeGreaterThan(2.2);
    expect(captureVertexColors).toContain(true);
    expect(captureVertexColors).toContain(false);
    expect(sawOffsetMatrix).toBe(true);
    expect(atlas.colourFormat).toBe("bc3");
    expect(atlas.pigment).toBeInstanceOf(THREE.CompressedTexture);
    expect((atlas.details.image as { data: Uint8Array }).data[2]).toBe(120);

    const forest = buildOctahedralImpostorForest(
      renderer,
      atlas,
      [
        { x: 0, y: 0, z: 0, scale: 1 },
        { x: 5, y: 0, z: -3, turn: 1.1, scaleX: 1.2, scaleY: 0.9, scaleZ: 1.2 },
      ],
      { windStrength: 0.4 },
    );

    expect(forest.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(forest.material.shadowSide).toBe(THREE.DoubleSide);
    expect(forest.customDepthMaterial).toBeInstanceOf(THREE.ShaderMaterial);
    expect(forest.customDistanceMaterial).toBeInstanceOf(THREE.ShaderMaterial);
    expect(forest.mesh.customDepthMaterial).toBe(forest.customDepthMaterial);
    expect(forest.mesh.customDistanceMaterial).toBe(forest.customDistanceMaterial);

    const pbrShader = makeFakeShader(forest.material, true);
    expect(pbrShader.fragmentShader).toContain("uniform mat4 projectionMatrix;");
    expect(pbrShader.fragmentShader).toContain("gl_FragDepth");
    expect(pbrShader.vertexShader).toContain("impComputeWindLean(impWorld)");
    expect(pbrShader.vertexShader).toContain("impMv[1] += impMv[0] * impLean.x + impMv[2] * impLean.y;");

    expect(forest.customDepthMaterial.vertexShader).toContain("impComputeWindLean(impWorld)");
    expect(forest.customDepthMaterial.vertexShader).toContain("USE_INSTANCING_COLOR");
    expect(forest.customDepthMaterial.vertexShader).toContain("vImpTint.r < 0.0");
    expect(forest.customDepthMaterial.vertexShader).toContain("mv[1] += mv[0] * impLean.x + mv[2] * impLean.y;");
    expect(forest.customDepthMaterial.fragmentShader).toContain("projectionMatrix[3][3] > 0.5");
    expect(forest.customDepthMaterial.fragmentShader).toContain("USE_REVERSED_DEPTH_BUFFER");
    expect(forest.customDistanceMaterial.fragmentShader).toContain("projectionMatrix[3][3] > 0.5");
    expect(forest.customDistanceMaterial.fragmentShader).toContain("gl_FragDepth");

    forest.update(2.2, 0.8);
    expect(forest.uniforms.uTime!.value).toBe(2.2);
    expect(forest.uniforms.uWindStrength!.value).toBe(0.8);

    let meshDisposed = 0;
    const origMeshDispose = forest.mesh.dispose.bind(forest.mesh);
    forest.mesh.dispose = () => {
      meshDisposed++;
      origMeshDispose();
    };
    forest.dispose();
    expect(meshDisposed).toBe(1);
    atlas.dispose();
    trunk.geometry.dispose();
    (trunk.material as THREE.Material).dispose();
    crownGeo.dispose();
    (crown.material as THREE.Material).dispose();
  });

  test("createRiverWater attaches resize-safe FloatType reflection DepthTexture and exact oblique inverse", () => {
    const scene = new THREE.Scene();
    const { renderer, resize } = makeStubRenderer({ w: 800, h: 450 });
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.2, 120);
    cam.position.set(0, 4, 12);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    const bed = createBedTexture({ x: [-10, 10], z: [-10, 10] }, [4, 4], () => ({
      bed: -2,
      flowX: 0.2,
      flowZ: 0.1,
      river: 1,
    }));
    const geo = new THREE.PlaneGeometry(20, 20).rotateX(-Math.PI / 2);
    const water = createRiverWater({ geometry: geo, bed });
    scene.add(water.mesh);

    water.prepare(renderer, scene, cam);
    const reflTex = water.uniforms.tReflect!.value as THREE.Texture;
    const reflDepth1 = water.uniforms.tReflectDepth!.value as THREE.DepthTexture;
    expect(reflTex.generateMipmaps).toBe(false);
    expect(reflTex.minFilter).toBe(THREE.LinearFilter);
    expect(reflDepth1).toBeInstanceOf(THREE.DepthTexture);
    expect(reflDepth1.type).toBe(THREE.FloatType);
    expect([reflDepth1.image.width, reflDepth1.image.height]).toEqual([480, 270]);

    const uReflect = water.uniforms.uReflectMatrix!.value as THREE.Matrix4;
    const uReflectInv = water.uniforms.uReflectViewProjInverse!.value as THREE.Matrix4;
    const mirrorCam = new THREE.PerspectiveCamera();
    mirrorCam.copy(cam, false);
    mirrorCam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * 1.16));
    mirrorCam.clearViewOffset();
    mirrorCam.updateProjectionMatrix();
    const worldMat = new THREE.Matrix4().makeScale(1, -1, 1).multiply(cam.matrixWorld).multiply(new THREE.Matrix4().makeScale(1, -1, 1));
    worldMat.decompose(mirrorCam.position, mirrorCam.quaternion, mirrorCam.scale);
    mirrorCam.updateMatrixWorld(true);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.02).applyMatrix4(mirrorCam.matrixWorldInverse);
    const clipPlane = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const pe = mirrorCam.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(clipPlane.x) + pe[8]!) / pe[0]!, (Math.sign(clipPlane.y) + pe[9]!) / pe[5]!, -1, (1 + pe[10]!) / pe[14]!);
    clipPlane.multiplyScalar(2 / clipPlane.dot(q));
    pe[2] = clipPlane.x; pe[6] = clipPlane.y; pe[10] = clipPlane.z + 1; pe[14] = clipPlane.w;
    const worldPt = new THREE.Vector4(2.5, 3.2, -4.0, 1.0);
    const uvClip = worldPt.clone().applyMatrix4(uReflect);
    const uv = new THREE.Vector2(uvClip.x / uvClip.w, uvClip.y / uvClip.w);
    const obliqueClip = worldPt.clone().applyMatrix4(mirrorCam.matrixWorldInverse).applyMatrix4(mirrorCam.projectionMatrix);
    const depth = (obliqueClip.z / obliqueClip.w) * 0.5 + 0.5;
    const back = new THREE.Vector4(uv.x * 2 - 1, uv.y * 2 - 1, depth * 2 - 1, 1).applyMatrix4(uReflectInv);
    back.divideScalar(back.w);
    expect([back.x, back.y, back.z].map((v) => Number(v.toFixed(3)))).toEqual([2.5, 3.2, -4]);

    let depthDisposed = 0;
    const origDispose = reflDepth1.dispose.bind(reflDepth1);
    reflDepth1.dispose = () => {
      depthDisposed++;
      origDispose();
    };
    resize(1280, 720);
    water.prepare(renderer, scene, cam);
    const reflDepth2 = water.uniforms.tReflectDepth!.value as THREE.DepthTexture;
    expect(depthDisposed).toBe(1);
    expect(reflDepth2).not.toBe(reflDepth1);
    expect([reflDepth2.image.width, reflDepth2.image.height]).toEqual([768, 432]);

    const frag = water.mesh.material.fragmentShader;
    expect(frag).toContain("waterCellFw");
    expect(frag).toContain("if (cHit.w > 1e-4)");
    expect(frag).toContain("textureLod(tReflect, uvTap, 0.0)");
    expect(frag).toContain("26.0");

    water.dispose();
    geo.dispose();
    bed.texture.dispose();
  });

  test("createFoliageMaterial, applyLeafLighting, bleedLeaves preserveMips, and windBend compose cleanly", () => {
    const preserved = buildPreservedFoliageMips(new Uint8Array(16 * 16 * 4).fill(200), 16, 16);
    const foliage = createFoliageMaterial({ leaf: true, map: preserved, grain: 0.5 });
    const cutout = applyFoliageCutout(foliage.material, { radius: 0.2 });
    const shader = makeFakeShader(foliage.material, true);

    expect(shader.fragmentShader).toContain("/*fs-after:alphatest_fragment*/");
    expect(shader.fragmentShader).not.toContain("+ lod * 0.28");
    expect(shader.fragmentShader).toContain("if (!gl_FrontFacing");
    expect(shader.fragmentShader).toContain("smoothstep(0.0, 0.5, dot(geometryNormal, geometryViewDir))");
    expect(shader.fragmentShader.match(/getShadow\(/g)?.length ?? 0).toBe(2);
    expect(shader.vertexShader).toContain("sign(det2)");

    cutout.dispose();
    foliage.dispose();
    preserved.dispose();

    const stdMat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
    applyLeafLighting(stdMat, { underside: "#d8efc0", undersideMix: 0.4, transmission: 0.9 });
    const stdShader = makeFakeShader(stdMat, true);
    expect(stdShader.fragmentShader).toContain("uLeafUndersideColor");
    expect(stdShader.fragmentShader).toContain("uLeafTransmission");
    stdMat.dispose();

    const rawBytes = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < rawBytes.length; i += 4) {
      rawBytes[i] = 50;
      rawBytes[i + 1] = 170;
      rawBytes[i + 2] = 60;
      rawBytes[i + 3] = i % 8 === 0 ? 255 : 0;
    }
    const rawDataTex = new THREE.DataTexture(rawBytes, 16, 16, THREE.RGBAFormat);
    const leafMat = new THREE.MeshStandardMaterial({ name: "birch_leaves", map: rawDataTex, alphaTest: 0.4 });
    const group = new THREE.Group().add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), leafMat));
    bleedLeaves(group, { preserveMips: true, quadrants: 1 });
    expect(leafMat.map).toBeInstanceOf(THREE.DataTexture);
    expect(leafMat.map).not.toBe(rawDataTex);
    expect(leafMat.map!.userData.preservedMips).toBe(true);
    leafMat.map!.dispose();
    leafMat.dispose();
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  });

  test("createFoldedGrassBladeGeometry builds V-folded 3-column blades and createForest uses addMaterialHook", () => {
    const blade = createFoldedGrassBladeGeometry({ segments: 4, fold: 0.41, width: 0.06, height: 0.5 });
    const pos = blade.getAttribute("position");
    const nor = blade.getAttribute("normal");
    const col = blade.getAttribute("color");
    const idx = blade.getIndex()!;
    expect(pos.count).toBe(19);
    expect(idx.count / 3).toBe(22);
    expect(col.itemSize).toBe(3);
    expect(pos.getZ(4)).toBeLessThan(pos.getZ(3));
    expect(pos.getZ(4)).toBeLessThan(pos.getZ(5));
    expect(nor.getX(3)).toBeLessThan(0);
    expect(nor.getX(5)).toBeGreaterThan(0);
    blade.dispose();

    const highFold = createFoldedGrassBladeGeometry({ fold: 0.9, bend: 0, twist: 0 });
    const hPos = highFold.getAttribute("position");
    const hNor = highFold.getAttribute("normal");
    const hIdx = highFold.getIndex()!;
    const hA = new THREE.Vector3().fromBufferAttribute(hPos, hIdx.getX(0));
    const hB = new THREE.Vector3().fromBufferAttribute(hPos, hIdx.getX(1));
    const hC = new THREE.Vector3().fromBufferAttribute(hPos, hIdx.getX(2));
    const hFaceN = hB.clone().sub(hA).cross(hC.clone().sub(hA)).normalize();
    const hVertN = new THREE.Vector3().fromBufferAttribute(hNor, hIdx.getX(0));
    expect(hFaceN.dot(hVertN)).toBeGreaterThan(0.9);
    highFold.dispose();

    const twisted = createFoldedGrassBladeGeometry({
      segments: 4,
      fold: 0.41,
      twist: Math.PI / 2,
      bend: 0.4,
    });
    const tPos = twisted.getAttribute("position");
    const tNor = twisted.getAttribute("normal");
    const tIdx = twisted.getIndex()!;
    const spineTan = new THREE.Vector3(
      tPos.getX(10) - tPos.getX(7),
      tPos.getY(10) - tPos.getY(7),
      tPos.getZ(10) - tPos.getZ(7),
    ).normalize();
    const midNor = new THREE.Vector3(tNor.getX(10), tNor.getY(10), tNor.getZ(10));
    expect(Math.abs(spineTan.dot(midNor))).toBeLessThan(0.05);
    const pa = new THREE.Vector3().fromBufferAttribute(tPos, tIdx.getX(0));
    const pb = new THREE.Vector3().fromBufferAttribute(tPos, tIdx.getX(1));
    const pc = new THREE.Vector3().fromBufferAttribute(tPos, tIdx.getX(2));
    const faceN = pb.clone().sub(pa).cross(pc.clone().sub(pa)).normalize();
    const vertN = new THREE.Vector3().fromBufferAttribute(tNor, tIdx.getX(1));
    expect(faceN.dot(vertN)).toBeGreaterThan(0.7);
    twisted.dispose();

    const forest = createForest({ count: 4, impostorAtlasSize: 128, impostorGridSize: 4 });
    const leafMat = forest.leaves.material as THREE.MeshStandardMaterial;
    expect(hasMaterialHook(leafMat, "film-stage-forest-leaves")).toBe(true);
    const cloned = leafMat.clone();
    expect(hasMaterialHook(cloned, "film-stage-forest-leaves")).toBe(true);
    cloned.dispose();
    forest.dispose();
  });
});
