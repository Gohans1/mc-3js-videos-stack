# Sound: discover, place, mix and verify

Choose steps for the current change; reuse available sounds instead of searching/downloading again. The default workflow uses the film's audio timeline and bun run mix so Studio, checks and preview share data.

## Choose the right tool

| Task                                                | Tool and scope                                                                                                                                                                                                                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Pick from human-curated Core Sound Kit              | bun run sound:kit recommend --category <cat> --q "<words>" --top 5; bun run find --kit [cat] restricts search to approved Core Kit sounds                                                                                                                                                  |
| Find sounds and inspect sources                     | bun run find (excludes banned kit items unless --include-banned); --kind sfx, bgm, mc or sound; --show <id> includes file, license and recipe                                                                                                                                              |
| Find/download missing CC0 Freesound audio           | bun run sfx:get in a film; find searches online ("a, b" for several searches, -n 5 for the top few), saves each hit's preview in the temp folder and prints the earshot rank line over them; then pin selected IDs in sound/sfx_list.json and download                                                                                                                                                                                 |
| Place, read, edit or remove cues                    | bun run asset (or bun run film audio.* for direct clip/track/mix/DSP edits); use find IDs to place, and the returned target to edit that cue                                                                                                                                               |
| Programmatic audio, ducking & sync                  | bun run film audio inspect\|track._\|clip._\|gainKeys._\|peak\|gain\|mix.normalize\|essential._\|duck\|autoMatch\|beats.snap\|remix\|sync (plus bun run film voice inspect\|search\|removePauses\|removeFillers\|cut\|lift\|speaker.rename); edits audio/timing cleanly via TimelineClient |
| Judge candidates, clean regions or differences      | earshot is a separate CLI; read earshot <command> -h (Windows cold Python import takes ~15s on first call; allow >= 30s timeout)                                                                                                                                                           |
| Put a sound's hit on a frame                        | A cue's `at` is where its file starts, not its hit: bun run listen gives each one-shot's `lands` (renders/listen.json `hits`, or listen --at <s>) and prints LATE HIT for one that is quiet until more than 0.125 s after `at`; raise `start` by the lead-in it names, or set `at` = the picture's hit - (`lands` - `at`). No onset script or offset table of your own |
| Build soundtrack or mux video                       | bun run mix in a film; outputs sound/mix.wav and a video with sound                                                                                                                                                                                                                        |
| Measure masking, gain, mono, phone-band and silence | bun run listen [--allow-abrupt-end] in a film (also audits 300 Hz–8 kHz phone-speaker band vs < 300 Hz sub-bass); level measurements do not identify a sound                                                                                                                               |
| Create/edit narration                               | bun run skills get core --ref voice; voice:playground for casting/archive, voice:gen for edit.json takes                                                                                                                                                                                   |
| Cue design, sources and licenses                    | bun run skills path real-sound; open SKILL.md in that directory                                                                                                                                                                                                                            |

find discovers assets; earshot find locates a region in a selected file. asset edits timelines, mix renders output and listen measures the mix; each has a separate role.

## Film workflow

| Step                        | Command and result                                                                                                                                                                                                                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Check Core Kit first        | bun run sound:kit recommend --category whoosh --q "short whip" --top 5 (ranks human-approved Core Kit sounds by Elo, taste profile and diversity); fall back to find when Core Kit has no match                                                                                        |
| Find candidates             | bun run find rain --kind sfx; --kind sound also includes music and Minecraft sounds; --kit [cat] scopes to approved Core Kit                                                                                                                                                           |
| Inspect a candidate         | bun run find --show <id>; read file, license, placement ID and exampleProps                                                                                                                                                                                                            |
| Choose/trim the source      | earshot rank "rain on a metal roof" <file1> <file2> --top 3; earshot find <file> "a clean rain texture" --top 3 for a specific region                                                                                                                                                  |
| Place                       | bun run asset use <id> --from 12 --to 15 [--try alt1,alt2,...] [--props-file controls.json]; `--try` (optional, unlimited count) attaches AI-curated alternatives on that clip for instant audition/switching in Studio; JSON identifies the written file, data and cue target         |
| Read/revise                 | bun run asset timeline --lane audio; bun run asset edit <target> [--try alt1,alt2,...] [--props-file changes.json] (`--try ""` clears alternatives); bun run asset remove <target> removes the cue and keeps its source file                                                           |
| Check data                  | bun run check validates names/schema; it does not prove the sound fits                                                                                                                                                                                                                 |
| Time to a reference's voice | Copy it under sound/sfx and give its row "guide": true (it may be the narration). Drafts and the studio play it, bun run check warns (also of a row without it whose file is a references/ file byte for byte), and bun run mix refuses a final until the film's own sound replaces it |
| Make a draft with sound     | bun run mix renders/draft_video.mp4; open renders/draft.mp4, since draft_video.mp4 has no soundtrack                                                                                                                                                                                   |
| Measure/locate              | bun run listen; read renders/listen.json, then bun run at 12.4 to locate active rows                                                                                                                                                                                                   |
| Preserve source tracks      | Mix creates a video from the picture tracks and new AAC audio. It reports subtitle, data, and other tracks and leaves them in the source file.                                                                                                                                         |
| Measure a short window      | Below 400 ms, check true peak (dBTP) and onset. Mix and deliver report LUFS as unavailable when the signal does not pass the EBU gate.                                                                                                                                                 |
| Recheck a changed span      | Run bun run listen --at 12.4 to measure stems and get an Earshot command when the draft audio is current. Use earshot timeline on the exported file for a delivery or preview.                                                                                                         |
| Review the final            | bun run deliver runs pre-master balance checks for a current final made by mix, up to five minutes. When it reports Film audio findings, read renders/listen.json and inspect flagged seconds in the encoded final. Use bun run listen --final --at 12.4 to focus on that file.        |
| Check an excerpt            | Mix reads the start time from standard chunk and span filenames. Pass --start 40 for other files. Use file seconds when inspecting renders/mixed_*/preview.mp4.                                                                                                                        |

find and asset also run at the root; asset needs --film films/<name> for film actions. bun run help <command> names the working directory; the command's --help gives syntax.

Keep a cue list for important actions, sustained sounds, and intentional silence. Derive times from the scene or reference and check those moments in the mixed video. A missing cue cannot be detected by measuring the clips already placed. For changed narration, use voice:cues to check the take, timings and gaps. For reported playback issues, audition the actual Studio preview and the encoded mix separately.

## Match reference cues

Use `reference study` to locate likely events. `media separate` can help remove narration from the reference, but the backing can still contain music and leaked speech. Confirm each short effect against the picture before using it as a match target. Choose music for the scene mood and audition it under narration. Use asset names to shortlist only, then check the sound itself.

Run `bun run mix match-ref <plan.json> --seconds 300` inside the film. Use source seconds for `from` and `to`, and the corresponding film second for `at` (defaults to `from`). Paths are relative to the film or absolute.

```json
{
  "reference": "renders/ref-backing.wav",
  "pools": {
    "whoosh": ["sound/sfx/short-whip.wav", "sound/sfx/soft-swish.wav"]
  },
  "cues": [
    {
      "id": "camera-whip",
      "pool": "whoosh",
      "from": 12.2,
      "to": 12.9,
      "at": 13
    }
  ]
}
```

The local Earshot model ranks up to five candidates per cue. `suggested` gives a film `at`, source trim `start`, playback `length` and `gain` in dB measured from the proposed trim. Audition the trim with the scene, smooth edges if needed, check its license, then place the chosen ID with `asset use`. After mixing, check that the effect is audible and stays clear of dialogue. Peak matching can inherit background from the reference and cannot predict the balance of the final mix.

Each completed cue is saved in `renders/match-ref-*/`; a complete run writes `matches.json`. Run the same plan again after a timeout. The matcher reuses its completed cues and Earshot's local audio cache. Use `EARSHOT_PYTHON` if Earshot is installed in a different environment from the documented venv.

## Search by the scene

bun run find "<words>" shows filtered keyword matches, then independent OpenFilm semantic candidates; each block keeps its order and at most -n results (default 12). --source is an explicit provider filter; --kind sound includes sfx, bgm and mc, while mc-only searches do not call OpenFilm.

Filters apply to both blocks; similarity is not confidence, so listen/view before choosing. --json keeps keyword.results and semantic.results separate; --offline reads saved lookups without network and remote failures keep keyword matches.

--show identifies files, licenses, controls and placement; source-only pages still need integration and verification in the scene. --origin real is the existing Real / Studio grouping and does not establish recording provenance; retain explicit unknown origin from source metadata.

Ordinary --json uses schemaVersion 2: keyword.results holds full records; semantic hits with alsoKeyword:true reference them by key and keep their own rank and similarity. Other semantic hits hold full records; --semantic keeps its existing schema.

## Core Sound Kit (human-curated go-to pool)

sound-kit/core.json stores the creator's shared go-to sounds across 8 recurring categories (`bgm`, `whoosh`, `pop-ui`, `impact`, `riser`, `ambience`, `foley-core`, `comedy-glitch`) with statuses `inbox` (staged for human triage), `core` (approved go-to kit, with optional 0–5 star creator `rating` so higher-rated picks sort first and boost recommendations), `pass` (skipped during triage; pushed to the bottom in Studio while remaining searchable by AI `find`), and `ban` (excluded from default `find` sound searches). It also stores unified creator/AI overlay metadata: `displayName` (overlay rename that leaves original vault IDs immutable; empty string resets), freeform multi-`tags` (up to 24 per sound), taste `note`, and saved `customViews`. `find`, Studio BM25F local search, and JEV all read `displayName`, `tags`, and `note` alongside vault metadata.

All Library and Core Kit share the same Favorites. Favorites boost recommendations among approved sounds. Use `find --star` or `--unstar` when the creator asks, and Keep in Studio to approve a sound.

| Goal                                            | Command or Studio surface                                                                                                                                                                                                    |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Get Top-N approved picks for a cue              | bun run sound:kit recommend --category <cat> --q "<words>" --top 5 [--min-rating 0-5] [--dur min-max] [--ref <id>] [--recent a,b] [--json]                                                                                   |
| Search approved Core Kit or filter by stars     | bun run find "<words>" --kit [cat] [--min-rating 0-5]; creator display names, tags, star ratings (0–5★), and notes are indexed and printed on sound rows and `--show`; add --include-banned only when auditing banned sounds |
| Stage candidates for human review               | bun run sound:kit add <id...> --category <cat> --status inbox --by ai --skip-existing [--name "<alias>"] [--tags a,b]; never self-approve to core or overwrite human ban                                                     |
| Rename, tag, or manage custom views             | bun run sound:kit rename <id> [name] (empty resets); bun run sound:kit tags; bun run sound:kit views list\|save\|delete                                                                                                      |
| Expand around a sound the creator likes         | bun run sound:kit similar <id> --limit 10 --stage (acoustic vector neighbors staged to inbox)                                                                                                                                |
| Load A/B options for human audition             | bun run sound:kit ab set <id1> <id2> [id3 id4]; creator auditions in Studio Audio -> Core Kit sidebar section or Library Vote mode (or Clip Inspector Quick-Swap) and picks a winner                                         |
| Seed starter inbox on a fresh repo              | bun run sound:kit seed --per-category 8 (stages diverse inbox candidates only; leaves core and ban untouched)                                                                                                                |
| Inspect kit coverage, ratings and creator notes | bun run sound:kit stats; bun run sound:kit list --status core [--min-rating 0-5] (always prints display names, tags, star ratings, and creator notes); bun run sound:kit decisions --limit 20 shows reasons and context      |

When placing common beds or accents, query `sound:kit recommend` (or `sound:kit list --category <cat> --status core --min-rating 4` / `find --kit <cat> --min-rating 4`) first and read both creator star ratings (`0–5★`) and creator notes. To give the creator multiple curated options at a specific cue (e.g. "add whoosh at every transition with 5 highest-starred options each"), pass `--try <alt1,alt2,...>` on `bun run asset use` / `asset edit` (or set `try: [...]` in `audio.json`; optional, any number of valid library IDs). Studio displays `Clip Options` at the top of the Clip Inspector (with `+N` on the timeline block) so the creator can audition each option standalone or live in the video and switch without losing the rest of the list. Save an explicit reusable choice with `sound:kit ab pick <winner> --reason "<feedback>" --context "<scene or role>"` when the creator requests it. Keep scene-specific feedback local. Only the creator promotes sounds to `core` or marks `pass`/`ban`; AI stages into `inbox` with `--skip-existing`.

## Clocks and editable data

| Data                              | Meaning                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| asset --from, --to and edit times | Heard seconds after Speed/Freeze; --to is exclusive                                                                                                                                                                                                                                                                                                   |
| Hand-edited audio.json            | Scene seconds before Speed/Freeze; use the configured soundTimeline file                                                                                                                                                                                                                                                                              |
| gain                              | dB; find --show exampleProps start at 0 dB; set the level by listen and the export                                                                                                                                                                                                                                                                    |
| Music and ambience                | Music uses beds; bed: true in controls.json places ambience in beds                                                                                                                                                                                                                                                                                   |
| Acoustic spaces and reverb        | audio.json supports a film default `reverb`, source-time `spaces` ranges, and per-clip `reverb` overrides; built-in room presets synthesize deterministic IRs, and custom IR WAVs load from the film or vault                                                                                                                                         |
| 3D spatial anchors                | `spatial.target` tracks a placed object or named scene anchor; `spatial.at` sets world XYZ (or serves as fallback), and `spatial.offset` adds a world-space offset                                                                                                                                                                                    |
| Named scene anchors               | Set `Object3D.name` or register a label in `draw.tools.objects`; offline exports fail if a named target disappears mid-clip unless `spatial.at` provides a fallback (`mix` renders scene spatial samples under SwiftShader with `LIVE_CHROME_SWIFTSHADER=1`, using 0 GPU VRAM)                                                                        |
| J-Cut and L-Cut                   | Clip menu J-Cut and L-Cut extend clip edges across picture cuts when source room and track neighbors allow, with full Undo/Redo                                                                                                                                                                                                                       |
| Source trim                       | start is source-file seconds; length is cue playback duration in audio.json. At constant rate without other retiming, an earshot start/end region uses length = (end - start) / rate; rate defaults to 1                                                                                                                                              |
| Track gain and EQ                 | tracks[].gain affects the track; clip filters contain the Inspector's FFmpeg EQ chain                                                                                                                                                                                                                                                                 |
| Semantic track lanes              | Omitting `tracks`/`track` in `audio.json` lets Studio auto-route clips into canonical lanes (`Voice`, `BGM`, `Whoosh`, `Riser`, `Pop & UI`, `Impact`, `Ambience`, then bottom `Custom` for film-specific SFX, auto-spawning overflow rows on overlap). Custom named `tracks` (with optional `role`) are always preserved and never restrict layering. |
| Clip mute/disable                 | Per-clip `muted: true` on `beds[]` or `sfx[]` silences just that clip in Studio, `mix`, `at`, and `listen` without deleting it (Studio shortcut `D` or right-click Disable)                                                                                                                                                                           |
| Edit target                       | Keep the returned target; older index-based rows require rereading timeline after reordering                                                                                                                                                                                                                                                          |
| Duration defined in code          | Read asset --help about --duration when edit.end is absent and clock conversion is needed                                                                                                                                                                                                                                                             |
| Film-local pinned sounds          | sound/sfx_list.json selects Freesound IDs; sound/sfx holds files/SOURCES.json. Run find inside the film to include them                                                                                                                                                                                                                               |

One bed row and one sfx row (`sound/sfx` names or `find` ids; `bun run check` names a bad field). `from`/`to`/`at` are scene seconds, `gain` is dB, `pan` is -1 to 1.

```json
{
  "beds": [
    { "name": "wind-loop", "from": 0, "to": 12, "gain": -8, "fadeIn": 1, "fadeOut": 1.5, "duck": 4 }
  ],
  "sfx": [
    {
      "name": "door-slam",
      "at": 3.2,
      "gain": -3,
      "start": 0.4,
      "length": 1.2,
      "rate": 0.95,
      "pan": -0.3,
      "fadeIn": 0.02,
      "fadeOut": 0.2,
      "reverb": { "space": "small-room", "wet": 0.25, "preDelayMs": 12 }
    }
  ]
}
```

In Studio, Audio → Yours → Voiceover lists film takes, saved Playground recordings, and imported voice files. Drop files on the library to import only, or on the audio timeline to place them. To comp several readings, stack the takes on Voice lanes, solo each lane, then split, trim, and move the chosen phrases. Use the clip menu to close a gap or reveal the original recording in Voiceover.

Audio lanes sit directly below Camera. Left and Right nudge selected editable items by one frame. The Studio playhead can audition audio past the last picture frame.

Use Ctrl+scroll over the timeline to zoom around the playhead. The ruler switches to 0.1 ms playhead placement when the zoom leaves room between picture frames. Audio Blade cuts between frames at any zoom. Hold Shift with Blade to bypass snapping to actual edit points. Press Shift+Z to fit the timeline again.

Hold a dragged clip, timeline block, or the playhead near either edge to scroll in that direction. Settings → AI & Save → Auto-save audio commits standalone audio edits while other timelines stay in manual confirmation. Audio edits already made in the current tab recover as a draft after reload and can be confirmed or reverted.

Standalone previews pause timeline playback. Starting playback or grabbing the playhead stops the preview. Studio warns before leaving with pending or in-flight saves. The Camera track starts locked in Studio. Use the padlock to enable edits for the current page session.

Audio category counts are visible before searching and update with the search and applicable filters. Sound variant families count as one card.

Studio imports persist as project assets, with the original file kept alongside the playback WAV. Film files lists the newest imports first. The folder button shows the actual Project and Global locations. Timeline edits remain private in manual-confirm mode. Copy downloads the pending timeline edits, and Settings → AI & Save → Timeline draft restores the copy as a preview against current film files. The copy references media by name; it does not embed audio.

Cue --to is playback end, separate from source trim. Linked holds may have no exact source-time equivalent; asset rejects such edits before writing, while --ref contract explains independent audio clocks or output-time mixing.

Custom JSON edits and other mixers/mastering/mux tools remain valid; connect their output to preview and verify parts the built-ins cannot inspect. Gain/bed/SFX changes can reuse pictures; narration, lip sync or pacing changes that affect pictures need rerendering.

## Film CLI audio commands (`bun run film audio`)

All `audio.*` commands validate against `SoundTimeline`, preserve `looseObject` custom fields, support `--dry-run`/`--diff`, and run inside JSONL `--atomic` batches.

| Command                                                     | Action                                                                                                                                                                      |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run film audio inspect`                                | Inspect tracks, beds, sfx, mix settings, and spaces (`track=`, `list=`, `id=`, `from=`, `to=`, `search=`)                                                                   |
| `bun run film audio track.{add,edit,remove}`                | Manage named `tracks[]` (`role`, `gain`, `mute`, `solo`, `pan`, `filters`, `color`, `lock`, `reassignTo=`)                                                                  |
| `bun run film audio clip.{add,edit,move,trim,split,remove}` | Add, edit, move across time/tracks, trim (updating `start` and `gainKeys`), split, or remove `beds`/`sfx` clips                                                             |
| `bun run film audio gainKeys.{set,thin,clear}`              | Upsert volume keyframes, thin collinear points (`minTimeS=`, `minDelta=`), or clear automation                                                                              |
| `bun run film audio duck`                                   | Auto-generate thinned, clip-clamped ducking `gainKeys` under `against=` (`voice_map.json`, WAV RMS VAD, or clip id) or explicit `intervals=` (`reduceDb=`, `fadeS=`)        |
| `bun run film audio autoMatch`                              | Measure BS.1770 integrated LUFS (`ffmpeg ebur128` or pure-JS fallback) and adjust clip gain toward `targetLufs=` / `role=` under `ceiling=`                                 |
| `bun run film audio peak`                                   | Read-only peak dBFS, true-peak dBTP, integrated/short-term LUFS, and LRA per clip, track, or span                                                                           |
| `bun run film audio gain`                                   | Set, adjust, or peak-normalize clip gains (`mode=set\|adjust\|normalizeMax\|normalizeAll`; `normalizeMax` preserves relative mix ratios)                                    |
| `bun run film audio mix.normalize`                          | Sample pre-limiter mix peak and converge `audio.json` `lufs` and `drive` within true-peak ceiling                                                                           |
| `bun run film audio essential.{presets,apply,save,delete}`  | Manage and apply Essential Sound filter recipes (`dialogue.podcast`, `sfx.punch`, `bgm.warm-bed`, etc.) strictly matching `mix.py` `ALLOWED_AUDIO_FILTER`                   |
| `bun run film voice` & `script`                             | Inspect/search `voice_map.json`, remove pauses/fillers or cut/lift words (`voice.*`), and align narration coverage/cues/shots (`script.coverage\|cues\|toShots`)            |
| `bun run film audio beats.snap`                             | Snap `sound`, `cam`, or `markers` timestamps (`doc=`) to nearest detected beat within `maxShiftMs=`                                                                         |
| `bun run film audio remix`                                  | Beat-aware music retiming to target `duration=`/`seconds=` with equal-power crossfades (`mode=clips\|plan`)                                                                 |
| `bun run film audio sync`                                   | Align a clip via GCC-PHAT correlation against `ref=`/`refPath=` or align to a spoken word (`toWord=`, `occurrence=`, `anchor=start\|attack\|peak\|end`) in `voice_map.json` |

## Load earshot when needed

bun run skills path earshot returns the skill directory; open SKILL.md and its relevant reference. earshot doctor checks the environment; read INSTALL.md if the executable is missing.

| Goal                              | Command                                                                                                                                                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rank candidates                   | earshot rank "<sound description>" <file1> <file2> --top 3                                                                                                                                                                                                         |
| Identify sound                    | earshot describe <file>                                                                                                                                                                                                                                            |
| Find a clean region               | earshot find <file> "<sound description>" --top 3                                                                                                                                                                                                                  |
| Assess recording versus synthesis | earshot realness <file>; supporting evidence, not proof of provenance or license                                                                                                                                                                                   |
| Inspect timing and cuts           | earshot timeline renders/draft.mp4 --cues renders/cuts.json --from 25 --to 40 --detail low; omit --cues if absent                                                                                                                                                  |
| Inspect sound with pictures       | earshot sheet renders/draft.mp4 -o renders/ear_sheet.png --from 25 --to 40; open the PNG                                                                                                                                                                           |
| Many files or cues                | One Python process loads the models once: earshot's Windows venv interpreter (`~/.local/share/earshot-venv/Scripts/python.exe` on Windows, `bin/python` elsewhere; override via `EARSHOT_PYTHON`) runs `from earshot import api`; a CLI call per file reloads them |
| Pick music against a reference    | Separate the reference's music stem first (bun run media separate references/ref.mp4); with its voice and effects in, every candidate reads as an outlier                                                                                                          |
| Compare before/after              | Keep renders/before.mp4 before remixing; earshot ab renders/before.mp4 renders/draft.mp4 --query "<sound description>" --a-start 30 --a-end 36 --b-start 30 --b-end 36                                                                                             |
| Make or build a sound             | earshot make "<words>" -o sound/sfx/<name>.wav (922 designs, no model) or earshot build "<words>" -o sound/sfx/<name>.wav --part "..." for missing sounds; earshot sfx list/render for the 252-sound bank; label made audio                                        |

Describe sound in English, such as "a heavy iron door slamming in a stone room", rather than its story role. Rank candidates together to avoid repeated model loads; file caching does not imply the model stays loaded between CLI calls.

Base audio judgments on measured results and relevant numbers; similarity scores support creative intent. earshot llm uploads audio externally and requires the creator's agreement to that transfer.

## Mixing, cache and diagnosis

| Situation                    | Action                                                                                                                                                                                                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mix again after an edit      | Run it freely: unchanged sound is reused (level and mux still run), only changed cues are processed again and an unchanged picture is not decoded again; --fresh does all of it again                                                                                                                                     |
| First listen or changed data | Builds whole-film stems under renders/listen_stems; read --help before running a long film                                                                                                                                                                                                                                |
| listen --at <s>              | Focuses the report while reusing whole-film stems. Each row averages rolling 400 ms LUFS readings, so use the encoded file for exact onset and peak timing.                                                                                                                                                               |
| Replace a sound asset        | Listen and mix track the selected audio file, including vault files and subfolders. Use listen --fresh to rebuild stems. Processing errors keep the previous stems. Mix pads short audio with silence and checks decoded picture tracks before replacing output. A failed write keeps the previous MP4, WAV, and sidecar. |
| Inspect spectrum and levels  | listen --sheet uses stems before mastering. Add --at to narrow the window. Use earshot sheet FILE to measure the exported MP4.                                                                                                                                                                                            |
| Voice LOST or THIN           | Lower masking beds/SFX or duck the bed; listen and at identify cues                                                                                                                                                                                                                                                       |
| LOUDER or LOUD with no voice | Inspect the remaining mix levels instead of automatically raising narration                                                                                                                                                                                                                                               |
| BURIED                       | Raise the hit or lower its surrounding bed, then inspect the mix                                                                                                                                                                                                                                                          |
| QUIET                        | The hit peaks more than 14 LU under the narration's usual level; raise the clip or its track gain unless it is meant to be faint                                                                                                                                                                                          |
| LATE HIT                     | The effect is quiet until its hit, more than 0.125 s after `at`: if `at` is the picture's moment, raise `start` or move `at` as the line says                                                                                                                                                                             |
| MONO                         | Check widening, phase and oversized stems                                                                                                                                                                                                                                                                                 |
| PHONE-BAND                   | Sub-bass (`< 300 Hz`) exceeds the phone-speaker band (`300 Hz–8 kHz`) by `> 6 dB` (`PHONE_SUBBASS_MAX_DB`): add mid-band body/transients or layer crisp foley so SFX don't vanish on phone speakers                                                                                                                       |
| near silence or abrupt end   | Check the intended silence/fade; Shorts that end sharply on the last word/cut can pass `bun run listen --allow-abrupt-end`                                                                                                                                                                                                |
| Small A/B difference         | mix normalizes the whole film to lufs; compare the same region and hit-to-bed relationship                                                                                                                                                                                                                                |

`mix` pushes `drive` into its limiter then applies linear gain toward `lufs`, default `-14 LUFS`, with a pre-encode ceiling of `-1.5 dBTP`. Keep `drive <= 6` dB: pushing `drive` above `+6 dB` drives heavy brickwall limiting that strips low-end body from impacts and crushes slams into thin snare-like pops (both `listen` and `check` warn past `DRIVE_MAX = 6` dB). Under 6 it flattens too: use only what the loudness needs; when the true peak `mix` prints ends 2 dB or more under the ceiling, it names the lower `drive` to set. **Voice is source of truth**: tighten silences with `bun run voice:tighten`, never speed up ElevenLabs narration to fit pacing — accelerate visuals or use progressive timelapse instead. `templates/real-film` defaults to `"beds": []` (audit older films copied from earlier templates for unintended `demo-meadow` bed leaks).

If the reference has a clear balance that fits the scene, compare the same phrase or action in the export. Without usable reference evidence, start with the voice about 15 LU above the combined music and effects. Below 8 LU, check for masking. Action sounds tied to the picture (steps, blocks, doors) are short hits, not beds: lock real-film footsteps directly to `perform(...).footfalls(from, to)` landings (or `mc-actor` `footChecks` / `film-kit/steps`), and take an impact's picture second from what moves it (`extractAudioCues` from `film-physics/audio` turns a physics bake's collisions into timed cues, `computeDoorFall({ t }).slamTime` from `film-props/outdoor-kit` is a door's slam), then put the hit there by the `lands` bun run listen reports, instead of guessing frame offsets (`bun run film audio sync ... anchor=attack|peak` aligns only to a spoken word or a reference clip). Keep hits about 10 LU under the voice (`listen` flags `QUIET` past 14). Listen treats clips on tracks with role `"voice"` as narration. Listen to the export to confirm that the words remain audible and that each sound fits the scene.

## Sources and licenses

Vault availability does not prove permission: read the asset's SOURCES.json/license and provide required credit before release. Minecraft music with contentId can be claimed; real-sound guides source/license checks without replacing asset evidence.

fetch:sfx downloads Mixkit; fetch:sound-raw preserves raw packs; setup:sound builds the library/metadata; fetch:openfilm imports its library and pack:sound includes sources/licenses. These are preparation tools, not steps to repeat per cue; openfilm and asset list/info are compatibility aliases, while find discovers and asset edits.

## Optional local media tools

Discover with bun run media list, check with media doctor, and install only the needed backend with media setup <tool>. Each run has a deadline, a fresh evidence folder and cached models; these tools never change audio.json or replace creative decisions.

| Need                     | Use and limits                                                                                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clean noisy speech       | bun run media denoise recording.mp4 --from 5 --to 13; DeepFilterNet CPU, output WAV at 48 kHz, keep the original because ambience or consonants may disappear                      |
| Lightweight sound labels | bun run media ced recording.wav --top-k 5; CED Tiny CPU gives independent AudioSet scores, not event times or verified probabilities                                               |
| Draft a voice locally    | bun run media tts --text "The door opens."; Kokoro CPU, --voice/--language choose supported voices, no Vietnamese preset and no forced word alignment                              |
| Compose editable notes   | bun run media midi sting.mid; FluidSynth CPU renders MIDI with a licensed SoundFont, --soundfont selects another file with its own terms                                           |
| Fingerprint music        | bun run media fingerprint bgm.wav --length 30; Chromaprint emits raw fingerprints for comparison, without a title database or copyright judgement                                  |
| Ask about recorded sound | bun run media caption recording.mp4 --from 5 --to 13 --prompt "Describe the sounds."; experimental MiDashengLM CPU, response.json and source audio stay beside result.json         |
| Trust model text         | Caption and vision outputs are unverified hypotheses; small models have hallucinated in local trials, so check retained evidence and use earshot for independent sound comparison  |
| Native options and setup | media <tool> --help; pinned Windows binaries and model hashes live in scripts/media/tools.json, caption setup also needs CMake and MinGW and may need --minutes 20 on a cold build |

The runtime, weights and bundled dependencies have separate licenses: Kokoro uses eSpeak-ng GPL notices, FluidR3 GM retains its MIT grant, and third-party SoundFonts/voices keep their own terms. setup downloads retained assets; inference remains local and a short-lived model server binds only to 127.0.0.1.

## Optional SDK tools

These commands use independent CPU environments, source-file seconds and fresh evidence folders. setup pins the tested packages; beat/separate/locate install CPU Torch from its official index, while Basic Pitch keeps Python 3.10 and its legacy resampy dependency isolated.

| Need                       | Use and limits                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Evidence extent            | Read audioCoverage in the CLI and result.json for the requested and analyzed ranges. If audio ends early, partial/empty exposes the uncovered tail so silence and time outside the audio are visible separately.                                                                                                                |
| Music beats and bar starts | bun run media beat bgm.wav --from 0 --to 25 estimates beats/downbeats in file seconds. Verify model estimates against the evidence WAV, which keeps track offsets through resampling and may absorb timestamp gaps up to 2 ms.                                                                                                  |
| Speech intervals           | bun run media vad reference.mp4 --from 5 --to 15; Silero returns start/end, without words or speaker identity; --config is native Silero settings JSON                                                                                                                                                                          |
| Melody to editable MIDI    | bun run media melody melody.wav; Basic Pitch keeps melody.mid, model-output.npz and source-timed notes; repeated notes or whole mixes can be misread, MIDI remains local to the selected excerpt                                                                                                                                |
| Custom sound processing    | bun run media effects voice.wav --config effects.json --tail 2; config is an array of objects with name and parameters, e.g. Gain/gain_db or Reverb/room_size, using native Pedalboard classes. Plugins receive float PCM headroom, effect.wav exports PCM24, and saved decodeCommand replays the input PCM and speaker labels. |
| Vocals and backing         | bun run media separate clip.mp4 --from 0 --to 8; Kim Vocal 2 is a small CPU starting model, --config forwards Separator parameters except owned paths/device, --model selects a licensed cached model; upstream ONNX chooses CPU threads and has no supported SDK thread limit                                                  |
| Find a described sound     | bun run media locate clip.wav --query "a man speaking" --query "a dog barking"; PE-A Small preserves raw logits every 40 ms, --threshold groups suggested spans and is not a calibrated probability or accuracy guarantee                                                                                                       |
| Model/config choices       | media <tool> --help; --model accepts a file, or a local Transformers directory for locate; --config forwards backend JSON where advertised and cannot redirect artifact paths, including Basic Pitch debug_file                                                                                                                 |
| Inspect a timeline handoff | bun run media timeline edit.otio; read/write roundtrip verifies references, ranges and metadata, without modifying the film                                                                                                                                                                                                     |
| Create a timeline handoff  | media timeline edit.json accepts fps and tracks of kind Video/Audio, each with clips; clip url/start/duration or gap:true/duration use frame units, metadata stays intact                                                                                                                                                       |

OTIO core writes .otio; NLE-specific formats need their own supported adapter or baked media. These tools do not translate draw(t), scene speed curves or shader effects automatically, and model output never becomes an artistic gate.

Native regression checks require the optional effects, separate and timeline setups: bun test ./scripts/test/media-sdk.native.mjs. They verify PitchShift frequency/duration, failure on an unavailable stem and OTIO fields with generated fixtures; they do not download models and retain their temporary evidence paths.

## External audio and loops

| External audio and loops | Commands and checks                                                                                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Match the sample count   | Run media ffmpeg audio -- track.wav --tempo 1.1 --sample-rate 48000 --length-samples 96000 -o exact.wav, then read the decoded verification results.                              |
| Sync a recording         | Use schema sync to find offset, confidence, and drift. These measurements apply to file alignment. Check lip sync and the three film clocks separately.                           |
| Inspect a loop seam      | Run media qc request.json with rules.audio.loop_seam to measure clicks, level, and spectrum at the wrap or listed seams. Set thresholds for the project and listen to the result. |
| Preserve the mix         | Keep mix, listen, and Earshot for film audio. Check the native schema for loudness fallback and whether a video operation re-encodes audio.                                       |

## Local sound library and metadata

| Need                             | Optional command                                                                                                                                                  |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build a searchable sound library | bun run media foley index --config library.toml --limit 20 --workers 1; native TOML explicitly selects [library] root and [storage] data_dir outside it           |
| Search by meaning                | bun run media foley search "a man speaking" --config library.toml; JSON preserves candidate scores and license fields, not a verdict of correctness or permission |
| Inspect an asset / progress      | media foley describe 2 --config library.toml; media foley status --config library.toml reports errors and pending model stages                                    |
| Choose local models              | In native TOML use [models] enabled=true, device="cpu", clap=["htsat-unfused"] for this PC; first CLAP use downloads the upstream pinned checkpoint               |
| Resume indexing                  | Reuse the same TOML/data_dir and rerun index; SQLite/cache survive timeout, --limit caps analyses rather than the library scan                                    |
| Read Broadcast WAV fields        | bun run media metadata recording.wav; BWF MetaEdit exports XML and verifies that the input hash remains unchanged                                                 |

Foley is an optional young alpha project, supplementing earshot with a persistent catalog. The adapter exposes index/search/status/describe; its native CLI/MCP remains available, and PANNs CC-BY-4.0, CLAP Apache-2.0 and AudioSet notices stay separate from Foley's MIT code license.
