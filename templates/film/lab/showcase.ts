import { makeOpenFilmLayers } from "film-stage/openfilm";
import { canvas, config, done, log, still } from "live-studio/lab";

import { EDIT } from "../src/edit";
import { buildScene } from "../src/scene";
import { continuity } from "./continuity";
import { instrument } from "./instrument";
import { effects, environment, firstPerson, wardrobe } from "./minecraft";
import { mocap } from "./mocap";
import { physics } from "./physics";
import { recipes } from "./recipes";
import { surfaces } from "./surfaces";

const cfg = await config();
type Cue = Record<string, unknown> & { id?: string };
const edit = EDIT as { text: { items: Cue[] } };

async function filmFrames(name: string, times: number[]) {
  const draw = await buildScene(canvas(), cfg.W, cfg.H, true);
  try {
    for (const t of times) {
      await draw.renderFrame(t);
      await still(`${name}-${t}.png`, canvas());
    }
  } finally {
    draw.dispose();
  }
}

async function captionFrames() {
  const draw = await buildScene(canvas(), cfg.W, cfg.H, true);
  const original = edit.text;
  try {
    const raised = structuredClone(original);
    for (const cue of raised.items) {
      if (!cue.id?.startsWith("phrase-")) continue;
      cue.y = 0.64;
      cue.x = 0.46;
      cue.safeArea = { left: 0.06, right: 0.15, bottom: 0.32 };
    }
    for (const [variant, doc] of [
      ["preset", original],
      ["raised", raised],
    ] as const) {
      edit.text = doc;
      for (const t of [4.45, 4.75, 10.85]) {
        await draw.renderFrame(t);
        await still(`captions-${variant}-${t}.png`, canvas());
      }
    }
  } finally {
    edit.text = original;
    draw.dispose();
  }
}

async function graphicFrames() {
  const draw = await buildScene(canvas(), cfg.W, cfg.H, true);
  const overlays = makeOpenFilmLayers(draw.tools.renderer, []);
  const original = edit.text;
  try {
    const nativeArrow = {
      id: "pin-direction",
      kind: "arrow",
      at: [4.25, 1.27, 4.06],
      size: 102,
      rotate: -85,
      from: 7.25,
      to: 9.8,
      color: "#ffdc53",
    };
    edit.text = { ...original, items: [...original.items, nativeArrow] };
    const items = [{ id: "flow", asset: "/demo/flow-path.html", from: 7.2, to: 9.8 }];
    for (const t of [7.45, 8.4, 9.52]) {
      await draw.renderFrame(t);
      await overlays.render(items, t);
      await still(`graphics-${t}.png`, canvas());
    }
  } finally {
    edit.text = original;
    overlays.dispose();
    draw.dispose();
  }
}

async function placedFrames() {
  const draw = await buildScene(canvas(), cfg.W, cfg.H, true);
  const original = edit.text;
  try {
    const { free, placed } = draw.tools;
    const lantern = placed.objectOf("marker-lantern");
    if (!lantern) throw new Error("The lab needs marker-lantern in src/timeline/placed.json");
    edit.text = { ...original, items: [] };
    free.on = true;
    free.fov = 48;
    free.p.set(8.07, 1.23, 6);
    free.l.set(7.72, 0.31, 3.6);
    for (const t of [0.1, 1.1, 2.25]) {
      await draw.renderFrame(t);
      const position = lantern.position.toArray().map((x: number) => x.toFixed(3));
      await log(`marker-lantern at ${t}s: ${position.join(", ")}`);
      await still(`placed-${t}.png`, canvas());
    }
  } finally {
    edit.text = original;
    draw.dispose();
  }
}

const demos = {
  tour: {
    run: () => filmFrames("tour", [0.7, 4.9, 8.4, 11.2, 16.4]),
    about: "Whole film: hook, staging, cutaway, seal, reaction.",
  },
  acting: {
    run: () => filmFrames("acting", [4.8, 5.2, 6.25, 16.4, 16.8]),
    about: "Preset, intensity family, custom face, eye line, reach and lip sync.",
  },
  optics: {
    run: () => filmFrames("optics", [6.97, 7.07, 7.24, 10.08, 10.43, 10.76, 14.08]),
    about: "Target-follow camera, native transitions and a rack from rim to inlet.",
  },
  continuity: {
    run: () => continuity(cfg),
    about: "A continuous camera hides the cut from a closed housing to its cross-section.",
  },
  graphics: {
    run: graphicFrames,
    about: "A native 3D-anchored arrow and an independently seekable local OpenFilm overlay.",
  },
  instrument: {
    run: () => instrument(cfg),
    about: "A world-space display repaints from mechanism data and can be occluded.",
  },
  captions: {
    run: captionFrames,
    about: "Default subtitle preset and a safe-area override on the same frames.",
  },
  surfaces: {
    run: () => surfaces(cfg),
    about: "Keys, physical materials, water, fire and a real clipping plane.",
  },
  weather: {
    run: () => environment(cfg),
    about: "Vanilla tint, dawn, storm lightning, moon and snow.",
  },
  effects: { run: () => effects(cfg), about: "A Java break, particles, drop, XP and wet blocks." },
  pov: {
    run: () => firstPerson(cfg),
    about: "Minecraft tool swing, eating and underwater overlay.",
  },
  wardrobe: {
    run: () => wardrobe(cfg),
    about: "Minecraft skin, armor glint, tame scenery and a mob.",
  },
  placed: {
    run: placedFrames,
    about: "Vanilla blockstate and transform keys in the editable placed lane.",
  },
  mocap: {
    run: () => mocap(cfg),
    about: "A vault motion retargeted to Alex, sampled from two front/side cameras.",
  },
  recipes: {
    run: () => recipes(cfg),
    about: "Vanilla crafting and cooking reveals with readable counts.",
  },
  physics: {
    run: () => physics(cfg),
    about: "Baked rigid body, contact cue and an out-of-order replay.",
  },
};

const demo = cfg.lab.demo ?? "tour";
if (demo === "list") {
  for (const [id, { about }] of Object.entries(demos)) await log(`${id} | ${about}`);
} else {
  if (!Object.hasOwn(demos, demo)) throw new Error(`Unknown demo "${demo}". Use --lab demo=list.`);
  await demos[demo as keyof typeof demos].run();
}
await done();
