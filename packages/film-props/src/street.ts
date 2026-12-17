import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { metreUv } from "film-stage/assets";
import { type CanvasDraw, createCanvasTexture } from "film-stage/canvas";
import { box } from "film-stage/set-kit";
import {
  borrowPbrDetailMaps,
  getBundledTexture,
  pbrCeramic,
  pbrConcrete,
  pbrFabric,
  pbrMetal,
  pbrPaintedMetal,
  pbrPlastic,
  pbrRubber,
  pbrWood,
  whenBundledTextureReady,
} from "./materials";
import {
  cachedCanvasTexture,
  createRng,
  disposeObject3D,
  markOwnedTexture,
  shadowed,
} from "./shared";

function cloneOwnedTexture<T extends THREE.Texture>(source: T): T {
  const tex = source.clone() as T;
  const ud: Record<string, unknown> = { ...tex.userData };
  delete ud.shared;
  delete ud.cached;
  delete ud.isPersistent;
  tex.userData = ud;
  return markOwnedTexture(tex);
}

export interface UtilityPoleOptions {
  height?: number;
  crossarms?: number;
  transformer?: boolean;
  hazardSleeve?: boolean;
  seed?: number;
}

export function createUtilityPole(opts: UtilityPoleOptions = {}): THREE.Group {
  const height = opts.height ?? 11;
  const crossarms = Math.max(0, Math.round(opts.crossarms ?? 2));
  const transformer = opts.transformer ?? true;
  const hazardSleeve = opts.hazardSleeve ?? true;
  const seed = opts.seed ?? 1;
  const rng = createRng(seed);

  const group = new THREE.Group();
  group.name = "UtilityPole";

  const concrete = pbrConcrete({
    color: "#88867e",
    repeat: [2, Math.max(2, Math.round(height / 1.5))],
    roughness: 0.88,
    seed,
  });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.19, height, 24), concrete);
  shaft.position.y = height * 0.5;
  group.add(shaft);

  const footing = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.225, 0.16, 20), concrete);
  footing.position.y = 0.08;
  group.add(footing);

  let steelMat: THREE.MeshStandardMaterial | null = null;
  const getSteel = (): THREE.MeshStandardMaterial =>
    (steelMat ??= pbrMetal({
      color: "#8a9096",
      roughness: 0.38,
      metalness: 0.84,
      repeat: [3, 1],
      resolution: 256,
    }));
  let insulatorMat: THREE.MeshPhysicalMaterial | null = null;
  const getInsulator = (): THREE.MeshPhysicalMaterial =>
    (insulatorMat ??= pbrCeramic({
      color: "#ccc7bc",
      roughness: 0.22,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
      resolution: 256,
    }));

  for (let a = 0; a < crossarms; a++) {
    const y = height - 0.6 - a * 0.8;
    if (y <= 1.2) continue;
    const armSteel = getSteel();
    const armInsulator = getInsulator();
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 0.08), armSteel);
    arm.position.y = y;
    group.add(arm);

    const clamp = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 16), armSteel);
    clamp.position.y = y;
    group.add(clamp);

    for (const sx of [-1, 1]) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.025, 0.025), armSteel);
      brace.position.set(sx * 0.32, y - 0.2, 0.045);
      brace.rotation.z = sx * 0.62;
      group.add(brace);
    }

    for (const x of [-0.75, 0, 0.75]) {
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.08, 10), armSteel);
      pin.position.set(x, y + 0.06, 0);
      const skirtA = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.054, 0.036, 14), armInsulator);
      skirtA.position.set(x, y + 0.11, 0);
      const skirtB = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.046, 0.036, 14), armInsulator);
      skirtB.position.set(x, y + 0.15, 0);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.036, 0.045, 14), armInsulator);
      cap.position.set(x, y + 0.19, 0);
      group.add(pin, skirtA, skirtB, cap);
    }
  }

  if (transformer && height > 4) {
    const ty = Math.max(3, height - 2.7);
    const canMat = pbrPaintedMetal({
      color: "#687076",
      roughness: 0.44,
      metalness: 0.24,
      repeat: [2, 2],
      resolution: 256,
    });
    const finMat = pbrPaintedMetal({
      color: "#4e555c",
      roughness: 0.48,
      metalness: 0.28,
      resolution: 256,
    });
    const bushingMat = pbrCeramic({
      color: "#6e4230",
      roughness: 0.2,
      clearcoat: 0.92,
      resolution: 128,
    });

    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.8, 20), canMat);
    can.position.set(0, ty, 0.4);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.255, 0.255, 0.05, 20), finMat);
    lid.position.set(0, ty + 0.42, 0.4);
    const hanger = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.24), getSteel());
    hanger.position.set(0, ty + 0.08, 0.18);
    group.add(can, lid, hanger);

    for (const sx of [-1, 1]) {
      for (let f = -1; f <= 1; f++) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.56, 0.015), finMat);
        fin.position.set(sx * 0.24, ty - 0.04, 0.4 + f * 0.08);
        group.add(fin);
      }
      const bush = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.034, 0.18, 12), bushingMat);
      bush.position.set(sx * 0.1, ty + 0.52, 0.4);
      group.add(bush);
    }
  }

  if (hazardSleeve && height > 1.5) {
    const stripesTex = cachedCanvasTexture("street:pole-hazard", () =>
      createCanvasTexture(
        1.26,
        1.1,
        (ctx, w, h) => {
          ctx.fillStyle = "#cfa828";
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = "#28282c";
          const band = h * 0.09;
          for (let k = -12; k < 24; k++) {
            ctx.beginPath();
            ctx.moveTo(k * band * 2, h);
            ctx.lineTo(k * band * 2 + band, h);
            ctx.lineTo(k * band * 2 + band + h, 0);
            ctx.lineTo(k * band * 2 + h, 0);
            ctx.fill();
          }
          for (let i = 0; i < 240; i++) {
            ctx.fillStyle = `rgba(68,62,50,${(0.06 + rng() * 0.14).toFixed(3)})`;
            ctx.fillRect(rng() * w, h * (0.45 + rng() * 0.55), 2 + rng() * 14, 1 + rng() * 3);
          }
        },
        { pxPerM: 320, maxPx: 512 },
      ),
    );
    const sleeveBase = pbrPlastic({ color: "#cfa828", roughness: 0.48, repeat: [2, 2], resolution: 256 });
    const sleeve = new THREE.Mesh(
      new THREE.CylinderGeometry(0.198, 0.206, 1.1, 32, 1, true),
      new THREE.MeshStandardMaterial({
        map: stripesTex,
        bumpMap: sleeveBase.bumpMap,
        bumpScale: sleeveBase.bumpScale,
        roughnessMap: sleeveBase.roughnessMap,
        roughness: 1.0,
      }),
    );
    sleeveBase.dispose();
    sleeve.position.y = 0.58;
    group.add(sleeve);

    for (const sy of [0.12, 1.08]) {
      const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.208, 0.208, 0.024, 24), getSteel());
      strap.position.y = sy;
      group.add(strap);
    }
  }

  return shadowed(group);
}


export interface StreetLampOptions {
  height?: number;
  armLength?: number;
  emissiveColor?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  poleColor?: THREE.ColorRepresentation;
}

export function createStreetLamp(opts: StreetLampOptions = {}): THREE.Group {
  const height = opts.height ?? 7;
  const armLength = opts.armLength ?? 1.4;
  const emissiveColor = opts.emissiveColor ?? "#fff1d8";
  const emissiveIntensity = Math.min(1.8, opts.emissiveIntensity ?? 1.8);
  const poleMat = pbrPaintedMetal({
    color: opts.poleColor ?? "#363a40",
    roughness: 0.42,
    metalness: 0.28,
    repeat: [1, 6],
  });
  const collarMat = pbrMetal({
    color: "#8a9096",
    roughness: 0.36,
    metalness: 0.86,
    resolution: 256,
  });

  const group = new THREE.Group();
  group.name = "StreetLamp";

  const basePlinth = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.22, 8), poleMat);
  basePlinth.position.y = 0.11;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.08, height - 0.22, 16), poleMat);
  pole.position.y = 0.22 + (height - 0.22) * 0.5;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.105, 0.06, 14), collarMat);
  collar.position.y = 0.25;
  group.add(basePlinth, pole, collar);

  const arm = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.046, armLength, 12).rotateX(Math.PI * 0.5),
    poleMat,
  );
  arm.position.set(0, height - 0.05, armLength * 0.5);
  const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 0.14), collarMat);
  bracket.position.set(0, height - 0.06, 0.04);
  group.add(arm, bracket);

  const headZ = Math.max(0.25, armLength - 0.16);
  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.09, 0.54), poleMat);
  housing.position.set(0, height - 0.045, headZ);
  const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.035, 0.58), collarMat);
  shroud.position.set(0, height - 0.085, headZ);
  group.add(housing, shroud);

  const bulb = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.03, 0.48),
    new THREE.MeshPhysicalMaterial({
      color: "#d4d0c8",
      emissive: emissiveColor,
      emissiveIntensity,
      roughness: 0.18,
      clearcoat: 0.85,
      clearcoatRoughness: 0.1,
    }),
  );
  bulb.position.set(0, height - 0.105, headZ);
  group.add(bulb);
  return shadowed(group);
}


export type TrafficSignalPhase = "green" | "yellow" | "red";

export interface TrafficSignalOptions {
  orientation?: "horizontal" | "vertical";
  phase?: TrafficSignalPhase;
  poleHeight?: number;
  armLength?: number;
}

export interface TrafficSignalHandle {
  group: THREE.Group;
  setPhase: (phase: TrafficSignalPhase) => void;
}

export function createTrafficSignal(opts: TrafficSignalOptions = {}): TrafficSignalHandle {
  const orientation = opts.orientation ?? "horizontal";
  const poleHeight = opts.poleHeight ?? 5.4;
  const armLength = opts.armLength ?? 3.2;

  const group = new THREE.Group();
  group.name = "TrafficSignal";

  const steel = pbrPaintedMetal({
    color: "#4e535a",
    roughness: 0.42,
    metalness: 0.3,
    repeat: [1, 4],
  });
  const housingMat = pbrPaintedMetal({
    color: "#2d3035",
    roughness: 0.48,
    metalness: 0.2,
    repeat: [2, 2],
  });
  const clampMat = pbrMetal({
    color: "#8a9096",
    roughness: 0.34,
    metalness: 0.88,
    resolution: 256,
  });

  const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.06, 16), clampMat);
  flange.position.y = 0.03;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.11, poleHeight, 16), steel);
  pole.position.y = poleHeight * 0.5;
  const arm = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.068, armLength, 14).rotateZ(Math.PI * 0.5),
    steel,
  );
  arm.position.set(armLength * 0.5, poleHeight - 0.35, 0);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.16, 14), clampMat);
  collar.position.set(0, poleHeight - 0.35, 0);
  group.add(flange, pole, arm, collar);

  const head = new THREE.Group();
  const isHoriz = orientation === "horizontal";
  const hw = isHoriz ? 1.25 : 0.38;
  const hh = isHoriz ? 0.38 : 1.25;
  box(hw, hh, 0.22, housingMat, [-hw * 0.5, -hh * 0.5, -0.11], head);
  box(hw + 0.08, hh + 0.08, 0.02, housingMat, [-(hw + 0.08) * 0.5, -(hh + 0.08) * 0.5, -0.01], head);

  const specs: { key: TrafficSignalPhase; color: string; emissive: string }[] = [
    { key: "green", color: "#286848", emissive: "#24d07a" },
    { key: "yellow", color: "#685428", emissive: "#f0b820" },
    { key: "red", color: "#642828", emissive: "#ff2a1a" },
  ];

  const lensMats = new Map<TrafficSignalPhase, THREE.MeshStandardMaterial>();
  const visorGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.16, 20, 1, true, -Math.PI * 0.55, Math.PI * 1.1);
  visorGeo.rotateX(Math.PI * 0.5);

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]!;
    const mat = new THREE.MeshPhysicalMaterial({
      color: spec.color,
      emissive: spec.emissive,
      emissiveIntensity: 0,
      roughness: 0.18,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
    });
    lensMats.set(spec.key, mat);
    const offset = isHoriz ? (-0.4 + i * 0.4) : (0.4 - i * 0.4);
    const lx = isHoriz ? offset : 0;
    const ly = isHoriz ? 0 : offset;

    const front = new THREE.Mesh(new THREE.CircleGeometry(0.125, 24), mat);
    front.position.set(lx, ly, 0.115);
    const frontVisor = new THREE.Mesh(visorGeo, housingMat);
    frontVisor.position.set(lx, ly, 0.18);

    const back = front.clone();
    back.rotation.y = Math.PI;
    back.position.z = -0.115;
    const backVisor = new THREE.Mesh(visorGeo, housingMat);
    backVisor.rotation.y = Math.PI;
    backVisor.position.set(lx, ly, -0.18);

    head.add(front, frontVisor, back, backVisor);
  }

  head.position.set(armLength - 0.5, poleHeight - 0.15, 0);
  group.add(head);

  const setPhase = (phase: TrafficSignalPhase) => {
    for (const [key, mat] of lensMats) {
      mat.emissiveIntensity = key === phase ? 1.8 : 0;
    }
  };

  setPhase(opts.phase ?? "green");
  return { group: shadowed(group), setPhase };
}

export interface CurveMirrorOptions {
  height?: number;
  mirrorRadius?: number;
  postColor?: THREE.ColorRepresentation;
}

export function createCurveMirror(opts: CurveMirrorOptions = {}): THREE.Group {
  const height = opts.height ?? 3.1;
  const mirrorRadius = opts.mirrorRadius ?? 0.33;
  const postMat = pbrPaintedMetal({
    color: opts.postColor ?? "#d4541e",
    roughness: 0.38,
    metalness: 0.18,
    repeat: [1, 4],
  });
  const clampMat = pbrMetal({
    color: "#8a9096",
    roughness: 0.34,
    metalness: 0.88,
    resolution: 256,
  });

  const group = new THREE.Group();
  group.name = "CurveMirror";

  const baseCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.08, 16), clampMat);
  baseCollar.position.y = 0.04;
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.04, height, 14), postMat);
  post.position.y = height * 0.5;
  group.add(baseCollar, post);

  const mirrorY = Math.max(0.8, height - 0.05);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(mirrorRadius, 0.04, 10, 36), postMat);
  rim.position.set(0, mirrorY, 0.08);
  group.add(rim);

  const hood = new THREE.Mesh(
    new THREE.CylinderGeometry(
      mirrorRadius + 0.042,
      mirrorRadius + 0.042,
      0.16,
      32,
      1,
      true,
      -Math.PI * 0.48,
      Math.PI * 0.96,
    ).rotateX(Math.PI * 0.5),
    postMat,
  );
  hood.position.set(0, mirrorY, 0.14);
  group.add(hood);

  const backing = new THREE.Mesh(
    new THREE.CylinderGeometry(mirrorRadius * 0.96, mirrorRadius * 0.72, 0.06, 24).rotateX(Math.PI * 0.5),
    postMat,
  );
  backing.position.set(0, mirrorY, 0.04);
  group.add(backing);

  const sphereR = mirrorRadius / Math.sin(0.38);
  const glass = new THREE.Mesh(
    new THREE.SphereGeometry(sphereR, 32, 12, 0, Math.PI * 2, 0, 0.38).rotateX(Math.PI * 0.5),
    new THREE.MeshStandardMaterial({ color: "#d6dde2", roughness: 0.03, metalness: 0.98 }),
  );
  glass.position.set(0, mirrorY, 0.08 - sphereR * Math.cos(0.38));
  group.add(glass);

  box(0.07, 0.44, 0.07, clampMat, [-0.035, mirrorY - 0.25, -0.035], group);
  return shadowed(group);
}


export interface TrafficConeOptions {
  height?: number;
  color?: THREE.ColorRepresentation;
  baseColor?: THREE.ColorRepresentation;
}

export function createTrafficCone(opts: TrafficConeOptions = {}): THREE.Group {
  const height = opts.height ?? 0.7;
  const coneHex = `#${new THREE.Color(opts.color ?? "#d4521e").getHexString()}`;
  const baseMat = pbrRubber({
    color: opts.baseColor ?? "#2c2e32",
    roughness: 0.84,
    repeat: [2, 2],
  });

  const group = new THREE.Group();
  group.name = "TrafficCone";

  const baseH = 0.042;
  const baseW = Math.max(0.24, height * 0.52);
  const octBase = new THREE.Mesh(
    new THREE.CylinderGeometry(baseW * 0.52, baseW * 0.56, baseH, 8).rotateY(Math.PI / 8),
    baseMat,
  );
  octBase.position.y = baseH * 0.5;
  group.add(octBase);

  const stepR = Math.max(0.085, height * 0.195);
  const stepCollar = new THREE.Mesh(new THREE.CylinderGeometry(stepR * 0.96, stepR * 1.08, 0.025, 24), baseMat);
  stepCollar.position.y = baseH + 0.0125;
  group.add(stepCollar);

  const bandsTex = cachedCanvasTexture(`street:cone:${height}:${coneHex}`, () =>
    createCanvasTexture(
      0.5,
      height,
      (ctx, w, h) => {
        ctx.fillStyle = coneHex;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#d4d4ce";
        ctx.fillRect(0, h * 0.18, w, h * 0.13);
        ctx.fillRect(0, h * 0.45, w, h * 0.13);
        ctx.strokeStyle = "rgba(180,180,176,0.45)";
        ctx.lineWidth = 2;
        for (let y = Math.floor(h * 0.18); y < h * 0.31; y += 6) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
        for (let y = Math.floor(h * 0.45); y < h * 0.58; y += 6) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
      },
      { pxPerM: 220, maxPx: 256 },
    ),
  );

  const pvcBase = pbrPlastic({ color: opts.color ?? "#d4521e", roughness: 0.42, repeat: [2, 2], resolution: 256 });
  const bodyH = height - baseH;
  const topR = Math.max(0.02, height * 0.036);
  const botR = Math.max(0.08, height * 0.185);
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(topR, botR, bodyH, 24, 1, false),
    new THREE.MeshStandardMaterial({
      map: bandsTex,
      bumpMap: pvcBase.bumpMap,
      bumpScale: pvcBase.bumpScale,
      roughnessMap: pvcBase.roughnessMap,
      roughness: 1.0,
    }),
  );
  pvcBase.dispose();
  body.position.y = baseH + bodyH * 0.5;
  group.add(body);

  return shadowed(group);
}


export interface BarricadeOptions {
  width?: number;
  height?: number;
  stripeColor?: THREE.ColorRepresentation;
  legColor?: THREE.ColorRepresentation;
}

export function createBarricade(opts: BarricadeOptions = {}): THREE.Group {
  const width = opts.width ?? 1.3;
  const height = opts.height ?? 0.85;
  const stripeHex = `#${new THREE.Color(opts.stripeColor ?? "#d2ad28").getHexString()}`;
  const legMat = opts.legColor !== undefined
    ? pbrPaintedMetal({ color: opts.legColor, roughness: 0.42, metalness: 0.3, repeat: [1, 3], resolution: 256 })
    : pbrMetal({ color: "#8a9096", roughness: 0.36, metalness: 0.86, repeat: [1, 3], resolution: 256 });
  const footMat = pbrRubber({ color: "#2c2e32", roughness: 0.84, resolution: 256 });

  const group = new THREE.Group();
  group.name = "Barricade";

  const splay = 0.34;
  const legThick = 0.035;
  const legLen = (height - legThick * Math.sin(splay)) / Math.cos(splay);
  const legCenterY = (legLen * Math.cos(splay) + legThick * Math.sin(splay)) * 0.5;
  const legOffsetZ = (legLen * 0.35) * Math.sin(splay);
  const legX = width * 0.45;

  for (const x of [-legX, legX]) {
    for (const s of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(legThick, legLen, legThick), legMat);
      leg.position.set(x, legCenterY, s * legOffsetZ);
      leg.rotation.x = s * splay;
      group.add(leg);

      const foot = new THREE.Mesh(new THREE.BoxGeometry(legThick + 0.012, 0.032, legThick + 0.012), footMat);
      foot.position.set(x, 0.016, s * (legOffsetZ + (legLen * 0.5 - 0.016) * Math.sin(splay)));
      group.add(foot);
    }
    const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.06, 12).rotateZ(Math.PI * 0.5), legMat);
    hinge.position.set(x, height - 0.02, 0);
    group.add(hinge);
  }

  const stripesTex = cachedCanvasTexture(`street:barricade:${width}:${stripeHex}`, () =>
    createCanvasTexture(
      width,
      0.24,
      (ctx, w, h) => {
        ctx.fillStyle = stripeHex;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#28282c";
        for (let x = -h; x < w + h; x += h * 1.1) {
          ctx.beginPath();
          ctx.moveTo(x, h);
          ctx.lineTo(x + h * 0.55, h);
          ctx.lineTo(x + h * 1.1, 0);
          ctx.lineTo(x + h * 0.55, 0);
          ctx.fill();
        }
        ctx.strokeStyle = "rgba(40,40,44,0.35)";
        ctx.lineWidth = 4;
        ctx.strokeRect(2, 2, w - 4, h - 4);
      },
      { pxPerM: 280, maxPx: 512 },
    ),
  );

  const plankBase = pbrPaintedMetal({ color: opts.stripeColor ?? "#d2ad28", roughness: 0.48, repeat: [2, 1], resolution: 256 });
  const boardMat = new THREE.MeshStandardMaterial({
    map: stripesTex,
  });
  borrowPbrDetailMaps(boardMat, plankBase, { roughnessMap: true });
  plankBase.dispose();
  const board = new THREE.Mesh(new THREE.BoxGeometry(width, 0.24, 0.032), [
    legMat,
    legMat,
    legMat,
    legMat,
    boardMat,
    boardMat,
  ]);
  board.position.y = Math.max(0.2, height - 0.14);
  group.add(board);

  box(width * 0.92, 0.032, 0.032, legMat, [-width * 0.46, height * 0.35, -0.016], group);
  return shadowed(group);
}


export interface ScaffoldingBayOptions {
  width?: number;
  depth?: number;
  lifts?: number;
  liftHeight?: number;
  safetyNet?: boolean;
  openBays?: readonly number[];
  rolledSheet?: boolean;
  pleatedSheet?: boolean;
  tarpBay?: number;
  bannerText?: string;
  hazardPanel?: boolean;
  seed?: number;
}

export type ScaffoldingBayGroup = THREE.Group & {
  deckYs: number[];
};

function bayRuns(bays: number, openSet: ReadonlySet<number>, wantOpen: boolean): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i < bays; i++) {
    const match = openSet.has(i) === wantOpen;
    if (match && start < 0) start = i;
    if (!match && start >= 0) {
      runs.push([start, i - 1]);
      start = -1;
    }
  }
  if (start >= 0) runs.push([start, bays - 1]);
  return runs;
}

export function createScaffoldingBay(opts: ScaffoldingBayOptions = {}): ScaffoldingBayGroup {
  const width = opts.width ?? 3.6;
  const depth = opts.depth ?? 0.9;
  const lifts = Math.max(1, Math.round(opts.lifts ?? 3));
  const liftHeight = opts.liftHeight ?? 2.0;
  const safetyNet = opts.safetyNet ?? true;
  const pleatedSheet = opts.pleatedSheet ?? false;
  const rolledSheet = opts.rolledSheet ?? false;
  const hazardPanel = opts.hazardPanel ?? false;
  const totalHeight = lifts * liftHeight + 0.9;
  const seed = opts.seed ?? 1;

  const group = new THREE.Group();
  group.name = "ScaffoldingBay";

  const steel = pbrMetal({
    color: "#9ea4ab",
    roughness: 0.34,
    metalness: 0.86,
    repeat: [1, 4],
    resolution: 256,
  });
  const clampMat = pbrMetal({
    color: "#5b6067",
    roughness: 0.42,
    metalness: 0.84,
    resolution: 256,
  });
  const toeMat = pbrPaintedMetal({
    color: "#c99e28",
    roughness: 0.48,
    metalness: 0.15,
    repeat: [4, 1],
    resolution: 256,
  });
  const timberMat = pbrWood({
    color: "#8c6844",
    roughness: 0.68,
    repeat: [3, 1],
    seed,
  });
  const tubeGeo = new THREE.CylinderGeometry(0.024, 0.024, 1, 10);
  const clampGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.065, 10);
  const up = new THREE.Vector3(0, 1, 0);

  const addPipe = (a: THREE.Vector3, b: THREE.Vector3) => {
    const len = a.distanceTo(b);
    if (len < 1e-4) return;
    const m = new THREE.Mesh(tubeGeo, steel);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.scale.y = len;
    m.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize());
    group.add(m);
  };

  const bays = Math.max(1, Math.round(width / 1.8));
  const xs = Array.from({ length: bays + 1 }, (_, i) => -width * 0.5 + i * (width / bays));
  const openBaySet = new Set(
    (opts.openBays ?? []).map((b) => Math.max(0, Math.min(bays - 1, Math.round(b)))),
  );
  const zBack = -depth * 0.5;
  const zFront = depth * 0.5;

  for (const x of xs) {
    for (const z of [zBack, zFront]) {
      box(0.24, 0.05, 0.24, timberMat, [x - 0.12, 0, z - 0.12], group);
      const baseJack = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, 0.04, 10), clampMat);
      baseJack.position.set(x, 0.07, z);
      group.add(baseJack);
      addPipe(new THREE.Vector3(x, 0.05, z), new THREE.Vector3(x, totalHeight, z));
    }
  }

  const plankCount = Math.max(2, Math.floor((depth - 0.08) / 0.24));
  const plankWidth = (depth - 0.08 - (plankCount - 1) * 0.015) / plankCount;
  const deckYs: number[] = [];

  for (let l = 1; l <= lifts; l++) {
    const y = l * liftHeight;
    deckYs.push(y);
    for (const z of [zBack, zFront]) {
      addPipe(new THREE.Vector3(-width * 0.5, y, z), new THREE.Vector3(width * 0.5, y, z));
      for (const x of xs) {
        const coupler = new THREE.Mesh(clampGeo, clampMat);
        coupler.position.set(x, y, z);
        group.add(coupler);
      }
    }
    for (const x of xs) {
      addPipe(new THREE.Vector3(x, y, zBack), new THREE.Vector3(x, y, zFront));
    }
    addPipe(new THREE.Vector3(-width * 0.5, y + 0.45, zFront), new THREE.Vector3(width * 0.5, y + 0.45, zFront));
    addPipe(new THREE.Vector3(-width * 0.5, y + 0.9, zFront), new THREE.Vector3(width * 0.5, y + 0.9, zFront));

    for (let p = 0; p < plankCount; p++) {
      const pz = zBack + 0.04 + p * (plankWidth + 0.015);
      box(width, 0.04, plankWidth, timberMat, [-width * 0.5, y - 0.04, pz], group);
    }
    box(width, 0.15, 0.02, toeMat, [-width * 0.5, y, zFront - 0.05], group);
  }

  for (let i = 0; i + 1 < xs.length; i++) {
    if (openBaySet.has(i)) continue;
    addPipe(
      new THREE.Vector3(xs[i]!, 0.2, zFront),
      new THREE.Vector3(xs[i + 1]!, Math.min(totalHeight - 0.2, liftHeight * 2), zFront),
    );
  }

  const gateTop = Math.min(totalHeight - 0.35, liftHeight + 0.75);
  const sheetMeshes: THREE.Mesh[] = [];

  if (pleatedSheet) {
    const weaveTex = cachedCanvasTexture("street:scaffold-weave", () =>
      createCanvasTexture(
        1.8,
        1.8,
        (ctx, w, h) => {
          ctx.fillStyle = "#d0d2cc";
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = "rgba(216, 218, 212, 0.95)";
          ctx.lineWidth = 1.4;
          for (let i = 0; i < w; i += 4) {
            ctx.beginPath();
            ctx.moveTo(i, 0);
            ctx.lineTo(i, h);
            ctx.moveTo(0, i);
            ctx.lineTo(w, i);
            ctx.stroke();
          }
          ctx.fillStyle = "#c8cac4";
          ctx.fillRect(0, 0, w, 7);
          ctx.fillRect(0, 0, 7, h);
          ctx.fillStyle = "#8a8e8c";
          for (let y = 20; y < h; y += 45) ctx.fillRect(2, y, 4, 4);
        },
        { pxPerM: 220, maxPx: 512, repeat: [1, 1] },
      ),
    );
    const addPleatedPanel = (x0: number, x1: number, y0: number, y1: number) => {
      const sw = x1 - x0;
      const sh = y1 - y0;
      if (sw <= 0.05 || sh <= 0.05) return;
      const tex = cloneOwnedTexture(weaveTex);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(sw / 1.8, sh / 1.8);
      if (weaveTex.source.version === 0) tex.needsUpdate = true;
      const mat = new THREE.MeshStandardMaterial({
        color: "#c4c6c0",
        map: tex,
        roughness: 0.92,
        side: THREE.DoubleSide,
      });
      const geo = new THREE.PlaneGeometry(sw, sh, Math.max(6, Math.round(sw * 12)), 16);
      const pos = geo.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i);
        const py = pos.getY(i);
        const belly = 0.05 * Math.abs(Math.sin((px / 1.8) * Math.PI));
        const pleat = 0.022 * Math.sin(px * 9.5 + 0.7 * Math.sin(py * 1.3)) + 0.012 * Math.sin(px * 21 + py * 0.9);
        const sag = 0.018 * Math.sin(py * 3.4 + px * 1.1);
        pos.setZ(i, belly + pleat + sag);
      }
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = "ScaffoldingPleatedSheet";
      mesh.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, zFront + 0.06);
      group.add(mesh);
      sheetMeshes.push(mesh);
    };

    for (const [b0, b1] of bayRuns(bays, openBaySet, false)) {
      addPleatedPanel(xs[b0]!, xs[b1 + 1]!, 0.35, totalHeight);
    }
    for (const [b0, b1] of bayRuns(bays, openBaySet, true)) {
      addPleatedPanel(xs[b0]!, xs[b1 + 1]!, gateTop, totalHeight);
    }
  } else if (safetyNet) {
    const netTex = cachedCanvasTexture(`street:scaffold-net:${width}:${totalHeight}`, () =>
      createCanvasTexture(
        1.8,
        1.8,
        (ctx, w, h) => {
          ctx.fillStyle = "rgba(186, 192, 188, 0.35)";
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = "rgba(196, 200, 194, 0.92)";
          ctx.lineWidth = 1.6;
          for (let i = 0; i < w; i += 6) {
            ctx.beginPath();
            ctx.moveTo(i, 0);
            ctx.lineTo(i, h);
            ctx.moveTo(0, i);
            ctx.lineTo(w, i);
            ctx.stroke();
          }
        },
        { pxPerM: 180, maxPx: 512, repeat: [width / 1.8, totalHeight / 1.8] },
      ),
    );
    const netMat = new THREE.MeshStandardMaterial({
      map: netTex,
      roughness: 0.9,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    });
    const addNetPanel = (x0: number, x1: number, y0: number, y1: number) => {
      const nw = x1 - x0;
      const nh = y1 - y0;
      if (nw <= 0.05 || nh <= 0.05) return;
      const netGeo = new THREE.PlaneGeometry(nw, nh, Math.max(4, Math.round(nw / 0.45)), 6);
      const netPos = netGeo.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < netPos.count; i++) {
        netPos.setZ(i, 0.035 * Math.sin((netPos.getX(i) / 1.8) * Math.PI * 2) ** 2);
      }
      netGeo.computeVertexNormals();
      const net = new THREE.Mesh(netGeo, netMat);
      net.name = "ScaffoldingSafetyNet";
      net.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, zFront + 0.035);
      group.add(net);
    };

    if (openBaySet.size === 0) {
      addNetPanel(-width * 0.5, width * 0.5, 0.25, totalHeight - 0.05);
    } else {
      for (const [b0, b1] of bayRuns(bays, openBaySet, false)) {
        addNetPanel(xs[b0]!, xs[b1 + 1]!, 0.25, totalHeight - 0.05);
      }
      for (const [b0, b1] of bayRuns(bays, openBaySet, true)) {
        addNetPanel(xs[b0]!, xs[b1 + 1]!, gateTop, totalHeight - 0.05);
      }
    }
  }

  if (rolledSheet) {
    const rollMat = pbrFabric({ color: "#c4c6c0", roughness: 0.9, resolution: 128 });
    const rollRuns =
      openBaySet.size > 0
        ? bayRuns(bays, openBaySet, true)
        : [[Math.floor(bays * 0.5), Math.floor(bays * 0.5)] as [number, number]];
    for (const [b0, b1] of rollRuns) {
      const rx0 = xs[b0]!;
      const rx1 = xs[b1 + 1]!;
      const rLen = Math.max(0.2, rx1 - rx0 - 0.06);
      const roll = new THREE.Mesh(
        new THREE.CylinderGeometry(0.07, 0.07, rLen, 14).rotateZ(Math.PI * 0.5),
        rollMat,
      );
      roll.name = "ScaffoldingRolledSheet";
      roll.position.set((rx0 + rx1) * 0.5, gateTop - 0.05, zFront + 0.1);
      group.add(roll);
    }
  }

  if (opts.tarpBay !== undefined) {
    const tBay = Math.max(0, Math.min(bays - 1, Math.round(opts.tarpBay)));
    const tx0 = xs[tBay]!;
    const tx1 = xs[tBay + 1]!;
    const tw = Math.max(0.3, tx1 - tx0 - 0.08);
    const th = Math.max(0.8, totalHeight - 1.55);
    const tarpGeo = new THREE.PlaneGeometry(tw, th, 10, 8);
    const tp = tarpGeo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < tp.count; i++) {
      tp.setZ(i, 0.055 * Math.sin(tp.getX(i) * 4.1 + tp.getY(i) * 1.3));
    }
    tarpGeo.computeVertexNormals();
    const tarpMat = pbrFabric({
      color: "#2f6fb4",
      roughness: 0.58,
      side: THREE.DoubleSide,
      resolution: 128,
    });
    const tarp = new THREE.Mesh(tarpGeo, tarpMat);
    tarp.name = "ScaffoldingTarp";
    tarp.position.set((tx0 + tx1) * 0.5, 1.5 + th * 0.5, zFront + 0.16);
    group.add(tarp);
  }

  if (opts.bannerText) {
    const bw = Math.min(width * 0.85, 3.6);
    const bh = Math.min(0.9, Math.max(0.45, liftHeight * 0.45));
    const bannerTex = cachedCanvasTexture(`street:scaffold-banner:${bw}:${bh}:${opts.bannerText}`, () =>
      createCanvasTexture(
        bw,
        bh,
        (ctx, w, h) => {
          ctx.fillStyle = "#d4d4ce";
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = "#226c3a";
          const c = h * 0.5;
          const arm = h * 0.13;
          ctx.fillRect(h * 0.5 - arm, c - h * 0.36, arm * 2, h * 0.72);
          ctx.fillRect(h * 0.5 - h * 0.36, c - arm, h * 0.72, arm * 2);
          ctx.fillStyle = "#1c5a32";
          ctx.font = `bold ${Math.round(h * 0.46)}px sans-serif`;
          ctx.textBaseline = "middle";
          ctx.textAlign = "center";
          ctx.fillText(opts.bannerText!, (h + w) * 0.5, c);
        },
        { pxPerM: 280, maxPx: 1024 },
      ),
    );
    const bannerGeo = new THREE.PlaneGeometry(bw, bh, 36, 6);
    const bp = bannerGeo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < bp.count; i++) {
      bp.setZ(i, 0.012 * Math.sin(bp.getX(i) * 5.2 + bp.getY(i) * 1.7));
    }
    bannerGeo.computeVertexNormals();
    const bannerMat = new THREE.MeshStandardMaterial({
      color: "#cbccc6",
      map: bannerTex,
      roughness: 0.78,
    });
    const banner = new THREE.Mesh(bannerGeo, bannerMat);
    banner.name = "ScaffoldingBanner";
    banner.position.set(0, Math.min(totalHeight - bh * 0.6, Math.max(gateTop + bh * 0.6, liftHeight * 1.6)), zFront + 0.19);
    group.add(banner);
  }

  if (hazardPanel) {
    const bayW = width / bays;
    const hw = Math.min(1.15, bayW * 0.68);
    const hazardTex = cachedCanvasTexture(`street:scaffold-hazard:${hw}`, () =>
      createCanvasTexture(
        hw,
        hw,
        (ctx, w, h) => {
          ctx.fillStyle = "#cfa828";
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = "#28282c";
          for (let x = -h; x < w + h; x += w / 4) {
            ctx.beginPath();
            ctx.moveTo(x, h);
            ctx.lineTo(x + w / 8, h);
            ctx.lineTo(x + w / 8 + h, 0);
            ctx.lineTo(x + h, 0);
            ctx.fill();
          }
        },
        { pxPerM: 200, maxPx: 512 },
      ),
    );
    const panelMat = new THREE.MeshStandardMaterial({
      color: "#c8c6be",
      map: hazardTex,
      roughness: 0.62,
    });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(hw, hw), panelMat);
    panel.name = "ScaffoldingHazardPanel";
    panel.position.set(
      xs[bays]! - bayW * 0.5,
      Math.min(totalHeight - hw * 0.6, Math.max(gateTop + hw * 0.55, liftHeight * 1.1)),
      zFront + 0.19,
    );
    group.add(panel);
  }

  shadowed(group);
  for (const mesh of sheetMeshes) mesh.castShadow = false;

  const out = group as ScaffoldingBayGroup;
  out.deckYs = deckYs;
  out.userData.deckYs = deckYs;
  return out;
}

export interface SlattedParkBenchOptions {
  width?: number;
  depth?: number;
  seatHeight?: number;
  slatColor?: THREE.ColorRepresentation;
  ironColor?: THREE.ColorRepresentation;
  armrests?: boolean;
  centerArmrest?: boolean;
  seed?: number;
}

export interface SlattedParkBenchHandle {
  group: THREE.Group;
  seatY: number;
}

export function createSlattedParkBench(opts: SlattedParkBenchOptions = {}): SlattedParkBenchHandle {
  const width = Math.max(0.8, opts.width ?? 2.1);
  const depth = Math.max(0.35, opts.depth ?? 0.46);
  const seatY = Math.max(0.32, opts.seatHeight ?? 0.44);
  const armrests = opts.armrests ?? true;
  const centerArmrest = opts.centerArmrest ?? false;
  const seed = opts.seed ?? 1;

  const group = new THREE.Group();
  group.name = "SlattedParkBench";

  const slatMat = pbrWood({
    color: opts.slatColor ?? "#46574c",
    roughness: 0.56,
    repeat: [2, 1],
    seed,
  });
  const ironMat = pbrPaintedMetal({
    color: opts.ironColor ?? "#333b38",
    roughness: 0.48,
    metalness: 0.35,
    repeat: [1, 2],
    seed,
  });

  const addSlat = (
    w: number,
    h: number,
    d: number,
    plane: "xy" | "xz",
    x: number,
    y: number,
    z: number,
    lean = 0,
  ) => {
    const geo = metreUv(new RoundedBoxGeometry(w, h, d, 3, 0.007), plane);
    const mesh = new THREE.Mesh(geo, slatMat);
    mesh.position.set(x, y, z);
    mesh.rotation.x = lean;
    group.add(mesh);
  };

  const slatStep = depth / 4;
  const seatOffsetsY = [-0.008, -0.002, -0.003, 0.0];
  const seatTilts = [0.09, 0.02, -0.02, -0.06];
  for (let i = 0; i < 4; i++) {
    addSlat(
      width,
      0.036,
      slatStep - 0.013,
      "xz",
      0,
      seatY - 0.018 + seatOffsetsY[i]!,
      -slatStep * (i + 0.5),
      seatTilts[i]!,
    );
  }

  const backZ = -depth - 0.02;
  const backLean = -0.16;
  const backYs = [0.16, 0.285, 0.41];
  for (const by of backYs) {
    addSlat(
      width,
      0.088,
      0.03,
      "xy",
      0,
      seatY + by,
      backZ - by * Math.tan(-backLean),
      backLean,
    );
  }

  const insetX = Math.min(0.28, width * 0.18);
  const legXs = [-width * 0.5 + insetX, width * 0.5 - insetX];
  const legH = seatY - 0.036;
  const footH = 0.022;

  for (const lx of legXs) {
    box(0.06, legH - footH, 0.05, ironMat, [lx - 0.03, footH, -0.1], group);
    box(0.06, legH - footH, 0.05, ironMat, [lx - 0.03, footH, -depth], group);
    box(0.085, footH, 0.09, ironMat, [lx - 0.0425, 0, -0.12], group);
    box(0.085, footH, 0.09, ironMat, [lx - 0.0425, 0, -depth - 0.02], group);
    box(0.06, 0.045, depth + 0.02, ironMat, [lx - 0.03, seatY - 0.081, -depth - 0.01], group);

    const post = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.54, 0.032, 2, 0.005), ironMat);
    post.position.set(lx, seatY + 0.19, backZ - 0.026 - 0.2 * Math.tan(-backLean));
    post.rotation.x = backLean;
    group.add(post);
  }

  box(width - insetX * 2, 0.028, 0.028, ironMat, [-(width * 0.5 - insetX), seatY - 0.14, -depth * 0.5 - 0.014], group);

  const addArmrest = (ax: number) => {
    const armH = 0.19;
    const armLen = depth * 0.78;
    const armZ = -depth * 0.5 - 0.02;
    const topRail = new THREE.Mesh(new RoundedBoxGeometry(0.046, 0.028, armLen, 2, 0.008), ironMat);
    topRail.position.set(ax, seatY + armH, armZ);
    const frontPost = new THREE.Mesh(new RoundedBoxGeometry(0.034, armH, 0.034, 2, 0.006), ironMat);
    frontPost.position.set(ax, seatY + armH * 0.5, armZ + armLen * 0.42);
    const rearJoin = new THREE.Mesh(new RoundedBoxGeometry(0.034, 0.032, depth * 0.24, 2, 0.005), ironMat);
    rearJoin.position.set(ax, seatY + armH - 0.01, backZ + 0.02);
    group.add(topRail, frontPost, rearJoin);
  };

  if (armrests) {
    for (const lx of legXs) addArmrest(lx);
  }
  if (centerArmrest) {
    addArmrest(0);
  }

  return { group: shadowed(group), seatY };
}

export interface GuardRailOptions {
  height?: number;
  posts?: number;
  color?: THREE.ColorRepresentation;
}

export function createGuardRail(length: number, opts: GuardRailOptions = {}): THREE.Group {
  const height = opts.height ?? 0.85;
  const posts = Math.max(2, Math.round(opts.posts ?? Math.round(length / 2) + 1));
  const mat = pbrPaintedMetal({
    color: opts.color ?? "#cbc9c2",
    roughness: 0.4,
    metalness: 0.25,
    repeat: [Math.max(2, Math.round(length)), 1],
  });
  const boltMat = pbrMetal({
    color: "#8a9096",
    roughness: 0.3,
    metalness: 0.9,
    resolution: 256,
  });
  const reflectorMat = pbrPlastic({
    color: "#b82824",
    roughness: 0.22,
    resolution: 128,
  });

  const group = new THREE.Group();
  group.name = "GuardRail";

  for (let i = 0; i < posts; i++) {
    const x = -length * 0.5 + (i / (posts - 1)) * length;
    box(0.06, height, 0.06, mat, [x - 0.03, 0, -0.03], group);
    box(0.13, 0.016, 0.13, boltMat, [x - 0.065, 0, -0.065], group);
    box(0.072, 0.016, 0.072, mat, [x - 0.036, height, -0.036], group);
    const reflector = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.075, 0.012), reflectorMat);
    reflector.position.set(x, height * 0.74, 0.034);
    group.add(reflector);
  }

  for (const frac of [0.58, 0.9]) {
    const rail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, length, 10).rotateZ(Math.PI * 0.5),
      mat,
    );
    rail.position.set(0, height * frac, 0);
    group.add(rail);
    for (let i = 0; i < posts; i++) {
      const x = -length * 0.5 + (i / (posts - 1)) * length;
      const sleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(0.036, 0.036, 0.07, 10).rotateZ(Math.PI * 0.5),
        boltMat,
      );
      sleeve.position.set(x, height * frac, 0);
      group.add(sleeve);
    }
  }

  return shadowed(group);
}


export interface NeonSignOptions {
  color?: THREE.ColorRepresentation;
  width?: number;
  height?: number;
  vertical?: boolean;
  emissiveIntensity?: number;
  backing?: boolean;
  font?: string;
}

export function createNeonSign(text: string, opts: NeonSignOptions = {}): THREE.Group {
  const vertical = opts.vertical ?? false;
  const width = opts.width ?? (vertical ? 0.55 : Math.max(1.2, text.length * 0.38));
  const height = opts.height ?? (vertical ? Math.max(1.2, text.length * 0.44) : 0.65);
  const emissiveIntensity = Math.min(1.8, opts.emissiveIntensity ?? 1.6);
  const color = new THREE.Color(opts.color ?? "#7ae8ff");
  const hex = `#${color.getHexString()}`;
  const font = opts.font ?? "sans-serif";

  const group = new THREE.Group();
  group.name = "NeonSign";

  if (opts.backing ?? true) {
    const backingMat = pbrPaintedMetal({
      color: "#2b2e34",
      roughness: 0.48,
      metalness: 0.28,
      repeat: [2, 1],
    });
    const trimMat = pbrMetal({
      color: "#525760",
      roughness: 0.34,
      metalness: 0.86,
    });
    const bw = width + 0.08;
    const bh = height + 0.08;
    box(bw, bh, 0.05, backingMat, [-bw * 0.5, -bh * 0.5, -0.05], group);
    box(bw + 0.02, 0.02, 0.06, trimMat, [-(bw + 0.02) * 0.5, bh * 0.5 - 0.01, -0.052], group);
    box(bw + 0.02, 0.02, 0.06, trimMat, [-(bw + 0.02) * 0.5, -bh * 0.5 - 0.01, -0.052], group);
  }

  const tex = cachedCanvasTexture(`street:neon:${width}:${height}:${text}:${font}:${vertical}:${hex}`, () =>
    createCanvasTexture(
      width,
      height,
      (ctx, cw, ch) => {
        ctx.clearRect(0, 0, cw, ch);
        const size = vertical
          ? Math.min(cw * 0.72, (ch / Math.max(1, text.length)) * 0.82)
          : Math.min(ch * 0.68, (cw * 0.88) / Math.max(1, text.length * 0.65));
        ctx.font = `800 ${Math.round(size)}px ${font}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const chars = Array.from(new Intl.Segmenter().segment(text), (seg) => seg.segment);
        const spots: [string, number, number][] = vertical
          ? chars.map((ch2, i) => [ch2, cw * 0.5, (ch / chars.length) * (i + 0.5)])
          : [[text, cw * 0.5, ch * 0.5]];
        for (const [pass, alpha] of [
          [0, 1],
          [1, 0.65],
        ] as const) {
          ctx.shadowColor = hex;
          ctx.shadowBlur = pass ? 0 : 18;
          ctx.fillStyle = pass ? "#ffffff" : hex;
          ctx.globalAlpha = alpha;
          for (const [s, x, y] of spots) ctx.fillText(s, x, y);
        }
      },
      { pxPerM: 380, maxPx: 512 },
    ),
  );

  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshPhysicalMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: color,
      emissiveIntensity,
      transparent: true,
      alphaTest: 0.05,
      roughness: 0.16,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
    }),
  );
  face.position.z = 0.006;
  group.add(face);
  return group;
}

export interface AFrameSignOptions {
  width?: number;
  height?: number;
  draw?: CanvasDraw;
  title?: string;
  subtitle?: string;
  frameColor?: THREE.ColorRepresentation;
}

export function createAFrameSign(opts: AFrameSignOptions = {}): THREE.Group {
  const width = opts.width ?? 0.6;
  const height = opts.height ?? 0.9;
  const title = opts.title ?? "CAUTION";
  const subtitle = opts.subtitle ?? "WATCH YOUR STEP";
  const frameMat = pbrPaintedMetal({
    color: opts.frameColor ?? "#2c2f34",
    roughness: 0.44,
    metalness: 0.24,
    repeat: [1, 2],
    resolution: 64,
  });
  const hingeMat = pbrMetal({
    color: "#8a9096",
    roughness: 0.32,
    metalness: 0.88,
    resolution: 64,
  });

  const group = new THREE.Group();
  group.name = "AFrameSign";

  const drawFn: CanvasDraw =
    opts.draw ??
    ((ctx, w, h) => {
      ctx.fillStyle = "#d4d2ca";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#c42c24";
      ctx.fillRect(0, 0, w, h * 0.28);
      ctx.fillStyle = "#d8d6ce";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `bold ${Math.round(h * 0.13)}px sans-serif`;
      ctx.fillText(title, w * 0.5, h * 0.14);
      ctx.fillStyle = "#282828";
      ctx.font = `bold ${Math.round(h * 0.07)}px sans-serif`;
      ctx.fillText(subtitle, w * 0.5, h * 0.55);
      ctx.strokeStyle = "#323438";
      ctx.lineWidth = Math.max(4, w * 0.015);
      ctx.strokeRect(w * 0.03, h * 0.32, w * 0.94, h * 0.64);
    });

  const tex = opts.draw
    ? markOwnedTexture(createCanvasTexture(width, height, opts.draw, { pxPerM: 520, maxPx: 512 }))
    : cachedCanvasTexture(`street:aframe:${width}:${height}:${title}:${subtitle}`, () =>
        createCanvasTexture(width, height, drawFn, { pxPerM: 520, maxPx: 512 }),
      );
  const faceBase = pbrPlastic({ color: "#d4d2ca", roughness: 0.48, repeat: [2, 2], resolution: 64 });
  const faceMat = new THREE.MeshStandardMaterial({
    map: tex,
    bumpMap: faceBase.bumpMap,
    bumpScale: faceBase.bumpScale,
    roughnessMap: faceBase.roughnessMap,
    roughness: 1.0,
    side: THREE.FrontSide,
  });
  faceBase.dispose();

  const splay = 0.18;
  const leafH = height + 0.04;
  const pivotY = leafH * Math.cos(splay) + 0.02 * Math.sin(splay);

  for (const s of [1, -1]) {
    const leaf = new THREE.Group();
    box(width + 0.04, leafH, 0.02, frameMat, [-(width + 0.04) * 0.5, -leafH, -0.01], leaf);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(width, height), faceMat);
    face.position.set(0, -leafH * 0.5, 0.011);
    leaf.add(face);
    leaf.position.y = pivotY;
    leaf.rotation.y = s > 0 ? 0 : Math.PI;
    leaf.rotateX(-splay);
    group.add(leaf);
  }

  for (const sx of [-1, 1]) {
    const hinge = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.016, 0.05, 12).rotateZ(Math.PI * 0.5),
      hingeMat,
    );
    hinge.position.set(sx * (width * 0.44), pivotY, 0);
    group.add(hinge);
  }

  const stayLen = 2 * (leafH * 0.5) * Math.sin(splay);
  for (const sx of [-1, 1]) {
    const stay = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, stayLen), hingeMat);
    stay.position.set(sx * (width * 0.52), pivotY - leafH * 0.5 * Math.cos(splay), 0);
    group.add(stay);
  }

  return shadowed(group);
}


export interface SpeedHumpOptions {
  width?: number;
  length?: number;
  height?: number;
  kind?: "hump" | "table" | "cushion";
  cushionBlocks?: number;
  chevrons?: boolean;
  color?: THREE.ColorRepresentation;
  stripeColor?: THREE.ColorRepresentation;
}

export interface SpeedHumpHandle {
  group: THREE.Group;
  heightAt: (localX: number, localZ: number) => number;
}

export function createSpeedHump(opts: SpeedHumpOptions = {}): SpeedHumpHandle {
  const width = opts.width ?? 6.0;
  const length = opts.length ?? 3.7;
  const height = opts.height ?? 0.09;
  const kind = opts.kind ?? "hump";
  const cushionBlocks = Math.max(1, Math.round(opts.cushionBlocks ?? 3));
  const chevrons = opts.chevrons ?? true;
  const halfW = width * 0.5;
  const halfL = length * 0.5;

  const heightAt = (localX: number, localZ: number): number => {
    const ax = Math.abs(localX);
    const az = Math.abs(localZ);
    if (ax >= halfW || az >= halfL) return 0;

    let profileZ = 0;
    if (kind === "table") {
      const flatHalf = halfL * 0.55;
      profileZ = az <= flatHalf ? 1 : THREE.MathUtils.smoothstep(halfL - az, 0, halfL - flatHalf);
    } else {
      const c = Math.cos((Math.PI * localZ) / length);
      profileZ = c * c;
    }

    if (kind === "cushion") {
      const pitch = width / cushionBlocks;
      const padHalf = pitch * 0.34;
      const inPad = Math.abs(((localX + halfW) % pitch) - pitch * 0.5);
      if (inPad >= padHalf) return 0;
      const side = THREE.MathUtils.smoothstep(padHalf - inPad, 0, Math.min(0.15, padHalf * 0.4));
      return height * profileZ * side;
    }

    const gutterTaper = THREE.MathUtils.smoothstep(halfW - ax, 0, Math.min(0.45, halfW * 0.25));
    return height * profileZ * gutterTaper;
  };

  const baseHex = `#${new THREE.Color(opts.color ?? "#323438").getHexString()}`;
  const stripeHex = `#${new THREE.Color(opts.stripeColor ?? "#d4a62a").getHexString()}`;
  const rng = createRng(17);

  const tex = cachedCanvasTexture(
    `street:speedhump:${width}:${length}:${kind}:${cushionBlocks}:${chevrons}:${baseHex}:${stripeHex}`,
    () =>
      createCanvasTexture(
        width,
        length,
        (ctx, w, h) => {
          ctx.fillStyle = baseHex;
          ctx.fillRect(0, 0, w, h);
          for (let i = 0; i < 900; i++) {
            const g = Math.round(42 + rng() * 26);
            ctx.fillStyle = `rgba(${g},${g},${g + 2},0.28)`;
            ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 4, 1 + rng() * 4);
          }
          if (chevrons) {
            ctx.strokeStyle = stripeHex;
            ctx.lineWidth = Math.max(3, w * 0.018);
            const count = kind === "cushion" ? cushionBlocks : 3;
            const step = w / count;
            for (let i = 0; i < count; i++) {
              const cx = (i + 0.5) * step;
              const vw = step * 0.24;
              ctx.beginPath();
              ctx.moveTo(cx - vw, h * 0.72);
              ctx.lineTo(cx, h * 0.28);
              ctx.lineTo(cx + vw, h * 0.72);
              ctx.stroke();
            }
            for (let i = 0; i < 280; i++) {
              ctx.fillStyle = `rgba(48,48,52,${(0.18 + rng() * 0.28).toFixed(3)})`;
              ctx.fillRect(rng() * w, h * (0.2 + rng() * 0.6), 2 + rng() * 10, 1 + rng() * 4);
            }
          }
        },
        { pxPerM: 128, maxPx: 512 },
      ),
  );

  const segX = Math.max(24, Math.round(width * 10));
  const segZ = Math.max(16, Math.round(length * 10));
  const geo = new THREE.PlaneGeometry(width, length, segX, segZ).rotateX(-Math.PI * 0.5);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, heightAt(x, z));
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const rubberBase = pbrRubber({
    color: opts.color ?? "#323438",
    repeat: [Math.max(2, Math.round(width)), Math.max(2, Math.round(length))],
  });
  const humpMat = new THREE.MeshStandardMaterial({ map: tex });
  borrowPbrDetailMaps(humpMat, rubberBase, { roughnessMap: true, bumpScaleMultiplier: 1.4 });
  const mesh = new THREE.Mesh(geo, humpMat);
  rubberBase.dispose();
  mesh.name = "SpeedHump";
  const group = new THREE.Group();
  group.name = "SpeedHumpGroup";
  group.add(mesh);

  let studMat: THREE.MeshStandardMaterial | null = null;
  const studCount = kind === "cushion" ? cushionBlocks : 4;
  for (let i = 0; i < studCount; i++) {
    const sx = -halfW + ((i + 0.5) / studCount) * width;
    for (const sz of [-halfL * 0.68, halfL * 0.68]) {
      const y = heightAt(sx, sz);
      if (y <= 0.005) continue;
      studMat ??= pbrPlastic({ color: "#d4b448", roughness: 0.24, resolution: 128 });
      const stud = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.012, 0.05), studMat);
      stud.position.set(sx, y + 0.002, sz);
      group.add(stud);
    }
  }

  return { group: shadowed(group), heightAt };
}

export interface CatenaryWireOptions {
  sag?: number;
  radius?: number;
  color?: THREE.ColorRepresentation;
  segments?: number;
}

export function createCatenaryWire(
  from: THREE.Vector3,
  to: THREE.Vector3,
  opts: CatenaryWireOptions = {},
): THREE.Mesh {
  const dist = from.distanceTo(to);
  const sag = opts.sag ?? Math.max(0.12, dist * 0.04);
  const radius = opts.radius ?? 0.008;
  const segments = Math.max(8, Math.round(opts.segments ?? 24));

  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const p = new THREE.Vector3().lerpVectors(from, to, u);
    p.y -= sag * 4 * u * (1 - u);
    pts.push(p);
  }

  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, segments * 2, radius, 6, false);
  const mat = pbrRubber({
    color: opts.color ?? "#2c2e32",
    roughness: 0.72,
    repeat: [Math.max(4, Math.round(dist * 2)), 1],
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "CatenaryWire";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export interface RazorWireCoilOptions {
  radius?: number;
  turns?: number;
  wireRadius?: number;
  color?: THREE.ColorRepresentation;
  barbCount?: number;
}

export function createRazorWireCoil(
  length: number,
  opts: RazorWireCoilOptions = {},
): THREE.Group {
  const radius = opts.radius ?? 0.3;
  const turns = Math.max(2, Math.round(opts.turns ?? length / 0.22));
  const wireRadius = opts.wireRadius ?? 0.009;
  const mat = pbrMetal({
    color: opts.color ?? "#a4abb3",
    roughness: 0.26,
    metalness: 0.92,
    repeat: [Math.max(4, turns * 2), 1],
  });

  const steps = Math.max(48, turns * 18);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const x = -length * 0.5 + u * length;
    const a = u * turns * Math.PI * 2;
    const wob = 1 + 0.08 * Math.sin(a * 0.37);
    const r = radius * wob;
    const y = radius * 1.08 + wireRadius + r * Math.sin(a);
    const z = r * Math.cos(a);
    pts.push(new THREE.Vector3(x, Math.max(wireRadius, y), z));
  }

  const curve = new THREE.CatmullRomCurve3(pts);
  const coil = new THREE.Mesh(new THREE.TubeGeometry(curve, steps, wireRadius, 6, false), mat);
  coil.name = "RazorWireCoilMesh";

  const group = new THREE.Group();
  group.name = "RazorWireCoil";
  group.add(coil);

  const barbCount = Math.max(0, Math.round(opts.barbCount ?? turns * 4));
  if (barbCount > 0) {
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(-0.015, -0.004);
    bladeShape.lineTo(-0.006, -0.014);
    bladeShape.lineTo(0.006, -0.014);
    bladeShape.lineTo(0.015, -0.004);
    bladeShape.lineTo(0.015, 0.004);
    bladeShape.lineTo(0.006, 0.014);
    bladeShape.lineTo(-0.006, 0.014);
    bladeShape.lineTo(-0.015, 0.004);
    bladeShape.closePath();
    const barbGeo = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.0025,
      bevelEnabled: false,
    });
    barbGeo.center();
    const barbs = new THREE.InstancedMesh(barbGeo, mat, barbCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < barbCount; i++) {
      const u = (i + 0.5) / barbCount;
      const pt = curve.getPointAt(u);
      const tangent = curve.getTangentAt(u);
      dummy.position.copy(pt);
      dummy.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), tangent);
      dummy.rotateX(i * 0.8);
      dummy.updateMatrix();
      barbs.setMatrixAt(i, dummy.matrix);
    }
    barbs.instanceMatrix.needsUpdate = true;
    barbs.computeBoundingSphere();
    group.add(barbs);
  }

  return shadowed(group);
}

export interface UrbanRoadOptions {
  lanes?: 2 | 4;
  length?: number;
  laneWidth?: number;
  sidewalkWidth?: number;
  sidewalkHeight?: number;
  crosswalk?: boolean;
  crosswalkZ?: number;
  tactileStrip?: boolean;
  curbs?: boolean;
  seed?: number;
}

export interface UrbanRoadHandle {
  group: THREE.Group;
  roadWidth: number;
  sidewalkY: number;
  crosswalkZ: number;
  dispose: () => void;
}

function createFallbackPaversTexture(repeatX: number, repeatZ: number): THREE.CanvasTexture {
  const base = cachedCanvasTexture("street:fallback-pavers", () => {
    const t = createCanvasTexture(
      1.6,
      1.6,
      (ctx, w, h) => {
        ctx.fillStyle = "#8a8a86";
        ctx.fillRect(0, 0, w, h);
        const rows = 8;
        const cols = 4;
        const rh = h / rows;
        const cw = w / cols;
        for (let r = 0; r < rows; r++) {
          const offset = (r % 2) * cw * 0.5;
          for (let c = -1; c <= cols; c++) {
            const tone = 122 + ((r * 17 + c * 31) & 15);
            ctx.fillStyle = `rgb(${tone}, ${tone}, ${tone - 3})`;
            ctx.fillRect(c * cw + offset + 1, r * rh + 1, cw - 2, rh - 2);
          }
        }
      },
      { pxPerM: 128, maxPx: 512, repeat: [1, 1] },
    );
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    return t;
  });
  const tex = cloneOwnedTexture(base);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatZ);
  if (base.source.version === 0) tex.needsUpdate = true;
  return tex;
}

export function createUrbanRoad(opts: UrbanRoadOptions = {}): UrbanRoadHandle {
  const lanes = opts.lanes ?? 4;
  const length = Math.max(12, opts.length ?? 80);
  const laneWidth = Math.max(2.6, opts.laneWidth ?? 3.5);
  const roadWidth = lanes * laneWidth;
  const sidewalkWidth = Math.max(1.5, opts.sidewalkWidth ?? 4.2);
  const sidewalkY = Math.max(0.08, opts.sidewalkHeight ?? 0.16);
  const crosswalk = opts.crosswalk ?? true;
  const crosswalkZ = opts.crosswalkZ ?? 0;
  const tactileStrip = opts.tactileStrip ?? true;
  const curbs = opts.curbs ?? true;
  const seed = opts.seed ?? 1;

  const ownedTextures = new Set<THREE.Texture>();
  let disposed = false;

  const group = new THREE.Group();
  group.name = "UrbanRoad";

  const asphaltMat = pbrRubber({
    color: "#383a3e",
    roughness: 0.86,
    repeat: [Math.max(2, Math.round(roadWidth / 3)), Math.max(4, Math.round(length / 4))],
    resolution: 128,
    seed,
  });
  const roadMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(roadWidth, length).rotateX(-Math.PI * 0.5),
    asphaltMat,
  );
  roadMesh.name = "RoadAsphalt";
  roadMesh.position.y = 0;
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  const whitePaintMat = new THREE.MeshStandardMaterial({
    color: "#cacac4",
    roughness: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const yellowPaintMat = new THREE.MeshStandardMaterial({
    color: "#c89624",
    roughness: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  const addStripe = (
    w: number,
    l: number,
    x: number,
    z: number,
    mat: THREE.Material,
    name = "RoadLaneStripe",
    y = 0.003,
  ) => {
    if (l <= 0.02 || w <= 0.02) return;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l).rotateX(-Math.PI * 0.5), mat);
    m.name = name;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    group.add(m);
  };

  const crossDepth = 3.6;
  const cz0 = crosswalkZ - crossDepth * 0.5;
  const cz1 = crosswalkZ + crossDepth * 0.5;
  const addBrokenStripe = (w: number, x: number, zStart: number, zEnd: number, mat: THREE.Material) => {
    if (!crosswalk) {
      addStripe(w, zEnd - zStart, x, (zStart + zEnd) * 0.5, mat);
      return;
    }
    const gap0 = cz0 - 0.15;
    const gap1 = cz1 + 0.15;
    const b1 = Math.min(zEnd, gap0);
    if (b1 - zStart > 0.02) addStripe(w, b1 - zStart, x, (zStart + b1) * 0.5, mat);
    const a0 = Math.max(zStart, gap1);
    if (zEnd - a0 > 0.02) addStripe(w, zEnd - a0, x, (a0 + zEnd) * 0.5, mat);
  };

  if (lanes === 4) {
    addBrokenStripe(0.12, -0.1, -length * 0.5, length * 0.5, yellowPaintMat);
    addBrokenStripe(0.12, 0.1, -length * 0.5, length * 0.5, yellowPaintMat);
    for (const sx of [-1, 1] as const) {
      for (let z = -length * 0.5 + 2.5; z < length * 0.5 - 2.5; z += 10) {
        addBrokenStripe(0.12, sx * laneWidth, z - 2.25, z + 2.25, whitePaintMat);
      }
    }
  } else {
    addBrokenStripe(0.14, 0, -length * 0.5, length * 0.5, yellowPaintMat);
  }

  const halfRoad = roadWidth * 0.5;
  for (const sx of [-1, 1] as const) {
    addBrokenStripe(0.14, sx * (halfRoad - 0.25), -length * 0.5, length * 0.5, whitePaintMat);
  }

  if (crosswalk) {
    const crosswalkPaintMat = new THREE.MeshStandardMaterial({
      color: "#cacac4",
      roughness: 0.72,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    for (let x = -halfRoad + 0.65; x < halfRoad - 0.45; x += 0.9) {
      addStripe(0.45, crossDepth, x, crosswalkZ, crosswalkPaintMat, "RoadCrosswalkBar", 0.0036);
    }
    if (cz0 - 2.2 > -length * 0.5) {
      addStripe(halfRoad - 0.4, 0.38, -halfRoad * 0.5, cz0 - 2.0, crosswalkPaintMat, "RoadStopLine", 0.0036);
    }
    if (cz1 + 2.2 < length * 0.5) {
      addStripe(halfRoad - 0.4, 0.38, halfRoad * 0.5, cz1 + 2.0, crosswalkPaintMat, "RoadStopLine", 0.0036);
    }
  }

  const repX = Math.max(1, sidewalkWidth / 1.6);
  const repZ = Math.max(2, length / 1.6);
  const bundledPavers = getBundledTexture("sidewalk_pavers");
  let paverMap: THREE.Texture;
  if (bundledPavers) {
    paverMap = cloneOwnedTexture(bundledPavers);
    paverMap.wrapS = THREE.RepeatWrapping;
    paverMap.wrapT = THREE.RepeatWrapping;
    paverMap.repeat.set(repX, repZ);
    paverMap.anisotropy = 8;
    if (bundledPavers.source.version === 0) paverMap.needsUpdate = true;
  } else {
    paverMap = createFallbackPaversTexture(repX, repZ);
  }
  ownedTextures.add(paverMap);

  const paverMat = new THREE.MeshStandardMaterial({
    name: "SidewalkPavers",
    color: "#9a9a94",
    map: paverMap,
    roughness: 0.85,
  });

  if (!bundledPavers) {
    whenBundledTextureReady("sidewalk_pavers", (loaded) => {
      if (disposed) return;
      const cloned = cloneOwnedTexture(loaded);
      cloned.wrapS = THREE.RepeatWrapping;
      cloned.wrapT = THREE.RepeatWrapping;
      cloned.repeat.set(repX, repZ);
      cloned.anisotropy = 8;
      if (loaded.source.version === 0) cloned.needsUpdate = true;
      const prev = paverMat.map;
      if (prev && prev !== cloned) {
        ownedTextures.delete(prev);
        prev.dispose();
      }
      ownedTextures.add(cloned);
      paverMat.map = cloned;
      paverMat.needsUpdate = true;
    });
  }

  const curbMat = curbs ? pbrConcrete({ color: "#9c9a94", roughness: 0.82, resolution: 128, seed }) : null;
  const tactileMat = tactileStrip ? pbrPlastic({ color: "#c49c24", roughness: 0.62, resolution: 64 }) : null;
  const curbW = curbs ? 0.2 : 0;

  for (const sx of [-1, 1] as const) {
    const walkStart = sx > 0 ? halfRoad + curbW : -halfRoad - sidewalkWidth;
    const walkW = sidewalkWidth - curbW;
    box(walkW, sidewalkY, length, paverMat, [walkStart, 0, -length * 0.5], group);
    if (curbMat) {
      const curbX = sx > 0 ? halfRoad : -halfRoad - curbW;
      box(curbW, sidewalkY, length, curbMat, [curbX, 0, -length * 0.5], group);
    }
    if (tactileMat) {
      const stripX = sx > 0 ? halfRoad + sidewalkWidth - 0.9 : -halfRoad - sidewalkWidth + 0.6;
      box(0.3, 0.008, length, tactileMat, [stripX, sidewalkY, -length * 0.5], group);
      if (crosswalk) {
        const branchStart = sx > 0 ? halfRoad + curbW : -halfRoad - sidewalkWidth + 0.9;
        const branchLen = Math.max(0.2, sidewalkWidth - curbW - 0.9);
        box(branchLen, 0.008, 0.3, tactileMat, [branchStart, sidewalkY, crosswalkZ - 0.15], group);
      }
    }
  }

  shadowed(group);

  return {
    group,
    roadWidth,
    sidewalkY,
    crosswalkZ,
    dispose: () => {
      disposed = true;
      disposeObject3D(group, ownedTextures);
    },
  };
}

export interface NoticeBoardOptions {
  width?: number;
  height?: number;
  title?: string;
  rows?: number;
  cols?: number;
  frameColor?: THREE.ColorRepresentation;
  seed?: number;
}

export interface NoticeBoardHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createNoticeBoard(opts: NoticeBoardOptions = {}): NoticeBoardHandle {
  const width = Math.max(1.0, opts.width ?? 2.2);
  const boardH = Math.max(0.8, opts.height ?? 1.25);
  const boardBottomY = 0.85;
  const title = opts.title ?? "PUBLIC NOTICES";
  const rows = Math.max(1, Math.min(4, Math.round(opts.rows ?? 2)));
  const cols = Math.max(2, Math.min(6, Math.round(opts.cols ?? 4)));
  const seed = opts.seed ?? 1;
  const rng = createRng(seed);
  const ownedTextures = new Set<THREE.Texture>();

  const group = new THREE.Group();
  group.name = "NoticeBoard";

  const frameMat = pbrPaintedMetal({
    color: opts.frameColor ?? "#2f4a3a",
    roughness: 0.48,
    metalness: 0.35,
    resolution: 128,
    seed,
  });
  const corkMat = pbrWood({
    color: "#9a7852",
    roughness: 0.9,
    repeat: [2, 1],
    resolution: 128,
    seed,
  });
  const roofMat = pbrPaintedMetal({
    color: "#2b3f32",
    roughness: 0.45,
    metalness: 0.4,
    resolution: 64,
  });

  const totalH = boardBottomY + boardH + 0.28;
  for (const sx of [-1, 1] as const) {
    box(0.08, totalH, 0.08, frameMat, [sx * (width * 0.5) - 0.04, 0, -0.04], group);
  }
  box(width, boardH + 0.1, 0.06, frameMat, [-width * 0.5, boardBottomY - 0.05, -0.06], group);
  box(width - 0.1, boardH - 0.06, 0.02, corkMat, [-width * 0.5 + 0.05, boardBottomY - 0.02, 0], group);

  const roofMesh = new THREE.Mesh(new THREE.BoxGeometry(width + 0.28, 0.05, 0.44), roofMat);
  roofMesh.position.set(0, totalH, 0.05);
  roofMesh.rotation.x = 0.12;
  group.add(roofMesh);

  const headerTex = markOwnedTexture(
    createCanvasTexture(
      width - 0.16,
      0.16,
      (ctx, w, h) => {
      ctx.fillStyle = "#d2d0c8";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#1c3664";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `bold ${Math.round(h * 0.62)}px sans-serif`;
      ctx.fillText(title, w * 0.5, h * 0.52);
      },
      { pxPerM: 240, maxPx: 512 },
    ),
  );
  ownedTextures.add(headerTex);
  const header = new THREE.Mesh(
    new THREE.PlaneGeometry(width - 0.16, 0.16),
    new THREE.MeshStandardMaterial({ color: "#cccccc", map: headerTex, roughness: 0.6 }),
  );
  header.position.set(0, boardBottomY + boardH + 0.13, 0.035);
  group.add(header);

  const posterColors = ["#d4d0c6", "#c9d2d8", "#d8cea8", "#d2c2b4"];
  const accentColors = ["#b8342a", "#265288", "#2d6a42", "#c28c24"];
  const cellW = (width - 0.22) / cols;
  const cellH = (boardH - 0.16) / rows;
  const pw = Math.min(0.28, cellW * 0.78);
  const ph = Math.min(0.38, cellH * 0.8);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const bg = posterColors[idx % posterColors.length]!;
      const ac = accentColors[idx % accentColors.length]!;
      const pTex = markOwnedTexture(
        createCanvasTexture(
          pw,
          ph,
          (ctx, w, h) => {
          ctx.fillStyle = bg;
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = ac;
          ctx.fillRect(0, 0, w, h * 0.22);
          ctx.fillStyle = "#3c3e42";
          for (let line = 0; line < 4; line++) {
            ctx.fillRect(w * 0.12, h * (0.34 + line * 0.14), w * (0.5 + rng() * 0.25), h * 0.05);
          }
        },
        { pxPerM: 180, maxPx: 256 },
      ),
    );
      ownedTextures.add(pTex);
      const flyer = new THREE.Mesh(
        new THREE.PlaneGeometry(pw, ph),
        new THREE.MeshStandardMaterial({ color: "#cccccc", map: pTex, roughness: 0.82 }),
      );
      const px = -width * 0.5 + 0.11 + (c + 0.5) * cellW;
      const py = boardBottomY + 0.08 + (rows - 1 - r + 0.5) * cellH;
      flyer.position.set(px, py, 0.024 + (idx % 2) * 0.002);
      flyer.rotation.z = (rng() - 0.5) * 0.05;
      group.add(flyer);
    }
  }

  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface MonumentSignOptions {
  style?: "stone-pillar" | "tenant-monolith";
  title?: string;
  entries?: readonly string[];
  width?: number;
  height?: number;
  color?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  seed?: number;
}

export interface MonumentSignHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createMonumentSign(opts: MonumentSignOptions = {}): MonumentSignHandle {
  const style = opts.style ?? "stone-pillar";
  const width = Math.max(0.45, opts.width ?? (style === "stone-pillar" ? 0.72 : 1.1));
  const height = Math.max(1.2, opts.height ?? (style === "stone-pillar" ? 2.5 : 1.75));
  const depth = style === "stone-pillar" ? 0.34 : 0.25;
  const title = opts.title ?? (style === "stone-pillar" ? "CENTRAL PRECINCT" : "TOWER DIRECTORY");
  const entries = opts.entries ?? ["1F  LOBBY & RECEPTION", "2F  GENERAL OFFICES", "3F  EXECUTIVE SUITE", "4F  CONFERENCE HALL"];
  const seed = opts.seed ?? 1;
  const ownedTextures = new Set<THREE.Texture>();

  const group = new THREE.Group();
  group.name = style === "stone-pillar" ? "MonumentStonePillar" : "MonumentTenantMonolith";

  const bodyMat =
    style === "stone-pillar"
      ? pbrConcrete({ color: opts.color ?? "#8f8c86", roughness: 0.48, resolution: 128, seed })
      : pbrPaintedMetal({ color: opts.color ?? "#2e3136", roughness: 0.38, metalness: 0.45, resolution: 128, seed });

  box(width, height, depth, bodyMat, [-width * 0.5, 0, -depth * 0.5], group);

  if (style === "stone-pillar") {
    box(width + 0.08, 0.08, depth + 0.08, bodyMat, [-width * 0.5 - 0.04, 0, -depth * 0.5 - 0.04], group);
    const tex = markOwnedTexture(
      createCanvasTexture(
        width * 0.78,
        height * 0.82,
        (ctx, w, h) => {
        ctx.fillStyle = "#8a867e";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#28282a";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const chars = Array.from(
          new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(title),
          (s) => s.segment,
        ).slice(0, 14);
        const step = h / Math.max(1, chars.length);
        ctx.font = `bold ${Math.round(Math.min(w * 0.72, step * 0.82))}px serif`;
        chars.forEach((ch, idx) => ctx.fillText(ch, w * 0.5, step * (idx + 0.5)));
      },
      { pxPerM: 220, maxPx: 512 },
    ),
  );
    ownedTextures.add(tex);
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(width * 0.78, height * 0.82),
      new THREE.MeshStandardMaterial({ color: "#c8c6be", map: tex, roughness: 0.65 }),
    );
    face.position.set(0, height * 0.52, depth * 0.5 + 0.004);
    group.add(face);
  } else {
    const faceW = width * 0.86;
    const faceH = height * 0.66;
    const tex = markOwnedTexture(
      createCanvasTexture(
        faceW,
        faceH,
        (ctx, w, h) => {
        ctx.fillStyle = "#2a2d32";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#c8a85c";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `bold ${Math.round(h * 0.09)}px sans-serif`;
        ctx.fillText(title, w * 0.5, h * 0.12);
        ctx.fillStyle = "#d2d0c8";
        ctx.textAlign = "left";
        ctx.font = `bold ${Math.round(h * 0.068)}px sans-serif`;
        entries.slice(0, 6).forEach((line, i) => {
          ctx.fillText(line, w * 0.1, h * (0.28 + i * 0.12));
        });
      },
      { pxPerM: 240, maxPx: 512 },
    ),
  );
    ownedTextures.add(tex);
    const emissive = opts.emissiveIntensity ?? 0.5;
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(faceW, faceH),
      new THREE.MeshStandardMaterial({
        color: "#c8c8c4",
        map: tex,
        emissive: "#ffffff",
        emissiveMap: tex,
        emissiveIntensity: emissive,
        roughness: 0.4,
      }),
    );
    panel.position.set(0, height * 0.6, depth * 0.5 + 0.004);
    group.add(panel);
  }

  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface BicycleRackOptions {
  slots?: number;
  length?: number;
  color?: THREE.ColorRepresentation;
}

export function createBicycleRack(opts: BicycleRackOptions = {}): THREE.Group {
  const slots = Math.max(2, Math.round(opts.slots ?? 5));
  const length = Math.max(1.2, opts.length ?? slots * 0.68);
  const railMat = pbrMetal({
    color: opts.color ?? "#b4b9be",
    roughness: 0.28,
    metalness: 0.92,
    resolution: 128,
  });

  const group = new THREE.Group();
  group.name = "BicycleRack";

  for (const rz of [-0.22, 0.22]) {
    box(length, 0.032, 0.032, railMat, [-length * 0.5, 0, rz - 0.016], group);
  }

  const loopR = 0.24;
  const hoopGeo = new THREE.TorusGeometry(loopR, 0.018, 10, 20, Math.PI);
  for (let i = 0; i < slots; i++) {
    const x = -length * 0.5 + ((i + 0.5) / slots) * length;
    const hoop = new THREE.Mesh(hoopGeo, railMat);
    hoop.rotation.y = Math.PI * 0.5;
    hoop.position.set(x, 0.03, 0);
    group.add(hoop);

    for (const rz of [-0.22, 0.22]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.04, 10), railMat);
      leg.position.set(x, 0.02, rz);
      group.add(leg);
    }
  }

  return shadowed(group);
}

export interface TreeGrateOptions {
  style?: "tree-grate" | "manhole";
  size?: number;
  color?: THREE.ColorRepresentation;
}

export function createTreeGrate(opts: TreeGrateOptions = {}): THREE.Group {
  const style = opts.style ?? "tree-grate";
  const size = Math.max(0.4, opts.size ?? (style === "tree-grate" ? 1.2 : 0.68));
  const ironMat = pbrMetal({
    color: opts.color ?? "#3a3a38",
    roughness: 0.55,
    metalness: 0.72,
    resolution: 128,
  });

  const group = new THREE.Group();
  group.name = style === "tree-grate" ? "StreetTreeGrate" : "ManholeCover";

  if (style === "tree-grate") {
    const half = size * 0.5;
    const innerR = size * 0.22;
    const border = 0.06;
    box(size, 0.02, border, ironMat, [-half, 0, -half], group);
    box(size, 0.02, border, ironMat, [-half, 0, half - border], group);
    box(border, 0.02, size - border * 2, ironMat, [-half, 0, -half + border], group);
    box(border, 0.02, size - border * 2, ironMat, [half - border, 0, -half + border], group);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(innerR, innerR + 0.04, 24).rotateX(-Math.PI * 0.5),
      ironMat,
    );
    ring.position.y = 0.018;
    group.add(ring);

    const bars = 6;
    for (let i = 0; i < bars; i++) {
      const t = -half + border + ((i + 0.5) / bars) * (size - border * 2);
      if (Math.abs(t) < innerR * 0.85) continue;
      box(0.022, 0.016, size - border * 2, ironMat, [t - 0.011, 0.002, -half + border], group);
    }
  } else {
    const r = size * 0.5;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.03, r + 0.03, 0.016, 28), ironMat);
    rim.position.y = 0.008;
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.02, 28), ironMat);
    lid.position.y = 0.01;
    group.add(rim, lid);
  }

  return shadowed(group);
}
