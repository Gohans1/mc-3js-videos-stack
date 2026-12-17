import { describe, expect, test } from "bun:test";
import { hasMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";

import { createWovenDrape } from "../src/cloth";
import { createOpenBook, createWaxSeal, turnLeaf } from "../src/documents";
import {
  createKageLacquerTextures,
  createKageShojiTexture,
  createKageStoneTextures,
  createKageWoodTextures,
} from "../src/materials";
import { computeBlindHalfProjY, createVenetianBlinds } from "../src/office";
import { createFishSchool } from "../src/swarm";
import { createProceduralBird } from "../src/wildlife";

function readCanvasPixels(tex: THREE.Texture): Uint8ClampedArray {
  const canvas = tex.image as {
    width: number;
    height: number;
    getContext: (id: "2d") => CanvasRenderingContext2D | null;
  };
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Missing 2d context");
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

function measureChannelSpread(data: Uint8ClampedArray, offset: number): number {
  let min = 255;
  let max = 0;
  for (let i = offset; i < data.length; i += 4) {
    const v = data[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return max - min;
}

function measureRowArcLength(geo: THREE.BufferGeometry, nx: number): number {
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  let total = 0;
  for (let i = 0; i < nx; i++) {
    const dx = pos.getX(i + 1) - pos.getX(i);
    const dy = pos.getY(i + 1) - pos.getY(i);
    const dz = pos.getZ(i + 1) - pos.getZ(i);
    total += Math.hypot(dx, dy, dz);
  }
  return total;
}

function measureOutwardWindingRatio(geo: THREE.BufferGeometry): { flipped: number; total: number } {
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const nrm = geo.getAttribute("normal") as THREE.BufferAttribute;
  const idx = geo.getIndex();
  if (!idx) return { flipped: 0, total: 0 };
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const faceN = new THREE.Vector3();
  const attrN = new THREE.Vector3();
  let flipped = 0;
  const total = Math.floor(idx.count / 3);
  for (let t = 0; t < total; t++) {
    const i0 = idx.getX(t * 3);
    const i1 = idx.getX(t * 3 + 1);
    const i2 = idx.getX(t * 3 + 2);
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    faceN.crossVectors(ab, ac);
    if (faceN.lengthSq() < 1e-18) continue;
    faceN.normalize();
    attrN
      .fromBufferAttribute(nrm, i0)
      .add(new THREE.Vector3().fromBufferAttribute(nrm, i1))
      .add(new THREE.Vector3().fromBufferAttribute(nrm, i2))
      .normalize();
    if (faceN.dot(attrN) < 0.5) flipped++;
  }
  return { flipped, total };
}

describe("MengTo film-props upgrades", () => {
  test("turnLeaf preserves arc length without stretching and createOpenBook setTurn is seek-independent", () => {
    const plane = new THREE.PlaneGeometry(0.32, 0.44, 40, 1);
    turnLeaf(plane, 0);
    expect(measureRowArcLength(plane, 40)).toBeCloseTo(0.32, 4);
    expect((plane.getAttribute("position") as THREE.BufferAttribute).getX(40)).toBeCloseTo(0.32, 4);

    turnLeaf(plane, 0.5);
    expect(measureRowArcLength(plane, 40)).toBeCloseTo(0.32, 4);
    const midPos = plane.getAttribute("position") as THREE.BufferAttribute;
    expect(midPos.getZ(20)).toBeGreaterThan(0.08);

    turnLeaf(plane, 1);
    expect(measureRowArcLength(plane, 40)).toBeCloseTo(0.32, 4);
    expect((plane.getAttribute("position") as THREE.BufferAttribute).getX(40)).toBeCloseTo(-0.32, 4);
    plane.dispose();

    const book = createOpenBook({ writeText: "Verified" });
    book.setTurn(0.45);
    const leafFront = book.group.getObjectByName("OpenBookTurnLeafFront") as THREE.Mesh;
    const leafBack = book.group.getObjectByName("OpenBookTurnLeafBack") as THREE.Mesh;
    expect(leafFront).toBeInstanceOf(THREE.Mesh);
    expect(leafBack).toBeInstanceOf(THREE.Mesh);
    expect(measureOutwardWindingRatio(leafFront.geometry).flipped).toBe(0);
    expect(measureOutwardWindingRatio(leafBack.geometry).flipped).toBe(0);
    const snap45 = Float32Array.from((leafFront.geometry.getAttribute("position") as THREE.BufferAttribute).array);

    book.setTurn(1.0);
    expect(measureOutwardWindingRatio(leafBack.geometry).flipped).toBe(0);
    const backNrm = leafBack.geometry.getAttribute("normal") as THREE.BufferAttribute;
    expect(backNrm.getZ(0)).toBeGreaterThan(0.9);

    book.setTurn(0.1);
    book.setTurn(0.45);
    expect(Array.from((leafFront.geometry.getAttribute("position") as THREE.BufferAttribute).array)).toEqual(
      Array.from(snap45),
    );
    expect(book.setWrite(0.5).x).toBeGreaterThan(0);
    book.dispose();
  });

  test("createWaxSeal builds 80x88 2-group geometry with morph normals and addMaterialHook SSS", () => {
    const seal = createWaxSeal();
    expect(seal.geometry.groups.length).toBe(2);
    expect(seal.geometry.getAttribute("position").count).toBeGreaterThan(81 * 89);
    const morphPos = seal.geometry.morphAttributes.position;
    const morphNrm = seal.geometry.morphAttributes.normal;
    expect(morphPos?.length).toBe(2);
    expect(morphNrm?.length).toBe(2);

    const nrm0 = morphNrm![0] as THREE.BufferAttribute;
    const len0 = Math.hypot(nrm0.getX(0), nrm0.getY(0), nrm0.getZ(0));
    expect(len0).toBeCloseTo(1, 3);

    const mats = seal.mesh.material as THREE.MeshPhysicalMaterial[];
    expect(mats.length).toBe(2);
    expect(hasMaterialHook(mats[0]!, "wax-seal-sss-face")).toBe(true);
    expect(hasMaterialHook(mats[1]!, "wax-seal-sss-rim")).toBe(true);
    expect(mats[0]!.depthWrite).toBe(true);

    const mockShader = {
      uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.physical.uniforms),
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    mats[0]!.onBeforeCompile(mockShader, {} as THREE.WebGLRenderer);
    expect(mockShader.uniforms.uWaxWorldSunDir).toBeDefined();
    expect(mockShader.uniforms.uWaxLocalSunDir).toBeDefined();
    expect(mockShader.fragmentShader).toContain("abs(waxD.x) < 1e-4");
    expect(mockShader.fragmentShader).toContain("viewMatrix * vec4(uWaxWorldSunDir, 0.0)");

    seal.mesh.rotation.y = Math.PI * 0.5;
    seal.mesh.updateMatrixWorld(true);
    seal.setSunDirection([0, 0, -1]);
    seal.setSunVisibility(0.35);
    const worldSun = (mockShader.uniforms.uWaxWorldSunDir!.value as THREE.Vector3);
    const localSun = (mockShader.uniforms.uWaxLocalSunDir!.value as THREE.Vector3);
    expect(worldSun.z).toBeCloseTo(-1, 5);
    expect(Math.abs(localSun.x)).toBeGreaterThan(0.95);
    expect(mockShader.uniforms.uWaxSunVis!.value).toBeCloseTo(0.35, 5);

    const callerTex = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1);
    callerTex.colorSpace = THREE.NoColorSpace;
    const callerSeal = createWaxSeal({ colorMap: callerTex });
    expect(callerTex.colorSpace).toBe(THREE.NoColorSpace);
    callerSeal.dispose();
    callerTex.dispose();

    seal.setPose(2.5, false);
    const a = seal.mesh.morphTargetInfluences![0]!;
    seal.setPose(0, true);
    expect(seal.mesh.morphTargetInfluences![0]).toBeCloseTo(0.48, 5);
    seal.setPose(2.5, false);
    expect(seal.mesh.morphTargetInfluences![0]).toBeCloseTo(a, 6);
    seal.dispose();
  });

  test("createFishSchool solves collision-free PBD motion and seeks deterministically", () => {
    const schoolA = createFishSchool({ count: 64, heroCount: 4, durationSec: 2, seed: 42 });
    const schoolB = createFishSchool({ count: 64, heroCount: 4, durationSec: 2, seed: 42 });

    expect(schoolA.stats.collisions).toBe(0);
    expect(schoolA.stats.minClearance).toBeGreaterThan(-1e-4);
    expect((schoolA.mesh.material as THREE.MeshPhysicalMaterial).color.getHex()).toBe(0xffffff);

    schoolA.update(1.35);
    const snapA = Float32Array.from(schoolA.mesh.instanceMatrix.array);
    schoolA.update(0.2);
    schoolA.update(1.35);
    expect(Array.from(schoolA.mesh.instanceMatrix.array)).toEqual(Array.from(snapA));

    schoolA.update(3.4);
    const snap34 = Float32Array.from(schoolA.mesh.instanceMatrix.array);
    schoolA.update(0.4);
    schoolA.update(3.4);
    expect(Array.from(schoolA.mesh.instanceMatrix.array)).toEqual(Array.from(snap34));

    const prevRight = Array.from({ length: 64 }, () => new THREE.Vector3());
    const currRight = new THREE.Vector3();
    const basisY = new THREE.Vector3();
    const basisZ = new THREE.Vector3();
    const mat4 = new THREE.Matrix4();
    let maxRollDeg = 0;
    let minDet = Infinity;
    for (let step = 0; step <= 180; step++) {
      schoolA.update(step / 60);
      for (let i = 0; i < 64; i++) {
        schoolA.mesh.getMatrixAt(i, mat4);
        minDet = Math.min(minDet, mat4.determinant());
        mat4.extractBasis(currRight, basisY, basisZ);
        currRight.normalize();
        if (step > 0) {
          const dot = THREE.MathUtils.clamp(prevRight[i]!.dot(currRight), -1, 1);
          const deg = THREE.MathUtils.radToDeg(Math.acos(dot));
          if (deg > maxRollDeg) maxRollDeg = deg;
        }
        prevRight[i]!.copy(currRight);
      }
    }
    expect(minDet).toBeGreaterThan(0);
    expect(maxRollDeg).toBeLessThan(15);

    schoolB.update(1.35);
    expect(Array.from(schoolB.mesh.instanceMatrix.array)).toEqual(Array.from(snapA));

    for (let i = 0; i < snapA.length; i++) {
      expect(Number.isFinite(snapA[i]!)).toBe(true);
    }

    schoolA.dispose();
    schoolB.dispose();
  });

  test("createVenetianBlinds exposes metadata and computeBlindHalfProjY matches 4-corner ray projection", () => {
    const blinds = createVenetianBlinds(1.4, 1.8, { pitch: 0.025, tiltRad: 0.4 });
    expect(blinds).toBeInstanceOf(THREE.Group);
    expect(blinds.slatDepth).toBeCloseTo(0.025, 6);
    expect(blinds.slatThickness).toBeCloseTo(0.0008, 6);
    expect(blinds.slatPitch).toBeCloseTo(0.025, 6);
    expect(blinds.tiltRad).toBeCloseTo(0.4, 6);
    expect(blinds.windowBounds.width).toBeCloseTo(1.4, 6);
    expect(blinds.windowBounds.drop).toBeCloseTo(1.8, 6);

    const flat = computeBlindHalfProjY(0.085, 0.044, 0, [-1, 0.47, -0.27], [-1, 0, 0]);
    expect(flat).toBeCloseTo(0.5 * (0.044 + 0.085 * 0.47), 4);

    const posZ = computeBlindHalfProjY(0.025, 0.0008, 0.4, [0, 0.5, 0.866], [0, 0, 1]);
    const negZ = computeBlindHalfProjY(0.025, 0.0008, 0.4, [0, 0.5, -0.866], [0, 0, -1]);
    const posX = computeBlindHalfProjY(0.025, 0.0008, 0.4, [0.866, 0.5, 0], [1, 0, 0]);
    const negX = computeBlindHalfProjY(0.025, 0.0008, 0.4, [-0.866, 0.5, 0], [-1, 0, 0]);
    const negSun = computeBlindHalfProjY(0.025, 0.0008, 0.4, [0, -0.5, -0.866], [0, 0, 1]);
    expect(posZ).toBeCloseTo(negZ, 6);
    expect(posZ).toBeCloseTo(posX, 6);
    expect(posZ).toBeCloseTo(negX, 6);
    expect(posZ).toBeCloseTo(negSun, 6);

    const inwardPos = computeBlindHalfProjY(0.025, 0.0008, 0.4, [0, 0.5, 0.866], [0, 0, -1], true);
    expect(inwardPos).toBeCloseTo(posZ, 6);

    const grazing = computeBlindHalfProjY(0.025, 0.0008, 0.4, [0, 1, 0], [0, 0, 1]);
    expect(Number.isFinite(grazing)).toBe(true);
    expect(grazing).toBeGreaterThan(0);
  });

  test("createWovenDrape preserves horizontal arc length, builds returned hem, and seeks cleanly", () => {
    const drape = createWovenDrape({
      fabric: "silk",
      width: 1.6,
      height: 1.4,
      nu: 48,
      nv: 32,
      weaveResolution: 128,
    });

    expect(drape.material.sheen).toBeGreaterThanOrEqual(0.0001);
    expect(drape.material.anisotropy).toBeGreaterThanOrEqual(0.0001);
    expect(hasMaterialHook(drape.material, "woven-drape-silk-2202")).toBe(true);

    drape.update(1.75, { wind: 0.7 });
    const geo = drape.mesh.geometry;
    expect(measureRowArcLength(geo, 48)).toBeCloseTo(1.6, 3);
    const winding = measureOutwardWindingRatio(geo);
    expect(winding.total).toBeGreaterThan(3000);
    expect(winding.flipped).toBe(0);

    const aoAttr = geo.getAttribute("aAO") as THREE.BufferAttribute;
    expect(aoAttr.getX(0)).toBeGreaterThan(0.3);
    expect(aoAttr.getX(0)).toBeLessThanOrEqual(1.0);

    const snap = Float32Array.from((geo.getAttribute("position") as THREE.BufferAttribute).array);
    drape.update(0.1, { wind: 0.1 });
    drape.update(1.75, { wind: 0.7 });
    expect(Array.from((geo.getAttribute("position") as THREE.BufferAttribute).array)).toEqual(Array.from(snap));

    drape.dispose();

    const linen = createWovenDrape({
      fabric: "linen",
      width: 1.2,
      height: 1.1,
      nu: 24,
      nv: 20,
      weaveResolution: 64,
    });
    expect(linen.fringe).toBeInstanceOf(THREE.LineSegments);
    linen.update(1.25, { wind: 0.6 });
    const fSnap = Float32Array.from((linen.fringe!.geometry.getAttribute("position") as THREE.BufferAttribute).array);
    linen.update(0.1, { wind: 0.1 });
    linen.update(1.25, { wind: 0.6 });
    expect(Array.from((linen.fringe!.geometry.getAttribute("position") as THREE.BufferAttribute).array)).toEqual(
      Array.from(fSnap),
    );
    linen.dispose();
  });

  test("Kage texture generators emit valid CanvasTextures with explicit NoColorSpace on data maps", () => {
    const wood = createKageWoodTextures({ size: 128, seed: 3 });
    const stone = createKageStoneTextures({ size: 128, seed: 17 });
    const lacquer = createKageLacquerTextures({ size: 128, seed: 5 });
    const shoji = createKageShojiTexture({ width: 128, height: 96 });

    expect(wood.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(wood.normal.colorSpace).toBe(THREE.NoColorSpace);
    expect(wood.rough.colorSpace).toBe(THREE.NoColorSpace);
    expect(stone.normal.colorSpace).toBe(THREE.NoColorSpace);
    expect(stone.rough.colorSpace).toBe(THREE.NoColorSpace);
    expect(lacquer.normal.colorSpace).toBe(THREE.NoColorSpace);
    expect(lacquer.rough.colorSpace).toBe(THREE.NoColorSpace);
    expect(shoji.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(shoji.normal.colorSpace).toBe(THREE.NoColorSpace);

    expect(measureChannelSpread(readCanvasPixels(wood.map), 0)).toBeGreaterThan(15);
    expect(measureChannelSpread(readCanvasPixels(stone.normal), 0)).toBeGreaterThan(10);
    expect(measureChannelSpread(readCanvasPixels(lacquer.rough), 0)).toBeGreaterThan(20);
    expect(measureChannelSpread(readCanvasPixels(shoji.map), 3)).toBeGreaterThan(100);

    wood.dispose();
    stone.dispose();
    lacquer.dispose();
    shoji.dispose();
  });

  test("createProceduralBird grounds perch toes, expands wingspan in flight, and exposes 2 eye targets", () => {
    const wagtail = createProceduralBird();
    const boundsAt = (time: number, flight: number): THREE.Box3 => {
      wagtail.pose(time, flight);
      wagtail.bird.updateMatrixWorld(true);
      return new THREE.Box3().setFromObject(wagtail.bird, true);
    };

    const perched = boundsAt(0, 0);
    const rest = boundsAt(2, 0);
    const flight = boundsAt(0.26, 1);

    expect(Math.abs(perched.min.y)).toBeLessThan(0.002);
    expect(Math.abs(perched.min.y - rest.min.y)).toBeLessThan(0.001);
    expect(flight.max.x - flight.min.x).toBeGreaterThan((rest.max.x - rest.min.x) * 1.35);
    expect(wagtail.eyes.length).toBe(2);

    const eyePos = new THREE.Vector3();
    for (const eye of wagtail.eyes) {
      eye.getWorldPosition(eyePos);
      expect(eyePos.y).toBeGreaterThan(0.08);
    }

    wagtail.pose(0, 0);
    wagtail.bird.updateMatrixWorld(true);
    const back = new THREE.Box3().setFromObject(wagtail.bird, true);
    expect(Math.abs(back.max.x - perched.max.x)).toBeLessThan(1e-6);
    wagtail.dispose();
  });
});
