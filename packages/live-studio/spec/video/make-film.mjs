// The small film of this proof, made from templates/real-film in a folder of its own. `draft` (6 s) holds what a draft
// uses; `final` (0.7 s) is the same film pressed together, short enough for a final drawn in software.
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const spec = resolve(import.meta.dirname, "..");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const LINKS = {
  "film-kit": "packages/film-kit", "film-physics": "packages/film-physics", "film-props": "packages/film-props",
  "film-stage": "packages/film-stage", "film-worlds": "packages/film-worlds", "real-actor": "packages/real-actor",
  "live-studio": "packages/live-studio", three: "node_modules/three", "three-good-godrays": "node_modules/three-good-godrays",
  n8ao: "packages/film-stage/node_modules/n8ao", postprocessing: "packages/film-stage/node_modules/postprocessing",
};

const ENDS = { draft: 6, final: 0.7 };

export const makeFilm = (root, film, kind, fault) => {
  const end = ENDS[kind];
  cpSync(join(root, "templates/real-film"), film, { recursive: true });
  const write = (path, value) => {
    mkdirSync(dirname(join(film, path)), { recursive: true });
    writeFileSync(join(film, path), `${JSON.stringify(value, null, 1)}\n`);
  };
  const pack = json(join(film, "package.json"));
  write("package.json", { ...pack, name: "video-proof" });

  // The template's ten seconds, pressed into this film's length: the wide shot, the cut to the lens with a shallow focus,
  // the dissolve to the low angle.
  const edit = json(join(film, "src/edit.json"));
  const pace = end / edit.end;
  const at = (t) => Math.round(t * pace * 1e4) / 1e4;
  const shots = json(join(film, "src/timeline/shots.json")).map((shot) => ({
    ...shot, t: at(shot.t), ...(shot.transition && { transition: { ...shot.transition, len: Math.max(0.1, at(shot.transition.len)) } }),
  }));
  write("src/edit.json", { ...edit, end });
  write("src/timeline/shots.json", shots);
  write("src/timeline/cam.json", json(join(film, "src/timeline/cam.json")).map((key) => ({ ...key, t: at(key.t) })));
  write("src/timeline/text.json", {
    preset: "default", defaults: { y: 0.762 },
    items: [{ kind: "text", preset: null, from: 0, to: at(6), text: "Rust and moss", x: 0.5, y: 0.8, size: fault === "picture" ? 97 : 96, color: "#fffcf0", bold: true }],
  });
  for (const sound of ["hum", "thud", "tick"])
    cpSync(join(spec, `fixture/film/sound/sfx/${sound}.wav`), join(film, `sound/sfx/${sound}.wav`));
  cpSync(join(spec, "fixture/film/assets/public/agent/full_voice.wav"), join(film, "assets/public/agent/full_voice.wav"));
  write("src/timeline/audio.json", {
    narration: "narration", voice: true, voiceGain: 0, lufs: -14, drive: 3,
    beds: [{ name: "hum", from: 0, to: end, gain: -18, fadeIn: at(0.8), fadeOut: at(0.8), duck: 6, id: "bed-hum" }],
    sfx: [
      { name: "narration", at: 0, gain: 0, id: "sfx-narration" },
      { name: "tick", at: at(1.5), gain: fault === "sound" ? -5.99 : -6, pan: -0.4, id: "sfx-tick" },
      { name: "thud", at: at(4), gain: -3, rate: 1.2, id: "sfx-thud" },
      { name: "tick", at: at(5), gain: -4, spatial: { at: [-0.45, 0.5, 0.35], refDistance: 1 }, id: "sfx-barrel" },
      { name: "thud", at: at(7), gain: -6, gainKeys: [{ t: 0, gain: -12 }, { t: 0.1, gain: -4 }], id: "sfx-low" },
    ],
  });
  mkdirSync(join(film, "node_modules"), { recursive: true });
  for (const [link, target] of Object.entries(LINKS)) {
    if (!existsSync(join(root, target))) throw new Error(`missing: ${join(root, target)}`);
    symlinkSync(join(root, target), join(film, "node_modules", link), "junction");
  }
};
