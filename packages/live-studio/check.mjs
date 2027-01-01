import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ANIMS } from "film-stage/animate";
import { SHAKES } from "film-stage/camera";
import { LOOK_IDS } from "film-stage/looks";
import {
  bridgeSeamlessGaps,
  DEFAULT_TEXT_PRESET,
  FONTS as TITLE_FONTS,
  KINDS as TITLE_KINDS,
  resolveTextItem,
  TEXT_ITEM_KEYS,
  TEXT_PRESET_IDS,
} from "film-stage/titles";
import { TONE_MAPS } from "film-stage/tone";
import { TRANSITIONS } from "film-stage/transitions";

import { LOCAL, vaultPath } from "../../scripts/vault.mjs";
import { pickedZipState } from "../mc-assets/pick.mjs";
import {
  blockPropertyWarnings,
  collectVanillaBlockOverrides,
  collectVanillaItemOverrides,
  extractBlockstateProps,
  readPackCatalog,
  readZipMembers,
  scanGohansPack,
  zipJsonReader,
} from "../mc-assets/src/catalog.ts";
import { lightingWarnings } from "./checks/lighting.ts";
import { cliArgs, envTypos, needFilm } from "./src/cli.mjs";
import { nestedTimedArrayPaths } from "./src/contract-keys.ts";
import {
  ADJUSTMENT_KEYS,
  CAM_KEYS,
  checkFiles,
  CONFIG_KEYS,
  EDIT_KEYS,
  FOCUS_KEYS,
  GRADE_KEYS,
  HANDHELD_KEYS,
  HIT_KEYS,
  PICK_KEYS,
  PicksFile,
  PLACED_KEY_KEYS,
  PLACED_OBJECT_KEYS,
  PlacedTimeline,
  problems as schemaProblems,
  SHOT_KEYS,
  SHOT_SLOT_KEYS,
  SOUND_KEYS,
  StudioConfig,
  TEXT_DOC_KEYS,
  TEXT_KEYS,
  TEXT_SLOT_KEYS,
  TIMING_KEYS,
} from "./src/contract.ts";
import { parseFileJson } from "./src/file-json.ts";
import { frozenDissolves } from "./src/frozen-dissolve.mjs";
import { contractFiles, heardLength, transitionCutSeconds } from "./src/film.mjs";
import { ratioOf, sizeOf } from "./src/frame.ts";
import { lookdevWarnings, staleLookdevWarning } from "./src/lookdev-guard.mjs";
import { MOUTH_MAP, mouthFaults } from "./src/mouth-map.mjs";
import { ownToolsWarning } from "./src/own-tools.mjs";
import { placedRelOf } from "./src/placed-lane.mjs";
import { isRead, PACE, readFaults, readPace, sizeFaults } from "./src/readable.mjs";
import { formatCoverage, refCoverage } from "./src/ref-coverage.mjs";
import { refCutsWarning, referenceCopy, unstudiedWarning } from "./src/ref-cuts.mjs";
import {
  findVaults,
  openSound,
  pickSoundClip,
  probeAudio,
  volumeDb,
} from "./src/sound.mjs";
import { tell } from "./src/tell.mjs";
import { mapTimeline } from "./src/timing-data.mjs";
import { cameraCutSeconds, clockForTimeline } from "./src/timing-state.mjs";
import { assertInsideDir } from "./src/voice-map.mjs";

const HELP = `Checks the film's data the way the studio does, without opening it: run it after editing any file in src/timeline,
src/edit.json, pack/picks.json or package.json "live-studio". Run inside the film.
  bun run check           the problems, each under the file it is in, or "ok"
  bun run check --quiet   suppress advisory warnings and hints (keep blocking problems and exit code)
  bun run check --json    {"ok": bool, "problems": [{"where": file, "issue": text}], "warnings": [text], "coverage"?: {...}}
Checks every timeline file against its schema (src/contract.ts, the studio's own), placed objects (placed.json: gohans/minecraft/mob IDs,
mob clips) and pack/picks.json entries against the local vault when present, that every other .json in src/ parses,
every "look" and "handheld" preset name and misspelt keys, every sound name in the sound timeline (beds, sfx and their "try"
options) against the sounds the studio can play (with the nearest names or the other film whose own sound it is), and that
every take said on screen ("by") has its mouth shapes (bun run voice:lips). Warns (⚠, still exit 0) of camera keys setting
both "mm" and "fov", shot "hits[].t" outside its shot, unpicked mod blocks, invalid blockstate property values, stale picked.zip,
and on-screen text too brief to read or too small for a phone, a film that runs on after its narration, keyFiles arrays hiding nested {t} rows that Studio cannot load,
and lookdev source-hygiene hazards (deprecated PCFSoftShadowMap, shadow.radius > 4, un-disposed PMREMGenerator, per-frame Fog, shader tone-map/colorspace includes under EffectComposer, unwired lights.json, ad-hoc EffectComposer+N8AO); where text sits and how it reads over the picture: bun run render stills --check text.
For rendered motion, run bun run render stills --check pops (or pops:20,45 for a range), and bun run render final runs it before encoding.
Scene code and draw(t) are evaluated by Studio and render commands.
Exit 0 ok, 1 problems found. Find a sound, 3D object or preset: bun run find <words>.`;

const TIGHTEN_TAIL_SECONDS = 0.25;
const RENDER_CHECKS = new Set(["pops", "text", "motion", "seen", "touch", "probe", "order", "lighting", "clearance", "lens", "threshold-seam"]);
const rawArgv = process.argv.slice(2);
const badCheckArg = rawArgv.find(
  (a, i) => !a.startsWith("-") && rawArgv[i - 1] !== "--film" && RENDER_CHECKS.has(a.split(":")[0]),
);
if (badCheckArg) {
  console.error(
    `bun run check validates offline timeline JSON and assets; "${badCheckArg}" runs on rendered frames: bun run render stills --check ${badCheckArg}`,
  );
  process.exit(2);
}
const parsedArgs = cliArgs(HELP, ["--json", "--quiet", "-q"], 0);
const json = parsedArgs.includes("--json");
const quiet = parsedArgs.includes("--quiet") || parsedArgs.includes("-q");
envTypos(["LIVE_PROJECT"]);
const PROJECT = needFilm(process.env.LIVE_PROJECT);
// Bun's JSON errors carry no place; python's json says the line and column (python is the mix's own already)
const jsonPlace = (rel) => {
  const r = spawnSync(
    "python",
    ["-c", "import json,sys;json.load(open(sys.argv[1],encoding='utf-8-sig'))", join(PROJECT, rel)],
    { encoding: "utf8", windowsHide: true },
  );
  return /(line \d+ column \d+)/.exec(r.stderr ?? "")?.[1];
};
const TEMPLATES = join(dirname(realpathSync(fileURLToPath(import.meta.url))), "../../templates");
const stop = (issue) => {
  if (json)
    console.log(
      JSON.stringify({ ok: false, problems: [{ where: "package.json", issue }], warnings: [] }),
    );
  else console.error(`package.json\n${issue}`);
  process.exit(1);
};
const pkgFile = join(PROJECT, "package.json");
if (!existsSync(pkgFile))
  stop(
    "✖ missing: it names the film's timeline files. Check bun run film recover list / bun run history, or bun run new-film",
  );
let conf;
try {
  conf = parseFileJson(readFileSync(pkgFile, "utf8"))?.["live-studio"];
} catch (e) {
  const at = jsonPlace("package.json");
  stop(`✖ not valid JSON: ${e.message}${at ? ` (at ${at})` : ""}`);
}
if (!conf || typeof conf !== "object" || Array.isArray(conf))
  stop(
    `✖ no "live-studio": {...} in it, so the studio knows none of the film's files. Check bun run film recover list / bun run history, or compare with ${join(TEMPLATES, "film/package.json").replaceAll("\\", "/")} (Minecraft) or ${join(TEMPLATES, "real-film/package.json").replaceAll("\\", "/")} (photoreal)`,
  );
const confFaults = schemaProblems(StudioConfig, conf, "package.json");
if (confFaults.length) stop(confFaults.map((p) => p.split("\n").slice(1).join("\n")).join("\n"));
const TEMPLATE = join(TEMPLATES, conf.template ?? "film");
const template = existsSync(join(TEMPLATE, "package.json"))
  ? (parseFileJson(readFileSync(join(TEMPLATE, "package.json"), "utf8"))["live-studio"] ?? {})
  : {};
const pathFaults = [
  ...CONFIG_KEYS.filter((k) => k.endsWith("Timeline")).map((k) => [k, conf[k], true]),
  ...Object.keys(conf.keyFiles ?? {}).map((rel) => ["keyFiles", rel, true]),
  ...(typeof conf.sfx === "string" ? [["sfx", conf.sfx, false]] : []),
  ...Object.values(conf.soundSources ?? {}).map((rel) => ["soundSources", rel, true]),
  ...["choices.json", "sound_choices.json"]
    .filter((rel) => existsSync(join(PROJECT, rel)))
    .map((rel) => ["choices", rel, true]),
].flatMap(([k, rel, expectFile]) => {
  if (typeof rel !== "string") return [];
  try {
    assertInsideDir(
      PROJECT,
      rel,
      k === "sfx" ? "SFX folder" : k === "soundSources" ? "Sound source file" : "Timeline file",
    );
  } catch (e) {
    return [`✖ "${k}": ${e.message}, which the studio refuses to open`];
  }
  const stat = statSync(join(PROJECT, rel), { throwIfNoEntry: false });
  if (expectFile && stat?.isDirectory())
    return [
      `✖ "${k}": "${rel}" is a folder; it names one ${k === "soundSources" ? "audio" : "JSON"} file${template[k] ? ` (the template film's: "${template[k]}")` : ""}`,
    ];
  return k === "sfx" && stat?.isFile()
    ? [
        `✖ "${k}": "${rel}" is a file; it names a folder${typeof template[k] === "string" ? ` (the template film's: "${template[k]}")` : ""}`,
      ]
    : [];
});
try {
  findVaults(PROJECT, conf);
} catch (e) {
  pathFaults.push(`✖ "soundVault": ${e.message}, which the studio refuses to open`);
}
if (pathFaults.length) stop(pathFaults.join("\n"));

const found = checkFiles(contractFiles(PROJECT)).map((text) => {
  const [where, ...rest] = text.split("\n");
  return { where, issue: rest.join("\n") };
});

for (const file of readdirSync(join(PROJECT, "src"), { recursive: true, withFileTypes: true })) {
  if (!file.isFile() || !file.name.endsWith(".json")) continue;
  const rel = relative(PROJECT, join(file.parentPath, file.name)).replaceAll("\\", "/");
  if (found.some((p) => p.where === rel)) continue;
  try {
    parseFileJson(readFileSync(join(PROJECT, rel), "utf8"));
  } catch (e) {
    found.push({ where: rel, issue: `✖ not JSON: ${e.message}` });
  }
}

for (const file of readdirSync(join(PROJECT, "src"), { recursive: true, withFileTypes: true })) {
  if (!file.isFile() || !/\.[mc]?[jt]sx?$/.test(file.name)) continue;
  const code = readFileSync(join(file.parentPath, file.name), "utf8");
  let specs = [];
  try {
    specs = new Bun.Transpiler({ loader: file.name.endsWith("x") ? "tsx" : "ts" })
      .scanImports(code)
      .map((x) => x.path)
      .filter((x) => /^\.{1,2}\/.*\.json$/.test(x));
  } catch {}
  for (const spec of specs) {
    const rel = relative(PROJECT, join(file.parentPath, spec)).replaceAll("\\", "/");
    if (existsSync(join(PROJECT, rel)) || found.some((p) => p.where === rel)) continue;
    const by = relative(PROJECT, join(file.parentPath, file.name)).replaceAll("\\", "/");
    found.push({
      where: rel,
      issue: `✖ missing: ${by} imports it, so the film does not build. Deleted or moved? Restore via bun run film recover list / bun run history, or write it anew`,
    });
  }
}
if (
  typeof conf.timingTimeline === "string" &&
  conf.timingTimeline &&
  !existsSync(join(PROJECT, conf.timingTimeline)) &&
  !found.some((p) => p.where === conf.timingTimeline)
)
  found.push({
    where: conf.timingTimeline,
    issue: `✖ missing: package.json "live-studio" names timingTimeline here (Vite and bun run mix open it). Deleted or moved? Restore via bun run film recover list / bun run history, write {}, or remove timingTimeline from package.json`,
  });
if (
  conf.soundTimeline &&
  !existsSync(join(PROJECT, "src/edit.json")) &&
  !found.some((p) => p.where === "src/edit.json")
)
  found.push({
    where: "src/edit.json",
    issue: `✖ missing: package.json "live-studio" names soundTimeline, and bun run mix reads src/edit.json. Deleted or moved? Restore via bun run film recover list / bun run history, or write it anew`,
  });

for (const p of found) {
  const file = p.where.split(" ")[0];
  if (/not (valid )?JSON/.test(p.issue)) {
    const at = existsSync(join(PROJECT, file)) && jsonPlace(file);
    if (at) p.issue += ` (at ${at})`;
  } else if (existsSync(join(TEMPLATE, file))) {
    const near = relative(PROJECT, join(TEMPLATE, file)).replaceAll("\\", "/");
    const shown = near.startsWith("../../../") ? join(TEMPLATE, file).replaceAll("\\", "/") : near;
    p.issue += `\n  a working ${file} to compare with: ${shown}`;
  }
}

const lips = mouthFaults(PROJECT);
if (lips.length) found.push({ where: MOUTH_MAP, issue: lips.join("\n") });

const distance = (a, b) => {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
};

const swapped = (a, b) => {
  const at = [...a].flatMap((c, i) => (c === b[i] ? [] : [i]));
  return at.length === 2 && at[1] === at[0] + 1 && a[at[0]] === b[at[1]] && a[at[1]] === b[at[0]];
};
const nearName = (k, names) =>
  names.includes(k)
    ? null
    : names.find((n) => {
        const a = k.toLowerCase(),
          b = n.toLowerCase();
        if (a === b) return true;
        if (a.length !== b.length) return Math.min(a.length, b.length) >= 4 && distance(a, b) === 1;
        return a.length >= 3 && (swapped(a, b) || (a.length >= 5 && distance(a, b) === 1));
      });

const soundBroken = found.find((p) => p.where === conf.soundTimeline);
const soundParses = !soundBroken || !/not (valid )?JSON/.test(soundBroken.issue);
const clockBroken = found.find(
  (p) => p.where === conf.timingTimeline || p.where === "src/edit.json",
);
if (clockBroken)
  clockBroken.issue += `\n  sounds after the end and on-screen text (too brief, too small) are checked once this is fixed`;
const filmEnds = () => (clockBroken ? null : heardLength(PROJECT, conf));

const sound = (() => {
  try {
    return conf.soundTimeline && conf.sfx ? openSound(PROJECT, conf) : null;
  } catch (e) {
    found.push({
      where: 'package.json "live-studio"',
      issue: `✖ ${e.message}, which the studio refuses too; sound names are checked once it is fixed`,
    });
    return null;
  }
})();
let soundDurations = {};
const lanesFile = sound && join(PROJECT, conf.soundTimeline);
if (lanesFile && existsSync(lanesFile) && soundParses) {
  const lanes = parseFileJson(readFileSync(lanesFile, "utf8"));
  const libItems = sound.library();
  soundDurations = Object.fromEntries(
    libItems.filter((x) => x.seconds > 0).map((x) => [x.name, x.seconds]),
  );
  const names = libItems.map((x) => x.name),
    known = new Set(names);
  const nearest = (name) =>
    names
      .map((n) => [n, distance(name.toLowerCase(), n.toLowerCase())])
      .filter(([, d]) => d <= Math.max(2, name.length / 3))
      .sort((a, b) => a[1] - b[1])
      .slice(0, 3)
      .map(([n]) => n);
  const missing = new Map(),
    used = new Set();
  for (const list of ["beds", "sfx"])
    (Array.isArray(lanes?.[list]) ? lanes[list] : []).forEach((e, i) => {
      for (const name of new Set([e?.name, ...(Array.isArray(e?.try) ? e.try : [])])) {
        if (typeof name !== "string") continue;
        used.add(name);
        if (!known.has(name)) missing.set(name, [...(missing.get(name) ?? []), `${list}[${i}]`]);
      }
    });
  const absent = missing.size >= 5 && missing.size >= used.size / 2;
  if (absent)
    found.push({
      where: conf.soundTimeline,
      issue: `✖ ${missing.size} of the ${used.size} sounds it names are not on this machine (${[...missing.keys()].slice(0, 5).join(", ")}${missing.size > 5 ? ", ..." : ""}): most of the sound files are not here yet, so the names cannot be checked (a typo among them shows once they are). 1. bun run sfx:get fetches the film's own (CC0 from Freesound into ${conf.sfx}/); 2. ${conf.soundVault === false ? 'drop "soundVault": false from package.json to hear the vault' : "cd ../.. && bun run link connects the vault"}; 3. bun run check again`,
    });
  let siblingDirs;
  const elsewhere = (name) => {
    siblingDirs ??= readdirSync(dirname(PROJECT), { withFileTypes: true }).flatMap((d) => {
      const dir = join(dirname(PROJECT), d.name);
      if (!d.isDirectory() || dir === PROJECT) return [];
      try {
        const sfx = parseFileJson(readFileSync(join(dir, "package.json"), "utf8"))?.["live-studio"]
          ?.sfx;
        return typeof sfx === "string" ? [join(dir, sfx)] : [];
      } catch {
        return [];
      }
    });
    return siblingDirs
      .flatMap((dir) => [".wav", ".ogg"].map((ext) => join(dir, `${name}${ext}`)))
      .find((f) => existsSync(f));
  };
  const issues = [...(absent ? [] : missing)].map(([name, at]) => {
    const other = elsewhere(name);
    const near = other ? [] : nearest(name);
    const where = other
      ? `: ${relative(PROJECT, other).replaceAll("\\", "/")} has it (another film's own: copy the file and its SOURCES.json row into ${conf.sfx}/)`
      : near.length
        ? `: did you mean ${near.map((n) => `"${n}"`).join(", ")}?`
        : "";
    return `✖ "${name}" (${at.length > 4 ? `${at.slice(0, 4).join(" ")} and ${at.length - 4} more` : at.join(" ")}) is no sound the studio has${where} (bun run find ${name.replaceAll(/[_-]/g, " ")})`;
  });
  if (issues.length)
    issues.push(
      `  ${missing.size} name${missing.size === 1 ? "" : "s"}. A sound lives in ${conf.sfx}/ (the film's own: bun run sfx:get fetches the CC0 ones it pins) or the vault; pick another: bun run find <words>`,
      `  replace a name: its "name" in ${conf.soundTimeline} (the row named above) with an id bun run find prints, or swap the clip in the studio's Sound panel`,
    );
  const vaults = findVaults(PROJECT, conf);
  if (missing.size && !absent && conf.soundVault === false)
    issues.push(
      `  "soundVault": false in package.json shuts the vault out: this film hears only its own ${conf.sfx}/ (drop that line to hear the vault)`,
    );
  else if (missing.size && !absent && conf.soundVault !== false && !vaults.length)
    issues.push(
      `  no vault reaches this film: it is found through vault.json in a folder above the film (the repo root), so a film outside the repo hears only its own ${conf.sfx}/. Keep films in the repo's films/, or set package.json "live-studio".soundVault`,
    );
  else if (
    missing.size &&
    [...missing.keys()].some((n) => n.startsWith("mc-")) &&
    !vaults.some((v) => v.endsWith("mc-sound"))
  )
    issues.push(
      "  the Minecraft sounds (vault/mc-sound) are not on this machine: cd ../.. && bun run setup:mc-sound --help",
    );
  for (const name of used) {
    if (!known.has(name)) continue;
    const file = sound.fileOf(name);
    const info = file ? probeAudio(file) : null;
    if (file && !(info && info.seconds > 0))
      issues.push(
        `✖ "${name}" (${relative(PROJECT, file).replaceAll("\\", "/")}): corrupt, empty (0 s), or unreadable audio file (mix.py / ffmpeg will fail)`,
      );
  }
  if (issues.length) found.push({ where: conf.soundTimeline, issue: issues.join("\n") });
}
if (soundBroken) {
  const tail = found.findLast((p) => p.where === conf.soundTimeline);
  if (tail) tail.issue += `\n  gains and sounds after the end are checked once these are fixed`;
}

const warnings = [];
const hints = [];
const covered = { sfx: [], text: [], cameraCuts: [], cameraUntil: 0 };
if (conf.soundTimeline && !conf.sfx)
  warnings.push(
    `⚠ package.json "live-studio" names no "sfx" folder, so no sound name in ${conf.soundTimeline} is checked${template.sfx ? ` (the template film's: "${template.sfx}")` : ""}`,
  );
const keyTypos = (where, lines) => {
  if (!lines.length) return;
  warnings.push(...lines.map((l) => `⚠ ${where} ${l}`));
  if (!hints.some((h) => h.includes("a key of the film's own")))
    hints.push(`  a key of the film's own is fine to leave: the studio reads only its own keys`);
};
const readJson = (rel) => {
  try {
    return rel && existsSync(join(PROJECT, rel))
      ? parseFileJson(readFileSync(join(PROJECT, rel), "utf8"))
      : null;
  } catch {
    return null;
  }
};
const BEATS_META_KEYS = new Set(["beat", "beatTo", "cue", "cueTo", "dt", "dtTo", "gen"]);
const nearKeys = (obj, keys) =>
  Object.keys(obj).flatMap((k) => {
    if (BEATS_META_KEYS.has(k)) return [];
    const near = nearName(k, keys);
    return near ? [[k, near]] : [];
  });
const lanesRead = readJson(conf.soundTimeline);
if (lanesRead && typeof lanesRead === "object")
  keyTypos(
    conf.soundTimeline,
    [
      ...nearKeys(lanesRead, SOUND_KEYS.audio),
      ...["beds", "sfx"].flatMap((list) =>
        (Array.isArray(lanesRead[list]) ? lanesRead[list] : []).flatMap((e, i) =>
          e && typeof e === "object"
            ? nearKeys(e, SOUND_KEYS[list]).map(([k, near]) => [`${list}[${i}] "${k}"`, near])
            : [],
        ),
      ),
    ].map(([k, near]) => `${k}: no key the mix reads; did you mean "${near}"?`),
  );
keyTypos(
  'package.json "live-studio"',
  nearKeys(conf, CONFIG_KEYS).map(
    ([k, near]) => `"${k}": no key the studio reads; did you mean "${near}"?`,
  ),
);
const checkPreset = (where, slot, value, known, kind, { ignore = [], exact = true } = {}) => {
  if (typeof value !== "string" || !value) return;
  const clean = value.trim();
  const match = exact ? value : clean;
  if (ignore.includes(match.toLowerCase())) return;
  const ok = exact
    ? known.includes(match)
    : known.some((n) => n.toUpperCase() === match.toUpperCase());
  if (ok) return;
  const to =
    clean !== value &&
    (exact ? known.includes(clean) : known.some((n) => n.toUpperCase() === clean.toUpperCase()))
      ? exact
        ? clean
        : (known.find((n) => n.toUpperCase() === clean.toUpperCase()) ?? clean)
      : nearName(clean, known);
  found.push({
    where,
    issue: `✖ ${slot} "${value}": no ${kind} preset has that name${to ? `; did you mean "${to}"?` : ""} (known ${kind}s: ${known.join(", ")})`,
  });
};

const camRead = readJson(conf.camTimeline);
if (Array.isArray(camRead)) {
  keyTypos(
    conf.camTimeline,
    camRead.flatMap((key, i) => {
      if (!key || typeof key !== "object") return [];
      return [
        ...nearKeys(key, CAM_KEYS).map(
          ([k, near]) => `[${i}] "${k}": no key the camera reads; did you mean "${near}"?`,
        ),
        ...(key.focus && typeof key.focus === "object" && !Array.isArray(key.focus)
          ? nearKeys(key.focus, FOCUS_KEYS).map(
              ([k, near]) =>
                `[${i}].focus "${k}": no key the camera reads; did you mean "${near}"?`,
            )
          : []),
        ...(key.handheld && typeof key.handheld === "object" && !Array.isArray(key.handheld)
          ? nearKeys(key.handheld, HANDHELD_KEYS).map(
              ([k, near]) =>
                `[${i}].handheld "${k}": no key the camera reads; did you mean "${near}"?`,
            )
          : []),
      ];
    }),
  );
  let prevRead = null;
  camRead.forEach((key, i) => {
    if (!key || typeof key !== "object") return;
    const skipped = i > 0 && !key.cut && key.muted,
      prev = prevRead;
    if (!skipped) prevRead = key;
    if (
      !skipped &&
      prev &&
      typeof prev === "object" &&
      Number.isFinite(key.t) &&
      Number.isFinite(prev.t) &&
      key.t === prev.t &&
      (!key.cut || prev.cut)
    ) {
      found.push({
        where: conf.camTimeline,
        issue: `✖ [${i}] duplicates previous key's t (${key.t}s)${key.cut ? " on consecutive cuts" : " without a cut"}: two keys at the same t cause zero-length spans and NaN camera matrices (shift t by e.g. 0.001s${key.cut ? "" : ' or set "cut": true'}${key.bake || prev.bake ? ", or bake the camera again" : ""})`,
      });
    }
    if (key.mm !== undefined && key.fov !== undefined)
      warnings.push(
        `⚠ ${conf.camTimeline} [${i}]: sets both "mm" (${key.mm}) and "fov" (${key.fov}); "mm" takes precedence — drop one so there is only one truth`,
      );
    const hh = key.handheld;
    if (typeof hh === "string")
      checkPreset(conf.camTimeline, `[${i}].handheld`, hh, SHAKES, "shake", {
        ignore: ["off", "none"],
        exact: false,
      });
    else if (hh && typeof hh === "object" && !Array.isArray(hh)) {
      const slot = hh.preset != null ? "preset" : hh.kind != null ? "kind" : null;
      if (slot)
        checkPreset(conf.camTimeline, `[${i}].handheld.${slot}`, hh[slot], SHAKES, "shake", {
          ignore: ["off", "none"],
          exact: false,
        });
    }
  });
}
const rowTypos = (rel, rows, prefix, keys, slotKeys = []) => {
  const slots = Map.groupBy(slotKeys, (p) => p.slice(0, p.lastIndexOf(".")));
  keyTypos(
    rel,
    (Array.isArray(rows) ? rows : [])
      .flatMap((row, i) =>
        row && typeof row === "object"
          ? [
              ...nearKeys(row, keys).map(([k, near]) => [`${prefix}[${i}] "${k}"`, near]),
              ...[...slots].flatMap(([slot, paths]) => {
                const at = slot.split(".").reduce((o, k) => o?.[k], row);
                return at && typeof at === "object"
                  ? nearKeys(
                      at,
                      paths.map((p) => p.slice(slot.length + 1)),
                    ).map(([k, near]) => [`${prefix}[${i}].${slot} "${k}"`, near])
                  : [];
              }),
            ]
          : [],
      )
      .map(([k, near]) => `${k}: no key the studio reads; did you mean "${near}"?`),
  );
};
rowTypos(
  conf.shotsTimeline,
  readJson(conf.shotsTimeline),
  "",
  [...SHOT_KEYS, "size", "what"],
  [...SHOT_SLOT_KEYS, ...GRADE_KEYS.map((k) => `adjust.${k}`)],
);
rowTypos(
  conf.textTimeline,
  readJson(conf.textTimeline)?.items,
  "items",
  [...TEXT_KEYS, ...TEXT_ITEM_KEYS],
  TEXT_SLOT_KEYS,
);
const adjRead = readJson(conf.adjustmentTimeline);
rowTypos(
  conf.adjustmentTimeline,
  adjRead?.items,
  "items",
  ADJUSTMENT_KEYS,
  GRADE_KEYS.map((k) => `grade.${k}`),
);
const checkLook = (where, slot, look) => checkPreset(where, slot, look, LOOK_IDS, "look");
checkPreset(
  "src/edit.json",
  "look.toneMapping",
  readJson("src/edit.json")?.look?.toneMapping,
  TONE_MAPS,
  "tone map",
);
if (Array.isArray(adjRead?.items))
  adjRead.items.forEach((it, i) =>
    checkLook(conf.adjustmentTimeline, `items[${i}].grade.look`, it?.grade?.look),
  );
for (const [rel, keys] of [
  ["src/edit.json", EDIT_KEYS],
  [conf.timingTimeline, TIMING_KEYS],
  [conf.textTimeline, TEXT_DOC_KEYS],
]) {
  const doc = readJson(rel);
  if (doc && typeof doc === "object" && !Array.isArray(doc))
    keyTypos(
      rel,
      nearKeys(doc, keys).map(
        ([k, near]) => `"${k}": no key the studio reads; did you mean "${near}"?`,
      ),
    );
}
const textDefaultsDoc = readJson(conf.textTimeline)?.defaults;
if (textDefaultsDoc && typeof textDefaultsDoc === "object" && !Array.isArray(textDefaultsDoc)) {
  const allowedDefaults = [...TEXT_KEYS, ...TEXT_ITEM_KEYS];
  keyTypos(conf.textTimeline, [
    ...nearKeys(textDefaultsDoc, allowedDefaults).map(
      ([k, near]) => `defaults "${k}": no key the studio reads; did you mean "${near}"?`,
    ),
    ...["in", "out"].flatMap((slot) => {
      const sub = textDefaultsDoc[slot];
      if (!sub || typeof sub !== "object" || Array.isArray(sub)) return [];
      const subKeys = TEXT_SLOT_KEYS.filter((k) => k.startsWith(`${slot}.`)).map((k) =>
        k.slice(slot.length + 1),
      );
      return nearKeys(sub, subKeys).map(
        ([k, near]) => `defaults.${slot} "${k}": no key the studio reads; did you mean "${near}"?`,
      );
    }),
  ]);
}
const shotsRead = readJson(conf.shotsTimeline);
if (Array.isArray(shotsRead)) {
  const ids = (list) => list.map((x) => x.id);
  keyTypos(
    conf.shotsTimeline,
    shotsRead.flatMap((shot, i) =>
      Array.isArray(shot?.hits)
        ? shot.hits.flatMap((hit, j) =>
            hit && typeof hit === "object"
              ? nearKeys(hit, HIT_KEYS).map(
                  ([k, near]) =>
                    `[${i}].hits[${j}] "${k}": no key the studio reads; did you mean "${near}"?`,
                )
              : [],
          )
        : [],
    ),
  );
  const editEnd = (() => {
    const end = readJson("src/edit.json")?.end;
    return typeof end === "number" ? end : null;
  })();
  shotsRead.forEach((shot, i) => {
    const near = (where, fx, names) => {
      const to = typeof fx === "string" && nearName(fx, names);
      if (to)
        warnings.push(
          `⚠ ${conf.shotsTimeline} [${i}].${where} "${fx}": no built-in has that name; did you mean "${to}"? (left as it is it plays ${where === "transition" ? "a hard cut" : "no move"}, unless the film defines its own)`,
        );
    };
    near("transition", shot?.transition?.fx, ids(TRANSITIONS));
    for (const slot of ["in", "out", "combo"])
      near(`anim.${slot}`, shot?.anim?.[slot]?.fx, ids(ANIMS[slot]));
    checkLook(conf.shotsTimeline, `[${i}].adjust.look`, shot?.adjust?.look);
    const next = shotsRead[i + 1];
    const upper =
      typeof editEnd === "number" && typeof next?.t === "number"
        ? Math.min(next.t, editEnd)
        : typeof next?.t === "number"
          ? next.t
          : editEnd;
    if (typeof editEnd === "number" && typeof shot?.t === "number" && shot.t >= editEnd) {
      warnings.push(
        `⚠ ${conf.shotsTimeline} [${i}].t (${shot.t}s): at or after edit.end (${editEnd}s)`,
      );
      return;
    }
    if (typeof upper === "number" && typeof shot?.t === "number" && upper <= shot.t) return;
    (Array.isArray(shot?.hits) ? shot.hits : []).forEach((hit, j) => {
      if (
        typeof hit?.t === "number" &&
        typeof shot?.t === "number" &&
        (hit.t < shot.t || (typeof upper === "number" && hit.t >= upper))
      )
        warnings.push(
          `⚠ ${conf.shotsTimeline} [${i}].hits[${j}].t (${hit.t}s): outside shot [${i}] (${shot.t}s..${typeof upper === "number" ? `${upper}s` : "end"})`,
        );
    });
  });
}
const lanesPath = conf.soundTimeline && join(PROJECT, conf.soundTimeline);
if (lanesPath && existsSync(lanesPath) && !soundBroken) {
  const lanes = parseFileJson(readFileSync(lanesPath, "utf8"));
  const choicesFile = ["choices.json", "sound_choices.json"].find((file) =>
    existsSync(join(PROJECT, file)),
  );
  const choices =
    choicesFile && !found.some((problem) => problem.where === choicesFile)
      ? parseFileJson(readFileSync(join(PROJECT, choicesFile), "utf8"))
      : {};
  const selected = { ...lanes };
  for (const list of ["beds", "sfx"])
    selected[list] = (lanes[list] ?? []).map((clip) => {
      const chosen = pickSoundClip(clip, choices[clip.name]);
      return {
        ...(chosen ?? clip),
        ...(!chosen && { _off: true }),
        ...(list === "sfx" && clip.name === lanes.narration && { _narration: true }),
      };
    });
  const muted = new Set((lanes.tracks ?? []).flatMap((k) => (k?.mute ? [k.id] : [])));
  const trackGain = new Map((lanes.tracks ?? []).map((k) => [k?.id, k?.gain ?? 0]));
  const volumes = new Map();
  const volumeOf = (file) => {
    if (volumes.has(file)) return volumes.get(file);
    try {
      volumes.set(file, volumeDb(file));
    } catch (e) {
      warnings.push(`⚠ ${e.message}, so the large-gain check skips it: replace the file`);
      volumes.set(file, { mean: NaN, max: NaN });
    }
    return volumes.get(file);
  };
  const peakDb = (name) => {
    const file = sound?.fileOf(name);
    return file ? volumeOf(file).max : -Infinity;
  };
  const levelMatch = (from, to) => {
    const [a, b] = [from, to].map((name) => sound?.fileOf(name));
    return from === to || !a || !b ? 0 : volumeOf(a).mean - volumeOf(b).mean;
  };
  for (const list of ["beds", "sfx"])
    (lanes[list] ?? []).forEach((e, i) => {
      const played = selected[list][i];
      if (played._off || e.muted || muted.has(e.track)) return;
      const gain =
        e.gain +
        (trackGain.get(e.track) ?? 0) +
        levelMatch(e.name, played.name) +
        20 * Math.log10(choices[e.name]?.gain ?? 1);
      if (!(gain > 12)) return;
      const over = peakDb(played.name) + gain;
      if (over > 0)
        warnings.push(
          `⚠ ${list}[${i}] "${played.name}" gain +${Number(gain.toFixed(1))} dB (${conf.soundTimeline}${played.name === e.name ? "" : `, picked for "${e.name}"`}): its file peaks at ${(over - gain).toFixed(1)} dBFS, so this lifts it ${over.toFixed(1)} dB past full scale and the limiter flattens it; meant? bun run listen --at <its second> hears it`,
        );
    });
  if (typeof lanes.lufs === "number" && (lanes.lufs > -12 || lanes.lufs < -20))
    warnings.push(
      `⚠ lufs ${lanes.lufs} (${conf.soundTimeline}): YouTube plays every video at -14 LUFS, ${lanes.lufs > -12 ? "turning a louder one down, so the loudness bought with limiting is lost" : "never turning a quieter one up"}; -14 unless the film means it`,
    );
  if (typeof lanes.drive === "number" && lanes.drive > 6)
    warnings.push(
      `⚠ drive +${lanes.drive} dB (${conf.soundTimeline}): the mix's push into its limiter; over +6 every hit is flattened into the bed; keep drive 0-6`,
    );
  if (lanes.voiceGain && (lanes.narration || lanes.voice === false))
    warnings.push(
      `⚠ voiceGain ${lanes.voiceGain} dB (${conf.soundTimeline}) does nothing in this film: ${lanes.narration ? `the narration is the sfx row "${lanes.narration}", so set that row's "gain"` : `"voice" is false, so the mix leaves full_voice.wav out`}`,
    );
  const defaultVoice = join(PROJECT, "assets/public/agent/full_voice.wav");
  if (
    lanes.voice === true &&
    lanes.narration &&
    !selected.sfx.some((c) => c._narration && !c._off && !c.muted && !muted.has(c.track))
  )
    found.push({
      where: conf.soundTimeline,
      issue: `✖ "voice": true with "narration": "${lanes.narration}", but sfx[] has no active unmuted "${lanes.narration}" clip: mix.py only plays narration via an sfx row named "${lanes.narration}" (run bun run voice:assemble, add { "name": "${lanes.narration}", "at": 0, "gain": 0, "dialogue": true } to sfx, or set "voice": false)`,
    });
  if (lanes.voice === true && !lanes.narration && !existsSync(defaultVoice))
    found.push({
      where: conf.soundTimeline,
      issue: `✖ "voice": true without "narration", and assets/public/agent/full_voice.wav does not exist (set "voice": false, name "narration", or run bun run voice:assemble)`,
    });
  else if (lanes.voice !== false && !lanes.narration && existsSync(defaultVoice)) {
    let issue;
    try {
      assertInsideDir(PROJECT, defaultVoice, "Voice audio");
    } catch (e) {
      issue = `✖ ${e.message}, which mix.py refuses to open`;
    }
    if (!issue && !(probeAudio(defaultVoice)?.seconds > 0))
      issue = `✖ assets/public/agent/full_voice.wav: corrupt, empty (0 s), or unreadable audio file (mix.py / ffmpeg will fail)`;
    if (issue) found.push({ where: conf.soundTimeline, issue });
  }
  selected.sfx.forEach((e, i) => {
    if (
      !e._off &&
      !e.muted &&
      !muted.has(e.track) &&
      typeof e.start === "number" &&
      typeof soundDurations[e.name] === "number" &&
      soundDurations[e.name] > 0 &&
      e.start >= soundDurations[e.name]
    )
      found.push({
        where: conf.soundTimeline,
        issue: `✖ sfx[${i}] "${e.name}" has start ${e.start}: at or past the file's ${soundDurations[e.name].toFixed(2)} s, so nothing plays`,
      });
  });
  const ends = filmEnds();
  if (ends) {
    const soundClock = clockForTimeline("sound");
    const clipEnd = (clip, list) => {
      const clock = soundClock?.forClip ? soundClock.forClip(clip, list, lanes) : soundClock;
      return clock ? Math.min(ends.layers, clock.duration) : ends.layers;
    };
    const heard = mapTimeline("sound", selected, soundClock, false, null, soundDurations);
    heard.sfx.forEach((c, i) => {
      const clip = selected.sfx[i];
      if (
        !clip._off &&
        !clip._narration &&
        !lanes.sfx[i].muted &&
        !muted.has(lanes.sfx[i].track) &&
        !(c.length <= 0)
      )
        covered.sfx.push(c.at);
    });
    const voiceEnds = heard.sfx.flatMap((c, i) => {
      const clip = selected.sfx[i];
      if (!clip._narration || clip._off || clip.muted || muted.has(clip.track)) return [];
      const seconds = c.length ?? (soundDurations[c.name] - (c.start ?? 0)) / (c.rate ?? 1);
      return Number.isFinite(seconds) ? [c.at + seconds] : [];
    });
    const silence = ends.film - Math.max(...voiceEnds);
    if (voiceEnds.length && silence > TIGHTEN_TAIL_SECONDS + 0.1)
      warnings.push(
        `⚠ the film runs ${silence.toFixed(2)} s past the end of its narration (${ends.film.toFixed(2)} s heard): a Short ends within ${TIGHTEN_TAIL_SECONDS} s of its last word; bring "end" in src/edit.json forward, or leave it when a silent ending is meant`,
      );
    const late = [
      ...heard.beds.flatMap((c, i) => {
        const end = clipEnd(selected.beds[i], "beds");
        return !selected.beds[i]._off &&
          c.to > c.from &&
          c.from >= end &&
          !lanes.beds[i].muted &&
          !muted.has(lanes.beds[i].track)
          ? [["beds", i, c.name, lanes.beds[i].from, c.from, end]]
          : [];
      }),
      ...heard.sfx.flatMap((c, i) => {
        const end = clipEnd(selected.sfx[i], "sfx");
        return !selected.sfx[i]._off &&
          !(c.length !== undefined && c.length <= 0) &&
          c.at >= end &&
          !lanes.sfx[i].muted &&
          !muted.has(lanes.sfx[i].track)
          ? [["sfx", i, c.name, lanes.sfx[i].at, c.at, end]]
          : [];
      }),
    ].map(
      ([list, i, name, written, at, end]) =>
        `✖ ${list}[${i}] "${name}" at ${+written.toFixed(2)}: after the film ends (${end.toFixed(2)} s heard), so never heard${Math.abs(at - written) > 0.01 ? ` (it plays at ${at.toFixed(2)} s heard)` : ""}`,
    );
    if (late.length)
      found.push({
        where: conf.soundTimeline,
        issue: [
          ...(json ? late : late.slice(0, 8)),
          ...(late.length > 8 && !json
            ? [`  and ${late.length - 8} more (bun run check --json lists every one)`]
            : []),
          "  move each earlier (bun run at <second> shows what plays there) or remove it",
        ].join("\n"),
      });
  }
}

const textPath = conf.textTimeline && join(PROJECT, conf.textTimeline);
const textBroken = found.find((p) => p.where === conf.textTimeline);
if (textBroken)
  textBroken.issue += `\n  on-screen text (too brief, too small) is checked once this is fixed`;
const textRead = textPath && !textBroken && readJson(conf.textTimeline);
if (Array.isArray(textRead?.items)) {
  const BUILTIN_FONT_IDS = new Set(TITLE_FONTS.map((f) => f.id));
  const sceneSrc = existsSync(join(PROJECT, "src/scene.ts"))
    ? readFileSync(join(PROJECT, "src/scene.ts"), "utf8")
    : "";
  const hasCustomFonts = /\bfonts\s*:/.test(sceneSrc);
  checkPreset(conf.textTimeline, "preset", textRead.preset, TEXT_PRESET_IDS, "text");
  const warnedFonts = new Set();
  const warnUnknownFont = (slot, fontId) => {
    if (
      typeof fontId !== "string" ||
      !fontId ||
      BUILTIN_FONT_IDS.has(fontId) ||
      hasCustomFonts ||
      warnedFonts.has(fontId)
    )
      return;
    warnedFonts.add(fontId);
    const near = nearName(fontId, [...BUILTIN_FONT_IDS]);
    warnings.push(
      `⚠ ${conf.textTimeline} ${slot} "${fontId}": unknown built-in font (renders as Inter unless registered via makeTitles(..., { fonts }))${near ? `; did you mean "${near}"?` : ""}`,
    );
  };
  warnUnknownFont("defaults.font", textRead.defaults?.font);
  const NON_SUBTITLE_TEXT_KINDS = new Set(["counter", "graphic"]);
  const resolvedItems = textRead.items.map((rawIt) => resolveTextItem(rawIt, textRead));
  textRead.items.forEach((rawIt, i) => {
    if (rawIt?.preset !== null)
      checkPreset(conf.textTimeline, `items[${i}].preset`, rawIt?.preset, TEXT_PRESET_IDS, "text");
    const it = resolvedItems[i];
    warnUnknownFont(`items[${i}].font`, it?.font);
    const to =
      typeof it?.kind === "string" &&
      !NON_SUBTITLE_TEXT_KINDS.has(it.kind) &&
      nearName(it.kind, TITLE_KINDS);
    if (to)
      warnings.push(
        `⚠ ${conf.textTimeline} items[${i}].kind "${it.kind}": no built-in has that name; did you mean "${to}"? (left as it is it draws a box outline, unless the film defines its own)`,
      );
  });
  const ends = filmEnds();
  const textClock = ends ? clockForTimeline("text") : null;
  const textEnd = textClock ? Math.min(ends.layers, textClock.duration) : ends?.layers;
  const bridgedItems = bridgeSeamlessGaps(resolvedItems, textRead.tracks);
  const heard = textClock
    ? mapTimeline("text", { ...textRead, items: bridgedItems }, textClock, false, null, {})
    : null;
  const said = [],
    late = [],
    brief = [],
    placed = [];
  bridgedItems.forEach((it, i) => {
    const h = heard?.items?.[i];
    if (heard && (!h || h.to <= h.from)) return;
    if (h && !it.hidden && !textRead.tracks?.[it.track ?? 0]?.hidden && h.from >= textEnd) {
      late.push(
        `✖ items[${i}] "${String(it.text ?? it.kind).split("\n")[0]}" at ${+(+it.from).toFixed(2)}: after the film ends (${textEnd.toFixed(2)} s heard), so never on screen${Math.abs(h.from - it.from) > 0.01 ? ` (it would show at ${h.from.toFixed(2)} s heard)` : ""}`,
      );
      return;
    }
    if (!isRead(it, textRead.tracks)) return;
    if (h) covered.text.push([h.from, Math.min(h.to, textEnd)]);
    const short = it.text.replace(/\s*\n\s*/g, " ").trim();
    const name = short.length > 28 ? `${short.slice(0, 27)}…` : short;
    const from = h ? h.from : +it.from;
    const to = h ? Math.min(h.to, textEnd) : +it.to;
    if (Number.isFinite(from) && Number.isFinite(to) && to > from && !it.at)
      placed.push({
        i,
        name,
        from,
        to,
        track: it.track ?? 0,
        x: it.x ?? 0.5,
        y: it.y ?? 0.5,
        hasOut: Boolean(it.out?.fx),
        noBridge: it.seamlessGap === 0,
      });
    const cut = h && h.to > textEnd;
    const pace = h && readPace(it, h, textEnd, textClock);
    (h ? readFaults(it, h, conf.ratio, textEnd, textClock) : sizeFaults(it, conf.ratio)).forEach(
      (fault, n) => {
        const line = `⚠ ${conf.textTimeline} items[${i}] "${name}"${h ? ` at ${h.from.toFixed(2)}-${(cut ? textEnd : h.to).toFixed(2)} heard${cut ? ", cut by the film's end" : ""}` : ""} ("from": ${+(+it.from).toFixed(2)}): ${fault}`;
        said.push(line);
        if (n === 0 && pace?.tooBrief)
          brief.push({ line, at: `items[${i}] "${name}" at ${h.from.toFixed(2)} heard`, pace });
      },
    );
  });
  for (let a = 0; a < placed.length; a++) {
    for (let b = a + 1; b < placed.length; b++) {
      const p = placed[a],
        q = placed[b];
      if (p.track !== q.track) continue;
      if (Math.abs(p.x - q.x) >= 0.08 || Math.abs(p.y - q.y) >= 0.08) continue;
      const start = Math.max(p.from, q.from),
        end = Math.min(p.to, q.to),
        overlap = end - start;
      if (overlap > 1e-4)
        said.push(
          `⚠ ${conf.textTimeline} items[${p.i}] "${p.name}" and items[${q.i}] "${q.name}" overlap by ${overlap.toFixed(3)} s at ${start.toFixed(2)}-${end.toFixed(2)}${heard ? " heard" : ""} (same position): double-rendered captions; set items[${p.i}].to = items[${q.i}].from (half-open [from, to), zero gap)`,
        );
    }
  }
  const byTrackPlaced = new Map();
  for (const p of placed) {
    const arr = byTrackPlaced.get(p.track);
    if (arr) arr.push(p);
    else byTrackPlaced.set(p.track, [p]);
  }
  for (const arr of byTrackPlaced.values()) {
    arr.sort((a, b) => a.from - b.from || a.to - b.to);
    for (let k = 0; k < arr.length - 1; k++) {
      const p = arr[k];
      if (p.hasOut || p.noBridge) continue;
      for (let m = k + 1; m < arr.length; m++) {
        const q = arr[m];
        const gap = q.from - p.to;
        if (gap > 0.06) break;
        if (Math.abs(p.x - q.x) >= 0.08 || Math.abs(p.y - q.y) >= 0.08) continue;
        if (gap <= 1e-4) {
          if (q.to > p.to + 1e-4) break;
          continue;
        }
        const presetHint =
          textRead.preset === DEFAULT_TEXT_PRESET ? "" : ` or set "preset": "${DEFAULT_TEXT_PRESET}"`;
        said.push(
          `⚠ ${conf.textTimeline} items[${p.i}] "${p.name}" and items[${q.i}] "${q.name}" have a ${gap.toFixed(3)} s blank gap at ${p.to.toFixed(2)}-${q.from.toFixed(2)}${heard ? " heard" : ""}: captions blink off for ~1 frame; set items[${p.i}].to = items[${q.i}].from (half-open [from, to))${presetHint}`,
        );
        break;
      }
    }
  }
  const folded = new Set(brief.length > 3 && !json ? brief.map((b) => b.line) : []);
  const lines = [
    ...(folded.size
      ? [
          `⚠ ${conf.textTimeline} ${brief.length} items show for less than a reader needs (${PACE}): ${brief
            .slice(0, 3)
            .map((b) => `${b.at}, ${b.pace.readable.toFixed(2)} s of ${b.pace.needs.toFixed(2)}`)
            .join(
              "; ",
            )}; and ${brief.length - 3} more (bun run check --json lists each). Captions timed to a reference's own can stay; others hold longer or cut words`,
        ]
      : []),
    ...said.filter((line) => !folded.has(line)),
  ];
  if (late.length)
    found.push({
      where: conf.textTimeline,
      issue: [
        ...late,
        "  move each earlier (bun run at <second> shows what is on screen there) or remove it",
      ].join("\n"),
    });
  if (lines.length) {
    warnings.push(...lines);
    hints.push(
      `  decor or rapid counters not meant to be read take "read": false (or "kind": "counter" | "graphic"); where each sits and how it reads over the picture: bun run render stills --check text`,
    );
  }
}

if (
  conf.adjustmentTimeline &&
  Array.isArray(adjRead?.items) &&
  !found.some((p) => p.where === conf.adjustmentTimeline)
) {
  const ends = filmEnds();
  if (ends) {
    const adjClock = clockForTimeline("adjustment");
    const adjEnd = adjClock ? Math.min(ends.layers, adjClock.duration) : ends.layers;
    const heard = adjClock ? mapTimeline("adjustment", adjRead, adjClock, false, null, {}) : null;
    const late = adjRead.items.flatMap((it, i) => {
      const h = heard?.items?.[i];
      if (!h || h.to <= h.from || adjRead.tracks?.[it.track ?? 0]?.hidden) return [];
      return h.from >= adjEnd
        ? [
            `✖ items[${i}] "${it.name}" at ${+(+it.from).toFixed(2)}: after the film ends (${adjEnd.toFixed(2)} s heard), so never active${Math.abs(h.from - it.from) > 0.01 ? ` (it would play at ${h.from.toFixed(2)} s heard)` : ""}`,
          ]
        : [];
    });
    if (late.length)
      found.push({
        where: conf.adjustmentTimeline,
        issue: [...late, "  move each earlier or remove it"].join("\n"),
      });
  }
}

{
  const vaultRoot = process.env.MC_VAULT_ROOT?.trim()
    ? vaultPath(process.env.MC_VAULT_ROOT.trim())
    : LOCAL;
  const packsDir = join(vaultRoot, "packs");
  const hasPacksDir = existsSync(packsDir);
  const vanillaJarPath = join(vaultRoot, "jar/client_assets.zip");
  const hasVanillaJar = existsSync(vanillaJarPath);
  const mcassetModelsDir = join(vaultRoot, "mcasset/1.21.11/entity-models/minecraft");
  const mcassetAnimsDir = join(vaultRoot, "mcasset/1.21.11/entity-models/animations/minecraft");
  const hasMobsDir = existsSync(mcassetModelsDir);

  const zipCache = new Map();
  const zipErrors = new Map();
  const loadZip = (absPath) => {
    if (zipCache.has(absPath)) return zipCache.get(absPath);
    if (!existsSync(absPath)) {
      zipCache.set(absPath, null);
      return null;
    }
    try {
      const buf = readFileSync(absPath);
      const entry = { buf, cd: readPackCatalog(buf) };
      zipCache.set(absPath, entry);
      return entry;
    } catch (error) {
      zipCache.set(absPath, null);
      zipErrors.set(absPath, error instanceof Error ? error.message : String(error));
      return null;
    }
  };

  let picksData = null;
  const picksRel = "pack/picks.json";
  const picksAbs = join(PROJECT, picksRel);
  if (existsSync(picksAbs)) {
    try {
      const parsed = parseFileJson(readFileSync(picksAbs, "utf8"));
      const errs = schemaProblems(PicksFile, parsed, picksRel);
      if (errs.length) {
        found.push({
          where: picksRel,
          issue: errs.map((p) => p.split("\n").slice(1).join("\n")).join("\n"),
        });
      } else {
        picksData = parsed;
      }
    } catch (e) {
      found.push({ where: picksRel, issue: `✖ not valid JSON: ${e.message}` });
    }
  }

  const validPicks = [];
  if (Array.isArray(picksData)) {
    const vanillaForRp = hasVanillaJar ? loadZip(vanillaJarPath) : null;
    const vanillaJson = vanillaForRp
      ? zipJsonReader(vanillaForRp.buf, vanillaForRp.cd)
      : () => undefined;
    picksData.forEach((p, i) => {
      if (!p || typeof p !== "object") return;
      keyTypos(
        picksRel,
        nearKeys(p, PICK_KEYS).map(
          ([k, near]) => `[${i}] "${k}": no key pick reads; did you mean "${near}"?`,
        ),
      );
      if (hasPacksDir) {
        const jarAbs = join(packsDir, p.jar);
        const z = loadZip(jarAbs);
        if (!z) {
          const zErr = zipErrors.get(jarAbs);
          found.push({
            where: picksRel,
            issue: zErr
              ? `✖ [${i}] corrupt archive "${p.jar}" (${zErr})`
              : `✖ [${i}] jar "${p.jar}" not found in vault/packs`,
          });
          return;
        }
        validPicks.push(p);
        const packJson = zipJsonReader(z.buf, z.cd);
        for (const bid of p.blocks ?? []) {
          const bs = `assets/${p.namespace}/blockstates/${bid}.json`;
          if (z.cd.has(bs)) continue;
          if (p.namespace === "minecraft") {
            const { models, textures } = collectVanillaBlockOverrides(
              bid,
              vanillaJson,
              packJson,
              (path) => z.cd.has(path),
            );
            if (models.size || textures.size) continue;
          }
          found.push({
            where: picksRel,
            issue: `✖ [${i}] "${p.jar}" has no blockstate ${bs} or vanilla block override`,
          });
        }
        for (const iid of p.items ?? []) {
          const def = `assets/${p.namespace}/items/${iid}.json`;
          const mod = `assets/${p.namespace}/models/item/${iid}.json`;
          if (z.cd.has(def) || z.cd.has(mod)) continue;
          if (p.namespace === "minecraft") {
            const { models, textures } = collectVanillaItemOverrides(
              iid,
              vanillaJson,
              packJson,
              (path) => z.cd.has(path),
            );
            if (models.size || textures.size) continue;
          }
          found.push({
            where: picksRel,
            issue: `✖ [${i}] "${p.jar}" has no item definition (${def}), model (${mod}) or vanilla item override`,
          });
        }
      } else {
        validPicks.push(p);
      }
    });
    const zip = pickedZipState(PROJECT, picksData);
    if (zip.stale)
      warnings.push(
        `⚠ ${picksRel}: assets/public/picked.zip ${zip.exists ? "does not match the current picks or needs rebuilding" : "is missing"}; rebuild with bun run link`,
      );
  }

  const placedRel = placedRelOf(conf);
  const placedAbs = join(PROJECT, placedRel);
  const placedBroken = found.some((p) => p.where === placedRel);
  const placedParses =
    !placedBroken ||
    !/not (valid )?JSON/.test(found.find((p) => p.where === placedRel)?.issue ?? "");
  if (existsSync(placedAbs) && !Object.values(conf.keyFiles ?? {}).includes("placed")) {
    warnings.push(
      `⚠ ${placedRel} exists on disk, but package.json "live-studio".keyFiles does not map "${placedRel}": "placed" (Studio will not load or collaborate on it)`,
    );
  }
  if (existsSync(placedAbs) && placedParses) {
    const placed = readJson(placedRel);
    if (placed && typeof placed === "object" && !Array.isArray(placed)) {
      if (!Object.values(conf.keyFiles ?? {}).includes("placed") && !placedBroken) {
        const errs = schemaProblems(PlacedTimeline, placed, placedRel);
        if (errs.length) {
          found.push({
            where: placedRel,
            issue: errs.map((p) => p.split("\n").slice(1).join("\n")).join("\n"),
          });
        }
      }
      {
        let gohansMap = null;
        let vanillaErrReported = false;
        const getGohans = () =>
          (gohansMap ??= new Map(scanGohansPack().map((item) => [item.name, item])));

        const readBlockstatePropsFromZip = (zipAbs, bsRel) => {
          const z = loadZip(zipAbs);
          if (!z || !z.cd.has(bsRel)) return { exists: false };
          const raw = readZipMembers(z.buf, z.cd, [bsRel]).get(bsRel);
          if (!raw) return { exists: true, props: {} };
          try {
            return {
              exists: true,
              props: extractBlockstateProps(JSON.parse(Buffer.from(raw).toString("utf8"))) ?? {},
            };
          } catch {
            return { exists: true };
          }
        };

        const propMismatch = (objName, obj, validProps) => {
          if (
            !obj.properties ||
            typeof obj.properties !== "object" ||
            Array.isArray(obj.properties) ||
            validProps === undefined
          )
            return;
          for (const problem of blockPropertyWarnings(obj.properties, validProps)) {
            warnings.push(`⚠ ${placedRel} "${objName}": ${problem}`);
          }
        };

        for (const [objName, obj] of Object.entries(placed)) {
          if (!obj || typeof obj !== "object") continue;
          keyTypos(placedRel, [
            ...nearKeys(obj, PLACED_OBJECT_KEYS).map(
              ([k, near]) => `"${objName}" "${k}": no key placed reads; did you mean "${near}"?`,
            ),
            ...(Array.isArray(obj.keys)
              ? obj.keys.flatMap((k, i) =>
                  k && typeof k === "object"
                    ? nearKeys(k, PLACED_KEY_KEYS).map(
                        ([key, near]) =>
                          `"${objName}".keys[${i}] "${key}": no key placed reads; did you mean "${near}"?`,
                      )
                    : [],
                )
              : []),
          ]);

          const what = String(obj.what ?? "");
          if (what.startsWith("block:")) {
            const parts = what.split(":");
            const ns = parts[1] ?? "";
            const id = parts.slice(2).join(":");
            if (ns === "gohans") {
              const hit = getGohans().get(id);
              if (!hit) {
                found.push({
                  where: placedRel,
                  issue: `✖ "${objName}": unknown gohans block "${what}"`,
                });
              } else {
                propMismatch(objName, obj, hit.props ?? {});
              }
            } else if (ns === "minecraft") {
              const rpPick = validPicks.find(
                (p) => p.namespace === "minecraft" && (p.blocks ?? []).includes(id),
              );
              let checkedRp = false;
              if (rpPick && hasPacksDir) {
                const bs = readBlockstatePropsFromZip(
                  join(packsDir, rpPick.jar),
                  `assets/minecraft/blockstates/${id}.json`,
                );
                if (bs.exists) {
                  if (bs.props) propMismatch(objName, obj, bs.props);
                  checkedRp = true;
                }
              }
              if (!checkedRp && hasVanillaJar) {
                const vz = loadZip(vanillaJarPath);
                const bsRel = `assets/minecraft/blockstates/${id}.json`;
                const vErr = zipErrors.get(vanillaJarPath);
                if (vErr) {
                  if (!vanillaErrReported) {
                    vanillaErrReported = true;
                    found.push({
                      where: placedRel,
                      issue: `✖ corrupt vanilla client_assets.zip (${vErr})`,
                    });
                  }
                } else if (!vz?.cd.has(bsRel)) {
                  found.push({
                    where: placedRel,
                    issue: `✖ "${objName}": unknown vanilla block "${what}"`,
                  });
                } else if (obj.properties) {
                  const bs = readBlockstatePropsFromZip(vanillaJarPath, bsRel);
                  if (bs.props) propMismatch(objName, obj, bs.props);
                }
              }
            } else {
              const anyRow = (picksData ?? []).find(
                (p) => p.namespace === ns && (p.blocks ?? []).includes(id),
              );
              const pickRow = validPicks.find(
                (p) => p.namespace === ns && (p.blocks ?? []).includes(id),
              );
              if (!anyRow) {
                warnings.push(
                  `⚠ ${placedRel} "${objName}": ${what} is not in pack/picks.json (add with bun run asset pick ${what} unless loaded custom in src/scene.ts)`,
                );
              } else if (pickRow && hasPacksDir && obj.properties) {
                const bsRel = `assets/${ns}/blockstates/${id}.json`;
                const bs = readBlockstatePropsFromZip(join(packsDir, pickRow.jar), bsRel);
                if (bs.exists && bs.props) propMismatch(objName, obj, bs.props);
              }
            }
          } else if (what.startsWith("mob:") && hasMobsDir) {
            const mobId = what.slice(4);
            if (!mobId || mobId.includes("..") || mobId.includes("\\") || isAbsolute(mobId)) {
              found.push({
                where: placedRel,
                issue: `✖ "${objName}": invalid mob id "${what}"`,
              });
              continue;
            }
            const modelPath = join(mcassetModelsDir, `${mobId}.json`);
            if (!existsSync(modelPath)) {
              found.push({
                where: placedRel,
                issue: `✖ "${objName}": unknown mob "${what}" (missing ${mobId}.json in vault mcasset)`,
              });
              continue;
            }
            const animPath = join(mcassetAnimsDir, `${mobId}.json`);
            let validClips = new Set();
            if (existsSync(animPath)) {
              try {
                const raw = parseFileJson(readFileSync(animPath, "utf8"));
                validClips = new Set(Object.keys(raw?.animations ?? {}));
              } catch {}
            }
            const checkClip = (clipName, slot) => {
              if (clipName === undefined || clipName === "none") return;
              if (!validClips.has(clipName)) {
                found.push({
                  where: placedRel,
                  issue: `✖ "${objName}" ${slot}: mob "${mobId}" has no clip "${clipName}" (available: ${[...validClips].join(", ") || "none"})`,
                });
              }
            };
            checkClip(obj.clip, "clip");
            if (Array.isArray(obj.keys)) {
              obj.keys.forEach((k, i) => checkClip(k?.clip, `keys[${i}].clip`));
            }
          }
        }
      }
    }
  }
}

for (const [rel, editKey] of Object.entries(conf.keyFiles ?? {})) {
  if (editKey === "placed") continue;
  const data = readJson(rel);
  if (!data) continue;
  for (const path of nestedTimedArrayPaths(data)) {
    const at = path.length ? ` "${path.join(".")}"` : " (root array)";
    warnings.push(
      `⚠ ${rel}${at}: array of objects hides nested timed {t} rows that Studio's keyRows() cannot load; key each actor by name in an object map (e.g. { "boss": { moves: [...] } }) instead of an array`,
    );
  }
}

const camKeys = (Array.isArray(camRead) ? camRead : camRead?.keys)?.filter((k) =>
  Number.isFinite(k?.t),
);
if (camKeys?.length && filmEnds()) {
  const camClock = clockForTimeline("cam");
  const heard = (t) => camClock?.outputAt?.(t, "after") ?? t;
  const transitionTimes = transitionCutSeconds(PROJECT, conf);
  covered.cameraCuts = cameraCutSeconds(camKeys);
  covered.cameraUntil = heard(Math.max(...camKeys.map((k) => k.t)));
  const [first, ...rest] = refCutsWarning(
    PROJECT,
    conf.camTimeline,
    covered.cameraCuts,
    covered.cameraUntil,
    transitionTimes,
  ).split("\n");
  if (first) warnings.push(first);
  hints.push(...rest);
  const unread = found.some((p) => [conf.camTimeline, conf.shotsTimeline].includes(p.where));
  if (Array.isArray(shotsRead) && !unread) {
    const [w, h] = sizeOf(ratioOf(readJson("package.json")), 1000);
    for (const { i, share } of frozenDissolves(shotsRead, camKeys, { aspect: w / h, heard })) {
      const { t, name } = shotsRead[i];
      warnings.push(
        `⚠ ${conf.shotsTimeline} [${i}]${name ? ` "${name}"` : ""}: the camera the dissolve at ${t}s leaves is still moving, so it freezes for the second half (which would have moved ${Math.round(share * 100)}% of the frame): "fx": "dissolveByCut" is done by the cut`,
      );
    }
  }
}

const coverage = camKeys?.length && filmEnds() ? refCoverage(PROJECT, covered) : null;

const guides = ["beds", "sfx"].flatMap((list) =>
  (Array.isArray(lanesRead?.[list]) ? lanesRead[list] : []).flatMap((e) =>
    e?.guide === true && typeof e.name === "string" ? [e.name] : [],
  ),
);
if (guides.length)
  warnings.push(
    `⚠ ${conf.soundTimeline} guide sound ${[...new Set(guides)].map((n) => `"${n}"`).join(", ")}: drafts play it; bun run mix refuses a final until the film's own sound replaces it`,
  );
const copies = new Map();
for (const list of ["beds", "sfx"])
  for (const e of Array.isArray(lanesRead?.[list]) ? lanesRead[list] : []) {
    if (e?.guide === true || typeof e?.name !== "string" || copies.has(e.name)) continue;
    const file = sound?.fileOf(e.name);
    const copy = file ? referenceCopy(PROJECT, file) : null;
    if (copy) copies.set(e.name, copy);
  }
for (const [name, copy] of copies)
  warnings.push(
    `⚠ ${conf.soundTimeline} "${name}" is ${copy} byte for byte, the reference's own recording: mark its rows "guide": true so bun run mix refuses to ship it`,
  );

let filmScripts = null;
try {
  filmScripts = parseFileJson(readFileSync(pkgFile, "utf8")).scripts;
} catch {}
let templateScripts = {};
try {
  templateScripts =
    parseFileJson(readFileSync(join(TEMPLATE, "package.json"), "utf8")).scripts ?? {};
} catch {}
const reached = (line) => {
  const file = String(line)
    .split(/\s+/)
    .find((w) => /\.(?:mjs|js|ts|py)$/.test(w));
  return Boolean(file && existsSync(resolve(PROJECT, file)));
};
const lacking =
  filmScripts && typeof filmScripts === "object"
    ? Object.entries(templateScripts).filter(
        ([name, line]) =>
          !(name in filmScripts) && !/wrong-place\.mjs\b/.test(String(line)) && reached(line),
      )
    : [];
if (lacking.length)
  warnings.push(
    `⚠ package.json lacks scripts the template film has (bun run says only "Script not found"): add to its "scripts" ${JSON.stringify(Object.fromEntries(lacking)).slice(1, -1)}`,
  );

const unstudied = unstudiedWarning(PROJECT);
if (unstudied) warnings.push(unstudied);
const toolsWarning = ownToolsWarning(PROJECT);
if (toolsWarning) warnings.push(toolsWarning);
warnings.push(...lookdevWarnings(PROJECT, conf));
const staleLookdev = staleLookdevWarning(PROJECT);
if (staleLookdev) warnings.push(staleLookdev);
warnings.push(...lightingWarnings(PROJECT, conf));

const problems = [...Map.groupBy(found, (p) => p.where)].map(([where, ps]) => ({
  where,
  issue: ps.map((p) => p.issue).join("\n"),
}));
const shownWarnings = quiet ? [] : [...warnings, ...hints];
const studioHint = "bun run studio --detach";
if (coverage && !json && !quiet) console.log(formatCoverage(coverage));
if (json)
  console.log(
    JSON.stringify({
      ok: !problems.length,
      problems,
      warnings: quiet ? [] : warnings,
      ...(coverage && !quiet && { coverage }),
    }),
  );
else if (!problems.length)
  console.log(
    `${shownWarnings.length ? `${shownWarnings.join("\n")}\n` : ""}ok: the film's data is what the studio expects\nnext: look at it: bun run render stills --at <seconds>, or ${studioHint}`,
  );
else {
  const files = new Set(problems.map((p) => p.where.split(" ")[0]));
  console.error(
    `${problems.map((p) => `${p.where}\n${p.issue}`).join("\n\n")}${shownWarnings.length ? `\n\n${shownWarnings.join("\n")}` : ""}\n\nevery other file is as the studio expects (${files.size} with problems above)\nnext: fix each ✖ as it says, then bun run check`,
  );
}
await tell(PROJECT, {
  say: problems.length
    ? `Checked the film's files: ${problems.length} problem${problems.length > 1 ? "s" : ""} to fix`
    : warnings.length
      ? `Checked the film's files: fine, ${warnings.length} warning${warnings.length > 1 ? "s" : ""} to read`
      : "Checked the film's files: all fine",
  level: problems.length ? "fail" : warnings.length ? "warn" : "ok",
});
process.exit(found.length ? 1 : 0);
