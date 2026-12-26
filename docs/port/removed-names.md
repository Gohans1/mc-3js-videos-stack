# Names that are gone

Files outside the page that a film's `package.json` or a script could name before the port, and what does their work now. Names that film code imports in the page do not go (see the charter).

| Gone | Now | Who named it |
| --- | --- | --- |
| `packages/live-studio/skills.mjs` | `dist/bin/mc.exe skills` | the `skills` script of every film made before the port: `bun ../../packages/live-studio/skills.mjs`. Opening, playing and rendering do not use it, but `bun run skills` in such a film fails until its line is `../../dist/bin/mc.exe skills` |
| `scripts/ci.mjs` | `dist/bin/mc.exe ci` | only the root `package.json` |
| `scripts/asset-search.ts` | `dist/bin/mc.exe assets:semantic` | the `assets:semantic` script of films made before the port: `bun ../../scripts/asset-search.ts`. Opening, playing and rendering do not use it, but `bun run assets:semantic` in such a film fails until its line is `../../dist/bin/mc.exe assets:semantic` |
| `scripts/openfilm.mjs` | `dist/bin/mc.exe fetch:openfilm` | only the root `package.json` |
| `scripts/real-asset.ts` | `dist/bin/mc.exe real-asset` | the `real-asset` script of films made before the port: `bun ../../scripts/real-asset.ts`. Opening, playing and rendering do not use it, but `bun run real-asset` in such a film fails until its line is `../../dist/bin/mc.exe real-asset` |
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
