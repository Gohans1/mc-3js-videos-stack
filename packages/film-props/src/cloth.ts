import * as THREE from "three";
import { type CanvasDraw, createCanvasTexture } from "film-stage/canvas";
import { addMaterialHook } from "film-stage/material-hooks";
import { borrowPbrDetailMaps, pbrConcrete, pbrFabric, pbrMetal, pbrPaintedMetal, pbrPlastic } from "./materials";
import { createRng, disposeObject3D, shadowed } from "./shared";

export interface QuiltOptions {
  width?: number;
  length?: number;
  thickness?: number;
  baseY?: number;
  segments?: readonly [number, number];
  color?: THREE.ColorRepresentation;
  bindingColor?: THREE.ColorRepresentation;
  material?: THREE.Material;
  bindingMaterial?: THREE.Material;
}

export interface QuiltState {
  fold?: number;
  restlessness?: number;
  t?: number;
  grip?: THREE.Vector3;
  bodyCenterX?: number;
}

export interface QuiltHandle {
  mesh: THREE.Mesh;
  draw: (state?: QuiltState) => void;
  dispose: () => void;
}

export function createQuilt(opts: QuiltOptions = {}): QuiltHandle {
  const width = opts.width ?? 1.96;
  const length = opts.length ?? 1.5;
  const thickness = opts.thickness ?? 0.125;
  const baseY = opts.baseY ?? 0.658;
  const columns = Math.max(2, Math.round(opts.segments?.[0] ?? 8));
  const rows = Math.max(2, Math.round(opts.segments?.[1] ?? 7));
  const stride = columns + 1;
  const layer = stride * (rows + 1);
  const headEdge = -length * 0.22;
  const footEdge = length * 0.78;
  const lengthScale = length / 1.5;

  const wool =
    opts.material ??
    pbrFabric({
      color: opts.color ?? "#485c75",
      pattern: "herringbone",
      ...(opts.color === undefined ? { accentColor: "#394a60" } : {}),
      repeat: [3, 3],
      roughness: 0.88,
      sheen: 0.9,
      sheenRoughness: 0.62,
      side: THREE.DoubleSide,
    });
  const binding =
    opts.bindingMaterial ??
    pbrFabric({
      color: opts.bindingColor ?? "#344357",
      pattern: "plain",
      repeat: [4, 2],
      roughness: 0.82,
      sheen: 0.78,
      sheenColor: "#6d819c",
      side: THREE.DoubleSide,
    });

  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(layer * 6), 3);
  const uv = new THREE.BufferAttribute(new Float32Array(layer * 4), 2);
  const faces: [number[], number[]] = [[], []];
  geometry.setAttribute("position", position);
  geometry.setAttribute("uv", uv);

  const grid = (x: number, z: number) => z * stride + x;
  const quad = (a: number, b: number, c: number, d: number, matIdx: number) => {
    faces[matIdx]!.push(a, b, c, a, c, d);
  };

  for (let z = 0; z <= rows; z++) {
    for (let x = 0; x <= columns; x++) {
      const at = grid(x, z);
      uv.setXY(at, (x / columns) * 2, (z / rows) * 1.5);
      uv.setXY(at + layer, (x / columns) * 2, (z / rows) * 1.5);
    }
  }

  for (let z = 0; z < rows; z++) {
    for (let x = 0; x < columns; x++) {
      const a = grid(x, z);
      const b = grid(x, z + 1);
      const c = grid(x + 1, z + 1);
      const d = grid(x + 1, z);
      quad(a, b, c, d, Number(z === 0));
      quad(a + layer, d + layer, c + layer, b + layer, Number(z === 0));
    }
  }

  for (let i = 0; i < columns; i++) {
    const head = grid(i, 0);
    const foot = grid(i, rows);
    quad(head, head + 1, head + 1 + layer, head + layer, 1);
    quad(foot + 1, foot, foot + layer, foot + 1 + layer, 0);
  }

  for (let j = 0; j < rows; j++) {
    const left = grid(0, j);
    const right = grid(columns, j);
    quad(left + stride, left, left + layer, left + stride + layer, Number(j === 0));
    quad(right, right + stride, right + stride + layer, right + layer, Number(j === 0));
  }

  geometry.setIndex(faces.flat());
  geometry.addGroup(0, faces[0].length, 0);
  geometry.addGroup(faces[0].length, faces[1].length, 1);

  const mesh = new THREE.Mesh(geometry, [wool, binding]);
  mesh.name = "Quilt";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (opts.material || opts.bindingMaterial) {
    mesh.userData.borrowedMaterial = true;
  }

  const draw = (state: QuiltState = {}) => {
    const fold = THREE.MathUtils.clamp(state.fold ?? 0, 0, 1);
    const restlessness = Math.max(0, state.restlessness ?? 0);
    const t = state.t ?? 0;
    const grip = state.grip;
    const bodyCenterX = state.bodyCenterX ?? 0.43;
    const hip = bodyCenterX + restlessness * 0.085;
    const gripStrength = grip ? Math.max(0.5, restlessness) : 0;

    for (let z = 0; z <= rows; z++) {
      for (let x = 0; x <= columns; x++) {
        const at = grid(x, z);
        const lateral = (x / columns - 0.5) * width;
        const lengthFraction = z === 0 ? 0 : 0.2 + ((z - 1) / (rows - 1)) * 0.8;
        const along = THREE.MathUtils.lerp(headEdge, footEdge, lengthFraction);
        const nearActor = 1 - THREE.MathUtils.smoothstep(Math.abs(lateral - hip), 0.24, 0.69);
        const footLoft = 1 - 0.5 * THREE.MathUtils.smoothstep(z / rows, 0.76, 1);
        const knees = Math.max(0, 1 - Math.abs(lengthFraction - 0.52) / 0.35);
        const raised =
          nearActor *
          footLoft *
          (0.274 + restlessness * (0.06 + knees * 0.11)) *
          (1 - 0.78 * fold);
        const crease =
          0.008 * Math.sin(z * 2.7 + x * 0.65 + t * 1.8) * (1 + restlessness * 0.45);
        const drape = THREE.MathUtils.smoothstep(Math.abs(lateral), width * 0.4, width * 0.495) * 0.15;
        const hem = z === 0 ? restlessness * 0.095 * nearActor : 0;
        const pull = grip
          ? gripStrength *
            (1 - THREE.MathUtils.smoothstep(Math.abs(lateral - grip.x), 0.1, 0.58)) *
            (1 - THREE.MathUtils.smoothstep(z / rows, 0, 0.48))
          : 0;
        const top = baseY + thickness + raised + crease - drape;
        const lift = grip ? Math.max(0, grip.y - 0.04 - top) * pull : 0;
        const alongPull = grip
          ? Math.min(0.18, Math.max(0, along - hem - grip.z - 0.08)) * pull
          : 0;
        position.setXYZ(at, lateral, top + lift, along - hem - alongPull);
        position.setXYZ(
          at + layer,
          lateral,
          baseY - drape * 0.85 + lift * 0.7,
          along - hem - alongPull,
        );
      }
    }

    position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    mesh.scale.z = 1 - fold * 0.72;
    mesh.position.z = fold * 0.88 * lengthScale;
  };

  draw();
  const skipMaterials: THREE.Material[] = [];
  if (opts.material) skipMaterials.push(wool);
  if (opts.bindingMaterial) skipMaterials.push(binding);
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    disposeObject3D(mesh, skipMaterials.length ? { skipMaterials } : undefined);
    if (mesh.userData.borrowedMaterial === true) {
      if (!opts.material) wool.dispose();
      if (!opts.bindingMaterial) binding.dispose();
    }
  };
  return { mesh, draw, dispose };
}

export interface DrapedTableclothOptions {
  width?: number;
  depth?: number;
  topY?: number;
  skirtDrop?: number;
  segments?: number;
  color?: THREE.ColorRepresentation;
  sheenColor?: THREE.ColorRepresentation;
  material?: THREE.Material;
}

export interface DrapedTableclothHandle {
  mesh: THREE.Mesh;
  setLift: (lift01: number) => void;
  dispose: () => void;
}

function pleatedDrapeFold(
  coord: number,
  dropFrac: number,
  phase: readonly [number, number, number],
  freqA: number,
  freqB: number,
): number {
  const wave =
    Math.sin(coord * freqA + phase[0] + 1.6 * Math.sin(coord * 2.3 + phase[1])) * 0.6 +
    Math.sin(coord * freqB + phase[2]) * 0.25;
  return 0.012 + dropFrac * 0.035 + dropFrac ** 1.4 * 0.045 * wave;
}

export interface PleatedTableclothOptions {
  width?: number;
  length?: number;
  height?: number;
  seed?: number;
  color?: THREE.ColorRepresentation;
  material?: THREE.Material;
}

export function createPleatedTableclothMeshes(
  opts: PleatedTableclothOptions = {},
): THREE.Group {
  const width = Math.max(0.2, opts.width ?? 0.9);
  const length = Math.max(0.2, opts.length ?? 1.8);
  const height = Math.max(0.2, opts.height ?? 0.75);
  const seed = opts.seed ?? 1;
  const material =
    opts.material ??
    pbrFabric({
      color: opts.color ?? "#d2cdc2",
      roughness: 0.92,
      side: THREE.DoubleSide,
      resolution: 256,
      seed,
    });

  const next = createRng(seed);
  const phase = [next() * 6, next() * 6, next() * 6] as const;
  const r = Math.min(0.05, width * 0.25, length * 0.25);
  const outline: { x: number; z: number; nx: number; nz: number; s: number }[] = [];
  const hw = width / 2 - r;
  const hl = length / 2 - r;
  const sides: readonly [number, number, number, number][] = [
    [hw + r, -hl, hw + r, hl],
    [hw, hl + r, -hw, hl + r],
    [-hw - r, hl, -hw - r, -hl],
    [-hw, -hl - r, hw, -hl - r],
  ];
  let s = 0;
  sides.forEach(([x0, z0, x1, z1], k) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(2, Math.ceil(len / 0.03));
    const nx = [1, 0, -1, 0][k]!;
    const nz = [0, 1, 0, -1][k]!;
    for (let i = 0; i <= n; i++) {
      outline.push({
        x: x0 + ((x1 - x0) * i) / n,
        z: z0 + ((z1 - z0) * i) / n,
        nx,
        nz,
        s: s + (len * i) / n,
      });
    }
    s += len;
    for (let i = 1; i < 6; i++) {
      const a = (k + i / 6) * (Math.PI / 2);
      outline.push({
        x: [hw, -hw, -hw, hw][k]! + Math.cos(a) * r,
        z: [hl, hl, -hl, -hl][k]! + Math.sin(a) * r,
        nx: Math.cos(a),
        nz: Math.sin(a),
        s: s + (r * a) / 4,
      });
    }
    s += 0.08;
  });

  const rows = 14;
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const count = outline.length;
  for (let j = 0; j <= rows; j++) {
    const d = j / rows;
    for (const o of outline) {
      const out = pleatedDrapeFold(o.s, d, phase, 17, 31);
      pos.push(
        o.x + o.nx * out,
        height * (1 - d * 0.98) - 0.004 * Number(j > 0),
        o.z + o.nz * out,
      );
      uv.push(o.s, d * height);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < count; i++) {
      const a = j * count + i;
      const b = j * count + ((i + 1) % count);
      index.push(a, b, a + count, b, b + count, a + count);
    }
  }
  const skirt = new THREE.BufferGeometry();
  skirt.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  skirt.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  skirt.setIndex(index);
  skirt.computeVertexNormals();

  const top = new THREE.PlaneGeometry(width + 0.026, length + 0.026, 24, 60).rotateX(-Math.PI / 2);
  const p = top.getAttribute("position") as THREE.BufferAttribute;
  const tuv = top.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    p.setY(i, height + 0.0025 * Math.sin(p.getX(i) * 9 + p.getZ(i) * 3) * Math.sin(p.getZ(i) * 5));
    tuv.setXY(i, p.getX(i), p.getZ(i));
  }
  top.computeVertexNormals();

  const group = new THREE.Group();
  group.name = "ClothTable";
  for (const geometry of [skirt, top]) {
    const mesh = new THREE.Mesh(geometry, material);
    if (opts.material) mesh.userData.borrowedMaterial = true;
    group.add(mesh);
  }
  return shadowed(group);
}

export function createDrapedTablecloth(
  opts: DrapedTableclothOptions = {},
): DrapedTableclothHandle {
  const width = opts.width ?? 0.75;
  const depth = opts.depth ?? 0.75;
  const topY = opts.topY ?? 0.42;
  const skirtDrop = opts.skirtDrop ?? Math.max(0.05, topY - 0.02);
  const segments = Math.max(12, Math.round(opts.segments ?? 48));
  const halfX = width * 0.5;
  const halfZ = depth * 0.5;
  const spanX = width + skirtDrop * 3.4;
  const spanZ = depth + skirtDrop * 3.4;

  const geo = new THREE.PlaneGeometry(spanX, spanZ, segments, segments).rotateX(-Math.PI * 0.5);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const restArr = new Float32Array(pos.count * 3);
  const liftedArr = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const ex = Math.max(0, Math.abs(x) - halfX);
    const ez = Math.max(0, Math.abs(z) - halfZ);
    const past = Math.hypot(ex, ez);
    const cx = Math.sign(x) * Math.min(Math.abs(x), halfX);
    const cz = Math.sign(z) * Math.min(Math.abs(z), halfZ);

    if (past === 0) {
      restArr[i * 3] = x;
      restArr[i * 3 + 1] = topY;
      restArr[i * 3 + 2] = z;
      liftedArr[i * 3] = x;
      liftedArr[i * 3 + 1] = topY;
      liftedArr[i * 3 + 2] = z;
      continue;
    }

    const dx = (Math.sign(x) * ex) / past;
    const dz = (Math.sign(z) * ez) / past;
    const drop = Math.min(skirtDrop, topY);
    const hang = Math.min(past, drop);
    const lying = Math.max(0, past - drop);
    const angle = Math.atan2(z, x);
    const folds = pleatedDrapeFold(angle, Math.min(1, past / 0.15), [past * 4, 0, 0], 15, 30) * 0.38;
    const out = 0.05 * Math.sin((Math.PI * 0.5) * (hang / drop)) + lying * 0.85 + folds;
    const liftFloor =
      lying > 0
        ? 0.012 + 0.02 * Math.max(0, Math.sin(lying * 9 + x * 3)) * Math.exp(-lying * 3)
        : 0;
    const restY = Math.max(0.002, topY - hang + liftFloor);

    restArr[i * 3] = cx + dx * out;
    restArr[i * 3 + 1] = restY;
    restArr[i * 3 + 2] = cz + dz * out;

    const tuckOut = out * 1.15 + 0.08 * Math.min(1, past / 0.2);
    const raisedY = Math.max(restY, topY - hang * 0.25 + 0.04 * Math.sin(past * 6) * Math.min(1, past / 0.2));
    liftedArr[i * 3] = cx + dx * tuckOut;
    liftedArr[i * 3 + 1] = raisedY;
    liftedArr[i * 3 + 2] = cz + dz * tuckOut;
  }

  const mat =
    opts.material ??
    pbrFabric({
      color: opts.color ?? "#7a2e28",
      pattern: "herringbone",
      ...(opts.color === undefined ? { accentColor: "#61211c" } : {}),
      repeat: [3, 3],
      roughness: 0.9,
      sheen: 0.95,
      sheenColor: opts.sheenColor ?? "#c46256",
      sheenRoughness: 0.58,
      side: THREE.DoubleSide,
    });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "DrapedTablecloth";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (opts.material) mesh.userData.borrowedMaterial = true;

  const setLift = (lift01: number) => {
    const k = THREE.MathUtils.clamp(lift01, 0, 1);
    for (let i = 0; i < pos.count; i++) {
      const i3 = i * 3;
      pos.setXYZ(
        i,
        THREE.MathUtils.lerp(restArr[i3]!, liftedArr[i3]!, k),
        THREE.MathUtils.lerp(restArr[i3 + 1]!, liftedArr[i3 + 1]!, k),
        THREE.MathUtils.lerp(restArr[i3 + 2]!, liftedArr[i3 + 2]!, k),
      );
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  };

  setLift(0);
  return {
    mesh,
    setLift,
    dispose: () => disposeObject3D(mesh, opts.material ? { skipMaterials: [opts.material] } : undefined),
  };
}

export interface CurtainsOptions {
  color?: THREE.ColorRepresentation;
  material?: THREE.Material;
  pleats?: number;
  rod?: boolean;
  rodColor?: THREE.ColorRepresentation;
  drop?: number;
}

export interface CurtainsHandle {
  group: THREE.Group;
  draw: (t: number, open01?: number) => void;
  dispose: () => void;
}

export function createCurtains(
  width: number,
  height: number,
  opts: CurtainsOptions = {},
): CurtainsHandle {
  const pleats = Math.max(2, Math.round(opts.pleats ?? 8));
  const drop = Math.min(height, Math.max(0.1, opts.drop ?? height - 0.02));
  const showRod = opts.rod ?? true;
  const panelBaseW = width * 0.54;
  const segX = pleats * 4;
  const segY = 12;

  const group = new THREE.Group();
  group.name = "Curtains";

  const mat =
    opts.material ??
    pbrFabric({
      color: opts.color ?? "#55665e",
      pattern: "plain",
      repeat: [3, 4],
      roughness: 0.88,
      sheen: 0.85,
      sheenRoughness: 0.65,
      side: THREE.DoubleSide,
    });

  const rings: { mesh: THREE.Mesh; u: number; side: -1 | 1 }[] = [];
  if (showRod) {
    const rodMat = pbrMetal({
      color: opts.rodColor ?? "#383b40",
      roughness: 0.34,
      metalness: 0.88,
      repeat: [4, 1],
    });
    const ringMat = pbrMetal({
      color: "#4e535b",
      roughness: 0.3,
      metalness: 0.9,
    });
    const rodY = height - 0.015;
    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, width + 0.24, 16).rotateZ(Math.PI * 0.5),
      rodMat,
    );
    rod.position.set(0, rodY, 0);
    group.add(rod);

    for (const sx of [-1, 1]) {
      const finialX = sx * (width * 0.5 + 0.12);
      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.017, 0.014, 0.02, 14).rotateZ(Math.PI * 0.5),
        rodMat,
      );
      collar.position.set(finialX - sx * 0.012, rodY, 0);
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.024, 14, 10), rodMat);
      finial.position.set(finialX + sx * 0.01, rodY, 0);

      const bracketX = sx * (width * 0.5 + 0.02);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.072, 0.01), rodMat);
      plate.position.set(bracketX, rodY, -0.045);
      const arm = new THREE.Mesh(
        new THREE.CylinderGeometry(0.007, 0.007, 0.05, 10).rotateX(Math.PI * 0.5),
        rodMat,
      );
      arm.position.set(bracketX, rodY, -0.02);
      group.add(collar, finial, plate, arm);
    }

    const ringGeo = new THREE.TorusGeometry(0.018, 0.0032, 8, 16).rotateY(Math.PI * 0.5);
    const ringCount = 6;
    for (const side of [-1, 1] as const) {
      for (let i = 0; i < ringCount; i++) {
        const u = i / (ringCount - 1);
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.set(side * width * 0.5, rodY, 0.002);
        group.add(ring);
        rings.push({ mesh: ring, u, side });
      }
    }
  }

  const panels: { mesh: THREE.Mesh; geo: THREE.PlaneGeometry; rest: Float32Array; side: -1 | 1 }[] = [];
  for (const side of [-1, 1] as const) {
    const geo = new THREE.PlaneGeometry(panelBaseW, drop, segX, segY);
    geo.translate(side < 0 ? panelBaseW * 0.5 : -panelBaseW * 0.5, -drop * 0.5, 0);
    const rest = Float32Array.from(geo.getAttribute("position").array);
    const mesh = new THREE.Mesh(geo, mat);
    if (opts.material) mesh.userData.borrowedMaterial = true;
    mesh.position.set(side * (width * 0.5), height - 0.02, 0.01);
    group.add(mesh);
    panels.push({ mesh, geo, rest, side });
  }

  shadowed(group);

  const draw = (t: number, open01 = 0.5) => {
    const open = THREE.MathUtils.clamp(open01, 0, 1);
    const gather = 1 - open * 0.65;
    const pleatDepth = 0.022 + open * 0.024;
    for (const r of rings) {
      const anchor = r.side * (width * 0.5);
      const reach = -r.side * panelBaseW * gather * r.u;
      r.mesh.position.x = anchor + reach;
    }
    for (const p of panels) {
      const pos = p.geo.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const rx = p.rest[i * 3]!;
        const ry = p.rest[i * 3 + 1]!;
        const u = Math.abs(rx) / panelBaseW;
        const v = Math.abs(ry) / drop;
        const x = rx * gather;
        const pleat = Math.sin(u * pleats * Math.PI * 2) * pleatDepth * (0.4 + 0.6 * v);
        const breeze =
          0.014 *
          v *
          Math.sin(t * 1.9 + u * 4.5 + p.side * 0.9) *
          Math.cos(t * 0.8 + v * 2.1);
        pos.setXYZ(i, x, ry, pleat + breeze);
      }
      pos.needsUpdate = true;
      p.geo.computeVertexNormals();
      p.geo.computeBoundingBox();
      p.geo.computeBoundingSphere();
    }
  };

  draw(0, 0.5);
  return {
    group,
    draw,
    dispose: () => disposeObject3D(group, opts.material ? { skipMaterials: [opts.material] } : undefined),
  };
}

export interface FlagClothOptions {
  map?: THREE.Texture;
  draw?: CanvasDraw;
  segments?: readonly [number, number];
  windSpeed?: number;
  amplitude?: number;
  color?: THREE.ColorRepresentation;
  pxPerM?: number;
}

export interface FlagClothHandle {
  mesh: THREE.Mesh;
  wave: (t: number) => void;
  dispose: () => void;
}

function defaultFlagDraw(color: THREE.ColorRepresentation): CanvasDraw {
  const c = new THREE.Color(color);
  const hex = `#${c.getHexString()}`;
  return (ctx, w, h) => {
    ctx.fillStyle = "#d2cfc7";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(80,76,68,0.22)";
    ctx.lineWidth = Math.max(2, h * 0.012);
    ctx.strokeRect(h * 0.03, h * 0.03, w - h * 0.06, h - h * 0.06);
    ctx.fillStyle = hex;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, h * 0.28, 0, Math.PI * 2);
    ctx.fill();
  };
}

export function createFlagCloth(
  width: number,
  height: number,
  opts: FlagClothOptions = {},
): FlagClothHandle {
  const segX = Math.max(4, Math.round(opts.segments?.[0] ?? 28));
  const segY = Math.max(2, Math.round(opts.segments?.[1] ?? 14));
  const windSpeed = opts.windSpeed ?? 5.0;
  const amplitude = opts.amplitude ?? 0.07;

  const ownedTex = opts.map
    ? null
    : createCanvasTexture(
        width,
        height,
        opts.draw ?? defaultFlagDraw(opts.color ?? "#b83232"),
        { pxPerM: opts.pxPerM ?? 500, maxPx: 512 },
      );
  if (ownedTex) ownedTex.userData.owned = true;
  const map = opts.map ?? ownedTex!;
  const fabricBase = pbrFabric({
    repeat: [3, 2],
    roughness: 0.85,
    sheen: 0.78,
    sheenRoughness: 0.65,
    side: THREE.DoubleSide,
    resolution: 64,
  });

  const geo = new THREE.PlaneGeometry(width, height, segX, segY).translate(width * 0.5, 0, 0);
  const rest = Float32Array.from(geo.getAttribute("position").array);
  const mat = new THREE.MeshPhysicalMaterial({
    map,
    sheen: 0.78,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color("#cfd4dc"),
    side: THREE.DoubleSide,
  });
  borrowPbrDetailMaps(mat, fabricBase, { roughnessMap: true });
  fabricBase.dispose();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "FlagCloth";
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const grow = Math.max(0.25, width / 1.05);

  const wave = (t: number) => {
    for (let i = 0; i < pos.count; i++) {
      const rx = rest[i * 3]!;
      const ry = rest[i * 3 + 1]!;
      const k = width > 1e-6 ? rx / width : 0;
      const u = rx / grow;
      const flutter =
        amplitude * Math.sin(u * 6 - t * windSpeed + (ry / grow) * 1.5) +
        amplitude * 0.35 * Math.sin(u * 13 - t * (windSpeed * 1.6));
      pos.setZ(i, grow * k * flutter);
      pos.setY(i, ry - grow * 0.06 * k * k);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  };

  wave(0);

  return {
    mesh,
    wave,
    dispose: () => {
      geo.dispose();
      mat.dispose();
      ownedTex?.dispose();
    },
  };
}

export interface WallFlagOptions {
  map?: THREE.Texture;
  draw?: CanvasDraw;
  tiltRad?: number;
  poleLength?: number;
  width?: number;
  height?: number;
  bracketColor?: THREE.ColorRepresentation;
  poleColor?: THREE.ColorRepresentation;
  finialColor?: THREE.ColorRepresentation;
  windSpeed?: number;
  amplitude?: number;
}

export interface FlagMountHandle {
  group: THREE.Group;
  wave: (t: number) => void;
  dispose: () => void;
}

export function createWallFlag(
  at: THREE.Vector3,
  outwardNormal: THREE.Vector3,
  opts: WallFlagOptions = {},
): FlagMountHandle {
  const tilt = opts.tiltRad ?? 0.6;
  const poleLength = opts.poleLength ?? 1.8;
  const width = opts.width ?? 1.05;
  const height = opts.height ?? 0.7;
  const thick = 0.016;

  const poleGroup = new THREE.Group();
  const poleMat = pbrMetal({
    color: opts.poleColor ?? "#b8bec6",
    roughness: 0.28,
    metalness: 0.9,
    repeat: [1, 4],
  });
  const finialMat = pbrMetal({
    color: opts.finialColor ?? "#c29b52",
    roughness: 0.22,
    metalness: 0.94,
  });
  const bracketMat = pbrPaintedMetal({
    color: opts.bracketColor ?? "#363a40",
    roughness: 0.44,
    metalness: 0.24,
  });

  const poleGeo = new THREE.CylinderGeometry(thick * 0.85, thick * 1.1, poleLength, 16);
  const pole = new THREE.Mesh(poleGeo, poleMat);
  pole.position.y = poleLength * 0.5;
  const finialCollarGeo = new THREE.CylinderGeometry(thick * 1.35, thick * 1.15, 0.025, 16);
  const finialCollar = new THREE.Mesh(finialCollarGeo, finialMat);
  finialCollar.position.y = poleLength;
  const finialGeo = new THREE.SphereGeometry(thick * 2.2, 16, 12);
  const finial = new THREE.Mesh(finialGeo, finialMat);
  finial.position.y = poleLength + 0.026;

  const cloth = createFlagCloth(width, height, {
    map: opts.map,
    draw: opts.draw,
    windSpeed: opts.windSpeed,
    amplitude: opts.amplitude,
  });
  const clothCenterY = poleLength - height * 0.5 - 0.05;
  cloth.mesh.position.set(0.018, clothCenterY, 0);

  const ringGeo = new THREE.TorusGeometry(thick * 1.25, 0.0035, 8, 16).rotateX(Math.PI * 0.5);
  const topRing = new THREE.Mesh(ringGeo, finialMat);
  topRing.position.y = clothCenterY + height * 0.46;
  const botRing = new THREE.Mesh(ringGeo, finialMat);
  botRing.position.y = clothCenterY - height * 0.46;

  poleGroup.add(pole, finialCollar, finial, topRing, botRing, cloth.mesh);

  const n = new THREE.Vector3(outwardNormal.x, 0, outwardNormal.z);
  if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
  n.normalize();
  const yAxis = n
    .clone()
    .multiplyScalar(Math.sin(tilt))
    .addScaledVector(new THREE.Vector3(0, 1, 0), Math.cos(tilt))
    .normalize();
  const xAxis = n.clone().addScaledVector(yAxis, -n.dot(yAxis));
  if (xAxis.lengthSq() < 1e-6) xAxis.set(1, 0, 0);
  xAxis.normalize();
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
  poleGroup.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis));
  poleGroup.position.copy(at);

  const bracketGeo = new THREE.BoxGeometry(0.064, 0.13, 0.052);
  const bracket = new THREE.Mesh(bracketGeo, bracketMat);
  bracket.position.copy(at).addScaledVector(n, 0.02);
  bracket.quaternion.copy(poleGroup.quaternion);

  const group = new THREE.Group();
  group.name = "WallFlag";
  group.add(poleGroup, bracket);
  shadowed(group);

  return {
    group,
    wave: cloth.wave,
    dispose: () => {
      cloth.dispose();
      poleGeo.dispose();
      finialCollarGeo.dispose();
      finialGeo.dispose();
      ringGeo.dispose();
      bracketGeo.dispose();
      poleMat.dispose();
      finialMat.dispose();
      bracketMat.dispose();
    },
  };
}

export interface MastFlagOptions {
  map?: THREE.Texture;
  draw?: CanvasDraw;
  yaw?: number;
  poleHeight?: number;
  width?: number;
  height?: number;
  baseColor?: THREE.ColorRepresentation;
  poleColor?: THREE.ColorRepresentation;
  finialColor?: THREE.ColorRepresentation;
  windSpeed?: number;
  amplitude?: number;
}

export function createMastFlag(
  at: THREE.Vector3,
  opts: MastFlagOptions = {},
): FlagMountHandle {
  const poleHeight = opts.poleHeight ?? 9;
  const width = opts.width ?? 2.1;
  const height = opts.height ?? 1.4;
  const thick = 0.06;

  const group = new THREE.Group();
  group.name = "MastFlag";
  group.position.copy(at);
  group.rotation.y = opts.yaw ?? 0;

  const baseMat = pbrConcrete({
    color: opts.baseColor ?? "#76756f",
    roughness: 0.88,
    repeat: [2, 1],
    resolution: 64,
  });
  const poleMat = pbrMetal({
    color: opts.poleColor ?? "#b6bcc4",
    roughness: 0.24,
    metalness: 0.9,
    repeat: [1, 6],
    resolution: 64,
  });
  const finialMat = pbrMetal({
    color: opts.finialColor ?? "#c8a24e",
    roughness: 0.2,
    metalness: 0.94,
    resolution: 64,
  });
  const collarMat = pbrPaintedMetal({
    color: "#34383e",
    roughness: 0.46,
    metalness: 0.3,
    resolution: 64,
  });

  const baseGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.24, 24);
  const base = new THREE.Mesh(baseGeo, baseMat);
  base.position.y = 0.12;

  const flangeGeo = new THREE.CylinderGeometry(0.11, 0.14, 0.08, 16);
  const flange = new THREE.Mesh(flangeGeo, collarMat);
  flange.position.y = 0.28;

  const poleGeo = new THREE.CylinderGeometry(thick * 0.85, thick * 1.1, poleHeight, 16);
  const pole = new THREE.Mesh(poleGeo, poleMat);
  pole.position.y = poleHeight * 0.5;

  const finialNeckGeo = new THREE.CylinderGeometry(thick * 1.15, thick * 0.95, 0.06, 16);
  const finialNeck = new THREE.Mesh(finialNeckGeo, finialMat);
  finialNeck.position.y = poleHeight;

  const finialGeo = new THREE.SphereGeometry(thick * 2.0, 16, 12);
  const finial = new THREE.Mesh(finialGeo, finialMat);
  finial.position.y = poleHeight + 0.05;

  const cloth = createFlagCloth(width, height, {
    map: opts.map,
    draw: opts.draw,
    windSpeed: opts.windSpeed,
    amplitude: opts.amplitude,
  });
  cloth.mesh.position.set(thick * 0.9, poleHeight - height * 0.5 - 0.06, 0);

  group.add(base, flange, pole, finialNeck, finial, cloth.mesh);
  shadowed(group);

  return {
    group,
    wave: cloth.wave,
    dispose: () => {
      cloth.dispose();
      baseGeo.dispose();
      flangeGeo.dispose();
      poleGeo.dispose();
      finialNeckGeo.dispose();
      finialGeo.dispose();
      baseMat.dispose();
      collarMat.dispose();
      poleMat.dispose();
      finialMat.dispose();
    },
  };
}

export interface VerticalBannerOptions {
  label?: string;
  draw?: CanvasDraw;
  map?: THREE.Texture;
  poleHeight?: number;
  width?: number;
  height?: number;
  color?: THREE.ColorRepresentation;
  textColor?: THREE.ColorRepresentation;
  phase?: number;
}

export function createVerticalBanner(
  opts: VerticalBannerOptions = {},
): FlagMountHandle {
  const width = opts.width ?? 0.45;
  const height = opts.height ?? 1.8;
  const poleHeight = opts.poleHeight ?? 2.45;
  const label = opts.label ?? "OPEN";
  const phase = opts.phase ?? 0;

  const bgCol = `#${new THREE.Color(opts.color ?? "#2e5c8a").getHexString()}`;
  const fgCol = `#${new THREE.Color(opts.textColor ?? "#d4d2ca").getHexString()}`;

  const ownedTex = opts.map
    ? null
    : createCanvasTexture(
        width,
        height,
        opts.draw ??
          ((ctx, w, h) => {
            ctx.fillStyle = bgCol;
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = fgCol;
            ctx.fillRect(0, 0, w, h * 0.04);
            ctx.fillRect(0, h * 0.96, w, h * 0.04);
            ctx.strokeStyle = "rgba(216,216,216,0.28)";
            ctx.lineWidth = Math.max(2, w * 0.015);
            ctx.strokeRect(w * 0.04, h * 0.055, w * 0.92, h * 0.89);
            const chars = Array.from(new Intl.Segmenter().segment(label), (seg) => seg.segment);
            const step = (h * 0.86) / Math.max(1, chars.length);
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.font = `bold ${Math.round(Math.min(w * 0.75, step * 0.84))}px sans-serif`;
            for (let i = 0; i < chars.length; i++) {
              ctx.fillText(chars[i]!, w * 0.5, h * 0.07 + step * (i + 0.5));
            }
          }),
        { pxPerM: 320, maxPx: 512 },
      );
  if (ownedTex) ownedTex.userData.owned = true;

  const group = new THREE.Group();
  group.name = "VerticalBanner";

  const poleMat = pbrMetal({
    color: "#b6bcc4",
    roughness: 0.24,
    metalness: 0.9,
    repeat: [1, 4],
    resolution: 64,
  });
  const baseMat = pbrConcrete({
    color: "#5c5d58",
    roughness: 0.88,
    repeat: [2, 1],
    resolution: 64,
  });
  const capMat = pbrPaintedMetal({
    color: "#34383e",
    roughness: 0.46,
    metalness: 0.3,
    resolution: 64,
  });
  const fabricBase = pbrFabric({
    repeat: [2, 5],
    roughness: 0.86,
    sheen: 0.72,
    side: THREE.DoubleSide,
    resolution: 64,
  });

  const baseGeo = new THREE.CylinderGeometry(0.17, 0.2, 0.18, 20);
  const base = new THREE.Mesh(baseGeo, baseMat);
  base.position.y = 0.09;

  const collarGeo = new THREE.CylinderGeometry(0.03, 0.045, 0.09, 14);
  const collar = new THREE.Mesh(collarGeo, capMat);
  collar.position.y = 0.225;

  const shaftGeo = new THREE.CylinderGeometry(0.014, 0.014, poleHeight, 10);
  const shaft = new THREE.Mesh(shaftGeo, poleMat);
  shaft.position.y = poleHeight * 0.5;

  const armGeo = new THREE.BoxGeometry(width + 0.03, 0.02, 0.02);
  const arm = new THREE.Mesh(armGeo, poleMat);
  arm.position.set((width + 0.03) * 0.5, poleHeight - 0.01, 0);

  const finialGeo = new THREE.SphereGeometry(0.022, 12, 10);
  const finial = new THREE.Mesh(finialGeo, capMat);
  finial.position.set(0, poleHeight + 0.012, 0);

  const clothGeo = new THREE.PlaneGeometry(width, height, 8, 14);
  clothGeo.translate(width * 0.5 + 0.015, poleHeight - 0.02 - height * 0.5, 0);
  const rest = Float32Array.from(clothGeo.getAttribute("position").array);
  const clothMat = new THREE.MeshPhysicalMaterial({
    map: opts.map ?? ownedTex!,
    sheen: 0.72,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color("#c8cdd6"),
    side: THREE.DoubleSide,
  });
  borrowPbrDetailMaps(clothMat, fabricBase, { roughnessMap: true });
  fabricBase.dispose();
  const cloth = new THREE.Mesh(clothGeo, clothMat);

  group.add(base, collar, shaft, arm, finial, cloth);
  shadowed(group);

  const pos = clothGeo.getAttribute("position") as THREE.BufferAttribute;
  const wave = (t: number) => {
    for (let i = 0; i < pos.count; i++) {
      const rx = rest[i * 3]!;
      const ry = rest[i * 3 + 1]!;
      const free = Math.max(0, (rx - 0.015) / width);
      const topPin = THREE.MathUtils.clamp((poleHeight - 0.02 - ry) / (height * 0.18), 0, 1);
      const sway =
        free *
        topPin *
        (0.07 * Math.sin(t * 3.1 + phase - rx * 7 + ry * 1.3) +
          0.03 * Math.sin(t * 5.3 + phase + ry * 3));
      pos.setZ(i, sway);
    }
    pos.needsUpdate = true;
    clothGeo.computeVertexNormals();
    clothGeo.computeBoundingBox();
    clothGeo.computeBoundingSphere();
  };

  wave(0);

  return {
    group,
    wave,
    dispose: () => {
      baseGeo.dispose();
      collarGeo.dispose();
      shaftGeo.dispose();
      armGeo.dispose();
      finialGeo.dispose();
      clothGeo.dispose();
      poleMat.dispose();
      baseMat.dispose();
      capMat.dispose();
      clothMat.dispose();
      ownedTex?.dispose();
    },
  };
}

export interface ConformalTapeOptions {
  angleRad?: number;
  depthAt?: (x: number, y: number) => number;
  color?: THREE.ColorRepresentation;
  opacity?: number;
  seed?: number;
  roughness?: number;
  segments?: readonly [number, number];
}

export function createConformalTape(
  width: number,
  height: number,
  opts: ConformalTapeOptions = {},
): THREE.Mesh {
  const angle = opts.angleRad ?? 0;
  const depthAt = opts.depthAt ?? (() => 0);
  const segX = Math.max(4, Math.round(opts.segments?.[0] ?? 24));
  const segY = Math.max(8, Math.round(opts.segments?.[1] ?? 96));
  const seed = opts.seed ?? 1;

  const geo = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const folds: readonly [number, number, number, number][] = [
    [0.5, -height * 0.35, 0.0024, 0.005],
    [-0.35, -height * 0.15, 0.0016, 0.0035],
    [0.2, height * 0.08, 0.0028, 0.006],
    [0.9, height * 0.24, 0.0014, 0.003],
    [-0.6, height * 0.38, 0.002, 0.0045],
  ];
  const phase = (seed % 97) * 0.63;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const rx = x * cos - y * sin;
    const ry = x * sin + y * cos;
    let crease =
      0.0004 *
      (1 + Math.sin(y * 230 + phase + 3 * Math.sin(x * 90))) *
      (0.5 + 0.5 * Math.abs(Math.sin(y * 37 + phase)));
    for (const [a, off, ht, hw] of folds) {
      crease += ht * Math.max(0, 1 - Math.abs(y * Math.cos(a) + x * Math.sin(a) - off) / hw);
    }
    pos.setXYZ(i, rx, ry, depthAt(rx, ry) + 0.0007 + crease);
  }

  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const opacity = opts.opacity ?? 0.94;
  const tapeBase = pbrPlastic({
    color: opts.color ?? "#2e4b73",
    roughness: opts.roughness ?? 0.26,
    repeat: [1, 4],
    seed,
    side: THREE.DoubleSide,
  });
  const mat = new THREE.MeshPhysicalMaterial({
    map: tapeBase.map,
    bumpMap: tapeBase.bumpMap,
    bumpScale: tapeBase.bumpScale * 1.4,
    roughnessMap: tapeBase.roughnessMap,
    roughness: 1.0,
    clearcoat: 0.92,
    clearcoatRoughness: 0.14,
    sheen: 0.35,
    sheenRoughness: 0.4,
    sheenColor: new THREE.Color("#9ab0cc"),
    transparent: opacity < 1,
    opacity,
    side: THREE.DoubleSide,
  });
  tapeBase.dispose();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "ConformalTape";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export type WovenDrapeFabric = "linen" | "silk" | "wool";

export interface WovenDrapeOptions {
  fabric?: WovenDrapeFabric;
  width?: number;
  height?: number;
  nu?: number;
  nv?: number;
  hemSegments?: number;
  weaveResolution?: number;
  wind?: number;
  full?: number;
  backIntensity?: number;
  backDir?: THREE.Vector3 | readonly [number, number, number];
  fringe?: boolean;
  seed?: number;
}

export interface WovenDrapeUpdateOptions {
  wind?: number;
  full?: number;
  back?: number;
}

export interface WovenDrapeHandle {
  group: THREE.Group;
  mesh: THREE.Mesh;
  fringe: THREE.LineSegments | null;
  material: THREE.MeshPhysicalMaterial;
  update: (t: number, opts?: WovenDrapeUpdateOptions) => void;
  dispose: () => void;
}

interface DrapeFabricSpec {
  weave: "plain" | "satin" | "twill";
  NT: number;
  pitch: number;
  twist: number;
  slub: number;
  S: number;
  ns: number;
  dye0: number;
  dye1: number;
  shot: number;
  dvar: number;
  wearK: number;
  wearCol: number;
  rough: number;
  sheen: number;
  sheenR: number;
  sheenC: number;
  aniso: number;
  trans: number;
  crease: number;
  lam: number;
  amax: number;
  wp: number;
  rc: number;
  hemH: number;
  F: number;
  stW: number;
  stP: number;
  stCol: number;
  seam: number;
  wind: number;
}

const DRAPE_FABRICS: Readonly<Record<WovenDrapeFabric, DrapeFabricSpec>> = {
  linen: {
    weave: "plain",
    NT: 32,
    pitch: 0.0016,
    twist: 0.1,
    slub: 0.55,
    S: 2.6,
    ns: 1.15,
    dye0: 0x9c8f78,
    dye1: 0x8c7f68,
    shot: 0.0,
    dvar: 0.55,
    wearK: 0.55,
    wearCol: 0xcbbfa6,
    rough: 0.9,
    sheen: 0.55,
    sheenR: 0.55,
    sheenC: 0xcfc2a8,
    aniso: 0.0,
    trans: 0.6,
    crease: 0.9,
    lam: 0.34,
    amax: 0.98,
    wp: 1.0,
    rc: 0.0022,
    hemH: 0.0,
    F: 0.03,
    stW: 0.0011,
    stP: 0.0085,
    stCol: 0x8a7552,
    seam: 1,
    wind: 1.0,
  },
  silk: {
    weave: "satin",
    NT: 40,
    pitch: 0.0007,
    twist: 0.0,
    slub: 0.06,
    S: 1.5,
    ns: 0.6,
    dye0: 0x5f0f1c,
    dye1: 0xb87a2c,
    shot: 1.0,
    dvar: 0.25,
    wearK: 0.0,
    wearCol: 0xd8b4a0,
    rough: 0.36,
    sheen: 0.5,
    sheenR: 0.28,
    sheenC: 0xffb59a,
    aniso: 0.85,
    trans: 1.05,
    crease: 0.18,
    lam: 0.4,
    amax: 1.02,
    wp: 0.8,
    rc: 0.0011,
    hemH: 0.035,
    F: 0.0,
    stW: 0.0004,
    stP: 0.0026,
    stCol: 0x7f1a1f,
    seam: 0,
    wind: 1.9,
  },
  wool: {
    weave: "twill",
    NT: 24,
    pitch: 0.0026,
    twist: 0.14,
    slub: 0.7,
    S: 2.9,
    ns: 1.45,
    dye0: 0x2e4068,
    dye1: 0x394b76,
    shot: 0.0,
    dvar: 0.45,
    wearK: 0.5,
    wearCol: 0x7d8bab,
    rough: 0.96,
    sheen: 1.0,
    sheenR: 0.82,
    sheenC: 0x7f93c2,
    aniso: 0.0,
    trans: 0.06,
    crease: 1.0,
    lam: 0.32,
    amax: 0.86,
    wp: 0.9,
    rc: 0.0046,
    hemH: 0.05,
    F: 0.0,
    stW: 0.0016,
    stP: 0.011,
    stCol: 0x8b7d5c,
    seam: 1,
    wind: 0.55,
  },
};

const DRAPE_NOISE_GLSL = `
float wdH21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453123); }
float wdGn(vec2 x){
  vec2 p = floor(x), w = fract(x), u = w*w*w*(w*(w*6.0 - 15.0) + 10.0);
  return mix(mix(wdH21(p), wdH21(p + vec2(1,0)), u.x), mix(wdH21(p + vec2(0,1)), wdH21(p + vec2(1,1)), u.x), u.y);
}
float wdFbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ s += a*wdGn(p); p = p*2.03 + 7.1; a *= 0.5; } return s/0.9375; }`;

const DRAPE_STITCH_GLSL = `
uniform float uSP, uStW, uHemY, uSideIn, uSeam, uW;
float wdStLine(float d, float a, inout float th, inout float gr){
  float ph = fract(a/uSP), x = ph/0.74, w2 = uStW*uStW;
  float arch = x < 1.0 ? 1.0 - (2.0*x - 1.0)*(2.0*x - 1.0) : 0.0;
  th = max(th, sqrt(max(0.0, 1.0 - d*d/w2)*arch));
  gr = max(gr, exp(-d*d/(7.7*w2)));
  return cos(6.2832*a/uSP)*exp(-d*d/(19.0*w2));
}
vec3 wdStitchAt(vec2 c){
  float th = 0.0, gr = 0.0, pk = 0.0, reach = uStW*9.0, rd = 0.0;
  if (uHemY > 0.0 && abs(c.y - uHemY) < reach) pk += wdStLine(abs(c.y - uHemY), c.x, th, gr);
  if (abs(c.x - uSideIn) < reach) pk += wdStLine(abs(c.x - uSideIn), c.y, th, gr);
  if (abs(c.x - (uW - uSideIn)) < reach) pk += wdStLine(abs(c.x - (uW - uSideIn)), c.y, th, gr);
  if (uSeam > 0.5){
    float dx = c.x - 0.5*uW;
    if (abs(dx) < 0.03){
      if (abs(abs(dx) - 0.007) < reach) pk += wdStLine(abs(abs(dx) - 0.007), c.y, th, gr);
      rd = exp(-dx*dx/9.0e-5)*(0.55 + 0.45*cos(6.2832*c.y/(uSP*4.0)));
    }
  }
  float k = uStW/0.00125;
  return vec3(th, (th*0.0011 - gr*0.0006 + pk*0.0002)*k + rd*0.00075, gr);
}`;

function bakeWeaveTextures(
  f: DrapeFabricSpec,
  seed: number,
  nw: number,
): { normal: THREE.DataTexture; info: THREE.DataTexture } {
  const r = createRng(seed);
  const nt = f.NT;
  const px = nw / nt;
  const over = (A: number, B: number): number => {
    const a = (A + nt) % nt;
    const b = (B + nt) % nt;
    if (f.weave === "plain") return ((a + b) & 1) === 0 ? 1 : 0;
    if (f.weave === "twill") return (a + b) % 3 < 2 ? 1 : 0;
    return (2 * a + b) % 5 === 0 ? 0 : 1;
  };
  const threads: Array<{ w: number; t: number; s: number; a: number }> = [];
  for (let i = 0; i < 2 * nt; i++) {
    threads.push({ w: 0.8 + 0.17 * r(), t: r(), s: r(), a: r() * 0.34 * f.slub });
  }
  const slub = (T: { s: number; a: number }, u: number): number => {
    const d = ((u - T.s + 1.5) % 1) - 0.5;
    return 1 + T.a * Math.exp((-d * d) / 0.0081);
  };
  const H = new Float32Array(nw * nw);
  const N8 = new Uint8Array(nw * nw * 4);
  const I8 = new Uint8Array(nw * nw * 4);
  const sm = (a: number, b: number, x: number): number => {
    const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };

  for (let y = 0; y < nw; y++) {
    for (let x = 0; x < nw; x++) {
      const a = (x + 0.5) / px;
      const b = (y + 0.5) / px;
      const A = Math.floor(a);
      const B = Math.floor(b);
      const fa = a - A - 0.5;
      const fb = b - B - 0.5;
      const TA = threads[A]!;
      const TB = threads[nt + B]!;
      const ca = fa / (0.5 * Math.min(0.98, TA.w * slub(TA, b / nt)));
      const cb = fb / (0.5 * Math.min(0.98, TB.w * slub(TB, a / nt)));
      const o0 = over(A, B);
      const ow = o0 + (over(A, fb < 0 ? B - 1 : B + 1) - o0) * 0.5 * sm(0.05, 0.5, Math.abs(fb));
      const wf = 1 - o0;
      const of = wf + (1 - over(fa < 0 ? A - 1 : A + 1, B) - wf) * 0.5 * sm(0.05, 0.5, Math.abs(fa));
      let hw = Math.sqrt(Math.max(0, 1 - ca * ca)) * (0.3 + 0.7 * ow);
      let hf = Math.sqrt(Math.max(0, 1 - cb * cb)) * (0.3 + 0.7 * of);
      if (f.twist) {
        hw += f.twist * 0.22 * Math.sin(6.2832 * (b * 5 + fa * 1.3)) * Math.sqrt(Math.max(0, 1 - ca * ca));
        hf += f.twist * 0.22 * Math.sin(6.2832 * (a * 5 + fb * 1.3)) * Math.sqrt(Math.max(0, 1 - cb * cb));
      }
      const i = y * nw + x;
      const top = hw >= hf;
      H[i] = Math.max(hw, hf);
      I8[i * 4] = Math.round(Math.min(1, H[i]!) * 255);
      I8[i * 4 + 1] = Math.round((top ? TA.t : TB.t) * 255);
      I8[i * 4 + 2] = top ? 0 : 255;
      I8[i * 4 + 3] = 255;
    }
  }

  for (let y = 0; y < nw; y++) {
    for (let x = 0; x < nw; x++) {
      const i = y * nw + x;
      const gx = (H[y * nw + ((x + 1) % nw)]! - H[y * nw + ((x + nw - 1) % nw)]!) * 0.5 * f.S;
      const gy = (H[((y + 1) % nw) * nw + x]! - H[((y + nw - 1) % nw) * nw + x]!) * 0.5 * f.S;
      const l = Math.hypot(gx, gy, 1);
      N8[i * 4] = Math.round(((-gx / l) * 0.5 + 0.5) * 255);
      N8[i * 4 + 1] = Math.round(((-gy / l) * 0.5 + 0.5) * 255);
      N8[i * 4 + 2] = Math.round(((1 / l) * 0.5 + 0.5) * 255);
      N8[i * 4 + 3] = 255;
    }
  }

  const makeTex = (data: Uint8Array) => {
    const tex = new THREE.DataTexture(data, nw, nw, THREE.RGBAFormat);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 8;
    tex.userData.owned = true;
    const rep = 1 / (nt * f.pitch);
    tex.repeat.set(rep, rep);
    tex.needsUpdate = true;
    return tex;
  };

  return { normal: makeTex(N8), info: makeTex(I8) };
}

export function createWovenDrape(opts: WovenDrapeOptions = {}): WovenDrapeHandle {
  const fabricName: WovenDrapeFabric = opts.fabric ?? "linen";
  const fab = DRAPE_FABRICS[fabricName];
  const W = Math.max(0.2, opts.width ?? 2.0);
  const H = Math.max(0.2, opts.height ?? 1.95);
  const NU = Math.max(12, Math.round(opts.nu ?? 96));
  const NV = Math.max(12, Math.round(opts.nv ?? 72));
  const M = Math.max(2, Math.round(opts.hemSegments ?? 6));
  const nw = Math.max(64, Math.min(1024, Math.round(opts.weaveResolution ?? 512)));
  const seed = opts.seed ?? (fabricName === "linen" ? 1201 : fabricName === "silk" ? 2202 : 3303);

  const weave = bakeWeaveTextures(fab, seed, nw);
  const backVec = opts.backDir
    ? Array.isArray(opts.backDir)
      ? new THREE.Vector3(opts.backDir[0], opts.backDir[1], opts.backDir[2])
      : (opts.backDir as THREE.Vector3).clone()
    : new THREE.Vector3(0.55, 0.3, -0.78);
  if (backVec.lengthSq() < 1e-12) backVec.set(0.55, 0.3, -0.78);
  backVec.normalize();

  const uniforms = {
    uWeave: { value: weave.info },
    uDye0: { value: new THREE.Color(fab.dye0) },
    uDye1: { value: new THREE.Color(fab.dye1) },
    uWearCol: { value: new THREE.Color(fab.wearCol) },
    uStitchCol: { value: new THREE.Color(fab.stCol) },
    uShot: { value: fab.shot },
    uVar: { value: fab.dvar },
    uWearK: { value: fab.wearK },
    uCrease: { value: fab.crease },
    uTrans: { value: fab.trans },
    uPitch: { value: fab.pitch },
    uFray: { value: fab.F },
    uH: { value: H },
    uW: { value: W },
    uSP: { value: fab.stP },
    uStW: { value: fab.stW },
    uHemY: { value: fab.rc > 0 && fab.hemH > 0 ? H - 0.03 : -1 },
    uSideIn: { value: 0.022 },
    uSeam: { value: fab.seam },
    uWeaveOn: { value: 1 },
    uBackDir: { value: backVec },
    uBackCol: { value: new THREE.Color(1, 0.72, 0.4) },
    uBack: { value: opts.backIntensity ?? 0.75 },
  };

  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: fab.rough,
    sheen: Math.max(0.0001, fab.sheen),
    sheenRoughness: fab.sheenR,
    sheenColor: new THREE.Color(fab.sheenC).multiplyScalar(0.62),
    normalMap: weave.normal,
    normalScale: new THREE.Vector2(fab.ns, fab.ns),
    side: THREE.DoubleSide,
    anisotropy: Math.max(0.0001, fab.aniso),
  });

  addMaterialHook(material, {
    id: `woven-drape-${fabricName}-${seed}`,
    key: "woven-drape-v1",
    uniforms,
    onBeforeCompile: (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nattribute float aWear;\nattribute float aAO;\nvarying float vWear;\nvarying float vAO;\nvarying vec2 vCl;",
        )
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWear = aWear; vAO = aAO; vCl = uv;");
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
uniform sampler2D uWeave;
uniform vec3 uDye0, uDye1, uWearCol, uStitchCol, uBackCol, uBackDir;
uniform float uShot, uVar, uWearK, uCrease, uTrans, uPitch, uFray, uH, uWeaveOn, uBack;
varying float vWear;
varying float vAO;
varying vec2 vCl;
${DRAPE_NOISE_GLSL}
${DRAPE_STITCH_GLSL}`,
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
vec4 wv = mix(vec4(0.55, 0.5, 0.0, 1.0), texture2D(uWeave, vNormalMapUv), uWeaveOn);
if (uFray > 0.0 && vCl.y > uH){
  float colIdx = floor(vCl.x / uPitch), wpos = fract(vCl.x / uPitch);
  if (vCl.y - uH > uFray * (0.3 + 0.7 * wdH21(vec2(colIdx, 3.7))) || abs(wpos - 0.5) > 0.36) discard;
}
vec3 st = wdStitchAt(vCl);
float blot = wdFbm(vCl * vec2(2.3, 1.9) + 1.7);
float strk = wdGn(vec2(vCl.x / uPitch * 0.5, vCl.y * 1.4));
vec3 dye = mix(uDye0, uDye1, wv.b * uShot);
dye *= 1.0 + uVar * ((blot - 0.5) * 0.62 + (strk - 0.5) * 0.22);
float tone = mix(0.86, 1.14, wv.g);
float cav = mix(0.5, 1.0, smoothstep(0.05, 0.85, wv.r));
float wear = clamp(vWear * (0.25 + wv.r) + (wdFbm(vCl * 5.0 + 3.1) - 0.5) * 0.3, 0.0, 1.0) * uWearK;
dye = mix(dye, uWearCol, wear * wv.r);
float thread = smoothstep(0.04, 0.30, st.x);
vec3 clothCol = dye * tone * mix(1.0, cav, uWeaveOn) * (1.0 - 0.32 * st.z);
diffuseColor.rgb *= mix(clothCol, uStitchCol * (0.55 + 0.45 * st.x), thread);`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor * mix(1.04, 0.90, wv.r) * (1.0 - 0.10 * thread), 0.05, 1.0);`,
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
if (uHemY > 0.0 || uSeam > 0.5 || uSideIn > 0.0){
  float e = uStW * 0.18;
  vec2 g = vec2(wdStitchAt(vCl + vec2(e, 0.0)).y - st.y, wdStitchAt(vCl + vec2(0.0, e)).y - st.y) / e;
  g *= 1.0 - smoothstep(uStW, uStW * 3.2, length(fwidth(vCl)));
  normal = normalize(normal - g.x * tbn[0] - g.y * tbn[1]);
}
float hC = wdFbm(vec2(vCl.x * 7.0, vCl.y * 2.6) + 11.0) * 0.8 + wdGn(vec2(vCl.x * 17.0, vCl.y * 4.5)) * 0.2;
vec2 dh = vec2(dFdx(hC), dFdy(hC)) * uCrease * 0.016;
vec3 sx = normalize(dFdx(-vViewPosition)), sy = normalize(dFdy(-vViewPosition));
vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
float fd = dot(sx, r1) * faceDirection;
vec3 vg = sign(fd) * (dh.x * r1 + dh.y * r2);
normal = normalize(abs(fd) * normal - vg);`,
        )
        .replace(
          "#include <aomap_fragment>",
          `#include <aomap_fragment>
reflectedLight.indirectDiffuse *= vAO;
reflectedLight.indirectSpecular *= mix(1.0, vAO, 0.85);`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
{
  vec3 Lb = normalize((viewMatrix * vec4(uBackDir, 0.0)).xyz);
  float tr = max(0.0, -dot(normal, Lb));
  float gap = mix(1.0, 0.42, smoothstep(0.25, 0.9, wv.r) * uWeaveOn);
  float thin = 0.72 + 0.56 * wdFbm(vCl * vec2(3.1, 2.4) + 5.0);
  vec3 tc = dye * vec3(1.7, 1.2, 0.85);
  totalEmissiveRadiance += uTrans * uBack * uBackCol * tc * pow(tr, 1.15) * gap * thin * (1.0 - 0.6 * st.x * thread);
}`,
        );
    },
  });

  const hasHem = fab.rc > 0 && fab.hemH > 0;
  const F = fab.F;
  const Hb = H + F;
  const dv = Hb / NV;
  const RR = hasHem ? Math.min(NV, Math.max(2, Math.round(fab.hemH / dv))) : 0;

  interface StripSpec {
    kind: "plain" | "left" | "right" | "bottom" | "ret";
    n1: number;
    n2: number;
    base: number;
  }
  const strips: StripSpec[] = [];
  let vertCount = 0;
  const addStrip = (kind: StripSpec["kind"], n1: number, n2: number) => {
    strips.push({ kind, n1, n2, base: vertCount });
    vertCount += n1 * n2;
  };
  addStrip("plain", NV + 1, NU + 1);
  addStrip("left", NV + 1, M + 1);
  addStrip("right", NV + 1, M + 1);
  if (hasHem) {
    addStrip("bottom", NU + 1, M + 1);
    addStrip("ret", NU + 1, RR + 1);
  }

  const pos = new Float32Array(vertCount * 3);
  const nrm = new Float32Array(vertCount * 3);
  const uv = new Float32Array(vertCount * 2);
  const wear = new Float32Array(vertCount);
  const ao = new Float32Array(vertCount).fill(1);
  const zf = new Float32Array((NU + 1) * (NV + 1));

  const ds = W / NU;
  const rc = fab.rc;
  const smooth = (a: number, b: number, x: number): number => {
    const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };

  for (const s of strips) {
    for (let k = 0; k < s.n1; k++) {
      for (let m = 0; m < s.n2; m++) {
        const i = s.base + k * s.n2 + m;
        let uCoord = 0;
        let vCoord = 0;
        let wBase = 0;
        if (s.kind === "plain") {
          uCoord = m * ds;
          vCoord = k * dv;
        } else if (s.kind === "left") {
          uCoord = -rc * ((m / M) * 0.94 * Math.PI);
          vCoord = k * dv;
          wBase = 0.4;
        } else if (s.kind === "right") {
          uCoord = W + rc * ((m / M) * 0.94 * Math.PI);
          vCoord = k * dv;
          wBase = 0.4;
        } else if (s.kind === "bottom") {
          uCoord = k * ds;
          vCoord = Hb + rc * ((m / M) * 0.94 * Math.PI);
          wBase = 0.45;
        } else {
          uCoord = k * ds;
          vCoord = Hb + rc * Math.PI + m * dv;
          wBase = 0.35;
        }
        uv[i * 2] = uCoord;
        uv[i * 2 + 1] = vCoord;
        wear[i] =
          wBase +
          0.35 * smooth(0.05, 0, uCoord) +
          0.35 * smooth(W - 0.05, W, uCoord) +
          (hasHem ? 0.4 * smooth(Hb - 0.07, Hb, vCoord) : 0);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const nrmAttr = new THREE.BufferAttribute(nrm, 3).setUsage(THREE.DynamicDrawUsage);
  const aoAttr = new THREE.BufferAttribute(ao, 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", posAttr);
  geo.setAttribute("normal", nrmAttr);
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setAttribute("aWear", new THREE.BufferAttribute(wear, 1));
  geo.setAttribute("aAO", aoAttr);

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = "WovenDrapeMesh";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  const useFringe = (opts.fringe ?? F > 0) && F > 0;
  let fringeMesh: THREE.LineSegments | null = null;
  let fringeGeo: THREE.BufferGeometry | null = null;
  let fringeMat: THREE.LineBasicMaterial | null = null;
  let fringeSeeds: Float32Array | null = null;
  const fringeCount = 320;
  const fringeSegs = 3;

  if (useFringe) {
    const r = createRng(seed + 3270);
    fringeSeeds = new Float32Array(fringeCount * 4);
    for (let i = 0; i < fringeCount; i++) {
      fringeSeeds[i * 4] = (i + r() * 0.8) / fringeCount;
      fringeSeeds[i * 4 + 1] = 0.014 + 0.028 * r();
      fringeSeeds[i * 4 + 2] = r() - 0.5;
      fringeSeeds[i * 4 + 3] = r() * 6.28;
    }
    fringeGeo = new THREE.BufferGeometry();
    fringeGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(fringeCount * fringeSegs * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage),
    );
    const cols = new Float32Array(fringeCount * fringeSegs * 2 * 3);
    const baseC = new THREE.Color(fab.dye0).multiplyScalar(0.7);
    for (let i = 0; i < fringeCount; i++) {
      for (let s = 0; s < fringeSegs; s++) {
        for (let e = 0; e < 2; e++) {
          const k = (i * fringeSegs + s) * 2 + e;
          const fade = 1 - 0.55 * ((s + e) / fringeSegs);
          const tint = 0.75 + (0.5 * ((i * 7919) % 13)) / 13;
          cols[k * 3] = baseC.r * fade * tint;
          cols[k * 3 + 1] = baseC.g * fade * tint;
          cols[k * 3 + 2] = baseC.b * fade * tint;
        }
      }
    }
    fringeGeo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    fringeMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 });
    fringeMesh = new THREE.LineSegments(fringeGeo, fringeMat);
    fringeMesh.name = "WovenDrapeFringe";
    fringeMesh.frustumCulled = false;
  }

  const group = new THREE.Group();
  group.name = "WovenDrape";
  group.add(mesh);
  if (fringeMesh) group.add(fringeMesh);
  shadowed(group);

  let idxBuilt = false;
  const buildIndex = (): void => {
    const idx: number[] = [];
    for (const s of strips) {
      const a0 = s.base;
      const b0 = s.base + 1;
      const c0 = s.base + s.n2;
      const ax = pos[b0 * 3]! - pos[a0 * 3]!;
      const ay = pos[b0 * 3 + 1]! - pos[a0 * 3 + 1]!;
      const az = pos[b0 * 3 + 2]! - pos[a0 * 3 + 2]!;
      const bx = pos[c0 * 3]! - pos[a0 * 3]!;
      const by = pos[c0 * 3 + 1]! - pos[a0 * 3 + 1]!;
      const bz = pos[c0 * 3 + 2]! - pos[a0 * 3 + 2]!;
      const cx = ay * bz - az * by;
      const cy = az * bx - ax * bz;
      const cz = ax * by - ay * bx;
      const flip = cx * nrm[a0 * 3]! + cy * nrm[a0 * 3 + 1]! + cz * nrm[a0 * 3 + 2]! < 0;
      for (let k = 0; k < s.n1 - 1; k++) {
        for (let m = 0; m < s.n2 - 1; m++) {
          const a = s.base + k * s.n2 + m;
          const b = a + 1;
          const c = a + s.n2;
          const d = c + 1;
          if (flip) idx.push(a, c, b, b, c, d);
          else idx.push(a, b, c, b, d, c);
        }
      }
    }
    geo.setIndex(idx);
    idxBuilt = true;
  };

  const xs = new Float32Array(NU + 1);
  const zs = new Float32Array(NU + 1);
  const al = new Float32Array(NU + 1);
  const topY = Hb;
  const defaultWind = opts.wind ?? 0.45;
  const defaultFull = opts.full ?? 1;
  const defaultBack = opts.backIntensity ?? 0.75;

  const update = (t: number, updateOpts: WovenDrapeUpdateOptions = {}): void => {
    const time = Number.isFinite(t) ? t : 0;
    const wind = updateOpts.wind ?? defaultWind;
    const full = THREE.MathUtils.clamp(updateOpts.full ?? defaultFull, 0, 1.5);
    if (updateOpts.back !== undefined) uniforms.uBack.value = updateOpts.back;
    else uniforms.uBack.value = defaultBack;

    const kWave = (2 * Math.PI) / fab.lam;
    const g = 0.55 + 0.45 * Math.sin(time * 0.37 + 0.9 * Math.sin(time * 0.11));
    const nu1 = NU + 1;
    const ww = wind * fab.wind;

    for (let j = 0; j <= NV; j++) {
      const v = j * dv;
      const vn = Math.min(1, v / H);
      const av = fab.amax * full * (0.55 + 0.45 * smooth(0, 0.3, vn));
      for (let i = 0; i <= NU; i++) {
        const s = i * ds;
        const th =
          kWave * s +
          fab.wp * Math.sin(0.43 * kWave * s + 1.7 + 0.8 * vn) +
          0.6 * Math.sin(0.19 * kWave * s + 4.0 * vn) +
          1.4 * vn +
          ww * 0.42 * vn * Math.sin(1.1 * time - 1.4 * s + 2 * vn);
        const env = 0.7 + 0.42 * Math.sin(0.37 * kWave * s + 2.1 + 1.7 * vn);
        const a =
          av * env * (Math.sin(th) + 0.16 * Math.sin(2 * th + 0.8)) +
          0.26 * av * Math.sin(2.7 * th + 3.0 * vn + 0.6) +
          0.12 * av * Math.sin(5.4 * th + 9.0 * vn + 1.3);
        al[i] = a > 1.45 ? 1.45 : a < -1.45 ? -1.45 : a;
      }

      let x = 0;
      let z = 0;
      let zm = 0;
      xs[0] = 0;
      zs[0] = 0;
      for (let i = 0; i < NU; i++) {
        const am = 0.5 * (al[i]! + al[i + 1]!);
        x += ds * Math.cos(am);
        z += ds * Math.sin(am);
        xs[i + 1] = x;
        zs[i + 1] = z;
        zm += z;
      }
      zm /= NU;
      const x0 = 0.5 * x;
      const vv = vn * vn;
      const v3 = vn * vn * vn;
      const swing = ww * 0.05 * Math.sin(0.55 * time + 0.4) * Math.pow(vn, 1.5) * (0.5 + g);

      for (let i = 0; i <= NU; i++) {
        const s = i * ds;
        const fz = zs[i]! - zm;
        const bulge = ww * (0.045 + 0.1 * g) * Math.sin((Math.PI * s) / W) * Math.pow(vn, 1.4);
        const rip = ww * 0.012 * Math.sin(6.5 * s - 2.4 * time + 2.1 * vn) * vv;
        const o = (j * nu1 + i) * 3;
        pos[o] = xs[i]! - x0;
        pos[o + 1] = topY - v + 0.42 * fz * v3;
        pos[o + 2] = fz + bulge + rip + swing;
        zf[j * nu1 + i] = fz;
      }
    }

    for (let j = 0; j <= NV; j++) {
      const j0 = Math.max(0, j - 1);
      const j1 = Math.min(NV, j + 1);
      const vn = Math.min(1, (j * dv) / H);
      for (let i = 0; i <= NU; i++) {
        const i0 = Math.max(0, i - 1);
        const i1 = Math.min(NU, i + 1);
        const a = (j * nu1 + i0) * 3;
        const b = (j * nu1 + i1) * 3;
        const c = (j0 * nu1 + i) * 3;
        const d = (j1 * nu1 + i) * 3;
        const ux = pos[b]! - pos[a]!;
        const uy = pos[b + 1]! - pos[a + 1]!;
        const uz = pos[b + 2]! - pos[a + 2]!;
        const vx = pos[d]! - pos[c]!;
        const vy = pos[d + 1]! - pos[c + 1]!;
        const vz = pos[d + 2]! - pos[c + 2]!;
        const nx = vy * uz - vz * uy;
        const ny = vz * ux - vx * uz;
        const nz = vx * uy - vy * ux;
        const l = Math.hypot(nx, ny, nz) || 1;
        const o = (j * nu1 + i) * 3;
        nrm[o] = nx / l;
        nrm[o + 1] = ny / l;
        nrm[o + 2] = nz / l;
        ao[j * nu1 + i] = 0.62 + 0.38 * smooth(-0.075, 0.035, zf[j * nu1 + i]!) * (1 - 0.15 * vn);
      }
    }

    const edge = (s: StripSpec, k: number, m: number, pi: number, oi: number, ni: number): void => {
      const phi = (m / M) * 0.94 * Math.PI;
      const sn = Math.sin(phi);
      const cs = Math.cos(phi);
      let ox = pos[pi * 3]! - pos[oi * 3]!;
      let oy = pos[pi * 3 + 1]! - pos[oi * 3 + 1]!;
      let oz = pos[pi * 3 + 2]! - pos[oi * 3 + 2]!;
      const ol = Math.hypot(ox, oy, oz) || 1;
      ox /= ol;
      oy /= ol;
      oz /= ol;
      const nx = nrm[ni * 3]!;
      const ny = nrm[ni * 3 + 1]!;
      const nz = nrm[ni * 3 + 2]!;
      const i = (s.base + k * s.n2 + m) * 3;
      const r = rc * sn;
      const dn = rc * (1 - cs);
      pos[i] = pos[pi * 3]! + ox * r - nx * dn;
      pos[i + 1] = pos[pi * 3 + 1]! + oy * r - ny * dn;
      pos[i + 2] = pos[pi * 3 + 2]! + oz * r - nz * dn;
      nrm[i] = nx * cs + ox * sn;
      nrm[i + 1] = ny * cs + oy * sn;
      nrm[i + 2] = nz * cs + oz * sn;
    };

    for (const s of strips) {
      if (s.kind === "left") {
        for (let k = 0; k <= NV; k++) for (let m = 0; m <= M; m++) edge(s, k, m, k * nu1, k * nu1 + 1, k * nu1);
      } else if (s.kind === "right") {
        for (let k = 0; k <= NV; k++) {
          for (let m = 0; m <= M; m++) edge(s, k, m, k * nu1 + NU, k * nu1 + NU - 1, k * nu1 + NU);
        }
      } else if (s.kind === "bottom") {
        for (let k = 0; k <= NU; k++) {
          for (let m = 0; m <= M; m++) edge(s, k, m, NV * nu1 + k, (NV - 1) * nu1 + k, NV * nu1 + k);
        }
      } else if (s.kind === "ret") {
        const off = 2 * rc + 0.0002;
        for (let k = 0; k <= NU; k++) {
          for (let m = 0; m <= RR; m++) {
            const src = (NV - m) * nu1 + k;
            const i = (s.base + k * s.n2 + m) * 3;
            pos[i] = pos[src * 3]! - nrm[src * 3]! * off;
            pos[i + 1] = pos[src * 3 + 1]! - nrm[src * 3 + 1]! * off;
            pos[i + 2] = pos[src * 3 + 2]! - nrm[src * 3 + 2]! * off;
            nrm[i] = -nrm[src * 3]!;
            nrm[i + 1] = -nrm[src * 3 + 1]!;
            nrm[i + 2] = -nrm[src * 3 + 2]!;
          }
        }
      }
    }

    for (const s of strips) {
      if (s.kind === "plain") continue;
      for (let kk = 0; kk < s.n1; kk++) {
        for (let m = 0; m < s.n2; m++) {
          const src = s.kind === "left" ? kk * nu1 : s.kind === "right" ? kk * nu1 + NU : NV * nu1 + kk;
          ao[s.base + kk * s.n2 + m] = s.kind === "ret" ? 0.55 * ao[src]! : ao[src]!;
        }
      }
    }

    posAttr.needsUpdate = true;
    nrmAttr.needsUpdate = true;
    aoAttr.needsUpdate = true;
    if (!idxBuilt) buildIndex();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    if (fringeGeo && fringeSeeds) {
      const fPosAttr = fringeGeo.getAttribute("position") as THREE.BufferAttribute;
      const arr = fPosAttr.array as Float32Array;
      for (let i = 0; i < fringeCount; i++) {
        const uVal = fringeSeeds[i * 4]! * NU;
        const i0 = Math.min(NU - 1, Math.floor(uVal));
        const fr = uVal - i0;
        const A = (NV * nu1 + i0) * 3;
        const B = A + 3;
        const C = ((NV - 2) * nu1 + i0) * 3;
        let px = pos[A]! + (pos[B]! - pos[A]!) * fr;
        let py = pos[A + 1]! + (pos[B + 1]! - pos[A + 1]!) * fr;
        let pz = pos[A + 2]! + (pos[B + 2]! - pos[A + 2]!) * fr;
        let dx = pos[A]! - pos[C]!;
        let dy = pos[A + 1]! - pos[C + 1]!;
        let dz = pos[A + 2]! - pos[C + 2]!;
        const dl = Math.hypot(dx, dy, dz) || 1;
        dx /= dl;
        dy /= dl;
        dz /= dl;
        const L = fringeSeeds[i * 4 + 1]! / fringeSegs;
        const ph = fringeSeeds[i * 4 + 3]!;
        const ws = wind * 0.006 * Math.sin(time * 2.0 + ph);
        for (let s = 0; s < fringeSegs; s++) {
          const o = (i * fringeSegs + s) * 6;
          arr[o] = px;
          arr[o + 1] = py;
          arr[o + 2] = pz;
          const kx = (fringeSeeds[i * 4 + 2]! * 0.012 * (s + 1)) / fringeSegs;
          dx += kx * 0.5 + ws;
          dz += ws * 0.7 + 0.03;
          dy -= 0.05;
          const l2 = Math.hypot(dx, dy, dz) || 1;
          dx /= l2;
          dy /= l2;
          dz /= l2;
          px += dx * L;
          py += dy * L;
          pz += dz * L;
          arr[o + 3] = px;
          arr[o + 4] = py;
          arr[o + 5] = pz;
        }
      }
      fPosAttr.needsUpdate = true;
    }
  };

  update(0);

  return {
    group,
    mesh,
    fringe: fringeMesh,
    material,
    update,
    dispose: () => {
      geo.dispose();
      material.dispose();
      weave.normal.dispose();
      weave.info.dispose();
      fringeGeo?.dispose();
      fringeMat?.dispose();
    },
  };
}
