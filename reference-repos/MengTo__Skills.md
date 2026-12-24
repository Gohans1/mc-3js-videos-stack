# MengTo/Skills

**Verdict: already have most, take parts.** The good rendering ideas came in on 13 and 17 December. What is new since then is mostly about games and the author's own videos. Four texts are worth adapting.

## What it is

About 290 skills for AI agents: web design, 3D, games, video editing and the author's own publishing routine.

## Already here

Commits `82fc37f3`, `b58122d1`, `38fb5a73`, `e9dea895`, `19d2d70d` and `6914c7ec`, guarded by the `mengto-*` tests: lens focus, paper burn, fire, god rays, depth snow, rain glass, books, wood, cloth weave, bird and fish motion, grip seating, foot pace, wind on cloth, and checks for flashes, shimmer and banding.

## What we take

| Skill | Reason | Goes to |
| --- | --- | --- |
| `game-development/character-rig` (new, 19 December) | A table from what you see, to the first test, to the repair; and one fixed order for solving a pose: hips, feet, torso, leading hand, second hand, then cloth. A search found no such table for people here | `skill-data/core/references/film.md`, the part on performance |
| `procedural-film/animate-human-and-robot-hands` (missed before) | Pose the object first, then the thumb and an opposing finger. Hand over an object without a jump. Let empty fingers open before they close | same |
| `game-development/video-to-animations` (new, 20 December) | A movement sheet with separate columns for what was seen and what was guessed, and two clocks that tie the reference to the film at each contact | `.claude/skills/analyze-ref-video`, as a movement section |
| `game-development/aaa-realism-persistence` (new, 19 December), one rule | If a flaw survives two similar changes, change the experiment, not the number | `.claude/skills/compare-video/references/qa-workflow.md` |

Write these ideas into our own files. Do not add them as separate skills: each would overlap a skill we already have.

## Looked at and left out

| Skill | Reason |
| --- | --- |
| `video-editing/review-video-scenes` (new) | Approval rules for one person's channel. `compare-video` covers the general part |
| `3d/simulate-character-cloth` | A good recipe, but tied to one armoured character and to physics that steps forward. `actor-fx.ts` already bakes wind on clothes |
| `procedural-film/light-photorealistic-threejs-sets` | `skill-data/lighting` goes further |
| `procedural-film/block-first-person-camera-motion` | One small curve; camera moves are in `film-stage` and `camera-lab` |
| `3d/stage-3d-portraits` | Lids, focus and portraits are already in `real-actor` |
| `procedural-film/direct-procedural-short-films`, `design-motion-for-shot-transitions` | Overlap `cinetic` |
| `game-vfx`, `game-bosses`, `procedural-dungeons` (new) | Games |
| `create-project-history`, `plan-youtube-tutorial` (new) | The author's own routine |
| Web design, publishing, HeyGen, RunPod and similar | Not films, or paid services |
| Ice and crystal ray tracer (`tide-crystal.mjs`, `frost-energy.mjs`), put off in the first import | Still doubtful, see the survey |

The other skills were judged from their names and descriptions only.

## Weight

A few hundred lines of text. No dependency, nothing in a film. The clone is 352 MB.

## Fit

MIT; the notice is needed if text is copied. Active: 13,900 stars, last change 21 December.

## Evidence

Read commit `e822e1e0`: the list of all skills, the commits since our import, and the main texts named above. Most linked reference files were not read. No script was run.

## Following upstream

- Repository: https://github.com/MengTo/Skills, branch `main`
- Judged: `e822e1e038c94172ed35ecf986c81249795bb7a8`, 2026-12-21, no version release. I found no record of the exact commit used for the first imports.

| Upstream path | Our path | Kind |
| --- | --- | --- |
| skills behind the `mengto-*` tests | `packages/film-stage`, `film-props`, `real-actor`, `live-studio` | adapted, in the repository |
| `agent-skills/game-development/character-rig` | `skill-data/core/references/film.md` | idea only, proposed |
| `agent-skills/procedural-film/animate-human-and-robot-hands` | `skill-data/core/references/film.md` | idea only, proposed |
| `agent-skills/game-development/video-to-animations` | `.claude/skills/analyze-ref-video/SKILL.md` | idea only, proposed |
| `agent-skills/game-development/aaa-realism-persistence` | `.claude/skills/compare-video/references/qa-workflow.md` | idea only, proposed |

**Update:** `git log --oneline e822e1e0..HEAD -- agent-skills`, then read new folders under `3d`, `procedural-film` and `game-development`. The `mengto-*` tests prove that the code parts still work.
