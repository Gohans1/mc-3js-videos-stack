import { metreBox } from "film-stage/assets";
import * as THREE from "three";

import { disposeObject3D, shadowed } from "../shared";
import {
  applyGroundGrime,
  BARN_RED,
  concrete,
  type FarmPaint,
  type FarmSurfaces,
  paintedWood,
  roofMetal,
  TRIM_WHITE,
} from "./materials";

export interface RibbedSheetProfile {
  pitch: number;
  rib: number;
}

const ROOF_RIBS: RibbedSheetProfile = { pitch: 0.25, rib: 0.028 };

function ribHeight(z: number, p: RibbedSheetProfile): number {
  const u = (((z / p.pitch) % 1) + 1) % 1;
  const ramp = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  return p.rib * (ramp(0.0, 0.12, u) - ramp(0.2, 0.32, u));
}

export function createRibbedSheet(
  a: THREE.Vector2,
  b: THREE.Vector2,
  z0: number,
  z1: number,
  lift = 0.02,
  profile: RibbedSheetProfile = ROOF_RIBS,
): THREE.BufferGeometry {
  const dir = new THREE.Vector2().subVectors(b, a);
  const slope = dir.length();
  dir.normalize();
  const n2 = new THREE.Vector2(-dir.y, dir.x);
  if (n2.y < 0) n2.multiplyScalar(-1);
  const steps = Math.max(2, Math.ceil(((z1 - z0) / profile.pitch) * 10));
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const eps = 1e-3;
  for (let i = 0; i <= steps; i++) {
    const z = z0 + ((z1 - z0) * i) / steps;
    const h = ribHeight(z, profile) + lift;
    const dh = (ribHeight(z + eps, profile) - ribHeight(z - eps, profile)) / (2 * eps);
    const nn = new THREE.Vector3(n2.x, n2.y, -dh).normalize();
    for (const s of [0, slope]) {
      pos.push(a.x + dir.x * s + n2.x * h, a.y + dir.y * s + n2.y * h, z);
      nor.push(nn.x, nn.y, nn.z);
      uv.push(z, s);
    }
    if (i > 0) {
      const k = i * 2;
      idx.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const cross = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const v0 = new THREE.Vector3();
  v0.fromBufferAttribute(p, 0);
  e1.fromBufferAttribute(p, 1).sub(v0);
  e2.fromBufferAttribute(p, 2).sub(v0);
  cross.crossVectors(e1, e2);
  if (cross.dot(new THREE.Vector3(n2.x, n2.y, 0)) < 0) {
    for (let t = 0; t < idx.length; t += 3) {
      const tmp = idx[t + 1]!;
      idx[t + 1] = idx[t + 2]!;
      idx[t + 2] = tmp;
    }
    g.setIndex(idx);
  }
  return g;
}

function boardAlong(
  p: THREE.Vector2,
  q: THREE.Vector2,
  w: number,
  d: number,
  material: THREE.Material,
  z: number,
  inset = 0,
): THREE.Mesh {
  const len = p.distanceTo(q);
  const mesh = new THREE.Mesh(metreBox(len, w, d), material);
  const mid = new THREE.Vector2().addVectors(p, q).multiplyScalar(0.5);
  const ang = Math.atan2(q.y - p.y, q.x - p.x);
  const down = new THREE.Vector2(-Math.sin(ang), Math.cos(ang)).multiplyScalar(w * 0.5 + inset);
  mesh.position.set(mid.x + down.x, mid.y + down.y, z);
  mesh.rotation.z = ang;
  return mesh;
}

export interface BarnDoorSpec {
  width: number;
  height: number;
  open?: number;
  leaves?: 1 | 2;
}

export interface BarnDoorHandle {
  group: THREE.Group;
  leaves: THREE.Group[];
  setOpen: (open01: number) => void;
}

export function createBarnDoor(
  spec: BarnDoorSpec,
  infill: THREE.Material,
  trim: THREE.Material,
): BarnDoorHandle {
  const group = new THREE.Group();
  group.name = "BarnDoor";
  const leavesN = spec.leaves ?? 2;
  const lw = spec.width / leavesN;
  const h = spec.height;
  const frame = 0.14;
  const leaves: THREE.Group[] = [];
  for (let i = 0; i < leavesN; i++) {
    const hinge = new THREE.Group();
    const side = leavesN === 1 ? -1 : i === 0 ? -1 : 1;
    hinge.position.set((side * spec.width) / 2, 0, 0.02);
    const leaf = new THREE.Group();
    const dir = -side;
    const cx = (dir * lw) / 2;
    const panel = new THREE.Mesh(metreBox(lw - 0.01, h, 0.05), infill);
    panel.position.set(cx, h / 2, 0.025);
    leaf.add(panel);
    const stile = (x: number) => {
      const m = new THREE.Mesh(metreBox(frame, h, 0.04), trim);
      m.position.set(x, h / 2, 0.07);
      leaf.add(m);
    };
    stile(cx - lw / 2 + frame / 2);
    stile(cx + lw / 2 - frame / 2);
    const railYs = [frame / 2, h / 2, h - frame / 2];
    for (const y of railYs) {
      const m = new THREE.Mesh(metreBox(lw - frame * 2, frame, 0.04), trim);
      m.position.set(cx, y, 0.07);
      leaf.add(m);
    }
    const bays: Array<[number, number]> = [
      [frame, h / 2 - frame / 2],
      [h / 2 + frame / 2, h - frame],
    ];
    for (const [y0, y1] of bays) {
      const bw = lw - frame * 2;
      const bh = y1 - y0;
      const len = Math.hypot(bw, bh) - frame * 0.6;
      const ang = Math.atan2(bh, bw);
      for (const [s, dz] of [
        [1, 0.075],
        [-1, 0.085],
      ] as const) {
        const m = new THREE.Mesh(metreBox(len, frame * 0.8, 0.035), trim);
        m.position.set(cx, (y0 + y1) / 2, dz);
        m.rotation.z = s * ang;
        leaf.add(m);
      }
    }
    leaf.position.x = 0;
    hinge.add(leaf);
    hinge.userData.side = side;
    group.add(hinge);
    leaves.push(hinge);
  }
  const setOpen = (open01: number) => {
    const o = Math.min(1, Math.max(0, Number.isFinite(open01) ? open01 : 0));
    for (const hinge of leaves) {
      const side = hinge.userData.side as number;
      hinge.rotation.y = side * o * THREE.MathUtils.degToRad(100);
    }
  };
  setOpen(spec.open ?? 0);
  return { group, leaves, setOpen };
}

function crossWindow(w: number, h: number, trim: THREE.Material, glass: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.name = "CrossWindow";
  const f = 0.1;
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(w - f, h - f), glass);
  pane.position.set(0, h / 2, 0.01);
  g.add(pane);
  const bar = (bw: number, bh: number, x: number, y: number, z = 0.04) => {
    const m = new THREE.Mesh(metreBox(bw, bh, 0.05), trim);
    m.position.set(x, y, z);
    g.add(m);
  };
  bar(w, f, 0, f / 2);
  bar(w, f, 0, h - f / 2);
  bar(f, h, -w / 2 + f / 2, h / 2);
  bar(f, h, w / 2 - f / 2, h / 2);
  bar(0.06, h - f * 2, 0, h / 2, 0.035);
  bar(w - f * 2, 0.06, 0, h / 2, 0.035);
  return g;
}

export interface GambrelBarnOptions {
  width?: number;
  length?: number;
  eaveHeight?: number;
  breakHeight?: number;
  breakInset?: number;
  ridgeHeight?: number;
  leanTo?: false | { width?: number; outerHeight?: number; frontGap?: number };
  door?: { width?: number; height?: number; open?: number };
  backDoor?: { width?: number; height?: number; open?: number } | false;
  paint?: FarmPaint;
  trimPaint?: FarmPaint;
  surfaces?: FarmSurfaces;
  seed?: number;
}

export interface GambrelBarnHandle {
  group: THREE.Group;
  doorFront: THREE.Vector3;
  doorBack: THREE.Vector3 | null;
  footprint: { minX: number; maxX: number; minZ: number; maxZ: number };
  front: BarnDoorHandle;
  back: BarnDoorHandle | null;
  materials: { siding: THREE.MeshStandardMaterial; trim: THREE.MeshStandardMaterial; roof: THREE.MeshStandardMaterial };
  dispose: () => void;
}

export function createGambrelBarn(opts: GambrelBarnOptions = {}): GambrelBarnHandle {
  const W = opts.width ?? 8.4;
  const L = opts.length ?? 13;
  const He = opts.eaveHeight ?? 3.4;
  const Hb = opts.breakHeight ?? 5.55;
  const bi = opts.breakInset ?? 1.35;
  const Hr = opts.ridgeHeight ?? 6.95;
  const seed = opts.seed ?? 3;
  const a = W / 2;
  const b = a - bi;
  const wallT = 0.16;
  const plinth = 0.22;

  const siding = applyGroundGrime(paintedWood(opts.surfaces, "siding", opts.paint ?? BARN_RED, seed), {
    height: 0.7,
  });
  const trim = applyGroundGrime(paintedWood(opts.surfaces, "trim", opts.trimPaint ?? TRIM_WHITE, seed + 1), {
    height: 0.5,
    strength: 0.75,
  });
  const roof = roofMetal(opts.surfaces, seed + 2);
  const base = concrete(opts.surfaces, seed + 3);
  const glass = new THREE.MeshPhysicalMaterial({
    color: "#1b1f22",
    roughness: 0.08,
    metalness: 0,
    ior: 1.5,
    specularIntensity: 1,
  });

  const group = new THREE.Group();
  group.name = "GambrelBarn";

  const profile = [
    new THREE.Vector2(-a, 0),
    new THREE.Vector2(a, 0),
    new THREE.Vector2(a, He),
    new THREE.Vector2(b, Hb),
    new THREE.Vector2(0, Hr),
    new THREE.Vector2(-b, Hb),
    new THREE.Vector2(-a, He),
  ];
  const gableShape = new THREE.Shape(profile.map((p) => p.clone().add(new THREE.Vector2(0, plinth))));
  const shell = new THREE.Group();
  shell.name = "BarnShell";
  for (const zFace of [L / 2, -L / 2]) {
    const g = new THREE.ExtrudeGeometry(gableShape, { depth: wallT, bevelEnabled: false });
    const m = new THREE.Mesh(g, siding);
    m.name = zFace > 0 ? "GableFront" : "GableBack";
    m.position.z = zFace > 0 ? zFace - wallT : zFace;
    shell.add(m);
  }
  for (const side of [-1, 1]) {
    const m = new THREE.Mesh(metreBox(wallT, He, L - wallT * 2), siding);
    m.position.set(side * (a - wallT / 2), plinth + He / 2, 0);
    m.name = side > 0 ? "WallEast" : "WallWest";
    shell.add(m);
  }
  const plinthMesh = new THREE.Mesh(metreBox(W + 0.08, plinth, L + 0.08), base);
  plinthMesh.position.y = plinth / 2;
  shell.add(plinthMesh);
  group.add(shell);

  const roofGroup = new THREE.Group();
  roofGroup.name = "BarnRoof";
  const over = 0.38;
  const zOver = 0.32;
  const lift = (p: THREE.Vector2) => p.clone().add(new THREE.Vector2(0, plinth));
  for (const side of [-1, 1]) {
    const eave = lift(new THREE.Vector2(side * a, He));
    const brk = lift(new THREE.Vector2(side * b, Hb));
    const ridge = lift(new THREE.Vector2(0, Hr));
    const lowDir = new THREE.Vector2().subVectors(eave, brk).normalize();
    const eaveOut = eave.clone().addScaledVector(lowDir, over);
    const upDir = new THREE.Vector2().subVectors(ridge, brk).normalize();
    const ridgeIn = ridge.clone().addScaledVector(upDir, 0.03);
    const lower = new THREE.Mesh(createRibbedSheet(eaveOut, brk, -L / 2 - zOver, L / 2 + zOver, 0.05), roof);
    const upper = new THREE.Mesh(createRibbedSheet(brk, ridgeIn, -L / 2 - zOver, L / 2 + zOver, 0.05), roof);
    lower.name = side > 0 ? "RoofLowerEast" : "RoofLowerWest";
    upper.name = side > 0 ? "RoofUpperEast" : "RoofUpperWest";
    roofGroup.add(lower, upper);
    const fascia = new THREE.Mesh(metreBox(0.045, 0.2, L + zOver * 2), trim);
    fascia.position.set(eaveOut.x + side * 0.03, eaveOut.y - 0.04, 0);
    roofGroup.add(fascia);
    const lowerAng = Math.atan2(Hb - He, bi);
    const upperAng = Math.atan2(Hr - Hb, b);
    const bend = (lowerAng + upperAng) / 2;
    const flashBreak = new THREE.Mesh(metreBox(0.34, 0.012, L + zOver * 2), roof);
    const outward = new THREE.Vector2(side * Math.sin(bend), Math.cos(bend));
    flashBreak.position.set(brk.x + outward.x * 0.085, brk.y + outward.y * 0.085, 0);
    flashBreak.rotation.z = -side * bend;
    roofGroup.add(flashBreak);
  }
  const ridgeTop = lift(new THREE.Vector2(0, Hr));
  for (const side of [-1, 1]) {
    const cap = new THREE.Mesh(metreBox(0.3, 0.012, L + zOver * 2 + 0.02), roof);
    cap.position.set(side * 0.13, ridgeTop.y + 0.07, 0);
    cap.rotation.z = -side * 0.42;
    roofGroup.add(cap);
  }
  group.add(roofGroup);

  const trimGroup = new THREE.Group();
  trimGroup.name = "BarnTrim";
  const eaveOutAt = (side: number) => {
    const eave = lift(new THREE.Vector2(side * a, He));
    const brk = lift(new THREE.Vector2(side * b, Hb));
    return eave.addScaledVector(new THREE.Vector2().subVectors(eave, brk).normalize(), over);
  };
  const rake = [
    eaveOutAt(1),
    lift(new THREE.Vector2(b, Hb)),
    lift(new THREE.Vector2(0, Hr)),
    lift(new THREE.Vector2(-b, Hb)),
    eaveOutAt(-1),
  ];
  for (const zEnd of [1, -1]) {
    const bargeZ = zEnd * (L / 2 + zOver - 0.025);
    for (let i = 0; i < rake.length - 1; i++) {
      trimGroup.add(boardAlong(rake[i]!, rake[i + 1]!, 0.22, 0.045, trim, bargeZ, -0.045));
    }
  }
  for (const zFace of [L / 2 + 0.01, -L / 2 - 0.01]) {
    const faceZ = zFace > 0 ? zFace + 0.03 : zFace - 0.03;
    for (const side of [-1, 1]) {
      const m = new THREE.Mesh(metreBox(0.2, He, 0.06), trim);
      m.position.set(side * (a - 0.1), plinth + He / 2, faceZ);
      trimGroup.add(m);
    }
  }
  for (const side of [-1, 1]) {
    for (const zEnd of [-1, 1]) {
      const m = new THREE.Mesh(metreBox(0.06, He, 0.2), trim);
      m.position.set(side * (a + 0.03), plinth + He / 2, zEnd * (L / 2 - 0.1));
      trimGroup.add(m);
    }
  }
  group.add(trimGroup);

  const doorW = opts.door?.width ?? 3.4;
  const doorH = opts.door?.height ?? 3.05;
  const front = createBarnDoor({ width: doorW, height: doorH, open: opts.door?.open }, siding, trim);
  front.group.position.set(0, plinth, L / 2 + 0.01);
  group.add(front.group);
  const header = new THREE.Mesh(metreBox(doorW + 0.5, 0.22, 0.07), trim);
  header.position.set(0, plinth + doorH + 0.11, L / 2 + 0.04);
  group.add(header);
  for (const s of [-1, 1]) {
    const jamb = new THREE.Mesh(metreBox(0.18, doorH, 0.07), trim);
    jamb.position.set(s * (doorW / 2 + 0.09), plinth + doorH / 2, L / 2 + 0.04);
    group.add(jamb);
  }
  const loft = crossWindow(1.25, 1.35, trim, glass);
  loft.position.set(0, plinth + He + 0.5, L / 2 + 0.03);
  group.add(loft);

  let back: BarnDoorHandle | null = null;
  if (opts.backDoor !== false) {
    const bw = opts.backDoor?.width ?? 2.6;
    const bh = opts.backDoor?.height ?? 2.8;
    back = createBarnDoor({ width: bw, height: bh, open: opts.backDoor?.open }, siding, trim);
    back.group.position.set(0, plinth, -L / 2 - 0.01);
    back.group.rotation.y = Math.PI;
    group.add(back.group);
    const backLoft = crossWindow(1.1, 1.1, trim, glass);
    backLoft.position.set(0, plinth + He + 0.55, -L / 2 - 0.03);
    backLoft.rotation.y = Math.PI;
    group.add(backLoft);
  }

  for (let i = 0; i < 3; i++) {
    const w = crossWindow(0.9, 0.9, trim, glass);
    w.position.set(-a - 0.01, plinth + 1.45, -L / 2 + 2.6 + i * ((L - 5.2) / 2));
    w.rotation.y = -Math.PI / 2;
    group.add(w);
  }

  const footprint = { minX: -a, maxX: a, minZ: -L / 2, maxZ: L / 2 };
  if (opts.leanTo !== false) {
    const lw = opts.leanTo?.width ?? 3.6;
    const ho = opts.leanTo?.outerHeight ?? 2.45;
    const frontGap = opts.leanTo?.frontGap ?? 1.4;
    const z0 = -L / 2;
    const z1 = L / 2 - frontGap;
    const lz = z1 - z0;
    const hi = He - 0.25;
    const x0 = a;
    const x1 = a + lw;
    const lean = new THREE.Group();
    lean.name = "LeanTo";
    const outer = new THREE.Mesh(metreBox(wallT, ho, lz), siding);
    outer.position.set(x1 - wallT / 2, plinth + ho / 2, (z0 + z1) / 2);
    lean.add(outer);
    const endShape = new THREE.Shape([
      new THREE.Vector2(x0, plinth),
      new THREE.Vector2(x1, plinth),
      new THREE.Vector2(x1, plinth + ho),
      new THREE.Vector2(x0, plinth + hi),
    ]);
    for (const zf of [z1, z0]) {
      const g = new THREE.ExtrudeGeometry(endShape, { depth: wallT, bevelEnabled: false });
      const m = new THREE.Mesh(g, siding);
      m.position.z = zf === z1 ? z1 - wallT : z0;
      lean.add(m);
    }
    const lp = new THREE.Mesh(metreBox(lw + 0.04, plinth, lz + 0.08), base);
    lp.position.set((x0 + x1) / 2 + 0.02, plinth / 2, (z0 + z1) / 2);
    lean.add(lp);
    const top = new THREE.Vector2(x0, plinth + hi);
    const low = new THREE.Vector2(x1, plinth + ho);
    const slopeDir = new THREE.Vector2().subVectors(low, top).normalize();
    const lowOut = low.clone().addScaledVector(slopeDir, 0.35);
    const sheet = new THREE.Mesh(createRibbedSheet(lowOut, top, z0 - 0.3, z1 + 0.3, 0.05), roof);
    sheet.name = "LeanToRoof";
    lean.add(sheet);
    const fascia = new THREE.Mesh(metreBox(0.05, 0.18, lz + 0.6), trim);
    fascia.position.set(lowOut.x + 0.02, lowOut.y - 0.05, (z0 + z1) / 2);
    lean.add(fascia);
    for (const zf of [z1 + 0.04, z0 - 0.04]) {
      lean.add(boardAlong(top, lowOut, 0.2, 0.05, trim, zf, -0.02));
      const corner = new THREE.Mesh(metreBox(0.18, ho, 0.05), trim);
      corner.position.set(x1 - 0.09, plinth + ho / 2, zf);
      lean.add(corner);
    }
    const sideDoor = createBarnDoor({ width: 1.2, height: 2.05, leaves: 1 }, siding, trim);
    sideDoor.group.position.set((x0 + x1) / 2 + 0.2, plinth, z1 + 0.01);
    lean.add(sideDoor.group);
    for (let i = 0; i < 2; i++) {
      const w = crossWindow(0.8, 0.8, trim, glass);
      w.position.set(x1 + 0.01, plinth + 1.2, z0 + lz * (0.3 + i * 0.4));
      w.rotation.y = Math.PI / 2;
      lean.add(w);
    }
    group.add(lean);
    footprint.maxX = x1;
  }

  shadowed(group);

  return {
    group,
    doorFront: new THREE.Vector3(0, 0, L / 2),
    doorBack: back ? new THREE.Vector3(0, 0, -L / 2) : null,
    footprint,
    front,
    back,
    materials: { siding, trim, roof },
    dispose: () => disposeObject3D(group),
  };
}
