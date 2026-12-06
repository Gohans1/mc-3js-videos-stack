import * as THREE from "three";

import type { Particle } from "./particles";
import { lightmap, type MinecraftSky } from "./sky";

type TickPosition = Pick<Particle, "x" | "y" | "z">;

export interface ParticleLightmap {
  sky: Pick<MinecraftSky, "state">;
  levels?: (x: number, y: number, z: number) => { sky: number; block: number };
}

export type ParticleLight =
  | THREE.ColorRepresentation
  | ((x: number, y: number, z: number) => THREE.ColorRepresentation)
  | ParticleLightmap;

export function particleLighting(source: ParticleLight | undefined) {
  const color = new THREE.Color();
  const white = new THREE.Color(1, 1, 1);
  const channel = (n: number) => Math.round(n * 255) / 255;
  if (source && typeof source === "object" && "sky" in source) {
    return (
      particle: TickPosition,
      _x: number,
      _y: number,
      _z: number,
      glow: number,
      usesBlockEmission: boolean,
    ) => {
      const fullBright = !usesBlockEmission && glow === 1;
      const levels = fullBright
        ? { sky: 15, block: 15 }
        : (source.levels?.(
            Math.floor(particle.x),
            Math.floor(particle.y),
            Math.floor(particle.z),
          ) ?? {
            sky: 15,
            block: 0,
          });
      const state = source.sky.state;
      const block = THREE.MathUtils.clamp(levels.block, 0, 15);
      const smoothBlock = usesBlockEmission
        ? Math.min(15, block + Math.trunc(glow * 240) / 16)
        : block;
      const level = Math.floor(smoothBlock);
      const encoded = lightmap(state, levels.sky, level).map(channel);
      const fraction = smoothBlock - level;
      if (fraction > 0) {
        const next = lightmap(state, levels.sky, level + 1).map(channel);
        for (let i = 0; i < 3; i++)
          encoded[i] = THREE.MathUtils.lerp(encoded[i]!, next[i]!, fraction);
      }
      return color.setRGB(encoded[0]!, encoded[1]!, encoded[2]!, THREE.SRGBColorSpace);
    };
  }
  return (_particle: TickPosition, x: number, y: number, z: number, glow: number) => {
    const light = typeof source === "function" ? source(x, y, z) : (source ?? white);
    return color.set(light).lerp(white, glow);
  };
}
