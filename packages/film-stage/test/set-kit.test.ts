import { describe, expect, it } from "bun:test";
import * as THREE from "three";

import {
  box,
  carveOut,
  createInstancedBoxBatch,
  cutFrom,
  gpuResidency,
  hideWithin,
  shadowed,
  splitMeshByPredicate,
  stripBelow,
  wall,
} from "../src/set-kit";

describe("box, wall & shadowed", () => {
  it("runs the texture of a wall on across its openings, on both faces", () => {
    const hole = { u0: 1.3, u1: 2.1, v0: 0.9, v1: 2.1 };
    const w = wall(4, 3, 0.2, new THREE.MeshStandardMaterial(), [hole]);
    for (const child of w.children as THREE.Mesh[]) {
      const g = child.geometry;
      const [p, n, uv] = [g.getAttribute("position"), g.getAttribute("normal"), g.getAttribute("uv")];
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(n.getZ(i)) < 0.5) continue;
        const along = p.getX(i) + child.position.x;
        expect(uv.getX(i)).toBeCloseTo(n.getZ(i) > 0 ? along : 4 - along, 5);
        expect(uv.getY(i)).toBeCloseTo(p.getY(i) + child.position.y, 5);
      }
    }
  });

  it("places corner boxes with metre UVs and decomposes walls around rectangular holes", () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#888888" });
    const parent = new THREE.Group();
    const b = box(2, 3, 0.5, mat, [1, 2, 3], parent);
    expect(b.parent).toBe(parent);
    expect(b.position.toArray()).toEqual([2, 3.5, 3.25]);
    expect(b.castShadow).toBe(true);
    expect(b.receiveShadow).toBe(true);
    const uv = b.geometry.getAttribute("uv") as THREE.BufferAttribute;
    let maxU = 0;
    let maxV = 0;
    for (let i = 0; i < uv.count; i++) {
      maxU = Math.max(maxU, uv.getX(i));
      maxV = Math.max(maxV, uv.getY(i));
    }
    expect(maxU).toBeCloseTo(2, 5);
    expect(maxV).toBeCloseTo(3, 5);

    const outer = new THREE.MeshStandardMaterial({ color: "#cccccc" });
    const inner = new THREE.MeshStandardMaterial({ color: "#aaaaaa" });
    const jamb = new THREE.MeshStandardMaterial({ color: "#666666" });
    const holes = [
      { u0: 1, u1: 2.2, v0: 0.9, v1: 2.1 },
      { u0: 3.5, u1: 4.5, v0: 0, v1: 2.1 },
    ];
    const w = wall(6, 3, 0.25, { outer, inner, jamb }, holes);
    let volume = 0;
    const holeBoxes = holes.map(
      (h) => new THREE.Box3(new THREE.Vector3(h.u0 + 1e-4, h.v0 + 1e-4, 0.001), new THREE.Vector3(h.u1 - 1e-4, h.v1 - 1e-4, 0.249)),
    );
    w.updateMatrixWorld(true);
    for (const child of w.children) {
      const m = child as THREE.Mesh;
      expect(Array.isArray(m.material)).toBe(true);
      const bb = new THREE.Box3().setFromObject(m);
      const sz = bb.getSize(new THREE.Vector3());
      volume += sz.x * sz.y * sz.z;
      for (const hb of holeBoxes) {
        expect(bb.intersectsBox(hb)).toBe(false);
      }
    }
    const expectedVol = (6 * 3 - 1.2 * 1.2 - 1.0 * 2.1) * 0.25;
    expect(volume).toBeCloseTo(expectedVol, 4);

    shadowed(w, { cast: false, receive: true });
    for (const child of w.children) {
      expect(child.castShadow).toBe(false);
      expect(child.receiveShadow).toBe(true);
    }
  });
});

describe("hideWithin, carveOut & cutFrom", () => {
  it("hides small overlapping props while sparing large ground and carves lot on cloned materials", () => {
    const root = new THREE.Group();
    const groundMat = new THREE.MeshStandardMaterial({ color: "#444444" });
    const smallMat = new THREE.MeshStandardMaterial({ color: "#777777" });
    const ground = new THREE.Mesh(new THREE.BoxGeometry(30, 0.2, 30), groundMat);
    const hydrant = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1, 0.4), smallMat);
    hydrant.position.set(1, 0.5, 1);
    const farProp = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), smallMat);
    farProp.position.set(12, 0.5, 12);
    root.add(ground, hydrant, farProp);

    const lot = new THREE.Box3(new THREE.Vector3(-2, -1, -2), new THREE.Vector3(4, 5, 4));
    expect(hideWithin(root, lot)).toBe(1);
    expect(hydrant.visible).toBe(false);
    expect(ground.visible).toBe(true);
    expect(farProp.visible).toBe(true);

    hydrant.visible = true;
    const carvedCount = carveOut(root, lot);
    expect(carvedCount).toBe(2);
    expect(ground.material).not.toBe(groundMat);
    expect((ground.material as THREE.Material).clippingPlanes?.length).toBe(6);
    expect((ground.material as THREE.Material).clipIntersection).toBe(true);
    expect((ground.material as THREE.Material).clipShadows).toBe(true);
    expect(groundMat.clippingPlanes).toBeNull();
    expect(farProp.material).toBe(smallMat);
  });

  it("extracts centered grounded subset in cutFrom and throws on empty region", () => {
    const pack = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: "#999999" });
    const a = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4), mat);
    a.position.set(10, 3, 5);
    const b = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4), mat);
    b.position.set(-10, 1, -5);
    pack.add(a, b);

    const cut = cutFrom(pack, new THREE.Box3(new THREE.Vector3(8, 0, 2), new THREE.Vector3(12, 6, 8)));
    const boxCut = new THREE.Box3().setFromObject(cut);
    const center = boxCut.getCenter(new THREE.Vector3());
    expect(cut.children.length).toBe(1);
    expect(center.x).toBeCloseTo(0, 5);
    expect(center.z).toBeCloseTo(0, 5);
    expect(boxCut.min.y).toBeCloseTo(0, 5);

    expect(() =>
      cutFrom(pack, new THREE.Box3(new THREE.Vector3(50, 0, 50), new THREE.Vector3(55, 5, 55))),
    ).toThrow(/no mesh centered/i);
  });
});

describe("stripBelow & splitMeshByPredicate", () => {
  it("non-destructively strips lower triangles and splits indexed/non-indexed meshes conserving triangles", () => {
    const geo = new THREE.PlaneGeometry(2, 2, 1, 2);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, pos.getZ(i) > 0 ? 1 : 0);
    }
    const origIndexCount = geo.index!.count;
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
    const root = new THREE.Group().add(mesh);

    const stripped = stripBelow(root, 0.25);
    expect(stripped).toBeGreaterThan(0);
    expect(geo.index!.count).toBe(origIndexCount);
    expect((mesh.geometry as THREE.BufferGeometry).index!.count).toBeLessThan(origIndexCount);

    const boxGeo = new THREE.BoxGeometry(2, 2, 2, 1, 2, 1);
    const triTotal = boxGeo.index!.count / 3;
    const boxMesh = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial());
    const { partA, partB } = splitMeshByPredicate(
      boxMesh,
      (a, b, c) => (a.y + b.y + c.y) / 3 > 0,
    );
    const trisA = partA.geometry.index!.count / 3;
    const trisB = partB.geometry.index!.count / 3;
    expect(trisA).toBeGreaterThan(0);
    expect(trisB).toBeGreaterThan(0);
    expect(trisA + trisB).toBe(triTotal);
    expect(new THREE.Box3().setFromObject(partA).min.y).toBeGreaterThanOrEqual(-1e-5);
    expect(new THREE.Box3().setFromObject(partB).max.y).toBeLessThanOrEqual(1e-5);

    const nonIdxGeo = boxGeo.toNonIndexed();
    const nonIdxMesh = new THREE.Mesh(nonIdxGeo, new THREE.MeshStandardMaterial());
    const split2 = splitMeshByPredicate(nonIdxMesh, (a, b, c) => (a.x + b.x + c.x) / 3 >= 0);
    expect(split2.partA.geometry.index!.count / 3 + split2.partB.geometry.index!.count / 3).toBe(
      nonIdxGeo.getAttribute("position").count / 3,
    );
  });
});

describe("gpuResidency & createInstancedBoxBatch", () => {
  it("disposes only out-of-band geometries and non-RT textures across band switches", () => {
    const disposed = new Set<string>();
    const track = <T extends THREE.EventDispatcher>(name: string, res: T): T => {
      res.addEventListener("dispose", () => disposed.add(name));
      return res;
    };

    const sharedTex = track("sharedTex", new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1));
    const tex0 = track("tex0", new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1));
    const tex1 = track("tex1", new THREE.DataTexture(new Uint8Array([0, 255, 0, 255]), 1, 1));
    const rt = new THREE.WebGLRenderTarget(2, 2);
    track("rtTex", rt.texture);

    const geo0 = track("geo0", new THREE.BoxGeometry(1, 1, 1));
    const geo1 = track("geo1", new THREE.BoxGeometry(1, 1, 1));

    const m0 = new THREE.Mesh(geo0, new THREE.MeshStandardMaterial({ map: tex0, emissiveMap: sharedTex }));
    m0.position.set(0, 0, 0);
    const m1 = new THREE.Mesh(
      geo1,
      new THREE.MeshStandardMaterial({ map: tex1, lightMap: sharedTex, alphaMap: rt.texture }),
    );
    m1.position.set(100, 0, 0);
    const root = new THREE.Group().add(m0, m1);

    const update = gpuResidency(root, [0, 100]);
    expect(update(new THREE.Vector3(2, 1, 0))).toBe(0);
    expect(disposed.has("geo1")).toBe(true);
    expect(disposed.has("tex1")).toBe(true);
    expect(disposed.has("geo0")).toBe(false);
    expect(disposed.has("tex0")).toBe(false);
    expect(disposed.has("sharedTex")).toBe(false);
    expect(disposed.has("rtTex")).toBe(false);

    disposed.clear();
    expect(update(new THREE.Vector3(98, 1, 0))).toBe(1);
    expect(disposed.has("geo0")).toBe(true);
    expect(disposed.has("tex0")).toBe(true);
    expect(disposed.has("sharedTex")).toBe(false);
    rt.dispose();
  });

  it("batches boxes per material with corner/centered placement and triplanar UV shader", () => {
    const tex = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
    const matA = new THREE.MeshStandardMaterial({ map: tex });
    const matB = new THREE.MeshStandardMaterial({ color: "#555555" });
    const batch = createInstancedBoxBatch({ worldMetreUv: true });

    batch.add([0, 0, 0], [4, 2, 1], matA);
    batch.add([5, 1, 2], [2, 2, 2], matA, { centered: true, rotation: [0, Math.PI / 4, 0] });
    batch.add([1, 0, -2], [1, 3, 1], matB);

    const built = batch.build();
    expect(built.children.length).toBe(2);
    const instA = built.children[0] as THREE.InstancedMesh;
    const instB = built.children[1] as THREE.InstancedMesh;
    expect(instA.count).toBe(2);
    expect(instB.count).toBe(1);

    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    instA.getMatrixAt(0, m);
    m.decompose(pos, quat, scl);
    expect(pos.toArray()).toEqual([2, 1, 0.5]);
    expect(scl.toArray()).toEqual([4, 2, 1]);

    const fakeShader = {
      vertexShader: "#include <uv_vertex>",
      fragmentShader: "",
      uniforms: {},
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    const batchMatA = instA.material as THREE.Material;
    expect(batchMatA).not.toBe(matA);
    expect(matA.customProgramCacheKey()).not.toContain("world-metre-uv");
    batchMatA.onBeforeCompile(fakeShader, {} as THREE.WebGLRenderer);
    expect(fakeShader.vertexShader).toContain("instanceMatrix[0].xyz");
    expect(fakeShader.vertexShader).toContain("vMapUv *= instFaceSpan");
    expect(batchMatA.customProgramCacheKey()).toContain("world-metre-uv");
    batch.dispose();
  });
});
