import * as THREE from "three";
import { createCanvasTexture } from "film-stage/canvas";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { borrowPbrDetailMaps, pbrFabric, pbrMetal, pbrPaintedMetal, pbrPlastic, pbrRubber, pbrWood } from "./materials";
import { createRng, shadowed } from "./shared";

export interface BraidedCordOptions {
  radius?: number;
  colorA?: string;
  colorB?: string;
  segments?: number;
  tubularSegments?: number;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
}

export function createBraidedCord(
  points: readonly THREE.Vector3[],
  opts: BraidedCordOptions = {},
): THREE.Mesh {
  if (points.length < 2) {
    throw new Error("createBraidedCord requires at least 2 points");
  }
  const radius = opts.radius ?? 0.0035;
  const colorA = opts.colorA ?? "#86c84a";
  const colorB = opts.colorB ?? "#5a9a2c";
  const radialSegments = Math.max(4, Math.round(opts.segments ?? 8));
  const curve = new THREE.CatmullRomCurve3(points.map((p) => p.clone()));
  const tubularSegments = Math.max(8, Math.round(opts.tubularSegments ?? Math.min(240, Math.max(32, curve.getLength() * 120))));
  const repeatU = Math.max(1, curve.getLength() / 0.012);

  const map = createCanvasTexture(
    0.04,
    0.16,
    (ctx, w, h) => {
      const cellsX = 16;
      const cellsY = 64;
      const cw = w / cellsX;
      const ch = h / cellsY;
      for (let i = 0; i < cellsX; i++) {
        for (let j = 0; j < cellsY; j++) {
          const isA = (i + j) % 8 < 4;
          ctx.fillStyle = isA ? colorA : colorB;
          ctx.fillRect(i * cw, j * ch, cw + 0.5, ch + 0.5);
          if ((i + j) % 4 === 0) {
            ctx.fillStyle = "rgba(32,34,30,0.22)";
            ctx.fillRect(i * cw, j * ch, cw + 0.5, ch * 0.28);
          }
        }
      }
    },
    {
      pxPerM: 400,
      repeat: [repeatU, 1],
    },
  );
  map.userData.owned = true;

  const fabricBase = pbrFabric({
    repeat: [Math.max(1, Math.round(repeatU)), 2],
    roughness: 0.85,
    sheen: 0.65,
  });
  const geo = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
  const mat = new THREE.MeshPhysicalMaterial({
    map,
    sheen: 0.65,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(colorA),
    ...(opts.emissive !== undefined
      ? {
          emissive: opts.emissive,
          emissiveIntensity: opts.emissiveIntensity ?? 0.12,
        }
      : {}),
  });
  borrowPbrDetailMaps(mat, fabricBase, { roughnessMap: true });
  fabricBase.dispose();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "BraidedCord";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export interface PowerCordOptions {
  radius?: number;
  color?: THREE.ColorRepresentation;
  segments?: number;
  tubularSegments?: number;
  roughness?: number;
}

export function createPowerCord(
  points: readonly THREE.Vector3[],
  opts: PowerCordOptions = {},
): THREE.Mesh {
  if (points.length < 2) {
    throw new Error("createPowerCord requires at least 2 points");
  }
  const radius = opts.radius ?? 0.0045;
  const radialSegments = Math.max(4, Math.round(opts.segments ?? 6));
  const curve = new THREE.CatmullRomCurve3(points.map((p) => p.clone()));
  const tubularSegments = Math.max(8, Math.round(opts.tubularSegments ?? 64));

  const mat = pbrRubber({
    color: opts.color ?? "#2a2b2e",
    roughness: opts.roughness ?? 0.58,
    repeat: [Math.max(4, Math.round(curve.getLength() * 12)), 1],
  });
  const mesh = new THREE.Mesh(
    new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false),
    mat,
  );
  mesh.name = "PowerCord";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export interface ShovelOptions {
  length?: number;
  bladeWidth?: number;
  bladeLength?: number;
  shaftColor?: THREE.ColorRepresentation;
  metalColor?: THREE.ColorRepresentation;
  gripColor?: THREE.ColorRepresentation;
}

export interface ShovelHandle {
  group: THREE.Group;
  align: (
    bladeWorld: THREE.Vector3,
    gripWorld: THREE.Vector3,
  ) => { low: THREE.Vector3; high: THREE.Vector3 };
}

export function createShovel(opts: ShovelOptions = {}): ShovelHandle {
  const length = opts.length ?? 1.12;
  const bladeWidth = opts.bladeWidth ?? 0.23;
  const bladeLength = opts.bladeLength ?? 0.28;

  const group = new THREE.Group();
  group.name = "Shovel";

  const woodMat = pbrWood({
    color: opts.shaftColor ?? "#865d3b",
    roughness: 0.62,
    repeat: [1, 4],
  });
  const steelMat = pbrMetal({
    color: opts.metalColor ?? "#767c84",
    roughness: 0.36,
    metalness: 0.86,
    repeat: [2, 2],
  });
  const gripMat = pbrRubber({
    color: opts.gripColor ?? "#2c2e33",
    roughness: 0.74,
    repeat: [2, 2],
  });

  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(bladeWidth, bladeLength, 0.005),
    steelMat,
  );
  blade.position.set(0, bladeLength * 0.5, 0);

  const tread = new THREE.Mesh(
    new THREE.BoxGeometry(bladeWidth, 0.012, 0.018),
    steelMat,
  );
  tread.position.set(0, bladeLength - 0.006, 0.006);

  const rib = new THREE.Mesh(
    new THREE.CylinderGeometry(0.009, 0.005, bladeLength * 0.65, 8),
    steelMat,
  );
  rib.position.set(0, bladeLength * 0.66, 0.003);

  const neckLen = 0.1;
  const neck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.019, 0.022, neckLen, 12),
    steelMat,
  );
  neck.position.set(0, bladeLength + neckLen * 0.3, 0);

  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.021, 0.021, 0.022, 12),
    steelMat,
  );
  collar.position.set(0, bladeLength + neckLen * 0.65, 0);

  const gripHeight = 0.11;
  const shaftStart = bladeLength + neckLen * 0.5;
  const shaftEnd = Math.max(shaftStart + 0.2, length - gripHeight);
  const shaftLen = shaftEnd - shaftStart;
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.017, 0.018, shaftLen, 14),
    woodMat,
  );
  shaft.position.set(0, shaftStart + shaftLen * 0.5, 0);

  const dGrip = new THREE.Group();
  dGrip.position.set(0, shaftEnd, 0);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.03, 12), gripMat);
  stem.position.y = 0.015;
  const bar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.013, 0.013, 0.11, 12).rotateZ(Math.PI * 0.5),
    gripMat,
  );
  bar.position.y = gripHeight - 0.015;
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.014, gripHeight - 0.02, 0.024), gripMat);
    arm.position.set(sx * 0.048, gripHeight * 0.5, 0);
    dGrip.add(arm);
  }
  dGrip.add(stem, bar);

  group.add(blade, tread, rib, neck, collar, shaft, dGrip);
  shadowed(group);

  const highLocalY = shaftEnd + gripHeight * 0.72;
  const lowLocalY = shaftStart + shaftLen * 0.28;
  const localAxis = new THREE.Vector3(0, 1, 0);
  const highLocal = new THREE.Vector3(0, highLocalY, 0);
  const lowLocal = new THREE.Vector3(0, lowLocalY, 0);

  const align = (
    bladeWorld: THREE.Vector3,
    gripWorld: THREE.Vector3,
  ): { low: THREE.Vector3; high: THREE.Vector3 } => {
    const bladeLocal = bladeWorld.clone();
    const gripLocal = gripWorld.clone();
    if (group.parent) {
      group.parent.updateMatrixWorld(true);
      group.parent.worldToLocal(bladeLocal);
      group.parent.worldToLocal(gripLocal);
    }
    const axis = gripLocal.clone().sub(bladeLocal);
    if (axis.lengthSq() < 1e-8) {
      axis.set(0, 1, 0);
    } else {
      axis.normalize();
    }
    group.quaternion.setFromUnitVectors(localAxis, axis);
    const highOffset = highLocal.clone().applyQuaternion(group.quaternion);
    group.position.copy(gripLocal).sub(highOffset);
    group.updateMatrixWorld(true);
    return {
      low: lowLocal.clone().applyMatrix4(group.matrixWorld),
      high: highLocal.clone().applyMatrix4(group.matrixWorld),
    };
  };

  return { group, align };
}

export interface ThreadedFastenersOptions {
  count?: number;
  radius?: number;
  height?: number;
  cutawayAngle?: number;
  seed?: number;
  envMap?: THREE.Texture | null;
  scale?: number;
}

export interface ThreadedFastenersHandle {
  group: THREE.Group;
  dispose: () => void;
}

function normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  raw.dispose();
  for (const key of Object.keys(g.attributes)) {
    if (key !== "position" && key !== "normal" && key !== "uv") {
      g.deleteAttribute(key);
    }
  }
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  return g;
}

function hexShape(r: number, holeRadius = 0): THREE.Shape {
  const s = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    if (i === 0) s.moveTo(r * Math.cos(a), r * Math.sin(a));
    else s.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  s.closePath();
  if (holeRadius > 0) {
    s.holes.push(new THREE.Path().absarc(0, 0, holeRadius, 0, Math.PI * 2, true));
  }
  return s;
}

function ringShape(r: number, hole: THREE.Path): THREE.Shape {
  const s = new THREE.Shape().absarc(0, 0, r, 0, Math.PI * 2, false);
  s.holes.push(hole);
  return s;
}

function flatExtrude(shape: THREE.Shape, depth: number, bevel: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
    curveSegments: 18,
  });
  g.rotateX(-Math.PI * 0.5);
  return normalizeForMerge(g);
}

function threadedShaft(top: number, bottom: number): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, bottom)];
  for (let y = bottom, i = 0; y < top; y += 0.001, i++) {
    pts.push(new THREE.Vector2(i % 2 ? 0.0036 : 0.0041, y));
  }
  pts.push(new THREE.Vector2(0.0041, top));
  return normalizeForMerge(new THREE.LatheGeometry(pts, 12));
}

export function createThreadedFasteners(
  opts: ThreadedFastenersOptions = {},
): ThreadedFastenersHandle {
  const total = Math.max(0, Math.round(opts.count ?? 300));
  const radius = opts.radius ?? 0.13;
  const height = opts.height ?? 0.18;
  const scale = opts.scale ?? 1;
  const seed = opts.seed ?? 7;
  const rng = createRng(seed);

  const csParts = [
    flatExtrude(ringShape(0.0078, hexShape(0.0034)), 0.0015, 0.0003),
    normalizeForMerge(new THREE.CylinderGeometry(0.0078, 0.0041, 0.004, 18, 1, true).translate(0, -0.002, 0)),
    normalizeForMerge(new THREE.CylinderGeometry(0.0035, 0.0035, 0.002, 6).translate(0, 0.0005, 0)),
    threadedShaft(-0.004, -0.04),
  ];
  const countersunkGeo = mergeGeometries(csParts)!;
  for (const g of csParts) g.dispose();

  const capParts = [
    flatExtrude(ringShape(0.0066, hexShape(0.0034)), 0.006, 0.0006),
    normalizeForMerge(new THREE.CylinderGeometry(0.0035, 0.0035, 0.002, 6).translate(0, 0.0025, 0)),
    threadedShaft(0, -0.036),
  ];
  const capGeo = mergeGeometries(capParts)!;
  for (const g of capParts) g.dispose();

  const nutGeo = flatExtrude(hexShape(0.0078, 0.0036), 0.0062, 0.0008);
  const washerGeo = flatExtrude(
    ringShape(0.0088, new THREE.Path().absarc(0, 0, 0.0042, 0, Math.PI * 2, true)),
    0.0012,
    0.0003,
  );

  const makeSteelMat = (color: string) => {
    const mat = pbrMetal({
      color,
      metalness: 0.96,
      roughness: 0.22,
      repeat: [2, 2],
      seed,
    });
    mat.envMap = opts.envMap ?? null;
    mat.envMapIntensity = 0.72;
    return mat;
  };

  const boltMat = makeSteelMat("#c9ced5");
  const nutMat = makeSteelMat("#bfc4cb");
  const washerMat = makeSteelMat("#9fb0c8");

  const boltCount = Math.round(total * 0.44);
  const csCount = Math.round(boltCount * 0.65);
  const capCount = Math.max(0, boltCount - csCount);
  const nutCount = Math.round(total * 0.34);
  const washerCount = Math.max(0, total - csCount - capCount - nutCount);

  const group = new THREE.Group();
  group.name = "ThreadedFasteners";

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const tilt = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(scale, scale, scale);
  const xAxis = new THREE.Vector3(1, 0, 0);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const faceOut = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI * 0.5);
  const zinc = new THREE.Color("#4f7fd0");
  const bronze = new THREE.Color("#5e4234");

  const meshes: THREE.InstancedMesh[] = [];

  const pack = (
    kind: "bolts" | "nuts" | "washers",
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    n: number,
    capped: boolean,
  ) => {
    if (n <= 0) return;
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const isBolt = kind === "bolts";
    const edge = 0.011 * scale;
    const rise = (isBolt ? 0.022 : 0.011) * scale;
    const spanY = Math.max(1e-3, height - rise * 2);

    for (let i = 0; i < n; i++) {
      const y = rise + rng() * spanY;
      let deep = 0;
      if (opts.cutawayAngle === undefined) {
        const a = rng() * Math.PI * 2;
        const rr = Math.sqrt(rng()) * Math.max(1e-3, radius - edge);
        pos.set(rr * Math.cos(a), y, rr * Math.sin(a));
        q.setFromEuler(euler.set(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2));
      } else {
        const a = (rng() * 2 - 1) * opts.cutawayAngle;
        deep = rng();
        const rr = Math.max(1e-3, radius - edge - deep * Math.min(0.05, radius * 0.45));
        pos.set(rr * Math.cos(a), y, rr * Math.sin(a));
        const across = isBolt && !(capped && rng() < 0.4);
        if (across) {
          q.setFromAxisAngle(xAxis, Math.PI * 0.5 + (rng() - 0.5) * 0.7 + (rng() < 0.5 ? Math.PI : 0));
        } else {
          q.setFromAxisAngle(xAxis, rng() * Math.PI * 2).multiply(faceOut);
        }
        const tiltAmt = across ? 0.5 : 0.8;
        q.premultiply(tilt.setFromEuler(euler.set(0, (rng() - 0.5) * tiltAmt, (rng() - 0.5) * tiltAmt)));
        if (across) q.premultiply(tilt.setFromAxisAngle(yAxis, -a));
      }

      mesh.setMatrixAt(i, m4.compose(pos, q, one));
      const pick = rng();
      const c =
        kind === "washers" && pick < 0.25
          ? zinc.clone()
          : kind === "washers" && pick < 0.45
            ? bronze.clone()
            : new THREE.Color().setScalar(0.55 + rng() ** 1.5 * 0.45);
      mesh.setColorAt(i, c.multiplyScalar(1 - 0.9 * deep ** 0.6));
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    meshes.push(mesh);
    group.add(mesh);
  };

  pack("bolts", countersunkGeo, boltMat, csCount, false);
  pack("bolts", capGeo, boltMat, capCount, true);
  pack("nuts", nutGeo, nutMat, nutCount, false);
  pack("washers", washerGeo, washerMat, washerCount, false);

  return {
    group,
    dispose: () => {
      countersunkGeo.dispose();
      capGeo.dispose();
      nutGeo.dispose();
      washerGeo.dispose();
      boltMat.dispose();
      nutMat.dispose();
      washerMat.dispose();
      for (const m of meshes) m.dispose();
    },
  };
}

export function createMetalHeapEnv(renderer: THREE.WebGLRenderer): {
  texture: THREE.Texture;
  dispose: () => void;
} {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#0a0b0d");
  const floorGeo = new THREE.CircleGeometry(6, 32);
  const floorMat = new THREE.MeshBasicMaterial({ color: "#1b1b1e", side: THREE.DoubleSide });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI * 0.5;
  floor.position.y = -1.2;
  scene.add(floor);

  const panelGeo = new THREE.PlaneGeometry(1.3, 2.2);
  const panelMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.2, 2.15, 2.05),
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const y = [-0.8, 0.4, 1.6][i % 3]!;
    const panel = new THREE.Mesh(panelGeo, panelMat);
    panel.position.set(4 * Math.cos(a), y, 4 * Math.sin(a));
    panel.lookAt(0, 0, 0);
    scene.add(panel);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0.02);
  pmrem.dispose();
  floorGeo.dispose();
  floorMat.dispose();
  panelGeo.dispose();
  panelMat.dispose();

  return {
    texture: rt.texture,
    dispose: () => rt.dispose(),
  };
}

export interface DialTimerOptions {
  width?: number;
  height?: number;
  depth?: number;
  bodyColor?: THREE.ColorRepresentation;
}

export interface DialTimerHandle {
  group: THREE.Group;
  setHour: (hour: number) => void;
  dispose: () => void;
}

export function createDialTimer(opts: DialTimerOptions = {}): DialTimerHandle {
  const width = opts.width ?? 0.125;
  const height = opts.height ?? 0.125;
  const depth = opts.depth ?? 0.04;
  const scale = Math.min(width, height) / 0.125;

  const group = new THREE.Group();
  group.name = "DialTimer";

  const bodyGroup = new THREE.Group();
  bodyGroup.position.y = height * 0.5;
  group.add(bodyGroup);

  const plasticMat = pbrPlastic({
    color: opts.bodyColor ?? "#cfccc4",
    roughness: 0.44,
    repeat: [2, 2],
  });
  const shellGeo = new RoundedBoxGeometry(width, height, depth, 4, 0.01 * scale);
  const shell = new THREE.Mesh(shellGeo, plasticMat);
  shell.position.z = depth * 0.5;

  const faceGeo = new RoundedBoxGeometry(width * 0.9, height * 0.9, 0.01 * scale, 3, 0.006 * scale);
  const face = new THREE.Mesh(faceGeo, plasticMat);
  face.position.z = depth + 0.002 * scale;
  bodyGroup.add(shell, face);

  const faceZ = depth + 0.007 * scale;
  const pinsR = 0.0405 * scale;
  const ringInner = 0.0222 * scale;
  const ringOuter = 0.0375 * scale;
  const ringDepth = 0.016 * scale;

  const dialTex = createCanvasTexture(
    0.25,
    0.25,
    (ctx, w, h) => {
      ctx.fillStyle = "#d5d2ca";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#8e9399";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, w * 0.5 - 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#343940";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `600 ${Math.round(w * 0.05)}px sans-serif`;
      for (let hr = 1; hr <= 24; hr++) {
        const a = (-hr / 24) * Math.PI * 2;
        ctx.save();
        ctx.translate(w * 0.5 + Math.sin(a) * (w * 0.5 - 24), h * 0.5 - Math.cos(a) * (h * 0.5 - 24));
        ctx.rotate(a);
        ctx.fillText(String(hr), 0, 0);
        ctx.restore();
        for (let q = 0; q < 4; q++) {
          const b = a - (q / 4) * (Math.PI / 12);
          ctx.save();
          ctx.translate(w * 0.5 + Math.sin(b) * (w * 0.5 - 10), h * 0.5 - Math.cos(b) * (h * 0.5 - 10));
          ctx.rotate(b);
          ctx.fillStyle = q ? "#70767d" : "#343940";
          ctx.fillRect(-1, -4, 2, q ? 5 : 9);
          ctx.restore();
        }
        ctx.fillStyle = "#343940";
      }
    },
    { pxPerM: 1024 },
  );

  const spin = new THREE.Group();
  spin.position.z = faceZ;
  bodyGroup.add(spin);

  const bedGeo = new THREE.RingGeometry(ringOuter - 0.002 * scale, pinsR + 0.004 * scale, 72);
  const bedMat = pbrPlastic({ color: "#9ea4ab", roughness: 0.55 });
  const bed = new THREE.Mesh(bedGeo, bedMat);
  bed.position.z = 0.0004;

  const pinGeo = new THREE.BoxGeometry(0.0013 * scale, 0.0062 * scale, 0.003 * scale);
  const pinMat = pbrMetal({ color: "#bcc2ca", roughness: 0.26, metalness: 0.9 });
  const pins = new THREE.InstancedMesh(pinGeo, pinMat, 96);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    m4.makeRotationZ(-a).setPosition(Math.sin(a) * pinsR, Math.cos(a) * pinsR, 0.0018);
    pins.setMatrixAt(i, m4);
  }
  pins.instanceMatrix.needsUpdate = true;

  const sideGeo = new THREE.CylinderGeometry(ringOuter, ringOuter, ringDepth, 64, 1, true);
  const sideMat = pbrPlastic({ color: "#c2beb6", roughness: 0.46 });
  const side = new THREE.Mesh(sideGeo, sideMat);
  side.rotation.x = Math.PI * 0.5;
  side.position.z = ringDepth * 0.5;

  const frontGeo = new THREE.RingGeometry(ringInner, ringOuter, 72, 1);
  const frontMat = new THREE.MeshStandardMaterial({
    map: dialTex,
    bumpMap: plasticMat.bumpMap,
    bumpScale: plasticMat.bumpScale * 0.5,
    roughness: 0.48,
  });
  const front = new THREE.Mesh(frontGeo, frontMat);
  front.position.z = ringDepth;

  const wallGeo = new THREE.CylinderGeometry(ringInner, ringInner, ringDepth, 48, 1, true);
  const wallMat = pbrPlastic({ color: "#6c7076", roughness: 0.65, side: THREE.BackSide });
  const wall = new THREE.Mesh(wallGeo, wallMat);
  wall.rotation.x = Math.PI * 0.5;
  wall.position.z = ringDepth * 0.5;

  const floorGeo = new THREE.CircleGeometry(ringInner, 36);
  const floorMat = pbrRubber({ color: "#292a2e", roughness: 0.85 });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.position.z = 0.0003;

  spin.add(bed, pins, side, front, wall, floor);

  const topZ = faceZ + ringDepth;
  const lipGeo = new THREE.RingGeometry(ringInner - 0.0004, 0.0262 * scale, 64);
  const lip = new THREE.Mesh(lipGeo, plasticMat);
  lip.position.z = topZ + 0.0004;

  const lipEdgeGeo = new THREE.TorusGeometry(ringInner, 0.0011 * scale, 8, 64);
  const lipEdge = new THREE.Mesh(lipEdgeGeo, plasticMat);
  lipEdge.position.z = topZ + 0.0002;

  const arrowGeo = new THREE.ConeGeometry(0.0026 * scale, 0.0042 * scale, 3);
  const arrowMat = pbrPaintedMetal({ color: "#c84422", roughness: 0.36 });
  const arrow = new THREE.Mesh(arrowGeo, arrowMat);
  arrow.scale.z = 0.4;
  arrow.position.set(0, 0.0242 * scale, topZ + 0.0007);

  const plugGeo = new RoundedBoxGeometry(0.012 * scale, 0.062 * scale, 0.016 * scale, 3, 0.004 * scale);
  const plugMat = pbrRubber({ color: "#2b2d30", roughness: 0.62 });
  const plug = new THREE.Mesh(plugGeo, plugMat);
  plug.position.set(0, -0.011 * scale, topZ + 0.005 * scale);

  const slotGeo = new THREE.BoxGeometry(0.0025 * scale, 0.0075 * scale, 0.002 * scale);
  const contactMat = pbrMetal({ color: "#c29b52", roughness: 0.24, metalness: 0.92 });
  const slotA = new THREE.Mesh(slotGeo, contactMat);
  slotA.position.set(-0.0026 * scale, -0.011 * scale, topZ + 0.0128 * scale);
  const slotB = new THREE.Mesh(slotGeo, contactMat);
  slotB.position.set(0.0026 * scale, -0.011 * scale, topZ + 0.0128 * scale);

  bodyGroup.add(lip, lipEdge, arrow, plug, slotA, slotB);
  shadowed(group);

  const setHour = (hour: number) => {
    spin.rotation.z = (-hour / 24) * Math.PI * 2;
  };
  setHour(0);

  return {
    group,
    setHour,
    dispose: () => {
      dialTex.dispose();
      shellGeo.dispose();
      faceGeo.dispose();
      bedGeo.dispose();
      pinGeo.dispose();
      sideGeo.dispose();
      frontGeo.dispose();
      wallGeo.dispose();
      floorGeo.dispose();
      lipGeo.dispose();
      lipEdgeGeo.dispose();
      arrowGeo.dispose();
      plugGeo.dispose();
      slotGeo.dispose();
      plasticMat.dispose();
      bedMat.dispose();
      pinMat.dispose();
      sideMat.dispose();
      frontMat.dispose();
      wallMat.dispose();
      floorMat.dispose();
      arrowMat.dispose();
      plugMat.dispose();
      contactMat.dispose();
      pins.dispose();
    },
  };
}

export interface CookwareOptions {
  radius?: number;
  height?: number;
  cutawayRad?: number;
  lid?: boolean;
  valves?: boolean;
}

export interface CookwareHandle {
  group: THREE.Group;
  lidYAt: (r: number) => number;
}

export function createCookware(opts: CookwareOptions = {}): CookwareHandle {
  const R = opts.radius ?? 0.14;
  const totalHeight = opts.height ?? 0.3;
  const heightScale = totalHeight / 0.3;
  const cutawayRad = THREE.MathUtils.clamp(opts.cutawayRad ?? 0, 0, Math.PI * 1.8);
  const showLid = opts.lid ?? true;
  const showValves = opts.valves ?? true;

  const phi = Math.PI * 2 - cutawayRad;
  const from = cutawayRad * 0.5;

  const bodyMat = pbrMetal({
    color: "#cfd4da",
    metalness: 0.92,
    roughness: 0.24,
    repeat: [4, 2],
  });
  const innerMat = pbrMetal({
    color: "#aeb3b9",
    metalness: 0.88,
    roughness: 0.38,
    repeat: [4, 2],
    side: THREE.DoubleSide,
  });
  const bakeliteMat = pbrPlastic({
    color: "#2a2c30",
    roughness: 0.44,
    repeat: [2, 2],
  });

  const group = new THREE.Group();
  group.name = "Cookware";

  const lathe = (pts: readonly [number, number][], mat: THREE.Material, phiLen = phi, start = from) => {
    const m = new THREE.Mesh(
      new THREE.LatheGeometry(
        pts.map(([r, y]) => new THREE.Vector2(r, y * heightScale)),
        64,
        start,
        phiLen,
      ),
      mat,
    );
    return m;
  };

  group.add(
    lathe(
      [
        [0, 0],
        [R - 0.022, 0],
        [R - 0.008, 0.008],
        [R - 0.001, 0.024],
        [R, 0.045],
        [R, 0.196],
        [R + 0.005, 0.201],
        [R + 0.005, 0.207],
        [R - 0.006, 0.207],
      ],
      bodyMat,
    ),
    lathe(
      [
        [R - 0.006, 0.207],
        [R - 0.006, 0.026],
        [0, 0.026],
      ],
      innerMat,
    ),
  );

  const lidProfile: [number, number][] = [
    [R - 0.01, 0.204],
    [R + 0.018, 0.204],
    [R + 0.02, 0.206],
    [R + 0.02, 0.215],
    [R + 0.018, 0.22],
    [R + 0.012, 0.226],
    [R + 0.002, 0.23],
    [R - 0.018, 0.236],
    [R - 0.05, 0.245],
    [R - 0.09, 0.252],
    [0, 0.256],
  ];

  const dome = lidProfile.slice(6).reverse();
  const lidYAt = (r: number): number => {
    if (!showLid) return 0.207 * heightScale;
    const clampedR = Math.max(0, Math.min(R + 0.002, r));
    const idx = dome.findIndex(([x]) => x >= clampedR);
    const i = Math.max(1, idx === -1 ? dome.length - 1 : idx);
    const [r0, y0] = dome[i - 1]!;
    const [r1, y1] = dome[i]!;
    const span = Math.max(1e-6, r1 - r0);
    return (y0 + ((y1 - y0) * (clampedR - r0)) / span) * heightScale;
  };

  if (showLid) {
    const lidMat = pbrMetal({
      color: "#4e535a",
      metalness: 0.9,
      roughness: 0.24,
      repeat: [3, 3],
    });
    const skirtMat = pbrMetal({
      color: "#8e99aa",
      metalness: 0.94,
      roughness: 0.18,
      repeat: [4, 1],
    });
    const gasketMat = pbrRubber({
      color: "#28282b",
      roughness: 0.82,
    });
    group.add(lathe(lidProfile.slice(0, 6), skirtMat), lathe(lidProfile.slice(5), lidMat));
    for (let i = 0; i < 4; i++) {
      const a = from + 0.76 + (i * Math.PI) * 0.5;
      if (cutawayRad > 0 && a + 0.95 > from + phi) continue;
      group.add(
        lathe(
          [
            [R + 0.008, 0.19],
            [R + 0.018, 0.19],
            [R + 0.02, 0.192],
            [R + 0.02, 0.205],
            [R + 0.008, 0.205],
            [R + 0.008, 0.19],
          ],
          skirtMat,
          0.95,
          a,
        ),
      );
    }

    const gasket = new THREE.Mesh(
      new THREE.TorusGeometry(R + 0.004, 0.0025, 6, 64, phi),
      gasketMat,
    );
    gasket.rotation.x = Math.PI * 0.5;
    gasket.rotation.z = -from;
    gasket.position.y = 0.205 * heightScale;
    group.add(gasket);
  }

  const rounded = (w: number, h: number, d: number, mat: THREE.Material, at: [number, number, number], r = 0.006) => {
    const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), mat);
    m.position.set(...at);
    return m;
  };

  const grip = new THREE.Shape();
  grip.moveTo(0, 0.014);
  grip.lineTo(-0.072, 0.014);
  grip.bezierCurveTo(-0.102, 0.014, -0.108, -0.01, -0.104, -0.032);
  grip.bezierCurveTo(-0.1, -0.056, -0.082, -0.064, -0.06, -0.064);
  grip.lineTo(-0.012, -0.064);
  grip.lineTo(0, -0.052);
  grip.lineTo(0, 0.014);
  const gripHole = new THREE.Path();
  gripHole.moveTo(-0.032, -0.018);
  gripHole.bezierCurveTo(-0.032, -0.004, -0.052, -0.001, -0.06, -0.006);
  gripHole.bezierCurveTo(-0.07, -0.001, -0.088, -0.006, -0.086, -0.024);
  gripHole.bezierCurveTo(-0.084, -0.044, -0.064, -0.05, -0.052, -0.05);
  gripHole.bezierCurveTo(-0.038, -0.05, -0.032, -0.038, -0.032, -0.018);
  grip.holes.push(gripHole);

  const gripMesh = new THREE.Mesh(
    new THREE.ExtrudeGeometry(grip, {
      depth: 0.026,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 2,
      curveSegments: 16,
    }),
    bakeliteMat,
  );
  gripMesh.position.set(-(R + 0.012), 0.21 * heightScale, -0.013);
  const handle = new THREE.Group().add(
    gripMesh,
    rounded(0.02, 0.08 * heightScale, 0.056, bakeliteMat, [-(R + 0.008), 0.16 * heightScale, 0], 0.006),
  );
  group.add(
    handle,
    rounded(0.04, 0.022, 0.05, bakeliteMat, [R + 0.03, 0.214 * heightScale, 0], 0.008),
    rounded(0.024, 0.04, 0.04, bakeliteMat, [R + 0.012, 0.19 * heightScale, 0], 0.007),
  );

  if (showLid && showValves) {
    const rimMat = pbrMetal({
      color: "#d6dbe0",
      metalness: 0.94,
      roughness: 0.18,
      repeat: [3, 1],
    });
    const brassMat = pbrMetal({
      color: "#c49a4c",
      metalness: 0.94,
      roughness: 0.22,
    });
    const bottle: [number, number][] = [
      [0, 0],
      [0.011, 0],
      [0.011, 0.004],
      [0.008, 0.006],
      [0.0095, 0.012],
      [0.01, 0.02],
      [0.0075, 0.026],
      [0.0045, 0.029],
      [0.0045, 0.035],
      [0.0095, 0.038],
      [0.0095, 0.042],
      [0.006, 0.045],
      [0, 0.046],
    ];
    const valveSpots: [number, number, number][] = [
      [0.005, -0.06, 1],
      [0.04, -0.05, 0.92],
      [-0.075, -0.02, 0.85],
    ];
    for (const [x, z, s] of valveSpots) {
      const v = new THREE.Group().add(
        lathe(bottle.slice(0, 9), rimMat, Math.PI * 2, 0),
        lathe(bottle.slice(8), s > 0.95 ? brassMat : bakeliteMat, Math.PI * 2, 0),
      );
      v.position.set(x, lidYAt(Math.hypot(x, z)) - 0.001, z);
      v.scale.setScalar(s);
      group.add(v);
    }
  }

  return { group: shadowed(group), lidYAt };
}
