import * as THREE from "three";

type DegreesOrMetres = number;

interface GltfExtrasJoint {
  type: string;
  parent?: string;
  pivot?: [number, number, number];
  axis: [number, number, number];
  min?: DegreesOrMetres;
  max?: DegreesOrMetres;
}

export interface MovingPart {
  part: string;
  moves: "turns" | "slides";
  min?: DegreesOrMetres;
  max?: DegreesOrMetres;
}

export interface Joints {
  parts: MovingPart[];
  pose(absolute: Record<string, DegreesOrMetres>): void;
}

interface Body {
  node: THREE.Object3D;
  rest: THREE.Matrix4;
  joint?: GltfExtrasJoint;
  holder?: Body;
  moved: THREE.Matrix4;
}

const nameOf = (node: THREE.Object3D): string =>
  (node.userData.name as string | undefined) ?? node.name;

const moves = (joint: GltfExtrasJoint): MovingPart["moves"] | null =>
  joint.type === "revolute" ? "turns" : joint.type === "prismatic" ? "slides" : null;

function motion(joint: GltfExtrasJoint, value: number, out: THREE.Matrix4): THREE.Matrix4 {
  const axis = new THREE.Vector3(...joint.axis).normalize();
  if (joint.type === "prismatic") return out.makeTranslation(axis.multiplyScalar(value));
  const pivot = new THREE.Vector3(...(joint.pivot ?? [0, 0, 0]));
  out.makeRotationAxis(axis, THREE.MathUtils.degToRad(value));
  return out.setPosition(pivot.clone().sub(pivot.clone().applyMatrix4(out)));
}

export function createJoints(modelAtRest: THREE.Object3D): Joints {
  modelAtRest.updateMatrixWorld(true);
  const toModel = modelAtRest.matrixWorld.clone().invert();
  const bodies = new Map<string, Body>();
  modelAtRest.traverse((node) => {
    if (node === modelAtRest) return;
    const joints = node.userData.joints as GltfExtrasJoint[] | undefined;
    bodies.set(nameOf(node), {
      node,
      rest: toModel.clone().multiply(node.matrixWorld),
      joint: joints?.find(moves) ?? joints?.[0],
      moved: new THREE.Matrix4(),
    });
  });

  const order: Body[] = [];
  const visiting = new Set<Body>();
  const visit = (body: Body) => {
    if (order.includes(body) || visiting.has(body)) return;
    visiting.add(body);
    const holder = bodies.get(body.joint?.parent ?? "");
    if (holder?.joint && !visiting.has(holder)) {
      visit(holder);
      body.holder = holder;
    }
    order.push(body);
  };
  for (const body of bodies.values()) if (body.joint) visit(body);

  const movers = new Map<string, Body>();
  for (const body of order) if (moves(body.joint!)) movers.set(body.node.name, body);
  const parts = [...movers].map(([part, { joint }]) => ({
    part,
    moves: moves(joint!)!,
    min: joint!.min,
    max: joint!.max,
  }));

  const step = new THREE.Matrix4();
  return {
    parts,
    pose(absolute) {
      for (const part of Object.keys(absolute))
        if (!movers.has(part))
          throw new Error(`no moving part "${part}"; it has ${[...movers.keys()].join(", ")}`);
      for (const { node, rest, joint, holder, moved } of order) {
        if (holder) moved.copy(holder.moved);
        else moved.identity();
        const value = absolute[node.name];
        if (value !== undefined) {
          const { min = -Infinity, max = Infinity } = joint!;
          moved.multiply(motion(joint!, THREE.MathUtils.clamp(value, min, max), step));
        }
        const above = new THREE.Matrix4();
        for (let up = node.parent; up && up !== modelAtRest; up = up.parent) {
          up.updateMatrix();
          above.premultiply(up.matrix);
        }
        above.invert().multiply(moved).multiply(rest);
        above.decompose(node.position, node.quaternion, node.scale);
      }
    },
  };
}
