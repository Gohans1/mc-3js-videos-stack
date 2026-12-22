import * as THREE from "three";

import { loadTexture } from "./assets";

export interface FlipbookSheet {
  texture: THREE.Texture;
  cols: number;
  rows: number;
}

export interface FlipbookOptions {
  color?: THREE.ColorRepresentation;
  opacity?: number;
  blending?: THREE.Blending;
  loop?: boolean;
  fog?: boolean;
}

export function flipbookGrid(url: string) {
  const grid = /_(\d+)x(\d+)\.\w+$/.exec(url);
  if (!grid) throw new Error(`flipbook ${url}: no grid; name it <name>_<cols>x<rows> or pass one`);
  return { cols: Number(grid[1]), rows: Number(grid[2]) };
}

export function flipbookFrame(u: number, frames: number, loop = false): [number, number, number] {
  const at = loop
    ? THREE.MathUtils.euclideanModulo(u, 1) * frames
    : THREE.MathUtils.clamp(u, 0, 1) * (frames - 1);
  const a = Math.floor(at);
  return [a, loop ? (a + 1) % frames : Math.min(a + 1, frames - 1), at - a];
}

export async function loadFlipbook(
  url: string,
  grid: { cols: number; rows: number } = flipbookGrid(url),
): Promise<FlipbookSheet> {
  const texture = await loadTexture(url, { wrap: THREE.ClampToEdgeWrapping });
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  return { texture, ...grid };
}

const CELLS = `
#include <map_pars_fragment>
uniform vec3 flipFrame;
uniform vec4 flipGrid;
vec4 flipCell(float n) {
  float row = floor((n + 0.5) / flipGrid.x);
  vec2 cell = vec2(n - row * flipGrid.x, flipGrid.y - 1.0 - row);
  return texture2D(map, (cell + clamp(vMapUv, flipGrid.zw, 1.0 - flipGrid.zw)) / flipGrid.xy);
}`;

const BLEND = `
vec4 flipA = flipCell(flipFrame.x);
vec4 flipB = flipCell(flipFrame.y);
float flipAlpha = mix(flipA.a, flipB.a, flipFrame.z);
vec3 flipRgb = mix(flipA.rgb * flipA.a, flipB.rgb * flipB.a, flipFrame.z) / max(flipAlpha, 1e-4);
diffuseColor *= vec4(flipRgb, flipAlpha);`;

export function createFlipbook(sheet: FlipbookSheet, opts: FlipbookOptions = {}) {
  const { texture, cols, rows } = sheet;
  const image = texture.image as { width: number; height: number };
  const frame = new THREE.Vector3(0, 1, 0);
  const grid = new THREE.Vector4(
    cols,
    rows,
    (0.5 * cols) / image.width,
    (0.5 * rows) / image.height,
  );
  const material = new THREE.SpriteMaterial({
    map: texture,
    color: opts.color ?? 0xffffff,
    opacity: opts.opacity ?? 1,
    blending: opts.blending ?? THREE.NormalBlending,
    fog: opts.fog ?? true,
    transparent: true,
    depthWrite: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.flipFrame = { value: frame };
    shader.uniforms.flipGrid = { value: grid };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <map_pars_fragment>", CELLS)
      .replace("#include <map_fragment>", BLEND);
  };
  material.customProgramCacheKey = () => "film-stage/flipbook";
  const sprite = new THREE.Sprite(material);
  sprite.userData.cannotReceiveAO = true;
  sprite.scale.set((image.width * rows) / (image.height * cols), 1, 1);
  return {
    sprite,
    material,
    seek(u: number) {
      material.visible = Boolean(opts.loop) || (u >= 0 && u <= 1);
      frame.set(...flipbookFrame(u, cols * rows, opts.loop));
    },
    dispose() {
      sprite.removeFromParent();
      material.dispose();
    },
  };
}
