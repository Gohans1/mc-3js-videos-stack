import { createDayNightCycle, createSkyProbeCache, createStormLightning } from "film-stage/day-night";
import { createPhysicalSkyEnvironment } from "film-stage/lights";
import {
  BACKDROP_PRESET_IDS, createCelestialDisc, createCloudLayer, createDualHdriSky, createDuskDome, createHorizonSkirt, createPhysicalSkyDome,
  createProceduralMoonTexture, createSkyDome, createStarfield, createStudioBackdrop, createVolumetricCloudDome, PHYSICAL_SKY_PRESET_IDS,
  SKY_PRESET_IDS, VOLUMETRIC_CLOUD_PRESET_IDS,
} from "film-stage/sky";
import { createPhysicalMaterial } from "film-stage/surfaces";
import { SKY_PRESETS as LAB_SKIES, sunDirectionFromAngles } from "repo/packages/camera-lab/src/engine/skyRig";
import { drawScene } from "golden/side";
import * as THREE from "three";

import { area, daySky, floor, look, mesh, pinned, plain, v, yard } from "../kit";
import type { Scene, Stage } from "../stage";

const sky = area("film-stage", "sky");
const day = area("film-stage", "day-night");
const OVERCAST_GAIN = 2.6;
/** Night skies are too dark for a difference to show at their own exposure. */
const NIGHT_GAIN: Record<string, number> = { dusk: 5, night: 40, twilight: 5 };

const horizon = ({ camera }: Stage, tilt = 0.16) => look(camera, [0, 2, 0], [0, 2 + tilt, -1]);

export const scenes: Scene[] = [
  ...SKY_PRESET_IDS.map((id) =>
    sky(`dome/${id}`, ["createSkyDome", "SKY_PRESETS", "SKY_PRESET_IDS"], (stage) => {
      stage.scene.add(createSkyDome({ preset: id, radius: 400 }).mesh);
      horizon(stage);
    }),
  ),
  ...PHYSICAL_SKY_PRESET_IDS.map((id) =>
    sky(`physical/${id}`, ["createPhysicalSkyDome", "PHYSICAL_SKY_PRESETS", "PHYSICAL_SKY_PRESET_IDS"], ({ scene, camera, renderer }) => {
      renderer.toneMapping = THREE.AgXToneMapping;
      const dome = createPhysicalSkyDome({ preset: id, radius: 400 });
      dome.uniforms.uExposure.value *= id === "overcast" ? OVERCAST_GAIN : (NIGHT_GAIN[id] ?? 1);
      scene.add(dome.mesh);
      const sun = dome.uniforms.uSunDir.value as THREE.Vector3;
      const toward = v(sun.x, 0, sun.z).normalize();
      look(camera, [0, 2, 0], [toward.x, 2.34, toward.z], 60);
    }),
  ),
  ...VOLUMETRIC_CLOUD_PRESET_IDS.map((id) =>
    sky(
      `clouds/${id}`,
      ["createVolumetricCloudDome", "VOLUMETRIC_CLOUD_PRESETS", "VOLUMETRIC_CLOUD_PRESET_IDS"],
      ({ scene, camera, renderer }) => {
        renderer.toneMapping = THREE.AgXToneMapping;
        const grey = /storm|deck/.test(id);
        const back = createPhysicalSkyDome({ preset: /golden|sunset/.test(id) ? "golden-hour" : grey ? "overcast" : "daylight", radius: 500 });
        if (grey) back.uniforms.uExposure.value *= OVERCAST_GAIN;
        const dome = createVolumetricCloudDome({ preset: id, radius: 400, quality: 3, ...(grey && { ambientColor: "#8c9aab", shadowColor: "#4a5563" }) });
        scene.add(back.mesh, dome.mesh);
        look(camera, [0, 2, 0], [0, 2.52, -1], 62);
        return (t) => {
          dome.update(t);
          drawScene(renderer, scene, camera);
        };
      },
      [0, 4, 20],
    ),
  ),
  ...BACKDROP_PRESET_IDS.map((id) =>
    sky(`backdrop/${id}`, ["createStudioBackdrop", "BACKDROP_PRESETS", "BACKDROP_PRESET_IDS"], async ({ scene, camera, width, height }) => {
      const wall = createStudioBackdrop({ preset: id });
      wall.setAspect(width / height);
      wall.mesh.position.z = -3;
      const tall = 2 * Math.tan(THREE.MathUtils.degToRad(17)) * 9;
      wall.mesh.scale.set(tall * camera.aspect, tall, 1);
      scene.environment = await daySky();
      scene.add(wall.mesh, mesh(new THREE.SphereGeometry(0.8, 64, 48), createPhysicalMaterial("ceramic")));
      look(camera, [0, 0, 6], [0, 0, 0]);
    }),
  ),
  // The studio preset has no sky: its dome is black, and camera-lab hides it.
  ...(Object.keys(LAB_SKIES) as (keyof typeof LAB_SKIES)[]).filter((id) => !LAB_SKIES[id].isStudio).map((id): Scene => ({
    id: `camera-lab/sky/${id}`,
    covers: ["camera-lab/engine/skyRig#SKY_PRESETS", "camera-lab/engine/skyRig#sunDirectionFromAngles"],
    build({ scene, camera, renderer }) {
      const { dome: spec, sunAzimuth, sunElevation } = LAB_SKIES[id];
      renderer.toneMapping = THREE.AgXToneMapping;
      const sun = sunDirectionFromAngles(sunAzimuth, sunElevation, new THREE.Vector3());
      const { domeExposure, ...air } = spec;
      scene.add(createPhysicalSkyDome({ ...air, exposure: domeExposure * (NIGHT_GAIN[id] ?? 1), sunDir: sun.toArray(), radius: 400 }).mesh);
      look(camera, [0, 2, 0], [sun.x, 2 + Math.min(0.45, Math.max(0.2, sun.y)), sun.z], 64);
    },
  })),
  sky("cloud-layer", ["createCloudLayer"], (stage) => {
    const { scene, camera, renderer } = stage;
    scene.background = new THREE.Color(0x78a7ff);
    const layer = createCloudLayer({ altitude: 128, seed: 5 });
    scene.add(layer.mesh);
    look(camera, [0, 64, 0], [0, 70, -20], 60);
    camera.far = 3000;
    return (t) => {
      layer.follow(camera);
      layer.update(t);
      drawScene(renderer, scene, camera);
    };
  }, [0, 30]),
  sky("starfield", ["createStarfield"], (stage) => {
    const { scene, camera, renderer } = stage;
    scene.background = new THREE.Color(0x04060c);
    const stars = createStarfield({ seed: 7, size: 9, twinkleAmount: 0.8 });
    scene.add(stars.points);
    look(camera, [0, 0, 0], [0, 0.6, -1], 55);
    camera.far = 5000;
    return (t) => {
      stars.update(t);
      drawScene(renderer, scene, camera);
    };
  }, [0, 1.3]),
  sky("moon-texture", ["createProceduralMoonTexture"], (stage) => pinned(stage, createProceduralMoonTexture({ size: 512, seed: 3 }))),
  ...(["sun", "moon"] as const).map((kind) =>
    sky(`celestial-disc/${kind}`, ["createCelestialDisc"], ({ scene, camera }) => {
      scene.background = new THREE.Color(kind === "sun" ? 0x5a86b8 : 0x0a1020);
      scene.add(createCelestialDisc({ kind, dir: [0, 0.3, -1], distance: 100, phaseDir: [1, 0.3, 0.4], proceduralMoon: kind === "moon" }).mesh);
      look(camera, [0, 0, 0], [0, 0.3, -1], 24);
    }),
  ),
  sky("horizon-skirt", ["createHorizonSkirt"], ({ scene, camera }) => {
    scene.fog = new THREE.Fog(0xc9d4dc, 40, 380);
    scene.background = new THREE.Color(0x86acd0);
    const skirt = createHorizonSkirt({ radius: 400, groundColor: 0x6d7a4c, hazeColor: 0xc9d4dc });
    scene.add(skirt.group, new THREE.HemisphereLight(0xffffff, 0x777766, 2.4), mesh(new THREE.BoxGeometry(4, 6, 4), plain(0xa8552f), [0, 3, -30]));
    look(camera, [0, 4, 0], [0, 5, -20]);
    skirt.update(camera, scene.fog);
  }),
  sky("dusk-dome", ["createDuskDome"], (stage) => {
    stage.scene.background = new THREE.Color(0x6f8fb8);
    const dome = createDuskDome({ radius: 300 });
    stage.scene.add(dome.mesh);
    horizon(stage, 0.2);
    return (amount) => {
      dome.setAmount(amount);
      dome.follow(stage.camera);
      drawScene(stage.renderer, stage.scene, stage.camera);
    };
  }, [0.3, 1]),
  sky("dual-hdri", ["createDualHdriSky"], async (stage) => {
    const { scene, camera, renderer } = stage;
    const { ground } = yard(stage);
    ground.scale.setScalar(4);
    const both = await createDualHdriSky(renderer as never, {
      skies: { day: { url: "demo/sky.hdr" }, dusk: { url: "vault/skies/belfast_sunset_puresky_4k.hdr" } },
    });
    scene.add(both.dome);
    look(camera, [0, 1.5, 6], [0, 1.6, 0], 50);
    return (k) => {
      both.set(scene, { from: "day", to: "dusk", mix: k, turnFrom: 0, turnTo: 0, gainFrom: 1, gainTo: 1, haze: 0xb9c4cf, hazeAmount: 0.15 }, 1);
      drawScene(renderer, scene, camera);
    };
  }, [0, 0.5, 1]),
  day("cycle", ["createDayNightCycle"], (stage) => {
    const { scene, camera, renderer } = stage;
    renderer.toneMapping = THREE.AgXToneMapping;
    const { sun, sky: fill } = yard(stage);
    scene.background = null;
    const dome = createPhysicalSkyDome({ preset: "daylight", radius: 400 });
    scene.add(dome.mesh);
    const cycle = createDayNightCycle({ latitudeDeg: 40 });
    look(camera, [0, 1.5, 6.5], [0, 1.6, 0], 50);
    return (hour) => {
      const now = cycle.at(hour, 172);
      dome.syncWithSun(now.sunDir, now.sunColor);
      sun.position.copy(now.sunDir).multiplyScalar(12);
      sun.color.copy(now.sunColor);
      sun.intensity = now.sunIntensity;
      fill.intensity = 0.2 + now.dayFactor;
      drawScene(renderer, scene, camera);
    };
  }, [5.5, 8, 12, 19.3]),
  day("sky-probe-cache", ["createSkyProbeCache"], ({ scene, camera, renderer }) => {
    const cache = createSkyProbeCache(renderer as never, (r, elevation, azimuth) => {
      const [e, a] = [THREE.MathUtils.degToRad(elevation), THREE.MathUtils.degToRad(azimuth)];
      return createPhysicalSkyEnvironment(r, { sunDir: [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)] });
    });
    [4, 30, 75].forEach((elevation, i) => {
      const ball = mesh(new THREE.SphereGeometry(0.72, 96, 64), new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.08, envMap: cache.get(elevation, 40).texture }), [(i - 1) * 1.7, 0, 0]);
      scene.add(ball);
    });
    look(camera, [0, 0.3, 6.4], [0, 0, 0]);
  }),
  day("storm-lightning", ["createStormLightning"], ({ scene, camera, renderer }) => {
    scene.background = new THREE.Color(0x0a0f18);
    const storm = createStormLightning(scene, { seed: 11, avgInterval: 2, strikeChance: 1, center: [0, 0, -60], radius: 30, cloudHeight: 45 });
    const ground = floor(plain(0x4a5148, 0.6), 400);
    scene.add(ground, new THREE.HemisphereLight(0x6f86ad, 0x222222, 1.6));
    if (!storm.group.parent) scene.add(storm.group);
    look(camera, [0, 6, 40], [0, 20, -60], 50);
    const strike = storm.strikesInRange(0, 60)[0]!.startTime;
    return (since) => {
      storm.at(strike + since);
      drawScene(renderer, scene, camera);
    };
  }, [0.02, 0.08, 0.6]),
];
