import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

const SIZE = { across: 0.4, along: 0.6 };
const SOLE = { width: 0.105, length: 0.3 };
const LIFT_GONE = 0.07;

export const paintPatch = () =>
  createCanvasTexture(SIZE.across, SIZE.along, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    const m = w / SIZE.across;
    for (const [blur, grow, alpha] of [[0.034, 0.06, 0.62], [0.009, 0.014, 0.78]] as const) {
      c.filter = `blur(${blur * m}px)`;
      c.fillStyle = `rgba(0,0,0,${alpha})`;
      const [sw, sl] = [(SOLE.width + grow) * m, (SOLE.length + grow) * m];
      c.beginPath();
      c.roundRect((w - sw) / 2, (h - sl) / 2, sw, sl, sw / 2);
      c.fill();
    }
    c.filter = "none";
  }, { pxPerM: 800 });
let painted: THREE.Texture | undefined;

export function deskShade(width: number, depth: number, { spill = 0.3, dark = 0.6 } = {}) {
  const [w, d] = [width + spill * 2, depth + spill * 2];
  const map = createCanvasTexture(w, d, (c, cw, ch) => {
    c.clearRect(0, 0, cw, ch);
    const m = cw / w;
    c.filter = `blur(${spill * 0.43 * m}px)`;
    c.fillStyle = `rgba(0,0,0,${dark})`;
    c.fillRect(spill * m, spill * m, width * m, depth * m);
    c.filter = "none";
  }, { pxPerM: 120 });
  const patch = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ name: "Desk shade", map, transparent: true, depthWrite: false }),
  );
  patch.name = "Shade under the desk";
  patch.position.y = 0.006;
  return patch;
}

const round = new Map<number, THREE.MeshBasicMaterial>();
let disc: THREE.Texture | undefined;
export function roundShade(radius: number, lift = 0.004, dark = 1) {
  disc ??= createCanvasTexture(1, 1, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    const fade = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    for (const [at, alpha] of [[0, 0.75], [0.56, 0.72], [0.66, 0.42], [0.8, 0.14], [1, 0]] as const) fade.addColorStop(at, `rgba(0,0,0,${alpha})`);
    c.fillStyle = fade;
    c.fillRect(0, 0, w, h);
  }, { pxPerM: 256 });
  if (!round.has(dark)) round.set(dark, new THREE.MeshBasicMaterial({ name: "Round shade", transparent: true, depthWrite: false, opacity: dark, map: disc }));
  const patch = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), round.get(dark));
  patch.name = "Shade at the foot";
  patch.scale.setScalar(radius * 3.4);
  patch.position.y = lift;
  return patch;
}

const CELL = 0.03;
export function grounded<T extends THREE.Object3D>(thing: T): T {
  thing.updateWorldMatrix(true, true);
  const inside = thing.matrixWorld.clone().invert();
  const v = new THREE.Vector3();
  const cells = new Map<string, THREE.Box3>();
  thing.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const p = o.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).applyMatrix4(inside);
      if (v.y > 0.025) continue;
      const id = `${Math.floor(v.x / CELL)},${Math.floor(v.z / CELL)}`;
      if (!cells.has(id)) cells.set(id, new THREE.Box3());
      cells.get(id)!.expandByPoint(v);
    }
  });
  if (!cells.size) throw new Error(`${thing.name} does not stand on the floor`);
  while (cells.size) {
    const [first, foot] = cells.entries().next().value!;
    cells.delete(first);
    const open = [first];
    while (open.length) {
      const [x, z] = open.pop()!.split(",").map(Number) as [number, number];
      for (let dx = -2; dx <= 2; dx++)
        for (let dz = -2; dz <= 2; dz++) {
          const id = `${x + dx},${z + dz}`;
          const next = cells.get(id);
          if (!next) continue;
          foot.union(next);
          cells.delete(id);
          open.push(id);
        }
    }
    const size = foot.getSize(v);
    const [rx, rz] = [Math.max(0.024, size.x / 2), Math.max(0.024, size.z / 2)];
    const patch = roundShade(1, 0.007);
    patch.scale.set(Math.max(rx * 3.4, rx * 2 + 0.08), 1, Math.max(rz * 3.4, rz * 2 + 0.08));
    foot.getCenter(v);
    patch.position.x = v.x;
    patch.position.z = v.z;
    thing.add(patch);
  }
  return thing;
}

export function tableShade(width: number, depth: number, draw: (c: CanvasRenderingContext2D) => void, overall = 0) {
  const map = createCanvasTexture(width, depth, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    const m = w / width;
    c.fillStyle = `rgba(0,0,0,${overall})`;
    c.fillRect(0, 0, w, h);
    c.fillStyle = c.strokeStyle = "#000000";
    for (const [blur, alpha] of [[0.009, 0.5], [0.0025, 0.5]] as const) {
      c.save();
      c.filter = `blur(${blur * m}px)`;
      c.globalAlpha = alpha;
      c.setTransform(m, 0, 0, m, w / 2, h / 2);
      draw(c);
      c.restore();
    }
  }, { pxPerM: 2400 });
  const patch = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ name: "Table shade", map, transparent: true, depthWrite: false }),
  );
  patch.name = "Shade on the table";
  return patch;
}

export function footShadows(person: THREE.Object3D, parent: THREE.Object3D) {
  painted ??= paintPatch();
  const feet = ["Left", "Right"].map((side) => {
    const foot = person.getObjectByName(`mixamorig${side}Foot`);
    const toe = person.getObjectByName(`mixamorig${side}ToeBase`);
    if (!foot || !toe) throw new Error(`${person.name} has no ${side} foot bones`);
    const patch = new THREE.Mesh(
      new THREE.PlaneGeometry(SIZE.across, SIZE.along).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ name: "Foot shadow", map: painted!, transparent: true, depthWrite: false }),
    );
    patch.name = `${person.name} ${side.toLowerCase()} foot shadow`;
    patch.userData.part = "foot-shadow";
    patch.renderOrder = 1;
    patch.visible = false;
    parent.add(patch);
    return { foot, toe, patch };
  });
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  return {
    hide: () => feet.forEach(({ patch }) => void (patch.visible = false)),
    follow: () => {
      person.updateWorldMatrix(true, true);
      for (const { foot, toe, patch } of feet) {
        foot.getWorldPosition(a);
        toe.getWorldPosition(b);
        const lift = Math.max(0, (a.y - 0.1 + b.y - 0.005) / 2);
        patch.material.opacity = 1 - THREE.MathUtils.smoothstep(lift, 0.004, LIFT_GONE);
        patch.visible = patch.material.opacity > 0.01;
        patch.position.set(a.x * 0.42 + b.x * 0.58, 0.008, a.z * 0.42 + b.z * 0.58);
        patch.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
      }
    },
  };
}
