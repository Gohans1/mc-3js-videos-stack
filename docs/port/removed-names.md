# Names that are gone

On a computer with films made before the port, `dist/bin/mc.exe films:commands` shows which lines of their `package.json` change and `--write` changes them; the old text stays in `package.before-mc.json`. Its table is `blood/cmd/films_commands/moved.blood`: a removed program that films name gets a row there and here.

Files outside the page that a film's `package.json` or a script could name before the port, and what does their work now. Names that film code imports in the page do not go (see the charter).

| Gone | Now | Who named it |
| --- | --- | --- |
| `packages/live-studio/skills.mjs` | `dist/bin/mc.exe skills` | the `skills` script of every film made before the port: `bun ../../packages/live-studio/skills.mjs`. Opening, playing and rendering do not use it, but `bun run skills` in such a film fails until its line is `../../dist/bin/mc.exe skills` |
| `packages/live-studio/src/lite.mjs` | `dist/bin/mc.exe studio:lite` | imported as `live-studio/src/lite.mjs`; the `studio:lite` script of films made before the port. It opens Blood Studio on the film, one for all films, on port 8787 instead of one port for each film |
| `scripts/ci.mjs` | `dist/bin/mc.exe ci` | only the root `package.json` |
| `scripts/asset-search.ts` | `dist/bin/mc.exe assets:semantic` | the `assets:semantic` script of films made before the port: `bun ../../scripts/asset-search.ts`. Opening, playing and rendering do not use it, but `bun run assets:semantic` in such a film fails until its line is `../../dist/bin/mc.exe assets:semantic` |
| `scripts/openfilm.mjs` | `dist/bin/mc.exe fetch:openfilm` | only the root `package.json` |
| `scripts/new_film.ts` | `dist/bin/mc.exe new-film` | only the root `package.json`; without `--template`, a new film is always the photoreal one |
| `scripts/gap.ts` | `dist/bin/mc.exe gap` | the `gap` script of films made before the port |
| `scripts/media.mjs` | `dist/bin/mc.exe media` | the `media` script of films made before the port |
| `scripts/shader.ts` | `dist/bin/mc.exe shader` | the `shader` script of films made before the port |
| `scripts/sound/get_sfx.py` | `dist/bin/mc.exe sfx:get` | the `sfx:get` script of films made before the port |
| `scripts/timeline_fmt.ts` | `dist/bin/mc.exe timeline:fmt` | the `timeline:fmt` script of films made before the port |
| `scripts/voice/align.ts` | `dist/bin/mc.exe voice:align` | the `voice:align` script of films made before the port |
| `scripts/voice/gen.ts` | `dist/bin/mc.exe voice:gen` | the `voice:gen` script of films made before the port |
| `scripts/voice/lips.ts` | `dist/bin/mc.exe voice:lips` | the `voice:lips` script of films made before the port |
| `scripts/voice/tighten.py` | `dist/bin/mc.exe voice:tighten` | the `voice:tighten` script of films made before the port |
