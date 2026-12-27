import { drawScene } from "golden/side";
import * as THREE from "three";

import { boundsOf, daySky, frameBox, mesh, plain, shadowed, type V3, v } from "./kit";
import type { Scene, Stage } from "./stage";

type Loose = Record<string, unknown>;

const sample = (material: THREE.Material) => {
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.5, 96, 64), material);
  ball.position.y = 0.5;
  return ball;
};

function objectsIn(value: unknown, depth = 0): THREE.Object3D[] {
  if (value instanceof THREE.Object3D) return [value];
  if (value instanceof THREE.BufferGeometry) {
    const material = new THREE.MeshStandardMaterial({ color: 0x8fa35c, roughness: 0.8, side: THREE.DoubleSide, vertexColors: "color" in value.attributes });
    return [new THREE.Mesh(value, material)];
  }
  if (value instanceof THREE.Material) return [sample(value)];
  if (typeof value !== "object" || value === null) return [];
  const { group, root, object, geometry, material } = value as Loose;
  if (geometry instanceof THREE.BufferGeometry && material instanceof THREE.Material) return [new THREE.Mesh(geometry, material)];
  if (depth > 1) return [];
  for (const whole of [group, root, object]) if (whole instanceof THREE.Object3D) return [whole];
  return Object.values(value).flatMap((inner) => objectsIn(inner, depth + 1));
}

/** Everything visible in what a factory gave back, as one object. */
export function visible(value: unknown): THREE.Object3D {
  const roots = [...new Set(objectsIn(value))].filter((object) => object.parent === null);
  if (roots.length === 0) throw new Error("the factory gave back nothing that can be seen");
  return roots.length === 1 ? roots[0]! : new THREE.Group().add(...roots);
}

/** Sun, sky and a floor sized to the object, so a coin and a house are lit alike. */
export async function display({ scene, camera }: Stage, object: THREE.Object3D, { from, room = 1, ground = true, box = boundsOf(object) }: { from?: V3; room?: number; ground?: boolean; box?: THREE.Box3 } = {}) {
  scene.background = new THREE.Color(0x8fa3b5);
  scene.environment = await daySky();
  scene.environmentIntensity = 0.65;
  scene.add(object);
  const { center, radius } = box.getBoundingSphere(new THREE.Sphere());
  frameBox(camera, box, room, from);
  const sun = new THREE.DirectionalLight(0xfff2dc, 2.6);
  sun.position.copy(center).addScaledVector(v(-3, 5, 4).normalize(), radius * 4);
  sun.target.position.copy(center);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -radius * 1.4, right: radius * 1.4, top: radius * 1.4, bottom: -radius * 1.4, near: radius, far: radius * 8 });
  sun.shadow.mapSize.setScalar(2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = radius * 0.004;
  scene.add(sun, sun.target);
  if (!ground) return;
  const floor = mesh(new THREE.CircleGeometry(radius * 6, 96), plain(0xa9a49a, 0.85), [center.x, box.min.y - radius * 0.004, center.z]);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
}

type Made<F> = F extends (...args: never[]) => infer R ? Awaited<R> : never;
type Given<F> = F extends (...args: infer A) => unknown ? A : never;

export type Showing<F> = {
  /** Added to the scene id when one export has several scenes. */
  as?: string;
  args?: (stage: Stage) => Given<F> | Promise<Given<F>>;
  /** Moves the thing to second `t` before each picture. */
  act?: (made: Made<F>, t: number) => void;
  times?: number[];
  /** Why one moment is enough for a thing with an `update`. */
  still?: string;
  from?: V3;
  room?: number;
  ground?: boolean;
  /** Where it is, for a thing that only its shader moves out of its geometry. */
  box?: THREE.Box3;
  /** Other exports the same picture proves. */
  also?: string[];
};

/** Things that move by themselves have an `update(t)`; drawn only as they start, they could be broken from the first step on. */
export function refuseUnmoved(name: string, made: unknown, moved: boolean) {
  if (moved || typeof (made as { update?: unknown } | null)?.update !== "function") return;
  throw new Error(`${name} moves (it has an update), but the scene draws it only as it starts; give it times, or say in "still" why one moment is enough`);
}

/** `shelf("film-props/home", () => import("film-props/home"))("createKotatsu")` is a scene of that factory alone, framed whole. */
export const shelf =
  <M extends object>(path: string, load: () => Promise<M>, before: () => Promise<unknown> = async () => {}) =>
  <K extends keyof M & string>(name: K, { as, args, act, times, still, also = [], ...view }: Showing<M[K]> = {}): Scene => ({
    id: `${path}/${name}${as ? `/${as}` : ""}`,
    covers: [name, ...also].map((one) => (one.includes("#") ? one : `${path}#${one}`)),
    times,
    still,
    async build(stage) {
      await before();
      const make = (await load())[name] as (...args: unknown[]) => unknown;
      const made = (await make(...((await args?.(stage)) ?? []))) as Made<M[K]>;
      refuseUnmoved(name, made, Boolean(still || (act && times)));
      const object = shadowed(visible(made));
      act?.(made, times?.[0] ?? 0);
      await display(stage, object, view);
      return (t) => {
        act?.(made, t);
        drawScene(stage.renderer, stage.scene, stage.camera);
      };
    },
  });
