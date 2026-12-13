import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { Logger, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, textureCompress } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

import { cliArgs, needFilm } from "../packages/live-studio/src/cli.mjs";
import { writeAtomic } from "./real-asset/ledger";
import {
  buildCastSheet,
  type CastListEntry,
  filterCastList,
  filterMpfbAssets,
  findMpfbDataDir,
  LOOK_MAX,
  lookSummary,
  MPFB_KINDS,
  type MpfbKind,
  parseAssetsArgs,
  preflightMpfbRecipes,
  scanMpfbAssets,
} from "./real-cast/browse";
import { licenseOf, personLicense } from "./real-cast/license";
import {
  type Avatar,
  fetchRocketbox,
  fetchRocketboxPreview,
  ROCKETBOX_REPO,
  ROCKETBOX_SHA,
  rocketboxAvatars,
} from "./real-cast/rocketbox";
import { setupMpfb } from "./real-cast/setup";
import { EXTERNAL, LOCAL, ROOT } from "./vault.mjs";

const PACKS = "https://static.makehumancommunity.org/assets/assetpacks.html";

const HELP = `Usage: bun run real-cast [name ...] [options]

Build realistic people as rigged GLBs into the film's assets/public/cast/, with a SOURCES.json ledger.
Two kinds, both on the Mixamo skeleton and meshopt-compressed, every face carrying the 52 ARKit shapes plus 15 Oculus visemes:
  recipe people   MakeHuman humans (CC0, or CC BY with CC-BY clothes, hair or skin) made by the MPFB add-on in Blender from
                  scripts/real-cast/cast.json, 3 to 5 MB, with teeth and tongue. Pick body, age, skin, hair and clothes.
  rocketbox:<Name> one of Microsoft Rocketbox's 115 ready people (MIT): 38 adults, 2 party outfits, 4 children and 71 in work clothes
                  (police, medical, fire, military, pilot, chef, construction, business...), 2 to 5 MB. The raw files
                  download once to <externalRoot>/real/rocketbox and the MIT notice is copied next to the GLB.
Run inside a film, or pass --film. Each person takes 10 to 30 s; a film from templates/real-film already has 10 recipe people and 6 Rocketbox people.

  bun run real-cast --list
  bun run real-cast --list construction --look
  bun run real-cast --assets clothes jacket --look
  bun run real-cast --assets hair
  bun run real-cast                       every person in the recipe book
  bun run real-cast woman_young man_old
  bun run real-cast rocketbox:Police_Female_01 rocketbox:Medical_Male_02
  bun run real-cast --recipe cast/extras.json

--setup           Install MPFB 2.0.18 (pinned, checksum checked) and its 35 asset packs (scripts/real-cast/packs.json)
                  into Blender, then stop.
                  Packs go to MPFB's user data folder; zips are kept in vault/tools/mpfb; a rerun skips what is
                  already installed or unpacked.
--list [words...] Names in the recipe book and the Rocketbox people, and who each one is. Optional words filter by
                  name, group or description; add --look to tile Rocketbox preview PNGs onto a contact sheet.
--assets <kind> [words...]
                  Browse installed MPFB assets without launching Blender (alias --wardrobe). Kinds: clothes, hair,
                  skins, eyebrows, teeth, or all; omit <kind> to list counts per kind. Pre-checked against build
                  license rules (CC0 / CC BY); blocked assets are hidden unless --all is passed.
--wardrobe        Alias for --assets.
--look            With --list or --assets, lay matching preview PNGs or MPFB .thumb images out on contact sheets.
--all             With --assets, also show license-blocked assets (tagged [blocked: ...]).
--recipe <file>   Your own recipe book, same shape as scripts/real-cast/cast.json: name -> who, macro (gender 0-1,
                  age 0-1 where 0.5 is 25 and 0.875 is 70, muscle, weight, height, race), skin, assets [[folder, name]].
                  targets {"stomach-pregnant-incr": 0.8, "neck-double-incr": 1} sculpts past the macro sliders (a very
                  fat or lopsided body): file names under MPFB's data/targets; clothes are fitted to the result.
                  Skins, hair, clothes and shoes on offer: folder names under MPFB's user data folder
                  (<Blender user folder>/extensions/.user/user_default/mpfb/data).
--texture <px>    Shrink every texture to at most <px> square (WebP), for crowds and background extras: Rocketbox
                  ships 2048 px maps, about 150 MB of GPU memory per person, so a dozen extras can fill a 6 GB card.
--film <path>     Film folder (default the current folder).
--json            Machine-readable output.

In code (real-actor package):
  castPerson("cast/<name>.glb", { mannequin, mannequinColor, hair, dye })
                                                real-actor/perform: load once, a clone per person; shadows, hair cut-outs;
                                                mannequin = matte clay (mannequinColor tints it); hair/dye tint hair or clothes
  motionLibrary(url)                             a UAL glTF or Mixamo FBX library (cached), rig detected from its hips bone
  perform(person, acts, cues, opts?).at(seconds) real-actor/perform: acts { motion, clip?, once?, from?, to?, rate?, speed? },
                                                cues { t, at: [x, z], act, yaw?, hide?, fade?, blend? },
                                                opts { fade?, blend?: "dead" | "inertial" | "crossfade" }; walks travelling or
                                                speed-set loops along the path; warnings flag foot slide, >45° spins, and posture seams
  hold(person, prop, bone?, pos?, rot?)          real-actor/perform: attach a prop to a bone (default mixamorigRightHand)
  setFace(person, { mouthSmileLeft: 1, ... })    real-actor/face: the whole face for this frame (ARKit or viseme_* names,
                                                0-1, names left out rest at 0); mouthFromCues for voice:lips cues
Look at the result: bun run render stills --at <seconds>.

Setup once (the command says when it is missing):
  Blender 4.2 or newer; set BLENDER to its executable when it is not in ${defaultBlender()}.
  bun run real-cast --setup (about 2 GB of zips the first time; bun run setup:real runs it too).
  Packs come from ${PACKS}. CC0 and CC-BY packs both work: a person wearing anything CC-BY
  carries those CC BY versions in SOURCES.json with its makers credited (bun run real-asset credits); any other
  license in an asset's .mhclo/.mhmat header stops the build.`;

export type Recipe = { who: string; skin: string; macro?: object; targets?: Record<string, number>; assets: [string, string][] };
export type LedgerEntry = Record<string, string>;

export function ledgerEntryFromCastLog(
  name: string,
  recipe: Recipe,
  log: string,
): { entry?: LedgerEntry; error?: string } {
  const credits = [...log.matchAll(/CAST_CREDIT (\S+)\|(.*)\|(.*)/g)].map(
    ([, asset, by, license]) => ({
      asset: asset!,
      by: by!.trim(),
      license: licenseOf(license!.trim()),
    }),
  );
  const byAsset = new Map(credits.map((c) => [c.asset, c]));
  const expected = [`skins/${recipe.skin}`, ...recipe.assets.map(([d, a]) => `${d}/${a}`)];
  const bad = [
    ...new Set([
      ...expected.filter((asset) => !byAsset.has(asset)),
      ...credits.filter((c) => !c.license).map((c) => c.asset),
    ]),
  ];
  if (bad.length) {
    return {
      error: `${name}: ${bad.join(", ")} name no CC0 or CC-BY license in their .mhclo/.mhmat header; check the pack page (${PACKS}) and pick another asset`,
    };
  }
  const makers = [...new Set(credits.map((c) => c.by).filter((a) => a !== "unknown"))];
  return {
    entry: {
      title: `${name}: ${recipe.who}`,
      author: `MakeHuman community${makers.length ? `; clothes, hair and skin by ${makers.join(", ")}` : ""} (built with MPFB 2)`,
      url: PACKS,
      ...personLicense(credits.map((c) => c.license!)),
      changes: `skin ${recipe.skin}; ${recipe.assets.map(([d, a]) => `${d}/${a}`).join(", ")}`,
    },
  };
}

function defaultBlender() {
  return process.platform === "win32"
    ? "C:/Program Files/Blender Foundation/Blender 5.2/blender.exe"
    : "blender";
}

async function main() {
  const rawArgs = cliArgs(HELP, [
    "--setup",
    "--list",
    "--assets",
    "--wardrobe",
    "--look",
    "--all",
    "--recipe <file>",
    "--texture <px>",
    "--film <path>",
    "--json",
  ]);
  const { values, positionals } = parseArgs({
    args: rawArgs,
    options: {
      setup: { type: "boolean" },
      list: { type: "boolean" },
      assets: { type: "boolean" },
      wardrobe: { type: "boolean" },
      look: { type: "boolean" },
      all: { type: "boolean" },
      recipe: { type: "string" },
      texture: { type: "string" },
      film: { type: "string" },
      json: { type: "boolean" },
    },
    allowPositionals: true,
  });

  const fail = (why: string): never => {
    console.error(why);
    process.exit(1);
  };
  const browseAssets = Boolean(values.assets || values.wardrobe);
  if (
    values.setup &&
    (positionals.length ||
      values.list ||
      browseAssets ||
      values.look ||
      values.all ||
      values.recipe)
  )
    fail("--setup runs alone: run it first, then bun run real-cast <names>");
  if (values.list && browseAssets) fail("pick either --list or --assets, not both");
  if (values.look && !values.list && !browseAssets) fail("--look goes with --list or --assets");
  if (values.all && !browseAssets) fail("--all goes with --assets");

  if (browseAssets) {
    const dataDir =
      findMpfbDataDir() ??
      fail(
        "no MPFB user data folder found: run bun run real-cast --setup first (or set MPFB_DATA)",
      );
    const { kind: kindArg, words } = parseAssetsArgs(rawArgs, positionals);
    if (!kindArg) {
      if (values.look)
        fail(
          "--look with --assets needs a kind: bun run real-cast --assets clothes [words] --look",
        );
      const summary = MPFB_KINDS.map((kind) => {
        const all = scanMpfbAssets(dataDir, [kind]);
        const usable = all.filter((a) => a.ok).length;
        return { kind, usable, blocked: all.length - usable, total: all.length };
      });
      if (values.json) console.log(JSON.stringify({ dataDir, kinds: summary }, null, 2));
      else {
        for (const s of summary)
          console.log(
            `${s.kind.padEnd(10)} ${String(s.usable).padStart(3)} usable (${s.blocked} blocked)`,
          );
        console.log("next: bun run real-cast --assets <kind> [words...] [--look]");
      }
      process.exit(0);
    }
    const kindKey = kindArg.toLowerCase();
    const isAll = kindKey === "all";
    if (!isAll && !MPFB_KINDS.includes(kindKey as MpfbKind))
      fail(`unknown asset kind "${kindArg}": expected ${MPFB_KINDS.join(", ")}, or all`);
    const kinds = isAll ? MPFB_KINDS : [kindKey as MpfbKind];
    const scanned = scanMpfbAssets(dataDir, kinds);
    const { items, hiddenBlocked } = filterMpfbAssets(scanned, words, {
      includeBlocked: Boolean(values.all),
    });
    let seen: { sheets: string[]; pictured: number; left: number } | undefined;
    if (values.look) {
      const pictured = items.filter((a) => a.thumb);
      const shown = pictured.slice(0, LOOK_MAX);
      const sheets = buildCastSheet(
        ROOT,
        shown.map((a) => ({ id: isAll ? `${a.kind}/${a.name}` : a.name, path: a.thumb! })),
        join(tmpdir(), "real-cast-look", `${Date.now()}`),
      );
      seen = { sheets, pictured: shown.length, left: pictured.length - shown.length };
    }
    if (values.json) {
      console.log(
        JSON.stringify(
          seen ? { items, hiddenBlocked, sheets: seen.sheets } : { items, hiddenBlocked },
          null,
          2,
        ),
      );
    } else if (!items.length) {
      const suffix = hiddenBlocked
        ? ` (${hiddenBlocked} blocked by license hidden; pass --all to inspect)`
        : "";
      console.log(
        `no usable ${kindKey} assets${words.length ? ` matching "${words.join(" ")}"` : ""}${suffix}`,
      );
    } else {
      for (const a of items) {
        const label = isAll ? `${a.kind}/${a.name}` : a.name;
        const status = a.ok ? a.license! : `[blocked: ${a.rawLicense}]`;
        const tags = a.tags.length ? ` | ${a.tags.join(", ")}` : "";
        console.log(`${label.padEnd(36)} ${status}${tags}`);
      }
      if (hiddenBlocked)
        console.log(`(${hiddenBlocked} blocked by license hidden; pass --all to include)`);
      if (seen) {
        if (seen.pictured) console.log(lookSummary(seen.sheets, seen.pictured, seen.left));
        else console.log("no .thumb previews found for the matched assets");
      }
    }
    process.exit(0);
  }

  const bookPath = values.recipe
    ? resolve(values.recipe)
    : join(ROOT, "scripts", "real-cast", "cast.json");
  if (!existsSync(bookPath)) fail(`no recipe book at ${bookPath}`);
  const book: Record<string, Recipe> = JSON.parse(readFileSync(bookPath, "utf8"));

  const ROCKETBOX = "rocketbox:";
  const shelf = join(
    existsSync(EXTERNAL) ? join(EXTERNAL, "real") : join(LOCAL, "cache"),
    "rocketbox",
  );
  const wantsRocketbox = values.list || positionals.some((n) => n.startsWith(ROCKETBOX));
  const avatars = new Map<string, Avatar>(
    wantsRocketbox ? (await rocketboxAvatars(shelf)).map((a) => [`${ROCKETBOX}${a.name}`, a]) : [],
  );

  if (values.list) {
    const allEntries: CastListEntry[] = [
      ...Object.entries(book).map(([name, r]) => ({
        name,
        who: r.who,
        source: "recipe" as const,
      })),
      ...[...avatars].map(([name, a]) => ({
        name,
        who: a.who,
        source: "rocketbox" as const,
        group: a.group,
        avatar: a,
      })),
    ];
    const matched = filterCastList(allEntries, positionals);
    let seen: { sheets: string[]; pictured: number; left: number } | undefined;
    if (values.look) {
      const withPreview = matched.filter((e) => e.avatar?.preview);
      const shown = withPreview.slice(0, LOOK_MAX);
      const got = await Promise.all(
        shown.map((e) =>
          fetchRocketboxPreview(e.avatar!, shelf).then(
            (path) => (path ? { id: e.name, path } : undefined),
            (err: Error) => {
              console.error(`${e.name}: no preview (${err.message})`);
              return undefined;
            },
          ),
        ),
      );
      const pictures = got.filter((p): p is { id: string; path: string } => Boolean(p));
      const sheets = buildCastSheet(
        ROOT,
        pictures,
        join(tmpdir(), "real-cast-look", `${Date.now()}`),
      );
      seen = { sheets, pictured: pictures.length, left: withPreview.length - shown.length };
    }
    const everyone = Object.fromEntries(
      matched.map((e) =>
        e.source === "recipe" ? [e.name, book[e.name]!] : [e.name, { who: e.who, group: e.group }],
      ),
    );
    if (values.json)
      console.log(
        JSON.stringify(seen ? { cast: everyone, sheets: seen.sheets } : everyone, null, 2),
      );
    else if (!matched.length) console.log(`no cast entries matching "${positionals.join(" ")}"`);
    else {
      for (const e of matched) console.log(`${e.name.padEnd(14)} ${e.who}`);
      if (seen) {
        if (seen.pictured) console.log(lookSummary(seen.sheets, seen.pictured, seen.left));
        else console.log("no Rocketbox preview pictures among the matched entries");
      }
    }
    process.exit(0);
  }

  const blender = process.env.BLENDER ?? defaultBlender();
  if (/[/\\]/.test(blender) && !existsSync(blender))
    fail(
      `no Blender at ${blender}: install Blender 4.2 or newer, or set BLENDER to its executable`,
    );

  if (values.setup) {
    const packs = JSON.parse(
      readFileSync(join(ROOT, "scripts", "real-cast", "packs.json"), "utf8"),
    );
    const ready = await setupMpfb(blender, join(LOCAL, "tools", "mpfb"), packs, (line) => {
      if (!values.json) console.log(line);
    }).catch((e: Error) => fail(e.message));
    if (values.json) console.log(JSON.stringify(ready));
    else
      console.log(
        `MPFB ready with ${ready.packs} packs in ${ready.data}\nnext: bun run real-cast --list`,
      );
    process.exit(0);
  }

  const unknown = positionals.filter((n) => !Object.hasOwn(book, n) && !avatars.has(n));
  if (unknown.length)
    fail(`not in the recipe book or Rocketbox: ${unknown.join(", ")} (bun run real-cast --list)`);
  const names = positionals.length ? positionals : Object.keys(book);
  const texture = values.texture === undefined ? undefined : Number(values.texture);
  if (texture !== undefined && !(Number.isInteger(texture) && texture >= 64))
    fail(`--texture wants a whole number of pixels, 64 or more (got ${values.texture})`);

  const film = needFilm(resolve(values.film ?? process.cwd()), { warnProtected: false });
  const recipePeople = names
    .filter((n) => !avatars.has(n))
    .map((n) => [n, book[n]!] as [string, Recipe]);
  if (recipePeople.length) {
    const mpfbData = findMpfbDataDir();
    if (mpfbData) {
      const problems = preflightMpfbRecipes(mpfbData, recipePeople);
      if (problems.length) {
        fail(
          `${problems.join("\n")}\ncheck the pack page (${PACKS}) or pick another asset (bun run real-cast --assets <kind>)`,
        );
      }
    }
  }
  const dir = join(film, "assets", "public", "cast");
  mkdirSync(dir, { recursive: true });
  const ledgerPath = join(dir, "SOURCES.json");
  const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, "utf8")) : {};
  const SETUP = "Blender is missing MPFB or its asset packs: run bun run real-cast --setup";

  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.WARN))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });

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
    const parsed = ledgerEntryFromCastLog(name, recipe, log);
    if (parsed.error) {
      rmSync(raw);
      fail(parsed.error);
    }
    return parsed.entry!;
  }

  async function makeRocketbox(avatar: Avatar, raw: string): Promise<LedgerEntry> {
    const got = await fetchRocketbox(avatar, shelf);
    const { run, log } = blenderRun("rocketbox.py", [got.fbx, got.textures, raw, "hipoly"]);
    const missing = log.match(/CAST_MISSING (.+)/)?.[1];
    if (missing) fail(`${avatar.name}: no ${missing.trim()} next to ${got.fbx}`);
    const noShapes = log.match(/CAST_NO_SHAPES (.+)/)?.[1];
    if (noShapes) fail(`${avatar.name}: ${noShapes.trim()}`);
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
    if (texture) {
      await person.transform(textureCompress({ encoder: sharp, targetFormat: "webp", resize: [texture, texture] }));
      entry.changes += `; textures shrunk to at most ${texture} px`;
    }
    await person.transform(meshopt({ encoder: MeshoptEncoder, level: "high" }));
    await io.write(out, person);
    rmSync(raw);
    ledger[file] = entry;
    writeAtomic(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
    built.push({
      name,
      file: `assets/public/cast/${file}`,
      MB: +(statSync(out).size / 1e6).toFixed(1),
    });
    if (!values.json) console.log(`wrote assets/public/cast/${file} (${built.at(-1)!.MB} MB)`);
  }
  if (values.json)
    console.log(JSON.stringify({ built, ledger: "assets/public/cast/SOURCES.json" }));
  else
    console.log(
      'next: castPerson("cast/<name>.glb") and perform (real-actor/perform); look with bun run render stills',
    );
}

if (import.meta.main) {
  await main();
}
