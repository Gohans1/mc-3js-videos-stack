# Names that are gone

On a computer with films made before the move to Blood, `dist/bin/mc.exe films:commands` shows which lines of their `package.json` change and `--write` changes them; the old text stays in `package.before-mc.json`. It also adds the line of `bun run options` to a film that answers notes and lacks it. Its table is `blood/cmd/films_commands/moved.blood`: a removed program that films name gets a row there and here.

Files outside the page that a film's `package.json` or a script could name before the move to Blood, and what does their work now. Names that film code imports in the page did not change.

| Gone | Now | Who named it |
| --- | --- | --- |
| `packages/live-studio/skills.mjs` | `dist/bin/mc.exe skills` | the `skills` script of every film made before the move to Blood: `bun ../../packages/live-studio/skills.mjs`. Opening, playing and rendering do not use it, but `bun run skills` in such a film fails until its line is `../../dist/bin/mc.exe skills` |
| `packages/live-studio/src/lite.mjs` | `dist/bin/mc.exe studio:lite` | imported as `live-studio/src/lite.mjs`; the `studio:lite` script of films made before the move to Blood. It opens Blood Studio on the film, one for all films, on port 8787 instead of one port for each film |
| `scripts/ci.mjs` | `dist/bin/mc.exe ci` | only the root `package.json` |
| `packages/real-actor/scripts/render-preview-dance.ts` | `dist/bin/mc.exe dance:render` | a script of the film `fortnite-dances-preview` |
| `packages/real-actor/scripts/save-preview-catalog.ts` | `dist/bin/mc.exe dance:save` | a script of the film `fortnite-dances-preview` |
| `packages/real-actor/scripts/use-preview-dance.ts` | `dist/bin/mc.exe dance:use` | a script of the film `fortnite-dances-preview` |
| `scripts/asset-search.ts` | `dist/bin/mc.exe assets:semantic` | the `assets:semantic` script of films made before the move to Blood: `bun ../../scripts/asset-search.ts`. Opening, playing and rendering do not use it, but `bun run assets:semantic` in such a film fails until its line is `../../dist/bin/mc.exe assets:semantic` |
| `scripts/openfilm.mjs` | `dist/bin/mc.exe fetch:openfilm` | only the root `package.json` |
| `scripts/real-asset.ts` | `dist/bin/mc.exe real-asset` | the `real-asset` script of films made before the move to Blood: `bun ../../scripts/real-asset.ts`. Opening, playing and rendering do not use it, but `bun run real-asset` in such a film fails until its line is `../../dist/bin/mc.exe real-asset` |
| `scripts/real-cast.ts` | `dist/bin/mc.exe real-cast` | the `real-cast` script of the same films, in the same way |
| `scripts/baku.ts` | `dist/bin/mc.exe baku` | the `baku` script of the same films, in the same way |
| `scripts/tools/bake-map.py` | `dist/bin/mc.exe tools:map` | the `tools:map` script of the same films: `python ../../scripts/tools/bake-map.py` |
| `scripts/tools/bake-physics.ts` | `dist/bin/mc.exe tools:physics` | the `tools:physics` script of the same films |
| `scripts/tools/bake-trees.ts` | `dist/bin/mc.exe tools:trees` | the `tools:trees` script of the same films |
| `scripts/tools/timeline-kit.py` | `dist/bin/mc.exe tools:timeline-kit` | people and agents by its path, and a Python script of a film that imports `see`, `cam`, `path` or `EASE` from it. The command has the same `frame`, `emit` and `check`; a script that imports it needs its own copy |
| `scripts/tools/audit-glb-motion.py` | `dist/bin/mc.exe tools:audit-glb-motion` | people and agents by its path |
| `scripts/tools/extract-ink-alpha.py` | `dist/bin/mc.exe tools:extract-ink-alpha` | people and agents by its path |
| `scripts/tools/bake-spruce.py` | `dist/bin/mc.exe tools:bake-spruce` | people and agents by its path; a licence note in `packages/film-props/src/sets/forest-clearing.ts` still says the old path |
| `scripts/evals/shelf/run.ts` | `dist/bin/mc.exe eval:shelf` | only the root `package.json` |
| `scripts/new_film.ts` | `dist/bin/mc.exe new-film` | only the root `package.json`; without `--template`, a new film is always the photoreal one |
| `scripts/comments.mjs` | `dist/bin/mc.exe comments` | only the root `package.json` |
| `scripts/test-guard.mjs` | `dist/bin/mc.exe test:guard` | only the root `package.json` |
| `packages/live-studio/note.mjs` | `dist/bin/mc.exe note` | the `note` script of films made before the move to Blood |
| `packages/live-studio/notes.mjs` | `dist/bin/mc.exe notes` | the `notes` script of films made before the move to Blood |
| `packages/live-studio/framecheck.mjs` | `dist/bin/mc.exe framecheck` | the `framecheck` script of films made before the move to Blood |
| `packages/live-studio/sweep.mjs` | `dist/bin/mc.exe sweep` | the `sweep` script of films made before the move to Blood |
| `scripts/gap.ts` | `dist/bin/mc.exe gap` | the `gap` script of films made before the move to Blood |
| `scripts/media.mjs` | `dist/bin/mc.exe media` | the `media` script of films made before the move to Blood |
| `scripts/shader.ts` | `dist/bin/mc.exe shader` | the `shader` script of films made before the move to Blood |
| `scripts/sound/get_sfx.py` | `dist/bin/mc.exe sfx:get` | the `sfx:get` script of films made before the move to Blood |
| `scripts/timeline_fmt.ts` | `dist/bin/mc.exe timeline:fmt` | the `timeline:fmt` script of films made before the move to Blood |
| `scripts/voice/align.ts` | `dist/bin/mc.exe voice:align` | the `voice:align` script of films made before the move to Blood |
| `scripts/voice/gen.ts` | `dist/bin/mc.exe voice:gen` | the `voice:gen` script of films made before the move to Blood |
| `scripts/voice/lips.ts` | `dist/bin/mc.exe voice:lips` | the `voice:lips` script of films made before the move to Blood |
| `scripts/voice/tighten.py` | `dist/bin/mc.exe voice:tighten` | the `voice:tighten` script of films made before the move to Blood |
| `scripts/review/deliver.py` | `dist/bin/mc.exe deliver` | the `deliver` script of films made before the move to Blood |
| `scripts/review/pace.ts` | `dist/bin/mc.exe pace` | the `pace` script of films made before the move to Blood |
| `scripts/review/reference.mjs` | `dist/bin/mc.exe reference` | the `reference` script of films made before the move to Blood |
| `scripts/review/scenes.py` | `dist/bin/mc.exe scenes` | the `scenes` script of films made before the move to Blood |
| `scripts/review/sheet.py` | `dist/bin/mc.exe sheet` | the `sheet` script of films made before the move to Blood |
| `scripts/sound/listen.py` | `dist/bin/mc.exe listen` | the `listen` script of films made before the move to Blood |
| `scripts/sound-kit.ts` | `dist/bin/mc.exe sound:kit` | the `sound:kit` script of films made before the move to Blood |
| `scripts/sound/mix.py` | `dist/bin/mc.exe mix` | the `mix` script of films made before the move to Blood |
| `scripts/setup.mjs` | `dist/bin/mc.exe setup` | only the root `package.json`; it always sets up the photoreal computer, so `--profile` is gone |
| `scripts/setup_check.ts` | `dist/bin/mc.exe setup:check` | only the root `package.json`; it always sets up the photoreal computer, so `--profile` is gone |
| `scripts/setup_chrome.ts` | `dist/bin/mc.exe setup:chrome` | only the root `package.json` |
| `scripts/setup_optics.ts` | `dist/bin/mc.exe setup:optics` | only the root `package.json` |
| `scripts/setup_real.ts` | `dist/bin/mc.exe setup:real` | only the root `package.json` |
| `scripts/setup_vault.mjs` | `dist/bin/mc.exe setup:vault` | only the root `package.json`; the Minecraft game files are left out |
| `scripts/pack_vault.mjs` | `dist/bin/mc.exe pack:vault` | only the root `package.json`; the Minecraft game files are left out |
| `scripts/pack_sound.mjs` | `dist/bin/mc.exe pack:sound` | only the root `package.json`; the Minecraft game files are left out |
| `scripts/build_sound_vault.mjs` | `dist/bin/mc.exe setup:sound` | only the root `package.json` |
| `scripts/fetch_mixkit.mjs` | `dist/bin/mc.exe fetch:sfx` | only the root `package.json` |
| `scripts/fetch_sound_raw.mjs` | `dist/bin/mc.exe fetch:sound-raw` | only the root `package.json` |
| `scripts/render_earshot_bank.py` | `dist/bin/mc.exe setup:sound` | people and agents by its path; `scripts/earshot_bank.py` renders for it |
| `scripts/sound/match_ref.py` | `dist/bin/mc.exe mix match-ref` | people and agents by its path |
| `packages/clip-catalog/*.py` and `*.sh` | `dist/bin/mc.exe clips`: `catalog.py` is `search`, `batch.py` and the shell files `measure`, `catalog_check.py` `check`, `sweep_report.py` `report`, `catalog_review.py` `review`, `sheet_clip.py` `sheet`, `catalog_eval.py` `eval` | people and agents by their paths; `catalog.py` was also run by `find` |
