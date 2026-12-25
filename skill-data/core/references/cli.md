# Write or change a CLI

Commands help an AI discover capabilities, locate results and verify its work. Reuse an existing command when it fits; custom tools and film code remain valid ways to create.

## Information for an AI

| Surface                       | Content                                                                                                                                                                       |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| help                          | Commands grouped by job, one line each; working directory and separate CLIs                                                                                                   |
| help --json                   | Brief inventory from the same catalog Studio uses, plus this folder's custom scripts                                                                                          |
| help <id> --json              | Full catalog definition for one command; executable --help remains authoritative                                                                                              |
| skills get core               | Short workflow, clocks, costs and routes to focused topics                                                                                                                    |
| skills get core --ref <topic> | When to use the workflow, selected steps, outputs, verification and recovery                                                                                                  |
| <command> --help              | Current syntax, runnable examples, written files, output, costs and follow-ups                                                                                                |
| film commands / describe <id> | Live-enabled list and param schemas for all film timeline, sequence, voice/script, audio, text, openfilm, adjust/LUTs, project/export, perf/jobs, recover, and scopes actions |
| skills path <name>            | Absolute guide/skill directory; open SKILL.md and resolve its references there                                                                                                |

Load details on demand, following agent-browser skills get core. Keep discovery stubs thin and avoid copying complete flag lists into workflow guides.

| Native backend        | How to use it                                                                                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Verify a film         | Run bun run skills get core --ref review to choose a check. framecheck --json returns measurements, and sheet frames reports decoded timestamps.                             |
| Unified QC check      | Run bun run qc FILE --json to inspect video specs, audio loudness/sync, camera motion, and text readability. Run bun run qc --help for box, compare, and motion subcommands. |
| Discover FFmpeg tools | Use media ffmpeg list --json for the tool list, schema <tool> for its native arguments, and contract -- --static for the full contract.                                      |
| Pass native arguments | The catalog forwards options only through fields marked as passthrough. Other positionals reject hidden flags. Arguments go directly to the process without a shell.         |
| Update the backend    | Keep LICENSE, upstream.json, and the source hash. Update the upstream pin without editing vendor files, then rerun tests and check representative media.                     |

In at --json, scene is the picture source second, cam.time is the sampled camera second, and cam.clock names the active clock. cam.evaluation marks static estimates from saved data, with fov and mm set to null when Dolly Zoom lacks anchor coordinates.

## Contract

| Part                    | Requirement                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Help before work        | Bun entry points use cliArgs from packages/live-studio/src/cli.mjs; -h, --help or a leading help prints usage and exits 0                                    |
| Input                   | Validate positionals, flags, values and combinations before writes or service requests; usage errors exit 2 with a correction                                |
| Numbers and time        | Reuse numberArg and secondArg; convert heard seconds to the destination timeline's clock                                                                     |
| JSON input              | Use jsonFile; identify the broken file and how to check it                                                                                                   |
| JSON output             | Support --json where structured results help; stdout contains one JSON value, diagnostics go to stderr                                                       |
| Results                 | Name findings, times, files/rows or artifact paths; add next: only for useful follow-ups                                                                     |
| Missing data            | Name the command or action that supplies it                                                                                                                  |
| Language                | Write CLI help, diagnostics, and guides in plain English. Preserve user text and provider data                                                               |
| Costs                   | Help states credits, downloads and long work; voice generation and assets:semantic build preview until --yes; voice --dry-run always previews                |
| Small external searches | Ordinary find may query OpenFilm; --offline uses its cache. find --jev uses paid quota without --yes; do not extend these exceptions to unrelated operations |
| Long work               | Set a timeout and checkpoint completed results when resuming is possible                                                                                     |
| Exit codes              | 0 completed, 1 job/data failure, 2 usage/preconditions; report completed work after partial failure                                                          |

Python uses its existing parser for the same guarantees. Test root and film invocation; wrong-place.mjs directs callers to the correct folder.

## Update the existing surfaces

| Location                                | Content                                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Command HELP                            | Full syntax, examples, outputs and cost; authoritative flags                                      |
| package.json                            | Root, template and affected film scripts; redirect stubs for commands belonging elsewhere         |
| packages/live-studio/help.mjs           | Job grouping and one-line descriptions for package scripts                                        |
| packages/live-studio/src/cli-catalog.ts | Shared CLI/Studio inventory: invocation, fields, directory, effects, cost and actual help support |
| skill-data/core                         | Only affected workflow/reference sections; route any new reference from SKILL.md                  |
| .claude/skills/mc-films/SKILL.md        | Discovery stub pointing to skills get core                                                        |

Keep AI-facing CLI guidance in concise English and match each file's structure. Compatibility wrappers such as openfilm, pick.py and the catalog shell scripts forward to canonical implementations; prefer find for 2D/3D discovery and asset (pick/unpick/use/edit) for pack cherry-picking, 3D prop copy and timeline placement.

## Verify

| Step              | Command or action                                                                                                                                                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Behavior change   | Reproduce with a meaningful failing test, make the smallest fix, then observe it pass; follow test-driven-development                                                                                                                                        |
| Direct invocation | Exercise valid and invalid input in an isolated test film; do not spend credits to test a parser                                                                                                                                                             |
| Formatting        | No formatter (bun fmt was removed: it rewrote hundreds of untouched files); match the file's existing style by hand                                                                                                                                          |
| Repo checks       | bun run ci runs lint, typecheck and the full parallel test suite together; Studio build tests are included. Prepared vault assets and local test tools remain required                                                                                       |
| Comment ratchet   | Prose comments are banned across JS/TS, Python and CSS under scripts/lint/comment-ratchet.json (enforced by bun run lint); use bun run comments list/strip/ratchet, bun run skills path delete-comment, and docs/adr for lasting decisions                   |
| Test workers      | bun run test:parallel uses two isolated workers; bun run test runs serially with per-file isolation. Native Bun test flags remain available                                                                                                                  |
| Timing history    | bun run test:parallel --timings <history.json> --update-timings records per-file durations; keep machine-generated timing files outside tracked source                                                                                                       |
| Balanced shards   | Give every shard the same frozen history inputs, --shard <index>/<count>, and its own first --timings <next-shard.json> output followed by --timings <history.json> --update-timings. Never read another shard's current output while scheduling             |
| Changed tests     | --changed=<base> follows imports; it misses Python subprocesses, data files and configuration. Run the full suite before merging                                                                                                                             |
| React diagnostics | bun run doctor scans Studio locally, advisory with a 120-second budget and no telemetry or supply-chain requests. Confirm diagnostics in source/runtime before edits; --json exposes project complete/skippedChecks, --blocking error enables a failure gate |
| Requested review  | Independent reviewers verify results; resolve Critical and Required findings                                                                                                                                                                                 |

blood/cmd/skills/skills_tests.blood checks how `bun run skills` finds guides and references. It cannot prove every example or workflow; compare the implementation and run the relevant command.

## Command guard hook (`.claude/hooks/cli-guard.ts`)

PreToolUse blocks guided film commands (`find`, `gap`, `at`, `check`, `render`, `framecheck`, `qc`, `notes`, `note`, `sheet`, `pace`, `deliver`, `mix`, `listen`, `sfx:get`, `voice:gen|align|lips|assemble|cues` and their underlying script paths) whenever stdout/stderr is redirected (`>`, `>>`, `2>`, etc.), captured in `$var = ...` / `$(...)` / backticks, or piped to anything other than a single `tee` / `Tee-Object` stage. When rejected, nothing in the shell line runs; pass `--json` or `--help`/`-h`/`help` to bypass the guard, or narrow output using the command's own flags (`-n`, `--kind`, `--at`, `--check`, `--quiet`, `--no-warn`).

## Preserve Studio edits

For toon faces, find a preset, ramp or manga mark with `bun run find <words> --kind face`. Inspect the exact ID and PNG with `bun run find --show face/angry`. In a film with the face key file, use `bun run collab read face` before writing edits.

Use `bun run find <words> --kind particle` for vanilla spawns and timed particle events. `bun run find --show particle/flame,particle/event/campfire` prints their scene calls, required imports and the load and draw steps. Use `bun run find snow --kind biome` for vanilla climates and `bun run find --show biome/snowy_plains` for sky, weather and tint inputs from the local vault.

Use `bun run find "iron ingot" --kind recipe/smelting` for local vanilla recipes. `bun run find --show recipe/wooden_pickaxe` prints the ingredients, arrangement, output count and a scene call. Recipe results are opt-in.

Studio protects human-edited fields against unacknowledged direct file writes; arrays without stable IDs are protected as a whole, and withheld input is retained in .studio/collaboration/notices.jsonl.
A Studio audio draft or audio save is scoped to the audio file. Continue writing camera, shots, and other picture files as needed. Read and merge `sound` when your task changes audio.
Use bun run collab read cam (or a package.json keyFiles edit name such as cast, placed, or steve; add --film films/<name> outside a film folder, --full to include raw incoming notice snapshots, --offline to bypass running Studio via file locks, or bun run --silent collab read cam when piping JSON stdout), then bun run collab write cam <file|-> [--quiet] [--dry-run] [--diff] with base and data, or the read output itself with its data edited (pass - to read JSON from stdin), for intentional changes.
For atomic multi-file updates (such as shifting a cut across cam and shots together), pass {"writes":{"cam":{"base":"...","data":...},"shots":{"base":"...","data":...}}} to bun run collab write-many <file|-> [--quiet] [--dry-run] [--diff] (uses /api/together when Studio is live or transactional locked writes offline). Use bun run collab status for bridge health and humanDraftActive flags, and bun run collab events [list|clear] [--since N] for the deduplicated event journal.
For ergonomic timeline operations, use bun run film <domain> <action> across `cam`, `shots`, `timing`, `edit` (`copy`/`paste`/`pasteInsert`/`find`/`removeAttributes`/`rippleDeleteHead`/`removeUnused`/`label`), `clip`, `timeline`, `trim`, `sequence`, `audio`, `voice`, `script`, `text` (`charStyle`/`preset.*`/`audit`/`upgradeToOverlay`), `lights`, `adjust` (`match`/`exportCube`/`lut.*`), `openfilm`, `keys`, `markers`, `presets`, `project`, `metadata`, `colors`, `perf`, `jobs`, and `export` (or `bun run film exec <id>` / `bun run film run <script.jsonl|-> --atomic --dry-run --diff --expected-revision <sha256> --no-wait`) with deterministic exit codes (0 ok, 1 op/data/offline/CAS error, 2 usage), `bun run film inspect revision` for CAS digests, `bun run film recover [list|snapshot|restore <id>|undo|prune]` for `.studio/recovery/` snapshots (auto-captured before writes), and `bun run film scopes [read|consistency] <image|video> --json` (works standalone outside a film dir).
