# Names that are gone

On a computer with films made before the port, `dist/bin/mc.exe films:commands` shows which lines of their `package.json` change and `--write` changes them; the old text stays in `package.before-mc.json`. Its table is `blood/cmd/films_commands/moved.blood`: a removed program that films name gets a row there and here.

Files outside the page that a film's `package.json` or a script could name before the port, and what does their work now. Names that film code imports in the page do not go (see the charter).

| Gone | Now | Who named it |
| --- | --- | --- |
| `packages/live-studio/skills.mjs` | `dist/bin/mc.exe skills` | the `skills` script of every film made before the port: `bun ../../packages/live-studio/skills.mjs`. Opening, playing and rendering do not use it, but `bun run skills` in such a film fails until its line is `../../dist/bin/mc.exe skills` |
| `scripts/ci.mjs` | `dist/bin/mc.exe ci` | only the root `package.json` |
| `scripts/asset-search.ts` | `dist/bin/mc.exe assets:semantic` | the `assets:semantic` script of films made before the port: `bun ../../scripts/asset-search.ts`. Opening, playing and rendering do not use it, but `bun run assets:semantic` in such a film fails until its line is `../../dist/bin/mc.exe assets:semantic` |
| `scripts/openfilm.mjs` | `dist/bin/mc.exe fetch:openfilm` | only the root `package.json` |
| `scripts/new_film.ts` | `dist/bin/mc.exe new-film` | only the root `package.json`; without `--template`, a new film is always the photoreal one |
| `scripts/comments.mjs` | `dist/bin/mc.exe comments` | only the root `package.json` |
| `scripts/test-guard.mjs` | `dist/bin/mc.exe test:guard` | only the root `package.json` |
