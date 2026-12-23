import * as THREE from "three";

import { postureAt } from "./clip-facts";
import type { DrawSpec } from "./foot-plant";

export interface Body {
  eyes: number;
  stand: number;
  lie: number;
  alive: number;
}

interface Measured {
  duration: number;
  samples: Body[];
}

interface Source {
  person: THREE.Object3D;
  pose: (act: string, time: number) => void;
}

const EVERY = 0.1;
const MOST = 60;

const mix = (a: Body, b: Body, k: number): Body => ({
  eyes: a.eyes + (b.eyes - a.eyes) * k,
  stand: a.stand + (b.stand - a.stand) * k,
  lie: a.lie + (b.lie - a.lie) * k,
  alive: a.alive + (b.alive - a.alive) * k,
});

export function actingBodies({ person, pose }: Source) {
  const hips = person.getObjectByName("mixamorigHips")!;
  const head = person.getObjectByName("mixamorigHead");
  const tall = person.getWorldScale(new THREE.Vector3()).y;
  const measured = new Map<string, Measured>();
  const hipsAt = new THREE.Vector3();
  const headAt = new THREE.Vector3();
  const posed = (act: string, time: number) => {
    pose(act, time);
    person.updateMatrixWorld(true);
    return hips.getWorldPosition(hipsAt).y - person.getWorldPosition(headAt).y;
  };

  const measure = (acts: Map<string, { duration: number }>) => {
    const standing = posed("", 0) || 1;
    for (const [name, { duration }] of acts) {
      const steps = THREE.MathUtils.clamp(Math.ceil(duration / EVERY), 1, MOST);
      const samples = Array.from({ length: steps + 1 }, (_, i): Body => {
        const low = 0.95 * (posed(name, (Math.min(i / steps, 0.999) * duration) || 0) / standing);
        let height = 1.5;
        let upright: number | undefined;
        if (head) {
          height = person.worldToLocal(head.getWorldPosition(headAt)).y * person.scale.y;
          head.getWorldPosition(headAt).sub(hipsAt);
          upright = headAt.y / (headAt.length() || 1);
        }
        const lie = postureAt(low, upright) === "lying" ? 1 : 0;
        const stand = (1 - lie) * THREE.MathUtils.smoothstep(low, 0.65, 0.85);
        return { eyes: height + 0.07 * tall, stand, lie, alive: 1 };
      });
      measured.set(name, { duration, samples });
    }
    posed("", 0);
  };

  const sample = (act: string, time: number): Body => {
    const { duration, samples } = measured.get(act)!;
    const x = duration > 0 ? THREE.MathUtils.clamp(time / duration, 0, 1) * (samples.length - 1) : 0;
    const i = Math.min(Math.floor(x), samples.length - 2);
    return mix(samples[i]!, samples[i + 1]!, x - i);
  };

  const standsThroughout = (act: string) => measured.get(act)!.samples.every((s) => s.stand > 0.5);

  const over = (
    specAt: (t: number, here: THREE.Vector3) => DrawSpec,
    cuts: readonly number[],
    still: (act: string) => boolean,
  ) => {
    const here = new THREE.Vector3();
    const at = (t: number): Body => {
      const spec = specAt(t, here);
      const now = sample(spec.act, spec.time);
      now.alive = still(spec.act) ? 0 : 1;
      const since = t - spec.into;
      if (spec.leg === 0 || spec.into >= spec.fade || cuts.some((c) => Math.abs(c - since) < 1e-6))
        return now;
      return mix(at(since - 1e-4), now, THREE.MathUtils.smootherstep(spec.into / spec.fade, 0, 1));
    };
    return at;
  };

  return { measure, sample, standsThroughout, over };
}
