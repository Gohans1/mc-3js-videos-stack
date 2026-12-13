import * as THREE from "three";
import { createCanvasTexture } from "film-stage/canvas";
import { pbrPaintedMetal } from "./materials";
import { createRng, shadowed } from "./shared";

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

  const bodyTex = createCanvasTexture(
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
    { pxPerM: 640 },
  );

  const wingTex = createCanvasTexture(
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
    { pxPerM: 640 },
  );

  const dotTex = createCanvasTexture(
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
    { pxPerM: 400 },
  );

  const sharpness = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1);
  const chitinBase = pbrPaintedMetal({ color: "#c89228", roughness: 0.34, metalness: 0.55 });

  const bodyGeo = new THREE.CapsuleGeometry(bodyLength * 0.22, bodyLength * 0.56, 4, 8).rotateX(
    Math.PI * 0.5,
  );
  bodyGeo.setAttribute("aSharp", sharpness);
  const bodyMat = new THREE.MeshPhysicalMaterial({
    map: bodyTex,
    bumpMap: chitinBase.bumpMap,
    bumpScale: chitinBase.bumpScale,
    roughness: 0.34,
    metalness: 0.58,
    clearcoat: 0.75,
    clearcoatRoughness: 0.18,
  });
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
      bodyTex.dispose();
      wingTex.dispose();
      dotTex.dispose();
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
        inst.add(body);
        const lampMat = new THREE.MeshPhysicalMaterial({
          color: "#4a1c1c",
          emissive: "#ff2014",
          emissiveIntensity: 0,
          roughness: 0.2,
          clearcoat: 0.85,
          clearcoatRoughness: 0.1,
        });
        for (const sx of [-1, 1]) {
          const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.02), lampMat);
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
  return { group: shadowed(group), update };
}
