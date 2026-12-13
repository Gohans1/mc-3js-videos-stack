import * as THREE from "three";
import { type CanvasDraw, createCanvasTexture } from "film-stage/canvas";
import { box } from "film-stage/set-kit";
import {
  pbrCeramic,
  pbrConcrete,
  pbrMetal,
  pbrPaintedMetal,
  pbrPlastic,
  pbrRubber,
  pbrWood,
} from "./materials";
import { createRng, shadowed } from "./shared";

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

  const steel = pbrMetal({
    color: "#8a9096",
    roughness: 0.38,
    metalness: 0.84,
    repeat: [3, 1],
    resolution: 256,
  });
  const insulatorMat = pbrCeramic({
    color: "#ccc7bc",
    roughness: 0.22,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
    resolution: 256,
  });

  for (let a = 0; a < crossarms; a++) {
    const y = height - 0.6 - a * 0.8;
    if (y <= 1.2) continue;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 0.08), steel);
    arm.position.y = y;
    group.add(arm);

    const clamp = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 16), steel);
    clamp.position.y = y;
    group.add(clamp);

    for (const sx of [-1, 1]) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.025, 0.025), steel);
      brace.position.set(sx * 0.32, y - 0.2, 0.045);
      brace.rotation.z = sx * 0.62;
      group.add(brace);
    }

    for (const x of [-0.75, 0, 0.75]) {
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.08, 10), steel);
      pin.position.set(x, y + 0.06, 0);
      const skirtA = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.054, 0.036, 14), insulatorMat);
      skirtA.position.set(x, y + 0.11, 0);
      const skirtB = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.046, 0.036, 14), insulatorMat);
      skirtB.position.set(x, y + 0.15, 0);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.036, 0.045, 14), insulatorMat);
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
    const hanger = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.24), steel);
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
    const stripesTex = createCanvasTexture(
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
      { pxPerM: 320 },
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
    sleeve.position.y = 0.58;
    group.add(sleeve);

    for (const sy of [0.12, 1.08]) {
      const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.208, 0.208, 0.024, 24), steel);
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

  const bandsTex = createCanvasTexture(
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
    { pxPerM: 220 },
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

  const stripesTex = createCanvasTexture(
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
    { pxPerM: 280 },
  );

  const plankBase = pbrPaintedMetal({ color: opts.stripeColor ?? "#d2ad28", roughness: 0.48, repeat: [2, 1], resolution: 256 });
  const boardMat = new THREE.MeshStandardMaterial({
    map: stripesTex,
    bumpMap: plankBase.bumpMap,
    bumpScale: plankBase.bumpScale,
    roughnessMap: plankBase.roughnessMap,
    roughness: 1.0,
  });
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
  seed?: number;
}

export function createScaffoldingBay(opts: ScaffoldingBayOptions = {}): THREE.Group {
  const width = opts.width ?? 3.6;
  const depth = opts.depth ?? 0.9;
  const lifts = Math.max(1, Math.round(opts.lifts ?? 3));
  const liftHeight = opts.liftHeight ?? 2.0;
  const safetyNet = opts.safetyNet ?? true;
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

  for (let l = 1; l <= lifts; l++) {
    const y = l * liftHeight;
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
    addPipe(
      new THREE.Vector3(xs[i]!, 0.2, zFront),
      new THREE.Vector3(xs[i + 1]!, Math.min(totalHeight - 0.2, liftHeight * 2), zFront),
    );
  }

  if (safetyNet) {
    const netTex = createCanvasTexture(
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
      { pxPerM: 180, repeat: [width / 1.8, totalHeight / 1.8] },
    );
    const netGeo = new THREE.PlaneGeometry(width, totalHeight - 0.3, Math.max(4, bays * 4), 6);
    const netPos = netGeo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < netPos.count; i++) {
      netPos.setZ(i, 0.035 * Math.sin((netPos.getX(i) / 1.8) * Math.PI * 2) ** 2);
    }
    netGeo.computeVertexNormals();
    const net = new THREE.Mesh(
      netGeo,
      new THREE.MeshStandardMaterial({
        map: netTex,
        roughness: 0.9,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
      }),
    );
    net.position.set(0, (totalHeight - 0.3) * 0.5 + 0.25, zFront + 0.035);
    group.add(net);
  }

  return shadowed(group);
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

  const tex = createCanvasTexture(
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
    { pxPerM: 380 },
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
  });
  const hingeMat = pbrMetal({
    color: "#8a9096",
    roughness: 0.32,
    metalness: 0.88,
    resolution: 256,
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

  const tex = createCanvasTexture(width, height, drawFn, { pxPerM: 520 });
  const faceBase = pbrPlastic({ color: "#d4d2ca", roughness: 0.48, repeat: [2, 2], resolution: 256 });
  const faceMat = new THREE.MeshStandardMaterial({
    map: tex,
    bumpMap: faceBase.bumpMap,
    bumpScale: faceBase.bumpScale,
    roughnessMap: faceBase.roughnessMap,
    roughness: 1.0,
    side: THREE.FrontSide,
  });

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

  const tex = createCanvasTexture(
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
    { pxPerM: 128 },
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
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      map: tex,
      bumpMap: rubberBase.bumpMap,
      bumpScale: rubberBase.bumpScale * 1.4,
      roughnessMap: rubberBase.roughnessMap,
      roughness: 1.0,
    }),
  );
  mesh.name = "SpeedHump";
  const group = new THREE.Group();
  group.name = "SpeedHumpGroup";
  group.add(mesh);

  const studMat = pbrPlastic({ color: "#d4b448", roughness: 0.24, resolution: 128 });
  const studCount = kind === "cushion" ? cushionBlocks : 4;
  for (let i = 0; i < studCount; i++) {
    const sx = -halfW + ((i + 0.5) / studCount) * width;
    for (const sz of [-halfL * 0.68, halfL * 0.68]) {
      const y = heightAt(sx, sz);
      if (y <= 0.005) continue;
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
