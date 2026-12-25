import { step, uniform, vec3, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";

import { createOutlineHighlight } from "../../src/highlight";
import { applyLightingRig, createLightingRig, DEFAULT_LIGHTS, lightsAt } from "../../src/lights";
import type { PracticalInput } from "../../src/lights-meta";
import {
  createFilmRenderer,
  createPostPipeline,
  createScreenEffect,
  type LookdevProfileId,
  type PostPipelineOptions,
  SCREEN_EFFECT_PRESET_IDS,
} from "../../src/post";
import { type Color, ScreenEffect, type ScreenPixel } from "../../src/screen-effect";
import { warmUp } from "../../src/warm-up";
import {
  bed,
  bentCylinder,
  empty,
  H,
  litRoom,
  makeCanvas,
  orthographic,
  perspective,
  readRgb,
  shoot,
  W,
} from "./bed";

class TopMask extends ScreenEffect {
  constructor() {
    super("top mask");
  }

  color({ color, uv }: ScreenPixel): Color {
    return vec4(color.rgb.mul(step(uv.y, 0.72)), color.a) as Color;
  }
}

const RAYS = {
  ...DEFAULT_LIGHTS.godrays,
  enabled: true,
  weight: 0.6,
  density: 0.02,
  raymarchSteps: 16,
};
const roomCamera = () => perspective(45, [0, 1.6, 3.6], [0, 0.7, -0.8]);
const card = (size: THREE.Vector2Tuple, level: THREE.Vector3Tuple, x = 0) => {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(...size),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(...level) }),
  );
  mesh.position.x = x;
  return mesh;
};
const blackScene = (...objects: THREE.Object3D[]) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0);
  for (const object of objects) scene.add(object);
  return scene;
};

Object.assign(window, {
  async rendererDefaults() {
    const renderer = await createFilmRenderer(makeCanvas(), W, H, { pixelRatio: 1 });
    const { x, y } = renderer.getSize(new THREE.Vector2());
    const { shadowMap, toneMapping } = renderer;
    const result = {
      shadows: shadowMap.enabled,
      pcf: shadowMap.type === THREE.PCFShadowMap,
      noToneMapping: toneMapping === THREE.NoToneMapping,
      size: [x, y],
    };
    await renderer.dispose();
    return result;
  },

  async renderProfile(
    opts: PostPipelineOptions & { masked?: boolean; rays?: boolean; profile?: LookdevProfileId },
  ) {
    const { masked, rays, ...options } = opts;
    const renderer = await bed;
    const { scene, key } = litRoom();
    const camera = roomCamera();
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      draft: true,
      ...options,
      godraysLight: rays ? key : undefined,
      afterToneMap: masked ? [new TopMask()] : undefined,
    });
    const rgb = await shoot(renderer, pipeline, camera);
    const { width, height } = pipeline.view.depth.value.image as { width: number; height: number };
    const info = {
      rgb,
      buffer: [width, height],
      hasVignette: pipeline.vignette !== null,
      hasGodrays: pipeline.godrays !== null,
    };
    pipeline.dispose();
    pipeline.dispose();
    empty(scene);
    return info;
  },

  async orthoAndAoToggle() {
    const renderer = await bed;
    const { scene, key } = litRoom();
    const persp = perspective(45, [0, 1.4, 3.2], [0, 0.6, -0.8]);
    const ortho = orthographic(2, [0, 1.4, 3.2], [0, 0.6, -0.8]);
    const pipeline = await createPostPipeline(renderer, scene, persp, {
      profile: "cinematic",
      draft: true,
      godraysLight: key,
    });
    const godrays = pipeline.godrays!;
    const aoOn = await shoot(renderer, pipeline, persp);
    const aoOff = await shoot(renderer, pipeline, persp, { aoEnabled: false });
    const aoBack = await shoot(renderer, pipeline, persp);
    const orthoPlain = await shoot(renderer, pipeline, ortho);

    godrays.update(RAYS);
    const rays = await shoot(renderer, pipeline, persp);
    const seen = [godrays.active];
    const orthoRays = await shoot(renderer, pipeline, ortho);
    seen.push(godrays.active);
    godrays.update(RAYS);
    seen.push(godrays.active);
    const raysBack = await shoot(renderer, pipeline, persp);
    seen.push(godrays.active);

    pipeline.setSize(160, 90);
    const small = await shoot(renderer, pipeline, persp);
    pipeline.dispose();
    pipeline.dispose();
    await renderer.settled();
    empty(scene);
    return { aoOn, aoOff, aoBack, orthoPlain, rays, orthoRays, raysBack, seen, small };
  },

  async adjustAndDither() {
    const renderer = await bed;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0.2, 0.2, 0.2);
    const camera = roomCamera();
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "explainer-clean",
      draft: true,
      vignette: false,
      afterToneMap: [new TopMask()],
    });
    const before = await shoot(renderer, pipeline, camera);
    pipeline.adjust(0, { basic: { contrast: 1, dither: 200 } }, 0.5, false);
    const active = pipeline.adjust.isActive();
    const graded = await shoot(renderer, pipeline, camera);
    pipeline.adjust(0, {}, 0.5, true);
    const inactive = pipeline.adjust.isActive();
    const after = await shoot(renderer, pipeline, camera);
    pipeline.dispose();
    return { before, graded, after, active, inactive };
  },

  async screenEffects() {
    const renderer = await bed;
    const { scene } = litRoom();
    const camera = roomCamera();
    const presets: Record<string, { a: string; other: string; b: string }> = {};
    for (const preset of SCREEN_EFFECT_PRESET_IDS) {
      const pipeline = await createPostPipeline(renderer, scene, camera, {
        profile: "explainer-clean",
        draft: true,
        afterToneMap: [createScreenEffect(preset)],
      });
      const a = await shoot(renderer, pipeline, camera, { time: 2.25 });
      const other = await shoot(renderer, pipeline, camera, { time: 7 });
      const b = await shoot(renderer, pipeline, camera, { time: 2.25 });
      pipeline.dispose();
      presets[preset] = { a, other, b };
    }
    empty(scene);
    return presets;
  },

  async fusedShaderCalls() {
    const renderer = await bed;
    const { scene } = litRoom();
    const camera = roomCamera();
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "explainer-clean",
      draft: true,
      afterToneMap: Array.from({ length: 8 }, () => new TopMask()),
    });
    const built: { fragmentShader: string | null }[] = [];
    renderer.debug.onNodeBuilderCreated = (builder) => {
      built.push(builder as unknown as { fragmentShader: string | null });
    };
    try {
      await shoot(renderer, pipeline, camera);
    } finally {
      renderer.debug.onNodeBuilderCreated = null;
    }
    const calls = Math.max(
      ...built.map(({ fragmentShader }) => {
        const main = fragmentShader?.split("@fragment")[1] ?? "";
        return main.split("blendOver(").length - 1;
      }),
    );
    const effects = Math.max(
      ...pipeline.steps.map((step) => (step as { effects?: unknown[] }).effects?.length ?? 0),
    );
    pipeline.dispose();
    empty(scene);
    return { calls, effects };
  },

  async aoBehindGlow() {
    const renderer = await bed;
    const { scene } = litRoom();
    const camera = perspective(45, [0, 1.3, 3.0], [0, 0.5, -0.8]);
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "cinematic",
      ao: { aoRadius: 0.9, distanceFalloff: 1.0, intensity: 2.8 },
      draft: true,
    });
    const on = await shoot(renderer, pipeline, camera);
    const off = await shoot(renderer, pipeline, camera, { aoEnabled: false });
    for (const [size, at] of [
      [2.6, [1.3, 0.9, 0.2]],
      [3.4, [1.6, 1.4, 0.3]],
    ] as [number, THREE.Vector3Tuple][]) {
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size),
        new THREE.MeshBasicMaterial({
          color: 0x201408,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      glow.position.set(...at);
      scene.add(glow);
    }
    const behind = await shoot(renderer, pipeline, camera);
    pipeline.dispose();
    empty(scene);
    return { on, off, behind };
  },

  async markedObjects(count: number) {
    const renderer = await bed;
    const { scene } = litRoom();
    const camera = roomCamera();
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "cinematic",
      ao: { aoRadius: 0.9, distanceFalloff: 1.0, intensity: 2.8 },
      draft: true,
    });
    const cards = Array.from({ length: count }, (_, i) => {
      const one = card([0.3, 0.3], [0.8, 0.8, 0.8], -1.5 + i * 0.6);
      one.position.set(one.position.x, 0.16, 0.2);
      scene.add(one);
      return one;
    });
    const calls = () => renderer.info.render.calls;
    try {
      const plain = await shoot(renderer, pipeline, camera);
      for (const one of cards) one.userData.cannotReceiveAO = true;
      const kept = cards.map((one) => one.parent === scene);
      await shoot(renderer, pipeline, camera);
      const before = calls();
      const masked = await shoot(renderer, pipeline, camera);
      return { passes: calls() - before, differs: masked !== plain, kept };
    } finally {
      pipeline.dispose();
      empty(scene);
    }
  },

  async compiledAhead() {
    const shot = async (warm: boolean) => {
      const renderer = await createFilmRenderer(makeCanvas(), W, H, { pixelRatio: 1 });
      const { scene, key } = litRoom();
      const camera = roomCamera();
      const pipeline = await createPostPipeline(renderer, scene, camera, {
        profile: "photoreal",
        smaa: true,
        dof: true,
        godraysLight: key,
      });
      pipeline.dof!.update({ fstop: 2.2, focusDistance: 4, mm: 50, widthPx: W });
      pipeline.godrays!.update(RAYS);
      const draw = () => {
        renderer.beginFrame(0.5);
        pipeline.render(camera, { time: 0.5 });
      };
      let report = { ahead: 0, late: 0 };
      if (warm) report = await warmUp(renderer, draw, (ahead) => pipeline.compile(ahead, camera));
      else draw();
      const picture = await readRgb(renderer);
      const programs = renderer.info.memory.programs;
      pipeline.dispose();
      await renderer.dispose();
      empty(scene);
      return { picture, programs, report };
    };
    const [cold, warm] = [await shot(false), await shot(true)];
    return { cold: cold.programs, report: warm.report, same: cold.picture === warm.picture };
  },

  async smoothEdge() {
    const renderer = await bed;
    const one = card([0.8, 0.8], [1, 1, 1]);
    one.rotation.z = 0.2;
    const scene = blackScene(one);
    const camera = orthographic(1, [0, 0, 5], [0, 0, 0], 0.1, 10);
    const shot = async (smaa: boolean) => {
      const pipeline = await createPostPipeline(renderer, scene, camera, {
        profile: "explainer-clean",
        multisampling: 0,
        ao: false,
        smaa,
      });
      const first = await shoot(renderer, pipeline, camera);
      const again = await shoot(renderer, pipeline, camera);
      pipeline.dispose();
      return { first, again };
    };
    const result = { off: await shot(false), on: await shot(true) };
    empty(scene);
    return result;
  },

  async raysWithoutShadow() {
    const renderer = await createFilmRenderer(makeCanvas(), W, H, { pixelRatio: 1 });
    const { scene, key } = litRoom();
    key.name = "key light";
    scene.remove(key);
    const camera = roomCamera();
    const pipeline = await createPostPipeline(renderer, scene, camera, { godraysLight: key });
    pipeline.godrays!.update(RAYS);
    const message = await shoot(renderer, pipeline, camera).then(() => "no error", String);
    await renderer.dispose();
    empty(scene);
    return message;
  },

  async orthoWithFog() {
    const renderer = await bed;
    const { scene } = litRoom();
    scene.fog = new THREE.Fog(0x3b4856, 2, 14);
    const ortho = orthographic(2, [0, 1.4, 3.2], [0, 0.6, -0.8]);
    const persp = perspective(45, [0, 1.4, 3.2], [0, 0.6, -0.8]);
    const pipeline = await createPostPipeline(renderer, scene, ortho, {
      profile: "cinematic",
      ao: { aoRadius: 0.9, distanceFalloff: 1.0, intensity: 2.6 },
      draft: false,
    });
    const shots = {
      orthoOn: await shoot(renderer, pipeline, ortho),
      orthoOff: await shoot(renderer, pipeline, ortho, { aoEnabled: false }),
      perspOn: await shoot(renderer, pipeline, persp),
      perspOff: await shoot(renderer, pipeline, persp, { aoEnabled: false }),
    };
    pipeline.dispose();
    empty(scene);
    return shots;
  },

  async hiDpi() {
    const renderer = await createFilmRenderer(makeCanvas(), W / 2, H / 2, { pixelRatio: 2 });
    const { scene } = litRoom();
    const persp = perspective(45, [0, 1.4, 3.2], [0, 0.6, -0.8]);
    const ortho = orthographic(2, [0, 1.4, 3.2], [0, 0.6, -0.8]);
    const pipeline = await createPostPipeline(renderer, scene, persp, {
      profile: "cinematic",
      ao: { aoRadius: 0.9, distanceFalloff: 1.0, intensity: 2.6 },
      draft: true,
    });
    const shots = {
      perspOn: await shoot(renderer, pipeline, persp),
      perspOff: await shoot(renderer, pipeline, persp, { aoEnabled: false }),
      orthoOn: await shoot(renderer, pipeline, ortho),
      orthoOff: await shoot(renderer, pipeline, ortho, { aoEnabled: false }),
    };
    const size = [renderer.picture.width, renderer.picture.height];
    pipeline.dispose();
    empty(scene);
    await renderer.dispose();
    return { ...shots, size };
  },

  async highlight(mode: "outline" | "rim") {
    const renderer = await bed;
    const outline = mode === "outline";
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(outline ? 0xf2f2f2 : 0x0c1018);
    const key = new THREE.DirectionalLight(0xffffff, outline ? 2 : 1.2);
    key.position.set(3, 5, 4);
    scene.add(key);
    if (outline) scene.add(new THREE.HemisphereLight(0xffffff, 0xbbbbbb, 1));
    const camera = perspective(45, [0, 1.0, 4.2], [0, 0.6, 0]);
    const paint = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const still = new THREE.Mesh(
      outline ? new THREE.BoxGeometry(0.9, 0.9, 0.9) : new THREE.SphereGeometry(0.6, 20, 14),
      paint(outline ? 0xdddddd : 0x263240),
    );
    still.position.set(-0.9, 0.6, 0);
    const bent = bentCylinder([0.33, 1.4, 16, 4], 0.25, paint(outline ? 0xccd8e8 : 0x263240));
    bent.position.set(0.9, 0.6, 0);
    const group = new THREE.Group().add(still, bent);
    scene.add(group);
    const lit = createOutlineHighlight(group, {
      mode,
      color: outline ? "#ffdd55" : "#22eeff",
      intensity: outline ? 1.5 : 2.2,
      opacity: 1,
      ...(outline ? { thickness: 0.08 } : {}),
    });
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: outline ? "explainer-clean" : "cinematic",
      draft: true,
    });
    lit.set(0);
    const off = await shoot(renderer, pipeline, camera);
    lit.set(outline ? 0.3 : 1);
    const on = await shoot(renderer, pipeline, camera);
    const { count } = lit;
    lit.dispose();
    pipeline.dispose();
    empty(scene);
    return { off, on, count };
  },

  async pureBlack() {
    const renderer = await bed;
    const scene = blackScene();
    const camera = perspective(45, [0, 1, 3], [0, 1, 0]);
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "cinematic",
      draft: true,
    });
    pipeline.adjust(0, {}, 0.5, true);
    const active = pipeline.adjust.isActive();
    const rgb = await shoot(renderer, pipeline, camera);
    pipeline.dispose();
    return { rgb, active };
  },

  async godraysFollowTheCamera() {
    const renderer = await bed;
    const { scene, key } = litRoom();
    const a = perspective(45, [0, 1.6, 3.6], [0, 0.7, -0.8]);
    const b = perspective(38, [-1.4, 2.0, 4.2], [0, 0.7, -0.8], 0.5, 250);
    const ortho = orthographic(2, [0, 1.4, 3.2], [0, 0.6, -0.8], 0.2, 60);
    const start = async (camera: THREE.Camera) => {
      const pipeline = await createPostPipeline(renderer, scene, camera, {
        profile: "cinematic",
        draft: true,
        godraysLight: key,
      });
      pipeline.godrays!.update(RAYS);
      return pipeline;
    };
    const switched = await start(ortho);
    await shoot(renderer, switched, ortho);
    await shoot(renderer, switched, a);
    const afterSwitch = await shoot(renderer, switched, b);
    const fresh = await start(b);
    const straight = await shoot(renderer, fresh, b);
    fresh.godrays!.update({ ...RAYS, enabled: false });
    const without = await shoot(renderer, fresh, b);
    switched.dispose();
    fresh.dispose();
    empty(scene);
    return { afterSwitch, straight, without };
  },

  async settingsCarryOver() {
    const renderer = await bed;
    const { scene } = litRoom();
    const ortho = orthographic(2, [0, 1.4, 3.2], [0, 0.6, -0.8], 0.2, 60);
    const persp = perspective(45, [0, 1.6, 3.6], [0, 0.7, -0.8], 0.2, 80);
    const pipeline = await createPostPipeline(renderer, scene, ortho, {
      profile: "cinematic",
      draft: true,
      ao: { aoRadius: 0.7, distanceFalloff: 0.9, intensity: 1.8 },
    });
    const { ao, dof } = pipeline;
    Object.assign(ao!, { intensity: 3.1, aoRadius: 1.15, distanceFalloff: 1.4 });
    ao!.color.setHex(0x112233);
    await shoot(renderer, pipeline, ortho);
    await shoot(renderer, pipeline, persp);
    const kept = {
      intensity: ao!.intensity,
      aoRadius: ao!.aoRadius,
      distanceFalloff: ao!.distanceFalloff,
      color: ao!.color.getHex(),
    };
    dof!.update({ fstop: 2, focusDistance: 4, mm: 50, widthPx: W });
    await shoot(renderer, pipeline, ortho);
    const programs = renderer.info.memory.programs;
    for (let i = 0; i < 4; i++) {
      dof!.update({ fstop: 2, focusDistance: 4 + i * 0.25, mm: 50, widthPx: W });
      await shoot(renderer, pipeline, i % 2 ? ortho : persp);
    }
    const added = renderer.info.memory.programs - programs;
    pipeline.dispose();
    empty(scene);
    return { kept, added };
  },

  async hdrHeadroom() {
    const renderer = await bed;
    const scene = blackScene(
      card([1.6, 2.4], [1, 1, 1], -2.2),
      card([1.6, 2.4], [12, 12, 12]),
      card([1.6, 2.4], [10, 2, 0.2], 2.2),
    );
    const camera = orthographic(2, [0, 0, 5], [0, 0, 0], 0.1, 20);
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "cinematic",
      bloom: false,
      vignette: false,
      ao: false,
      draft: true,
    });
    const rgb = await shoot(renderer, pipeline, camera);
    const order = pipeline.steps.flatMap((made) => made.name.split(" + "));
    pipeline.dispose();
    empty(scene);
    return { rgb, order };
  },

  async exposureAndArea() {
    const renderer = await bed;
    const camera = roomCamera();
    const byToneMap: Record<string, string[]> = {};
    for (const toneMapping of ["agx", "neutral", "aces"] as const) {
      const { scene } = litRoom();
      const pipeline = await createPostPipeline(renderer, scene, camera, {
        profile: "cinematic",
        toneMapping,
        bloom: false,
        ao: false,
        draft: true,
      });
      byToneMap[toneMapping] = [];
      for (const exposure of [0.45, 1, 2.2]) {
        pipeline.setExposure(exposure);
        byToneMap[toneMapping].push(await shoot(renderer, pipeline, camera));
      }
      pipeline.setExposure(1);
      pipeline.dispose();
      empty(scene);
    }

    const bright = blackScene(card([0.9, 0.9], [3.2, 3.2, 3.2]));
    const ortho = orthographic(1.125, [0, 0, 5], [0, 0, 0], 0.1, 10);
    const bloom = await createPostPipeline(renderer, bright, ortho, {
      profile: "cinematic",
      bloom: { intensity: 0.9, luminanceThreshold: 2.5, luminanceSmoothing: 0.1 },
      ao: false,
      vignette: false,
      draft: true,
    });
    const halo = await shoot(renderer, bloom, ortho);
    bloom.setExposure(0.5);
    const haloStopped = await shoot(renderer, bloom, ortho);
    bloom.setExposure(1);
    bloom.dispose();
    empty(bright);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xbcbcbc, roughness: 0.75 }),
    );
    const room = blackScene(floor);
    const rig = createLightingRig(room);
    const roomView = perspective(45, [0, 2.2, 3.4], [0, 0, 0], 0.1, 30);
    const pipeline = await createPostPipeline(renderer, room, roomView, {
      profile: "cinematic",
      bloom: false,
      ao: false,
      draft: true,
    });
    const area: string[] = [];
    const panel: PracticalInput = {
      id: "ceil-panel",
      name: "Ceiling Panel",
      kind: "area",
      at: [0, 2.5, 0],
      target: [0, 0, 0],
      color: "#fff5e4",
      intensity: 6,
      width: 2.4,
      height: 1.6,
    };
    for (const practicals of [[], [panel]]) {
      const off = { enabled: false };
      const sample = lightsAt(
        [{ t: 0, key: off, fill: off, rim: off, world: { ambientIntensity: 0 }, practicals }],
        0,
      );
      applyLightingRig(rig, sample, 0, { setExposure: (v) => pipeline.setExposure(v) });
      area.push(await shoot(renderer, pipeline, roomView));
    }
    pipeline.setExposure(1);
    pipeline.dispose();
    rig.dispose();
    empty(room);
    return { byToneMap, halo, haloStopped, area };
  },

  async photoreal() {
    const renderer = await bed;
    const { scene } = litRoom();
    const camera = roomCamera();
    const looks: string[] = [];
    for (const agxLook of ["base", "punchy"] as const) {
      const pipeline = await createPostPipeline(renderer, scene, camera, {
        profile: "photoreal",
        agxLook,
        draft: true,
      });
      looks.push(await shoot(renderer, pipeline, camera));
      pipeline.dispose();
    }
    empty(scene);

    const wall = card([0.9, 0.9], [1.8, 1.8, 1.8]);
    const wallScene = blackScene(wall);
    const ortho = orthographic(1.125, [0, 0, 5], [0, 0, 0], 0.1, 10);
    const pipeline = await createPostPipeline(renderer, wallScene, ortho, {
      profile: "photoreal",
      ao: false,
      draft: true,
    });
    const paint = (level: number) => {
      wall.material.color.setRGB(level, level, level);
      return shoot(renderer, pipeline, ortho);
    };
    const diffuse = await paint(1.8);
    const emitter = await paint(5);
    pipeline.adjust(0, { basic: { contrast: 30, saturation: -100 } }, 0.5, false);
    pipeline.debugMode = "false-color";
    const falseColor = await paint(5);
    pipeline.debugMode = "off";
    pipeline.adjust(0, {}, 0.5, true);
    const back = await paint(5);
    pipeline.debugMode = "false-color";
    const falseSecond = await paint(0.22);
    pipeline.debugMode = "off";
    const backAgain = await paint(5);
    pipeline.dispose();
    empty(wallScene);
    return { looks, diffuse, emitter, falseColor, back, falseSecond, backAgain };
  },

  async debugModes() {
    const renderer = await bed;
    const camera = perspective(45, [0, 1.2, 3.4], [0, 0.6, 0]);
    const subject = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 1.4, 1.4),
      new THREE.MeshStandardMaterial({ color: 0xcc4422, roughness: 0.35 }),
    );
    subject.position.y = 0.7;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(20, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0x2060ff, side: THREE.BackSide, depthWrite: false }),
    );
    const sun = new THREE.DirectionalLight(0xffffff, 3);
    sun.position.set(2, 4, 5);
    const scene = blackScene(subject, sky, sun);
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "photoreal",
      dither: 0,
      draft: true,
    });
    const shots: Record<string, string> = {};
    for (const mode of ["off", "normals", "albedo", "roughness", "clay", "off"] as const) {
      pipeline.debugMode = mode;
      const name = mode === "off" && shots.off ? "back" : mode;
      shots[name] = await shoot(renderer, pipeline, camera, { time: 1 });
    }
    pipeline.dispose();
    empty(scene);
    return shots;
  },

  async zeroNormals() {
    const renderer = await bed;
    const geometry = new THREE.SphereGeometry(0.5, 24, 16);
    geometry.attributes.normal!.array.fill(0);
    const flat = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xffffff }));
    flat.position.set(-1.2, 0.5, 0);
    const nowhere = card([0.6, 0.6], [1, 1, 1], -1.2);
    nowhere.position.y = -0.6;
    const poison = new THREE.MeshBasicNodeMaterial();
    poison.colorNode = vec3(0).div(uniform(0));
    (nowhere as THREE.Mesh).material = poison;
    const sun = new THREE.DirectionalLight(0xffffff, 3);
    sun.position.set(0, 1, 5);
    const scene = blackScene(flat, nowhere, card([0.9, 0.9], [0.5, 0.5, 0.5], 1.2), sun);
    const camera = orthographic(1.125, [0, 0, 5], [0, 0, 0], 0.1, 10);
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "photoreal",
      bloom: { intensity: 0.9, luminanceThreshold: 0.1, luminanceSmoothing: 0.1 },
      dither: 0,
      draft: true,
    });
    const rgb = await shoot(renderer, pipeline, camera);
    pipeline.dispose();
    empty(scene);
    return rgb;
  },

  async smallLampGlow() {
    const renderer = await bed;
    const scene = blackScene(card([0.1, 0.1], [40, 40, 40]));
    const camera = orthographic(1.125, [0, 0, 5], [0, 0, 0], 0.1, 10);
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "cinematic",
      ao: false,
      bloom: false,
      smaa: false,
      vignette: false,
      opticalFinish: false,
      contactShadow: false,
      casSharpen: false,
      physicalHalation: { threshold: 0.8, intensity: 1 },
      dither: 0,
    });
    const rgb = await shoot(renderer, pipeline, camera);
    pipeline.dispose();
    empty(scene);
    return rgb;
  },

  async creaseAcrossTheFrame(halfRes: boolean) {
    const renderer = await bed;
    const wall = card([30, 10], [0.5, 0.5, 0.5]);
    const ground = card([30, 10], [0.5, 0.5, 0.5]);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, 0, 5);
    const scene = blackScene(wall, ground);
    const camera = perspective(45, [0, 1.5, 4], [0, 0, 0]);
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "cinematic",
      ao: { aoRadius: 0.9, distanceFalloff: 1, intensity: 2, halfRes },
      bloom: false,
      vignette: false,
      opticalFinish: false,
      contactShadow: false,
      physicalHalation: false,
      dither: 0,
    });
    const on = await shoot(renderer, pipeline, camera);
    const off = await shoot(renderer, pipeline, camera, { aoEnabled: false });
    pipeline.dispose();
    empty(scene);
    return { on, off };
  },

  async sameSecond(seconds: number[]) {
    const renderer = await createFilmRenderer(makeCanvas(), W, H, { pixelRatio: 1 });
    const { scene, key } = litRoom();
    const mover = scene.children.at(-1)!;
    const camera = roomCamera();
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "photoreal",
      multisampling: 4,
      volumetricFog: { intensity: 0.3, density: 0.04, steps: 12 },
      heatHaze: { intensity: 0.01 },
      dof: true,
      godraysLight: key,
      lensFlare: { intensity: 0.2 },
    });
    pipeline.setContactShadowSun(key);
    let rgb = "";
    for (const time of seconds) {
      mover.position.set(1.5 - time * 0.4, 1.1, -0.4 + time * 0.2);
      camera.position.x = time * 0.1;
      camera.updateMatrixWorld();
      pipeline.dof!.update({ fstop: 2.2, focusDistance: 4 - time * 0.3, mm: 50, widthPx: W });
      pipeline.godrays!.update({ ...RAYS, density: 0.01 + time * 0.004 });
      pipeline.adjust(0, { basic: { clarity: 25, exposure: time * 4 } }, time, false);
      rgb = await shoot(renderer, pipeline, camera, { time });
    }
    pipeline.dispose();
    empty(scene);
    await renderer.dispose();
    return rgb;
  },

  async everything() {
    const renderer = await bed;
    const { scene, key } = litRoom();
    const camera = roomCamera();
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "photoreal",
      draft: false,
      multisampling: 4,
      ao: { aoRadius: 0.8, distanceFalloff: 0.8, intensity: 2 },
      smaa: true,
      contactShadow: { intensity: 0.65, maxDistance: 1 },
      skinSSS: { strength: 0.35, width: 0.015, depthFalloff: 0.15 },
      volumetricFog: { intensity: 0.3, density: 0.04, steps: 12 },
      dof: true,
      godraysLight: key,
      physicalHalation: { intensity: 0.25 },
      lensFlare: { intensity: 0.2 },
    });
    pipeline.setContactShadowSun(key);
    pipeline.dof!.update({ fstop: 2.2, focusDistance: 4, mm: 50, widthPx: W });
    pipeline.godrays!.update(RAYS);
    const textures = () => renderer.info.memory.textures;
    pipeline.adjust(0, { basic: { sharpen: 35, clarity: 25 } }, 0.5, false);
    const first = await shoot(renderer, pipeline, camera, { time: 0.5 });
    const repeat = await shoot(renderer, pipeline, camera, { time: 0.5 });
    const steady = textures();
    await shoot(renderer, pipeline, camera, { time: 0.6 });
    const grown = textures() - steady;
    pipeline.setSize(160, 100);
    pipeline.adjust(0, { basic: { sharpen: 25 } }, 0.7, false);
    const resized = await shoot(renderer, pipeline, camera, { time: 0.7 });
    pipeline.debugMode = "false-color";
    const falseColor = await shoot(renderer, pipeline, camera, { time: 0.8 });
    pipeline.debugMode = "off";
    await shoot(renderer, pipeline, camera, { time: 0.8 });
    const held = textures();
    pipeline.dispose();
    empty(scene);
    await renderer.settled();
    const freed = held - textures();
    return { first, repeat, grown, resized, falseColor, freed };
  },
});
