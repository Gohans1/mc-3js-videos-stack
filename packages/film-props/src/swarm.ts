import * as THREE from "three";
import { createCanvasTexture } from "film-stage/canvas";
import { borrowPbrDetailMaps, pbrPaintedMetal } from "./materials";
import { cachedCanvasTexture, createRng, disposeObject3D, markBorrowedSubtree, shadowed } from "./shared";

export interface InsectSwarmOptions {
  count?: number;
  radius?: number;
  seed?: number;
  bodyLength?: number;
  color?: THREE.ColorRepresentation;
  stripeColor?: THREE.ColorRepresentation;
  wingFreq?: number;
  motionStreak?: boolean;
}

export interface InsectSwarmUpdateOptions {
  spread?: number;
  shutterSec?: number;
}

export interface InsectSwarmHandle {
  group: THREE.Group;
  update: (
    t: number,
    center?: THREE.Vector3 | ((t: number) => THREE.Vector3),
    opts?: InsectSwarmUpdateOptions,
  ) => void;
  dispose: () => void;
}

function applyStreakShader(material: THREE.MeshStandardMaterial, floorAlpha = 0.55): void {
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => `${prevKey.call(material)}:insect-streak`;
  material.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aSharp;\nvarying float vSharp;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSharp = aSharp;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vSharp;")
      .replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP\ndiffuseColor *= texture2D(map, vMapUv, 3.0 * (1.0 - vSharp));\n#endif\ndiffuseColor.a *= max(vSharp, ${floorAlpha.toFixed(2)});`,
      );
  };
  material.alphaHash = true;
}

export const ANIMALS = { createInsectSwarm: "Insect swarm", createFishSchool: "Fish school" };

export function createInsectSwarm(opts: InsectSwarmOptions = {}): InsectSwarmHandle {
  const count = Math.max(1, Math.round(opts.count ?? 400));
  const baseRadius = opts.radius ?? 1.4;
  const bodyLength = opts.bodyLength ?? 0.02;
  const wingFreq = opts.wingFreq ?? 230;
  const motionStreak = opts.motionStreak ?? true;
  const rng = createRng(opts.seed ?? 1);

  const phases = new Float32Array(count * 3);
  const freqs = new Float32Array(count * 3);
  const radii = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    phases[i3] = rng() * Math.PI * 2;
    phases[i3 + 1] = rng() * Math.PI * 2;
    phases[i3 + 2] = rng() * Math.PI * 2;
    freqs[i3] = 1.6 + rng() * 2.2;
    freqs[i3 + 1] = 1.8 + rng() * 2.4;
    freqs[i3 + 2] = 1.5 + rng() * 2.1;
    radii[i] = (0.3 + 0.7 * Math.cbrt(rng())) * baseRadius;
  }

  const baseHex = `#${new THREE.Color(opts.color ?? "#c89228").getHexString()}`;
  const stripeHex = `#${new THREE.Color(opts.stripeColor ?? "#2a2826").getHexString()}`;

  const bodyTex = cachedCanvasTexture(`swarm:body:${baseHex}:${stripeHex}`, () =>
    createCanvasTexture(
      0.1,
      0.1,
      (ctx, w, h) => {
        const grad = ctx.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, stripeHex);
        grad.addColorStop(0.28, baseHex);
        grad.addColorStop(0.5, "#d6ab4c");
        grad.addColorStop(0.72, baseHex);
        grad.addColorStop(1, stripeHex);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = stripeHex;
        for (let i = 0; i < 4; i++) {
          ctx.fillRect(0, h * (0.14 + i * 0.2), w, h * 0.09);
        }
        ctx.fillStyle = "rgba(40,36,30,0.45)";
        ctx.fillRect(0, h * 0.82, w, h * 0.18);
      },
      { pxPerM: 640, maxPx: 128 },
    ),
  );

  const wingTex = cachedCanvasTexture("swarm:wing", () =>
    createCanvasTexture(
      0.08,
      0.04,
      (ctx, w, h) => {
        const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 1, w * 0.5, h * 0.5, w * 0.52);
        grad.addColorStop(0, "rgba(214,222,232,0.75)");
        grad.addColorStop(0.65, "rgba(182,196,216,0.45)");
        grad.addColorStop(1, "rgba(160,176,196,0.08)");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = "rgba(96,104,118,0.55)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(w * 0.1, h * 0.5);
        ctx.lineTo(w * 0.9, h * 0.5);
        ctx.moveTo(w * 0.35, h * 0.5);
        ctx.lineTo(w * 0.72, h * 0.18);
        ctx.moveTo(w * 0.45, h * 0.5);
        ctx.lineTo(w * 0.78, h * 0.82);
        ctx.stroke();
      },
      { pxPerM: 640, maxPx: 128 },
    ),
  );

  const dotTex = cachedCanvasTexture("swarm:dot", () =>
    createCanvasTexture(
      0.04,
      0.04,
      (ctx, w, h) => {
        const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 0, w * 0.5, h * 0.5, w * 0.5);
        grad.addColorStop(0, "rgba(255,255,255,1)");
        grad.addColorStop(0.5, "rgba(255,255,255,0.75)");
        grad.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      },
      { pxPerM: 400, maxPx: 64 },
    ),
  );

  const sharpness = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1);
  const chitinBase = pbrPaintedMetal({ color: "#c89228", roughness: 0.34, metalness: 0.55 });

  const bodyGeo = new THREE.CapsuleGeometry(bodyLength * 0.22, bodyLength * 0.56, 4, 8).rotateX(
    Math.PI * 0.5,
  );
  bodyGeo.setAttribute("aSharp", sharpness);
  const bodyMat = new THREE.MeshPhysicalMaterial({
    map: bodyTex,
    roughness: 0.34,
    metalness: 0.58,
    clearcoat: 0.75,
    clearcoatRoughness: 0.18,
  });
  borrowPbrDetailMaps(bodyMat, chitinBase);
  chitinBase.dispose();
  if (motionStreak) applyStreakShader(bodyMat);

  const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, count);
  bodies.name = "InsectBodies";
  bodies.castShadow = true;
  bodies.frustumCulled = false;

  const wingGeo = new THREE.PlaneGeometry(bodyLength * 0.9, bodyLength * 0.45).rotateX(
    -Math.PI * 0.5,
  );
  wingGeo.translate(0, bodyLength * 0.16, 0);
  wingGeo.setAttribute("aSharp", sharpness);
  const wingMat = new THREE.MeshPhysicalMaterial({
    map: wingTex,
    color: "#cfd6e0",
    roughness: 0.22,
    metalness: 0.15,
    iridescence: 0.85,
    iridescenceIOR: 1.38,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  if (motionStreak) applyStreakShader(wingMat, 0.25);

  const wings = new THREE.InstancedMesh(wingGeo, wingMat, count);
  wings.name = "InsectWings";
  wings.frustumCulled = false;

  const speckPos = new Float32Array(count * 3);
  const speckGeo = new THREE.BufferGeometry();
  speckGeo.setAttribute("position", new THREE.BufferAttribute(speckPos, 3));
  const speckMat = new THREE.PointsMaterial({
    map: dotTex,
    color: stripeHex,
    size: 3.0,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
  });
  const specks = new THREE.Points(speckGeo, speckMat);
  specks.name = "InsectSpecks";
  specks.frustumCulled = false;

  const group = new THREE.Group();
  group.name = "InsectSwarm";
  group.add(bodies, wings, specks);
  shadowed(bodies, { cast: true, receive: false });

  const defaultCenter = new THREE.Vector3(0, 1.2, 0);
  const pNow = new THREE.Vector3();
  const pPrev = new THREE.Vector3();
  const vel = new THREE.Vector3();
  const forward = new THREE.Vector3(0, 0, 1);
  const dir = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const wingQuat = new THREE.Quaternion();
  const wingRoll = new THREE.Quaternion();
  const xAxis = new THREE.Vector3(1, 0, 0);
  const scaleVec = new THREE.Vector3();
  const m4 = new THREE.Matrix4();

  const sampleLocal = (i: number, time: number, spread: number, out: THREE.Vector3): THREE.Vector3 => {
    const i3 = i * 3;
    const r = radii[i]! * spread;
    const pa = phases[i3]!;
    const pb = phases[i3 + 1]!;
    const pc = phases[i3 + 2]!;
    const fa = freqs[i3]!;
    const fb = freqs[i3 + 1]!;
    const fc = freqs[i3 + 2]!;
    return out.set(
      (Math.sin(time * fa + pa) * 0.7 + Math.sin(time * fb * 2.3 + pc) * 0.3) * r,
      (Math.sin(time * fb + pb) * 0.55 + Math.sin(time * fc * 1.7 + pa) * 0.25) * r,
      (Math.sin(time * fc + pc) * 0.7 + Math.sin(time * fa * 1.9 + pb) * 0.3) * r,
    );
  };

  const update = (
    t: number,
    center: THREE.Vector3 | ((t: number) => THREE.Vector3) = defaultCenter,
    updateOpts: InsectSwarmUpdateOptions = {},
  ) => {
    const spread = Math.max(1e-4, updateOpts.spread ?? 1);
    const shutterSec = Math.max(0, updateOpts.shutterSec ?? 1 / 120);
    const dt = 0.008;
    const cNow = typeof center === "function" ? center(t) : center;
    const cPrev = typeof center === "function" ? center(t - dt) : center;
    const sharpArr = sharpness.array as Float32Array;
    const speckAttr = speckGeo.getAttribute("position") as THREE.BufferAttribute;

    for (let i = 0; i < count; i++) {
      sampleLocal(i, t, spread, pNow).add(cNow);
      sampleLocal(i, t - dt, spread, pPrev).add(cPrev);
      vel.subVectors(pNow, pPrev).divideScalar(dt);
      const speed = vel.length();

      if (speed > 1e-5) {
        dir.copy(vel).divideScalar(speed);
        quat.setFromUnitVectors(forward, dir);
      } else {
        quat.identity();
      }

      const travel = motionStreak ? speed * shutterSec : 0;
      const stretch = Math.min(8, 1 + travel / Math.max(1e-4, bodyLength));
      sharpArr[i] = 1 / stretch;

      scaleVec.set(1, 1, Math.max(1e-4, stretch));
      m4.compose(pNow, quat, scaleVec);
      bodies.setMatrixAt(i, m4);

      const flap = Math.sin(t * wingFreq + phases[i * 3]!) * 0.45;
      wingRoll.setFromAxisAngle(xAxis, flap);
      wingQuat.copy(quat).multiply(wingRoll);
      scaleVec.set(1, 1, Math.max(1e-4, 0.7 + stretch * 0.3));
      m4.compose(pNow, wingQuat, scaleVec);
      wings.setMatrixAt(i, m4);

      speckPos[i * 3] = pNow.x;
      speckPos[i * 3 + 1] = pNow.y;
      speckPos[i * 3 + 2] = pNow.z;
    }

    bodies.instanceMatrix.needsUpdate = true;
    wings.instanceMatrix.needsUpdate = true;
    sharpness.needsUpdate = true;
    speckAttr.needsUpdate = true;
  };

  update(0);

  return {
    group,
    update,
    dispose: () => {
      bodyGeo.dispose();
      wingGeo.dispose();
      speckGeo.dispose();
      bodyMat.dispose();
      wingMat.dispose();
      speckMat.dispose();
      bodies.dispose();
      wings.dispose();
    },
  };
}

export interface TrafficLaneSpec {
  x: number;
  dirZ: 1 | -1;
  zMin: number;
  zMax: number;
  speed: number;
  count: number;
  stopZ?: number;
  redWindows?: readonly (readonly [number, number])[];
}

export interface TrafficFlowOptions {
  seed?: number;
  minGap?: number;
  brakeDistance?: number;
  brakeEmissive?: number;
}

export interface TrafficFlowHandle {
  group: THREE.Group;
  update: (t: number) => { braking: boolean[] };
  dispose: () => void;
}

interface BakedLane {
  x: number;
  dirZ: 1 | -1;
  zMin: number;
  zMax: number;
  span: number;
  speed: number;
  count: number;
  hz: number;
  steps: number;
  sTable: Float32Array;
  brakeTable: Uint8Array;
  objs: THREE.Object3D[];
  lampMats: THREE.MeshStandardMaterial[];
}

function posMod(v: number, m: number): number {
  const r = v % m;
  return r < 0 ? r + m : r;
}

export function createTrafficFlow(
  lanes: readonly TrafficLaneSpec[],
  vehicles: readonly THREE.Object3D[],
  opts: TrafficFlowOptions = {},
): TrafficFlowHandle {
  if (vehicles.length === 0) {
    throw new Error("createTrafficFlow requires at least 1 vehicle template");
  }

  const rng = createRng(opts.seed ?? 1);
  const minGap = opts.minGap ?? 2.0;
  const defaultBrakeDist = opts.brakeDistance;
  const brakeEmissive = opts.brakeEmissive ?? 2.8;

  const group = new THREE.Group();
  group.name = "TrafficFlow";

  const templates = vehicles.map((tpl) => {
    tpl.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(tpl);
    const sz = bb.isEmpty() ? new THREE.Vector3(1.8, 1.5, 4.2) : bb.getSize(new THREE.Vector3());
    return { tpl, length: Math.max(1.0, sz.z), width: Math.max(0.8, sz.x), height: Math.max(0.8, sz.y), minZ: bb.isEmpty() ? -2.1 : bb.min.z };
  });

  const bakedLanes: BakedLane[] = [];
  const hz = 60;
  const dt = 1 / hz;
  let lampGeo: THREE.BoxGeometry | null = null;

  for (let laneIdx = 0; laneIdx < lanes.length; laneIdx++) {
    const spec = lanes[laneIdx]!;
    const zMin = Math.min(spec.zMin, spec.zMax);
    const zMax = Math.max(spec.zMin, spec.zMax);
    const span = Math.max(1, zMax - zMin);
    const count = Math.max(0, Math.round(spec.count));
    const speed = Math.max(0, spec.speed);
    const redWindows = spec.redWindows ?? [];
    let maxRedT = 0;
    for (const [, r1] of redWindows) {
      if (r1 > maxRedT) maxRedT = r1;
    }
    const bakeDuration = Math.max(40, maxRedT + 15);
    const steps = Math.ceil(bakeDuration * hz) + 1;

    const sTable = new Float32Array(steps * Math.max(1, count));
    const brakeTable = new Uint8Array(steps * Math.max(1, count));
    const objs: THREE.Object3D[] = [];
    const lampMats: THREE.MeshStandardMaterial[] = [];

    if (count > 0) {
      const slot = span / count;
      const carS = new Float64Array(count);
      const carV = new Float64Array(count);
      const carLen = new Float64Array(count);

      for (let i = 0; i < count; i++) {
        const tmplIdx = Math.floor(rng() * templates.length) % templates.length;
        const tmpl = templates[tmplIdx]!;
        carLen[i] = tmpl.length;
        const jitter = Math.min(slot * 0.15, Math.max(0, (slot - tmpl.length - minGap) * 0.3));
        carS[i] = i * slot + (rng() - 0.5) * jitter;
        carV[i] = speed;

        const inst = new THREE.Group();
        const body = tmpl.tpl.clone();
        markBorrowedSubtree(body);
        inst.add(body);
        const lampMat = new THREE.MeshPhysicalMaterial({
          color: "#4a1c1c",
          emissive: "#ff2014",
          emissiveIntensity: 0,
          roughness: 0.2,
          clearcoat: 0.85,
          clearcoatRoughness: 0.1,
        });
        lampGeo ??= new THREE.BoxGeometry(0.18, 0.08, 0.02);
        for (const sx of [-1, 1]) {
          const lamp = new THREE.Mesh(lampGeo, lampMat);
          lamp.position.set(
            sx * (tmpl.width * 0.5 - 0.18),
            Math.min(0.95, tmpl.height * 0.42),
            tmpl.minZ - 0.01,
          );
          inst.add(lamp);
        }
        inst.rotation.y = spec.dirZ > 0 ? 0 : Math.PI;
        inst.position.set(spec.x, 0, zMin);
        group.add(inst);
        objs.push(inst);
        lampMats.push(lampMat);
      }

      const stopDist =
        spec.stopZ !== undefined
          ? posMod(spec.dirZ === 1 ? spec.stopZ - zMin : zMax - spec.stopZ, span)
          : null;
      const brakeDist = defaultBrakeDist ?? Math.max(4.5, speed * 1.4);
      const decelRate = Math.max(4.0, (speed * speed) / Math.max(1, brakeDist));
      const accelRate = Math.max(3.0, decelRate * 0.65);

      for (let step = 0; step < steps; step++) {
        const time = step * dt;
        const isRed = redWindows.some(([a, b]) => time >= a && time <= b);

        for (let i = 0; i < count; i++) {
          const idx = step * count + i;
          sTable[idx] = carS[i]!;

          let targetV = speed;
          if (isRed && stopDist !== null) {
            const distToStop = posMod(stopDist - carS[i]!, span);
            if (distToStop <= brakeDist) {
              const frac = THREE.MathUtils.clamp((distToStop - 0.15) / Math.max(0.5, brakeDist - 0.15), 0, 1);
              targetV = Math.min(targetV, speed * Math.sqrt(frac));
            }
          }

          if (count > 1) {
            const aheadIdx = (i + 1) % count;
            const aheadGap = posMod(carS[aheadIdx]! - carS[i]!, span) - carLen[aheadIdx]! * 0.5 - carLen[i]! * 0.5;
            if (aheadGap < minGap + brakeDist) {
              const frac = THREE.MathUtils.clamp((aheadGap - minGap) / Math.max(0.5, brakeDist), 0, 1);
              targetV = Math.min(targetV, speed * frac);
            }
          }

          const prevV = carV[i]!;
          const isBraking =
            targetV < prevV - 0.05 || (prevV < 0.25 && targetV < 0.25 && speed > 0.1);
          brakeTable[idx] = isBraking ? 1 : 0;

          if (step + 1 < steps) {
            let nextV = prevV;
            if (targetV < prevV) {
              nextV = Math.max(targetV, prevV - decelRate * dt);
            } else if (targetV > prevV) {
              nextV = Math.min(targetV, prevV + accelRate * dt);
            }
            nextV = THREE.MathUtils.clamp(nextV, 0, speed);
            carV[i] = nextV;
            carS[i] = carS[i]! + nextV * dt;
          }
        }
      }
    }

    bakedLanes.push({
      x: spec.x,
      dirZ: spec.dirZ,
      zMin,
      zMax,
      span,
      speed,
      count,
      hz,
      steps,
      sTable,
      brakeTable,
      objs,
      lampMats,
    });
  }

  const update = (t: number): { braking: boolean[] } => {
    const braking: boolean[] = [];

    for (const lane of bakedLanes) {
      if (lane.count === 0) continue;
      const clampedT = Math.max(0, t);
      const maxTime = (lane.steps - 1) / lane.hz;

      for (let i = 0; i < lane.count; i++) {
        let s: number;
        let isBraking = false;

        if (clampedT >= maxTime) {
          const lastIdx = (lane.steps - 1) * lane.count + i;
          s = lane.sTable[lastIdx]! + lane.speed * (clampedT - maxTime);
          isBraking = lane.brakeTable[lastIdx] === 1;
        } else {
          const f = clampedT * lane.hz;
          const k0 = Math.min(lane.steps - 2, Math.floor(f));
          const alpha = f - k0;
          const idx0 = k0 * lane.count + i;
          const idx1 = (k0 + 1) * lane.count + i;
          s = THREE.MathUtils.lerp(lane.sTable[idx0]!, lane.sTable[idx1]!, alpha);
          isBraking = lane.brakeTable[Math.min(lane.steps - 1, Math.round(f)) * lane.count + i] === 1;
        }

        if (t < 0) {
          s = lane.sTable[i]! + lane.speed * t;
          isBraking = false;
        }

        const modS = posMod(s, lane.span);
        const z = lane.dirZ === 1 ? lane.zMin + modS : lane.zMax - modS;
        const obj = lane.objs[i]!;
        obj.position.set(lane.x, 0, z);
        lane.lampMats[i]!.emissiveIntensity = isBraking ? brakeEmissive : 0;
        braking.push(isBraking);
      }
    }

    return { braking };
  };

  update(0);
  return {
    group: shadowed(group),
    update,
    dispose: () => disposeObject3D(group),
  };
}

export interface FishSchoolOptions {
  count?: number;
  heroCount?: number;
  heroScaleMin?: number;
  heroScaleMax?: number;
  center?: THREE.Vector3 | readonly [number, number, number];
  seed?: number;
  durationSec?: number;
  warmupSec?: number;
  color?: THREE.ColorRepresentation;
  heroColor?: THREE.ColorRepresentation;
}

export interface FishSchoolStats {
  count: number;
  heroCount: number;
  fixedDt: number;
  collisions: number;
  maxPenetration: number;
  minClearance: number;
  solverSweeps: number;
  maxCorrection: number;
  maxStepDisplacement: number;
  steps: number;
  recoveredSteps: number;
  seedAttempts: number;
}

export interface FishSchoolHandle {
  group: THREE.Group;
  mesh: THREE.InstancedMesh;
  stats: FishSchoolStats;
  update: (t: number) => void;
  dispose: () => void;
}

class FishSchoolSim {
  readonly count: number;
  readonly heroCount: number;
  readonly heroScaleMin: number;
  readonly heroScaleMax: number;
  readonly positions: Float32Array;
  readonly directions: Float32Array;
  readonly scales: Float32Array;
  readonly phases: Float32Array;
  readonly speeds: Float32Array;
  readonly hero: Uint8Array;
  readonly radii: Float32Array;
  readonly center: Float32Array;
  time = 0;
  readonly fixedDt = 1 / 60;
  private _seed: number;
  private readonly _old: Float32Array;
  private readonly _force: Float32Array;
  private readonly _cruise: Float32Array;
  private readonly _lane: Float32Array;
  private readonly _depth: Float32Array;
  private readonly _cellSize = 1.1;
  private _maxSmallRadius = 0;
  private readonly _gap = 0.004;
  private readonly _tolerance = 0.000008;
  private readonly _maxSweeps = 32;
  private _sweepPenetration = 0;
  private readonly _gridSize: number;
  private readonly _mask: number;
  private readonly _head: Int32Array;
  private readonly _next: Int32Array;
  private readonly _gx: Int32Array;
  private readonly _gy: Int32Array;
  private readonly _gz: Int32Array;
  private readonly _stamp: Uint32Array;
  private readonly _occupied: Int32Array;
  private _occupiedCount = 0;
  private _epoch = 1;
  private readonly _u: readonly [number, number, number];
  private readonly _v: readonly [number, number, number];
  private readonly _w: readonly [number, number, number];
  readonly stats: FishSchoolStats;

  constructor(opts: FishSchoolOptions = {}) {
    this.count = Math.max(1, Math.floor(opts.count ?? 160));
    this.heroCount = Math.min(this.count, Math.max(0, Math.floor(opts.heroCount ?? Math.min(8, Math.floor(this.count / 10)))));
    this.heroScaleMin = opts.heroScaleMin ?? 0.9;
    this.heroScaleMax = opts.heroScaleMax ?? 1.2;
    this.positions = new Float32Array(this.count * 3);
    this.directions = new Float32Array(this.count * 3);
    this.scales = new Float32Array(this.count);
    this.phases = new Float32Array(this.count);
    this.speeds = new Float32Array(this.count);
    this.hero = new Uint8Array(this.count);
    this.radii = new Float32Array(this.count);
    const c = opts.center;
    this.center = new Float32Array(
      c instanceof THREE.Vector3 ? [c.x, c.y, c.z] : c ? [c[0], c[1], c[2]] : [0, 1.5, 0],
    );
    this._seed = (opts.seed ?? 0x51ad1e) >>> 0;
    this._old = new Float32Array(this.count * 3);
    this._force = new Float32Array(this.count * 3);
    this._cruise = new Float32Array(this.count);
    this._lane = new Float32Array(this.count);
    this._depth = new Float32Array(this.count);
    let gs = 1;
    while (gs < this.count * 8) gs *= 2;
    this._gridSize = gs;
    this._mask = gs - 1;
    this._head = new Int32Array(gs);
    this._next = new Int32Array(this.count);
    this._gx = new Int32Array(gs);
    this._gy = new Int32Array(gs);
    this._gz = new Int32Array(gs);
    this._stamp = new Uint32Array(gs);
    this._occupied = new Int32Array(this.count);

    const rz = -0.25;
    const ry = 0.17;
    const cz = Math.cos(rz);
    const sz = Math.sin(rz);
    const cy = Math.cos(ry);
    const sy = Math.sin(ry);
    this._u = [cy * cz, sz, -sy * cz];
    this._v = [-cy * sz, cz, sy * sz];
    this._w = [sy, 0, cy];

    this.stats = {
      count: this.count,
      heroCount: this.heroCount,
      fixedDt: this.fixedDt,
      collisions: 0,
      maxPenetration: 0,
      minClearance: Infinity,
      solverSweeps: 0,
      maxCorrection: 0,
      maxStepDisplacement: 0,
      steps: 0,
      recoveredSteps: 0,
      seedAttempts: 0,
    };

    this._seedSchool();
    this._measure();
  }

  private _random(): number {
    this._seed = (this._seed + 0x6d2b79f5) >>> 0;
    let t = this._seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private _slot(x: number, y: number, z: number, create = false): number {
    let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & this._mask;
    while (this._stamp[slot] === this._epoch) {
      if (this._gx[slot] === x && this._gy[slot] === y && this._gz[slot] === z) return slot;
      slot = (slot + 1) & this._mask;
    }
    if (!create) return -1;
    this._stamp[slot] = this._epoch;
    this._gx[slot] = x;
    this._gy[slot] = y;
    this._gz[slot] = z;
    this._head[slot] = -1;
    this._occupied[this._occupiedCount++] = slot;
    return slot;
  }

  private _clearGrid(): void {
    this._occupiedCount = 0;
    this._epoch = (this._epoch + 1) >>> 0;
    if (!this._epoch) {
      this._stamp.fill(0);
      this._epoch = 1;
    }
  }

  private _insert(i: number): void {
    const k = i * 3;
    const p = this.positions;
    const h = this._cellSize;
    const slot = this._slot(Math.floor(p[k]! / h), Math.floor(p[k + 1]! / h), Math.floor(p[k + 2]! / h), true);
    this._next[i] = this._head[slot]!;
    this._head[slot] = i;
  }

  private _buildGrid(): void {
    this._clearGrid();
    for (let i = this.heroCount; i < this.count; i++) this._insert(i);
  }

  private _seedClear(i: number, x: number, y: number, z: number, clearance: number): boolean {
    const p = this.positions;
    const radius = this.radii[i]! + clearance;
    for (let j = 0; j < Math.min(i, this.heroCount); j++) {
      const k = j * 3;
      const dx = x - p[k]!;
      const dy = y - p[k + 1]!;
      const dz = z - p[k + 2]!;
      const r = radius + this.radii[j]!;
      if (dx * dx + dy * dy + dz * dz < r * r) return false;
    }
    const h = this._cellSize;
    const cx = Math.floor(x / h);
    const cy = Math.floor(y / h);
    const cz = Math.floor(z / h);
    const reach = Math.ceil((radius + 0.372) / h);
    for (let a = -reach; a <= reach; a++) {
      for (let b = -reach; b <= reach; b++) {
        for (let c = -reach; c <= reach; c++) {
          const slot = this._slot(cx + a, cy + b, cz + c);
          if (slot < 0) continue;
          for (let j = this._head[slot]!; j >= 0; j = this._next[j]!) {
            const k = j * 3;
            const dx = x - p[k]!;
            const dy = y - p[k + 1]!;
            const dz = z - p[k + 2]!;
            const r = radius + this.radii[j]!;
            if (dx * dx + dy * dy + dz * dz < r * r) return false;
          }
        }
      }
    }
    return true;
  }

  private _seedSchool(): void {
    const p = this.positions;
    const u = this._u;
    const v = this._v;
    const w = this._w;
    for (let i = 0; i < this.count; i++) {
      this.hero[i] = i < this.heroCount ? 1 : 0;
      this.scales[i] = this.hero[i]
        ? this.heroScaleMin + this._random() * (this.heroScaleMax - this.heroScaleMin)
        : 0.24 + Math.pow(this._random(), 1.5) * 0.24;
      this.radii[i] = 0.7 * this.scales[i]! + 0.035;
      if (i >= this.heroCount) this._maxSmallRadius = Math.max(this._maxSmallRadius, this.radii[i]!);
      this.phases[i] = this._random() * Math.PI * 2;
      this._cruise[i] = this.hero[i] ? 0.58 + this._random() * 0.28 : 0.38 + this._random() * 0.38;
      this.speeds[i] = this._cruise[i]!;
      this._lane[i] = 0.63 + this._random() * 0.57;
      this._depth[i] = (this._random() - 0.5) * 8.2;

      let placed = false;
      for (let attempt = 0; attempt < 12000; attempt++) {
        this.stats.seedAttempts++;
        const angle = this._random() * Math.PI * 2;
        const radial = Math.sqrt(0.48 * 0.48 + this._random() * (1.34 * 1.34 - 0.48 * 0.48));
        const depth = (this._random() - 0.5) * 11.6;
        const lx = Math.cos(angle) * 8 * radial + 0.45 * Math.sin(angle * 3);
        const ly = Math.sin(angle) * 6 * radial;
        const lz = depth + 0.45 * Math.sin(angle * 2);
        const x = this.center[0]! + u[0] * lx + v[0] * ly + w[0] * lz;
        const y = this.center[1]! + u[1] * lx + v[1] * ly + w[1] * lz;
        const z = this.center[2]! + u[2] * lx + v[2] * ly + w[2] * lz;
        if (!this._seedClear(i, x, y, z, 0.04)) continue;

        const k = i * 3;
        p[k] = x;
        p[k + 1] = y;
        p[k + 2] = z;
        let dx = -Math.sin(angle) * 8;
        let dy = Math.cos(angle) * 6;
        let dz = 0.55 * Math.sin(this.phases[i]!);
        const inv = 1 / Math.hypot(dx, dy, dz);
        dx *= inv;
        dy *= inv;
        dz *= inv;
        this.directions[k] = u[0] * dx + v[0] * dy + w[0] * dz;
        this.directions[k + 1] = u[1] * dx + v[1] * dy + w[1] * dz;
        this.directions[k + 2] = u[2] * dx + v[2] * dy + w[2] * dz;
        if (i >= this.heroCount) this._insert(i);
        placed = true;
        break;
      }
      if (!placed) {
        throw new Error(`FishSchool could not place fish ${i} without overlap`);
      }
    }
  }

  private _pair(i: number, j: number, mode: 0 | 1 | 2): void {
    const p = this.positions;
    const a = i * 3;
    const b = j * 3;
    let dx = p[a]! - p[b]!;
    let dy = p[a + 1]! - p[b + 1]!;
    let dz = p[a + 2]! - p[b + 2]!;
    const rs = this.radii[i]! + this.radii[j]!;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (mode === 0) {
      const range = rs + 0.32;
      if (d2 >= range * range) return;
      const d = Math.sqrt(Math.max(d2, 1e-12));
      const near = Math.max(0, (range - d) / (range - rs));
      const strength = (Math.min(3, near * near) * 0.92) / d;
      const f = this._force;
      f[a]! += dx * strength;
      f[a + 1]! += dy * strength;
      f[a + 2]! += dz * strength;
      f[b]! -= dx * strength;
      f[b + 1]! -= dy * strength;
      f[b + 2]! -= dz * strength;
      return;
    }
    if (mode === 1 && d2 >= (rs + this._gap) * (rs + this._gap)) return;
    const d = Math.sqrt(d2);
    const clearance = d - rs;
    if (mode === 2) {
      if (clearance < this.stats.minClearance) this.stats.minClearance = clearance;
      if (clearance < -this._tolerance) this.stats.collisions++;
      if (-clearance > this.stats.maxPenetration) this.stats.maxPenetration = -clearance;
      return;
    }
    const penetration = rs + this._gap - d;
    if (penetration <= this._tolerance) return;
    if (penetration > this._sweepPenetration) this._sweepPenetration = penetration;
    if (d > 1e-8) {
      const inv = 1 / d;
      dx *= inv;
      dy *= inv;
      dz *= inv;
    } else {
      const angle = ((i * 16807 + j * 48271) % 65536) * ((Math.PI * 2) / 65536);
      dx = Math.cos(angle);
      dy = Math.sin(angle);
      dz = 0;
    }
    const shift = penetration * 0.5001;
    p[a]! += dx * shift;
    p[a + 1]! += dy * shift;
    p[a + 2]! += dz * shift;
    p[b]! -= dx * shift;
    p[b + 1]! -= dy * shift;
    p[b + 2]! -= dz * shift;
    if (shift > this.stats.maxCorrection) this.stats.maxCorrection = shift;
  }

  private _pairs(mode: 0 | 1 | 2): void {
    for (let cell = 0; cell < this._occupiedCount; cell++) {
      const slot = this._occupied[cell]!;
      const head = this._head[slot]!;
      for (let i = head; i >= 0; i = this._next[i]!) {
        for (let j = this._next[i]!; j >= 0; j = this._next[j]!) {
          this._pair(i, j, mode);
        }
      }
      const x = this._gx[slot]!;
      const y = this._gy[slot]!;
      const z = this._gz[slot]!;
      for (let dx = 0; dx <= 1; dx++) {
        for (let dy = dx === 0 ? 0 : -1; dy <= 1; dy++) {
          for (let dz = dx === 0 && dy === 0 ? 1 : -1; dz <= 1; dz++) {
            const other = this._slot(x + dx, y + dy, z + dz);
            if (other < 0) continue;
            for (let i = head; i >= 0; i = this._next[i]!) {
              for (let j = this._head[other]!; j >= 0; j = this._next[j]!) {
                this._pair(i, j, mode);
              }
            }
          }
        }
      }
    }

    const p = this.positions;
    const h = this._cellSize;
    for (let i = 0; i < this.heroCount; i++) {
      for (let j = i + 1; j < this.heroCount; j++) this._pair(i, j, mode);
      const k = i * 3;
      const cx = Math.floor(p[k]! / h);
      const cy = Math.floor(p[k + 1]! / h);
      const cz = Math.floor(p[k + 2]! / h);
      const reach = Math.ceil((this.radii[i]! + this._maxSmallRadius + 0.32) / h);
      for (let x = -reach; x <= reach; x++) {
        for (let y = -reach; y <= reach; y++) {
          for (let z = -reach; z <= reach; z++) {
            const slot = this._slot(cx + x, cy + y, cz + z);
            if (slot < 0) continue;
            for (let j = this._head[slot]!; j >= 0; j = this._next[j]!) {
              this._pair(i, j, mode);
            }
          }
        }
      }
    }
  }

  private _measure(): void {
    this.stats.collisions = 0;
    this.stats.maxPenetration = 0;
    this.stats.minClearance = Infinity;
    this._buildGrid();
    this._pairs(2);
  }

  advanceStep(): void {
    const dt = this.fixedDt;
    const p = this.positions;
    const d = this.directions;
    const f = this._force;
    const u = this._u;
    const v = this._v;
    const w = this._w;
    this._old.set(p);
    f.fill(0);
    this.stats.maxCorrection = 0;
    this.stats.maxStepDisplacement = 0;
    this._buildGrid();
    this._pairs(0);
    this.time += dt;

    for (let i = 0; i < this.count; i++) {
      const k = i * 3;
      const phase = this.phases[i]!;
      const px = p[k]! - this.center[0]!;
      const py = p[k + 1]! - this.center[1]!;
      const pz = p[k + 2]! - this.center[2]!;
      const lx = px * u[0] + py * u[1] + pz * u[2];
      const ly = px * v[0] + py * v[1] + pz * v[2];
      const lz = px * w[0] + py * w[1] + pz * w[2];
      const radial = Math.hypot(lx / 8, ly / 6);
      const angle = Math.atan2(ly / 6, lx / 8);
      const lane =
        this._lane[i]! + 0.12 * Math.sin(this.time * 0.13 + phase * 1.7) + 0.035 * Math.sin(angle * 3 + phase);
      const radialPull = Math.max(-0.6, Math.min(0.6, (lane - radial) * 1.15));
      const depthGoal = this._depth[i]! + 1.35 * Math.sin(angle * 1.7 + this.time * 0.12 + phase);
      let tx = -Math.sin(angle) * 1.1 + Math.cos(angle) * radialPull;
      let ty = Math.cos(angle) * 0.88 + Math.sin(angle) * radialPull;
      let tz = Math.max(-0.5, Math.min(0.5, (depthGoal - lz) * 0.13)) + 0.1 * Math.sin(this.time * 0.42 + phase);

      const desiredX = u[0] * tx + v[0] * ty + w[0] * tz + f[k]!;
      const desiredY = u[1] * tx + v[1] * ty + w[1] * tz + f[k + 1]!;
      const desiredZ = u[2] * tx + v[2] * ty + w[2] * tz + f[k + 2]!;
      const targetInv = 1 / Math.max(1e-8, Math.hypot(desiredX, desiredY, desiredZ));
      const blend = 1 - Math.exp(-dt * (this.hero[i] ? 1.0 : 1.65));
      tx = d[k]! + (desiredX * targetInv - d[k]!) * blend;
      ty = d[k + 1]! + (desiredY * targetInv - d[k + 1]!) * blend;
      tz = d[k + 2]! + (desiredZ * targetInv - d[k + 2]!) * blend;
      const inv = 1 / Math.max(1e-8, Math.hypot(tx, ty, tz));
      d[k] = tx * inv;
      d[k + 1] = ty * inv;
      d[k + 2] = tz * inv;

      const pressure = Math.hypot(f[k]!, f[k + 1]!, f[k + 2]!);
      const speedGoal =
        (this._cruise[i]! * (0.9 + 0.1 * Math.sin(this.time * 0.55 + phase))) / (1 + pressure * 0.32);
      this.speeds[i]! += (speedGoal - this.speeds[i]!) * (1 - Math.exp(-dt * 2.8));
      const distance = this.speeds[i]! * dt;
      p[k]! += d[k]! * distance;
      p[k + 1]! += d[k + 1]! * distance;
      p[k + 2]! += d[k + 2]! * distance;
    }

    let sweeps = 0;
    for (; sweeps < this._maxSweeps; sweeps++) {
      this._buildGrid();
      this._sweepPenetration = 0;
      this._pairs(1);
      if (this._sweepPenetration <= this._tolerance) {
        sweeps++;
        break;
      }
    }
    this.stats.solverSweeps = sweeps;
    this._measure();
    if (this.stats.collisions > 0) {
      p.set(this._old);
      this.stats.recoveredSteps++;
      this._measure();
    }
    for (let i = 0; i < this.count; i++) {
      const k = i * 3;
      const moved = Math.hypot(p[k]! - this._old[k]!, p[k + 1]! - this._old[k + 1]!, p[k + 2]! - this._old[k + 2]!);
      if (moved > this.stats.maxStepDisplacement) this.stats.maxStepDisplacement = moved;
    }
    this.stats.steps++;
  }
}

function buildFishMeshGeometry(): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(0.18, 1.0, 10, 4);
  geo.rotateX(Math.PI * 0.5);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const t = (z + 0.5);
    const taper = Math.sin(Math.PI * THREE.MathUtils.clamp(t, 0, 1));
    const tailFlare = z < -0.35 ? 1.45 : 1;
    pos.setX(i, pos.getX(i) * (0.55 * taper + 0.08) * (z < -0.35 ? 0.35 : 1));
    pos.setY(i, pos.getY(i) * (0.95 * taper + 0.08) * tailFlare);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export function createFishSchool(opts: FishSchoolOptions = {}): FishSchoolHandle {
  const sim = new FishSchoolSim(opts);
  const warmupSteps = Math.max(0, Math.round((opts.warmupSec ?? 0.5) * 60));
  for (let i = 0; i < warmupSteps; i++) sim.advanceStep();

  const count = sim.count;
  const hz = 60;
  const initialDuration = Math.max(1, opts.durationSec ?? 10);
  const maxBakeSteps = 120 * hz + 1;
  let capacitySteps = Math.min(maxBakeSteps, Math.ceil(initialDuration * hz) + 1);
  let bakedSteps = 0;
  let posTable = new Float32Array(capacitySteps * count * 3);
  let dirTable = new Float32Array(capacitySteps * count * 3);
  let upTable = new Float32Array(capacitySteps * count * 3);

  const bakePrevDir = new THREE.Vector3();
  const bakeCurrDir = new THREE.Vector3();
  const bakeUp = new THREE.Vector3();
  const bakeRef = new THREE.Vector3();
  const bakeRight = new THREE.Vector3();
  const bakeQuat = new THREE.Quaternion();
  const bakeWorldUp = new THREE.Vector3(0, 1, 0);
  const bakeWorldX = new THREE.Vector3(1, 0, 0);

  const recordCurrentStep = (): void => {
    const offset = bakedSteps * count * 3;
    posTable.set(sim.positions, offset);
    dirTable.set(sim.directions, offset);
    if (bakedSteps === 0) {
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        bakeCurrDir.set(sim.directions[i3]!, sim.directions[i3 + 1]!, sim.directions[i3 + 2]!);
        if (bakeCurrDir.lengthSq() < 1e-10) bakeCurrDir.set(0, 0, 1);
        else bakeCurrDir.normalize();
        bakeRef.copy(Math.abs(bakeCurrDir.y) < 0.9 ? bakeWorldUp : bakeWorldX);
        bakeRight.crossVectors(bakeRef, bakeCurrDir).normalize();
        bakeUp.crossVectors(bakeCurrDir, bakeRight).normalize();
        upTable[offset + i3] = bakeUp.x;
        upTable[offset + i3 + 1] = bakeUp.y;
        upTable[offset + i3 + 2] = bakeUp.z;
      }
    } else {
      const prevOffset = (bakedSteps - 1) * count * 3;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        bakePrevDir.set(dirTable[prevOffset + i3]!, dirTable[prevOffset + i3 + 1]!, dirTable[prevOffset + i3 + 2]!);
        if (bakePrevDir.lengthSq() < 1e-10) bakePrevDir.set(0, 0, 1);
        else bakePrevDir.normalize();
        bakeCurrDir.set(sim.directions[i3]!, sim.directions[i3 + 1]!, sim.directions[i3 + 2]!);
        if (bakeCurrDir.lengthSq() < 1e-10) bakeCurrDir.set(0, 0, 1);
        else bakeCurrDir.normalize();
        bakeUp.set(upTable[prevOffset + i3]!, upTable[prevOffset + i3 + 1]!, upTable[prevOffset + i3 + 2]!);
        bakeQuat.setFromUnitVectors(bakePrevDir, bakeCurrDir);
        bakeUp.applyQuaternion(bakeQuat);
        bakeUp.addScaledVector(bakeCurrDir, -bakeUp.dot(bakeCurrDir));
        if (bakeUp.lengthSq() < 1e-10) {
          bakeRef.copy(Math.abs(bakeCurrDir.y) < 0.9 ? bakeWorldUp : bakeWorldX);
          bakeRight.crossVectors(bakeRef, bakeCurrDir).normalize();
          bakeUp.crossVectors(bakeCurrDir, bakeRight);
        }
        bakeUp.normalize();
        upTable[offset + i3] = bakeUp.x;
        upTable[offset + i3 + 1] = bakeUp.y;
        upTable[offset + i3 + 2] = bakeUp.z;
      }
    }
    bakedSteps++;
  };

  recordCurrentStep();
  while (bakedSteps < capacitySteps) {
    sim.advanceStep();
    recordCurrentStep();
  }

  const ensureBakedUpTo = (tSec: number): void => {
    const targetStep = Math.min(maxBakeSteps - 1, Math.ceil(tSec * hz) + 1);
    if (targetStep < bakedSteps) return;
    if (targetStep >= capacitySteps) {
      let nextCap = capacitySteps;
      while (nextCap <= targetStep) nextCap = Math.min(maxBakeSteps, nextCap * 2);
      const nextPos = new Float32Array(nextCap * count * 3);
      nextPos.set(posTable);
      posTable = nextPos;
      const nextDir = new Float32Array(nextCap * count * 3);
      nextDir.set(dirTable);
      dirTable = nextDir;
      const nextUp = new Float32Array(nextCap * count * 3);
      nextUp.set(upTable);
      upTable = nextUp;
      capacitySteps = nextCap;
    }
    while (bakedSteps <= targetStep) {
      sim.advanceStep();
      recordCurrentStep();
    }
  };

  const fishGeo = buildFishMeshGeometry();
  const fishMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.28,
    metalness: 0.32,
    iridescence: 0.45,
    iridescenceIOR: 1.33,
    clearcoat: 0.4,
    clearcoatRoughness: 0.2,
  });

  const mesh = new THREE.InstancedMesh(fishGeo, fishMat, count);
  mesh.name = "FishSchoolInstanced";
  mesh.castShadow = true;
  mesh.frustumCulled = false;

  const baseColor = new THREE.Color(opts.color ?? "#5e7a94");
  const heroColor = new THREE.Color(opts.heroColor ?? "#8aa6bf");
  for (let i = 0; i < count; i++) {
    mesh.setColorAt(i, sim.hero[i] ? heroColor : baseColor);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const group = new THREE.Group();
  group.name = "FishSchool";
  group.add(mesh);
  shadowed(mesh, { cast: true, receive: false });

  const posScratch = new THREE.Vector3();
  const fwdScratch = new THREE.Vector3();
  const refScratch = new THREE.Vector3();
  const rightScratch = new THREE.Vector3();
  const upScratch = new THREE.Vector3();
  const m4Scratch = new THREE.Matrix4();
  const scaleScratch = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const worldX = new THREE.Vector3(1, 0, 0);

  const update = (t: number): void => {
    const safeT = Number.isFinite(t) ? Math.max(0, t) : 0;
    const maxSec = (maxBakeSteps - 1) / hz;
    const clampedT = Math.min(safeT, maxSec);
    ensureBakedUpTo(clampedT);

    const f = clampedT * hz;
    const k0 = Math.min(bakedSteps - 2, Math.floor(f));
    const k1 = Math.min(bakedSteps - 1, k0 + 1);
    const alpha = f - k0;
    const base0 = k0 * count * 3;
    const base1 = k1 * count * 3;

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const o0 = base0 + i3;
      const o1 = base1 + i3;

      posScratch.set(
        posTable[o0]! + (posTable[o1]! - posTable[o0]!) * alpha,
        posTable[o0 + 1]! + (posTable[o1 + 1]! - posTable[o0 + 1]!) * alpha,
        posTable[o0 + 2]! + (posTable[o1 + 2]! - posTable[o0 + 2]!) * alpha,
      );

      fwdScratch.set(
        dirTable[o0]! + (dirTable[o1]! - dirTable[o0]!) * alpha,
        dirTable[o0 + 1]! + (dirTable[o1 + 1]! - dirTable[o0 + 1]!) * alpha,
        dirTable[o0 + 2]! + (dirTable[o1 + 2]! - dirTable[o0 + 2]!) * alpha,
      );
      if (fwdScratch.lengthSq() < 1e-10) fwdScratch.set(0, 0, 1);
      else fwdScratch.normalize();

      upScratch.set(
        upTable[o0]! + (upTable[o1]! - upTable[o0]!) * alpha,
        upTable[o0 + 1]! + (upTable[o1 + 1]! - upTable[o0 + 1]!) * alpha,
        upTable[o0 + 2]! + (upTable[o1 + 2]! - upTable[o0 + 2]!) * alpha,
      );
      upScratch.addScaledVector(fwdScratch, -upScratch.dot(fwdScratch));
      if (upScratch.lengthSq() < 1e-10) {
        refScratch.copy(Math.abs(fwdScratch.y) < 0.9 ? worldUp : worldX);
        rightScratch.crossVectors(refScratch, fwdScratch).normalize();
        upScratch.crossVectors(fwdScratch, rightScratch);
      }
      upScratch.normalize();
      rightScratch.crossVectors(upScratch, fwdScratch).normalize();

      const s = sim.scales[i]!;
      m4Scratch.makeBasis(rightScratch, upScratch, fwdScratch);
      scaleScratch.set(s, s, s);
      m4Scratch.scale(scaleScratch);
      m4Scratch.setPosition(posScratch);
      mesh.setMatrixAt(i, m4Scratch);
    }

    mesh.instanceMatrix.needsUpdate = true;
  };

  update(0);

  return {
    group,
    mesh,
    stats: sim.stats,
    update,
    dispose: () => {
      fishGeo.dispose();
      fishMat.dispose();
      mesh.dispose();
      posTable = new Float32Array(0);
      dirTable = new Float32Array(0);
      upTable = new Float32Array(0);
    },
  };
}
