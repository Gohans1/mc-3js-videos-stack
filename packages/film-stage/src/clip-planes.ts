import { positionWorld, uniformArray } from "three/tsl";
import * as THREE from "three/webgpu";

import { addMaterialHook, type MaterialHookHandle, type NodeOf } from "./material-hooks";

export interface ClipPlanesOptions {
  intersection?: boolean;
}

const packed = (planes: readonly THREE.Plane[], into: THREE.Vector4[]) => {
  planes.forEach(({ normal, constant }, i) =>
    into[i]!.set(normal.x, normal.y, normal.z, constant),
  );
  return into;
};
const room = (planes: readonly THREE.Plane[]) => planes.map(() => new THREE.Vector4());

class PlaneArrayNode extends THREE.UniformArrayNode<"vec4"> {
  static get type() {
    return "PlaneArrayNode";
  }
  constructor(private readonly planes: readonly THREE.Plane[]) {
    super(packed(planes, room(planes)));
  }
  override update(): undefined {
    packed(this.planes, this.array as THREE.Vector4[]);
    super.update(undefined as never);
  }
}

const kept = (list: ReturnType<typeof uniformArray>, count: number, intersection: boolean) =>
  Array.from({ length: count }, (_, i) => {
    const plane = list.element(i) as unknown as NodeOf<"vec4">;
    return positionWorld.dot(plane.xyz).add(plane.w).greaterThanEqual(0) as NodeOf<"bool">;
  }).reduce((all, one) => (intersection ? all.or(one) : all.and(one)) as NodeOf<"bool">);

export const insidePlanes = (planes: readonly THREE.Plane[]): NodeOf<"bool"> =>
  kept(new PlaneArrayNode(planes) as never, planes.length, false);

export function clipMaterial(
  material: THREE.Material,
  planes: readonly THREE.Plane[],
  { intersection = false }: ClipPlanesOptions = {},
): MaterialHookHandle {
  const list = room(planes);
  return addMaterialHook(material, {
    id: "clip-planes",
    key: `film-stage-clip-planes:${planes.length}:${intersection}`,
    uniforms: {
      uClipPlanes: {
        get value() {
          return packed(planes, list);
        },
      },
    },
    nodes: (u) => ({
      mask: () => kept(u.uClipPlanes, planes.length, intersection),
    }),
  });
}
