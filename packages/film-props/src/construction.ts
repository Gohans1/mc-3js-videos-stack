import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createCanvasTexture } from "film-stage/canvas";
import { box, splitMeshClusters } from "film-stage/set-kit";

import {
  borrowPbrDetailMaps,
  pbrConcrete,
  pbrFabric,
  pbrMetal,
  pbrPaintedMetal,
  pbrPlastic,
  pbrWood,
} from "./materials";
import {
  cachedCanvasTexture,
  createRng,
  disposeObject3D,
  mountOrFallback,
  shadowed,
} from "./shared";

export interface SiteOfficeOptions {
  width?: number;
  length?: number;
  height?: number;
  wallColor?: THREE.ColorRepresentation;
  seed?: number;
}

export interface SiteOfficeHandle {
  group: THREE.Group;
  doorAt: THREE.Vector3;
  dispose: () => void;
}

export function createSiteOffice(opts: SiteOfficeOptions = {}): SiteOfficeHandle {
  const w = Math.max(1.8, opts.width ?? 2.3);
  const l = Math.max(3.2, opts.length ?? 5.4);
  const h = Math.max(2.2, opts.height ?? 2.6);
  const seed = opts.seed ?? 1;
  const rng = createRng(seed);
  const ownedTextures = new Set<THREE.Texture>();

  const group = new THREE.Group();
  group.name = "SiteOffice";

  const baseHex = `#${new THREE.Color(opts.wallColor ?? "#cbc9c0").getHexString()}`;
  const ribs = cachedCanvasTexture(`construction:ribs:${baseHex}:${l}:${h}:${opts.seed ?? 1}`, () =>
    createCanvasTexture(
      1,
      1,
      (ctx, cw, ch) => {
        ctx.fillStyle = baseHex;
        ctx.fillRect(0, 0, cw, ch);
        for (let x = 0; x < cw; x += cw / 5) {
          ctx.fillStyle = "rgba(105, 105, 98, 0.35)";
          ctx.fillRect(x, 0, 3, ch);
          ctx.fillStyle = "rgba(220, 220, 214, 0.55)";
          ctx.fillRect(x + 3, 0, 2, ch);
        }
        for (let i = 0; i < 40; i++) {
          ctx.fillStyle = `rgba(96, 88, 72, ${(0.04 + rng() * 0.06).toFixed(3)})`;
          ctx.fillRect(rng() * cw, ch * (0.7 + rng() * 0.3), 1 + rng() * 3, ch * 0.3);
        }
      },
      { pxPerM: 180, maxPx: 512, repeat: [l, h] },
    ),
  );

  const shellMat = new THREE.MeshStandardMaterial({
    color: "#c8c6be",
    map: ribs,
    roughness: 0.6,
    metalness: 0.2,
  });
  const roofMat = pbrPaintedMetal({ color: "#9e9d96", roughness: 0.52, metalness: 0.28, resolution: 128 });
  const skidMat = pbrConcrete({ color: "#686862", roughness: 0.85, resolution: 64 });
  const frameMat = pbrMetal({ color: "#b0b4b8", roughness: 0.36, metalness: 0.72, resolution: 128 });
  const doorMat = pbrPaintedMetal({ color: "#888e94", roughness: 0.48, metalness: 0.45, resolution: 128 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: "#323d44",
    roughness: 0.16,
    metalness: 0.25,
    clearcoat: 0.75,
    clearcoatRoughness: 0.12,
  });
  const acMat = pbrPaintedMetal({ color: "#c4c4be", roughness: 0.5, metalness: 0.2, resolution: 64 });
  const stepsMat = pbrMetal({ color: "#72777c", roughness: 0.52, metalness: 0.68, resolution: 64 });

  box(w, h, l, shellMat, [-w * 0.5, 0.25, -l * 0.5], group);
  box(w + 0.1, 0.12, l + 0.1, roofMat, [-w * 0.5 - 0.05, 0.25 + h, -l * 0.5 - 0.05], group);
  for (const sz of [-l * 0.5 + 0.2, l * 0.5 - 0.5]) {
    box(w, 0.25, 0.3, skidMat, [-w * 0.5, 0, sz], group);
  }

  const winZ = -l * 0.5 + 0.6;
  const winLen = Math.min(1.7, l * 0.34);
  box(0.04, 1.0, winLen, frameMat, [w * 0.5, 1.25, winZ], group);
  box(0.02, 0.9, winLen - 0.1, glassMat, [w * 0.5 + 0.03, 1.3, winZ + 0.05], group);

  const doorZ = l * 0.5 - 1.4;
  box(0.04, 2.0, 0.85, doorMat, [w * 0.5, 0.27, doorZ], group);
  box(0.36, 0.55, 0.75, acMat, [w * 0.5 + 0.02, 0.05, 0], group);
  box(0.6, 0.22, 0.9, stepsMat, [w * 0.5, 0, doorZ - 0.02], group);

  shadowed(group);

  return {
    group,
    doorAt: new THREE.Vector3(w * 0.5 + 0.7, 0, doorZ + 0.425),
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface RebarBundleOptions {
  length?: number;
  count?: number;
  seed?: number;
}

export function createRebarBundle(opts: RebarBundleOptions = {}): THREE.Group {
  const length = Math.max(1.2, opts.length ?? 4.0);
  const count = Math.max(6, Math.round(opts.count ?? 24));
  const seed = opts.seed ?? 1;

  const group = new THREE.Group();
  group.name = "RebarBundle";

  const rustMat = pbrPaintedMetal({
    color: "#603c28",
    roughness: 0.72,
    metalness: 0.45,
    repeat: [2, 1],
    resolution: 128,
    seed,
  });
  const timberMat = pbrWood({
    color: "#886844",
    roughness: 0.82,
    resolution: 128,
    seed,
  });
  const strapMat = pbrMetal({
    color: "#3c4044",
    roughness: 0.44,
    metalness: 0.82,
    resolution: 64,
  });

  const sleeperOffset = length * 0.35;
  for (const dz of [-sleeperOffset, sleeperOffset]) {
    box(0.5, 0.1, 0.1, timberMat, [-0.25, 0, dz - 0.05], group);
  }

  const barGeo = new THREE.CylinderGeometry(0.011, 0.011, length, 6).rotateX(Math.PI * 0.5);
  const cols = Math.min(9, count);
  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const bar = new THREE.Mesh(barGeo, rustMat);
    bar.position.set(
      (col - (cols - 1) * 0.5) * 0.045 + Math.sin(i * 2.1 + seed) * 0.006,
      0.112 + row * 0.028,
      Math.sin(i * 3.1 + seed) * 0.12,
    );
    bar.rotation.y = Math.sin(i * 1.7 + seed) * 0.018;
    group.add(bar);
  }

  const stackH = Math.ceil(count / cols) * 0.028 + 0.02;
  for (const dz of [-sleeperOffset * 0.7, sleeperOffset * 0.7]) {
    box(cols * 0.048, stackH, 0.025, strapMat, [-cols * 0.024, 0.1, dz - 0.0125], group);
  }

  return shadowed(group);
}

export interface MaterialStackOptions {
  kind?: "plywood" | "timber";
  layers?: number;
  width?: number;
  length?: number;
  seed?: number;
}

export function createMaterialStack(opts: MaterialStackOptions = {}): THREE.Group {
  const kind = opts.kind ?? "plywood";
  const layers = Math.max(2, Math.round(opts.layers ?? (kind === "plywood" ? 6 : 3)));
  const seed = opts.seed ?? 1;
  const rng = createRng(seed);

  const group = new THREE.Group();
  group.name = kind === "plywood" ? "PlywoodStack" : "TimberStack";

  const woodMat = pbrWood({
    color: kind === "plywood" ? "#b6956c" : "#8b6b47",
    roughness: kind === "plywood" ? 0.72 : 0.82,
    repeat: [2, 2],
    resolution: 128,
    seed,
  });
  const bearerMat = pbrWood({
    color: "#6e5236",
    roughness: 0.85,
    resolution: 64,
    seed: seed + 2,
  });

  if (kind === "plywood") {
    const w = opts.width ?? 0.9;
    const l = opts.length ?? 1.8;
    const thick = 0.018;
    for (const dz of [-l * 0.35, l * 0.35]) {
      box(w * 0.9, 0.08, 0.08, bearerMat, [-w * 0.45, 0, dz - 0.04], group);
    }
    for (let i = 0; i < layers; i++) {
      box(
        w,
        thick,
        l,
        woodMat,
        [-w * 0.5 + (rng() - 0.5) * 0.03, 0.08 + i * (thick + 0.001), -l * 0.5 + (rng() - 0.5) * 0.03],
        group,
      );
    }
  } else {
    const w = opts.width ?? 0.09;
    const l = opts.length ?? 3.0;
    const cols = 4;
    for (const dz of [-l * 0.35, l * 0.35]) {
      box(cols * (w + 0.015), 0.06, 0.07, bearerMat, [-cols * (w + 0.015) * 0.5, 0, dz - 0.035], group);
    }
    for (let row = 0; row < layers; row++) {
      for (let c = 0; c < cols; c++) {
        box(
          w,
          w,
          l,
          woodMat,
          [(c - (cols - 1) * 0.5) * (w + 0.012) - w * 0.5, 0.06 + row * w, -l * 0.5],
          group,
        );
      }
    }
  }

  return shadowed(group);
}

export type ExcavatorPartKey = "tracks" | "house" | "front";

export interface RigExcavatorOptions {
  slewPivot?: THREE.Vector3;
  boomFoot?: THREE.Vector3;
  axis?: "zUp" | "yUp";
  classify?: (centroid: THREE.Vector3) => ExcavatorPartKey;
}

export interface ExcavatorRigHandle {
  group: THREE.Object3D;
  tracks: THREE.Group;
  house: THREE.Group;
  front: THREE.Group;
  setSwing: (rad: number) => void;
  setBoom: (rad: number) => void;
}

export function rigExcavator(
  model: THREE.Object3D,
  opts: RigExcavatorOptions = {},
): ExcavatorRigHandle {
  const axis = opts.axis ?? "yUp";

  const meshes: THREE.Mesh[] = [];
  model.traverse((obj) => {
    if (obj instanceof THREE.Mesh) meshes.push(obj);
  });
  if (meshes.length === 0) {
    throw new Error("rigExcavator expects at least one Mesh in model");
  }

  model.updateWorldMatrix(true, true);
  const invModelMatrix = new THREE.Matrix4().copy(model.matrixWorld).invert();
  const meshToModel = new THREE.Matrix4();
  const modelBox = new THREE.Box3();
  const sampleVec = new THREE.Vector3();

  for (const mesh of meshes) {
    const posAttr = mesh.geometry.getAttribute("position");
    if (!posAttr) continue;
    meshToModel.multiplyMatrices(invModelMatrix, mesh.matrixWorld);
    for (let i = 0; i < posAttr.count; i++) {
      sampleVec.fromBufferAttribute(posAttr, i).applyMatrix4(meshToModel);
      modelBox.expandByPoint(sampleVec);
    }
  }

  const size = modelBox.getSize(new THREE.Vector3());
  const center = modelBox.getCenter(new THREE.Vector3());
  const yBase = modelBox.min.y;
  const height = Math.max(0.1, size.y);
  const trackMaxY = yBase + height * 0.23;
  let trackSumX = 0;
  let trackSumZ = 0;
  let trackCount = 0;

  for (const mesh of meshes) {
    const posAttr = mesh.geometry.getAttribute("position");
    if (!posAttr) continue;
    meshToModel.multiplyMatrices(invModelMatrix, mesh.matrixWorld);
    for (let i = 0; i < posAttr.count; i++) {
      sampleVec.fromBufferAttribute(posAttr, i).applyMatrix4(meshToModel);
      if (sampleVec.y < trackMaxY) {
        trackSumX += sampleVec.x;
        trackSumZ += sampleVec.z;
        trackCount++;
      }
    }
  }

  const trackMidX = trackCount > 0 ? trackSumX / trackCount : center.x;
  const trackMidZ = trackCount > 0 ? trackSumZ / trackCount : center.z;
  const frontSign =
    Math.abs(modelBox.max.z - trackMidZ) >= Math.abs(modelBox.min.z - trackMidZ) ? 1 : -1;

  const slewPivot = opts.slewPivot
    ? opts.slewPivot.clone()
    : axis === "yUp"
      ? new THREE.Vector3(trackMidX, yBase + height * 0.25, trackMidZ)
      : new THREE.Vector3(-0.1, 3.15, 0);
  const boomFoot = opts.boomFoot
    ? opts.boomFoot.clone()
    : axis === "yUp"
      ? new THREE.Vector3(
          trackMidX + size.x * 0.14,
          yBase + height * 0.48,
          trackMidZ + frontSign * size.z * 0.18,
        )
      : new THREE.Vector3(-0.3, 1.75, 2.35);

  const defaultClassify = (c: THREE.Vector3): ExcavatorPartKey => {
    if (axis === "yUp") {
      const forward = (c.z - trackMidZ) * frontSign;
      if (c.y < trackMaxY && forward < size.z * 0.36) return "tracks";
      if (forward > size.z * 0.215) return "front";
      return "house";
    }
    if (c.z < 1.05 && c.y > 0.3) return "tracks";
    if (c.y < 1.3 || (c.z > 3.25 && c.y < 2.6)) return "front";
    return "house";
  };
  const classify = opts.classify ?? defaultClassify;

  const hasBorrowedFlag = (obj: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur.userData?.borrowedResources === true) return true;
      if (cur === model) break;
      cur = cur.parent;
    }
    return false;
  };

  const tracks = new THREE.Group();
  tracks.name = "ExcavatorTracks";
  const house = new THREE.Group();
  house.name = "ExcavatorHouse";
  house.position.copy(slewPivot);
  const front = new THREE.Group();
  front.name = "ExcavatorFront";
  front.position.copy(boomFoot).sub(slewPivot);
  house.add(front);

  model.add(tracks, house);
  model.updateWorldMatrix(true, true);
  invModelMatrix.copy(model.matrixWorld).invert();
  const worldCentroid = new THREE.Vector3();

  for (const mesh of meshes) {
    const isBorrowed = hasBorrowedFlag(mesh);
    meshToModel.multiplyMatrices(invModelMatrix, mesh.matrixWorld);
    const parts = splitMeshClusters<ExcavatorPartKey>(mesh, (centroid) => {
      worldCentroid.copy(centroid).applyMatrix4(meshToModel);
      return classify(worldCentroid);
    });

    const attachSplit = (part: THREE.Mesh | undefined, target: THREE.Group, pivotOffset?: THREE.Vector3) => {
      if (!part) return;
      const mat4 = pivotOffset
        ? new THREE.Matrix4().makeTranslation(-pivotOffset.x, -pivotOffset.y, -pivotOffset.z).multiply(meshToModel)
        : meshToModel;
      part.geometry.applyMatrix4(mat4);
      if (mat4.determinant() < 0) {
        const idx = part.geometry.getIndex();
        if (idx) {
          const arr = idx.array;
          for (let i = 0; i + 2 < arr.length; i += 3) {
            const tmp = arr[i + 1]!;
            arr[i + 1] = arr[i + 2]!;
            arr[i + 2] = tmp;
          }
          idx.needsUpdate = true;
        } else {
          const pos = part.geometry.getAttribute("position");
          if (pos) {
            for (let i = 0; i + 2 < pos.count; i += 3) {
              const x1 = pos.getX(i + 1);
              const y1 = pos.getY(i + 1);
              const z1 = pos.getZ(i + 1);
              pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
              pos.setXYZ(i + 2, x1, y1, z1);
            }
            pos.needsUpdate = true;
          }
          const uv = part.geometry.getAttribute("uv");
          if (uv) {
            for (let i = 0; i + 2 < uv.count; i += 3) {
              const u1 = uv.getX(i + 1);
              const v1 = uv.getY(i + 1);
              uv.setXY(i + 1, uv.getX(i + 2), uv.getY(i + 2));
              uv.setXY(i + 2, u1, v1);
            }
            uv.needsUpdate = true;
          }
        }
        part.geometry.computeVertexNormals();
      }
      part.position.set(0, 0, 0);
      part.rotation.set(0, 0, 0);
      part.scale.set(1, 1, 1);
      if (isBorrowed) {
        part.userData = {
          ...part.userData,
          borrowedResources: true,
          ownedGeometry: true,
          borrowedMaterial: true,
        };
      }
      target.add(part);
    };

    attachSplit(parts.get("tracks"), tracks);
    attachSplit(parts.get("house"), house, slewPivot);
    attachSplit(parts.get("front"), front, boomFoot);

    mesh.visible = false;
    mesh.removeFromParent();
    if (!isBorrowed) {
      mesh.geometry.dispose();
    }
  }

  const setSwing = (rad: number) => {
    if (axis === "yUp") house.rotation.y = rad;
    else house.rotation.z = rad;
  };
  const setBoom = (rad: number) => {
    front.rotation.x = rad;
  };

  return { group: model, tracks, house, front, setSwing, setBoom };
}

export interface WoodenPalletOptions {
  width?: number;
  depth?: number;
  height?: number;
  seed?: number;
}

export function createWoodenPallet(opts: WoodenPalletOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "WoodenPallet";
  const seed = opts.seed ?? 1;
  const wood = pbrWood({ color: "#9c7c54", roughness: 0.8, resolution: 128, seed });
  const w = Math.max(0.6, opts.width ?? 1.2);
  const d = Math.max(0.6, opts.depth ?? 1.0);
  const h = Math.max(0.08, opts.height ?? 0.14);
  const deckT = 0.024;
  const bearerH = h - deckT;

  for (const bx of [-w * 0.42, 0, w * 0.42]) {
    box(0.09, bearerH, d, wood, [bx - 0.045, 0, -d * 0.5], group);
  }
  const slats = 5;
  for (let i = 0; i < slats; i++) {
    const z = -d * 0.44 + (i / (slats - 1)) * (d * 0.88);
    box(w, deckT, d * 0.14, wood, [-w * 0.5, bearerH, z - d * 0.07], group);
  }
  return shadowed(group);
}

export interface CementBagOptions {
  label?: string;
  color?: THREE.ColorRepresentation;
  seed?: number;
}

export function createCementBag(opts: CementBagOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "CementBag";
  const seed = opts.seed ?? 1;
  const label = opts.label ?? "PORTLAND CEMENT";
  const baseColor = `#${new THREE.Color(opts.color ?? "#9e9584").getHexString()}`;
  const tex = cachedCanvasTexture(`construction:cement:${baseColor}:${label}`, () =>
    createCanvasTexture(
      0.42,
      0.62,
      (ctx, w, h) => {
        ctx.fillStyle = baseColor;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#2d5c42";
        ctx.fillRect(0, h * 0.18, w, h * 0.12);
        ctx.fillStyle = "#d0cec6";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `bold ${Math.round(h * 0.065)}px sans-serif`;
        ctx.fillText(label, w * 0.5, h * 0.24);
        ctx.fillStyle = "#343638";
        ctx.font = `bold ${Math.round(h * 0.08)}px sans-serif`;
        ctx.fillText("25 KG", w * 0.5, h * 0.54);
      },
      { pxPerM: 240, maxPx: 256 },
    ),
  );
  const paperBase = pbrFabric({ color: "#9e9584", roughness: 0.88, resolution: 64, seed });
  const bagMat = new THREE.MeshStandardMaterial({
    color: "#c8c6be",
    map: tex,
    roughness: 1.0,
  });
  borrowPbrDetailMaps(bagMat, paperBase, { roughnessMap: true });
  paperBase.dispose();
  const bag = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.15, 0.62, 3, 0.035), bagMat);
  bag.position.y = 0.075;
  group.add(bag);
  return shadowed(group);
}

export interface CementBagStackOptions {
  layers?: number;
  label?: string;
  palletModel?: THREE.Object3D | null;
  bagModel?: THREE.Object3D | null;
  seed?: number;
}

export interface CementBagStackHandle {
  group: THREE.Group;
  pallet: THREE.Group;
  bags: THREE.Group[];
  dispose: () => void;
}

export function createCementBagStack(opts: CementBagStackOptions = {}): CementBagStackHandle {
  const layers = Math.max(1, Math.round(opts.layers ?? 3));
  const seed = opts.seed ?? 1;
  const group = new THREE.Group();
  group.name = "CementBagStack";

  const pallet = mountOrFallback(
    opts.palletModel,
    { height: 0.14, name: "Pallet" },
    () => createWoodenPallet({ seed }),
  );
  group.add(pallet);

  const bags: THREE.Group[] = [];
  for (let l = 0; l < layers; l++) {
    for (let i = 0; i < 4; i++) {
      const bag = mountOrFallback(
        opts.bagModel,
        {
          height: 0.15,
          position: [
            i % 2 ? 0.25 : -0.25,
            0.14 + 0.16 * l,
            (i < 2 ? 0.18 : -0.18) * (l % 2 ? -1 : 1),
          ],
          yaw: (l % 2) * 0.08 + (i - 1.5) * 0.04,
        },
        () => createCementBag({ label: opts.label, seed: seed + l * 4 + i }),
      );
      group.add(bag);
      bags.push(bag);
    }
  }

  return {
    group,
    pallet,
    bags,
    dispose: () => disposeObject3D(group),
  };
}

export interface WorkLampOptions {
  height?: number;
  on?: boolean;
  light?: boolean;
  emissiveIntensity?: number;
  color?: THREE.ColorRepresentation;
}

export interface WorkLampHandle {
  group: THREE.Group;
  setOn: (on: boolean) => void;
  dispose: () => void;
}

export function createWorkLamp(opts: WorkLampOptions = {}): WorkLampHandle {
  const height = Math.max(0.8, opts.height ?? 1.5);
  const maxEmissive = opts.emissiveIntensity ?? 2.4;
  const group = new THREE.Group();
  group.name = "WorkLamp";

  const standMat = pbrPaintedMetal({ color: "#2c2e32", roughness: 0.48, metalness: 0.55, resolution: 64 });
  const housingMat = pbrPaintedMetal({ color: opts.color ?? "#c89624", roughness: 0.42, metalness: 0.25, resolution: 64 });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: "#d4d0c4",
    emissive: "#ffd9a0",
    emissiveIntensity: opts.on === false ? 0 : maxEmissive,
    roughness: 0.22,
  });

  const legSpread = 0.28;
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * Math.PI * 2;
    const legLen = 0.46;
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.025, legLen, 0.025), standMat);
    leg.position.set(Math.cos(ang) * legSpread * 0.5, legLen * 0.42 + 0.014, Math.sin(ang) * legSpread * 0.5);
    leg.rotation.z = Math.cos(ang) * 0.55;
    leg.rotation.x = -Math.sin(ang) * 0.55;
    group.add(leg);
  }
  box(0.032, height - 0.15, 0.032, standMat, [-0.016, 0.12, -0.016], group);
  box(0.24, 0.16, 0.14, housingMat, [-0.12, height - 0.08, -0.07], group);

  const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.12), bulbMat);
  lens.position.set(0, height, 0.072);
  lens.name = "WorkLampLens";
  group.add(lens);

  let pointLight: THREE.PointLight | null = null;
  if (opts.light) {
    pointLight = new THREE.PointLight("#ffd6a0", opts.on === false ? 0 : 4.5, 6, 2);
    pointLight.position.set(0, height, 0.25);
    pointLight.castShadow = false;
    group.add(pointLight);
  }

  shadowed(group);
  lens.castShadow = false;

  const setOn = (on: boolean) => {
    bulbMat.emissiveIntensity = on ? maxEmissive : 0;
    if (pointLight) pointLight.intensity = on ? 4.5 : 0;
  };

  return {
    group,
    setOn,
    dispose: () => disposeObject3D(group),
  };
}

export interface SiteSignBoardOptions {
  width?: number;
  height?: number;
  postHeight?: number;
  title?: string;
  subtitle?: string;
  bgColor?: string;
  headerColor?: string;
  twoPosts?: boolean;
}

export interface SiteSignBoardHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createSiteSignBoard(opts: SiteSignBoardOptions = {}): SiteSignBoardHandle {
  const w = Math.max(0.45, opts.width ?? 0.9);
  const h = Math.max(0.6, opts.height ?? 1.15);
  const postHeight = Math.max(h + 0.3, opts.postHeight ?? 1.9);
  const twoPosts = opts.twoPosts ?? true;
  const ownedTextures = new Set<THREE.Texture>();

  const group = new THREE.Group();
  group.name = "SiteSignBoard";

  const postMat = pbrMetal({ color: "#585c60", roughness: 0.48, metalness: 0.72, resolution: 64 });
  const boardMesh = buildSignBoard(
    w,
    h,
    opts.title ?? "BUILDING PERMIT",
    opts.subtitle ?? "RENOVATION WORK IN PROGRESS",
    opts.bgColor ?? "#d4d4ce",
    opts.headerColor ?? "#205c38",
    ownedTextures,
  );
  const boardY = postHeight - h * 0.5 - 0.1;
  boardMesh.position.set(0, boardY, 0.032);
  group.add(boardMesh);

  if (twoPosts) {
    const postOffset = Math.max(0.14, w * 0.4);
    for (const sx of [-1, 1] as const) {
      box(0.05, postHeight, 0.05, postMat, [sx * postOffset - 0.025, 0, -0.025], group);
    }
  } else {
    box(0.05, postHeight, 0.05, postMat, [-0.025, 0, -0.025], group);
  }

  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface TimberFramingBayOptions {
  width?: number;
  depth?: number;
  height?: number;
  mortarBucket?: boolean;
  seed?: number;
}

export function createTimberFramingBay(opts: TimberFramingBayOptions = {}): THREE.Group {
  const roomW = Math.max(2.0, opts.width ?? 3.6);
  const roomD = Math.max(1.8, opts.depth ?? 3.0);
  const roomH = Math.max(2.2, opts.height ?? 2.6);
  const seed = opts.seed ?? 1;

  const group = new THREE.Group();
  group.name = "TimberFramingBay";

  const screedMat = pbrConcrete({ color: "#88847c", roughness: 0.88, resolution: 64 });
  const plasterMat = pbrConcrete({ color: "#a49a8c", roughness: 0.85, resolution: 64 });
  const studMat = pbrWood({ color: "#8b6b47", roughness: 0.82, resolution: 64, seed });

  box(roomD, 0.02, roomW, screedMat, [-roomD, 0, -roomW * 0.5], group);
  box(0.12, roomH, roomW, plasterMat, [-roomD - 0.12, 0, -roomW * 0.5], group);
  for (const s of [-1, 1] as const) {
    box(roomD, roomH, 0.12, plasterMat, [-roomD, 0, s < 0 ? -roomW * 0.5 - 0.12 : roomW * 0.5], group);
  }
  for (let z = -roomW * 0.5 + 0.2; z < roomW * 0.5; z += 0.45) {
    box(0.09, roomH, 0.045, studMat, [-roomD, 0.02, z], group);
  }
  for (let z = -roomW * 0.5 + 0.3; z < roomW * 0.5; z += 0.6) {
    box(roomD, 0.16, 0.06, studMat, [-roomD, roomH - 0.16, z], group);
  }

  const plyStack = createMaterialStack({ kind: "plywood", layers: 4, width: 0.75, length: 1.4, seed });
  plyStack.position.set(-roomD + 0.5, 0.02, -roomW * 0.25);
  group.add(plyStack);

  if (opts.mortarBucket ?? true) {
    const bucketMat = pbrPlastic({ color: "#2f4f8a", roughness: 0.58, resolution: 64 });
    const mortarMat = pbrConcrete({ color: "#928e85", roughness: 0.94, resolution: 64 });
    const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.13, 0.3, 16), bucketMat);
    bucket.position.set(-0.85, 0.17, -roomW * 0.28);
    const mortar = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.02, 16), mortarMat);
    mortar.position.set(-0.85, 0.3, -roomW * 0.28);
    group.add(bucket, mortar);
  }

  return shadowed(group);
}

function buildSignBoard(
  w: number,
  h: number,
  title: string,
  subtitle: string,
  bgColor: string,
  headerColor: string,
  ownedTextures: Set<THREE.Texture>,
): THREE.Mesh {
  const tex = cachedCanvasTexture(`construction:board:${w}:${h}:${title}:${subtitle}:${bgColor}:${headerColor}`, () =>
    createCanvasTexture(
      w,
      h,
      (ctx, cw, ch) => {
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, cw, ch);
        ctx.fillStyle = headerColor;
        ctx.fillRect(0, 0, cw, ch * 0.18);
        ctx.fillStyle = "#d4d4ce";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `bold ${Math.round(ch * 0.08)}px sans-serif`;
        ctx.fillText(title, cw * 0.5, ch * 0.09);
        ctx.fillStyle = "#28282c";
        ctx.font = `bold ${Math.round(ch * 0.055)}px sans-serif`;
        ctx.fillText(subtitle, cw * 0.5, ch * 0.34);
        ctx.strokeStyle = "#5a5c58";
        ctx.lineWidth = 2;
        for (let r = 0; r < 5; r++) {
          const y = ch * (0.48 + r * 0.09);
          ctx.strokeRect(cw * 0.08, y, cw * 0.84, ch * 0.065);
        }
      },
      { pxPerM: 220, maxPx: 512 },
    ),
  );
  void ownedTextures;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ color: "#c8c8c2", map: tex, roughness: 0.65 }),
  );
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
