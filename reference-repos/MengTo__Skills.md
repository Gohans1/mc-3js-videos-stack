# MengTo/Skills

**Verdict: already have most, take parts.** The good rendering ideas came in on 13 and 17 December. Still worth taking: lessons on judging, hands, rooms, fire and lightning, and code that grows frost.

## What it is

310 skills for AI agents in 12 groups: web design, 3D, games, video editing and the author's own publishing routine.

**Every skill's verdict is in [the skill table](../docs/port/refs/refs-tools-mengto.md).**

## Already here

Commits `82fc37f3`, `b58122d1`, `38fb5a73`, `e9dea895`, `19d2d70d` and `6914c7ec`, guarded by the `mengto-*` tests: lens focus, paper burn, fire, god rays, depth snow, rain glass, books, wood, cloth weave, bird and fish motion, grip seating, foot pace, wind on cloth, and checks for flashes, shimmer and banding.

## What we take

Paths are under `agent-skills/`.

| Skill | Gives | Goes to |
| --- | --- | --- |
| `mac-development/3d-realism-with-dream-loop`, `3d/3d-wood-lighting-scorecard`, `game-development/aaa-realism-persistence`, `workflow/workflow-score-to-target` | How to judge: two judges who know nothing, one change per round, go back if worse, and change the experiment when a flaw survives twice | `.claude/skills/compare-video/references/qa-workflow.md` |
| `3d/3d-kasumidera-ultra-realism`, `game-development/build-ultra-realistic-game-interiors`, `video-editing/review-video-scenes` | What to change first when a scene looks false; the walk test for rooms; keeping facts, taste and open questions apart | `skill-data/core/references/review.md` |
| `game-development/character-rig`, `procedural-film/animate-human-and-robot-hands` | From what you see to the test to the repair; one order for solving a pose; hands that hold and hand over | `skill-data/core/references/film.md` |
| `game-development/video-to-animations` | A movement sheet that keeps seen and guessed apart | `.claude/skills/analyze-ref-video/SKILL.md` |
| `game-development/build-japanese-driving-towns` | How a shop front gets depth and how early a road sign stands | `createStreetFrontage` |
| `game-combat/ice-frost-skill-vfx/assets/frost-growth.mjs` | Frost that grows on a surface. We have none | `packages/film-stage/src/surfaces.ts` |
| `game-combat/fire-smoke-skill-vfx`, `lightning-energy-skill-vfx` | Faults to look for in our fire and lightning | `packages/film-stage/src/volumetric-fx.ts`, `day-night.ts` |

One line each, into the file named:

| Skill | Goes to |
| --- | --- |
| `procedural-film/direct-procedural-short-films`, `procedural-film/light-photorealistic-threejs-sets`, `game-development/build-retrofuturistic-3d-worlds`, `game-development/game-vfx`, `game-development/site-3d-game-structures` | `skill-data/core/references/film.md` |
| `procedural-film/block-first-person-camera-motion`, `procedural-film/design-motion-for-shot-transitions` | `skill-data/core/references/camera.md` |
| `game-combat/game-dev-combat-skill-polish` | `qa-workflow.md` |
| `game-combat/game-dev-combat-animation`: how far joints go | `auditArmAnatomy` in `packages/real-actor/src/ik.ts` |
| `web-design/threejs-weather` | `createStormLightning` in `packages/film-stage/src/day-night.ts` |
| `video-editing/making-of-film` | `.claude/skills/rewrite-script/SKILL.md` |
 Write the ideas into our own files. Do not add them as separate skills: each would overlap a skill we already have.

**Water** (`agent-skills/3d/3d-ultra-realistic-water`, `agent-skills/3d/3d-harbour-water`, `agent-skills/game-combat/water-crystal-skill-vfx`, at the commit below) is judged in the survey refs-water-sky, `docs/port/refs/refs-water-sky.md`. The creek's likely target is `createRiverWater` in `packages/film-stage/src/nature.ts`.

## What we leave out

Page design, game rules, publishing, tools for the Codex program, paid services for models and avatars, and the author's own routines. The ice and crystal ray tracer (`frost-energy.mjs`, `tide-crystal.mjs`) stays doubtful: few films need ice.

## Weight

A few pages of text and one frost function (213 lines upstream). No dependency. The source is 229 MB.

## Fit

MIT; the notice is needed where code or text is copied, so for the frost code. Frost fits our time rule, because each branch has an arrival time. The combat code is GLSL for three.js r170 and would be rewritten in TSL. Active: 13,900 stars, last change 21 December.

## Evidence

Read commit `e822e1e0`: the main text of all 140 skills in the groups 3D, procedural film, game development, game combat, media and video editing; the descriptions of the other 170; and the commits since our import. A script checked that the table misses none of the 140. Not every linked reference file was read. No upstream script was run.

## Following upstream

- Repository: https://github.com/MengTo/Skills, branch `main`
- Judged: `e822e1e038c94172ed35ecf986c81249795bb7a8`, 2026-12-21, no version release. I found no record of the exact commit used for the first imports.

| Upstream path | Our path | Kind |
| --- | --- | --- |
| skills behind the `mengto-*` tests | `packages/film-stage`, `film-props`, `real-actor`, `live-studio` | adapted, in the repository |
| `agent-skills/game-combat/ice-frost-skill-vfx/assets/frost-growth.mjs` | `packages/film-stage/src/surfaces.ts` | to be adapted, proposed |
| the skills under "What we take" that go to `film.md`, `review.md`, `camera.md`, `qa-workflow.md`, `analyze-ref-video` and `rewrite-script` | the files named there | idea only, in the repository |
| `video-editing/long-video-to-short` | none: it is about Whisper, and `voice:align` uses another model whose errors are measured in `voice.md` | judged |
| the other skills under "What we take" | the files named there | idea only, proposed |

**Keep:** our own words and names; frost read from arrival times.

**Update:** `git diff --stat e822e1e0..HEAD -- agent-skills/3d agent-skills/procedural-film agent-skills/game-development agent-skills/game-combat agent-skills/video-editing agent-skills/mac-development/3d-realism-with-dream-loop agent-skills/workflow/workflow-score-to-target`, then read what is new. The `mengto-*` tests prove that the code parts still work.
