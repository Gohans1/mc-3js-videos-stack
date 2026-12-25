# anomalyco/baku

**Verdict: skill already here, install later, take its simulations.** Our skill is identical to the newest release. Its smoke and liquids can be played in our films, which nothing here does yet. A coming release will drop the script language our recipes are written in, so plan for that now.

## What it is

A command, `ba`, that runs Blender 5.3 without a window and lets an AI open, change, check, bake and render scenes.

## Is ours out of date?

- **No, compared with the release.** `.claude/skills/baku` equals v0.7.5, the newest stable release. Only our `LICENSE` file is extra.
- **Yes, compared with what comes next.** On the development branch, commit `7e3763c98` (24 December) removes JavaScript scripting completely. Programs become Blood files run with `ba run file.blood`. No release has this yet.
- `scripts/baku.ts` writes JavaScript for its four recipes (`hero-prop`, `lightmap-bake`, `delight-pbr`, `lint-glb`). They will stop working with the release that contains this change.
- Development pins Blood 0.0.20 exactly; this repository uses 0.0.22. Its documents claim Blood programs for Linux and macOS. The source has a Windows link entry, but Windows is not promised.

## What we take

**Its simulations**, category `baku-sims` in `../docs/port/refs/refs-tools.md`:

| Part | Verdict |
| --- | --- |
| Smoke and fire, `.vdb` files | **take, first.** By reading, `packages/film-stage/src/vdb.ts` can take them after small repairs |
| Liquids, a new mesh in every frame | **take, second**, with one liquid. A script turns `.bfluid` into our own files, and a new player shows them |
| Wet surfaces and puddles, cloth, soft bodies | **later**, when a film needs them |
| Rigid bodies | **have**, `film-physics` |

Three things to do on our side for the rest:

1. **Now:** pin 0.7.5 in `skill-data/core/references/baku.md` and `scripts/baku.ts`, so an update cannot break the recipes.
2. **Now:** stop ordinary setup from installing Baku. `bun run setup --profile real-film` and `--profile full` call `attemptBakuSetup` in `scripts/setup.mjs`, which runs `scripts/baku.ts setup`: it installs the newest stable version when `ba` is missing, changes a user variable, writes `%APPDATA%\baku\config.json` and copies skills into `~/.claude/skills` and `~/.gemini/config/skills`. All of this is offered in `README.md` and `INSTALL.md`. The full list is in `../docs/port/refs/refs-tools.md`, category `baku-ready`. Remove the copies and the warnings about them. The repository carries the skill. Its settings are also written for a 6 GB card (`BAKU_CANONICAL_HOST_CONFIG` in `scripts/setup_check_probes.ts`); this computer has 12 GB, so read the card's real memory.
3. **When a Windows release with Blood programs ships:** rewrite the four recipes as `.blood` files and replace the skill in the same commit.

## What we leave out

The other development skills: `baku-blood` and `baku-blood-hotload` belong to the unreleased version; `style-pack` and `tear` serve its own work. Also `benchmarks/`, `site/` and the cloud farm.

## Weight

317 MB Windows download. The source is 129 MB. Only the models, maps and simulation files it makes go into a film. A liquid is heavy: about 6 MB per frame for 100,000 points, calculated from the file layout. Work on the graphics card has to take the lock.

## Fit

GPL-3.0-or-later. Running `ba` as a separate program leaves films and our code free. **Do not link `libba_ffi` or `use baku` in our own Blood programs**: that would bring the GPL into them. Upstream certifies only processor rendering on Windows and says its tests do not certify Windows graphics drivers. Very active.

## Evidence

Read development commit `6c7a8b8b` and the skill files of v0.7.5. Compared our skill with the release. Read the installer and our `scripts/baku.ts` without running them. For the simulations, read the skill, `vdb_writer.rs`, `export.rs` and `fluid_cmd.rs` at v0.7.5, and compared them with `vdb.ts` and its loader; no simulation was run and no file played. `ba` is not installed on this computer, so no recipe was run.

## Following upstream

- Repository: https://github.com/anomalyco/baku, branch `dev`
- In use: release v0.7.5, tag commit `96647733b5438ff77f45c22152ed730d3c9187bf`, 2026-12-18
- Judged ahead of release: `6c7a8b8bf0b6e102cd29333f5a379749fd79bdbc`, 2026-12-24

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `.opencode/skills/baku/` at v0.7.5 | `.claude/skills/baku/` | copied, in the repository |
| `crates/ba-fluid-gpu/src/vdb_writer.rs`, the smoke files it writes | `packages/film-stage/src/vdb.ts` | file format only, proposed |
| `crates/ba-fluid-gpu/src/export.rs`, `.bfluid` version 1 | `scripts/baku.ts`, `packages/film-stage/src/mesh-sequence.ts` | file format only, proposed |

**Keep:** our `LICENSE` file. Local rules live in `.claude/skills/baku-handoff`, never in the copied skill.

**Update:** read `changelog/`, then `git diff v0.7.5..<new tag> -- .opencode/skills/baku`. After replacing the skill, all four recipes have to work on a computer with `ba`. Also run `git diff v0.7.5..<new tag> -- crates/ba-fluid-gpu/src/vdb_writer.rs crates/ba-fluid-gpu/src/export.rs`: if a file format changed, one new smoke file and one new liquid file have to play before the pin moves.
