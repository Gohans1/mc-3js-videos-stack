import {
  applyDirectionalLightMap, applyIblDiffuseScale, applyRoomClampedProbe, attachBakedLightmap, bakeBounceLight, bakeRoomField, bakeSkyFadeProbe,
  bakeStreetField, bakeTwoBounceRoomEnv, capSkySun, createPolishedProbe, createSpotBounceRSM, followRoomFields, furnishRoomField, loadBakedLightmap,
  prewarmShaders,
} from "film-stage/bounce";
import {
  bakeContactShade, bakeLightWash, bakePoolGlow, bakeToeGlow, createDeskShade, createFloorShade, createFootShadows, createRoundShade, createSoftSpots,
  createTableShade,
} from "film-stage/contact";
import { halfFloats, hdriSun, splitSun, unclippedHdr } from "film-stage/hdri-sun";
import { ANIMATED_GOBO_PRESET_IDS, createAnimatedGobo, createGoboTexture, createStainedGlassLight, getCachedGoboTexture, loadIesSpotMap } from "film-stage/gobo";
import { computeUpstageRig, createMotivatedPractical, KELVIN_PAIRS, sunStateAt, warmEdgeLight } from "film-stage/lighting-craft";
import {
  applyLightingRig, applySetLight, bakeBoxProbe, bakeSceneProbe, buildEnvironmentScene, createAreaLight, createDualCascadeSun, createEnvironment, createLightingRig,
  createLookdevBalls, createPhysicalSkyEnvironment, createSkyEnvironment, ENVIRONMENT_PRESETS, loadCinemaEnvironment, loadHDREnvironment, resizeShadowWindow,
  shareSkyLight, softenSunShadow, unshareSkyLight,
} from "film-stage/lights";
import { cloneLightsState, DEFAULT_LIGHTS, GOBO_PRESET_IDS, KELVIN_CHIPS, kelvinToHex, LIGHT_PRESET_IDS, LIGHT_PRESETS, lightsAt } from "film-stage/lights-meta";
import { loadRealModel, loadRealSurface, LOOKDEV_PROFILE_IDS, setupIndoorGI, setupLookdev } from "film-stage/lookdev";
import {
  applyShadowCastHierarchy, configureShadowLight, createCascadedSun, createSplitShadowRig, disablePCSS, enablePCSS, followSunShadow, installStablePCF,
  snapShadowCamera, uninstallStablePCF,
} from "film-stage/shadows";
import { drawScene } from "golden/side";
import * as THREE from "three";

import { area, checker, cornell, daySky, demo, eachTime, floor, look, materialOf, mesh, onBall, plain, room, sunlight, v, type V3, yard } from "../kit";
import type { Scene, Stage } from "../stage";

const light = area("film-stage", "lights");
const hdri = area("film-stage", "hdri-sun");
const meta = area("film-stage", "lights-meta");
const craft = area("film-stage", "lighting-craft");
const gobo = area("film-stage", "gobo");
const shadow = area("film-stage", "shadows");
const bounce = area("film-stage", "bounce");
const contact = area("film-stage", "contact");
const lookdev = area("film-stage", "lookdev");

function mirrors({ scene, camera }: Stage, texture: THREE.Texture) {
  scene.environment = texture;
  scene.background = texture;
  scene.backgroundBlurriness = 0.25;
  const looks = [{ metalness: 1, roughness: 0.03, color: 0xffffff }, { roughness: 0.75, color: 0x808080 }, { roughness: 0.25, color: 0xd8472f }];
  looks.forEach((made, i) => scene.add(mesh(new THREE.SphereGeometry(0.72, 96, 64), new THREE.MeshStandardMaterial(made), [(i - 1) * 1.7, 0, 0])));
  look(camera, [0, 0.3, 6.4], [0, 0, 0]);
}

const environment = (id: string, names: string[], make: (renderer: Stage["renderer"]) => { texture: THREE.Texture } | Promise<{ texture: THREE.Texture }>) =>
  light(`environment/${id}`, names, async (stage) => mirrors(stage, (await make(stage.renderer)).texture));

function twoLights(scene: THREE.Scene, key: THREE.ColorRepresentation, fill: THREE.ColorRepresentation) {
  const warm = new THREE.SpotLight(key, 90, 0, 0.75, 0.6);
  warm.position.set(-3.2, 2.8, 2.6);
  warm.castShadow = true;
  const cool = new THREE.SpotLight(fill, 46, 0, 0.8, 0.8);
  cool.position.set(3.4, 2.2, 2.4);
  for (const one of [warm, cool]) {
    one.target.position.set(0, 1.1, 0);
    scene.add(one, one.target);
  }
}

async function throughGobo(stage: Stage, texture: THREE.Texture) {
  await room(stage);
  const lamp = new THREE.SpotLight(0xffe6bf, 260, 0, 0.5, 0.35);
  lamp.position.set(-2.4, 2.9, 5);
  lamp.target.position.set(0, 1.25, -1.2);
  lamp.map = texture;
  lamp.castShadow = true;
  stage.scene.add(lamp, lamp.target, new THREE.HemisphereLight(0x8ea6d8, 0x40362c, 0.5));
}

async function rigged(stage: Stage) {
  await room(stage);
  return createLightingRig(stage.scene, { target: [0, 1.1, 0], shadowExtent: 4 });
}

/** Tall posts whose long shadows cross the floor: shows the shape and softness of any shadow. */
function posts({ scene, camera }: Stage) {
  scene.background = new THREE.Color(0x9db4c8);
  const ground = floor(plain(0xc9c2b2, 0.9), 60);
  scene.add(ground, new THREE.HemisphereLight(0xbcd4f2, 0x6a5d4c, 0.9));
  for (let i = 0; i < 7; i++) {
    scene.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 1 + i * 0.35, 24), plain(0x9a4a32), [(i - 3) * 1.1, (1 + i * 0.35) / 2, -i * 0.8]));
    scene.add(mesh(new THREE.SphereGeometry(0.25, 32, 24), plain(0x4a7fb0), [(i - 3) * 1.1 + 0.5, 0.25, 1.4 - i * 0.8]));
  }
  look(camera, [0, 3, 9], [0, 0.8, -1], 42);
  return ground;
}

const SUN_WAY: V3 = [0.55, 0.62, 0.42];
const probeBounds = (min: V3, max: V3, probe: V3) => ({ boxMin: v(...min), boxMax: v(...max), probePos: v(...probe) });

export const scenes: Scene[] = [
  ...LIGHT_PRESET_IDS.map((id) =>
    meta(`preset/${id}`, ["LIGHT_PRESETS", "LIGHT_PRESET_IDS", "film-stage/lights#createLightingRig", "film-stage/lights#applyLightingRig"], async (stage) => {
      const rig = await rigged(stage);
      // These light themselves mostly with a sky; without one some are black.
      if (id.startsWith("photoreal")) stage.scene.environment = await daySky();
      applyLightingRig(rig, LIGHT_PRESETS[id].state);
    }),
  ),
  meta("lights-at", ["lightsAt", "cloneLightsState", "DEFAULT_LIGHTS"], async (stage) => {
    const rig = await rigged(stage);
    const doc = { keys: [{ t: 0, preset: "warm-hearth" }, { t: 2, preset: "daylight-exterior" }] };
    return eachTime(stage, (t) => applyLightingRig(rig, lightsAt(doc, t), t, { setExposure: (exposure) => void (stage.renderer.toneMappingExposure = exposure) }));
  }, [0, 1, 2]),
  ...KELVIN_CHIPS.map(({ k }) =>
    meta(`kelvin/${k}`, ["KELVIN_CHIPS", "kelvinToHex"], async (stage) => {
      await room(stage);
      twoLights(stage.scene, kelvinToHex(k), kelvinToHex(k));
    }),
  ),
  ...Object.values(KELVIN_PAIRS).map(({ id }) =>
    craft(`pair/${id}`, ["KELVIN_PAIRS", "computeUpstageRig"], async (stage) => {
      const rig = await rigged(stage);
      const made = computeUpstageRig({ camPos: [0.3, 1.32, 2.75], target: [0, 1.1, 0], pair: id, pattern: "rembrandt" });
      applyLightingRig(rig, { ...cloneLightsState(DEFAULT_LIGHTS), ...made } as never);
    }),
  ),
  craft("warm-edge", ["warmEdgeLight"], async (stage) => {
    const rig = await rigged(stage);
    const state = cloneLightsState(DEFAULT_LIGHTS);
    const { negativeFill: _dark, ...key } = warmEdgeLight(state.key);
    applyLightingRig(rig, { ...state, key: { ...state.key, ...key }, fill: { ...state.fill, enabled: false } });
  }),
  ...(["ceiling-panel", "table-lamp", "street-lamp", "window-portal", "neon-sign", "screen", "flashlight"] as const).map((kind) =>
    craft(`practical/${kind}`, ["createMotivatedPractical"], async (stage) => {
      const rig = await rigged(stage);
      const state = cloneLightsState(DEFAULT_LIGHTS);
      const practicals = createMotivatedPractical({ id: "lamp", kind, at: [-1.2, 1.9, 1.4], subjectPos: [0.2, 1.2, 0] });
      applySetLight(rig, { key: { enabled: false }, fill: { enabled: false }, rim: { enabled: false }, hemi: { intensity: 0.25 }, practicals, exposure: state.exposure });
    }),
  ),
  craft("sun-arc", ["sunStateAt"], async (stage) => {
    const rig = await rigged(stage);
    const state = cloneLightsState(DEFAULT_LIGHTS);
    return eachTime(stage, (hour) => {
      const sun = sunStateAt(hour);
      applyLightingRig(rig, { ...state, key: { ...state.key, ...sun.key }, world: { ...state.world, ...sun.world }, exposure: sun.exposure });
    });
  }, [6.5, 12, 18]),

  light("set-light", ["applySetLight"], async (stage) => {
    const rig = await rigged(stage);
    applySetLight(rig, {
      exposure: 1.1,
      key: { color: "#ffd6a0", intensity: 3.4, azimuth: 40, elevation: 32, shadowExtent: 4 },
      fill: { color: "#86a8ff", intensity: 0.6 },
      hemi: { sky: "#a9c4ff", ground: "#5a4636", intensity: 0.5 },
      rim: { color: "#ffffff", intensity: 2 },
      fog: { mode: "linear", color: "#3a4658", near: 2, far: 9 },
      background: "#3a4658",
    }, [0, 1.1, 0], [0.3, 1.32, 2.75]);
    resizeShadowWindow(rig, 3, 20);
  }),
  light("soft-sun-shadow", ["softenSunShadow", "resizeShadowWindow"], async (stage) => {
    const rig = await rigged(stage);
    applyLightingRig(rig, LIGHT_PRESETS[LIGHT_PRESET_IDS[0]].state);
    resizeShadowWindow(rig, 3, 20);
    return eachTime(stage, (degrees) => softenSunShadow(rig, { index: 3, count: 8 } as never, degrees));
  }, [0, 6]),
  ...(Object.keys(ENVIRONMENT_PRESETS) as (keyof typeof ENVIRONMENT_PRESETS)[]).map((id) =>
    environment(`preset/${id}`, ["createEnvironment", "ENVIRONMENT_PRESETS"], (renderer) => createEnvironment(renderer, { preset: id })),
  ),
  light("environment/panels", ["buildEnvironmentScene"], (stage) => {
    const panels = buildEnvironmentScene("studio");
    look(stage.camera, [0, 1, 0], [0, 1.6, -4], 100);
    return () => drawScene(stage.renderer, panels, stage.camera);
  }),
  environment("sky", ["createSkyEnvironment"], (renderer) => createSkyEnvironment(renderer, { preset: "golden-hour" })),
  environment("physical-sky", ["createPhysicalSkyEnvironment"], (renderer) => createPhysicalSkyEnvironment(renderer, { preset: "daylight" }, { preset: "cumulus", time: 3 })),
  environment("hdr", ["loadHDREnvironment"], (renderer) => loadHDREnvironment(renderer, "demo/sky.hdr")),
  environment("cinema", ["loadCinemaEnvironment"], (renderer) => loadCinemaEnvironment(renderer, "demo/sky.hdr", { format: "hdr" })),
  light("scene-probe", ["bakeSceneProbe"], (stage) => {
    const { ball } = yard(stage);
    ball.visible = false;
    const probe = bakeSceneProbe(stage.renderer, stage.scene, { position: [0.95, 0.65, 0.2] });
    ball.visible = true;
    ball.material = new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.05, envMap: probe.texture });
  }),
  light("box-probe", ["bakeBoxProbe"], (stage) => {
    const { ball, bounds } = cornell(stage);
    const probe = bakeBoxProbe(stage.renderer, stage.scene, { boxMin: bounds.min, boxMax: bounds.max, probePos: bounds.probe, hide: [ball] });
    ball.material = new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.05, envMap: probe.texture });
  }),
  ...(["sky", "sun"] as const).map((kept) =>
    hdri(`split/${kept}`, ["splitSun", "hdriSun", "unclippedHdr", "halfFloats"], async (stage) => {
      const { sun: lamp, sky: fill } = yard(stage);
      const picture = (await unclippedHdr().loadAsync("demo/sky.hdr")) as THREE.DataTexture;
      const image = picture.image as unknown as { data: Float32Array; width: number; height: number };
      const { sky, sun } = splitSun(image);
      picture.image = { ...image, data: halfFloats(sky) } as never;
      picture.type = THREE.HalfFloatType;
      picture.mapping = THREE.EquirectangularReflectionMapping;
      picture.needsUpdate = true;
      fill.visible = false;
      stage.scene.background = picture;
      if (kept === "sky") {
        lamp.visible = false;
        stage.scene.environment = picture;
        return;
      }
      const { azimuth, elevation, color, intensity } = hdriSun({ ...image, data: image.data.slice() });
      const [turn, rise] = [azimuth, elevation].map((angle) => THREE.MathUtils.degToRad(angle)) as [number, number];
      lamp.position.set(Math.sin(turn) * Math.cos(rise), Math.sin(rise), Math.cos(turn) * Math.cos(rise)).multiplyScalar(8);
      lamp.color.set(color);
      lamp.intensity = Math.min(4, Math.max(1.5, intensity));
      if (Math.abs(sun.azimuth - azimuth) > 1e-3) throw new Error("splitSun and hdriSun find different suns");
    }),
  ),
  light("area-light", ["createAreaLight"], ({ scene, camera }) => {
    scene.add(floor(plain(0x8a8680, 0.25)), mesh(new THREE.SphereGeometry(0.6, 64, 48), plain(0xc8c4bc, 0.3), [0, 0.6, 0]));
    scene.add(createAreaLight({ color: "#ffd9a0", intensity: 9, width: 1.2, height: 1.8, at: [-1.8, 1.4, -0.6], lookAt: [0, 0.4, 0] }));
    look(camera, [0, 1.4, 4.4], [0, 0.6, 0]);
  }),
  light("lookdev-balls", ["createLookdevBalls"], async ({ scene, camera }) => {
    scene.background = scene.environment = await daySky();
    scene.add(createLookdevBalls({ radius: 0.6, at: [0, 0, 0], spacing: 1.5 }).group, sunlight());
    look(camera, [0, 0.1, 4.2], [0, 0, 0]);
  }),
  light("dual-cascade-sun", ["createDualCascadeSun"], (stage) => {
    posts(stage);
    const sun = sunlight(0xfff1dc, 3, [6, 7, 5], 3);
    const wide = createDualCascadeSun({ mapSize: 2048 });
    wide.follow(sun, [0, 0, 0], 14);
    stage.scene.add(sun, sun.target, wide.light, wide.light.target);
  }),
  // Two suns light the same ground; the shared patch hands over from one to the other, without it they add up.
  ...(["on", "off"] as const).map((patch) =>
    light(`share-sky-light/${patch}`, ["shareSkyLight", "unshareSkyLight"], (stage) => {
      shareSkyLight();
      if (patch === "off") unshareSkyLight();
      posts(stage);
      const sun = sunlight(0xfff1dc, 1.5, [6, 7, 5], 3);
      const wide = createDualCascadeSun({ mapSize: 2048, installShaderPatch: false });
      wide.follow(sun, [0, 0, 0], 14);
      stage.scene.add(sun, sun.target, wide.light, wide.light.target);
    }),
  ),

  ...GOBO_PRESET_IDS.map((id) => gobo(`still/${id}`, ["createGoboTexture", "film-stage/lights-meta#GOBO_PRESET_IDS"], (stage) => throughGobo(stage, createGoboTexture(id)))),
  gobo("cached", ["getCachedGoboTexture"], (stage) => throughGobo(stage, getCachedGoboTexture("window"))),
  ...ANIMATED_GOBO_PRESET_IDS.map((id) =>
    gobo(`moving/${id}`, ["createAnimatedGobo", "ANIMATED_GOBO_PRESET_IDS"], async (stage) => {
      const pattern = createAnimatedGobo(id);
      await throughGobo(stage, pattern.texture);
      return eachTime(stage, pattern.update);
    }, [0, 1.7]),
  ),
  gobo("ies", ["loadIesSpotMap", "iesToSpotMap"], async (stage) => throughGobo(stage, await loadIesSpotMap("golden/downlight.ies", { size: 256 }))),
  gobo("stained-glass", ["createStainedGlassLight"], (stage) => {
    const { scene, camera } = stage;
    scene.background = new THREE.Color(0x0d0f14);
    scene.add(floor(plain(0xb8b0a4, 0.8)), new THREE.HemisphereLight(0x8899bb, 0x332a22, 0.4));
    scene.add(createStainedGlassLight({ seed: 5, position: [0, 1.6, -1.6], target: [0, 0, 1.4], paneWidth: 1.6, paneHeight: 2.2, castShadow: true }).group);
    look(camera, [1.6, 2.2, 5.6], [0, 0.9, -0.4]);
  }),

  shadow("cascaded-sun", ["createCascadedSun"], (stage) => {
    posts(stage);
    const sun = createCascadedSun(stage.scene, stage.camera, { cascades: 3, maxFar: 40, shadowMapSize: 1024, sunDir: SUN_WAY, intensity: 3 });
    sun.setupScene(stage.scene);
    stage.camera.updateProjectionMatrix();
    stage.camera.updateMatrixWorld();
    sun.updateFrustums();
    sun.update();
  }),
  ...(["on", "removed"] as const).flatMap((state) => [
    shadow(`stable-pcf/${state}`, ["installStablePCF", "uninstallStablePCF"], (stage) => {
      installStablePCF({ samples: 16, radiusScale: 1 });
      if (state === "removed") uninstallStablePCF();
      posts(stage);
      const sun = sunlight(0xfff1dc, 3, [6, 7, 5], 8);
      sun.shadow.radius = 4;
      stage.scene.add(sun);
    }),
    shadow(`pcss/${state}`, ["enablePCSS", "disablePCSS"], (stage) => {
      enablePCSS({ renderer: stage.renderer, autoSwitchShadowMapType: true, lightSize: 0.02 });
      if (state === "removed") disablePCSS();
      posts(stage);
      stage.scene.add(sunlight(0xfff1dc, 3, [6, 7, 5], 8));
    }),
  ]),
  shadow("configured", ["configureShadowLight", "snapShadowCamera", "applyShadowCastHierarchy"], (stage) => {
    posts(stage);
    applyShadowCastHierarchy(stage.scene, { minCastRadius: 0.3 });
    const sun = sunlight(0xfff1dc, 3, [6, 7, 5], 8);
    stage.scene.add(sun, sun.target);
    configureShadowLight(sun, { castShadow: true, mapSize: 1024, bounds: new THREE.Box3(v(-4, 0, -6), v(4, 3, 2)), padding: 0.5, radius: 2, snap: true });
    snapShadowCamera(sun, [0, 0, -1]);
  }),
  shadow("split-rig", ["createSplitShadowRig"], (stage) => {
    posts(stage);
    const rig = createSplitShadowRig({ scene: stage.scene, sunDir: SUN_WAY, intensity: 3, staticExtent: 12, dynamicExtent: 2, dynamicTarget: [0, 0, 1] });
    if (!rig.staticLight.parent) stage.scene.add(rig.staticLight, rig.staticLight.target, rig.dynamicLight, rig.dynamicLight.target);
    rig.refreshStatic();
  }),
  shadow("follow-sun", ["followSunShadow"], async (stage) => {
    const rig = await rigged(stage);
    applyLightingRig(rig, LIGHT_PRESETS[LIGHT_PRESET_IDS[0]].state);
    stage.camera.updateMatrixWorld();
    followSunShadow(rig, stage.camera, [-0.08, 1.12, 0]);
  }),

  bounce("probe-grid", ["bakeBounceLight"], (stage) => {
    cornell(stage);
    const baked = bakeBounceLight(stage.renderer, stage.scene, { center: [0, 1.5, 0], size: [3.6, 2.7, 3.6], spacing: 0.9, bounces: 2, plainSurfaces: true });
    stage.scene.add(baked.grid);
  }),
  bounce("two-bounce-env", ["bakeTwoBounceRoomEnv"], (stage) => {
    const { bounds } = cornell(stage);
    stage.scene.environment = bakeTwoBounceRoomEnv(stage.renderer, stage.scene, { position: bounds.probe, bounces: 2, plainSurfaces: true }).texture;
  }),
  bounce("room-field", ["bakeRoomField", "furnishRoomField", "followRoomFields"], (stage) => {
    const { bounds, ball, block, walls } = cornell(stage);
    const field = bakeRoomField(stage.renderer, stage.scene, { ...bounds, spacing: 1, bounces: 2, plainSurfaces: true, hide: [ball] });
    const shell = new THREE.Group().add(...walls, block);
    stage.scene.add(shell, field.grid.grid);
    furnishRoomField(shell, bounds)(field);
    followRoomFields(ball)(field);
  }),
  bounce("street-field", ["bakeStreetField"], async (stage) => {
    const { ball } = yard(stage);
    stage.scene.background = await daySky();
    stage.scene.environment = bakeStreetField(stage.renderer, stage.scene, [0, 1, 0], { hide: [ball] }).texture;
    ball.material = new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.1 });
  }),
  bounce("cap-sky-sun", ["capSkySun"], async (stage) => {
    const { sun } = yard(stage);
    sun.visible = false;
    const sky = (await daySky()) as THREE.DataTexture;
    capSkySun(sky, 0.99);
    sky.needsUpdate = true;
    stage.scene.environment = stage.scene.background = sky;
  }),
  bounce("polished-probe", ["createPolishedProbe"], (stage) => {
    const { ball, bounds, walls } = cornell(stage);
    const probe = bakeBoxProbe(stage.renderer, stage.scene, { boxMin: bounds.min, boxMax: bounds.max, probePos: bounds.probe, hide: [ball] });
    const shiny = new THREE.MeshStandardMaterial({ color: 0xb8b0a4, roughness: 0.08, envMap: probe.texture });
    walls[0]!.material = createPolishedProbe(shiny, probeBounds(bounds.min, bounds.max, bounds.probe), { irradianceScale: 0.4 });
  }),
  bounce("room-clamped-probe", ["applyRoomClampedProbe"], (stage) => {
    const { ball, bounds } = cornell(stage);
    const probe = bakeSceneProbe(stage.renderer, stage.scene, { position: bounds.probe });
    ball.material = applyRoomClampedProbe(new THREE.MeshStandardMaterial({ metalness: 0.9, roughness: 0.12, envMap: probe.texture }), { min: bounds.min, max: bounds.max });
  }),
  bounce("spot-bounce", ["createSpotBounceRSM"], (stage) => {
    const { lamp, walls, block, ball } = cornell(stage);
    lamp.position.set(1.4, 2.6, 1.6);
    lamp.target.position.set(-2, 1, -0.6);
    const rsm = createSpotBounceRSM({ size: 256, bounceIntensity: 3, addToScene: true });
    for (const one of [...walls, block, ball]) rsm.apply(materialOf(one));
    return eachTime(stage, () => rsm.update(stage.renderer, stage.scene, lamp));
  }),
  bounce("sky-fade-probe", ["bakeSkyFadeProbe"], async (stage) => mirrors(stage, bakeSkyFadeProbe(stage.renderer, await daySky(), null, { turnDeg: 60, fadeStart: 0.4, size: 256 }).texture)),
  bounce("ibl-diffuse-scale", ["applyIblDiffuseScale"], onBall(() => {
    const material = plain(0xc05a3a, 0.4);
    applyIblDiffuseScale(material, 0.25);
    return material;
  })),
  bounce("directional-lightmap", ["applyDirectionalLightMap"], ({ scene, camera }) => {
    const wall = new THREE.PlaneGeometry(3, 2);
    wall.setAttribute("uv1", wall.getAttribute("uv").clone());
    const map = checker(6);
    map.channel = 1;
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, lightMap: map, lightMapIntensity: 3 });
    scene.add(new THREE.Mesh(wall, applyDirectionalLightMap(material, { momentStrength: 0.8 })));
    look(camera, [0, 0, 3.8], [0, 0, 0]);
  }),
  bounce("baked-lightmap", ["loadBakedLightmap", "attachBakedLightmap"], async (stage) => {
    const { ground, sun } = yard(stage);
    sun.visible = false;
    const sheet = checker(10).image as HTMLCanvasElement;
    const baked = await loadBakedLightmap(sheet.toDataURL("image/png"), { format: "png", intensity: 3, renderer: stage.renderer });
    attachBakedLightmap(ground, baked, { ensureUv1FromUv: true });
  }),
  bounce("prewarmed", ["prewarmShaders"], async (stage) => {
    yard(stage);
    await prewarmShaders(stage.renderer, stage.scene, stage.camera);
  }),

  contact("baked-shade", ["bakeContactShade"], (stage) => {
    const { sun, ground } = yard(stage);
    sun.visible = false;
    const under = new THREE.Group();
    stage.scene.add(under);
    bakeContactShade(stage.renderer, stage.scene, [{ name: "yard", parent: under, at: [0, 0.003, 0], w: 6, d: 4, reach: 0.6, strength: 1.4, hide: (one) => one === ground }]);
  }),
  contact("soft-spots", ["createSoftSpots"], (stage) => {
    const { sun } = yard(stage);
    sun.visible = false;
    const spots = createSoftSpots(2);
    spots.set(0, [-1.05, 0.004, 0], 1.9, 1.9, 0.4, 0.9);
    spots.set(1, [0.95, 0.004, 0.2], 1.1, 1.1, 0, 0.8);
    stage.scene.add(spots.mesh);
  }),
  ...(["fall", "pool", "scallop"] as const).map((shape) =>
    contact(`light-wash/${shape}`, ["bakeLightWash"], ({ scene, camera }) => {
      const wall = mesh(new THREE.PlaneGeometry(6, 4), plain(0x6a625a, 0.9), [0, 1.5, 0]);
      scene.add(wall, new THREE.HemisphereLight(0xffffff, 0x555555, 0.8));
      bakeLightWash(scene, "wash", shape, 1.5, [-1.4, 0, 1.4].map((x) => new THREE.Matrix4().compose(v(x, 1.5, 0.01), new THREE.Quaternion(), v(1.2, 2.4, 1))));
      look(camera, [0, 1.5, 5], [0, 1.5, 0]);
    }),
  ),
  contact("toe-and-pool-glow", ["bakeToeGlow", "bakePoolGlow"], ({ scene, camera }) => {
    scene.add(floor(plain(0x5b544c, 0.8)), new THREE.HemisphereLight(0xffffff, 0x555555, 0.6));
    const kick = new THREE.Group();
    kick.position.set(0, 0.01, -0.8);
    scene.add(kick);
    bakeToeGlow(kick, 3, 0.6, 2);
    bakePoolGlow(scene, "pools", 1.6, [{ at: [-1, 0.01, 0.8], w: 1.2, d: 1.2 }, { at: [1, 0.01, 0.8], w: 1.6, d: 0.9 }], "#9ec8ff");
    look(camera, [0, 2.6, 3.6], [0, 0, 0]);
  }),
  contact("painted-shades", ["createDeskShade", "createRoundShade", "createTableShade", "createFloorShade"], ({ scene, camera }) => {
    scene.add(floor(plain(0xb9b1a4, 0.9)), new THREE.HemisphereLight(0xffffff, 0x888888, 2));
    const put = (shade: THREE.Object3D, thing: THREE.Mesh, x: number) => {
      shade.position.x = x;
      thing.position.x = x;
      scene.add(shade, thing);
    };
    put(createDeskShade(0.9, 0.6), mesh(new THREE.BoxGeometry(0.9, 0.25, 0.6), plain(0x7f4a2c), [0, 0.14, 0]), -1.9);
    put(createRoundShade(0.4), mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.4, 48), plain(0x46705a), [0, 0.21, 0]), -0.6);
    put(createTableShade(1, 0.8, (pen) => {
      pen.fillStyle = "rgba(0,0,0,0.8)";
      pen.fillRect(-0.3, -0.2, 0.6, 0.4);
    }, 0.2), mesh(new THREE.BoxGeometry(0.6, 0.2, 0.4), plain(0x3f5f8f), [0, 0.11, 0]), 0.7);
    const stool = new THREE.Group();
    for (const [x, z] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]] as const) stool.add(mesh(new THREE.BoxGeometry(0.07, 0.5, 0.07), plain(0x8a6a44), [x, 0.25, z]));
    stool.add(mesh(new THREE.BoxGeometry(0.65, 0.06, 0.65), plain(0x8a6a44), [0, 0.53, 0]));
    const stood = createFloorShade(stool);
    stood.position.x = 1.9;
    scene.add(stood);
    look(camera, [0, 2.1, 4.8], [0, 0.1, 0]);
  }),
  contact("foot-shadows", ["createFootShadows"], async (stage) => {
    const { person } = await demo();
    stage.scene.background = new THREE.Color(0x8d99a5);
    stage.scene.add(floor(plain(0xc4bcae, 0.9)), new THREE.HemisphereLight(0xffffff, 0x888888, 2.4), person);
    person.updateMatrixWorld(true);
    createFootShadows(person, stage.scene).follow(0);
    look(stage.camera, [0.9, 0.55, 1.5], [0.22, 0.08, 0.1]);
  }),

  ...LOOKDEV_PROFILE_IDS.map((profile) =>
    lookdev(`setup/${profile}`, ["setupLookdev", "createLookdevLightingUpdater", "LOOKDEV_PROFILE_IDS", "film-stage/post-meta#LOOKDEV_PROFILES"], async (stage) => {
      const { scene, camera, width, height } = stage;
      await room(stage);
      scene.environment = await daySky();
      const canvas = document.createElement("canvas");
      const ready = await setupLookdev({ canvas, width, height, scene, camera, profile, lighting: { target: [0, 1.1, 0], shadowExtent: 4 } });
      return (t) => {
        ready.trackShadowTarget([0, 1.1, 0]);
        ready.updateLighting([{ t: 0, preset: "studio-three-point" }], t);
        ready.post.setTime(t);
        ready.post.render(camera);
        return canvas;
      };
    }),
  ),
  lookdev("indoor-gi", ["setupIndoorGI"], (stage) => {
    const { ball } = cornell(stage);
    ball.material = new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.15 });
    setupIndoorGI(stage.renderer, stage.scene, { center: [0, 1.5, 0], size: [3.6, 2.7, 3.6], spacing: 1.2, bounces: 1, plainSurfaces: true, reflection: "room", boxProjected: true }).activate(stage.scene);
  }),
  lookdev("real-model", ["loadRealModel"], async (stage) => {
    const { scene, camera } = stage;
    scene.background = new THREE.Color(0x8fa3b5);
    scene.environment = await daySky();
    const rocks = await loadRealModel("demo/rocks.glb", "rocks");
    const box = new THREE.Box3().setFromObject(rocks);
    const at = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    scene.add(rocks, sunlight(0xfff2dc, 2.5, [-3, 5, 4]));
    look(camera, [at.x + size * 0.7, at.y + size * 0.6, at.z + size * 1.1], at.toArray());
  }),
  lookdev("real-surface", ["loadRealSurface"], onBall(() => loadRealSurface("golden/mud", { repeat: [3, 2] }))),
];

