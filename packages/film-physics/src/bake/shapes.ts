import type RAPIER from "@dimforge/rapier3d-compat";

import { toQuat } from "../materials.ts";
import type { PrimitiveShapeSpec, QuatTuple, ShapeSpec, Vec3Tuple } from "../types.ts";
import { toVec } from "./vec.ts";

export function packGroups(group = 0xffff, mask = 0xffff): number {
  return (((group & 0xffff) << 16) | (mask & 0xffff)) >>> 0;
}

function buildPrimitiveColliderDesc(
  rapier: typeof RAPIER,
  shape: PrimitiveShapeSpec,
): RAPIER.ColliderDesc {
  switch (shape.kind) {
    case "box":
      return rapier.ColliderDesc.cuboid(
        Math.max(1e-4, shape.size[0] * 0.5),
        Math.max(1e-4, shape.size[1] * 0.5),
        Math.max(1e-4, shape.size[2] * 0.5),
      );
    case "roundBox": {
      const r = Math.max(1e-4, shape.radius ?? Math.min(...shape.size) * 0.1);
      return rapier.ColliderDesc.roundCuboid(
        Math.max(1e-4, shape.size[0] * 0.5 - r),
        Math.max(1e-4, shape.size[1] * 0.5 - r),
        Math.max(1e-4, shape.size[2] * 0.5 - r),
        r,
      );
    }
    case "sphere":
      return rapier.ColliderDesc.ball(Math.max(1e-4, shape.radius));
    case "cylinder":
      return rapier.ColliderDesc.cylinder(
        Math.max(1e-4, shape.height * 0.5),
        Math.max(1e-4, shape.radius),
      );
    case "capsule":
      return rapier.ColliderDesc.capsule(
        Math.max(1e-4, shape.height * 0.5),
        Math.max(1e-4, shape.radius),
      );
    case "cone":
      return rapier.ColliderDesc.cone(
        Math.max(1e-4, shape.height * 0.5),
        Math.max(1e-4, shape.radius),
      );
    case "hull": {
      const pts =
        shape.points instanceof Float32Array ? shape.points : new Float32Array(shape.points);
      const desc =
        shape.borderRadius && shape.borderRadius > 0
          ? rapier.ColliderDesc.roundConvexHull(pts, shape.borderRadius)
          : rapier.ColliderDesc.convexHull(pts);
      if (!desc) throw new Error("Failed to construct convexHull from points");
      return desc;
    }
    case "trimesh": {
      const verts =
        shape.vertices instanceof Float32Array ? shape.vertices : new Float32Array(shape.vertices);
      const indices =
        shape.indices instanceof Uint32Array ? shape.indices : new Uint32Array(shape.indices);
      return rapier.ColliderDesc.trimesh(verts, indices);
    }
    case "heightfield": {
      const heights =
        shape.heights instanceof Float32Array ? shape.heights : new Float32Array(shape.heights);
      const expected = shape.rows * shape.cols;
      if (heights.length !== expected) {
        throw new Error(
          `heightfield expected ${expected} heights (${shape.rows}x${shape.cols}), got ${heights.length}`,
        );
      }
      return rapier.ColliderDesc.heightfield(
        Math.max(1, shape.rows - 1),
        Math.max(1, shape.cols - 1),
        heights,
        toVec(shape.scale),
      );
    }
  }
}

export function buildColliderDescs(rapier: typeof RAPIER, shape: ShapeSpec): {
  desc: RAPIER.ColliderDesc;
  localPos?: Vec3Tuple;
  localRot?: QuatTuple;
}[] {
  if (shape.kind === "compound") {
    if (shape.parts.length === 0) {
      throw new Error("Compound shape requires at least one part");
    }
    return shape.parts.map((part) => ({
      desc: buildPrimitiveColliderDesc(rapier, part.shape),
      localPos: part.pos,
      localRot: part.rot ? toQuat(part.rot) : undefined,
    }));
  }
  return [{ desc: buildPrimitiveColliderDesc(rapier, shape) }];
}
