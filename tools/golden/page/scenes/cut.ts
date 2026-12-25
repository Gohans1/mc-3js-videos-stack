import { animate } from "film-stage/animate";
import { ANIM_CURVES, ANIMS } from "film-stage/animate-meta";
import { createSkyDome } from "film-stage/sky";
import { createWaterSurface } from "film-stage/surfaces";
import { makeFade } from "film-stage/fade";
import { FONTS, SHAPE_IN, SHAPE_OUT, SHAPES, TEXT_IN, TEXT_OUT, TEXT_PRESET_IDS } from "film-stage/titles-catalog";
import { makeTitles } from "film-stage/titles";
import { registerCinemaTransitions } from "film-stage/transition-extension";
import { makeTransitions, transitionProgress } from "film-stage/transitions";
import { TRANSITION_EASES, TRANSITIONS } from "film-stage/transitions-meta";
import { VELOCITY_EFFECTS } from "film-stage/velocity-meta";
import { makeVelocity } from "film-stage/velocity";
import { drawScene, present } from "golden/side";
import * as THREE from "three";

import { area, daylightRoom, each, look, plotted, yard } from "../kit";
import type { Scene, Stage } from "../stage";

const transition = area("film-stage", "transitions");
const anim = area("film-stage", "animate");
const title = area("film-stage", "titles");

const SHOT = 2;

/** One camera animation at its start, middle and end, side by side. */
const animated = (slot: "in" | "out" | "combo", fx: string, length: number): Scene["build"] => async (stage) => {
  await daylightRoom(stage);
  const { renderer, scene, camera, width, height } = stage;
  const shots = [{ t: 0, anim: { [slot]: { fx, len: length } } }];
  const optics = makeVelocity(renderer);
  const strip = document.createElement("canvas");
  [strip.width, strip.height] = [width, height];
  const pen = strip.getContext("2d")!;
  const wide = width / 3;
  return async () => {
    for (const [i, part] of [0.06, 0.45, 0.96].entries()) {
      const lens = { p: new THREE.Vector3(0.3, 1.32, 3.1), l: new THREE.Vector3(0.12, 1.12, 0), fov: 34, roll: 0, optics: undefined };
      const black: unknown = animate(lens as never, (slot === "out" ? SHOT - length : 0) + part * length, shots as never, SHOT, undefined);
      camera.position.copy(lens.p);
      camera.fov = lens.fov;
      camera.lookAt(lens.l);
      camera.rotateZ(lens.roll);
      camera.updateProjectionMatrix();
      drawScene(renderer, scene, camera);
      optics(null, lens.optics);
      const frame = await createImageBitmap(present(renderer));
      pen.drawImage(frame, (width - wide) / 2, 0, wide - 4, height, i * wide + 2, 0, wide - 4, height);
      pen.fillStyle = `rgb(0 0 0 / ${typeof black === "number" ? Math.min(1, black) : 0})`;
      pen.fillRect(i * wide + 2, 0, wide - 4, height);
    }
    return strip;
  };
};

/** A cut at second 2 from the demo room to the sea. */
async function roomToSea(stage: Stage, fx: string) {
  await daylightRoom(stage);
  registerCinemaTransitions();
  const { renderer, scene, camera } = stage;
  camera.updateProjectionMatrix();
  const second = new THREE.Scene();
  const water = createWaterSurface({ preset: "tropical", size: 120 });
  water.update(2);
  second.add(createSkyDome({ preset: "golden-hour", radius: 300 }).mesh, water.mesh, new THREE.DirectionalLight(0xffd9a8, 3));
  const seaside = camera.clone();
  look(seaside, [0, 1.7, 7], [0, 1.2, -4]);
  return makeTransitions(
    renderer,
    (_t, shot = 0) => {
      drawScene(renderer, shot === 0 ? scene : second, shot === 0 ? camera : seaside);
    },
    () => [{ t: 0 }, { t: 2, transition: { fx: fx as never, len: 1 } }],
    () => 4,
    { on: false },
  );
}

const TITLE = { id: "sample", from: 0, to: 4, x: 0.5, y: 0.5, text: "Make it move", size: 170 };

/** A title drawn last, on a picture that `draw` has already changed after the scene. */
const titled = (prepare: (stage: Stage) => Promise<(t: number) => void | Promise<void>>): Scene["build"] => async (stage) => {
  const draw = await prepare(stage);
  const titles = makeTitles(stage.renderer, stage.width, stage.height, { items: [TITLE] } as never);
  await titles.ready;
  return async (t) => {
    await draw(t);
    titles([TITLE] as never, t, stage.camera, undefined, undefined);
  };
};

const written = (item: Record<string, unknown>): Scene["build"] => async (stage) => {
  const { renderer, scene, camera, width, height } = stage;
  yard(stage);
  const made = { id: "sample", from: 0, to: 3, x: 0.5, y: 0.5, ...item };
  const titles = makeTitles(renderer, width, height, { items: [made] });
  await titles.ready;
  return (t) => {
    drawScene(renderer, scene, camera);
    titles([made], t, camera, undefined, undefined);
  };
};

const lengthOf = ({ len }: { len?: number }) => len ?? 0.6;

export const scenes: Scene[] = [
  ...each(TRANSITIONS.map(({ id }) => id), (id) =>
    transition(id, ["makeTransitions", "transitionAt", "transitionViewTimes", "film-stage/transitions-meta#TRANSITIONS", "film-stage/transition-extension#registerCinemaTransitions"], async (stage) => {
      const player = await roomToSea(stage, id);
      return async (t) => {
        await player.prepareFrame(t);
        player(t);
      };
    }, [1.75, 2.15]),
  ),
  ...each(TRANSITION_EASES.map((ease) => (typeof ease === "string" ? ease : (ease as { id: string }).id)), (ease) =>
    transition(`ease/${ease}`, ["transitionProgress", "film-stage/transitions-meta#TRANSITION_EASES"], (stage) => plotted(stage, [{ at: (u) => transitionProgress(u, ease as never), color: "#6ea8ff" }])),
  ),

  ...(["in", "out", "combo"] as const).flatMap((slot) =>
    (ANIMS[slot] as readonly { id: string; len?: number }[]).map((made) =>
      anim(`${slot}/${made.id}`, ["animate", "film-stage/animate-meta#ANIMS"], animated(slot, made.id, slot === "combo" ? SHOT : Math.min(SHOT, lengthOf(made)))),
    ),
  ),
  ...each((ANIM_CURVES as readonly (string | { id: string })[]).map((curve) => (typeof curve === "string" ? curve : curve.id)), (curve) =>
    anim(`curve/${curve}`, ["animate", "film-stage/animate-meta#ANIM_CURVES"], (stage) => {
      const reach = (u: number) => {
        const lens = { p: new THREE.Vector3(0, 0, 4), l: new THREE.Vector3(), fov: 34, roll: 0 };
        animate(lens as never, Math.min(u, 1 - 1e-6), [{ t: 0, anim: { combo: { fx: "push", curve } } }] as never, 1, undefined);
        return 4 - lens.p.z;
      };
      return plotted(stage, [{ at: reach, color: "#6ea8ff" }]);
    }),
  ),

  ...each(FONTS.map(({ id }) => id), (font) => title(`font/${font}`, ["makeTitles", "preloadTitleFonts", "film-stage/titles-catalog#FONTS"], written({ text: "Aa Bb 123", font, size: 230 }), [1])),
  ...each(TEXT_PRESET_IDS, (preset) => title(`preset/${preset}`, ["makeTitles", "film-stage/titles-catalog#TEXT_PRESETS", "film-stage/titles-catalog#TEXT_PRESET_IDS"], written({ text: "Make it move", preset, size: 170 }), [1])),
  ...TEXT_IN.map((voice) => title(`text-in/${voice.id}`, ["makeTitles", "film-stage/titles-catalog#TEXT_IN"], written({ text: "Make it move", size: 170, in: { fx: voice.id, len: lengthOf(voice) } }), [lengthOf(voice) * 0.35, lengthOf(voice) * 0.75])),
  ...TEXT_OUT.map((voice) => title(`text-out/${voice.id}`, ["makeTitles", "film-stage/titles-catalog#TEXT_OUT"], written({ text: "Make it move", size: 170, out: { fx: voice.id, len: lengthOf(voice) } }), [3 - lengthOf(voice) * 0.65])),
  ...each(Object.keys(SHAPES), (kind) => title(`shape/${kind}`, ["makeTitles", "film-stage/titles-catalog#SHAPES"], written({ kind, size: 640, width: 24 }), [1])),
  ...SHAPE_IN.map((voice) => title(`shape-in/${voice.id}`, ["makeTitles", "film-stage/titles-catalog#SHAPE_IN"], written({ kind: "circle", size: 640, width: 24, in: { fx: voice.id, len: 0.6 } }), [0.24])),
  ...SHAPE_OUT.map((voice) => title(`shape-out/${voice.id}`, ["makeTitles", "film-stage/titles-catalog#SHAPE_OUT"], written({ kind: "circle", size: 640, width: 24, out: { fx: voice.id, len: 0.6 } }), [2.7])),
  title("highlighted-words", ["applyWordHighlight", "makeTitles"], written({ text: "one two three", size: 170, highlight: [[0, 0], [0.5, 1], [1, 2]] }), [0.7]),
  ...each(["dissolve", "black", "wipe"] as const, (id) =>
    title(`over-transition/${id}`, ["makeTitles", "film-stage/transitions#makeTransitions"], titled(async (stage) => {
      const player = await roomToSea(stage, id);
      return async (t) => {
        await player.prepareFrame(t);
        player(t);
      };
    }), [1.75, 2.15]),
  ),
  title("over-fade", ["makeTitles", "film-stage/fade#makeFade"], titled(async (stage) => {
    await daylightRoom(stage);
    const fade = makeFade(stage.renderer);
    return (t) => {
      drawScene(stage.renderer, stage.scene, stage.camera);
      fade(t);
    };
  }), [0.5, 0.85]),
  title("over-speed-effect", ["makeTitles", "film-stage/velocity#makeVelocity"], titled(async (stage) => {
    await daylightRoom(stage);
    const beat = makeVelocity(stage.renderer);
    return () => {
      drawScene(stage.renderer, stage.scene, stage.camera);
      beat({ effect: VELOCITY_EFFECTS[0], amount: 0.85, phase: 0.3, beatIndex: 1 } as never);
    };
  }), [1]),
  title("anchored", ["anchorOf", "makeTitles"], async (stage) => written({ text: "box", size: 90, at: [-1.05, 1.4, 0] })(stage), [1]),
];
