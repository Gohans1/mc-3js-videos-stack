import * as THREE from "three";
import { type CanvasDraw, createCanvasTexture } from "film-stage/canvas";
import { pbrConcrete, pbrFabric, pbrMetal, pbrPaintedMetal, pbrPlastic } from "./materials";
import { shadowed } from "./shared";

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
  return { mesh, draw };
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
    const folds = 0.022 * Math.sin(angle * 15 + past * 4) * Math.min(1, past / 0.15);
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
  return { mesh, setLift };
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
  return { group, draw };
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
        { pxPerM: opts.pxPerM ?? 500 },
      );
  const map = opts.map ?? ownedTex!;
  const fabricBase = pbrFabric({
    repeat: [3, 2],
    roughness: 0.85,
    sheen: 0.78,
    sheenRoughness: 0.65,
    side: THREE.DoubleSide,
  });

  const geo = new THREE.PlaneGeometry(width, height, segX, segY).translate(width * 0.5, 0, 0);
  const rest = Float32Array.from(geo.getAttribute("position").array);
  const mat = new THREE.MeshPhysicalMaterial({
    map,
    bumpMap: fabricBase.bumpMap,
    bumpScale: fabricBase.bumpScale,
    roughnessMap: fabricBase.roughnessMap,
    roughness: 1.0,
    sheen: 0.78,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color("#cfd4dc"),
    side: THREE.DoubleSide,
  });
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
      fabricBase.dispose();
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
  });
  const poleMat = pbrMetal({
    color: opts.poleColor ?? "#c2c7cd",
    roughness: 0.28,
    metalness: 0.9,
    repeat: [1, 6],
  });
  const finialMat = pbrMetal({
    color: opts.finialColor ?? "#c29b52",
    roughness: 0.22,
    metalness: 0.94,
  });
  const collarMat = pbrMetal({
    color: "#52575e",
    roughness: 0.34,
    metalness: 0.88,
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
        { pxPerM: 320 },
      );

  const group = new THREE.Group();
  group.name = "VerticalBanner";

  const poleMat = pbrMetal({
    color: "#b6bcc2",
    roughness: 0.3,
    metalness: 0.88,
    repeat: [1, 4],
  });
  const baseMat = pbrConcrete({
    color: "#5c5d58",
    roughness: 0.88,
    repeat: [2, 1],
  });
  const capMat = pbrPaintedMetal({
    color: "#32353a",
    roughness: 0.44,
    metalness: 0.25,
  });
  const fabricBase = pbrFabric({
    repeat: [2, 5],
    roughness: 0.86,
    sheen: 0.72,
    side: THREE.DoubleSide,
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
    bumpMap: fabricBase.bumpMap,
    bumpScale: fabricBase.bumpScale,
    roughnessMap: fabricBase.roughnessMap,
    roughness: 1.0,
    sheen: 0.72,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color("#c8cdd6"),
    side: THREE.DoubleSide,
  });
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
      fabricBase.dispose();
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
