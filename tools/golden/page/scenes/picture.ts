import { EASES, SHAKES } from "film-stage/camera";
import { CinemaBokehEffect } from "film-stage/dof";
import { createEyelidsEffect } from "film-stage/eyelids";
import { makeFade } from "film-stage/fade";
import { type Grade, makeLayerAdjustments } from "film-stage/grade";
import { ADJUSTMENTS } from "film-stage/grade-meta";
import { LOOK_IDS, SPECTRAL_FILM_LOOK_IDS, SPECTRAL_FILM_LUT_PATHS, spectralFilmLookWithLut } from "film-stage/looks";
import { makeOpenFilmLayers, registerOpenFilm } from "film-stage/openfilm";
import { createPostPipeline, createScreenEffect, LOOKDEV_PROFILE_IDS, type PostPipelineOptions, SCREEN_EFFECT_PRESET_IDS } from "film-stage/post";
import { TONE_MAPS } from "film-stage/tone";
import { VELOCITY_EFFECTS } from "film-stage/velocity-meta";
import { makeVelocity } from "film-stage/velocity";
import { handheld } from "film-kit/handheld";
import { fovOf, PRIME_LENSES } from "film-kit/lens";
import { shake } from "film-kit/shake";
import { drawScene } from "golden/side";
import { showDebug } from "golden/side/post";
import * as THREE from "three";

import { area, daylightRoom, each, type Line, look, mesh, plain, plotted, sunlight } from "../kit";
import type { Scene, Stage } from "../stage";

const post = area("film-stage", "post");
const optics = area("film-stage", "post-optics");
const grade = area("film-stage", "grade");
const looks = area("film-stage", "looks");

/** The demo room through the film's post pipeline. */
const through = (options: PostPipelineOptions | ((stage: Stage) => PostPipelineOptions), act?: (pipeline: ReturnType<typeof createPostPipeline>, stage: Stage, t: number) => void, prepare?: Grade[]): Scene["build"] => async (stage) => {
  await daylightRoom(stage);
  const { renderer, scene, camera, width, height } = stage;
  renderer.toneMapping = THREE.NoToneMapping;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const pipeline = await createPostPipeline(renderer, scene, camera, { width, height, profile: "photoreal", ...(typeof options === "function" ? options(stage) : options) });
  if (prepare) await pipeline.adjust.prepare(prepare);
  return (t) => {
    pipeline.setTime(t);
    act?.(pipeline, stage, t);
    pipeline.render(camera);
  };
};

const graded = (made: Grade): Scene["build"] => through({}, (pipeline) => pipeline.adjust(0, made, 1), [made]);

/**
 * What the sun sees, as the fog reads it: how far each ray gets, 0 at the near plane and 1 at the far one.
 * Found with rays and not by a renderer, because WebGL and WebGPU store depth differently.
 */
function sunDepth(things: THREE.Object3D[], sun: THREE.OrthographicCamera, side: number): THREE.DataTexture {
  sun.updateProjectionMatrix();
  sun.updateMatrixWorld();
  const ray = new THREE.Raycaster();
  const deep = new Float32Array(side * side);
  const reach = sun.far - sun.near;
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const from = new THREE.Vector3(((x + 0.5) / side) * 2 - 1, ((y + 0.5) / side) * 2 - 1, -1).unproject(sun);
      ray.set(from, sun.getWorldDirection(new THREE.Vector3()));
      deep[y * side + x] = Math.min(1, (ray.intersectObjects(things, false)[0]?.distance ?? reach) / reach);
    }
  const texture = new THREE.DataTexture(deep, side, side, THREE.RedFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

/** Six posts between the camera and a low sun: light that reaches past them shows as beams. */
function colonnade({ scene, camera, renderer }: Stage) {
  renderer.toneMapping = THREE.NoToneMapping;
  scene.background = new THREE.Color(0x222831);
  const sun = sunlight(0xffe2b0, 5, [-3, 4, -4], 6);
  const things = [mesh(new THREE.BoxGeometry(9, 0.1, 9), plain(0x6d665c), [0, -0.05, 0]), ...Array.from({ length: 6 }, (_, i) => mesh(new THREE.BoxGeometry(0.4, 3, 0.4), plain(0x857a6a), [i * 0.9 - 2.25, 1.5, -1]))];
  scene.add(sun, new THREE.HemisphereLight(0x8fa8c8, 0x443322, 0.3), ...things);
  look(camera, [0, 1.3, 5], [0, 1.2, 0], 50);
  camera.far = 40;
  camera.updateProjectionMatrix();
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld();
  return { sun, things };
}

/** A bright lamp in the room, for effects that only act on highlights. */
const withLamp = (options: PostPipelineOptions): Scene["build"] => async (stage) => {
  const draw = await through(options)(stage);
  const lamp = mesh(new THREE.SphereGeometry(0.07, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(60, 48, 30) }), [0.75, 1.75, 0.2]);
  stage.scene.add(lamp);
  stage.scene.environmentIntensity = 0.2;
  return draw;
};

const AXES = ["#ff7a6b", "#7fd38a", "#6ea8ff"];
const spectral = new Set<string>(SPECTRAL_FILM_LOOK_IDS);

export const scenes: Scene[] = [
  ...each(LOOKDEV_PROFILE_IDS, (profile) =>
    post(`profile/${profile}`, ["createPostPipeline", "createFilmRenderer", "buildMainPassEffects", "LeanEffectComposer", "film-stage/post-meta#LOOKDEV_PROFILES", "film-stage/post-optics#AgxCdlToneMappingEffect"], through({ profile })),
  ),
  ...each(["base", "punchy", "golden", "needle"] as const, (agxLook) =>
    optics(`agx-look/${agxLook}`, ["AGX_LOOK_PRESETS", "AgxCdlToneMappingEffect", "film-stage/post#AgxPunchyEffect"], through({ toneMapping: "agx", agxLook })),
  ),
  ...each(TONE_MAPS, (toneMapping) => area("film-stage", "tone")(`map/${toneMapping}`, ["TONE_MAPS", "toneMappingMode"], through({ toneMapping } as PostPipelineOptions))),
  ...each(SCREEN_EFFECT_PRESET_IDS, (id) =>
    post(`screen/${id}`, ["createScreenEffect", "batchAfterToneMapEffects", "film-stage/post-meta#SCREEN_EFFECT_PRESETS", "film-stage/post-meta#SCREEN_EFFECT_PRESET_IDS"], async (stage) => {
      const screen = createScreenEffect(id);
      return through({ afterToneMap: [screen.effect] }, (_pipeline, _stage, t) => screen.update(t))(stage);
    }, [0.2, 1]),
  ),
  ...each(["false-color", "normals"] as const, (mode) => post(`debug/${mode}`, ["FalseColorEffect", "createPostPipeline"], through({}, (pipeline) => showDebug(pipeline, mode)))),
  post("optical-finish", ["OpticalFinishEffect"], through({ opticalFinish: { vignette: 0.8, grain: 0.12, rgbGrain: true, gateWeave: 0.5 } }), [0, 1]),
  post("ambient-occlusion", ["createPostPipeline"], through({ ao: { aoRadius: 0.8, intensity: 5 } })),
  post("smaa-draft", ["createPostPipeline"], through({ draft: true, smaa: true })),
  post("depth-of-field", ["syncDofCamera", "film-stage/dof#makeDof"], through({ dof: true }, (pipeline, { width, height }, fstop) => void pipeline.dof!.update({ fstop, focusDistance: 2.6, mm: 85, widthPx: width, heightPx: height })), [1.4, 5.6]),
  post("godrays", ["syncGodraysCamera", "film-stage/lights#createGodraysPass"], async (stage) => {
    const { scene, camera, renderer, width, height } = stage;
    const { sun } = colonnade(stage);
    const pipeline = await createPostPipeline(renderer, scene, camera, { width, height, profile: "photoreal", godraysLight: sun, godraysOptions: { enabled: true } });
    pipeline.godrays?.update({ enabled: true, density: 0.03, maxDensity: 0.7, edgeStrength: 2, edgeRadius: 2, raymarchSteps: 60, blur: true, weight: 1 });
    return () => pipeline.render(camera);
  }),
  optics("nan-scrub", ["NanScrubEffect"], through({ nanScrub: 64 })),
  optics("contact-shadow", ["ContactShadowEffect"], through({ contactShadow: { intensity: 1, maxDistance: 0.5, thickness: 0.2, steps: 32, sunDir: [-0.5, 0.55, 0.65] } })),
  optics("physical-halation", ["PhysicalHalationEffect"], withLamp({ physicalHalation: { intensity: 0.8, threshold: 1 } })),
  optics("lens-flare", ["LensFlareEffect"], withLamp({ lensFlare: { intensity: 1, threshold: 2 } })),
  optics("anamorphic-streak", ["AnamorphicStreakEffect"], withLamp({ anamorphicStreak: { intensity: 1, threshold: 2 } })),
  optics("bloom", ["bloomPrefilterCap"], withLamp({ bloom: { intensity: 1.2, luminanceThreshold: 1 } })),
  optics("sharpen", ["SharpenEffect"], through({ casSharpen: 1 })),
  optics("heat-haze", ["HeatHazeEffect"], through({ heatHaze: { intensity: 1 } }), [0, 0.7]),
  optics("rain-glass", ["RainGlassEffect"], through({ rainGlass: { intensity: 1 } }), [0.5, 2]),
  optics("skin-sss", ["SkinSSSPass"], through({ skinSSS: { strength: 1, width: 0.03 } })),
  optics("volumetric-fog", ["VolumetricFogPass"], through({ volumetricFog: { intensity: 1, density: 0.25, sunDir: [-0.5, 0.55, 0.65] } }), [0, 2]),
  optics("volumetric-fog/shadow-map", ["VolumetricFogPass"], async (stage) => {
    const { scene, camera, renderer, width, height } = stage;
    const { sun, things } = colonnade(stage);
    const eye = new THREE.OrthographicCamera(-6, 6, 6, -6, 1, 16);
    eye.position.copy(sun.position).multiplyScalar(1.3);
    eye.lookAt(0, 0, 0);
    const solarDepthTexture = sunDepth(things, eye, 160);
    const solarMatrix = new THREE.Matrix4().multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
    // The solar fields belong to VolumetricFogPassOptions; PostConfigOptions names only VolumetricFogConfig, so pass a variable.
    const fog = { intensity: 1.4, density: 0.3, noiseStrength: 0, steps: 48, maxDistance: 14, sunDir: sun.position.clone().normalize().toArray(), solarDepthTexture, solarMatrix };
    const pipeline = await createPostPipeline(renderer, scene, camera, { width, height, profile: "photoreal", volumetricFog: fog });
    return () => pipeline.render(camera);
  }),
  area("film-stage", "dof")("cinema-bokeh", ["CinemaBokehEffect"], async (stage) => {
    return withLamp({ afterToneMap: [new CinemaBokehEffect({ focusDistance: 2.4, focalLength: 85, fStop: 1.4, anamorphicRatio: 1.6 })] })(stage);
  }),
  area("film-stage", "eyelids")("blink", ["createEyelidsEffect", "EyelidsEffect"], async (stage) => {
    const lids = createEyelidsEffect({ aspect: stage.width / stage.height, blur: 0.4, doubleVision: 0.3 });
    return through({ afterToneMap: [lids.effect] }, (_pipeline, _stage, open) => lids.setOpen(open))(stage);
  }, [0.3, 0.8]),
  area("film-stage", "fade")("half", ["makeFade"], async (stage) => {
    await daylightRoom(stage);
    const fade = makeFade(stage.renderer);
    return (black) => {
      drawScene(stage.renderer, stage.scene, stage.camera);
      fade(black);
    };
  }, [0.5]),

  ...each(ADJUSTMENTS.map(({ id }) => id), (id) => grade(`adjust/${id}`, ["makeAdjustments", "gradeLUT", "LensEffect", "DitherEffect", "film-stage/grade-meta#ADJUSTMENTS", "film-stage/grade-color#colorGrade"], graded({ basic: { [id]: 40 } }))),
  grade("curves-and-wheels", ["film-stage/grade-secondary#secondaryGrade", "film-stage/grade-wheels#wheelGrade", "film-stage/grade-meta#curveMap"], graded({
    curves: { luma: [[0, 0], [0.25, 0.15], [0.75, 0.88], [1, 1]] },
    wheels: { shadows: { rgb: [-0.1, 0, 0.15] }, highlights: { rgb: [0.15, 0.05, -0.1], saturation: 130 } },
    hsl: { orange: { hue: 20, saturation: 40, brightness: 10 } },
  })),
  grade("layer", ["makeLayerAdjustments"], async (stage) => {
    const base = await through({})(stage);
    const layers = makeLayerAdjustments(stage.renderer);
    const cold: Grade = { basic: { temp: -60, contrast: 30 } };
    await layers.prepare([cold]);
    return async (t) => {
      await base!(t);
      layers([{ grade: cold }], t);
    };
  }),
  ...each(LOOK_IDS.filter((id) => !spectral.has(id)), (id) => looks(`look/${id}`, ["LOOKS", "LOOK_IDS", "resolveGrade"], graded({ look: id }))),
  ...each(SPECTRAL_FILM_LOOK_IDS, (id) =>
    looks(`film/${id}`, ["spectralFilmLookWithLut", "SPECTRAL_FILM_LOOK_IDS", "SPECTRAL_FILM_LUT_PATHS", "film-stage/lut#readLUT", "film-stage/lut#ShaperLutEffect"], graded(spectralFilmLookWithLut(id, `/${SPECTRAL_FILM_LUT_PATHS[id]}`))),
  ),

  ...each(VELOCITY_EFFECTS, (id) =>
    area("film-stage", "velocity")(id, ["makeVelocity", "film-stage/velocity-meta#VELOCITY_EFFECTS"], async (stage) => {
      await daylightRoom(stage);
      const beat = makeVelocity(stage.renderer);
      return (phase) => {
        drawScene(stage.renderer, stage.scene, stage.camera);
        beat({ effect: id, amount: 0.85, phase, beatIndex: 1 } as never);
      };
    }, [0.15, 0.5]),
  ),

  area("film-stage", "openfilm")("layer", ["makeOpenFilmLayers", "registerOpenFilm", "film-stage/openfilm-page#loadOpenFilmPage"], async (stage) => {
    const recipe = { id: "golden/title", title: "Golden title", cat: "effect", group: "golden", render: "page" as const, path: "golden-title.html", url: "/golden/title.html", w: 720, h: 450, durationMs: 2000 };
    registerOpenFilm([recipe]);
    const layers = makeOpenFilmLayers(stage.renderer, [recipe]);
    await daylightRoom(stage);
    return async (t) => {
      drawScene(stage.renderer, stage.scene, stage.camera);
      await layers.render([{ id: "one", asset: recipe.id, from: 0, to: 2 }], t);
    };
  }, [0.5, 1.5]),

  ...each(Object.keys(EASES), (id) => area("film-stage", "camera-meta")(`ease/${id}`, ["EASES", "expOut", "expIn", "expInOut"], (stage) => plotted(stage, [{ at: EASES[id as keyof typeof EASES] as Line, color: "#6ea8ff" }]))),
  ...each(SHAKES, (id) =>
    area("film-stage", "camera")(`shake/${id}`, ["shakeAt"], (stage) => {
      const move = handheld(id as never);
      const turn = (t: number) => [...move(t).quat];
      return plotted(stage, AXES.map((color, axis) => ({ color, at: (u) => turn(u * 4)[axis]! })));
    }),
  ),
  area("film-kit", "shake")("hits", ["shake"], (stage) => {
    const turn = shake([{ t: 0.3, amount: 0.9 }, { t: 2, amount: 0.6 }]);
    return plotted(stage, AXES.map((color, axis) => ({ color, at: (u) => (turn(u * 4) as number[])[axis]! })));
  }),
  ...PRIME_LENSES.map(({ mm }) =>
    area("film-kit", "lens")(`prime/${mm}`, ["PRIME_LENSES", "fovOf"], async (stage) => {
      await daylightRoom(stage);
      const { camera } = stage;
      camera.fov = fovOf(mm, camera.aspect);
      look(camera, [0.22, 1.5, 0.75 / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) + 0.1], [0.12, 1.45, 0]);
    }),
  ),
];

