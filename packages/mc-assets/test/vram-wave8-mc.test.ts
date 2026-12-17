import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";

import type { ModelRendererApi } from "../src/model";
import { createMinecraftParticles } from "../src/particles";
import { buildScreen } from "../src/screen";
import { createScreenEffects } from "../src/screen-effects";

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

const prevDoc = (globalThis as { document?: unknown }).document;
afterEach(() => {
  (globalThis as { document?: unknown }).document = prevDoc;
});

function installStubCanvasDocument() {
  (globalThis as { document?: unknown }).document = {
    createElement: () => ({
      width: 64,
      height: 64,
      getContext: () => ({
        fillStyle: "",
        fillRect: () => {},
        drawImage: () => {},
        clearRect: () => {},
        createRadialGradient: () => ({ addColorStop: () => {} }),
      }),
    }),
  };
}

describe("Wave-8 mc-assets VRAM lifecycle fixes", () => {
  test("Issue 5: createMinecraftParticles guards against dispose() during in-flight ready() and clears refs", async () => {
    installStubCanvasDocument();
    let releaseRead!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const renderer: ModelRendererApi = {
      async parseBlockstate() {
        return [{ model: "stone" }];
      },
      async resolveModelData() {
        return { textures: { particle: "block/stone" } } as never;
      },
      async loadModel() {
        return new THREE.Group();
      },
      async readFile(path) {
        if (path.endsWith(".json")) {
          return new TextEncoder().encode(JSON.stringify({ textures: ["minecraft:smoke_0"] }));
        }
        return null;
      },
      async readTexture() {
        await gate;
        return { image: { width: 16, height: 16 } };
      },
    };

    const parent = new THREE.Group();
    const particles = createMinecraftParticles([], { renderer });
    parent.add(particles.group);

    const opaqueMesh = particles.group.getObjectByName("particles-opaque") as THREE.Mesh;
    const opaqueMat = opaqueMesh.material as THREE.ShaderMaterial;

    const readyPromise = particles.ready("smoke_0");
    await Promise.resolve();
    particles.dispose();

    expect(particles.group.parent).toBeNull();
    expect(opaqueMat.uniforms.map!.value).toBeNull();

    releaseRead();
    await readyPromise;

    expect(opaqueMat.uniforms.map!.value).toBeNull();
    particles.dispose();
  });

  test("Issue 5: createScreenEffects guards against dispose() during in-flight ready() and detaches cleanly", async () => {
    let releaseTexture!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseTexture = resolve;
    });
    let markReadStarted!: () => void;
    const readStarted = new Promise<void>((resolve) => {
      markReadStarted = resolve;
    });
    let blockReads = 0;
    const renderer: ModelRendererApi = {
      async parseBlockstate() {
        return [{ model: "glass" }];
      },
      async resolveModelData() {
        return { textures: { particle: "block/glass" } } as never;
      },
      async loadModel() {
        return new THREE.Group();
      },
      async readTexture(path) {
        if (path.includes("glass")) {
          blockReads += 1;
          markReadStarted();
          await gate;
        }
        return { image: { path } };
      },
    };

    const parent = new THREE.Group();
    const eye = await createScreenEffects([], { renderer });
    parent.add(eye.group);

    const readyPromise = eye.ready("glass");
    await readStarted;
    eye.dispose();

    expect(eye.group.parent).toBeNull();
    const disposedTextures: THREE.Texture[] = [];
    const origDispose = THREE.Texture.prototype.dispose;
    const disposeSpy = spyOn(THREE.Texture.prototype, "dispose").mockImplementation(function (
      this: THREE.Texture,
    ) {
      disposedTextures.push(this);
      return origDispose.call(this);
    });
    try {
      releaseTexture();
      await readyPromise;
    } finally {
      disposeSpy.mockRestore();
    }

    expect(blockReads).toBe(1);
    expect(
      disposedTextures.some((tex) => (tex.image as { path?: string })?.path?.includes("glass")),
    ).toBe(true);
    const insideMesh = eye.group.getObjectByName("in-block") as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.MeshBasicMaterial
    >;
    expect(insideMesh.material.map).toBeNull();
    eye.dispose();
  });

  test("Issue 6: buildScreen().dispose() frees texture, geometry, material, detaches meshes, and is idempotent", () => {
    installStubCanvasDocument();
    const font = {
      tinted: () => ({}),
      print: (_ctx: unknown, _tint: unknown, line: string, x: number) => x + line.length * 6,
    };
    const scene = new THREE.Scene();
    const screen = buildScreen(font, {
      at: [0, 0, 0],
      keys: () => ({ on: 0, lines: ["BOOT OK"] }),
      power: () => 1.2,
    });
    scene.add(screen.glass, screen.glow);

    const mat = screen.glass.material as THREE.MeshBasicMaterial;
    const geoDisposed = trackDispose(screen.glass.geometry);
    const matDisposed = trackDispose(mat);
    const texDisposed = trackDispose(mat.map!);

    screen.dispose();
    screen.dispose();

    expect(geoDisposed.count).toBe(1);
    expect(matDisposed.count).toBe(1);
    expect(texDisposed.count).toBe(1);
    expect(screen.glass.parent).toBeNull();
    expect(screen.glow.parent).toBeNull();
  });
});
