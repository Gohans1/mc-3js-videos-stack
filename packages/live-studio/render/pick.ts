import * as THREE from "three";

import { holdInspect, type ProbeTools } from "./probe";
import { pairOf } from "./target";

const MAX_LAYERS = 6;
const round = (n: number) => +n.toFixed(3) || 0;
const triple = (v: THREE.Vector3) => `[${round(v.x)},${round(v.y)},${round(v.z)}]`;

const materialAt = (hit: THREE.Intersection): any => {
  const material = (hit.object as THREE.Mesh).material;
  return Array.isArray(material) ? material[hit.face?.materialIndex ?? 0] : material;
};

const drawn = (hit: THREE.Intersection) => {
  for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) if (!o.visible) return false;
  const m = materialAt(hit);
  return !!m && m.visible && m.colorWrite !== false && !(m.transparent && m.opacity <= 0);
};

const seeThrough = (m: any) => m.transparent || m.alphaTest > 0 || m.alphaHash || !!m.alphaMap;

const describe = (hit: THREE.Intersection, scene: THREE.Scene, objects: unknown[]) => {
  const object = hit.object as any;
  const chain: string[] = [];
  let label = "";
  for (let o: THREE.Object3D | null = hit.object; o && o !== scene; o = o.parent) {
    chain.unshift(o.name || o.type);
    for (const entry of objects) {
      const [target, name] = pairOf(entry as any);
      if (!label && target === o && name) label = name;
    }
  }
  const material = materialAt(hit);
  const map = material.map;
  const picture = map?.name || String(map?.image?.currentSrc || map?.image?.src || "").split("/").pop();
  const instance = hit.instanceId ?? (hit as any).batchId;
  const placed = object.matrixWorld.clone();
  let which = "";
  if (instance !== undefined && object.getMatrixAt) {
    const own = new THREE.Matrix4();
    object.getMatrixAt(instance, own);
    placed.multiply(own);
    which = `instance ${instance}${object.isInstancedMesh ? ` of ${object.count}` : ""} at ${triple(new THREE.Vector3().setFromMatrixPosition(placed))}; `;
  }
  let size = "";
  const geometry = object.geometry as THREE.BufferGeometry | undefined;
  if (geometry?.attributes.position && !object.isSkinnedMesh && !object.isBatchedMesh) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const world = geometry.boundingBox!.clone().applyMatrix4(placed);
    const s = world.getSize(new THREE.Vector3());
    size = ` ${geometry.type} ${round(s.x)}x${round(s.y)}x${round(s.z)} m`;
  }
  return [
    `${chain.join(" > ")}${label ? ` (label "${label}")` : ""}`,
    `     material "${material.name}" ${material.type}${material.color ? ` #${material.color.getHexString()}` : ""}${picture ? ` map ${picture.slice(0, 80)}` : ""}${material.transparent ? " transparent" : ""};${size}`,
    `     ${which}hit ${triple(hit.point)}, ${hit.distance.toFixed(2)} m from the lens`,
  ].join("\n");
};

export const pickAt = (
  scene: THREE.Scene,
  camera: THREE.Camera,
  [x, y]: [number, number],
  objects: unknown[] = [],
): string[] => {
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const posed: [any, THREE.Sphere | null, THREE.Box3 | null][] = [];
  scene.traverse((o: any) => {
    if (!o.isSkinnedMesh && !o.isInstancedMesh) return;
    posed.push([o, o.boundingSphere, o.boundingBox]);
    o.boundingSphere = null;
    o.boundingBox = null;
  });
  try {
    const raycaster = new THREE.Raycaster();
    raycaster.params.Line.threshold = 0.005;
    raycaster.params.Points.threshold = 0.02;
    raycaster.layers.mask = camera.layers.mask;
    raycaster.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), camera);
    const seen = new Set<string>();
    const layers: string[] = [];
    for (const hit of raycaster.intersectObjects(scene.children, true)) {
      const key = `${hit.object.id}:${hit.instanceId ?? (hit as any).batchId ?? ""}`;
      if (seen.has(key) || !drawn(hit)) continue;
      seen.add(key);
      layers.push(describe(hit, scene, objects));
      if (!seeThrough(materialAt(hit)) || layers.length === MAX_LAYERS) break;
    }
    return layers;
  } finally {
    for (const [o, sphere, box] of posed) {
      o.boundingSphere = sphere;
      o.boundingBox = box;
    }
  }
};

export const pickCheck = (
  render: ((t: number) => void | Promise<void>) & {
    renderFrame?: (t: number) => void | Promise<void>;
    tools?: ProbeTools;
  },
  cfg: { W: number; H: number; inspect?: Parameters<typeof holdInspect>[1] },
  canvas: HTMLCanvasElement,
) => {
  return async (pixel: string, t: number) => {
    const tools = render.tools ?? {};
    if (!tools.scene || !tools.camera)
      return ["ERROR --check pick requires draw.tools.scene and draw.tools.camera on the film"];
    if (cfg.inspect && !tools.free) return ["ERROR --inspect requires draw.tools.free on the film"];
    let [x, y] = pixel.split(",").map(Number) as [number, number];
    if (x <= 1 && y <= 1) [x, y] = [Math.round(x * cfg.W), Math.round(y * cfg.H)];
    if (x > cfg.W || y > cfg.H)
      return [`ERROR --check pick: ${pixel} is outside the ${cfg.W}x${cfg.H} frame`];
    const marked = document.createElement("canvas");
    marked.width = cfg.W;
    marked.height = cfg.H;
    const g = marked.getContext("2d")!;
    let layers: string[];
    const restore = holdInspect(tools, cfg.inspect);
    try {
      if (render.renderFrame) await render.renderFrame(t);
      else await render(t);
      g.drawImage(canvas, 0, 0, cfg.W, cfg.H);
      layers = pickAt(tools.scene, tools.camera, [x / cfg.W, y / cfg.H], tools.objects);
    } finally {
      restore();
    }
    const arm = Math.round(cfg.H / 40);
    for (const [colour, width] of [["#000", 5], ["#0ff", 2]] as const) {
      g.strokeStyle = colour;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(x - arm, y);
      g.lineTo(x + arm, y);
      g.moveTo(x, y - arm);
      g.lineTo(x, y + arm);
      g.stroke();
    }
    const head = `pick ${x},${y} of ${cfg.W}x${cfg.H} at ${t} s:`;
    return [
      layers.length
        ? `${head}\n${layers.map((layer, i) => `  ${i + 1}. ${layer}`).join("\n")}`
        : `${head} no object there, only the background`,
      { still: `pick_${t}s_${x}_${y}.jpg`, canvas: marked },
    ];
  };
};
