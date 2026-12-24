import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { createDecalGeometry } from "../src/decals";
import { createForest } from "../src/grass";
import { configureShadowLight, createCascadedSun, snapShadowCamera } from "../src/shadows";
import { createVolumetricExplosion, createVolumetricFire } from "../src/volumetric-fx";

function assertBoxFitsShadowFrustum(light: THREE.DirectionalLight, box: THREE.Box3): void {
  light.updateMatrixWorld(true);
  light.target.updateMatrixWorld(true);
  const cam = light.shadow.camera;
  cam.position.copy(light.position);
  cam.lookAt(light.target.position);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  const viewProj = new THREE.Matrix4().multiplyMatrices(
    cam.projectionMatrix,
    cam.matrixWorldInverse,
  );
  const frustum = new THREE.Frustum().setFromProjectionMatrix(viewProj);
  const center = box.getCenter(new THREE.Vector3());
  expect(frustum.containsPoint(center)).toBe(true);
  expect(frustum.intersectsBox(box)).toBe(true);

  const corner = new THREE.Vector3();
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        corner.set(
          ix ? box.max.x : box.min.x,
          iy ? box.max.y : box.min.y,
          iz ? box.max.z : box.min.z,
        );
        corner.applyMatrix4(viewProj);
        expect(corner.x).toBeGreaterThanOrEqual(-1.001);
        expect(corner.x).toBeLessThanOrEqual(1.001);
        expect(corner.y).toBeGreaterThanOrEqual(-1.001);
        expect(corner.y).toBeLessThanOrEqual(1.001);
        expect(corner.z).toBeGreaterThanOrEqual(-1.001);
        expect(corner.z).toBeLessThanOrEqual(1.001);
      }
    }
  }
}

describe("SOTA shadow, material hook, LUT shaper, and forest contracts", () => {
  test("configureShadowLight fits directional frustum tightly around origin and off-origin boxes without leaking _tmpMat translation", () => {
    const originBox = new THREE.Box3(new THREE.Vector3(-2, 0, -2), new THREE.Vector3(2, 4, 2));
    const dirOrigin = new THREE.DirectionalLight(0xffffff, 2);
    dirOrigin.position.set(10, 17, 10);
    configureShadowLight(dirOrigin, { bounds: originBox, padding: 1 });
    assertBoxFitsShadowFrustum(dirOrigin, originBox);

    const offBox = new THREE.Box3(new THREE.Vector3(100, 0, 50), new THREE.Vector3(104, 4, 54));
    const dirOff = new THREE.DirectionalLight(0xffffff, 2);
    dirOff.position.set(112, 17, 62);
    dirOff.target.position.set(102, 2, 52);
    configureShadowLight(dirOff, { bounds: offBox, padding: 1 });
    assertBoxFitsShadowFrustum(dirOff, offBox);

    const beforeSnap = dirOff.position.clone();
    snapShadowCamera(dirOff, new THREE.Vector3(102, 2, 52));
    expect(dirOff.position.distanceTo(beforeSnap)).toBeLessThan(1.5);
  });

  test("createCascadedSun.dispose restores pre-existing onBeforeCompile hooks and cleans plain materials", () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const customHook: THREE.Material["onBeforeCompile"] = () => {};
    const hookedMat = new THREE.MeshStandardMaterial({ color: 0x888888 });
    hookedMat.onBeforeCompile = customHook;
    const plainMat = new THREE.MeshStandardMaterial({ color: 0xcccccc });

    const geo = new THREE.BoxGeometry(1, 1, 1);
    scene.add(new THREE.Mesh(geo, hookedMat), new THREE.Mesh(geo, plainMat));

    const sun = createCascadedSun(scene, cam, { cascades: 2, shadowMapSize: 256 });
    sun.setupScene(scene);
    expect(hookedMat.onBeforeCompile).not.toBe(customHook);

    sun.dispose();
    expect(hookedMat.onBeforeCompile).toBe(customHook);
    expect(Object.prototype.hasOwnProperty.call(plainMat, "onBeforeCompile")).toBe(false);

    geo.dispose();
    hookedMat.dispose();
    plainMat.dispose();
  });

  test("createForest throws a clear error when given a custom tree with zero Mesh children", () => {
    const emptyTree = new THREE.Group();
    expect(() => createForest({ tree: emptyTree, count: 2 })).toThrow(/no Mesh children/i);
  });

  test("volumetric fire/explosion use premultipliedAlpha", () => {
    const fire = createVolumetricFire();
    expect(fire.material.premultipliedAlpha).toBe(true);
    fire.dispose();

    const boom = createVolumetricExplosion();
    const fb = boom.group.getObjectByName("explosion-fireball") as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.ShaderMaterial
    >;
    expect(fb.material.premultipliedAlpha).toBe(true);
    boom.dispose();
  });

  test("createDecalGeometry with MeshBVH matches brute-force on non-indexed and indirect BVH meshes without mutating caller geometry", () => {
    const indexedGeo = new THREE.SphereGeometry(2, 16, 12);
    const nonIndexedGeo = indexedGeo.toNonIndexed();
    const mat = new THREE.MeshBasicMaterial();

    const meshNonIdx = new THREE.Mesh(nonIndexedGeo, mat);
    const refDecal = createDecalGeometry(meshNonIdx, [0, 0, 2], [0, 0, 1], [1, 1, 1], {
      useBvh: false,
    });
    const bvhDecal = createDecalGeometry(meshNonIdx, [0, 0, 2], [0, 0, 1], [1, 1, 1], {
      useBvh: true,
    });
    expect(nonIndexedGeo.index).toBeNull();
    expect(bvhDecal.getAttribute("position").count).toBe(refDecal.getAttribute("position").count);
    expect(bvhDecal.getAttribute("position").count).toBeGreaterThan(24);
    refDecal.computeBoundingBox();
    bvhDecal.computeBoundingBox();
    expect(bvhDecal.boundingBox!.min.distanceTo(refDecal.boundingBox!.min)).toBeLessThan(1e-4);
    expect(bvhDecal.boundingBox!.max.distanceTo(refDecal.boundingBox!.max)).toBeLessThan(1e-4);

    const meshIdx = new THREE.Mesh(indexedGeo, mat);
    const directDecal = createDecalGeometry(meshIdx, [0, 0, 2], [0, 0, 1], [1, 1, 1], {
      useBvh: false,
    });
    (indexedGeo as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = new MeshBVH(
      indexedGeo,
      {
        indirect: true,
      },
    );
    const indirectDecal = createDecalGeometry(meshIdx, [0, 0, 2], [0, 0, 1], [1, 1, 1]);
    expect(indirectDecal.getAttribute("position").count).toBe(
      directDecal.getAttribute("position").count,
    );
    directDecal.computeBoundingBox();
    indirectDecal.computeBoundingBox();
    expect(indirectDecal.boundingBox!.min.distanceTo(directDecal.boundingBox!.min)).toBeLessThan(
      1e-4,
    );
    expect(indirectDecal.boundingBox!.max.distanceTo(directDecal.boundingBox!.max)).toBeLessThan(
      1e-4,
    );

    refDecal.dispose();
    bvhDecal.dispose();
    directDecal.dispose();
    indirectDecal.dispose();
    indexedGeo.dispose();
    nonIndexedGeo.dispose();
    mat.dispose();
  });
});
