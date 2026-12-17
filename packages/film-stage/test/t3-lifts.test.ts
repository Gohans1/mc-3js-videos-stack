import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import * as templateLookdev from "../../../templates/real-film/src/lookdev";
import { pickPart } from "../src/assets";
import { cameraAt } from "../src/camera";
import * as stageLookdev from "../src/lookdev";
import {
  bleedLeaves,
  createDaylightTrack,
  createFoliageMaterial,
  createImpactDent,
  createLayeredTerrain,
  createMacroCountryside,
} from "../src/nature";
import { compileOrbitKeys, framePoint, screenToWorldRay, see } from "../src/orbit";
import { createHorizonSkirt } from "../src/sky";
import { clearGlass } from "../src/surfaces";
import { type MotionAxisTrack, type VehicleTrip, validateVehicleTrips } from "../src/vehicle-rig";

function axisTrack(pos: (t: number) => number, vel: (t: number) => number): MotionAxisTrack {
  return Object.assign(pos, { vel });
}

describe("t3 lifts in film-stage", () => {
  test("pickPart falls back to sanitized node names", () => {
    const model = new THREE.Group();
    model.name = "street-kit";
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshBasicMaterial());
    mesh.name = "metal_street_props_low_poly006";
    mesh.position.set(2, 0, -3);
    model.add(mesh);

    const picked = pickPart(model, "metal street props low poly.006");
    expect(picked.name).toBe("metal_street_props_low_poly006");
    expect(picked.children).toHaveLength(1);
    const box = new THREE.Box3().setFromObject(picked, true);
    const center = box.getCenter(new THREE.Vector3());
    expect(center.x).toBeCloseTo(0, 5);
    expect(center.z).toBeCloseTo(0, 5);
  });

  test("cameraAt fails fast on keys with missing or NaN t and names cue", () => {
    expect(() =>
      cameraAt(0, [{ cue: "l1.drop", p: [0, 1, 2], l: [0, 0, 0] }] as unknown[]),
    ).toThrow(/camera key #0 \(cue "l1\.drop"\) has no finite "t"/);
    expect(() =>
      cameraAt(0, [{ t: Number.NaN, cue: "hook", p: [0, 1, 2], l: [0, 0, 0] }] as unknown[]),
    ).toThrow(/camera key #0 \(cue "hook"\) has no finite "t"/);
  });

  test("framePoint, see, screenToWorldRay, and compileOrbitKeys screen offset place target at exact NDC", () => {
    const pos: [number, number, number] = [2, 2.5, 6];
    const target: [number, number, number] = [-0.5, 1.2, 0.5];
    const fov = 45;
    const aspect = 16 / 9;
    const look = framePoint(pos, target, 0.35, -0.25, fov, aspect);

    const cam = new THREE.PerspectiveCamera(fov, aspect, 0.1, 100);
    cam.position.set(...pos);
    cam.lookAt(...look);
    cam.updateMatrixWorld();
    const ndc = new THREE.Vector3(...target).project(cam);
    expect(ndc.x).toBeCloseTo(0.35, 4);
    expect(ndc.y).toBeCloseTo(-0.25, 4);

    const portraitAspect = 9 / 16;
    const pose = see(target, 5, 30, 12, -0.33, 0.2, 50, portraitAspect);
    const cam2 = new THREE.PerspectiveCamera(pose.fov, portraitAspect, 0.1, 100);
    cam2.position.set(...pose.p);
    cam2.lookAt(...pose.l);
    cam2.updateMatrixWorld();
    const ndc2 = new THREE.Vector3(...target).project(cam2);
    expect(ndc2.x).toBeCloseTo(-0.33, 4);
    expect(ndc2.y).toBeCloseTo(0.2, 4);

    const ray = screenToWorldRay(pose, -0.33, 0.2, 5, portraitAspect);
    expect(Math.hypot(ray.direction[0], ray.direction[1], ray.direction[2])).toBeCloseTo(1, 5);
    const toTarget = new THREE.Vector3(...target).sub(new THREE.Vector3(...ray.origin)).normalize();
    const rayDir = new THREE.Vector3(...ray.direction);
    expect(rayDir.dot(toTarget)).toBeCloseTo(1, 5);
    const rayNdc = new THREE.Vector3(...ray.point).project(cam2);
    expect(rayNdc.x).toBeCloseTo(-0.33, 4);
    expect(rayNdc.y).toBeCloseTo(0.2, 4);

    const [compiled] = compileOrbitKeys([
      { t: 0, look: [1, 2, 3], azDeg: 25, elDeg: 10, dist: 6, fov: 50, aspect, screen: [0.33, -0.15] },
    ]);
    const cp = compiled!.p as [number, number, number];
    const cl = compiled!.l as [number, number, number];
    const cam3 = new THREE.PerspectiveCamera(50, aspect, 0.1, 100);
    cam3.position.set(...cp);
    cam3.lookAt(...cl);
    cam3.updateMatrixWorld();
    const ndc3 = new THREE.Vector3(1, 2, 3).project(cam3);
    expect(ndc3.x).toBeCloseTo(0.33, 4);
    expect(ndc3.y).toBeCloseTo(-0.15, 4);
  });

  test("clearGlass configures fresnel and reflectionOnly transparent glass", () => {
    const fresnel = clearGlass();
    expect(fresnel).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(fresnel.transparent).toBe(true);
    expect(fresnel.depthWrite).toBe(false);
    expect(fresnel.roughness).toBeLessThanOrEqual(0.05);
    expect(fresnel.side).toBe(THREE.DoubleSide);
    expect(fresnel.customProgramCacheKey()).toContain("film-stage-clear-glass-fresnel");

    const refl = clearGlass({ reflectionOnly: true });
    expect(refl.blending).toBe(THREE.CustomBlending);
    expect(refl.customProgramCacheKey()).toContain("film-stage-clear-glass-reflection");
    fresnel.dispose();
    refl.dispose();
  });

  test("createHorizonSkirt tracks camera XZ/position and syncs fog color", () => {
    const skirt = createHorizonSkirt({ radius: 300, groundY: -2 });
    const fog = new THREE.Fog("#99aabb", 10, 200);
    skirt.update(new THREE.Vector3(12, 4, -8), fog);
    expect(skirt.ground.position.x).toBe(12);
    expect(skirt.ground.position.y).toBe(-2);
    expect(skirt.ground.position.z).toBe(-8);
    expect(skirt.dome.position.toArray()).toEqual([12, 4, -8]);
    expect((skirt.dome.material.uniforms.uColor!.value as THREE.Color).getHexString()).toBe("99aabb");
    skirt.setColor("#112233");
    expect((skirt.dome.material.uniforms.uColor!.value as THREE.Color).getHexString()).toBe("112233");
    skirt.dispose();
  });

  test("validateVehicleTrips detects superhuman acceleration and overlapping cars", () => {
    const rocketTrip: VehicleTrip = {
      from: 0,
      to: 1,
      x: axisTrack(() => 0, () => 0),
      z: axisTrack((t) => 15 * t * t, (t) => 30 * t),
    };
    const parkedCar: VehicleTrip = {
      from: 0,
      to: 1,
      x: axisTrack(() => 0.2, () => 0),
      z: axisTrack(() => 0, () => 0),
    };
    const report = validateVehicleTrips({ rocket: [rocketTrip], parked: [parkedCar] });
    expect(report.ok).toBe(false);
    expect(report.findings.some((f) => f.kind === "accel" && f.vehicle === "rocket")).toBe(true);
    expect(report.findings.some((f) => f.kind === "overlap")).toBe(true);

    const cruise: VehicleTrip = {
      from: 0,
      to: 2,
      x: axisTrack(() => 0, () => 0),
      z: axisTrack((t) => 5 * t, () => 5),
    };
    expect(validateVehicleTrips({ sedan: [cruise] }).ok).toBe(true);
  });

  test("createDaylightTrack interpolates sun, sky, and fog across moods", () => {
    const track = createDaylightTrack([
      { t: 0, mood: "dawn", az: 80, el: 12 },
      { t: 2, mood: "day", az: 160, el: 58 },
    ]);
    const atStart = track.at(0);
    const atMid = track.at(1);
    const atEnd = track.at(2);
    expect(atStart.key.elevation).toBeCloseTo(12, 5);
    expect(atEnd.key.elevation).toBeCloseTo(58, 5);
    expect(atMid.key.elevation).toBeCloseTo(35, 5);
    expect(atMid.sky.mix).toBeCloseTo(0.5, 5);
    expect(atMid.fog.density).toBeGreaterThan(0);
  });

  test("createImpactDent deforms geometry proportionally and restores at 0", () => {
    const geo = new THREE.PlaneGeometry(4, 4, 4, 4).rotateX(-Math.PI / 2);
    const dent = createImpactDent(
      geo,
      { cell: 1, side: 3, x: -1, z: -1, depth: Array(9).fill(-0.4) },
      () => 0,
    );
    expect(dent.spotCount).toBeGreaterThan(0);
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const centerIdx = Array.from({ length: pos.count }, (_, i) => i).find(
      (i) => Math.abs(pos.getX(i)) < 1e-5 && Math.abs(pos.getZ(i)) < 1e-5,
    )!;
    dent.press(0.5);
    expect(pos.getY(centerIdx)).toBeCloseTo(-0.2, 5);
    dent.press(1);
    expect(pos.getY(centerIdx)).toBeCloseTo(-0.4, 5);
    dent.press(0);
    expect(pos.getY(centerIdx)).toBeCloseTo(0, 5);
    geo.dispose();
  });

  test("bleedLeaves dilates leaf RGB into transparent neighbors without altering alpha and skips DataTexture/CompressedTexture", () => {
    const makeMemoryCanvas = (width: number, height: number) => {
      const buf = new Uint8ClampedArray(width * height * 4);
      const ctx = {
        drawImage(src: { width: number; height: number; _buf: Uint8ClampedArray }, dx: number, dy: number) {
          const ox = Math.round(dx);
          const oy = Math.round(dy);
          for (let sy = 0; sy < src.height; sy++) {
            const ty = sy + oy;
            if (ty < 0 || ty >= height) continue;
            for (let sx = 0; sx < src.width; sx++) {
              const tx = sx + ox;
              if (tx < 0 || tx >= width) continue;
              const si = (sy * src.width + sx) * 4;
              const ti = (ty * width + tx) * 4;
              const sa = src._buf[si + 3]! / 255;
              if (sa <= 0) continue;
              const da = buf[ti + 3]! / 255;
              const outA = sa + da * (1 - sa);
              buf[ti] = Math.round((src._buf[si]! * sa + buf[ti]! * da * (1 - sa)) / outA);
              buf[ti + 1] = Math.round((src._buf[si + 1]! * sa + buf[ti + 1]! * da * (1 - sa)) / outA);
              buf[ti + 2] = Math.round((src._buf[si + 2]! * sa + buf[ti + 2]! * da * (1 - sa)) / outA);
              buf[ti + 3] = Math.round(outA * 255);
            }
          }
        },
        getImageData(_x: number, _y: number, w: number, h: number) {
          return { width: w, height: h, data: new Uint8ClampedArray(buf) };
        },
        putImageData(img: { data: Uint8ClampedArray }) {
          buf.set(img.data.subarray(0, buf.length));
        },
      };
      return {
        width,
        height,
        _buf: buf,
        getContext(id: string) {
          return id === "2d" ? ctx : null;
        },
      };
    };

    const docBefore = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: () => makeMemoryCanvas(32, 32),
    };
    try {
      const srcCanvas = makeMemoryCanvas(32, 32);
      const origAlpha = new Uint8Array(32 * 32);
      for (let y = 12; y <= 20; y++) {
        for (let x = 12; x <= 20; x++) {
          const i = (y * 32 + x) * 4;
          srcCanvas._buf[i] = 60;
          srcCanvas._buf[i + 1] = 200;
          srcCanvas._buf[i + 2] = 80;
          srcCanvas._buf[i + 3] = 255;
          origAlpha[y * 32 + x] = 255;
        }
      }
      const tex = new THREE.Texture(srcCanvas as unknown as HTMLImageElement);
      const leafMat = new THREE.MeshStandardMaterial({ name: "oak_leaves", map: tex, alphaTest: 0.4 });
      const tree = new THREE.Group().add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), leafMat));
      bleedLeaves(tree, { bleedRatio: 0.1 });

      const outCanvas = leafMat.map!.source.data as ReturnType<typeof makeMemoryCanvas>;
      expect(outCanvas).not.toBe(srcCanvas);
      const adj = (16 * 32 + 10) * 4;
      expect(outCanvas._buf[adj + 1]).toBeGreaterThan(150);
      expect(outCanvas._buf[adj + 3]).toBe(0);
      for (let p = 0; p < origAlpha.length; p++) {
        expect(outCanvas._buf[p * 4 + 3]).toBe(origAlpha[p]);
      }
      tex.dispose();
      leafMat.dispose();
    } finally {
      if (docBefore === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = docBefore;
    }

    const dataBytes = new Uint8Array(4 * 4 * 4).fill(200);
    const dataTex = new THREE.DataTexture(dataBytes, 4, 4, THREE.RGBAFormat);
    const compBytes = new Uint8Array(16).fill(77);
    const compTex = new THREE.CompressedTexture(
      [{ data: compBytes as unknown as Uint8Array<ArrayBuffer>, width: 4, height: 4 }],
      4,
      4,
    );
    expect(bleedLeaves(dataTex)).toBe(dataTex);
    expect(bleedLeaves(compTex)).toBe(compTex);
    expect((dataTex.source.data as { data: Uint8Array }).data).toBe(dataBytes);
    expect(compTex.mipmaps[0]!.data).toBe(compBytes);
    expect(compBytes[0]).toBe(77);
    dataTex.dispose();
    compTex.dispose();
  });

  test("createFoliageMaterial, createLayeredTerrain, and createMacroCountryside configure materials, uniforms, and distinct cache keys", async () => {
    const foliage = createFoliageMaterial({ leaf: true, height: 8, wind: 1.2 });
    expect(foliage.material.alphaTest).toBe(0.42);
    expect(foliage.material.side).toBe(THREE.DoubleSide);
    foliage.update(2.5, 3);
    expect(foliage.uniforms.uTime.value).toBe(2.5);
    expect(foliage.uniforms.uWind.value).toBe(3);
    foliage.dispose();

    const terrain = await createLayeredTerrain({
      xs: [0, 1],
      zs: [0, 1],
      heightAt: () => 0,
      layers: [{ tile: 2 }, { tile: 2 }, { tile: 2 }],
    });
    expect(terrain.mesh).toBeInstanceOf(THREE.Mesh);
    terrain.setWaterLevel(1.25);
    expect(terrain.uniforms.uWaterLevel!.value).toBe(1.25);
    terrain.dispose();

    const macroA = createMacroCountryside({ rows: 4, hedgeColor: "#ff0000" });
    expect(macroA.uniforms.uFarmShift.value).toHaveLength(8);
    const matA = macroA.apply(new THREE.MeshStandardMaterial());
    const macroB = createMacroCountryside({ rows: 12, hedgeColor: "#0000ff" });
    const matB = macroB.apply(new THREE.MeshStandardMaterial());
    expect(matA.customProgramCacheKey()).toContain("film-stage-macro-countryside");
    expect(matA.customProgramCacheKey()).not.toBe(matB.customProgramCacheKey());
    matA.dispose();
    matB.dispose();
  });

  test("templates/real-film/src/lookdev.ts re-exports canonical lookdev functions", () => {
    expect(templateLookdev.setupLookdev).toBe(stageLookdev.setupLookdev);
    expect(templateLookdev.setupIndoorGI).toBe(stageLookdev.setupIndoorGI);
    expect(templateLookdev.loadRealSurface).toBe(stageLookdev.loadRealSurface);
  });
});
