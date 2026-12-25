# gokayfem/glsl-studies

**Verdict: use in repo.** We already download it. Our copy stops at 547 studies and upstream now says 1,000. Move the pin and let the new WGSL tool read them.

## What it is

A library of small, finished GLSL pictures, one file each: materials, weather, water, animals, wear, food, optics. Each has a preview image.

## What we take

**The new pin.** `scripts/real-asset/stock/optics.json` (`glslStudies.commit`) points at `c740fe3f`. Between that and the judged commit:

- 106 new numbered studies in ten new groups: astronomy, collective, coupled, everyday, fluids, growth, locomotion, memory, microscopic, resonance.
- 348 comparison shaders in `showcases/`. They need a different host, so leave them out of our index.
- No numbered study we already have was changed.

Our index should therefore go from 547 to 653 studies, not to 1,000.

**The new studies most useful in realistic films**, judged from the preview pictures:

| Study | Use |
| --- | --- |
| `memory/01` finger through fogged glass, `memory/03` footprints in carpet, `memory/04` cushion after someone stands up, `memory/05` path worn through grass | Traces people leave. They make a set look lived in |
| `coupled/10` sudden shower on a street, `coupled/11` pond after rain | Gutter flow, splashes and rings that belong to one another |
| `everyday/03` towel being wrung, `everyday/06` zipper on cloth, `everyday/09` soap bubble | Close shots |
| `everyday/07` sugar dissolving, `everyday/10` ice cracking in water, `fluids/08` pouring honey | Close shots of liquids. The honey study was chosen by name, not by picture |

One study we already have: `materials/animated/09_frost.glsl`, a detailed picture of one frost crystal. It does not grow. Use it as the look to reach in the category `effects-lessons`.

These are finished pictures of one view, not materials for a mesh. A film uses one as a full-screen insert, or takes a pattern function out of it. Do not port them all in advance.

**The updater ignores a new pin.** `scripts/setup_optics.ts` compares the commit only just after it has cloned. On a computer that already has `vault/glsl-studies`, changing the pin does nothing, and `--check` counts files without looking at the commit. This has to be repaired together with the pin. Until then, delete `vault/glsl-studies` first and run setup again.

**What needs WGSL.** I tried it with the porter from `t3/port-shader-skill-wgsl`, built in a scratch folder:

| Step | Result on the 106 new studies |
| --- | --- |
| `shader port` on the files as they are | 0 of 106. It stops at lines such as `uniform float uTime,uOpen;` and at `gl_FragCoord` |
| After a short script rewrites the file header to Shadertoy form | 105 of 106 are rewritten |
| `shader check`, which compiles them in Chrome's WebGPU | 96 of 105 compile. Most of the failures call a derivative inside a branch; others use a matrix constructor or operator WGSL lacks |

So one small addition to the porter, reading this header, opens most of the new studies. The older 547 were not tried.

## What we leave out

`tools/` (its own Python viewer), `review/`, `showcases/`, the galleries, and the `checks/`, `examples/` and `review/` folders inside some groups. Our indexer already skips `showcases/`: it returns 653 studies without a change.

## Weight

The source is 239 MB, most of it previews. Our catalogue records the present sparse copy, without previews, as 11.78 MB; the new one was not measured. Nothing enters a film unless a study is used. Speed was not measured.

## Fit

MIT, plus `THIRD_PARTY_NOTICES.md`, which I read in full. When a study's code is used, these notices travel with it:

| Author | What | Licence |
| --- | --- | --- |
| David Hoskins | "Hash without sine", in more than 136 studies | MIT, notice required |
| Stephen Hill, through MJP's Baking Lab | ACES tone curve, terrain studies | MIT, notice required |
| Inigo Quilez | Shape functions, smooth joins, Voronoi edges | MIT, notice required |
| Krzysztof Narkowicz | Short ACES curve, 143 studies and more | CC0 |
| Austin Appleby | MurmurHash3 finish | public domain |
| Jorge Jimenez; Mark Jarzynski and Marc Olano | Noise formula; `pcg3d` hash | published papers, cited |

`credit.md` says which study uses what. The studies are procedural pictures driven by a time value. At least three new ones use a `sin` hash that differs between graphics cards; our checker reports it. Active: last change 14 December.

One problem on our side: `packages/blood-studio/tools/pictures/plan.ts:32` loads previews from the moving `main` branch. It should use the pinned commit.

## Evidence

Read commit `fbd8580b`. Listed the changes against our pin with `git diff --name-status`. Looked at preview sheets of three new groups: `E:\mc-webgpu\scratch\refs\tools\studies-everyday.jpg`, `studies-memory.jpg` and `studies-coupled.jpg`. Ran the port and compile test above; its output is in `ported\` and `check.txt` in the same folder. The ported shaders were **compiled but not drawn**, because the graphics card was in use, so it is unproven that they look the same.

## Following upstream

- Repository: https://github.com/gokayfem/glsl-studies, branch `main`
- Judged: `fbd8580b87b6b29578f3a4a0f9249128a7de64c9`, 2026-12-14. No version releases, only preview bundles.
- Our pin now: `c740fe3fe53a4b3d12ccdbfa1c15ad8a6470ada6`, 2026-12-13

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `<group>/lib/*.glsl`, `<group>/animated/*.glsl` | `vault/glsl-studies/`, not tracked | copied by `bun run setup:optics` |
| `skin/lib/01`, `skin/lib/08` | `packages/real-actor/src/skin.ts`, `actor-fx.ts` | adapted, in the repository |
| others named in `sota-webgl2-ecosystem-catalog.md`, under car paint, thin film and weathering | the files that catalogue names; it does not give the study numbers | adapted, in the repository |

**Keep:** our index leaves out `showcases/`.

**Update:** `git diff --name-status fbd8580b..HEAD -- '*.glsl' ':!showcases'`, change the pin, delete `vault/glsl-studies` until the updater is repaired, run `bun run setup:optics --only glsl-studies`, then `shader port` and `shader check` over the changed files.
