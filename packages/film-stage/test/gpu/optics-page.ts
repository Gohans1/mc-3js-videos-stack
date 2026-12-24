import { uniform, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";

import { CinemaBokehEffect } from "../../src/dof";
import { LensEffect } from "../../src/grade";
import { LutEffect, neutralLut } from "../../src/lut";
import {
  createPostPipeline,
  createScreenEffect,
  type PostPipeline,
  type PostPipelineOptions,
} from "../../src/post";
import type { ScreenEffect } from "../../src/screen-effect";
import { bed, empty, litRoom, perspective, shoot } from "./bed";

const PLAIN: PostPipelineOptions = {
  profile: "cinematic",
  ao: false,
  smaa: false,
  dof: false,
  multisampling: 0,
  bloom: false,
  physicalHalation: false,
  contactShadow: false,
  opticalFinish: false,
  casSharpen: false,
  dither: 0,
};

const standard = (color: number, roughness: number, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

function put(
  scene: THREE.Scene,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  at: THREE.Vector3Tuple,
) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...at);
  scene.add(mesh);
  return mesh;
}

const stage = (background: number, ...objects: THREE.Object3D[]) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);
  for (const object of objects) scene.add(object);
  return scene;
};

const sunAt = (color: number, intensity: number, at: THREE.Vector3Tuple) => {
  const sun = new THREE.DirectionalLight(color, intensity);
  sun.position.set(...at);
  return sun;
};

function checker(light: number[], dark: number[], cells = 12, size = 128) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const odd = (Math.floor((x / size) * cells) + Math.floor((y / size) * cells)) % 2 === 1;
      data.set([...(odd ? dark : light), 255], (y * size + x) * 4);
    }
  const map = new THREE.DataTexture(data, size, size);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  return map;
}

async function shots(
  scene: THREE.Scene,
  camera: THREE.Camera,
  options: PostPipelineOptions,
  times: readonly number[],
  configure?: (pipeline: PostPipeline) => void,
) {
  const renderer = await bed;
  const pipeline = await createPostPipeline(renderer, scene, camera, { ...PLAIN, ...options });
  configure?.(pipeline);
  const taken: string[] = [];
  for (const time of times) taken.push(await shoot(renderer, pipeline, camera, { time }));
  pipeline.dispose();
  return taken;
}

const front = (distance: number, fov = 45) => perspective(fov, [0, 0, distance], [0, 0, 0]);

const SETS = {
  lamp() {
    const scene = stage(0x090c12);
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(12, 11, 10) });
    put(scene, new THREE.SphereGeometry(0.45, 24, 16), glow, [-0.95, 0.35, 0]);
    return { scene, camera: front(5) };
  },
  table() {
    const sun = sunAt(0xfff5e6, 2.8, [5, 1.6, 1.2]);
    const scene = stage(0x222c38, sun, new THREE.AmbientLight(0xdce6f4, 0.8));
    const floor = put(scene, new THREE.PlaneGeometry(12, 12), standard(0xd8d6d0, 0.8), [0, 0, 0]);
    floor.rotation.x = -Math.PI / 2;
    put(scene, new THREE.BoxGeometry(0.55, 0.55, 0.55), standard(0xb0583c, 0.6), [0, 0.275, 0]);
    return { scene, sun, camera: perspective(38, [0, 1.6, 3.2], [0, 0.15, 0], 0.1, 30) };
  },
  pattern(light = [235, 225, 210], dark = [32, 38, 48]) {
    const scene = stage(0x202a38);
    const map = checker(light, dark);
    put(scene, new THREE.PlaneGeometry(5.5, 3.6), new THREE.MeshBasicMaterial({ map }), [0, 0, 0]);
    return { scene, camera: front(3.2) };
  },
  skin() {
    const sun = sunAt(0xfff0dc, 3.6, [3.2, 0.8, 0.7]);
    const scene = stage(0x161a22, sun, new THREE.AmbientLight(0x281e1a, 0.25));
    put(scene, new THREE.SphereGeometry(0.78, 36, 24), standard(0xe29a78, 0.55), [0, 0, 0]);
    return { scene, camera: front(2.7, 38) };
  },
  avenue() {
    const sun = sunAt(0xffdfb0, 2.2, [8, 10, -25]);
    const scene = stage(0x121822, sun, new THREE.AmbientLight(0x3a4860, 0.7));
    for (let i = 0; i < 6; i++)
      put(scene, new THREE.BoxGeometry(1.4, 5, 1.4), standard(0x35404d, 0.8), [
        i % 2 ? 2.2 : -2.2,
        2.5,
        -5 - i * 4.5,
      ]);
    return { scene, sun, camera: perspective(48, [0, 1.8, 4], [0, 1.2, -16], 0.2, 100) };
  },
};

Object.assign(window, {
  async brokenLight() {
    const sun = sunAt(0xffffff, 2.5, [2, 4, 4]);
    const scene = stage(0x283546, sun, new THREE.AmbientLight(0x8899aa, 1.2));
    put(scene, new THREE.PlaneGeometry(6.5, 4.2), standard(0x9aa4b0, 0.65), [0, 0, -1]);
    const zero = uniform(0);
    const broken = new THREE.NodeMaterial();
    broken.fragmentNode = vec4(zero.div(zero), uniform(1).div(zero), uniform(-1).div(zero), 1);
    put(scene, new THREE.PlaneGeometry(0.9, 0.9), broken, [-1.1, 0, 0.2]);
    const lamp = standard(0xffffff, 1);
    lamp.emissive.set(0xffaa44);
    lamp.emissiveIntensity = 8;
    put(scene, new THREE.BoxGeometry(0.65, 0.65, 0.65), lamp, [1.2, 0, 0.2]);
    const bloom = { intensity: 0.75, luminanceThreshold: 1, luminanceSmoothing: 0.2 };
    const [rgb] = await shots(scene, front(5), { nanScrub: 65504, bloom }, [0]);
    empty(scene);
    return rgb;
  },

  async agxLooks() {
    const { scene } = litRoom();
    const gold = standard(0xffc857, 0.22, 0.75);
    put(scene, new THREE.TorusKnotGeometry(0.38, 0.13, 48, 12), gold, [0, 1.75, -0.35]);
    const camera = perspective(45, [0, 1.6, 3.6], [0, 0.7, -0.8]);
    const looks: Record<string, string> = {};
    for (const agxLook of ["base", "punchy", "golden", "needle"] as const)
      [looks[agxLook]] = await shots(scene, camera, { toneMapping: "agx", agxLook }, [0]);
    empty(scene);
    return looks;
  },

  async optics() {
    const cases: [string, keyof typeof SETS, PostPipelineOptions, number?][] = [
      [
        "halation",
        "lamp",
        {
          physicalHalation: {
            intensity: 1.4,
            threshold: 1.2,
            smoothing: 0.2,
            tint: [1, 0.2, 0.04],
            spread: 1.2,
          },
        },
      ],
      [
        "lensFlare",
        "lamp",
        {
          lensFlare: {
            intensity: 1.2,
            threshold: 1.2,
            ghostCount: 5,
            haloRadius: 0.4,
            starburstIntensity: 0.6,
          },
        },
      ],
      [
        "anamorphicStreak",
        "lamp",
        {
          anamorphicStreak: {
            intensity: 1.4,
            threshold: 1.2,
            smoothing: 0.2,
            stretch: 1.5,
            tint: [0.35, 0.65, 1],
          },
        },
      ],
      [
        "contactShadow",
        "table",
        {
          contactShadow: {
            intensity: 0.9,
            maxDistance: 1.4,
            thickness: 0.25,
            steps: 14,
            bias: 0.004,
            edgeFade: 0.05,
          },
        },
        1.25,
      ],
      ["sharpen", "pattern", { casSharpen: { sharpness: 0.95 } }],
      [
        "heatHaze",
        "pattern",
        {
          heatHaze: {
            intensity: 0.035,
            frequency: 12,
            speed: 2.2,
            plumeMask: 0,
            shockwaveRadius: 0.28,
            shockwaveStrength: 0.04,
          },
        },
        2.5,
      ],
      [
        "rainGlass",
        "pattern",
        { rainGlass: { intensity: 0.9, scale: 6, speed: 0.8, blur: 0.5, refraction: 0.04 } },
        2.5,
      ],
      [
        "skinSSS",
        "skin",
        { skinSSS: { strength: 0.95, width: 0.055, depthFalloff: 0.35, fovDeg: 38 } },
      ],
      [
        "volumetricFog",
        "avenue",
        {
          volumetricFog: {
            intensity: 1.2,
            density: 0.075,
            heightFalloff: 0.12,
            baseHeight: 0,
            anisotropy: 0.7,
            steps: 18,
            maxDistance: 50,
            noiseStrength: 0.55,
            noiseScale: 0.18,
            fogColor: [0.68, 0.78, 0.92],
            sunColor: [1, 0.88, 0.65],
          },
        },
        18,
      ],
    ];
    const pairs: Record<string, string[]> = {};
    for (const [name, set, options, later = 0] of cases) {
      const { scene, camera, ...rest } = SETS[set]() as ReturnType<typeof SETS.table>;
      const [off] = await shots(scene, camera, {}, [0]);
      const on = await shots(scene, camera, options, [0, later, 0], (pipeline) => {
        if (rest.sun) pipeline.setContactShadowSun(rest.sun);
      });
      pairs[name] = [off!, ...on];
      empty(scene);
    }
    return pairs;
  },

  async finish() {
    const { scene, camera } = SETS.pattern([230, 170, 90], [38, 72, 128]);
    const [base] = await shots(scene, camera, {}, [0]);
    const film = await shots(
      scene,
      camera,
      {
        opticalFinish: {
          vignette: 0.3,
          grain: 0.08,
          grainFps: 24,
          rgbGrain: true,
          grainScaleRgb: [1.1, 0.85, 1.35],
          gateWeave: 0.75,
          gateWeaveFps: 24,
        },
      },
      [0, 0.01, 1.2, 0],
    );
    const last = (effect: ScreenEffect, times = [1.5, 1.5]) =>
      shots(scene, camera, { afterToneMap: [effect] }, times);
    const lens = new LensEffect({
      k1: 0.28,
      k2: 0.14,
      p1: 0.04,
      p2: -0.03,
      spectralCa: 0.022,
      longitudinalCa: 0.5,
    });
    const [bent] = await last(lens, [0]);
    const jpeg = await last(createScreenEffect("badJpeg"));
    const halftone = await last(createScreenEffect("halftoneCmyk"));

    const warm = neutralLut(9);
    const data = warm.image.data as Float32Array;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = Math.min(1, data[i]! * 1.18 + 0.04);
      data[i + 1] = Math.min(1, data[i + 1]! * 0.94 + 0.01);
      data[i + 2] = data[i + 2]! * 0.68;
    }
    const [warmed] = await last(
      new LutEffect(warm, { shaper: "log2", minEv: -8, maxEv: 4, encodeSrgbInput: false }),
      [0],
    );
    empty(scene);

    const night = stage(0x0c1018);
    const near = new THREE.MeshBasicMaterial({ color: 0x4ca6e8 });
    put(night, new THREE.BoxGeometry(0.55, 0.55, 0.55), near, [-0.7, 0.1, 1]);
    for (let i = 0; i < 4; i++) {
      const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.5, 1.4) });
      put(night, new THREE.SphereGeometry(0.28, 16, 12), lamp, [
        -1.6 + i * 1.1,
        0.3 + (i % 2) * 0.6,
        -10,
      ]);
    }
    const street = perspective(42, [0, 0.4, 3.2], [0, 0.2, -4], 0.2, 60);
    const bokeh = (fStop: number) =>
      new CinemaBokehEffect({
        focusDistance: 2.2,
        focalLength: 85,
        fStop,
        blades: 7,
        anamorphicRatio: 1.5,
        catsEye: 0.45,
        maxBlur: 0.04,
        bokehGain: 2.2,
        highlightThreshold: 1,
        sampleRings: 3,
      });
    const [plain] = await shots(night, street, {}, [0]);
    const [closed] = await shots(night, street, { afterToneMap: [bokeh(0)] }, [0]);
    const [open] = await shots(night, street, { afterToneMap: [bokeh(1.4)] }, [0]);
    empty(night);
    return { base, film, bent, jpeg, halftone, warmed, bokeh: [plain, closed, open] };
  },

  async lensFinish() {
    const renderer = await bed;
    const scene = stage(0x9a9a9a);
    const camera = front(4, 80);
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      ...PLAIN,
      profile: "photoreal",
      opticalFinish: { vignette: 0.92, grain: 0 },
    });
    const finish = pipeline.opticalFinish!;
    const shaded = await shoot(renderer, pipeline, camera, { time: 1.5 });
    const fov = [finish.fovDeg];
    const long = await shoot(renderer, pipeline, front(4, 20), { time: 1.5 });
    fov.push(finish.fovDeg);
    finish.vignette = 0;
    const flat = await shoot(renderer, pipeline, camera, { time: 1.5 });
    finish.grain = 0.08;
    const grain: string[] = [];
    for (const time of [1.5, 9, 1.5]) grain.push(await shoot(renderer, pipeline, camera, { time }));
    pipeline.dispose();
    return { shaded, long, flat, grain, fov };
  },

  async rawViews() {
    const renderer = await bed;
    const { scene } = litRoom();
    const catcher = put(
      scene,
      new THREE.PlaneGeometry(8, 8),
      new THREE.ShadowMaterial({ opacity: 0.55 }),
      [0, 0.02, 0],
    );
    catcher.rotation.x = -Math.PI / 2;
    const camera = perspective(45, [0, 1.6, 3.6], [0, 0.7, -0.8]);
    const views: Record<string, string>[] = [];
    for (const options of [{}, { ao: false, bloom: false, opticalFinish: false }] as const) {
      const pipeline = await createPostPipeline(renderer, scene, camera, {
        draft: true,
        multisampling: 0,
        ...options,
        profile: "photoreal",
      });
      const seen: Record<string, string> = {};
      for (const mode of [
        "off",
        "normals",
        "albedo",
        "roughness",
        "clay",
        "false-color",
      ] as const) {
        pipeline.debugMode = mode;
        seen[mode] = await shoot(renderer, pipeline, camera, { time: 1.5 });
      }
      pipeline.debugMode = "off";
      seen.back = await shoot(renderer, pipeline, camera, { time: 1.5 });
      pipeline.dispose();
      views.push(seen);
    }
    empty(scene);
    return views;
  },
});
