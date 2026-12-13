---
name: core
description: Discover mc-films commands, build and verify films, understand the three clocks and costs, and load focused workflow references. Read before using the repo CLI.
---

# mc-films

The CLI and live studio are starting tools for creating, previewing and receiving feedback. Write custom Three.js code, tools or checks whenever useful; keep `draw(t)` able to reproduce any time independently.

## The core loop

Run repo commands at the root and film commands in `films/<name>`:

```bash
bun run studio:lite --detach        # 1. lightweight MP4 review + notes (--status / --stop; full 3D: studio --detach)
bun run find <words>                # 2. discover sounds, faces (--kind face), 2D/3D (real-film Mixamo: real-asset shelf <words> --type motion)
bun run check                       # 3. validate timelines/assets after any JSON edit
bun run render stills --at 12,30      # 4. render stills and inspect the printed images
bun run render clip                 # 5. draft video; then bun run mix renders/draft_video.mp4
bun run notes                       # 6. read creator notes; claim a repair before editing
```

## Load more when you need it

Load one topic on demand with `bun run skills get core --ref <topic>` (repeat `--ref` for more, or `--full` for everything at once):

| Core reference                | When needed                                                    |
| ----------------------------- | -------------------------------------------------------------- |
| references/film.md            | New films, file maps, vault and isolated test films            |
| references/contract.md        | Scene hooks, effects, custom HTML, open schemas and extensions |
| references/review.md          | Picture/text/pacing checks, frame order, reference videos and remakes |
| references/render.md          | Rendering, cache, output configuration and encode checks       |
| references/sound.md           | Sound selection, mixing, levels and earshot                    |
| references/voice.md           | Takes, generation, alignment, lip sync and assembly            |
| references/voice-providers.md | Provider setup, capabilities, and verification status          |
| references/notes.md           | Feedback, note states and lessons                              |
| references/cli.md             | CLI changes and keeping discovery, help and guides aligned     |

Other repo guides (load with `bun run skills get <name>`):

- `bun run skills get lighting` (`--full` or `--ref dp-cinematography|cg-pbr-physics|recipes|threejs-webgl2-traps|qc-and-debugging`) — Photoreal CG & DP lighting workflow, presets, camera-relative upstage rig, Zone/Kelvin tables, WebGL2 sampler rules, and lighting QC gates.

Separate repo skills and docs (open directly; `skills get` does not serve them):

- `bun run skills path earshot`, `bun run skills path real-sound` or `bun run skills path delete-comment` — open `SKILL.md` in the returned directory.
- `.claude/skills/gohans-3js-videos-skills/SKILL.md` — creator taste and filmmaking rules.
- `INSTALL.md` — machine setup, vault, tools and licenses; `docs/research/media-tools.md` — media tool research and verification notes.

## Find the right information

| Need                                                     | Read                                                                          |
| -------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Full film package exports, acting modules, props, shaders, physics & skills | CAPABILITIES.md at the repo root (from a film: ../../CAPABILITIES.md) |
| Commands grouped by job; a film also prints its file map | bun run help                                                                  |
| Where a command runs                                     | bun run help <command>                                                        |
| All catalog IDs, including direct maintenance tools      | bun run help --json; bun run help direct for a text list                      |
| One command's arguments, flags, effects and cost         | bun run help <id> --json; its executable's --help is authoritative            |
| Current syntax and runnable examples                     | bun run <command> --help; direct tools: bun run help <id>                     |
| Structured guide discovery or content                    | Add --json to skills list, get or path; success output is a single JSON value |

Maintained repo entry points print help before work with `-h`, `--help` or a leading `help`; package scripts and separate CLIs follow their own help conventions.

## Choose steps for the current task

Use the steps that serve the current scene or change. Measurements and presets support creative choices; they do not dictate pacing, pictures or sound.

| Task                            | Command or file                                                                                                                                                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Find assets and presets         | bun run find <words> searches sounds, MC mocap, toon faces and 2D presets (+ OpenFilm); real-film Mixamo mocap (1,632 clips) lives under bun run real-asset shelf <words> --type motion [--look]. Use --kind face for actor expressions or --kind object for 3D. --json and --offline are available. |
| Add textures or custom images   | Real surfaces (walls, floors, roads, wood, fabrics, decals): bun run real-asset shelf\|search\|get <words> --type texture + loadSurface. Custom facades, posters, logos, skylines, reference photos or bespoke textures not on free libraries: generate via agy CLI (image-generator) into assets/public/textures/agy/ + SOURCES.json (never codex CLI). Sharp close-up text, docs or signs: CanvasTexture. See --ref film |
| Keep an edit direction          | Film → Versions, or bun run history --film films/<name> --help                                                                                                                                                                                                            |
| Discover, pick and place assets | bun run find --kind transition\|object; --show <id> inspects recipes/properties/clips; preview 3D picks/blocks/items beside a 1.875m Steve scale figure with bun run asset preview; place, pick/unpick or copy Global props with bun run asset --help; see --ref contract |
| Build a custom scene, props or effect | src/scene.ts, film-props/*, film-stage/{set-kit,canvas,vehicle-rig,orbit,eyelids,shaders,annotations}, real-actor/{ik,wardrobe,expressions,clips}, film-physics/analytical; see CAPABILITIES.md and --ref contract |
| Check the film's code           | bun run typecheck inside the film checks its src, lab and tools against the package types (films made before 2026-12-10: copy tsconfig.json from templates/real-film) |
| See what a local model holds    | bun run real-asset parts <file.glb\|.gltf\|.fbx>: part names as three.js gives them, sizes in metres, materials, bones, clips (motion/ual1 lists its 46 clips) |
| Edit data                       | Timeline files named by the film's package.json; run bun run check after editing                                                                                                                                                                                          |
| Lock picture and sound to words | bun run beats --help: rows in cam, shots, lights, audio and text name a script word ("cue" + "dt") and follow it; estimate times before a voice exists, bun run beats voice <words.json> re-snaps the whole film when the voice lands or is re-cut; scene code reads the same times with cue() from src/beats.ts |
| Edit timelines via CLI          | bun run film commands / describe <id>; bun run film <cam\|shots\|timing\|edit\|clip\|timeline\|trim\|sequence\|audio\|voice\|script\|text\|lights\|adjust\|openfilm\|keys\|markers\|presets\|project\|metadata\|colors\|perf\|jobs\|export> <action> ... (incl. edit.{copy,paste,find}, text.{charStyle,audit}, adjust.{match,exportCube,lut}, audio.{peak,gain,essential.*}); --expected-revision guards CAS writes; batch JSONL via bun run film run <file\|-> --atomic --dry-run --diff; undo via bun run film recover undo |
| Inspect one heard second        | bun run at 35.6; bun run render stills --at 35.6; open the printed image                                                                                                                                                                                                    |
| Inspect motion                  | bun run render clip --span 40,44; open the video                                                                                                                                                                                                                            |
| Inspect multiple frames         | bun run sheet                                                                                                                                                                                                                                                             |
| Detect reference cuts/fades     | bun run scenes clip.mp4; optional CPU, JSON/CSV/images in source-file seconds                                                                                                                                                                                             |
| Read text in reference frames   | bun run media ocr clip.mp4 --at 5,10; text boxes, scores, frames and source timestamps                                                                                                                                                                                    |
| Local media tools               | bun run media --help / media list / media doctor — local audio stems/beats/locate/VAD/denoise, OCR/vision/tracking, camera motion (matchmove), OTIO, QC and FFmpeg; see --ref sound and --ref review                                                                                                 |
| Discover media and NLE tools    | Run bun run media ffmpeg list, then schema cut for the native parser. Pass native arguments after --. Use bun run media qc --contract to find optional checks.                                                                                                            |
| Choose a review check           | Run bun run skills get core --ref review to choose evidence for picture, sound, pacing, dialogue, or motion.                                                                                                                                                              |
| Inspect a render                | Run bun run framecheck --json to save visual findings and evidence. Use bun run sheet FILE frames TIMES to extract frames at specific timestamps. bun run sweep ranks a whole draft against the reference: pops, stutters, blur, light, cuts. bun run film scopes [read\|consistency] FILE --json measures waveform/parade/histogram/vectorscope, tonal/clipping zones, and multi-frame consistency (standalone outside a film dir too). |
| Check arbitrary seeking         | bun run render stills --check order; optional sampled comparison of two capture orders                                                                                                                                                                                      |
| Check scene motion               | bun run render stills --check pops checks the whole film and writes renders/pops.json; pops:20,45 checks a range (misses .visible pop-ins and 3+ frame snaps; pair with framecheck). Prefer targeted 30 fps --check touch:<part>,20,45 for thick solid contacts over slow 10 fps whole-film --check touch. See --ref review. |
| Study a reference video          | bun run reference add <video> puts it in references/ (H.264 copy when needed); timecode, sidebyside and frames make review media; inspect reads frames and captions; study estimates cuts, whips and hits; compare <ref> <draft> measures timing and, after media setup camera, per-shot look; solve <shot.json> matchmoves a shot's camera. See --ref review. |
| Select, place and edit sound    | bun run skills get core --ref sound; read relevant Core Sound Kit picks and decisions, then use find, asset and earshot to source, place and audition sound |
| Attach sound to the draft       | bun run mix renders/draft_video.mp4; creates renders/draft.mp4                                                                                                                                                                                                            |
| Measure audio levels            | bun run listen; level measurements cannot identify a sound or decide whether it fits                                                                                                                                                                                      |
| Hear and evaluate sound         | earshot is a separate CLI; see --ref sound                                                                                                                                                                                                                                |
| Receive feedback                | bun run studio --detach (background; --status / --stop); or bun run studio:lite --detach for lightweight desktop & mobile MP4 review; read bun run notes                                   |

## The three clocks

| Clock                                  | Used by                                                                                                                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Film seconds, after Speed and Freeze   | notes, at, render --at and --check, pace, listen, voice:cues, and asset. Sheet and framecheck use file seconds for external footage. Read the result clock before passing a timestamp to at. |
| Scene seconds, before Speed and Freeze | cam.json, key files, audio.json, text.json, adjust.json                                                                                                                        |
| Narration seconds, before voice.warp   | t in shots.json and beats in edit.json                                                                                                                                         |

bun run at <heard-second> converts clocks and names the active files and rows. Time accepts 65, 1:05 or 01:05.250; shots count from 0.

## Answer feedback and deliver

| Task                             | Action                                                                                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Read and locate a note           | bun run notes; bun run notes 3; bun run at '#3'                                                                                                                                      |
| Wait for the next notes          | After handing over a draft, run bun run notes --wait 30 in the background: it ends when the creator writes a note or reopens one, so they never have to type "note" |
| Start a repair                  | bun run note claim 3 before editing. Use bun run notes --state fixing to see active work, or bun run note release 3 to return the note to the queue. |
| Report a verified fix            | Capture proof, then run bun run note done 3 --rating 9 --after <imgPath> [--cam ... --t ...]. For a non-visual fix, use --no-after "<reason>". |
| Ask about a note                 | bun run note ask 3 "your question"                                                                                                                                                   |
| Keep a requested lesson          | bun run skills get core --ref notes                                                                                                                                                  |
| Produce the final when requested | bun run render final encodes the upload picture. Add --check-pops to scan for pops and foot slides before encoding. Run bun run mix renders/final_video.mp4, then bun run deliver. Review its audio findings against the encoded final and intended sound cues. End the report with the upload credits (bun run real-asset credits --used) and three title options. |

Never edit notes/notes.jsonl by hand. The final is renders/final.mp4; passing technical checks does not replace viewing/listening or mean it was uploaded.

## Costs and side effects

| Operation                                          | Check                                                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| voice:gen --yes, any TTS/voice generation          | Only after the creator explicitly allows voice for this film; spends credits; omit --yes to preview, regenerate only the takes being changed |
| find <words>                                       | May send query text to OpenFilm; --offline avoids network and failures keep keyword matches |
| assets:semantic build --yes, find --semantic --yes | Sends media/query to Gemini or explicitly OpenRouter; plan and cached queries stay offline  |
| find --jev                                         | External requests use quota or money; start with offline words when appropriate             |
| render final, deliver --youtube                    | Can take time; read --help and bound the interval being inspected                           |
| Testing commands that write                        | Use an isolated test film; see --ref film                                                   |
| Failed commands                                    | Read the error and inspect completed output; a nonzero exit does not prove nothing changed  |

Exit 0 means the command completed; 1 usually indicates a job/data failure, and 2 a usage/precondition error. A next: line suggests a useful follow-up, not a mandatory step.

## Missing capability or failure

| Situation                                 | Continue with                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------- |
| Narration gain seems to do nothing        | When the narration is an sfx row (audio.json "narration"), set that row's gain; voiceGain only moves full_voice.wav (bun run check warns) |
| CLI lacks a capability                    | Use suitable code/tools, then bun run gap "<need>" --did "<outcome>" --cmd <command>   |
| Still blocked                             | Record --did "stopped: <why>"; never invent a successful workaround                    |
| Reading bun run gap                       | Historical reports may already be resolved; check current code before adding a command |
| Need a schema or hook                     | bun run skills get core --ref contract; packages/live-studio/src/contract.ts           |
| STALE                                     | Inputs are newer than the video; rerender the video being inspected                    |
| Vault audio changed but listen uses cache | bun run listen --fresh                                                                 |
| Wrong directory                           | Move to the root or films/<name> as the error says                                     |
| earshot unavailable                       | earshot doctor; read INSTALL.md                                                        |
| A hook rejects the command                | Never pipe or redirect a film command (render, check, sheet, new-film, mix...): nothing in the line runs. Run it whole; narrow output with its own flags or --json |
| Editing a file                            | The Edit tool, not sed -i or a python replace: a pattern that matches nothing changes nothing and says nothing |
| A long Python job                         | python -u and write results as it goes, with a deadline; a timeout loses whatever was not written |
| A one-off TypeScript probe                | Write it in the film's lab/ or tools/ and run it with bun: three, @gltf-transform and the packages resolve there and bun run typecheck covers it. A file in the scratchpad or scripts/ cannot import them |
| A one-off Python script                   | uv run --no-project --with numpy python -I script.py states its packages; another tool's venv (earshot's) is its own |
| Shortlisting pack assets                  | bun run asset pick <ids> --no-build as each is chosen, unpick the rejects, then bun run link <film> at the repo root builds once: pack/picks.json outlives a compacted context, a list in chat does not |

Gap reporting does not gate creativity or automatically justify another command. Logs belong to the current checkout; commit and synchronize them separately when sharing is needed.
