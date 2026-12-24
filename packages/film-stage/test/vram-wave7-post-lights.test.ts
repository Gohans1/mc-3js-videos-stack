import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { createBedTexture, createRiverWater } from "../src/nature";
import { createFftOcean } from "../src/water-fft";

function makeFftMockRenderer() {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  let renderCalls = 0;
  let throwOnCall = -1;
  const renderer = {
    autoClear: true,
    getRenderTarget: () => currentTarget,
    setRenderTarget(target: THREE.WebGLRenderTarget | null) {
      currentTarget = target;
    },
    render() {
      renderCalls++;
      if (throwOnCall > 0 && renderCalls === throwOnCall) {
        throwOnCall = -1;
        throw new Error("simulated fft pass failure");
      }
    },
  } as unknown as THREE.WebGLRenderer;
  return {
    renderer,
    getRenderCalls: () => renderCalls,
    reset() {
      renderCalls = 0;
    },
    failOnCall(n: number) {
      throwOnCall = n;
    },
  };
}

function makeRiverMockRenderer() {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  const renderedTargets: (THREE.WebGLRenderTarget | null)[] = [];
  let throwOnWaveCall = -1;
  let waveCallCount = 0;
  const renderer = {
    autoClear: true,
    shadowMap: { enabled: false, autoUpdate: true },
    getDrawingBufferSize(out: THREE.Vector2) {
      return out.set(320, 180);
    },
    getRenderTarget: () => currentTarget,
    setRenderTarget(target: THREE.WebGLRenderTarget | null) {
      currentTarget = target;
    },
    render() {
      renderedTargets.push(currentTarget);
      if (currentTarget && currentTarget.width === 512 && currentTarget.height === 512) {
        waveCallCount++;
        if (throwOnWaveCall > 0 && waveCallCount === throwOnWaveCall) {
          throwOnWaveCall = -1;
          throw new Error("simulated wave pass failure");
        }
      }
    },
  } as unknown as THREE.WebGLRenderer;
  return {
    renderer,
    renderedTargets,
    reset() {
      renderedTargets.length = 0;
      waveCallCount = 0;
    },
    failOnWaveCall(n: number) {
      throwOnWaveCall = n;
    },
  };
}

describe("Wave-7 Issue 1: createFftOcean GPU FFT timestamp cache", () => {
  test("skips redundant GPU FFT passes at identical t, invalidates on setWind, and recovers from throw", () => {
    const mock = makeFftMockRenderer();
    const ocean = createFftOcean(mock.renderer, {
      quality: "draft",
      fftSize: 64,
      cascades: 2,
    });
    const stages = Math.round(Math.log2(64));
    const expectedPasses = 2 * (2 * (1 + 2 * stages) + 2);

    try {
      ocean.update(1.5);
      expect(mock.getRenderCalls()).toBe(expectedPasses);
      expect(ocean.material.uniforms.uTime.value).toBe(1.5);
      expect(mock.renderer.autoClear).toBe(true);
      expect(mock.renderer.getRenderTarget()).toBeNull();

      mock.reset();
      ocean.update(1.5);
      expect(mock.getRenderCalls()).toBe(0);
      expect(ocean.material.uniforms.uTime.value).toBe(1.5);

      ocean.update(2.25);
      expect(mock.getRenderCalls()).toBe(expectedPasses);
      expect(ocean.material.uniforms.uTime.value).toBe(2.25);

      mock.reset();
      ocean.setWind(18, 1.2);
      ocean.update(2.25);
      expect(mock.getRenderCalls()).toBe(expectedPasses);

      mock.reset();
      mock.failOnCall(5);
      expect(() => ocean.update(3.0)).toThrow("simulated fft pass failure");
      expect(mock.renderer.autoClear).toBe(true);
      expect(mock.renderer.getRenderTarget()).toBeNull();

      mock.reset();
      ocean.update(3.0);
      expect(mock.getRenderCalls()).toBe(expectedPasses);

      mock.reset();
      ocean.update(3.0);
      expect(mock.getRenderCalls()).toBe(0);
    } finally {
      ocean.dispose();
    }
  });
});

describe("Wave-7 Issue 2: createRiverWater wave cascade timestamp cache", () => {
  test("skips redundant 512^2 wave cascades when uTime is unchanged while still rendering reflection and refraction", () => {
    const mock = makeRiverMockRenderer();
    const bed = createBedTexture({ x: [-5, 5], z: [-5, 5] }, [4, 4], () => ({
      bed: -1,
      flowX: 0.4,
      flowZ: 0,
      river: 1,
    }));
    const geometry = new THREE.PlaneGeometry(10, 10, 2, 2);
    const water = createRiverWater({ geometry, bed });
    const scene = new THREE.Scene();
    scene.add(water.mesh);
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    camera.position.set(0, 3, 6);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);

    const waveTextures = new Set([
      water.uniforms.tWave0!.value,
      water.uniforms.tWave1!.value,
      water.uniforms.tWave2!.value,
    ]);
    const countWavePasses = () =>
      mock.renderedTargets.filter((rt) => rt !== null && waveTextures.has(rt.texture)).length;

    try {
      water.update(1.0);
      water.prepare(mock.renderer, scene, camera);
      expect(countWavePasses()).toBe(3);
      expect(mock.renderedTargets.length).toBe(5);

      mock.reset();
      water.prepare(mock.renderer, scene, camera);
      expect(countWavePasses()).toBe(0);
      expect(mock.renderedTargets.length).toBe(2);

      mock.reset();
      water.update(1.25);
      water.prepare(mock.renderer, scene, camera);
      expect(countWavePasses()).toBe(3);
      expect(mock.renderedTargets.length).toBe(5);

      mock.reset();
      water.update(2.0);
      mock.failOnWaveCall(2);
      expect(() => water.prepare(mock.renderer, scene, camera)).toThrow(
        "simulated wave pass failure",
      );

      mock.reset();
      water.prepare(mock.renderer, scene, camera);
      expect(countWavePasses()).toBe(3);
      expect(mock.renderedTargets.length).toBe(5);
    } finally {
      water.dispose();
      geometry.dispose();
      bed.texture.dispose();
    }
  });
});

