import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildCliInvocation, CLI_COMMANDS } from "./src/cli-catalog.ts";
import { cliArgs } from "./src/cli.mjs";
import { parseFileJson } from "./src/file-json.ts";

/** @type {[string, Record<string, string>][]} */
const GROUPS = [
  [
    "Start here",
    {
      skills:
        "Start here (for AI): bun run skills get core — version-matched workflow, clocks, costs and --ref topics",
      gap: 'keep a missing capability and what you tried (or why blocked): bun run gap "<need>" --did "<outcome>"; bare, historical reports',
    },
  ],
  [
    "Make the film",
    {
      studio:
        "the live studio: preview, timeline, notes, Compare mode (press V; auto-loads renders/reference/*_vs_*.mp4) (bun run studio --detach; --status, --stop, --lan)",
      "studio:lite":
        "lightweight desktop & mobile video review & notes (MP4 playback, zero watchers, zero 3D; bun run studio:lite [port] [--detach|--status|--stop|--lan])",
      "camera-lab":
        "launch the Camera Lab framing, lighting & dance preview workbench (repo root; bun run camera-lab)",
      "script-desk":
        "build and serve the Script Desk web app for authoring scripts and voice lines (repo root; CLI via packages/script-desk/cli.ts)",
      beats:
        "lock rows to script words: a row with cue + dt follows its word before a voice exists and re-snaps when it lands (init, estimate, voice, retime [--from-dt], show; script prints the narration to paste into a voice generator)",
      film: "AI-first timeline engine & scopes CLI: commands, describe, exec, run (--atomic/--dry-run/--diff/--expected-revision), inspect, scopes, domain shortcuts; narration: voice cut/removePauses, captions: text fromVoice (--help)",
      collab:
        "read/write protected Studio edits (--offline, --dry-run, --diff), bridge status, and event journal (--help)",
      history:
        "named versions and autosaves for one film; restore with a recovery version kept first (--help)",
      check:
        "validate film data offline after editing timelines, src/edit.json or pack/picks.json; inspect motion with render stills --check pops",
      at: "what the film has at one heard second, each with its file and row: shot, camera (optics), word, sounds, text, moving keys, notes",
      find: "native/imported assets and code helpers; --kind face,particle,biome,recipe searches expressions and vanilla effects, climates and crafting; --kind object searches 3D; --kit searches Core Sound Kit",
      "assets:semantic":
        "incremental multimodal search: plan, build/resume, query, remove/redo or backup; API only with --yes (--help)",
      asset:
        "pick/unpick pack blocks & items, preview 3D models beside Steve, place/edit 2D lanes & placed objects, or copy Global props to src/props/",
      "real-asset":
        "photoreal assets: search/info/get (--kind aliases --type) Poly Haven models, HDRIs, textures, ambientCG materials/decals (pack-surface normalizes ambientCG maps), CC Sketchfab GLBs, free Fab Megascans (fab:<uid>) and Mixamo motions (mixamo:<id>, --in-place; logged-in Chrome on CDP 9334 via login fab|mixamo) into assets/public with SOURCES.json; compress <in.glb> shrinks textures+meshopt/ktx2; stock fills the shared shelf on the externalRoot drive (E:/mc_vault/real, or vault/external when E: is absent), shelf searches it offline (HDRIs with their sun, Mixamo clips with their measured length, direction, pace, loop, posture and turn; facts measures new ones), get copies from it (HDRIs 4k, --slim lightens a heavy model); --look on search or shelf lays the pictures on numbered contact sheets, motions as 4-pose stick figures; parts <file.glb|.gltf|.fbx> lists a local model's part names as three.js gives them, sizes in metres, materials, bones and clips; sun <file.hdr|id> gives an HDRI's sun as the lights.json key (azimuth, elevation, intensity, colour); credits prints attributions",
      "real-cast":
        "realistic people: build MakeHuman (CC0) men and women of any age, or any of 115 ready Microsoft Rocketbox people (MIT: police, medics, firefighters, soldiers, pilots, children...) with rocketbox:<Name>, as rigged GLBs with ARKit face shapes and visemes into assets/public/cast via Blender; --list, --assets/--wardrobe (clothes|hair|skins|eyebrows|teeth|all), --look, --all, --texture, --setup",
      baku: "optional headless Blender 5.3 (ba) bridge, for modelling detailed objects the shelves lack: setup, status/doctor, RTX 2060 6GB init-config, clean-room Psychoscript recipes (hero-prop, lightmap-bake, delight-pbr, lint-glb), and daemon shutdown",
      "tools:trees":
        "bake foliage/tree LODs, ground-roots locking, WebP textures & voxel AO into a GLB (scripts/tools/bake-trees.ts)",
      "tools:map":
        "bake AWS Terrarium elevation tiles into heightmap PNG, metadata JSON, and terrain GLB (scripts/tools/bake-map.py)",
      "tools:physics":
        "bake a Rapier 3D physics config JSON into a keyframed PhysicsTrack JSON (scripts/tools/bake-physics.ts)",
      "physics:cues":
        "audio.json sfx rows from a physics track's hits: filtered by rule, louder when faster, with spatial.at (--help lists the rule keys)",
      shader:
        "query, extract, bundle and validate GLSL helpers + 547 MIT studies in vault/glsl-studies (modules, search, examples, snippet, bundle, check, studies); prefer film-stage/{shaders,sky,surfaces,water-fft,volumetric-fx,grass,pbr-presets} built-ins first",
    },
  ],
  [
    "Narration",
    {
      "voice:playground":
        "GenVoice casting, Project/Global archives, templates and section editing; --help then schema <command>; paid actions preview until --yes",
      "voice:mobile":
        "lightweight GenVoice TTS and playback on a phone; saves to the Global archive (bun run voice:mobile --help)",
      "voice:gen":
        "narration takes from ElevenLabs for src/edit.json takes, each naming its voice (previews; spends credits only with --yes)",
      "voice:align":
        "word timings for takes that lack them, or for any audio file named by its path (Cohere Transcribe 2 Nano, local and free); voice:assemble needs them",
      "voice:tighten":
        "cut the pauses between a take's words to 0.05 s without changing speed or pitch; writes the new take and its word timings",
      "voice:lips":
        'lip sync: mouth shapes for the takes a character says on screen ("by"; Rhubarb, local and free)',
      "voice:assemble":
        "lays the takes onto the film: full_voice.wav, voice.lines, Phrase Bricks",
      "voice:cues":
        "heard narration times and gaps (--json for words); --text-from-heard exports editable caption items",
    },
  ],
  [
    "Sound",
    {
      "sound:kit":
        "curate the 8 popular SFX/BGM categories, run A/B picks, find similar sounds, or get Top-N core recommendations (--help)",
      "sfx:get":
        "fetch the CC0 Freesound sounds the film pins, or search Freesound (find)",
      mix: "mix <video> adds sound to picture; mix match-ref <plan.json> shortlists local SFX for confirmed reference cues",
      listen:
        "mix before mastering: masking, loud SFX, level jumps, mono and near silence (DRIVE_MAX = 6 dB); --at for one window, --final for final timing, --allow-abrupt-end for hard endings",
    },
  ],
  [
    "Look and review",
    {
      render:
        "draft stills, clips, captions and posters; render final always checks pops and foot slides before encoding, render stills --check pops:20,45 checks a range (render status lists the GPU queue, render cancel <pid> stops a render of yours; --no-gpu-lock bypasses the GPU mutex); prefer targeted 30 fps --check touch:<part>,20,45 over slow 10 fps whole-film --check touch; see --help for more checks and render options",
      sheet:
        "contact sheets; bare stills, vs (all renders/vs_still_*.jpg), overview [A-B[/N]] for a bounded picture map, frames TIMES for native evidence (--vs references/ref.mp4), <video> TIMES --compare <ref.mp4>, --crop, or explicit image/glob grids; each new run has index.json",
      scenes:
        "suggest cuts in a local reference video (PySceneDetect, optional CPU tool): JSON, CSV, scene images and HTML; file seconds",
      media:
        "local media/AI tools (media list / doctor): audio stems/beats/locate/VAD/denoise, OCR/vision/tracking, OTIO, QC and FFmpeg (media --help)",
      qc: "inspect an encoded video, camera motion, an image region (box), or pixel changes (compare); --help for checks",
      framecheck:
        "encoded picture faults: black, flashes, jumps, shimmer, freezes; --json gives retained evidence",
      sweep:
        "a whole draft against the reference, heaviest first: our pops and stutters, blur, light, cuts; new and gone since the last sweep",
      reference:
        "add a reference; timecode, sidebyside and frames make review media; inspect frames and captions, study timing, compare timing and per-shot look, or solve a shot's camera; advisory (--help)",
      pace: "current whole-film render: shot lengths and picture holds with planned narration",
      deliver:
        "technical upload checks and audio review for the current final; --youtube adds a local compression and banding preview",
    },
  ],
  [
    "The creator's notes",
    {
      notes:
        "the creator's full notes and replies, oldest first (15 per page; --help for combined topic, --grep text, reference, video, score, state, and time filters)",
      note: "claim one or more repairs before work (note claim <id1> <id2>), then submit with done or return with release (bun run note --help)",
    },
  ],
  [
    "Set up",
    {
      "new-film":
        "create a photoreal starter (default, no Minecraft vault): bun run new-film <name> [port] [--ratio 16:9|9:16] [--template real-film|film]; --template film uses the legacy Minecraft template (prepared vault required)",
      setup:
        "a new machine in one go: --profile real-film runs bun install, optional --real-zip restore, uv pip install, setup:chrome, setup:optics, setup:real, optional setup:baku, and setup:check; default/minecraft runs bun install, setup:vault, and link (--vault-zip <core.zip> --vault-zip <heavy.zip>)",
      "setup:check":
        "verify machine binaries, Python packages, Chrome, vault directories, and API keys (--profile real-film|minecraft|full, --json)",
      "setup:chrome":
        "install or verify Chrome for Testing Stable chrome-headless-shell under vault/tools/chrome-headless-shell/ (--check, --force, --json)",
      "setup:optics":
        "download and verify MIT/CC0 gobos, IES profiles, spectral film LUTs, lens dirt optics, and MIT glsl-studies into vault/ (--only, --check, --json)",
      "pack:vault":
        "pack pure static vault assets into split private core (~1.2 GB) + heavy (~13.8 GB) zips (excludes tools/ and cache/; --part real packs externalRoot/real + vault/tools/mpfb)",
      "pack:sound":
        "every sound and the complete OpenFilm source in one private zip, for setup --sound-zip on another machine",
      "setup:vault": "fill the vault on a new machine (downloads, verified)",
      "setup:real":
        "realistic assets on a new machine: MPFB + packs, files and the shelf from scripts/real-asset/stock, then reminds the Fab and Mixamo stock commands (resumable, --only <step>)",
      "setup:baku":
        "fresh-machine Baku setup: install signed ba binary, write safe 17-key RTX 2060 6GB host config, set BAKU_RUNTIME_DIR=C:\\baku on Windows, and sync Baku skills to Claude + Antigravity (--skip-install, --force, --dry-run, --json)",
      "setup:sound": "rebuild vault/sound/{bgm,sfx} with credits and peaks",
      "setup:mc-sound":
        "rebuild the Minecraft sound vault from the game and packs",
      "setup:voices":
        "sync the English voice catalogue to vault/voices/shared-en.json (network, no voice credits)",
      "fetch:sfx": "download the Mixkit sound effects",
      "fetch:sound-raw":
        "download the raw sound packs (Kenney) into the external vault",
      "fetch:openfilm":
        "import all OpenFilm audio as native WAVs and keep editable visual source; resumable, --verify checks coverage",
      openfilm:
        "compatibility alias for asset with the OpenFilm source selected; use asset for the shared workflow",
      link: "reconnect the prepared vault and rebuild picks for every film (or those named); no install or download",
    },
  ],
  [
    "Code",
    {
      test: "every package's tests; accepts native Bun test flags",
      "test:parallel":
        "the full suite with 2 isolated Bun workers; supports timings and shards",
      ci: "lint, typecheck and the full parallel test suite together; includes Studio build tests",
      doctor:
        "React Doctor source diagnostics (advisory, 120s budget); --json for structured results",
      "camera-lab:build":
        "build the Camera Lab web app into packages/camera-lab/dist (repo root)",
      verify: "lint and typecheck together",
      lint: "oxlint, comments.mjs ratchet --check, and test-guard.mjs ratchet --check",
      "test:guard":
        "audit and ratchet test file quality and <= 500 LOC ceiling (repo root)",
      comments:
        "list, measure, safely strip and ratchet code comments (bun run comments --help)",
      typecheck: "bun check; inside a film it checks that film's own code",
      "eval:find":
        "search diagnostics; --mode dual checks BM25/OpenFilm separately without Jev, cached-only unless --live (--help)",
      "eval:lessons": "how well notes ID picks the lessons for a note (Jev)",
      "eval:load": "how fast the studio page loads, desk and phone",
      "eval:shelf":
        "how well real-asset shelf ranks the real shelf, words vs meaning (local model)",
    },
  ],
];

const HELP = `Discover mc-films commands from the repo root or a film folder.

Usage: bun run help [command] [--json]

Start here:
  bun run setup:check                  Verify machine tools, vault, Chrome, and API keys
  bun run skills get core --ref setup  Read the fresh-machine setup playbook
  bun run skills get core              Read the workflow and time conventions
  bun run skills get core --ref review Choose picture, sound, and timing checks
  bun run skills get core --ref contract Read the film contract and scene hooks

Commands:
  bun run help                         List commands by task and show the film file map when available
  bun run help <command>               Find where to run the command and how to open its help
  bun run help direct                  List direct tools and package commands with catalog IDs

Options:
  --json                               List command IDs and summaries as JSON
  <command> --json                     Show one command's catalog schema, e.g. bun run help at --json

Run a command's own --help for its current flags and examples.`;
const argv = cliArgs(HELP, ["--json"], 1, process.argv.slice(2), {
  helpWord: !process.argv.includes("--json"),
});
const asked = argv.find((a) => a !== "--json");
const pkgFile = join(process.cwd(), "package.json");
const scripts = existsSync(pkgFile)
  ? (parseFileJson(readFileSync(pkgFile, "utf8")).scripts ?? {})
  : {};
const film = existsSync(join(process.cwd(), "src/scene.ts"));
const scope = film ? "film" : "root";
const direct = CLI_COMMANDS.filter(
  (c) =>
    c.runner !== "bun-script" &&
    c.runner !== "earshot" &&
    !(
      Object.hasOwn(scripts, c.id) &&
      !String(scripts[c.id]).includes("wrong-place.mjs")
    ),
);
const known = CLI_COMMANDS.find((c) => c.id === asked);
if (argv.includes("--json")) {
  if (asked && asked !== "direct" && !known && !Object.hasOwn(scripts, asked)) {
    console.error(`no command ${asked}; bun run help --json lists command IDs`);
    process.exit(2);
  }
  const catalog =
    asked === "direct" ? direct : asked ? (known ? [known] : []) : CLI_COMMANDS;
  const commands = catalog.map((c) => ({
    ...(asked && asked !== "direct"
      ? c
      : {
          id: c.id,
          summary: c.summary,
          runner: c.runner,
          cwdModes: c.cwdModes,
          helpMode: c.meta.helpMode,
        }),
    availableHere:
      c.runner === "bun-script"
        ? Object.hasOwn(scripts, c.target) &&
          !String(scripts[c.target]).includes("wrong-place.mjs")
        : c.cwdModes.includes(scope),
  }));
  const listed = new Set(commands.map((command) => command.id));
  for (const [id, script] of Object.entries(scripts)) {
    if (
      listed.has(id) ||
      (id === "postinstall" && !asked) ||
      CLI_COMMANDS.some((c) => c.runner === "bun-script" && c.target === id) ||
      (asked && asked !== id)
    )
      continue;
    if (asked === "direct") continue;
    commands.push({
      id,
      script,
      runner: "bun-script",
      availableHere: !String(script).includes("wrong-place.mjs"),
    });
  }
  console.log(
    JSON.stringify({
      success: true,
      data: { cwd: process.cwd(), scope, commands },
    }),
  );
  process.exit(0);
}
const describe = (command) => {
  const helpId =
    process.platform === "win32" &&
    ["catalog:tag-sh", "catalog:review-sh", "catalog:sweep-sh"].includes(
      command.id,
    )
      ? "catalog:batch"
      : command.id;
  const invocation =
    command.meta.helpMode === "none"
      ? null
      : buildCliInvocation(
          { commandId: helpId, mode: "help" },
          {
            activeFilm: film ? "." : null,
            repoRoot: fileURLToPath(new URL("../..", import.meta.url))
              .replaceAll("\\", "/")
              .replace(/\/+$/, ""),
          },
        );
  const directory =
    command.packageDir ?? invocation?.cwdMode ?? command.cwdModes.join(" or ");
  const helpCommand =
    command.runner === "package-script" && invocation
      ? `bun run ${command.target} ${invocation.argvTokens.join(" ")}`
      : invocation?.displayCommand;
  return `${command.id}: ${command.summary}\n  run in ${directory}: ${helpCommand ?? "no standalone help; read this command's schema with bun run help " + command.id + " --json"}`;
};
if (asked) {
  if (Object.hasOwn(scripts, asked)) {
    const elsewhere = String(scripts[asked]).includes("wrong-place.mjs");
    const inFilm = existsSync(join(process.cwd(), "src/scene.ts"));
    console.log(
      elsewhere
        ? inFilm
          ? `${asked} runs at the repo root: cd ../.. && bun run ${asked} --help`
          : `${asked} runs in a film: cd films/<name> && bun run ${asked} --help`
        : `for one command: bun run ${asked} --help`,
    );
    process.exit(0);
  }
  if (asked === "earshot") {
    console.log(
      "earshot is a CLI of its own: earshot -h, and earshot <command> -h for one command",
    );
    process.exit(0);
  }
  if (asked === "direct") {
    console.log(direct.map(describe).join("\n\n"));
    process.exit(0);
  }
  if (known) {
    console.log(describe(known));
    process.exit(0);
  }
  console.error(`no command ${asked} here: bun run help lists them`);
  process.exit(2);
}
const stubs = Object.keys(scripts).filter((k) =>
  String(scripts[k]).includes("wrong-place.mjs"),
);
const said = new Set(["help", "postinstall", ...stubs]);
const out = [];
for (const [title, cmds] of GROUPS) {
  const lines = Object.entries(cmds)
    .filter(([k]) => k in scripts && !said.has(k))
    .map(([k, about]) => {
      said.add(k);
      return `  ${k.padEnd(18)}${about}`;
    });
  if (title === "Sound")
    lines.push(
      `  ${"earshot".padEnd(18)}ears, its own CLI (earshot <command> -h): which sound fits, what plays when, hits on the cuts${Bun.which("earshot") ? "" : " (not on PATH: INSTALL.md)"}; which call for what: bun run skills get core --ref sound`,
    );
  if (title === "Code" && !film)
    lines.push(
      ...Object.entries({
        "mc blood": "build, check, lint and test the Blood programs (dist\\bin\\mc.exe blood --help)",
        "mc ledger": "what the WebGPU and Blood port does with every file (dist\\bin\\mc.exe ledger --help)",
        "mc parity": "a command that moved to Blood beside the one it replaced (dist\\bin\\mc.exe parity --help)",
      }).map(([k, about]) => `  ${k.padEnd(18)}${about}`),
    );
  if (lines.length) out.push(`${out.length ? "\n" : ""}${title}`, ...lines);
}
const rest = Object.keys(scripts).filter((k) => !said.has(k));
if (rest.length)
  out.push("\nOther", ...rest.map((k) => `  ${k.padEnd(18)}${scripts[k]}`));
out.push(
  "\nDirect maintenance scripts",
  "  mocap catalogue, sweep, review/eval; asset pick/unpick; timeline formatting",
  "  bun run help direct — paths, working directory and workflow: bun run skills get core --ref film",
  "  bun run help --json — all command IDs; bun run help <id> --json — arguments, flags, cost and effects",
);
if (film) {
  let conf = {};
  try {
    conf = parseFileJson(readFileSync(pkgFile, "utf8"))["live-studio"] ?? {};
  } catch {}
  const what = {
    soundTimeline: "sound: beds, sfx, narration, room reverb and 3D anchors",
    camTimeline: "camera keys and cuts",
    lightsTimeline: "light keys, atmosphere, fog and practicals",
    shotsTimeline: "shots: start, name, framing, transition",
    textTimeline: "titles and on-screen text",
    adjustmentTimeline: "colour and look layers",
    timingTimeline: "speed ramps, freezes, velocity",
    markersTimeline: "point and range markers",
  };
  const photoreal = conf.template === "real-film";
  const files = [
    [
      "../../CAPABILITIES.md",
      "full atlas of package exports (film-stage, film-kit, film-physics, film-props, real-actor, mc-actor, mc-assets, live-studio), shaders, physics and skills (one shared file at the repo root)",
    ],
    ...(photoreal
      ? [
          ["src/scene.ts", "the film's code: buildScene, draw(t)"],
          [
            "src/world.ts",
            "the set, returning objects (the studio's labels and camera anchors): film-stage/assets (loadModel, standModel to real height on y=0, scatterModel for instanced ground cover, loadSky with sun: key so the lights.json key is the only sun, loadSurface, metreBox, metreUv), film-stage/set-kit, film-props/* (electronics, office, home, cloth, street, documents, hardware, swarm, food, urban, outdoor-kit, construction, farm, materials, shared, sets/*) and a person on timed cues (real-actor/perform: castPerson, motionLibrary, perform, hold; real-actor/face: setFace, mouthFromCues for ARKit and viseme faces)",
          ],
          [
            "src/lookdev.ts",
            "1-import lookdev hub (renderer, sun rig, Frame-1 NanScrub/ContactShadow/PhysicalHalation/AgX-CDL/CAS/OpticalFinish post pipeline, indoor box-projected GI, and SOTA film-stage/* builders); lights.json world.environmentIntensity is the HDRI light strength",
          ],
          [
            "assets/public/",
            "downloaded models, HDRIs and textures, each folder with its SOURCES.json license ledger (bun run real-asset); a new film's cast/ holds only the template lead Male_Adult_08 (Rocketbox, MIT), bun run real-cast adds people (rocketbox:<Name>, or CC0 MakeHuman recipes), motion/ual1 46 CC0 clips",
          ],
        ]
      : [
          [
            "src/scene.ts",
            "the film's code: buildScene, draw(t); vanilla look: bun run skills get core --ref film",
          ],
        ]),
    [
      "src/edit.json",
      "narration takes and script, voice warp, beats, the film's own settings",
    ],
    ...Object.entries(what).flatMap(([k, about]) =>
      conf[k] ? [[conf[k], about]] : [],
    ),
    [
      conf.openfilmTimeline ?? "src/timeline/openfilm.json",
      "HTML/CSS/canvas effects, stickers and animated text",
    ],
    ...Object.entries(conf.keyFiles ?? {}).map(([f, name]) => [
      f,
      `${name}: keyed rows (moves, poses, placed objects, values over time)`,
    ]),
    ...(photoreal
      ? []
      : [
          [
            "pack/picks.json",
            "cherry-picked mod/RP blocks & items for assets/public/picked.zip",
          ],
          ["src/props/", "custom TypeScript/GLB props for this film"],
        ]),
    ["renders/", "what render, sheet, framecheck write"],
    ["notes/", "the creator's notes (read them with bun run notes)"],
    [
      "lessons/",
      "this film's lessons (every film's: ../../lessons/, nested .md allowed; notes ID picks both)",
    ],
  ].map(
    ([f, about]) =>
      `  ${f.padEnd(28)}${about}${existsSync(join(process.cwd(), f)) ? "" : " (none yet)"}`,
  );
  out.push(
    "\nWhere things are (edit a timeline by hand or in the studio, then bun run check)",
    ...files,
    "  what the studio needs from each file, and the hooks: bun run skills get core --ref contract",
  );
}
console.log(
  `${film ? "This film's" : "The repo's"} commands: bun run <command> [--help]\n\n${out.join("\n")}${
    film
      ? `\n\nThe repo's commands (${stubs.join(", ") || "test, lint, new-film ..."}): at the repo root, bun run help there`
      : `\n\nA film's own commands (${stubs.join(", ") || "studio, render, notes ..."}): cd films/<name> && bun run help` +
        `\nThe films: ${
          existsSync("films")
            ? readdirSync("films")
                .filter((f) => existsSync(join("films", f, "src/scene.ts")))
                .join(", ") || "none yet"
            : "none yet"
        } (a new one: bun run new-film <name> --template real-film). The packages: AGENTS.md; new-machine setup: bun run skills get core --ref setup / INSTALL.md`
  }`,
);
