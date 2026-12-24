# Port status

The orchestrator updates this after every change. Child threads branch from `webgpu-blood` and are merged after review.

Limits: 15 agents at once, all Opus 5.6 medium. RAM is the real limit; started at 6 with 3.8 GB free. Start nothing new below 3 GB free.

Review: two separate reviewers per category, three for blood-studio. Each seat loops, with a fresh reviewer every round, until a round reports two blockers or fewer.

## Wave 0, started 2026-12-25

| Category | Worker | Review | Merged |
| --- | --- | --- | --- |
| golden | running | - | - |
| gpu-core | running | - | - |
| blood-core | running | - | - |
| blood-studio | running | needs 3 reviewers, one as an ordinary user | - |
| live-studio-spec | running | - | - |
| issue-writer | preparation done, branch t3/blood-windows-port-prep: index, guide, 21 drafts | round 1 waits for free RAM (two seats) | - |
| shader-skill | running | - | - |
| films-survey | done, branch t3/survey-film-port-needs | seat A round 1: 3 blockers (film statuses, stock postprocessing effects, lion_edit scripts); seat B round 1: 8 blockers (mc-actor feature gaps, changed camera and walk curves, cartoon kit in 21 films, render jitter, legacy stages, GPU lock, film destination, sound and tools); worker fixing, then fresh reviewers for both seats | - |

## Waiting on wave 0

- Needs gpu-core and golden: film-stage (materials, nature, water / lights, shadows, sky, volumetrics / transitions, titles, grade), film-props, film-worlds, real-actor, mc-actor + mc-assets + film-kit-demo, camera-lab, templates, blood-studio viewer.
- Needs blood-core: scripts (find, search, semantic, evals / real-asset, real-cast / sound, voice, media / review / setup, vault, ci, lint), film-physics + film-kit, clip-catalog, script-desk, blood-studio tools and perf.
- Needs live-studio-spec and blood-core: Live Studio render pipeline, server and CLI, full UI, lite UI, checks.
- Last: skills and docs, third-party, films, sync with origin/master, `AGENTS.md` proposals.

## Decisions for the films category

- `mc-actor` regains the features films use (feet `ground`, performance `fly`/`phase`/`cruise`/`clipTime`, player `jointsNow`/`armReach`) before any film is ported.
- Shared functions keep master's curves. A film whose motion depended on an old curve passes it in or owns it. Camera, pose and feet are compared as numbers before pixels.
- One shared cartoon face module covers all six vendored variants. Finished faces do not change.
- Ported film source lives in `films/`, tracked by its own local-only git repository. Assets are copied to `E:\mc-webgpu\films-assets` and linked. Only the owner deletes legacy copies.

## Open points

- `jeff/main` has one commit not in `origin/master` (f927e2e7, cartoon face kit and the Alex film).
- About 60 local films in the owner's `donkey-film` checkout are untracked and built on an older package layout.
- The owner is asleep from 2026-12-25 and asked for work to continue without rushing. Public review links (scpclasses, ptsx, scp2086, studio on 4377) stay up until the owner says who still uses them.
- Backup made 2026-12-25 in `E:\mc-webgpu\films-legacy`: `source` is a local-only git repository with the text source of all 63 film folders, airport-world, and the uncommitted packages, scripts and templates of the film checkout. `unpushed-branches.bundle` holds donkey-film and airport-world. Assets, renders and media are not in it. scp4885, scp3199, fourhours and airport-world were still changing: copy again later.
- `films-legacy/lion_edit` also holds the scripts and text of lion_edit's projects, scripts and pipelines (that folder is not in git). Voice takes, sound and video are not copied; files named like secrets were left out.
