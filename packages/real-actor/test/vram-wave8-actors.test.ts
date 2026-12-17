import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { castCanine, twinCanine } from "../src/canine";
import {
  castHuman,
  HELPER,
  hideCoatFur,
  HUNTER,
  meshOf,
} from "../src/characters";
import { castHerd } from "../src/kudu";
import { castLion, releaseLionTextures } from "../src/lion";
import { loadGltfAsset, releaseGltfAssets } from "../src/noise";
import { releasePeople } from "../src/perform";
import {
  disposePersonClone,
  isSharedGeometry,
  isSharedMaterial,
} from "../src/person";
import { fadeCut } from "../src/strand-hair";
import {
  makeCanineRig,
  makeFakeCanvas,
  makeMockLion,
  makeMultiSkinnedAnimal,
  makeRocketboxRig,
  makeSolidTex,
  trackDispose,
} from "./vram-wave8-helpers";

describe("Wave-8 actor VRAM, UAF safety, and cleanup", () => {
  test("Bug 1: baseGltfCache marks shared assets, dedups skeletons, clones kudu clips, and releases cleanly", async () => {
    const tA = makeMultiSkinnedAnimal();
    const tB = makeMultiSkinnedAnimal();
    const urlA = "http://localhost/wave8-elk-a.glb";
    const urlB = "http://localhost/wave8-elk-b.glb";
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(
      async (url: string) => {
        const tpl = url === urlB ? tB : tA;
        return {
          scene: tpl.scene,
          animations: tpl.animations,
        } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
      },
    );
    try {
      const geoAState = trackDispose(tA.bodyGeo);
      const texAState = trackDispose(tA.tex);
      const geoBState = trackDispose(tB.bodyGeo);
      const c1 = await loadGltfAsset(urlA, "Elk1");
      await loadGltfAsset(urlB, "ElkB");
      const skels1 = new Set<THREE.Skeleton>();
      c1.traverse((o) => {
        if (o instanceof THREE.SkinnedMesh && o.skeleton)
          skels1.add(o.skeleton);
      });
      expect(skels1.size).toBe(1);
      expect(isSharedGeometry(tA.bodyGeo)).toBe(true);
      disposePersonClone(c1);
      expect([geoAState.count, texAState.count]).toEqual([0, 0]);
      const herd = await castHerd(2, [0], { modelUrl: urlA });
      expect(tA.sprint.tracks.length).toBe(2);
      expect(herd[0]!.model.animations[0]!.tracks.length).toBe(1);
      const herdSkels = new Set<THREE.Skeleton>();
      herd[0]!.model.traverse((o) => {
        if (o instanceof THREE.SkinnedMesh && o.skeleton)
          herdSkels.add(o.skeleton);
      });
      expect(herdSkels.size).toBe(1);
      expect(releaseGltfAssets([urlB])).toBe(1);
      expect([geoAState.count, texAState.count, geoBState.count]).toEqual([
        1, 1, 0,
      ]);
      releasePeople();
      expect(geoBState.count).toBe(1);
    } finally {
      releaseGltfAssets();
      loadSpy.mockRestore();
    }
  });

  test("Bug 2: castHuman isolates shared materials, bakes curvature, disposes donor, and Human.dispose frees all resources", async () => {
    const bodyRig = makeRocketboxRig("Male_Adult_08", true);
    const donorRig = makeRocketboxRig("Male_Adult_11", false);
    const bodyUrl = "http://localhost/wave8-body.glb";
    const donorUrl = "http://localhost/wave8-donor.glb";
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(
      async (url: string) =>
        ({
          scene: url === donorUrl ? donorRig.root : bodyRig.root,
        }) as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>,
    );
    try {
      const helper = await castHuman("Helper", {
        ...HELPER,
        body: bodyUrl,
        hair: { color: "#3a2618", seed: 52 },
      });
      expect(bodyRig.headMat.specularIntensityMap).toBe(bodyRig.specMap);
      expect(bodyRig.headMat.customProgramCacheKey()).not.toContain(
        "ra-skin-v1",
      );
      expect(bodyRig.opacityMat!.specularIntensityMap).toBe(bodyRig.specMap);
      const helperHead = meshOf(helper.person, /_head$/);
      expect(isSharedMaterial(helperHead.material as THREE.Material)).toBe(
        false,
      );
      expect(helperHead.geometry.getAttribute("aSkinCurvature")).toBeDefined();
      expect(
        (helperHead.material as THREE.Material).customProgramCacheKey(),
      ).toContain("ra-skin-v1");
      expect(
        (
          meshOf(helper.person, /_body$/).material as THREE.Material
        ).customProgramCacheKey(),
      ).toContain("ra-fabric");
      const helperHeadMatState = trackDispose(
        helperHead.material as THREE.Material,
      );
      helper.dispose();
      helper.dispose();
      expect(helperHeadMatState.count).toBe(1);
      expect(
        (helperHead.material as THREE.Material).customProgramCacheKey(),
      ).not.toContain("ra-skin-v1");

      const skelDisposeSpy = spyOn(THREE.Skeleton.prototype, "dispose");
      const hunter = await castHuman("Hunter", {
        ...HUNTER,
        body: bodyUrl,
        head: donorUrl,
        hair: {
          color: "#46301f",
          seed: 71,
          scalp: { count: 20, cut: fadeCut, dark: 0.9 },
        },
        clothes: hideCoatFur({
          color: "#6b5a46",
          seed: 5,
          from: 0.5,
          to: 1.46,
          wide: 0.27,
        }),
      });
      const disposedDuringCast = skelDisposeSpy.mock.calls.length;
      expect(disposedDuringCast).toBeGreaterThanOrEqual(1);
      const hideCoat = hunter.coats.find((c) => c.name === "Hide")!;
      const hideGeoState = trackDispose(hideCoat.geometry);
      hunter.dispose();
      hunter.dispose();
      expect(hideGeoState.count).toBe(1);
      expect(skelDisposeSpy.mock.calls.length).toBeGreaterThan(
        disposedDuringCast,
      );
      skelDisposeSpy.mockRestore();
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 3: twinCanine has independent FurCoatControl, refcounted VBOs, and idempotent Canine.dispose", async () => {
    const alpha = await castCanine("Alpha", "corgi", {
      count: 24,
      brushCount: 16,
      loadModel: async () => makeCanineRig("corgi"),
      createCanvas: (w, h) => makeFakeCanvas(w, h),
    });
    const beta = twinCanine("Beta", alpha, 0.5, "#cdc8c3");
    const alphaCoat = alpha.coats[0]!;
    const betaCoat = beta.coats[0]!;
    expect(betaCoat.coat).not.toBe(alphaCoat.coat);
    expect(betaCoat.coat.uniforms).not.toBe(alphaCoat.coat.uniforms);
    expect(betaCoat.customDepthMaterial).not.toBe(
      alphaCoat.customDepthMaterial,
    );

    const alphaInitCount = alphaCoat.geometry.instanceCount;
    const betaInitCount = betaCoat.geometry.instanceCount;
    betaCoat.coat.density(0.25);
    expect(alphaCoat.geometry.instanceCount).toBe(alphaInitCount);
    expect(betaCoat.geometry.instanceCount).toBe(
      Math.round(betaInitCount * 0.25),
    );
    betaCoat.coat.uniforms.uWet.value = 0.8;
    expect(alphaCoat.coat.uniforms.uWet.value).toBe(0);
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader:
        "#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>\n#include <skinning_vertex>\n#include <project_vertex>",
      fragmentShader:
        "#include <common>\n#include <lights_physical_pars_fragment>\n#include <color_fragment>\n#include <normal_fragment_begin>\n#include <normal_fragment_maps>\n#include <aomap_fragment>\n#include <emissivemap_fragment>",
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    betaCoat.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.uniforms.uWet).toBe(betaCoat.coat.uniforms.uWet);

    const alphaGeoState = trackDispose(alphaCoat.geometry);
    const alphaMatState = trackDispose(alphaCoat.material);
    const alphaBodyGeoState = trackDispose(alpha.body.geometry);
    const betaGeoState = trackDispose(betaCoat.geometry);
    const betaMatState = trackDispose(betaCoat.material);
    const betaDepthState = trackDispose(betaCoat.customDepthMaterial!);
    const sharedRootAttr = alphaCoat.geometry.getAttribute("aRoot");
    let betaHadSharedOnDispose = false;
    betaCoat.geometry.addEventListener("dispose", () => {
      betaHadSharedOnDispose =
        betaCoat.geometry.getAttribute("aRoot") === sharedRootAttr;
    });
    let alphaHadSharedOnDispose = false;
    alphaCoat.geometry.addEventListener("dispose", () => {
      alphaHadSharedOnDispose =
        alphaCoat.geometry.getAttribute("aRoot") === sharedRootAttr;
    });

    beta.dispose();
    beta.dispose();
    expect([
      betaGeoState.count,
      betaMatState.count,
      betaDepthState.count,
      betaHadSharedOnDispose,
    ]).toEqual([1, 1, 1, false]);
    expect([
      alphaGeoState.count,
      alphaMatState.count,
      alphaBodyGeoState.count,
    ]).toEqual([0, 0, 0]);
    alpha.dispose();
    alpha.dispose();
    expect([
      alphaGeoState.count,
      alphaMatState.count,
      alphaBodyGeoState.count,
      alphaHadSharedOnDispose,
    ]).toEqual([1, 1, 1, true]);
    expect(
      (alpha.body.material as THREE.Material).customProgramCacheKey(),
    ).not.toContain("ra-canine-wet-nose");
  });

  test("Bug 4: castLion shares cached head/body textures, disposes head-fur mask immediately, and exposes idempotent Lion.dispose", async () => {
    const loads: string[] = [];
    const createdTexs = new Map<string, THREE.Texture[]>();
    const maskStates: { count: number }[] = [];
    const texSpy = spyOn(
      THREE.TextureLoader.prototype,
      "loadAsync",
    ).mockImplementation(async (url: string) => {
      loads.push(url);
      const tex = makeSolidTex(200, 150, 100);
      const list = createdTexs.get(url) ?? [];
      list.push(tex);
      createdTexs.set(url, list);
      if (url.endsWith("head-fur.png")) maskStates.push(trackDispose(tex));
      return tex;
    });
    try {
      const base = "http://localhost/wave8-lion-tex";
      const opts = {
        mane: 12,
        nape: 12,
        body: 12,
        face: 12,
        textureBase: base,
        loadModel: async () => makeMockLion(),
      };
      const lionA = await castLion("LionA", opts);
      const lionB = await castLion("LionB", opts);
      expect(loads.filter((u) => u.endsWith("head.jpg")).length).toBe(1);
      expect(loads.filter((u) => u.endsWith("body.jpg")).length).toBe(1);
      expect(maskStates.map((s) => s.count)).toEqual([1, 1]);

      const headTexState = trackDispose(
        createdTexs.get(`${base}/head.jpg`)![0]!,
      );
      const bodyTexState = trackDispose(
        createdTexs.get(`${base}/body.jpg`)![0]!,
      );
      const headMeshA = lionA.model.children.find(
        (c): c is THREE.SkinnedMesh =>
          c instanceof THREE.SkinnedMesh &&
          (c.material as THREE.Material).name === "male_lion_head",
      )!;
      const shadowDepthState = trackDispose(headMeshA.customDepthMaterial!);
      const shadowDistState = trackDispose(headMeshA.customDistanceMaterial!);
      const coatStates = lionA.coats.map((c) => trackDispose(c.geometry));

      lionA.dispose();
      lionA.dispose();
      expect(coatStates.every((s) => s.count === 1)).toBe(true);
      expect([
        shadowDepthState.count,
        shadowDistState.count,
        headTexState.count,
      ]).toEqual([1, 1, 0]);
      expect(
        (headMeshA.material as THREE.Material).customProgramCacheKey(),
      ).not.toContain("ra-fury-v1");
      lionB.dispose();
      expect(releaseLionTextures()).toBe(2);
      expect([headTexState.count, bodyTexState.count]).toEqual([1, 1]);
    } finally {
      releaseLionTextures();
      texSpy.mockRestore();
    }
  });
});
