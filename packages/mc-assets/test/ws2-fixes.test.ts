import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { biomeEnvironment, timeline } from "../src/environment";
import { particleLighting } from "../src/particle-light";
import { skyState, useVanillaFog } from "../src/sky";
import { fakeRenderer } from "./vanilla-data";

describe("WS-2 mc-assets particleLighting and useVanillaFog fixes", () => {
  test("particleLighting accepts direct MinecraftSky, wrapped SkyState, and rejects invalid sky", async () => {
    const renderer = fakeRenderer();
    const env = await biomeEnvironment([], "plains", { renderer });
    const lines = await Promise.all(env.timelines.map((id) => timeline([], id, { renderer })));
    const state = skyState(env, lines, { time: 6000 });
    const direct = particleLighting({ state });
    const wrappedState = particleLighting({ sky: state });
    const pt = { x: 0, y: 64, z: 0 };
    const cDirect = direct(pt, 0, 64, 0, 0, false).clone();
    const cWrapped = wrappedState(pt, 0, 64, 0, 0, false).clone();
    expect(cDirect.r).toBeCloseTo(cWrapped.r, 5);
    expect(cDirect.g).toBeCloseTo(cWrapped.g, 5);
    expect(cDirect.b).toBeCloseTo(cWrapped.b, 5);

    expect(() =>
      particleLighting({ sky: undefined as unknown as { state: typeof state } }),
    ).toThrow(/invalid sky/i);
  });

  test("useVanillaFog rebinds mcFog uniform to recreated sky and computes distance in fragment shader", () => {
    const mat = new THREE.MeshStandardMaterial();
    const root = new THREE.Group().add(new THREE.Mesh(new THREE.PlaneGeometry(256, 256), mat));
    const sky1 = { fogUniforms: { mcFog: { value: new THREE.Vector4(10, 50, 10, 50) } } };
    const sky2 = { fogUniforms: { mcFog: { value: new THREE.Vector4(20, 90, 20, 90) } } };

    useVanillaFog(root, sky1);
    const shader = {
      vertexShader: "#include <fog_pars_vertex>\n#include <fog_vertex>",
      fragmentShader: "#include <fog_pars_fragment>\n#include <fog_fragment>",
      uniforms: {} as Record<string, { value: unknown }>,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);

    expect(shader.uniforms.mcFog).toBe(sky1.fogUniforms.mcFog);
    expect(shader.fragmentShader).toContain("length(vMcFogPos)");

    useVanillaFog(root, sky2);
    expect(shader.uniforms.mcFog).toBe(sky2.fogUniforms.mcFog);
  });
});
