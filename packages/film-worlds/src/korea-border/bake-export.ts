import * as THREE from "three";

import type { Area } from "./area";
import { canBake, geometryChecksum } from "./baked-light";

const BULB = 30;
const GROUND = new THREE.Color(0.2, 0.18, 0.13);
const WHITE = new THREE.Color(1, 1, 1);
const CELL = 10;
const REACH = 3;
const MANY = 400;
const THIN = /^(steel|rust|Tree|Thicket|Meadow)/;

function cellsNear(targets: readonly THREE.Mesh[]) {
  const near = new Set<string>();
  const done = new Set<string>();
  for (const { geometry } of targets) {
    const p = geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const [x, z] = [Math.floor(p.getX(i) / CELL), Math.floor(p.getZ(i) / CELL)];
      if (done.has(`${x},${z}`)) continue;
      done.add(`${x},${z}`);
      for (let a = -REACH; a <= REACH; a++) for (let b = -REACH; b <= REACH; b++) near.add(`${x + a},${z + b}`);
    }
  }
  return (x: number, z: number) => near.has(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
}

function cutNear(g: THREE.BufferGeometry, matrix: THREE.Matrix4, near: (x: number, z: number) => boolean) {
  const p = g.getAttribute("position");
  const v = new THREE.Vector3();
  const close = Uint8Array.from({ length: p.count }, (_, i) => (v.fromBufferAttribute(p, i).applyMatrix4(matrix), Number(near(v.x, v.z))));
  const index = g.index?.array ?? Uint32Array.from({ length: p.count }, (_, i) => i);
  const kept: number[] = [];
  const id = new Map<number, number>();
  for (let t = 0; t + 2 < index.length; t += 3) {
    const corners = [index[t]!, index[t + 1]!, index[t + 2]!];
    if (!corners.some((c) => close[c])) continue;
    for (const c of corners) {
      if (!id.has(c)) id.set(c, id.size);
      kept.push(id.get(c)!);
    }
  }
  if (!kept.length) return null;
  const out = new THREE.BufferGeometry();
  for (const key of ["position", "normal", "color", "aFoot"]) {
    const from = g.getAttribute(key);
    if (!from) continue;
    const data = new Float32Array(id.size * from.itemSize);
    for (const [old, now] of id) for (let k = 0; k < from.itemSize; k++) data[now * from.itemSize + k] = from.getComponent(old, k);
    out.setAttribute(key, new THREE.BufferAttribute(data, from.itemSize));
  }
  return out.setIndex(kept);
}

export function packForBake(area: Area): Blob {
  const header: Record<string, unknown>[] = [];
  const parts: BlobPart[] = [];
  const add = (name: string, role: "target" | "lamp" | "occluder", g: THREE.BufferGeometry, matrix: THREE.Matrix4, tint: THREE.Color, radiance = 0) => {
    const [p, n, c] = ["position", "normal", "color"].map((k) => g.getAttribute(k));
    const turn = new THREE.Matrix3().getNormalMatrix(matrix);
    const v = new THREE.Vector3();
    const position = new Float32Array(p!.count * 3);
    const normal = new Float32Array(p!.count * 3);
    const colour = new Float32Array(p!.count * 3);
    for (let i = 0; i < p!.count; i++) {
      v.fromBufferAttribute(p!, i).applyMatrix4(matrix).toArray(position, i * 3);
      v.fromBufferAttribute(n!, i).applyNormalMatrix(turn).toArray(normal, i * 3);
      colour.set(c && g.hasAttribute("aFoot") ? [c.getX(i) * tint.r, c.getY(i) * tint.g, c.getZ(i) * tint.b] : tint.toArray(), i * 3);
    }
    const index = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: p!.count }, (_, i) => i);
    header.push({ name, role, vertices: p!.count, triangles: index.length / 3, radiance, picture: false, checksum: geometryChecksum(position) });
    parts.push(position, normal, colour, index);
  };
  const targets: THREE.Mesh[] = [];
  const still = new THREE.Matrix4();
  const packed = new Set<THREE.Object3D>();
  for (const m of area.fixed) {
    if (!m.name.includes("@")) continue;
    packed.add(m);
    const lamp = /^(glow|room)([\d.]+)@/.exec(m.name);
    if (lamp) add("wash", "lamp", m.geometry, still, WHITE, Number(lamp[2]) * (lamp[1] === "room" ? BULB : 1));
    else if (canBake(m.material as THREE.Material)) {
      add(m.name, "target", m.geometry, still, WHITE);
      targets.push(m);
    }
  }
  const near = cellsNear(targets);
  const place = new THREE.Matrix4();
  area.group.updateMatrixWorld(true);
  area.group.traverseVisible((o) => {
    if (!(o instanceof THREE.Mesh) || packed.has(o) || THIN.test(o.name) || !canBake([o.material].flat()[0]) || !o.geometry.getAttribute("normal")) return;
    if (o instanceof THREE.InstancedMesh && o.count > MANY) return;
    const material = o.material as THREE.MeshStandardMaterial;
    const tint = o.geometry.hasAttribute("aFoot") ? WHITE : material.map || material.vertexColors ? GROUND : material.color;
    const copies = o instanceof THREE.InstancedMesh ? Array.from({ length: o.count }, (_, i) => (o.getMatrixAt(i, place), place.clone().premultiply(o.matrixWorld))) : [o.matrixWorld];
    for (const m of copies) {
      const part = cutNear(o.geometry, m, near);
      if (part) add(o.name || "piece", "occluder", part, m, tint);
    }
  });
  const text = new TextEncoder().encode(JSON.stringify({ meshes: header }));
  const padded = new Uint8Array(Math.ceil((text.length + 4) / 4) * 4).fill(32);
  new DataView(padded.buffer).setUint32(0, padded.length - 4, true);
  padded.set(text, 4);
  return new Blob([padded, ...parts]);
}

export function skyFile(sky: THREE.DataTexture, yaw: number): Blob {
  const { data, width, height } = sky.image as unknown as { data: Uint16Array; width: number; height: number };
  const out = new Uint8Array(width * height * 4);
  const shift = Math.round((-yaw / (2 * Math.PI)) * width);
  const { fromHalfFloat } = THREE.DataUtils;
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const from = (j * width + i) * 4;
      const to = (j * width + ((i + shift) % width + width) % width) * 4;
      const rgb = [0, 1, 2].map((k) => fromHalfFloat(data[from + k]!));
      const peak = Math.max(...rgb);
      if (peak < 1e-32) continue;
      const e = Math.ceil(Math.log2(peak) + 1e-9);
      const scale = 256 / 2 ** e;
      out.set([...rgb.map((v) => Math.min(255, Math.floor(v * scale))), e + 128], to);
    }
  return new Blob([`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`, out]);
}
