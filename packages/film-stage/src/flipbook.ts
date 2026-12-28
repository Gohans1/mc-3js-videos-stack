import { mix, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";

import { loadTexture } from "./assets";
import { addMaterialHook, type NodeOf } from "./material-hooks";
import { wgslLibrary } from "./wgsl-library";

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

const cells = wgslLibrary(`
fn flipCell(n: f32, uv: vec2f, grid: vec4f) -> vec2f {
  let row = floor((n + 0.5) / grid.x);
  let cell = vec2f(n - row * grid.x, grid.y - 1.0 - row);
  return (cell + clamp(uv, grid.zw, 1.0 - grid.zw)) / grid.xy;
}
`);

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
  addMaterialHook(material, {
    id: "flipbook",
    key: "flipbook",
    uniforms: { uFrame: { value: frame }, uGrid: { value: grid } },
    nodes: (u) => ({
      sample(map, at) {
        const cell = (n: NodeOf<"float">) =>
          map.sample(cells.flipCell(n, at, u.uGrid)).toVar() as unknown as NodeOf<"vec4">;
        const [a, b] = [cell(u.uFrame.x), cell(u.uFrame.y)];
        const alpha = mix(a.a, b.a, u.uFrame.z).toVar();
        return vec4(mix(a.rgb.mul(a.a), b.rgb.mul(b.a), u.uFrame.z).div(alpha.max(1e-4)), alpha);
      },
    }),
  });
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
