import { describe, expect, it } from "bun:test";

import * as THREE from "three";

import {
  createParticleEmitter,
  createParticleField,
  type EmitterPresetName,
  type ParticlePresetName,
} from "../src/particles";

const matrixBasisLength = (mat: THREE.Matrix4): number => {
  const e = mat.elements;
  return (
    Math.hypot(e[0], e[1], e[2]) + Math.hypot(e[4], e[5], e[6]) + Math.hypot(e[8], e[9], e[10])
  );
};

function countActive(mesh: THREE.InstancedMesh): number {
  const m = new THREE.Matrix4();
  let active = 0;
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    if (matrixBasisLength(m) > 0) active++;
  }
  return active;
}

function expectDisposedOnce(targets: THREE.EventDispatcher[], dispose: () => void) {
  const counts = targets.map(() => 0);
  targets.forEach((t, i) => t.addEventListener("dispose", () => counts[i]++));
  dispose();
  dispose();
  expect(counts).toEqual(targets.map(() => 1));
}

describe("createParticleField & createParticleEmitter", () => {
  it("rejects unknown and Object.prototype preset names", () => {
    for (const name of ["bogus", "toString"] as const) {
      expect(() => createParticleField({ preset: name as ParticlePresetName })).toThrow(
        /Unknown particle preset/,
      );
      expect(() => createParticleEmitter({ preset: name as EmitterPresetName })).toThrow(
        /Unknown emitter preset/,
      );
    }
  });

  it("generates centered procedural alpha across sprite kinds without a DOM canvas", () => {
    const cases = [
      {
        name: "soft",
        handle: createParticleField({ preset: "snow", count: 4, textureSize: 32 }),
        opaque: false,
      },
      {
        name: "puff",
        handle: createParticleField({ preset: "smoke-steam", count: 4, textureSize: 32 }),
        opaque: false,
      },
      {
        name: "streak",
        handle: createParticleField({ preset: "rain", count: 4, textureSize: 32 }),
        opaque: false,
      },
      {
        name: "ring",
        handle: createParticleField({ preset: "bubbles", count: 4, textureSize: 32 }),
        opaque: false,
      },
      {
        name: "chunk",
        handle: createParticleEmitter({ preset: "confetti", count: 4, textureSize: 32 }),
        opaque: true,
      },
    ];
    for (const c of cases) {
      const data = (c.handle.material.map as THREE.DataTexture).image.data as Uint8Array;
      const centerAlpha = data[(16 * 32 + 16) * 4 + 3];
      expect(data[3], `${c.name} corner`).toBe(0);
      if (c.opaque) expect(centerAlpha).toBe(255);
      else expect(centerAlpha).toBeGreaterThan(0);
      c.handle.dispose();
    }
  });

  it("evaluates fields deterministically, wraps around parented cameras with nearHideRadius, and anchors origin", () => {
    const a = createParticleField({
      preset: "rain",
      count: 64,
      bounds: [10, 10, 10],
      nearHideRadius: 2.0,
      seed: 3,
      textureSize: 16,
    });
    const b = createParticleField({
      preset: "rain",
      count: 64,
      bounds: [10, 10, 10],
      nearHideRadius: 2.0,
      seed: 3,
      textureSize: 16,
    });
    a.update(5);
    const snap = Array.from(a.mesh.instanceMatrix.array);
    a.update(123.4);
    a.update(5);
    b.update(5);
    expect(Array.from(a.mesh.instanceMatrix.array)).toEqual(snap);
    expect(Array.from(b.mesh.instanceMatrix.array)).toEqual(snap);
    a.update(Number.NaN);
    expect(a.mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true);

    const rig = new THREE.Group();
    const cam = new THREE.PerspectiveCamera();
    rig.position.set(100, 20, -50);
    rig.add(cam);
    a.follow(cam);
    a.update(2.5);

    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const camWorld = new THREE.Vector3(100, 20, -50);
    let hidden = 0;
    let visible = 0;
    for (let i = 0; i < a.mesh.count; i++) {
      a.mesh.getMatrixAt(i, m);
      pos.set(m.elements[12], m.elements[13], m.elements[14]);
      expect(Math.abs(pos.x - 100)).toBeLessThanOrEqual(5.001);
      if (pos.distanceTo(camWorld) < 2.0) {
        expect(matrixBasisLength(m)).toBe(0);
        hidden++;
      } else {
        expect(matrixBasisLength(m)).toBeGreaterThan(0);
        visible++;
      }
    }
    expect(visible).toBeGreaterThan(0);
    expect(hidden).toBeGreaterThan(0);

    const anchored = createParticleField({
      preset: "dust-motes",
      count: 8,
      bounds: [8, 8, 8],
      origin: [50, 10, -20],
      seed: 8,
      textureSize: 16,
    });
    anchored.follow(cam);
    anchored.update(1.0);
    anchored.mesh.getMatrixAt(0, m);
    expect(Math.abs(m.elements[12] - 50)).toBeLessThanOrEqual(4.001);

    a.dispose();
    b.dispose();
    anchored.dispose();
  });

  it("scales field intensity safely and disposes InstancedMesh resources idempotently", () => {
    const parent = new THREE.Group();
    const field = createParticleField({ preset: "embers", count: 50, textureSize: 16 });
    parent.add(field.mesh);
    const baseOpacity = field.material.opacity;
    field.setIntensity(0.5);
    expect(field.mesh.count).toBe(25);
    expect(field.material.opacity).toBeCloseTo(baseOpacity * 0.5, 6);
    field.setIntensity(-3);
    expect(field.mesh.count).toBe(0);
    expect(field.mesh.visible).toBe(false);
    field.setIntensity(Number.NaN);
    expect(field.mesh.count).toBe(0);
    expect(field.mesh.visible).toBe(false);

    expectDisposedOnce(
      [field.mesh, field.mesh.geometry, field.material, field.material.map!],
      field.dispose,
    );
    expect(field.mesh.parent).toBeNull();
  });

  it("uses crossed quads for sparks vs camera-aligned single quads for puffs and scales opacity cleanly", () => {
    const sparks = createParticleEmitter({
      preset: "sparks",
      triggerAt: 0,
      lifetime: 1,
      count: 8,
      seed: 11,
      textureSize: 16,
    });
    const puff = createParticleEmitter({
      preset: "dust-puff",
      triggerAt: 0,
      lifetime: 2,
      count: 8,
      seed: 4,
      textureSize: 16,
    });
    expect(sparks.mesh.geometry.index!.count).toBe(12);
    expect(puff.mesh.geometry.index!.count).toBe(6);

    const beforeColors = Array.from(sparks.mesh.instanceColor!.array);
    sparks.setIntensity(0.5);
    sparks.update(0.35);
    expect(Array.from(sparks.mesh.instanceColor!.array)).toEqual(beforeColors);

    const cam = new THREE.PerspectiveCamera();
    cam.position.set(10, 4, 8);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    puff.update(0.4, cam);
    const m = new THREE.Matrix4(),
      pos = new THREE.Vector3(),
      quat = new THREE.Quaternion(),
      scale = new THREE.Vector3();
    const camZ = new THREE.Vector3(0, 0, 1).applyQuaternion(cam.quaternion).normalize();
    puff.mesh.getMatrixAt(0, m);
    m.decompose(pos, quat, scale);
    expect(Math.abs(new THREE.Vector3(0, 0, 1).applyQuaternion(quat).dot(camZ))).toBeCloseTo(1, 4);

    sparks.dispose();
    puff.dispose();
  });

  it("matches closed-form damped-drag and zero-drag ballistic kinematics", () => {
    const m = new THREE.Matrix4();
    const fitDelay = (yAt: (age: number) => number, t1: number, y1: number) => {
      let bestDelay = 0;
      let bestErr = Number.POSITIVE_INFINITY;
      for (let step = 0; step <= 200; step++) {
        const d = (step / 200) * 0.32;
        const err = Math.abs(yAt(t1 - d) - y1);
        if (err < bestErr) {
          bestErr = err;
          bestDelay = d;
        }
      }
      return { bestDelay, bestErr };
    };

    const damped = createParticleEmitter({
      preset: "debris",
      mode: "burst",
      triggerAt: 0,
      origin: [3, 4, -2],
      direction: [0, 1, 0],
      spread: 0,
      speed: 8,
      gravity: -10,
      drag: 2,
      lifetime: 4,
      count: 1,
      seed: 1,
      textureSize: 16,
    });
    damped.update(0.5);
    damped.mesh.getMatrixAt(0, m);
    const y1 = m.elements[13];
    expect(m.elements[12]).toBeCloseTo(3, 5);
    damped.update(1.0);
    damped.mesh.getMatrixAt(0, m);
    const yDamped = (age: number) => {
      const a = (1 - Math.exp(-2 * age)) / 2;
      return 4 + 8 * a - 10 * ((age - a) / 2);
    };
    const dampFit = fitDelay(yDamped, 0.5, y1);
    expect(dampFit.bestErr).toBeLessThan(0.01);
    expect(m.elements[13]).toBeCloseTo(yDamped(1.0 - dampFit.bestDelay), 2);
    damped.dispose();

    const zero = createParticleEmitter({
      preset: "debris",
      mode: "burst",
      triggerAt: 0,
      origin: [1, 2, 3],
      direction: [0, 1, 0],
      spread: 0,
      speed: 10,
      gravity: -10,
      drag: 0,
      lifetime: 4,
      count: 1,
      seed: 1,
      textureSize: 16,
    });
    zero.update(0.6);
    zero.mesh.getMatrixAt(0, m);
    const zy1 = m.elements[13];
    zero.update(1.2);
    zero.mesh.getMatrixAt(0, m);
    const yZero = (age: number) => 2 + 10 * age - 5 * age * age;
    const zeroFit = fitDelay(yZero, 0.6, zy1);
    expect(zeroFit.bestErr).toBeLessThan(0.01);
    expect(m.elements[13]).toBeCloseTo(yZero(1.2 - zeroFit.bestDelay), 2);
    zero.dispose();
  });

  it("handles multi-trigger bursts, prewarm:false streams, setOrigin, low-intensity streams, and disposal", () => {
    const multi = createParticleEmitter({
      preset: "splash",
      mode: "burst",
      triggerAt: [1.0, 4.0],
      lifetime: 0.8,
      count: 20,
      seed: 5,
      textureSize: 16,
    });
    multi.update(0.5);
    expect(countActive(multi.mesh)).toBe(0);
    multi.update(1.3);
    const snap = Array.from(multi.mesh.instanceMatrix.array);
    expect(countActive(multi.mesh)).toBeGreaterThan(0);
    multi.update(2.5);
    expect(countActive(multi.mesh)).toBe(0);
    multi.update(4.3);
    expect(countActive(multi.mesh)).toBeGreaterThan(0);
    multi.update(1.3);
    expect(Array.from(multi.mesh.instanceMatrix.array)).toEqual(snap);
    multi.dispose();

    const stream = createParticleEmitter({
      preset: "steam-jet",
      mode: "stream",
      triggerAt: 2.0,
      prewarm: false,
      lifetime: 2.0,
      count: 20,
      seed: 9,
      textureSize: 16,
    });
    stream.update(1.9);
    expect(countActive(stream.mesh)).toBe(0);
    stream.update(2.25);
    const early = countActive(stream.mesh);
    expect(early).toBeGreaterThan(0);
    const beforeOrigin = Array.from(stream.mesh.instanceMatrix.array);
    stream.setOrigin([10, 5, -4]);
    stream.update(2.25);
    expect(Array.from(stream.mesh.instanceMatrix.array)).not.toEqual(beforeOrigin);
    stream.dispose();

    const low = createParticleEmitter({
      preset: "stream",
      mode: "stream",
      prewarm: true,
      direction: [0, 1, 0],
      spread: 0,
      speed: 10,
      gravity: 0,
      drag: 0,
      lifetime: 1,
      count: 40,
      seed: 13,
      textureSize: 16,
    });
    low.setIntensity(0.25);
    expect(low.mesh.count).toBe(10);
    low.update(0.25);
    expect(countActive(low.mesh)).toBeGreaterThan(0);
    const parent = new THREE.Group();
    parent.add(low.mesh);
    expectDisposedOnce([low.mesh, low.mesh.geometry, low.material, low.material.map!], low.dispose);
    expect(low.mesh.parent).toBeNull();
  });
});
