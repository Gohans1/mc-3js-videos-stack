import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { Logger, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

import { cliArgs, needFilm } from "../packages/live-studio/src/cli.mjs";
import { licenseOf, personLicense } from "./real-cast/license";
import {
  type Avatar,
  fetchRocketbox,
  ROCKETBOX_REPO,
  ROCKETBOX_SHA,
  rocketboxAvatars,
} from "./real-cast/rocketbox";
import { EXTERNAL, ROOT } from "./vault.mjs";

const PACKS = "https://static.makehumancommunity.org/assets/assetpacks.html";

const HELP = `Usage: bun run real-cast [name ...] [options]

Build realistic people as rigged GLBs into the film's assets/public/cast/, with a SOURCES.json ledger.
Two kinds, both on the Mixamo skeleton and meshopt-compressed, every face carrying the 52 ARKit shapes plus 15 Oculus visemes:
  recipe people   MakeHuman humans (CC0, or CC BY with CC-BY clothes or hair) made by the MPFB add-on in Blender from
                  scripts/real-cast/cast.json, 3 to 5 MB, with teeth and tongue. Pick body, age, skin, hair and clothes.
  rocketbox:<Name> one of Microsoft Rocketbox's 115 ready people (MIT): 38 adults, 2 party outfits, 4 children and 71 in work clothes
                  (police, medical, fire, military, pilot, chef, construction, business...), about 8 MB. The raw files
                  download once to <externalRoot>/real/rocketbox and the MIT notice is copied next to the GLB.
Run inside a film, or pass --film. Each person takes 10 to 30 s; a film from templates/real-film already has 10 recipe people.

  bun run real-cast --list
  bun run real-cast                       every person in the recipe book
  bun run real-cast woman_young man_old
  bun run real-cast rocketbox:Police_Female_01 rocketbox:Medical_Male_02
  bun run real-cast --recipe cast/extras.json

--list            Names in the recipe book and the Rocketbox people, and who each one is.
--recipe <file>   Your own recipe book, same shape as scripts/real-cast/cast.json: name -> who, macro (gender 0-1,
                  age 0-1 where 0.5 is 25 and 0.875 is 70, muscle, weight, height, race), skin, assets [[folder, name]].
                  Skins, hair, clothes and shoes on offer: folder names under the MPFB data folder (below).
--film <path>     Film folder (default the current folder).
--json            Machine-readable output.

In code (real-actor package):
  loadPerson("cast/<name>.glb", { mannequin })   load and dress: shadows, hair cut-outs; mannequin = matte clay, no hair or eyes
                                                (recipe people only: Rocketbox people keep their textures)
  loadMotions(url)                               a UAL glTF or Mixamo FBX library, rig detected from its hips bone
  actOut(person, library, clipName).at(seconds)  play a clip on the person at film time
  setFace(person, { mouthSmileLeft: 1, ... })    real-actor/face: the whole face for this frame (ARKit or viseme_* names,
                                                0-1, names left out rest at 0); mouthFromCues for voice:lips cues
Look at the result: bun run render stills --at <seconds>.

Setup once (the command says when it is missing):
  Blender 4.2 or newer; set BLENDER to its executable when it is not in ${defaultBlender()}.
  MPFB: download https://files.makehumancommunity.org/plugins/mpfb2-latest.zip, then
        blender --command extension install-file -r user_default -e mpfb2-latest.zip
  Asset packs: unzip every pack zip in vault/tools/mpfb (not mpfb2-latest.zip) into
        <Blender user folder>/extensions/.user/user_default/mpfb/data
        The recipes need makehuman_system_assets, skins01, skins02, eyebrows01, eyelashes01, shirts01, pants01,
        skirts01, shoes01, suits01, faceunits01 and visemes02; a fresh machine downloads them from
        ${PACKS}. CC0 and CC-BY packs both work: a person wearing anything CC-BY carries
        those CC BY versions in SOURCES.json with its makers credited (bun run real-asset credits); any other
        license in an asset's .mhclo header stops the build.`;

function defaultBlender() {
  return process.platform === "win32"
    ? "C:/Program Files/Blender Foundation/Blender 5.2/blender.exe"
    : "blender";
}

const { values, positionals } = parseArgs({
  args: cliArgs(HELP, ["--list", "--recipe <file>", "--film <path>", "--json"]),
  options: {
    list: { type: "boolean" },
    recipe: { type: "string" },
    film: { type: "string" },
    json: { type: "boolean" },
  },
  allowPositionals: true,
});

const fail = (why: string): never => {
  console.error(why);
  process.exit(1);
};

type Recipe = { who: string; skin: string; macro?: object; assets: [string, string][] };
const bookPath = values.recipe
  ? resolve(values.recipe)
  : join(ROOT, "scripts", "real-cast", "cast.json");
if (!existsSync(bookPath)) fail(`no recipe book at ${bookPath}`);
const book: Record<string, Recipe> = JSON.parse(readFileSync(bookPath, "utf8"));

const ROCKETBOX = "rocketbox:";
const shelf = join(
  existsSync(EXTERNAL) ? join(EXTERNAL, "real") : join(ROOT, "vault", "cache"),
  "rocketbox",
);
const wantsRocketbox = values.list || positionals.some((n) => n.startsWith(ROCKETBOX));
const avatars = new Map<string, Avatar>(
  wantsRocketbox ? (await rocketboxAvatars(shelf)).map((a) => [`${ROCKETBOX}${a.name}`, a]) : [],
);

if (values.list) {
  const everyone = {
    ...book,
    ...Object.fromEntries([...avatars].map(([name, a]) => [name, { who: a.who }])),
  };
  if (values.json) console.log(JSON.stringify(everyone, null, 2));
  else for (const [name, r] of Object.entries(everyone)) console.log(`${name.padEnd(14)} ${r.who}`);
  process.exit(0);
}

const unknown = positionals.filter((n) => !Object.hasOwn(book, n) && !avatars.has(n));
if (unknown.length)
  fail(`not in the recipe book or Rocketbox: ${unknown.join(", ")} (bun run real-cast --list)`);
const names = positionals.length ? positionals : Object.keys(book);

const blender = process.env.BLENDER ?? defaultBlender();
if (/[/\\]/.test(blender) && !existsSync(blender))
  fail(`no Blender at ${blender}: install Blender 4.2 or newer, or set BLENDER to its executable`);

const film = needFilm(resolve(values.film ?? process.cwd()), { warnProtected: false });
const dir = join(film, "assets", "public", "cast");
mkdirSync(dir, { recursive: true });
const ledgerPath = join(dir, "SOURCES.json");
const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, "utf8")) : {};
const SETUP =
  "Blender is missing MPFB or its asset packs: see Setup once in bun run real-cast --help";

await MeshoptEncoder.ready;
const io = new NodeIO()
  .setLogger(new Logger(Logger.Verbosity.WARN))
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });

type LedgerEntry = Record<string, string>;

const blenderRun = (script: string, args: string[]) => {
  const run = spawnSync(
    blender,
    [
      "-b",
      "--python-exit-code",
      "1",
      "-P",
      join(ROOT, "scripts", "real-cast", script),
      "--",
      ...args,
    ],
    { encoding: "utf8", windowsHide: true, timeout: 300_000, maxBuffer: 64 * 1024 * 1024 },
  );
  return { run, log: `${run.stdout ?? ""}\n${run.stderr ?? ""}` };
};

const blenderFailed = (name: string, run: ReturnType<typeof spawnSync>, log: string) =>
  fail(
    `${name}: Blender failed (exit ${run.status ?? run.error?.message}):\n${log.split("\n").slice(-25).join("\n")}`,
  );

function makeHuman(name: string, raw: string): LedgerEntry {
  const recipe = book[name]!;
  const { run, log } = blenderRun("build.py", [JSON.stringify(recipe), raw]);
  const missing = log.match(/CAST_MISSING (\S+)/)?.[1];
  if (missing) fail(`${name}: no ${missing} in MPFB's assets. ${SETUP}`);
  if (/No module named 'bl_ext\.user_default\.mpfb/.test(log)) fail(`${name}: ${SETUP}`);
  if (!log.includes("CAST_OK") || !existsSync(raw)) blenderFailed(name, run, log);
  const credits = [...log.matchAll(/CAST_CREDIT (\S+)\|(.*)\|(.*)/g)].map(
    ([, asset, by, license]) => ({
      asset: asset!,
      by: by!.trim(),
      license: licenseOf(license!.trim()),
    }),
  );
  const unclear = credits.filter((c) => !c.license);
  if (unclear.length) {
    rmSync(raw);
    fail(
      `${name}: ${unclear.map((c) => c.asset).join(", ")} name no CC0 or CC-BY license in their .mhclo header; check the pack page (${PACKS}) and pick another asset`,
    );
  }
  const makers = [...new Set(credits.map((c) => c.by).filter((a) => a !== "unknown"))];
  return {
    title: `${name}: ${recipe.who}`,
    author: `MakeHuman community${makers.length ? `; clothes and hair by ${makers.join(", ")}` : ""} (built with MPFB 2)`,
    url: PACKS,
    ...personLicense(credits.map((c) => c.license!)),
    changes: `skin ${recipe.skin}; ${recipe.assets.map(([d, a]) => `${d}/${a}`).join(", ")}`,
  };
}

async function makeRocketbox(avatar: Avatar, raw: string): Promise<LedgerEntry> {
  const got = await fetchRocketbox(avatar, shelf);
  const { run, log } = blenderRun("rocketbox.py", [got.fbx, got.textures, raw, "hipoly"]);
  const missing = log.match(/CAST_MISSING (.+)/)?.[1];
  if (missing) fail(`${avatar.name}: no ${missing.trim()} next to ${got.fbx}`);
  if (!log.includes("CAST_OK") || !existsSync(raw)) blenderFailed(avatar.name, run, log);
  copyFileSync(got.license, join(dir, "LICENSE-rocketbox.txt"));
  return {
    title: `${avatar.name}: ${avatar.who}`,
    author: "Microsoft Rocketbox avatar library (Microsoft Research and Rocketbox)",
    url: `${ROCKETBOX_REPO}/tree/${ROCKETBOX_SHA}/${avatar.folder}`,
    license: "MIT",
    licenseUrl: `${ROCKETBOX_REPO}/blob/${ROCKETBOX_SHA}/LICENSE.md`,
    changes:
      "bones renamed to Mixamo names, face shapes to ARKit and viseme_* names (other shapes dropped), TGA to WebP; MIT notice in LICENSE-rocketbox.txt",
  };
}

const built: { name: string; file: string; MB: number }[] = [];
for (const name of names) {
  const avatar = avatars.get(name);
  const file = `${avatar ? avatar.name : name}.glb`;
  const out = join(dir, file);
  const raw = `${out}.blender.glb`;
  const entry = avatar ? await makeRocketbox(avatar, raw) : makeHuman(name, raw);
  const person = await io.read(raw);
  await person.transform(meshopt({ encoder: MeshoptEncoder, level: "high" }));
  await io.write(out, person);
  rmSync(raw);
  ledger[file] = entry;
  writeFileSync(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
  built.push({
    name,
    file: `assets/public/cast/${file}`,
    MB: +(statSync(out).size / 1e6).toFixed(1),
  });
  if (!values.json) console.log(`wrote assets/public/cast/${file} (${built.at(-1)!.MB} MB)`);
}
if (values.json) console.log(JSON.stringify({ built, ledger: "assets/public/cast/SOURCES.json" }));
else
  console.log(
    'next: loadPerson("cast/<name>.glb") and actOut (real-actor/person); look with bun run render stills',
  );
