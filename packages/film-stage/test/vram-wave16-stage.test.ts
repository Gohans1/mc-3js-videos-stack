import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { bakeTreeImpostorAtlas, type ImpostorSubject } from "../src/forest";
import { hasMaterialHook } from "../src/material-hooks";
import { applyWireframeScanReveal } from "../src/shaders";

function makeMinimalAtlasRenderer(onRender?: (callIndex: number, scene: THREE.Scene) => void) {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  let clearAlpha = 0.75;
  const clearColor = new THREE.Color(0x112233);
  let renderCalls = 0;

  return {
    capabilities: { isWebGL2: true, maxTextureSize: 4096, getMaxAnisotropy: () => 8 },
    shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
    autoClear: false,
    toneMapping: THREE.ACESFilmicToneMapping,
    getRenderTarget: () => currentTarget,
    setRenderTarget(t: THREE.WebGLRenderTarget | null) {
      currentTarget = t;
    },
    getClearColor(out: THREE.Color) {
      return out.copy(clearColor);
    },
    getClearAlpha: () => clearAlpha,
    setClearColor(c: THREE.ColorRepresentation, a = 1) {
      clearColor.set(c);
      clearAlpha = a;
    },
    clear() {},
    render(scene: THREE.Scene) {
      renderCalls += 1;
      onRender?.(renderCalls, scene);
    },
  } as unknown as THREE.WebGLRenderer;
}

function makeTwoPartSubject(failSecondPartAttribute = false): {
  subject: ImpostorSubject;
  cleanup: () => void;
} {
  const geo1 = new THREE.BoxGeometry(1, 2, 1);
  const geo2 = new THREE.BoxGeometry(1, 1, 1);
  if (failSecondPartAttribute) {
    geo2.getAttribute = (() => {
      throw new Error("part2-attr-boom");
    }) as typeof geo2.getAttribute;
  }
  const map = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const mat1 = new THREE.MeshStandardMaterial({ map, color: 0x336633 });
  const mat2 = new THREE.MeshStandardMaterial({
    color: 0x448844,
    alphaTest: 0.5,
    vertexColors: failSecondPartAttribute,
  });
  return {
    subject: {
      name: "oak",
      height: 4,
      width: 2,
      parts: [
        { geometry: geo1, material: mat1 },
        { geometry: geo2, material: mat2 },
      ],
    },
    cleanup() {
      geo1.dispose();
      geo2.dispose();
      map.dispose();
      mat1.dispose();
      mat2.dispose();
    },
  };
}

describe("Wave-16 film-stage VRAM fixes", () => {
  test("applyWireframeScanReveal allocates zero ShaderMaterials on empty or non-mesh groups across init and repeated updates", () => {
    const origMatDispose = THREE.Material.prototype.dispose;
    const disposedMats: THREE.Material[] = [];
    THREE.Material.prototype.dispose = function (this: THREE.Material) {
      disposedMats.push(this);
      return origMatDispose.call(this);
    };

    try {
      const emptyGroup = new THREE.Group();
      const lightOnlyGroup = new THREE.Group();
      lightOnlyGroup.add(new THREE.PointLight(0xffffff, 1));
      lightOnlyGroup.add(new THREE.Object3D());

      for (const root of [emptyGroup, lightOnlyGroup]) {
        disposedMats.length = 0;
        const sentinelBefore = new THREE.MeshBasicMaterial();
        const reveal = applyWireframeScanReveal(root);
        for (const p of [0, 0.15, 0.4, 0.75, 0.99, 1, 0.25, 0.6]) {
          reveal.update(p);
        }
        expect(reveal.cages.length).toBe(0);
        reveal.dispose();
        const sentinelAfter = new THREE.MeshBasicMaterial();
        expect(sentinelAfter.id - sentinelBefore.id).toBe(1);
        expect(disposedMats.length).toBe(0);
        sentinelBefore.dispose();
        sentinelAfter.dispose();
      }
    } finally {
      THREE.Material.prototype.dispose = origMatDispose;
    }
  });

  test("applyWireframeScanReveal rolls back cageMat, earlier cages, and hooks on mid-loop EdgesGeometry throw during init and update rebuild", () => {
    const origMatDispose = THREE.Material.prototype.dispose;
    const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
    const disposedMats: THREE.Material[] = [];
    const disposedGeos: THREE.BufferGeometry[] = [];

    THREE.Material.prototype.dispose = function (this: THREE.Material) {
      disposedMats.push(this);
      return origMatDispose.call(this);
    };
    THREE.BufferGeometry.prototype.dispose = function (this: THREE.BufferGeometry) {
      disposedGeos.push(this);
      return origGeoDispose.call(this);
    };

    const g1 = new THREE.BoxGeometry(1, 1, 1);
    const g2 = new THREE.BoxGeometry(1, 1, 1);
    const m1 = new THREE.MeshStandardMaterial();
    const m2 = new THREE.MeshStandardMaterial();
    const origGetIndex = g2.getIndex.bind(g2);

    try {
      const initGroup = new THREE.Group();
      const mesh1 = new THREE.Mesh(g1, m1);
      const mesh2 = new THREE.Mesh(g2, m2);
      initGroup.add(mesh1, mesh2);

      g2.getIndex = () => {
        throw new Error("edges-init-boom");
      };

      const beforeInit = new THREE.MeshBasicMaterial();
      expect(() => applyWireframeScanReveal(initGroup)).toThrow("edges-init-boom");
      const afterInit = new THREE.MeshBasicMaterial();

      const allocatedInitMats = afterInit.id - beforeInit.id - 1;
      const disposedInitShaderMats = disposedMats.filter((m) => m instanceof THREE.ShaderMaterial);
      expect(disposedInitShaderMats.length).toBe(1);
      expect(disposedMats.length).toBe(allocatedInitMats);
      expect(disposedGeos.length).toBe(1);
      expect(disposedGeos[0]).toBeInstanceOf(THREE.EdgesGeometry);
      expect(mesh1.children.length).toBe(0);
      expect(mesh2.children.length).toBe(0);
      expect(hasMaterialHook(m1, "wireframe-scan-reveal")).toBe(false);
      expect(hasMaterialHook(m2, "wireframe-scan-reveal")).toBe(false);
      expect(mesh1.customDepthMaterial).toBeUndefined();
      expect(mesh2.customDepthMaterial).toBeUndefined();

      beforeInit.dispose();
      afterInit.dispose();

      g2.getIndex = origGetIndex;
      disposedMats.length = 0;
      disposedGeos.length = 0;

      const reveal = applyWireframeScanReveal(initGroup, { autoDisposeOnComplete: true });
      expect(reveal.cages.length).toBe(2);
      reveal.update(1);
      expect(reveal.cages.length).toBe(0);

      disposedMats.length = 0;
      disposedGeos.length = 0;
      g2.getIndex = () => {
        throw new Error("edges-rebuild-boom");
      };

      const beforeRebuild = new THREE.MeshBasicMaterial();
      expect(() => reveal.update(0.4)).toThrow("edges-rebuild-boom");
      const afterRebuild = new THREE.MeshBasicMaterial();

      expect(afterRebuild.id - beforeRebuild.id - 1).toBe(1);
      expect(disposedMats.length).toBe(1);
      expect(disposedMats[0]).toBeInstanceOf(THREE.ShaderMaterial);
      expect(disposedGeos.length).toBe(1);
      expect(disposedGeos[0]).toBeInstanceOf(THREE.EdgesGeometry);
      expect(reveal.cages.length).toBe(0);
      expect(mesh1.children.length).toBe(0);
      expect(mesh2.children.length).toBe(0);

      g2.getIndex = origGetIndex;
      reveal.update(0.5);
      expect(reveal.cages.length).toBe(2);
      reveal.dispose();
      expect(reveal.cages.length).toBe(0);

      beforeRebuild.dispose();
      afterRebuild.dispose();
    } finally {
      g2.getIndex = origGetIndex;
      THREE.Material.prototype.dispose = origMatDispose;
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      g1.dispose();
      g2.dispose();
      m1.dispose();
      m2.dispose();
    }
  });

  test("bakeTreeImpostorAtlas disposes per-subject ShaderMaterials when renderer.render or part setup throws", () => {
    const origMatDispose = THREE.Material.prototype.dispose;
    const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
    const disposedMats: THREE.Material[] = [];
    const disposedGeos: THREE.BufferGeometry[] = [];

    THREE.Material.prototype.dispose = function (this: THREE.Material) {
      disposedMats.push(this);
      return origMatDispose.call(this);
    };
    THREE.BufferGeometry.prototype.dispose = function (this: THREE.BufferGeometry) {
      disposedGeos.push(this);
      return origGeoDispose.call(this);
    };

    const normalSub = makeTwoPartSubject(false);
    const badPartSub = makeTwoPartSubject(true);

    try {
      const scenesOnFail: THREE.Scene[] = [];
      const failFirstPassRenderer = makeMinimalAtlasRenderer((callIdx, scene) => {
        if (callIdx === 1) {
          scenesOnFail.push(scene);
          throw new Error("atlas-render-boom");
        }
      });

      const before1 = new THREE.MeshBasicMaterial();
      expect(() =>
        bakeTreeImpostorAtlas(failFirstPassRenderer, [normalSub.subject], {
          cellSize: 32,
          around: 4,
          tilts: [10, 45],
          samples: 0,
        }),
      ).toThrow("atlas-render-boom");
      const after1 = new THREE.MeshBasicMaterial();

      expect(after1.id - before1.id - 1).toBe(3);
      expect(disposedMats.length).toBe(3);
      expect(disposedMats.every((m) => m instanceof THREE.ShaderMaterial)).toBe(true);
      expect(disposedGeos.length).toBe(1);
      expect(scenesOnFail[0]?.children.length).toBe(0);
      expect(failFirstPassRenderer.autoClear).toBe(false);
      expect(failFirstPassRenderer.getClearAlpha()).toBe(0.75);

      before1.dispose();
      after1.dispose();

      disposedMats.length = 0;
      disposedGeos.length = 0;
      const failSecondPassRenderer = makeMinimalAtlasRenderer((callIdx) => {
        if (callIdx === 10) {
          throw new Error("atlas-normal-pass-boom");
        }
      });

      const before2 = new THREE.MeshBasicMaterial();
      expect(() =>
        bakeTreeImpostorAtlas(failSecondPassRenderer, [normalSub.subject], {
          cellSize: 32,
          around: 4,
          tilts: [10, 45],
          samples: 0,
        }),
      ).toThrow("atlas-normal-pass-boom");
      const after2 = new THREE.MeshBasicMaterial();

      expect(after2.id - before2.id - 1).toBe(6);
      expect(disposedMats.length).toBe(6);
      expect(disposedMats.every((m) => m instanceof THREE.ShaderMaterial)).toBe(true);
      expect(disposedGeos.length).toBe(2);

      before2.dispose();
      after2.dispose();

      disposedMats.length = 0;
      disposedGeos.length = 0;
      const okRenderer = makeMinimalAtlasRenderer();

      const before3 = new THREE.MeshBasicMaterial();
      expect(() =>
        bakeTreeImpostorAtlas(okRenderer, [badPartSub.subject], {
          cellSize: 32,
          around: 4,
          tilts: [10, 45],
          samples: 0,
        }),
      ).toThrow("part2-attr-boom");
      const after3 = new THREE.MeshBasicMaterial();

      expect(after3.id - before3.id - 1).toBe(2);
      expect(disposedMats.length).toBe(2);
      expect(disposedMats.every((m) => m instanceof THREE.ShaderMaterial)).toBe(true);
      expect(disposedGeos.length).toBe(1);

      before3.dispose();
      after3.dispose();

      disposedMats.length = 0;
      disposedGeos.length = 0;
      const beforeOk = new THREE.MeshBasicMaterial();
      const atlas = bakeTreeImpostorAtlas(okRenderer, [normalSub.subject], {
        cellSize: 32,
        around: 4,
        tilts: [10, 45],
        samples: 0,
      });
      const afterOk = new THREE.MeshBasicMaterial();

      expect(afterOk.id - beforeOk.id - 1).toBe(6);
      expect(disposedMats.length).toBe(6);
      expect(atlas.rows).toBe(2);
      atlas.dispose();
      atlas.dispose();

      beforeOk.dispose();
      afterOk.dispose();
    } finally {
      THREE.Material.prototype.dispose = origMatDispose;
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      normalSub.cleanup();
      badPartSub.cleanup();
    }
  });
});
