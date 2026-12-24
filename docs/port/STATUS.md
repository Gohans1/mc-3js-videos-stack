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
| issue-writer | preparation done, branch t3/blood-windows-port-prep: index, guide, 21 drafts | round 1 running (two seats) | - |
| shader-skill | running | - | - |
| films-survey | stopped: almost all Minecraft. Branch t3/survey-film-port-needs kept, not merged | - | - |

## Waiting on wave 0

- Needs gpu-core and golden: film-stage (materials, nature, water / lights, shadows, sky, volumetrics / transitions, titles, grade), film-props, film-worlds, real-actor, camera-lab, templates/real-film, blood-studio viewer.
- Needs blood-core: scripts (find, search, semantic, evals / real-asset, real-cast / sound, voice, media / review / setup, vault, ci, lint), film-physics + film-kit, clip-catalog, script-desk, blood-studio tools and perf.
- Needs live-studio-spec and blood-core: Live Studio render pipeline, server and CLI, full UI, lite UI, checks.
- Last: skills and docs, third-party, airport-world, sync with origin/master, `AGENTS.md` proposals.

## Scope change 2026-12-25: no Minecraft

The owner dropped Minecraft; see the charter. 61 of the 68 surveyed film entries import a Minecraft package, so films-survey was stopped. The only live realistic film is `airport-world`, which another session is still building: port it and `film-worlds` after that branch settles. `goats` is realistic but abandoned. The owner also dropped Jeff's film project: nothing from `jeff/main` or its films is ported or merged. Its branch and files stay untouched.

## Open points

- Does the owner want the Minecraft code deleted from this branch at the end? Until answered it stays untouched.
- About 60 local films in the owner's `donkey-film` checkout are untracked and built on an older package layout.
- The owner is asleep from 2026-12-25 and asked for work to continue without rushing. Public review links (scpclasses, ptsx, scp2086, studio on 4377) stay up until the owner says who still uses them.
- Backup made 2026-12-25 in `E:\mc-webgpu\films-legacy`: `source` is a local-only git repository with the text source of all 63 film folders, airport-world, and the uncommitted packages, scripts and templates of the film checkout. `unpushed-branches.bundle` holds donkey-film and airport-world. Assets, renders and media are not in it. scp4885, scp3199, fourhours and airport-world were still changing: copy again later.
- `films-legacy/lion_edit` also holds the scripts and text of lion_edit's projects, scripts and pipelines (that folder is not in git). Voice takes, sound and video are not copied; files named like secrets were left out.
