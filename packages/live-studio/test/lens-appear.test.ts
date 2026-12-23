import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { lensCheck } from "../render/lens";

type Parts = { deer: THREE.Mesh; other: THREE.Mesh };

const box = (scene: THREE.Scene, name: string, size = 1) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshStandardMaterial());
  mesh.name = name;
  scene.add(mesh);
  return mesh;
};

const found = async (act: (t: number, parts: Parts) => void, cuts: number[] = [], windows: [number, number][] = []) => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 9 / 16, 0.1, 100);
  camera.position.z = 8;
  const deer = box(scene, "deer");
  const other = box(scene, "other");
  other.visible = false;
  const render = Object.assign(async (t: number) => act(t, { deer, other }), {
    tools: { scene, camera, objects: [[deer, "Deer"]] },
  });
  const lines = await lensCheck(render, cuts, 1000, () => {}, async () => {}, windows)("", 0, 0.2);
  return lines.filter((line) => line.includes("off a cut"));
};

const later = (t: number) => t > 0.09;
const switchedOn = (t: number, { deer }: Parts) => void (deer.visible = later(t));

describe("the lens pass and things that switch on or off in view", () => {
  test("names what appears or vanishes, when and where in the frame", async () => {
    expect(await found(switchedOn)).toEqual([
      'WARN appears off a cut: "Deer" at 0.10 s, middle centre of the frame (0.50, 0.50)',
    ]);
    expect(await found((t, { deer }) => void (deer.visible = !later(t)))).toEqual([
      expect.stringContaining('vanishes off a cut: "Deer" at 0.10 s'),
    ]);
  });

  test("a switch on a cut or inside a transition is how films work", async () => {
    expect(await found(switchedOn, [0.1])).toEqual([]);
    expect(await found(switchedOn, [], [[0.05, 0.15]])).toEqual([]);
  });

  test("says nothing about what a viewer cannot see switch", async () => {
    const hidden = async (place: (parts: Parts) => void) =>
      found((t, parts) => {
        place(parts);
        switchedOn(t, parts);
      });
    expect(
      await hidden(({ other }) => {
        other.visible = true;
        other.scale.setScalar(4);
        other.position.z = 3;
      }),
    ).toEqual([]);
    expect(await hidden(({ deer }) => void (deer.position.x = 30))).toEqual([]);
    expect(await hidden(({ deer }) => void deer.scale.setScalar(0.05))).toEqual([]);
  });

  test("a thing that switches while mostly behind something, like one rising out of a floor, is quiet", async () => {
    const coveredUpTo = (top: number) =>
      found((t, { deer, other }) => {
        if (!other.visible) {
          deer.geometry = new THREE.PlaneGeometry(1, 1, 8, 8);
          other.geometry = new THREE.PlaneGeometry(4, 4);
          other.position.set(0, (top * 5) / 8 - 2, 3);
          other.visible = true;
        }
        switchedOn(t, { deer, other });
      });
    expect(await coveredUpTo(0.4)).toEqual([]);
    expect(await coveredUpTo(0)).toHaveLength(1);
  });

  test("a crowd instance or a posed actor in the way hides like any mesh", async () => {
    const behind = (cover: (scene: THREE.Scene) => void) => {
      let added = false;
      return found((t, parts) => {
        if (!added) cover(parts.deer.parent as THREE.Scene);
        added = true;
        switchedOn(t, parts);
      });
    };
    const crowd = (x: number) => (scene: THREE.Scene) => {
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(4, 4, 0.1), new THREE.MeshStandardMaterial(), 1);
      mesh.setMatrixAt(0, new THREE.Matrix4().setPosition(x, 0, 3));
      scene.add(mesh);
    };
    const actor = (scene: THREE.Scene) => {
      const geometry = new THREE.BoxGeometry(4, 4, 0.1);
      const count = geometry.attributes.position!.count;
      const weights = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) weights[i * 4] = 1;
      geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(count * 4, 4));
      geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
      const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
      const bone = new THREE.Bone();
      mesh.add(bone);
      scene.add(mesh);
      mesh.updateMatrixWorld(true);
      mesh.bind(new THREE.Skeleton([bone]));
      bone.position.z = 3;
    };
    expect(await behind(crowd(0))).toEqual([]);
    expect(await behind(crowd(30))).toHaveLength(1);
    expect(await behind(actor)).toEqual([]);
  });

  test("a fade by opacity is not a pop", async () => {
    const fading = await found((t, { deer }) => {
      const material = deer.material as THREE.MeshStandardMaterial;
      material.transparent = true;
      material.opacity = Math.max(0, 1 - t * 6);
      deer.visible = material.opacity > 0;
    });
    expect(fading).toEqual([]);
  });

  test("one stand-in taking another's place is not a pop, registered or not", async () => {
    const swapped = await found((t, { deer, other }) => {
      deer.visible = later(t);
      other.visible = !later(t);
    });
    expect(swapped).toEqual([]);
    const handed = (x: number) =>
      found((t, { deer, other }) => {
        deer.visible = !later(t);
        other.visible = later(t);
        other.position.x = x;
      });
    expect(await handed(1.3)).toEqual([]);
    expect(await handed(3)).toHaveLength(1);
  });
});
