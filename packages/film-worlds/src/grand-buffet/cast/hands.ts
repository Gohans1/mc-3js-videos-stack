import * as THREE from "three";

import { fuse, mesh, place, rod, slab } from "../kit";
import type { Crockery, Larder } from "../food";
import type { Materials } from "../materials";
import type { Tableware } from "../tableware";
import type { Grip, Puppet } from "./body";

type Side = "Left" | "Right";
export interface Tool {
  object: THREE.Group;
  reach: number;
  hold: Hold;
  bite?: THREE.Object3D;
  flat?: boolean;
}
interface Hold extends Grip {
  across: number;
}
const HOLDS = {
  pen: { fingers: [0.7, 0.62, 0.78, 1.0, 1.1], oppose: 0.75, across: 0.3 },
  handle: { fingers: [0.75, 1.1, 1.2, 1.25, 1.3], oppose: 0.8, across: 0.85 },
  squeeze: { fingers: [0.62, 0.86, 0.96, 1.04, 1.12], oppose: 0.9, across: 0.7 },
  rim: { fingers: [0.35, 0.3, 0.34, 0.38, 0.42], oppose: 0.7, across: 0 },
} satisfies Record<string, Hold>;

const PALM_TO_GRIP = 0.032;
const WRIST_TO_GRIP = 0.098;

const tool = (name: string, hold: keyof typeof HOLDS, reach: number, build: (g: THREE.Group) => void, bite?: THREE.Object3D, flat = false): Tool => {
  const object = new THREE.Group();
  object.name = name;
  const still = new THREE.Group();
  build(still);
  object.add(fuse(still, name));
  if (bite) {
    bite.position.z += reach;
    object.add(bite);
  }
  return { object, reach, hold: HOLDS[hold], bite, flat };
};

const sheet = (outline: [number, number][], thick: number, material: THREE.Material, g: THREE.Object3D, bevel = 0) => {
  const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  const flat = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 6 });
  return mesh(flat.translate(0, 0, -thick / 2).rotateY(-Math.PI / 2), material, [0, 0, 0], g);
};
const wire = (points: [number, number, number][], radius: number, material: THREE.Material, g: THREE.Object3D) =>
  mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 14, radius, 8), material, [0, 0, 0], g);

export function handTools(m: Materials, { food, china, ware }: { food: Larder; china: Crockery; ware: Tableware }) {
  const morsel = () => {
    const out = new THREE.Group();
    const meat = food.cut.pork.clone();
    meat.scale.setScalar(0.62);
    out.add(meat);
    return out;
  };
  return {
    fork: () =>
      tool(
        "Fork",
        "pen",
        0.125,
        (g) => place(ware.fork, g, [0, -0.004, 0.032], Math.PI),
        morsel(),
        true,
      ),
    knife: () =>
      tool("Knife", "handle", 0.2, (g) => {
        sheet([[-0.078, 0.004], [-0.07, 0.013], [0.04, 0.011], [0.046, 0.006], [0.046, -0.011], [0.036, -0.013], [0, -0.01], [-0.04, -0.011], [-0.068, -0.017], [-0.078, -0.012]], 0.011, m.blackMatte, g, 0.003);
        for (const z of [-0.05, -0.015, 0.02]) mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.0178, 14).rotateZ(Math.PI / 2), m.chrome, [0, 0, z], g);
        slab(0.015, 0.026, 0.01, m.chrome, [0, -0.0145, 0.052], g, 0.003);
        sheet([[0.056, 0.011], [0.2, 0.008], [0.262, -0.004], [0.284, -0.014], [0.262, -0.021], [0.2, -0.026], [0.075, -0.027], [0.056, -0.022]], 0.0019, m.chrome, g);
      }),
    carvingFork: () =>
      tool("Carving fork", "handle", 0.22, (g) => {
        sheet([[-0.07, 0.004], [-0.062, 0.011], [0.042, 0.009], [0.046, 0.004], [0.046, -0.006], [-0.02, -0.009], [-0.062, -0.014], [-0.07, -0.01]], 0.011, m.blackMatte, g, 0.003);
        mesh(new THREE.CylinderGeometry(0.0055, 0.0075, 0.016, 16).rotateX(Math.PI / 2), m.chrome, [0, 0, 0.053], g);
        rod([0, 0, 0.055], [0, 0, 0.115], 0.0042, m.chrome, g, 10);
        for (const x of [-1, 1]) wire([[0, 0, 0.112], [x * 0.0085, 0.001, 0.13], [x * 0.0105, 0.001, 0.165], [x * 0.009, -0.004, 0.235]], 0.0026, m.chrome, g);
      }),
    tongs: () =>
      tool("Tongs in hand", "squeeze", 0.155, (g) => place(ware.tongs, g, [0, -0.008, 0.045], Math.PI)),
    ladle: () =>
      tool("Ladle", "handle", 0.32, (g) => {
        rod([0, 0, -0.06], [0, 0, 0.32], 0.0045, m.chrome, g, 8);
        const bowl = mesh(new THREE.SphereGeometry(0.04, 18, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), m.chrome, [0, 0.01, 0.34], g);
        bowl.rotation.x = 1.1;
      }),
    spatula: () =>
      tool("Spatula", "handle", 0.3, (g) => {
        rod([0, 0, -0.07], [0, 0, 0.06], 0.011, m.blackMatte, g, 10);
        rod([0, 0, 0.06], [0, 0, 0.22], 0.004, m.chrome, g, 8);
        slab(0.08, 0.002, 0.1, m.chrome, [0, -0.001, 0.27], g, 0.001);
      }),
    brush: () =>
      tool("Dish brush", "handle", 0.17, (g) => {
        rod([0, 0, -0.07], [0, 0.004, 0.12], 0.008, m.white, g, 12);
        mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.016, 24), m.white, [0, -0.002, 0.15], g);
        mesh(new THREE.CylinderGeometry(0.03, 0.026, 0.022, 24), m.linen, [0, -0.021, 0.15], g);
      }),
    plate: () => tool("Plate being washed", "rim", 0.14, (g) => place(china.plate, g, [0, -0.008, 0.125])),
    cloth: () => {
      const g = new THREE.Group();
      const c = slab(0.17, 0.018, 0.14, m.white, [0, -0.012, 0.02], g, 0.008);
      c.rotation.y = 0.3;
      g.name = "Cloth";
      return { object: g, reach: 0, hold: HOLDS.rim } satisfies Tool;
    },
    clipboard: () =>
      tool("Order pad", "rim", 0.1, (g) => {
        slab(0.14, 0.008, 0.2, m.walnut, [0, 0, 0.05], g, 0.003);
        slab(0.125, 0.002, 0.17, m.linen, [0, 0.008, 0.045], g, 0.0008);
      }),
  };
}
export type HandTools = ReturnType<typeof handTools>;

const basisAt = new THREE.Matrix4();
export function useTool(b: Puppet, side: Side, t: Tool, tip: THREE.Vector3, dir: THREE.Vector3, palm: THREE.Vector3, opts: { weight?: number; elbow?: THREE.Vector3 } = {}) {
  const d = dir.clone().normalize();
  const p = palm.clone().addScaledVector(d, -palm.dot(d)).normalize();
  const fingers = d.clone().applyAxisAngle(p, side === "Left" ? -t.hold.across : t.hold.across);
  const wrist = tip.clone().addScaledVector(d, -t.reach).addScaledVector(fingers, -WRIST_TO_GRIP).addScaledVector(p, -PALM_TO_GRIP);
  const hand = b.hands[side];
  hand.to(wrist, fingers, p, opts.weight ?? 1, opts.elbow);
  hand.curl(t.hold, opts.weight ?? 1);
  seat(b, side, t.object, t.hold.across, t.flat);
}
export function seat(b: Puppet, side: Side, object: THREE.Object3D, across = 0, flat = false) {
  const { at, along, palm, thumb } = b.hands[side].basis();
  const z = along.clone().multiplyScalar(Math.cos(across)).addScaledVector(thumb, Math.sin(across));
  const top = flat ? palm.clone().negate() : thumb;
  const y = top.clone().addScaledVector(z, -top.dot(z)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  object.quaternion.setFromRotationMatrix(basisAt.makeBasis(x, y, z));
  object.position.copy(at).addScaledVector(along, WRIST_TO_GRIP).addScaledVector(palm, PALM_TO_GRIP);
}
export function carryFlat(b: Puppet, side: Side, object: THREE.Object3D, at: THREE.Vector3, opts: { along?: THREE.Vector3; radius?: number; weight?: number } = {}) {
  const s = side === "Left" ? 1 : -1;
  const along = opts.along ?? b.ahead.clone().addScaledVector(b.left, -0.55 * s);
  const up = new THREE.Vector3(0, 1, 0);
  const hand = b.hands[side];
  const d = along.clone().normalize();
  hand.to(at.clone().addScaledVector(d, -(opts.radius ?? 0.1)).addScaledVector(up, -0.028), d, up, opts.weight ?? 1);
  hand.curl([0.1, 0.22, 0.2, 0.22, 0.28], opts.weight ?? 1);
  const now = hand.basis();
  object.position.copy(now.at).addScaledVector(now.along, opts.radius ?? 0.1).addScaledVector(up, 0.03);
  object.rotation.set(0, Math.atan2(b.ahead.x, b.ahead.z), 0);
}
export function holdUpright(b: Puppet, side: Side, object: THREE.Object3D, at: THREE.Vector3, opts: { tip?: number; weight?: number; grip?: number } = {}) {
  const s = side === "Left" ? 1 : -1;
  const hand = b.hands[side];
  const along = b.ahead.clone().addScaledVector(b.left, -0.5 * s).normalize();
  const palm = b.left.clone().multiplyScalar(-s).addScaledVector(b.ahead, -0.5);
  const grip = opts.grip ?? 0.06;
  const tip = opts.tip ?? 0;
  const p = palm.addScaledVector(along, -palm.dot(along)).normalize();
  hand.to(at.clone().addScaledVector(along, -0.085).addScaledVector(p, -0.045).add(new THREE.Vector3(0, grip, 0)), along, p, opts.weight ?? 1);
  hand.curl([0.6, 0.62, 0.66, 0.7, 0.74], opts.weight ?? 1);
  const now = hand.basis();
  object.position.copy(now.at).addScaledVector(now.along, 0.085).addScaledVector(now.palm, 0.045);
  object.position.y -= grip;
  object.rotation.set(0, Math.atan2(b.ahead.x, b.ahead.z), 0);
  object.rotateX(-tip);
}
