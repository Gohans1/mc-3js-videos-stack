// @ts-nocheck
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";

import { pickSupportHit } from "../checks/pops.mjs";
import { inside } from "./target";

const SOLE_CLEARANCE = 0.03;
const AABB_PAD = 1e-4;

const isGround = (material) =>
  Boolean(
    material?.visible && (!material.transparent || (material.opacity >= 0.5 && material.depthWrite)),
  );
const mayBeGround = (material) =>
  Array.isArray(material) ? material.some(isGround) : isGround(material);

const versionOf = (attribute) =>
  attribute ? (attribute.isInterleavedBufferAttribute ? attribute.data.version : attribute.version) : 0;

const trees = new WeakMap();
const treeOf = (geometry) => {
  const position = geometry.attributes.position;
  if (!position) return null;
  const stamp = `${versionOf(position)}|${versionOf(geometry.index)}|${geometry.drawRange.start}|${geometry.drawRange.count}`;
  const known = trees.get(geometry);
  if (known) return known.stamp === stamp ? known.tree : null;
  const tree = new MeshBVH(geometry, { indirect: true });
  trees.set(geometry, { stamp, tree });
  return tree;
};

const targetReaches = new WeakMap();
const reachesOf = (geometry) => {
  const targets = geometry.morphAttributes.position;
  const stamp = targets.map(versionOf).join();
  const known = targetReaches.get(geometry);
  if (known?.stamp === stamp) return known.reaches;
  const base = new THREE.Vector3();
  const moved = new THREE.Vector3();
  const reaches = targets.map((target) => {
    const reach = new THREE.Vector3();
    for (let i = 0; i < target.count; i++) {
      moved.fromBufferAttribute(target, i);
      if (!geometry.morphTargetsRelative)
        moved.sub(base.fromBufferAttribute(geometry.attributes.position, i));
      reach.max(moved.set(Math.abs(moved.x), Math.abs(moved.y), Math.abs(moved.z)));
    }
    return reach;
  });
  targetReaches.set(geometry, { stamp, reaches });
  return reaches;
};

const boxes = new WeakMap();
const instanceBoxes = (mesh) => {
  const version = versionOf(mesh.instanceMatrix);
  const known = boxes.get(mesh);
  if (known && known.version === version && known.count === mesh.count) return known.data;
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  const data = new Float32Array(mesh.count * 6);
  const matrix = new THREE.Matrix4();
  const box = new THREE.Box3();
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    box.copy(mesh.geometry.boundingBox).applyMatrix4(matrix);
    box.min.toArray(data, i * 6);
    box.max.toArray(data, i * 6 + 3);
  }
  boxes.set(mesh, { version, count: mesh.count, data });
  return data;
};

export const supportSampler = (scene) => {
  const ray = new THREE.Raycaster(undefined, new THREE.Vector3(0, -1, 0), 0, SOLE_CLEARANCE * 2);
  const local = new THREE.Ray();
  const inverse = new THREE.Matrix4();
  const instanceMatrix = new THREE.Matrix4();
  const placed = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  const normal = new THREE.Vector3();
  const segment = new THREE.Box3();
  const end = new THREE.Vector3();
  const morphReach = new THREE.Vector3();
  const swept = new THREE.Box3();
  const triangle = new THREE.Triangle();
  let meshes;

  const hitsWhereMorphed = (object, tree) => {
    const { geometry, material, morphTargetInfluences } = object;
    morphReach.setScalar(AABB_PAD);
    reachesOf(geometry).forEach((most, k) =>
      morphReach.addScaledVector(most, Math.abs(morphTargetInfluences?.[k] ?? 0)),
    );
    swept.makeEmpty();
    swept.expandByPoint(local.origin);
    swept.expandByPoint(ray.ray.at(ray.far, end).applyMatrix4(inverse));
    swept.expandByVector(morphReach);
    const found = [];
    tree.shapecast({
      intersectsBounds: (box) => box.intersectsBox(swept),
      intersectsTriangle: (_, face) => {
        const materialIndex = Array.isArray(material)
          ? geometry.groups.find((g) => face * 3 >= g.start && face * 3 < g.start + g.count)
              ?.materialIndex
          : 0;
        const side = (Array.isArray(material) ? material[materialIndex] : material)?.side;
        if (side === undefined) return;
        const [a, b, c] = [0, 1, 2].map((k) => geometry.index?.getX(face * 3 + k) ?? face * 3 + k);
        object.getVertexPosition(a, triangle.a);
        object.getVertexPosition(b, triangle.b);
        object.getVertexPosition(c, triangle.c);
        const back = side === THREE.BackSide;
        const point = local.intersectTriangle(
          back ? triangle.c : triangle.a,
          triangle.b,
          back ? triangle.a : triangle.c,
          side !== THREE.DoubleSide,
          new THREE.Vector3(),
        );
        if (point)
          found.push({ point, face: { materialIndex, normal: triangle.getNormal(new THREE.Vector3()) } });
      },
    });
    return found;
  };

  const castAt = (object, tree, matrix, instanceId, out) => {
    local.copy(ray.ray).applyMatrix4(inverse.copy(matrix).invert());
    const hits = object.geometry.morphAttributes.position
      ? hitsWhereMorphed(object, tree)
      : tree.raycast(local, object.material);
    for (const hit of hits) {
      const point = hit.point.clone().applyMatrix4(matrix);
      const distance = point.distanceTo(ray.ray.origin);
      if (distance <= ray.far) out.push({ object, face: hit.face, instanceId, point, distance });
    }
  };

  const cast = (object, out) => {
    const native = object.isInstancedMesh
      ? THREE.InstancedMesh.prototype.raycast
      : THREE.Mesh.prototype.raycast;
    const tree =
      object.raycast === native && !object.isBatchedMesh && !object.morphTexture
        ? treeOf(object.geometry)
        : null;
    if (!tree) {
      ray.intersectObject(object, false, out);
      return;
    }
    if (!object.isInstancedMesh) {
      castAt(object, tree, object.matrixWorld, undefined, out);
      return;
    }
    const data = instanceBoxes(object);
    inverse.copy(object.matrixWorld).invert();
    end.copy(ray.ray.origin).addScaledVector(ray.ray.direction, ray.far);
    segment.makeEmpty();
    segment.expandByPoint(end.applyMatrix4(inverse));
    segment.expandByPoint(end.copy(ray.ray.origin).applyMatrix4(inverse));
    segment.expandByScalar(AABB_PAD);
    const { min, max } = segment;
    for (let i = 0, k = 0; i < object.count; i++, k += 6) {
      if (
        data[k] > max.x ||
        data[k + 1] > max.y ||
        data[k + 2] > max.z ||
        data[k + 3] < min.x ||
        data[k + 4] < min.y ||
        data[k + 5] < min.z
      )
        continue;
      object.getMatrixAt(i, instanceMatrix);
      placed.multiplyMatrices(object.matrixWorld, instanceMatrix);
      if (placed.determinant() !== 0) castAt(object, tree, placed, i, out);
    }
  };

  return {
    nextFrame() {
      meshes = undefined;
    },
    at(sole, actor) {
      if (!meshes) {
        meshes = [];
        scene.traverseVisible((object) => {
          if (!object.isMesh || object.isSkinnedMesh || !mayBeGround(object.material)) return;
          let box = null;
          if (!object.isInstancedMesh && !object.isBatchedMesh && object.geometry) {
            if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
            if (object.geometry.boundingBox && !object.geometry.boundingBox.isEmpty())
              box = object.geometry.boundingBox.clone().applyMatrix4(object.matrixWorld);
          }
          meshes.push({ object, box });
        });
      }
      const x = sole.x;
      const yMin = sole.y - SOLE_CLEARANCE - AABB_PAD;
      const yMax = sole.y + SOLE_CLEARANCE + AABB_PAD;
      const z = sole.z;
      ray.ray.origin.copy(sole);
      ray.ray.origin.y += SOLE_CLEARANCE;
      const hits = [];
      for (const { box, object } of meshes) {
        if (
          box &&
          (x < box.min.x - AABB_PAD ||
            x > box.max.x + AABB_PAD ||
            z < box.min.z - AABB_PAD ||
            z > box.max.z + AABB_PAD ||
            yMax < box.min.y ||
            yMin > box.max.y)
        )
          continue;
        cast(object, hits);
      }
      const surfaces = new Map();
      for (const { object, face, instanceId, batchId, point, distance } of hits) {
        const itemId = instanceId ?? batchId;
        const material = Array.isArray(object.material)
          ? object.material[face?.materialIndex]
          : object.material;
        if (!face || inside(actor, object) || !isGround(material)) continue;
        const matrix = object.matrixWorld.clone();
        if (itemId !== undefined) {
          object.getMatrixAt(itemId, instanceMatrix);
          matrix.multiply(instanceMatrix);
        }
        normal.copy(face.normal).applyNormalMatrix(normalMatrix.getNormalMatrix(matrix));
        if (normal.y <= 0.45) continue;
        const id = itemId === undefined ? object.uuid : `${object.uuid}:${itemId}`;
        if (surfaces.get(id)?.distance <= distance) continue;
        surfaces.set(id, {
          distance,
          id,
          position: point.clone().applyMatrix4(inverse.copy(matrix).invert()).toArray(),
          scale: new THREE.Vector3().setFromMatrixScale(matrix).toArray(),
          height: sole.y - point.y,
        });
      }
      const top = pickSupportHit([...surfaces.values()]);
      if (!top) return null;
      surfaces.delete(top.id);
      const bare = ({ id, position, scale, height }) => ({ id, position, scale, height });
      return { ...bare(top), under: [...surfaces.values()].map(bare) };
    },
  };
};
