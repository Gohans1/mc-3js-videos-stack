import { createCanvas } from "film-stage/canvas";
import * as THREE from "three";

const BACKGROUND = 110;
const BLEED = 0.026;
const bled = new WeakSet<THREE.Texture["source"]>();

function bleed(texture: THREE.Texture) {
  const { source } = texture;
  if (bled.has(source)) return;
  bled.add(source);
  const image = source.data as CanvasImageSource & { width: number; height: number };
  const { width, height } = image;
  const layer = () => createCanvas(width, height) as unknown as HTMLCanvasElement;
  const leaves = layer();
  const cut = leaves.getContext("2d", { willReadFrequently: true })!;
  cut.drawImage(image, 0, 0);
  const pixels = cut.getImageData(0, 0, width, height);
  const d = pixels.data;
  for (let i = 0; i < d.length; i += 4) if (d[i]! + d[i + 1]! + d[i + 2]! < BACKGROUND) d[i + 3] = 0;
  cut.putImageData(pixels, 0, 0);
  const grown = layer();
  const ctx = grown.getContext("2d")!;
  for (let ring = 6; ring >= 0; ring--)
    for (let k = 0; k < 16; k++) {
      const r = (ring / 6) * BLEED * width;
      ctx.drawImage(leaves, r * Math.cos((k * Math.PI) / 8), r * Math.sin((k * Math.PI) / 8));
    }
  texture.dispose();
  source.data = grown;
  texture.needsUpdate = true;
}

export function bleedLeaves<T extends THREE.Object3D>(plant: T) {
  plant.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of [o.material].flat() as THREE.MeshStandardMaterial[]) if (m.name.endsWith("_leaves") && m.map) bleed(m.map);
  });
  return plant;
}
