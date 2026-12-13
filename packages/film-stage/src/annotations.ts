import * as THREE from "three";

export interface PathRibbonOptions {
  width?: number;
  color?: THREE.ColorRepresentation;
  dashed?: boolean;
  dashLength?: number;
  gapLength?: number;
  arrow?: boolean;
  arrowSize?: number;
  chevrons?: number;
  emissiveIntensity?: number;
  up?: THREE.Vector3;
  opacity?: number;
}

export interface PathRibbonHandle {
  group: THREE.Group;
  show: (fraction: number) => void;
  updateChevrons: (t: number, speed?: number) => void;
  dispose: () => void;
}

interface PolylineSample {
  point: THREE.Vector3;
  tangent: THREE.Vector3;
  side: THREE.Vector3;
}

function samplePolyline(
  points: readonly THREE.Vector3[],
  cumLengths: readonly number[],
  up: THREE.Vector3,
  distance: number,
  outPoint: THREE.Vector3,
  outTangent: THREE.Vector3,
  outSide: THREE.Vector3,
): void {
  const total = cumLengths[cumLengths.length - 1] ?? 0;
  const d = Math.max(0, Math.min(total, distance));
  let seg = 0;
  while (seg + 1 < cumLengths.length - 1 && cumLengths[seg + 1]! < d) {
    seg++;
  }
  const a = points[seg]!;
  const b = points[seg + 1] ?? a;
  const len = (cumLengths[seg + 1] ?? 0) - cumLengths[seg]!;
  const u = len > 1e-7 ? (d - cumLengths[seg]!) / len : 0;
  outPoint.copy(a).lerp(b, u);
  outTangent.copy(b).sub(a);
  if (outTangent.lengthSq() < 1e-10) outTangent.set(1, 0, 0);
  else outTangent.normalize();
  outSide.copy(outTangent).cross(up);
  if (outSide.lengthSq() < 1e-10) {
    outSide.copy(outTangent).cross(new THREE.Vector3(1, 0, 0));
    if (outSide.lengthSq() < 1e-10) outSide.copy(outTangent).cross(new THREE.Vector3(0, 0, 1));
  }
  outSide.normalize();
}

function makeRibbonMaterial(opts: PathRibbonOptions): THREE.Material {
  const color = opts.color ?? "#f3be69";
  const opacity = opts.opacity ?? 0.9;
  if (opts.emissiveIntensity !== undefined && opts.emissiveIntensity > 0) {
    return new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: opts.emissiveIntensity,
      roughness: 0.4,
      side: THREE.DoubleSide,
      transparent: true,
      opacity,
      depthWrite: false,
    });
  }
  return new THREE.MeshBasicMaterial({
    color,
    side: THREE.DoubleSide,
    transparent: true,
    opacity,
    depthWrite: false,
  });
}

function orientAlongPath(
  obj: THREE.Object3D,
  sample: PolylineSample,
  up: THREE.Vector3,
): void {
  const normal = new THREE.Vector3().crossVectors(sample.side, sample.tangent).normalize();
  if (normal.lengthSq() < 1e-10) normal.copy(up);
  const basis = new THREE.Matrix4().makeBasis(sample.tangent, sample.side, normal);
  obj.position.copy(sample.point);
  obj.quaternion.setFromRotationMatrix(basis);
}

export function createPathRibbon(
  points: readonly THREE.Vector3[],
  opts: PathRibbonOptions = {},
): PathRibbonHandle {
  const width = opts.width ?? 0.12;
  const dashed = opts.dashed ?? false;
  const dashLength = Math.max(1e-4, opts.dashLength ?? 0.34);
  const gapLength = Math.max(0, opts.gapLength ?? 0.19);
  const period = dashLength + gapLength;
  const up = (opts.up ?? new THREE.Vector3(0, 1, 0)).clone().normalize();
  const arrowEnabled = opts.arrow ?? false;
  const arrowSize = opts.arrowSize ?? width * 2.5;
  const chevronCount = Math.max(0, Math.round(opts.chevrons ?? 0));

  const group = new THREE.Group();
  group.name = "path-ribbon";
  const material = makeRibbonMaterial(opts);

  const positions: number[] = [];
  const cumLengths: number[] = [0];
  let totalDist = 0;
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();

  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1]!;
    const p1 = points[i]!;
    dir.copy(p1).sub(p0);
    const len = dir.length();
    if (len < 1e-6) {
      cumLengths.push(totalDist);
      continue;
    }
    dir.divideScalar(len);
    side.copy(dir).cross(up);
    if (side.lengthSq() < 1e-10) {
      side.copy(dir).cross(new THREE.Vector3(1, 0, 0));
      if (side.lengthSq() < 1e-10) side.copy(dir).cross(new THREE.Vector3(0, 0, 1));
    }
    side.normalize().multiplyScalar(width * 0.5);

    let at = 0;
    while (at < len - 1e-7) {
      const phase = (totalDist + at) % period;
      const on = !dashed || phase < dashLength;
      const advance = dashed
        ? Math.min(len - at, Math.max(0.001, (on ? dashLength : period) - phase))
        : len - at;
      if (on) {
        const ax = p0.x + dir.x * at;
        const ay = p0.y + dir.y * at;
        const az = p0.z + dir.z * at;
        const bx = p0.x + dir.x * (at + advance);
        const by = p0.y + dir.y * (at + advance);
        const bz = p0.z + dir.z * (at + advance);
        positions.push(
          ax + side.x,
          ay + side.y,
          az + side.z,
          ax - side.x,
          ay - side.y,
          az - side.z,
          bx + side.x,
          by + side.y,
          bz + side.z,
          bx + side.x,
          by + side.y,
          bz + side.z,
          ax - side.x,
          ay - side.y,
          az - side.z,
          bx - side.x,
          by - side.y,
          bz - side.z,
        );
      }
      at += advance;
    }
    totalDist += len;
    cumLengths.push(totalDist);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const vertexCount = positions.length / 3;
  const quadCount = Math.floor(vertexCount / 6);
  const ribbonMesh = new THREE.Mesh(geometry, material);
  ribbonMesh.name = "path-ribbon-body";
  group.add(ribbonMesh);

  let arrowMesh: THREE.Mesh | null = null;
  let arrowGeometry: THREE.BufferGeometry | null = null;
  if (arrowEnabled) {
    const tip = new THREE.Shape();
    tip.moveTo(0, 0);
    tip.lineTo(-arrowSize, arrowSize * 0.5);
    tip.lineTo(-arrowSize, -arrowSize * 0.5);
    tip.closePath();
    arrowGeometry = new THREE.ShapeGeometry(tip);
    arrowMesh = new THREE.Mesh(arrowGeometry, material);
    arrowMesh.name = "path-ribbon-arrow";
    group.add(arrowMesh);
  }

  const chevronMeshes: THREE.Mesh[] = [];
  let chevronGeometry: THREE.BufferGeometry | null = null;
  if (chevronCount > 0) {
    const hw = width * 0.5;
    const arm = width * 0.7;
    const thickness = Math.max(0.01, width * 0.25);
    const chevronShape = new THREE.Shape();
    chevronShape.moveTo(0, 0);
    chevronShape.lineTo(-arm, hw);
    chevronShape.lineTo(-arm - thickness, hw);
    chevronShape.lineTo(-thickness, 0);
    chevronShape.lineTo(-arm - thickness, -hw);
    chevronShape.lineTo(-arm, -hw);
    chevronShape.closePath();
    chevronGeometry = new THREE.ShapeGeometry(chevronShape);
    for (let i = 0; i < chevronCount; i++) {
      const m = new THREE.Mesh(chevronGeometry, material);
      m.name = `path-ribbon-chevron-${i}`;
      chevronMeshes.push(m);
      group.add(m);
    }
  }

  const sample: PolylineSample = {
    point: new THREE.Vector3(),
    tangent: new THREE.Vector3(),
    side: new THREE.Vector3(),
  };
  let currentFraction = 1;

  const show = (fraction: number): void => {
    const f = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
    currentFraction = f;
    const visible = f > 0 && quadCount > 0;
    ribbonMesh.visible = visible;
    geometry.setDrawRange(0, visible ? Math.min(vertexCount, 6 * Math.ceil(quadCount * f)) : 0);
    if (arrowMesh) {
      arrowMesh.visible = visible && points.length >= 2 && totalDist > 1e-6;
      if (arrowMesh.visible) {
        samplePolyline(
          points,
          cumLengths,
          up,
          totalDist * f,
          sample.point,
          sample.tangent,
          sample.side,
        );
        orientAlongPath(arrowMesh, sample, up);
      }
    }
  };

  const updateChevrons = (t: number, speed = 1): void => {
    if (chevronMeshes.length === 0 || points.length < 2 || totalDist <= 1e-6) {
      for (const m of chevronMeshes) m.visible = false;
      return;
    }
    const time = Number.isFinite(t) ? t : 0;
    const spd = Number.isFinite(speed) ? speed : 0;
    const spacing = totalDist / chevronMeshes.length;
    const revealed = totalDist * currentFraction;
    const shift = (((time * spd) % spacing) + spacing) % spacing;

    for (let i = 0; i < chevronMeshes.length; i++) {
      const m = chevronMeshes[i]!;
      const d = (i * spacing + shift) % totalDist;
      m.visible = currentFraction > 0 && d <= revealed;
      if (!m.visible) continue;
      samplePolyline(points, cumLengths, up, d, sample.point, sample.tangent, sample.side);
      orientAlongPath(m, sample, up);
    }
  };

  show(1);
  updateChevrons(0, 1);

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    geometry.dispose();
    arrowGeometry?.dispose();
    chevronGeometry?.dispose();
    material.dispose();
  };

  return { group, show, updateChevrons, dispose };
}

export function createPulsePin(
  opts: {
    radius?: number;
    color?: THREE.ColorRepresentation;
    rings?: number;
    speed?: number;
    opacity?: number;
  } = {},
): { group: THREE.Group; update: (t: number) => void; dispose: () => void } {
  const radius = Math.max(0.01, opts.radius ?? 0.25);
  const color = opts.color ?? "#e8c974";
  const ringCount = Math.max(1, Math.round(opts.rings ?? 2));
  const speed = opts.speed ?? 0.8;
  const baseOpacity = opts.opacity ?? 0.9;

  const group = new THREE.Group();
  group.name = "pulse-pin";

  const dotGeo = new THREE.CircleGeometry(radius * 0.28, 24);
  dotGeo.rotateX(-Math.PI * 0.5);
  const dotMat = new THREE.MeshBasicMaterial({
    color,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: baseOpacity,
    depthWrite: false,
  });
  const dot = new THREE.Mesh(dotGeo, dotMat);
  group.add(dot);

  const ringGeo = new THREE.RingGeometry(radius * 0.85, radius, 40);
  ringGeo.rotateX(-Math.PI * 0.5);
  const ringEntries: { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial }[] = [];

  for (let i = 0; i < ringCount; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(ringGeo, mat);
    mesh.position.y = 0.002 * (i + 1);
    group.add(mesh);
    ringEntries.push({ mesh, material: mat });
  }

  const update = (t: number): void => {
    const time = Number.isFinite(t) ? t : 0;
    for (let i = 0; i < ringEntries.length; i++) {
      const raw = time * speed + i / ringEntries.length;
      const phase = ((raw % 1) + 1) % 1;
      const entry = ringEntries[i]!;
      const scale = 0.35 + 1.45 * phase;
      entry.mesh.scale.setScalar(scale);
      entry.material.opacity = (1 - phase) * baseOpacity;
    }
  };
  update(0);

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    dotGeo.dispose();
    dotMat.dispose();
    ringGeo.dispose();
    for (const entry of ringEntries) entry.material.dispose();
  };

  return { group, update, dispose };
}

export interface TimedInstanceItem {
  matrix: THREE.Matrix4;
  from: number;
  to?: number;
  mode?: "pop" | "rise" | "drop";
  duration?: number;
  offsetY?: number;
}

const HIDDEN_SCALE = 1e-4;

const clamp01 = (u: number): number => Math.min(1, Math.max(0, u));
const easeOutBack = (u: number): number => 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2;
const smootherstep = (u: number): number => u * u * u * (u * (u * 6 - 15) + 10);

export function createTimedInstances(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  items: readonly TimedInstanceItem[],
): { mesh: THREE.InstancedMesh; update: (t: number) => void; dispose: () => void } {
  const capacity = Math.max(1, items.length);
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = "timed-instances";
  mesh.count = items.length;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  const decomposed = items.map((item) => {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    item.matrix.decompose(pos, quat, scale);
    return { item, pos, quat, scale };
  });

  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();
  const tmpMat = new THREE.Matrix4();

  const update = (t: number): void => {
    const time = Number.isFinite(t) ? t : 0;
    for (let i = 0; i < decomposed.length; i++) {
      const { item, pos, quat, scale } = decomposed[i]!;
      const hidden = time < item.from || (item.to !== undefined && time >= item.to);
      if (hidden) {
        tmpScale.setScalar(HIDDEN_SCALE);
        tmpMat.compose(pos, quat, tmpScale);
        mesh.setMatrixAt(i, tmpMat);
        continue;
      }
      const dur = Math.max(1e-6, item.duration ?? 0.25);
      const u = clamp01((time - item.from) / dur);
      const mode = item.mode ?? "pop";
      const offsetY = item.offsetY ?? 1.5;

      let k = 1;
      let dy = 0;
      if (mode === "pop") {
        k = u >= 1 ? 1 : Math.max(HIDDEN_SCALE, easeOutBack(u));
      } else if (mode === "rise") {
        dy = -offsetY * (1 - smootherstep(u));
      } else {
        dy = offsetY * (1 - u * u);
      }

      tmpPos.set(pos.x, pos.y + dy, pos.z);
      tmpScale.set(
        Math.max(HIDDEN_SCALE, scale.x * k),
        Math.max(HIDDEN_SCALE, scale.y * k),
        Math.max(HIDDEN_SCALE, scale.z * k),
      );
      tmpMat.compose(tmpPos, quat, tmpScale);
      mesh.setMatrixAt(i, tmpMat);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };

  update(0);

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    mesh.dispose();
  };

  return { mesh, update, dispose };
}
