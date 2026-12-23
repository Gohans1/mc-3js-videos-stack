import { createCanvas } from "film-stage/canvas";
import * as THREE from "three";

type Maps = Partial<Record<string, unknown>>;
const DATA_MAPS = ["aoMap", "roughnessMap", "metalnessMap", "specularIntensityMap"];
const FLAT = /veneer|wood|oak|laminate|leather|rug|Carpet016|Linen|Acoustic/i;
const DISTANT = /^(Agent by the wall|Clara|Derek|Yuna|Leo)$/;

const shrunk = new WeakSet<THREE.Texture["source"]>();
function shrink(texture: THREE.Texture, max: number) {
  const { source } = texture;
  const image = source.data as (CanvasImageSource & { width: number; height: number }) | null;
  if (!image || Math.max(image.width, image.height) <= max) {
    if (shrunk.has(source)) texture.needsUpdate = true;
    return;
  }
  const k = max / Math.max(image.width, image.height);
  const canvas = createCanvas(Math.round(image.width * k), Math.round(image.height * k)) as unknown as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  texture.dispose();
  source.data = canvas;
  shrunk.add(source);
  texture.needsUpdate = true;
}

export function capTextures<T extends THREE.Object3D>(root: T, max: number, which: "all" | "data" = "all") {
  const done = new Set<THREE.Texture>();
  const distant = new Set<THREE.Object3D>();
  root.traverse((o) => {
    if (DISTANT.test(o.name) || (o.parent && distant.has(o.parent))) distant.add(o);
    if (!(o instanceof THREE.Mesh)) return;
    for (const material of [o.material].flat() as Maps[])
      for (const [key, texture] of Object.entries(material)) {
        if (!(texture instanceof THREE.Texture) || texture.isRenderTargetTexture || done.has(texture)) continue;
        const relief = key === "normalMap" && (distant.has(o) || FLAT.test(String(material.name)));
        if (which === "data" && !relief && !DATA_MAPS.includes(key)) continue;
        done.add(texture);
        shrink(texture, max);
      }
  });
  return root;
}
