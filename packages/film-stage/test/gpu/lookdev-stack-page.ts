import * as THREE from "three/webgpu";

import { getModelTextureLoader, getSurfaceTextureLoader } from "../../src/assets";
import { createOutlineHighlight } from "../../src/highlight";
import {
  applySetLight,
  bakeSceneProbe,
  createAreaLight,
  createEnvironment,
  createLightingRig,
  createSkyEnvironment,
} from "../../src/lights";
import { setupLookdev } from "../../src/lookdev";
import { createParticleEmitter, createParticleField } from "../../src/particles";
import { createPostPipeline } from "../../src/post";
import { createScreenEffect } from "../../src/post-lens";
import {
  createCelestialDisc,
  createCloudLayer,
  createSkyDome,
  createStarfield,
  createStudioBackdrop,
} from "../../src/sky";
import {
  createCausticsPlane,
  createFlame,
  createHazeLayer,
  createVolumetricBeam,
  createWaterSurface,
  createWetGround,
  createXRayMaterial,
} from "../../src/surfaces";
import { bed, bentCylinder, empty, H, makeCanvas, perspective, shoot, W } from "./bed";

Object.assign(window, {
  async everything() {
    const renderer = await bed;
    const before = renderer.info.memory.textures;
    const scene = new THREE.Scene();
    const camera = perspective(50, [0, 3.2, 9], [0, 1, 0], 0.1, 200);
    const made: { dispose(): void }[] = [];
    const keep = <T extends { dispose(): void }>(part: T): T => {
      made.push(part);
      return part;
    };

    const backdrop = keep(createStudioBackdrop({ preset: "explainer-cyan", aspect: W / H }));
    const sky = keep(createSkyDome({ preset: "daylight", radius: 80 }));
    const sun = keep(createCelestialDisc({ kind: "sun", shape: "round", distance: 65 }));
    const stars = keep(createStarfield({ count: 120, radius: 72 }));
    const clouds = keep(createCloudLayer({ altitude: 24, cell: 4, gridSize: 16, seed: 7 }));
    const haze = keep(createHazeLayer({ span: 40, count: 8, layers: 1, textureSize: 32, y: 2 }));
    const motes = keep(
      createParticleField({
        preset: "dust-motes",
        count: 64,
        bounds: [10, 6, 10],
        textureSize: 32,
      }),
    );
    for (const part of [sky, sun, stars, clouds, haze, motes]) part.follow(camera);
    stars.update(1.5);
    clouds.update(2.5);
    motes.update(1.5);

    const water = keep(createWaterSurface({ preset: "ocean", size: 60, y: 0, textureSize: 64 }));
    water.update(1.5);
    const wet = keep(createWetGround({ width: 6, depth: 6, res: 64, y: 0.03 }));
    wet.mesh.position.set(-4, 0.03, 2);
    const caustics = keep(createCausticsPlane({ size: 20, y: 0.04 }));
    caustics.update(1.5);
    const beam = keep(
      createVolumetricBeam({ length: 6, radius: 1.5, color: "#fff4dc", intensity: 0.9 }),
    );
    beam.mesh.position.set(-2.5, 5, 0);
    const flame = keep(createFlame({ preset: "campfire", width: 0.9, height: 1.6 }));
    flame.mesh.position.set(1.8, 0.8, 1.2);
    flame.update(1.5);
    const sparks = keep(
      createParticleEmitter({
        preset: "sparks",
        origin: [0, 1.5, 0],
        triggerAt: 1,
        count: 24,
        textureSize: 32,
      }),
    );
    sparks.update(1.25);
    const glass = createXRayMaterial({ preset: "xray-cyan", pulse: 0.3 });
    glass.update(1.5);
    const bones = new THREE.Mesh(new THREE.SphereGeometry(0.9, 16, 12), glass);
    bones.position.set(2.4, 1.4, 1);
    const island = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 1.4, 2.2),
      new THREE.MeshStandardMaterial({ color: 0xc2b294, roughness: 0.7, metalness: 0.1 }),
    );
    island.position.y = 0.7;
    island.castShadow = island.receiveShadow = true;
    const area = createAreaLight({
      color: 0xfff0d4,
      intensity: 4,
      width: 3,
      height: 2,
      at: [0, 3.5, 4],
      lookAt: [0, 1, 0],
    });
    scene.add(
      ...[backdrop, sky, sun, clouds, motes, water, wet, caustics, beam, flame, sparks].map(
        ({ mesh }) => mesh,
      ),
      stars.points,
      haze.group,
      bones,
      island,
      area,
    );
    const rig = keep(
      createLightingRig(scene, { target: [0, 1, 0], shadowExtent: 12, shadowMapSize: 512 }),
    );
    keep(createOutlineHighlight(island, { mode: "outline", color: "#ffdd55" })).set(0.8);
    const probe = keep(bakeSceneProbe(renderer, scene, { position: [0, 2, 0], size: 64 }));
    applySetLight(
      rig,
      {
        key: { color: "#fff4de", intensity: 2.6, azimuth: 35, elevation: 42, castShadow: true },
        hemi: { sky: "#9cc4f0", ground: "#364452", intensity: 0.7 },
        rim: { color: "#d8ebff", intensity: 0.9, mode: "camera-back" },
        environment: probe.texture,
        environmentIntensity: 0.65,
      },
      [0, 1, 0],
      camera.position,
    );
    const pipeline = keep(
      await createPostPipeline(renderer, scene, camera, { profile: "outdoor-natural" }),
    );
    const rgb = await shoot(renderer, pipeline, camera, { time: 1.5 });
    const again = await shoot(renderer, pipeline, camera, { time: 1.5 });
    const lit = scene.environment === probe.texture;
    for (const part of made.reverse()) part.dispose();
    empty(scene);
    await renderer.settled();
    return { rgb, again, lit, left: renderer.info.memory.textures - before };
  },

  async environments() {
    const renderer = await bed;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    scene.add(
      new THREE.Mesh(
        new THREE.SphereGeometry(1.1, 24, 16),
        new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.14 }),
      ),
    );
    const camera = perspective(45, [0, 0.2, 3.2], [0, 0, 0]);
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "outdoor-natural",
      bloom: false,
    });
    const lit: Record<string, string> = {};
    for (const [name, environment] of Object.entries({
      sky: createSkyEnvironment(renderer, { preset: "daylight" }),
      studio: createEnvironment(renderer, { preset: "studio" }),
      room: createEnvironment(renderer, { preset: "room" }),
    })) {
      scene.environment = environment.texture;
      lit[name] = await shoot(renderer, pipeline, camera);
      scene.environment = null;
      environment.dispose();
    }
    pipeline.dispose();
    empty(scene);
    return lit;
  },

  async clippedXray() {
    const renderer = await bed;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    const camera = perspective(45, [0, 1, 3.6], [0, 1, 0]);
    const cut = new THREE.ClippingGroup();
    cut.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 1)];
    scene.add(cut);
    const material = createXRayMaterial({ preset: "xray-cyan", intensity: 2.2 });
    const tapes = [0, 1].map(() =>
      createScreenEffect("vhs-crt", { intensity: 0.25, grain: 0, tracking: 0 }),
    );
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      profile: "explainer-clean",
      dither: 0,
      afterToneMap: tapes,
    });
    const shots: Record<string, string> = {};
    for (const [name, mesh] of Object.entries({
      sphere: new THREE.Mesh(new THREE.SphereGeometry(0.85, 24, 16), material),
      skinned: bentCylinder([0.45, 2, 20, 8], 0.55, material),
    })) {
      mesh.position.y = 1;
      cut.add(mesh);
      shots[name] = await shoot(renderer, pipeline, camera);
      cut.remove(mesh);
      mesh.geometry.dispose();
    }
    pipeline.dispose();
    for (const tape of tapes) tape.dispose();
    material.dispose();
    return shots;
  },

  async twoLookdevs() {
    const open = () =>
      setupLookdev({
        scene: new THREE.Scene(),
        camera: perspective(45, [0, 1, 4], [0, 1, 0]),
        canvas: makeCanvas(64, 64),
        width: 64,
        height: 64,
      });
    const first = await open();
    const second = await open();
    const holds = (loader: unknown) =>
      getModelTextureLoader() === loader && getSurfaceTextureLoader() === loader;
    const loaders = [!!first.ktx2Loader && holds(second.ktx2Loader)];
    second.dispose();
    loaders.push(holds(first.ktx2Loader));
    first.dispose();
    loaders.push(holds(null));
    return loaders;
  },
});
