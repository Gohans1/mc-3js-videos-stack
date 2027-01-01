# Narration

## Playground and region editing

Voice Playground stores takes and templates in the repo's or film's voice/playground; each film sees its current Project and Global archive. Edits keep prior versions; moving to Global carries retained history and reports missing predecessors.

| Task                   | Usage                                                                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discover               | bun run voice:playground --help, then schema generate tts or schema region edit for fields and limits                                                                                                                           |
| Existing Studio        | Pass --server URL for that Studio and --scope project or global; the CLI does not guess ports                                                                                                                                   |
| Standalone             | At the root pass --project films/<name>; older films without a script can run bun ../../scripts/voice/playground.mjs                                                                                                            |
| Complete configuration | --input-file FILE accepts JSON; --json returns structured results; each command's --help points onward                                                                                                                          |
| Generate voice         | Only after the creator allows voice for this film. generate tts, generate dialogue, generate voice-changer and transcribe send only with --yes; unavailable price information remains unknown                                   |
| Edit audio regions     | region info gives waveform/actual word times; region preview exports a free preview, region edit saves a new version. In Studio, drag to trim, zoom the waveform and spectrogram together, and loop the exact selected section. |
| UI word selection      | Word range selects first then last word; Adjust these edits restores source parameters and the timeline names the active version                                                                                                |
| Regenerate a sentence  | region edit in regenerate mode generates only replacement speech; realign with transcribe or voice:align because prior word/subtitle timing is removed                                                                          |
| Choose/revert          | versions list reads history; film use selects any version, preserves old audio and updates the Phrase Brick, while film alternatives only adds candidates                                                                       |
| Disconnected request   | --checkpoint FILE saves progress; resume FILE tracks/imports the existing task, and region resume assembles replacementItemId without generating again                                                                          |
| Transcripts/subtitles  | transcribe also checkpoints; resume continues the submitted Scribe task, and items export with format srt exports text-only subtitles too                                                                                       |
| Waiting                | --wait accepts 1–1800 seconds, default 900; inspect checkpoints and Cloud history before retrying a paid request                                                                                                                |

Local tempo, pitch, volume and gap edits use FFmpeg/Rubber Band without credits; audio outside the region retains its content. Templates store generation settings, while audio edits live in version history.

## Browse the library from the CLI

| Task                      | Command                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Find a take               | Use items find with voiceId, creatorId, batchId, tag, project, minRating, maxRating, after, or before. Pass --project PATH to open an older film's own archive.                            |
| See which voices you use  | voices usage counts saved recordings and placements in the film. film usage lists the takes currently in use.                                                                              |
| Reuse generation settings | items recipe ID returns the repeat command and original settings when available. items media ID reports the saved file's codec, sample rate, and bitrate.                                  |
| Estimate the cost         | Pass the same JSON to generate quote as to generate batch. It returns the balance and model cost by voice. totalCredits is null if any charge remains unverified.                          |
| Audition several voices   | Use generate batch with text and voices to share a script, or entries for separate lines. Submit up to 12 takes. The label appears in Audio > Recordings.                                  |
| Resume a batch            | resume shares one --wait budget across the batch and keeps completed takes. Open the same Project in Studio before resuming a checkpoint through --server.                                 |
| Listen to a voice sample  | voices search filters English and Vietnamese voices and returns previewUrl and available provider metrics. Download a sample with voices preview --out FILE.                               |
| Filter by creator         | voices search returns creatorId when GenVoice provides it. Use creatorId or favoriteCreatorsOnly with scanPages, then continue from nextPage when present.                                 |
| Star voices and creators  | favorites voices combines Audio and Playground stars and filters by creator or profile rating. Use favorites voices-set to update multiple voices and favorites creator to star a creator. |
| Manage creator profiles   | creators save sets a name and description for a creatorId. Read profiles with creators list. Set both minRating and maxRating to 1 to find rated entries below two stars.                  |
| Browse the Audio catalog  | voices cached uses the English Audio catalog's filters and sort order. voices search queries GenVoice directly.                                                                            |
| Read and export captions  | items captions ID returns the transcript with word or sentence timing when saved. Use items export to write a subtitle file.                                                               |
| Find a cast voice         | profiles list filters selected voice profiles by rating, tag, and voice metadata. Use profiles save and profiles copy to store separate aliases in Project or Global.                      |
| Update several takes      | Pass ids and a patch to items bulk to update tags, stars, color, or archive status. Read the result for IDs it could not find.                                                             |
| Find and edit templates   | templates find filters by name, prompt, mode, tag, or stars. Use templates info ID to read the full draft and templates update to change metadata.                                         |
| Save and replay a recipe  | templates from-recording ID saves a Speech, Dialogue, or Voice Changer take as a template. templates recipe ID returns the command and input for a new take.                               |
| Update several templates  | Pass ids and a patch to templates bulk to change metadata, archive, or restore several templates. Read the result for IDs it could not find.                                               |
| Restore an archived item  | items delete moves takes to Archive. List them with items find and archived true, then run items restore ID. Restore a template with templates update and archived false.                  |
| Preview expired takes     | Studio cleans up eligible takes after 30 days. items expired lists candidates and counts Global takes kept because they are linked or have no usage history.                               |
| Choose a storage scope    | Pass --project PATH to select the default Project. Add --scope global for the shared archive. Use --server when Studio is writing to the same project.                                     |

## GenVoice providers

For connection credentials, provider capabilities and implementation status, see [Voice Playground API research](voice-providers.md).

Sources selects ElevenLabs, MiniMax or CapCut; favorites, templates, takes and dialogue roles retain their own provider. Voice Changer accepts ElevenLabs; Swap Voice selects a compatible model and keeps the old version.

English and Vietnamese desktop workflows are prioritized; a chosen language persists when the model supports it. Catalog language labels are hints and do not override that selection during voice changes or sentence edits.

| Provider        | Parameters and CLI                                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MiniMax         | voices search with provider minimax accepts language names, gender, age, accent and useCase; generate tts accepts speech-* models, speed 0.5–2, pitch -12–12 and vol 0.01–10 |
| CapCut          | voices search with provider capcut accepts language, gender, age, accent and emotion; generate tts uses model capcut, speed 0.5–2 and pitch -12–12                           |
| Dialogue        | GenVoice uses model and language per speaker. ElevenLabs direct uses one scene model and Gemini uses two presets with per-role direction. See schema generate dialogue.      |
| Cost and rights | A zero model multiplier differs from unknown total price; inspect creditsDeducted and verify commercial rights separately                                                    |

For MiniMax and CapCut through GenVoice, use auto text normalization. These engines reject on, off, seed, context, and custom output formats. Use an ElevenLabs model that supports bracketed Audio Tags when you need them.

## Private voice clones

My voices creates MiniMax voices from samples the creator has permission to use, prioritizing English and Vietnamese; samples must be 10 seconds–5 minutes and at most 80 MB. Project/Global archives keep source files, settings, favorites and demos; local storage guarantees neither cloud retention nor commercial rights.

| Task            | UI and CLI                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Create/track    | My voices or clones create with file and permissionConfirmed; schema clones create lists fields, and --yes submits the paid request       |
| Recover         | resume tracks a submitted clone; if its ID is lost, use clones cloud then clones link instead of creating another request                 |
| Use/save        | Use voice opens TTS; Template loads the voice for editing/saving all settings, and Add to Global shares it across films                   |
| Keep the sample | clones export-source ID --out FILE exports the original; cloud imports may have no local source                                           |
| Retry/delete    | clones retry and clones delete require --yes and affect the same ID in Project/Global; retry costs money while previous recordings remain |

Library names are local labels; retry reuses the original submitted sample and settings. Unknown GenVoice fees remain unknown; while Studio stays open, readiness notifications continue after My voices closes.

GenVoice can acknowledge a retry before history shows its new preview. Refresh the saved voice to confirm the new preview and fee before retrying again.

## Dubbing

Save and probe an audio/video source before approving GenVoice's 50 credits per source second; source limits are 2 GB and 2.5 hours. English/Vietnamese are the primary workflow, while the CLI accepts documented provider languages.

| Task          | CLI                                                                                                                                                                                                               |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Save source   | dubbing source-add accepts file, itemId with asset audio/source, or sourceId with sourceScope to copy a staged Global/Project source into --scope; --checkpoint/resume continues the same copy without generating |
| Quote         | dubbing prepare with sourceId, sourceLanguage, targetLanguage, provider and voiceId; inspect estimatedCredits before submit JOB_ID --yes                                                                          |
| Choose voice  | MiniMax requires its official uniq_id or clone UUID; ttsVoiceId retains the separate numeric TTS identity when known, and CapCut's voice language must match the target                                           |
| Recover       | dubbing list/info/refresh or resume checks existing progress; an uncertain final submission needs cloud/link, never a blind paid repeat                                                                           |
| Archive cloud | dubbing cloud/import retains original source when available, dubbed video/audio and translated subtitles; Project/Global copies own their media                                                                   |
| Retry/delete  | dubbing retry repeats the original charge and keeps prior local versions; delete-cloud removes the shared provider task/files, keeping local recordings and sources                                               |
| Export        | dubbing export-source SOURCE_ID --out FILE exports staged uploads; items export ITEM_ID with format source/result/audio/srt streams archived media, including Cloud imports and Global copies                     |

A final native upload session is consumed even if completion fails; review the saved attempt and cloud history before paying again. API access does not establish commercial rights or cloud retention.

An active upload belongs to one Studio process. After interruption, resume the saved job to reuse its confirmed chunks. If completion was already sent, link its existing cloud task instead. Studio checks the task identity, available source name and settings, and existing paid-job owner before binding a lost submission. A linked task that is still running is tracked until the result can be saved. A saved task ID prevents another upload submission for the job.

Resume a staged file with its original bytes. Studio verifies already received chunks before accepting the remaining bytes. Start a new source if the file has changed.

Studio watches processing imports and resumes observation of saved processing jobs at startup. Use dubbing refresh to check an individual job explicitly. Observation and recovery do not repeat a paid submission.

An unresolved Dubbing retry or interrupted archive for the current provider attempt blocks another paid retry across Project and Global. Refresh the current attempt to recover its result and downloads. Older attempts retain their history and fees, and a rejected payment leaves the existing cloud result available. Reopen a moved project if Studio cannot resolve a legacy task link.

Deleting a local recording preserves its job and cloud history. Run dubbing import with taskId in the JSON input to restore the same result while it is available. Use dubbing info to inspect an archive_removed job. Waiting or resuming returns an error until a recording is available.

Resume retries only through their saved request identity. If no attempt matches, use dubbing list/info to find the job. Resume never submits another paid retry. Resume can repeat a free link whose requested cloud task has yet to be bound.

After a recording is published, refreshing its interrupted job restores the published version with its existing files and fee. A partial download resumes only when its resource, validator and byte range can be verified. Studio checks saved file sizes before reusing them and restarts the free download when needed. If Cloud denies access to an optional original or subtitles, import preserves the valid dubbed recording and lists the unavailable assets in the job. Archive media keeps the provider bytes and uses the detected file format. Reusing an archived audio format outside the native upload formats stages a separate WAV copy.

A timeout from a paid request leaves its outcome uncertain. Refresh the saved job before retrying. Cloud deletion and paid retry share a claim for each task. If deletion is interrupted, run the same delete again to confirm the outcome.

A legacy retry stays pending until history shows a new result. An estimated fee or a timestamp appearing for the first time provides insufficient confirmation.

## Studio playground

Audio → Voices → Open Workbench opens the task sidebar: Speech, Dialogue, Voice changer, Transcribe and Dubbing; Voices, Recordings, Templates and Favorites share the same Project/Global archive. Jobs and Cloud recovery track existing requests; switching tools preserves their drafts, and Details & versions edits a section without replacing its original.

## Transcription archive

Scribe v2 saves each transcript with its original audio, requested settings and reported credit cost in Project/Global; Recordings reopens it after reload. A transcription template retains its own source for another project, and items export uses audio for that original or txt/srt/additional provider formats for the transcript.

Choosing an upload saves its source for free before generating or saving a template; sources add accepts up to 90 MB, while Voice Changer generation remains limited to 50 MB. Transcription checkpoints retain the staged source and full Scribe request, so resume observes the existing paid task after a timeout without submitting again.

## The voice loop

For free Gemini 3.8 Flash TTS narration and two-speaker dialogue via the logged-in Google AI Studio speech playground (exporting WAV takes directly into `voice/takes/`), see `.claude/skills/aistudio-tts/SKILL.md` (`speak` / `batch`), then run `voice:align`, `voice:lips`, `voice:assemble`, and `voice:cues` below.

Inside a film, after writing the takes in `src/edit.json` `"takes"`, each with the `"voice"` ID the creator chose (there is no default voice; English Audio Tags in brackets, such as `[tense, hushed]`):

```bash
bun run voice:gen                            # a preview: takes, files, chars, voice, and GenVoice credit balance; sends nothing
bun run voice:gen --yes                      # every take with no audio yet, into voice/takes (spends credits)
bun run voice:gen intro_2 --yes              # that take again, replacing its audio
bun run voice:gen --try intro_2 --takes 3 --yes   # three new tries in voice/try/intro_2_<n>.mp3, the take kept
bun run voice:align                          # word timings (Cohere Transcribe 2 Nano, local, free) for takes without them; voice:gen runs it itself
bun run voice:tighten voice/raw/vo.mp3 voice/takes/vo.wav   # cut interior pauses to 0.05 s (--hold crime=0.15 keeps a longer beat after a word, --hold list#2=0.1 only after its 2nd time; --lead 0.08, --tail 0.25 trim edges; speed/pitch untouched); writes take + words.json
bun run voice:lips                           # lip sync for takes a character says on screen ("by": "steve"); voice:gen runs it itself
bun run voice:assemble [--gap 0.05]       # full_voice.wav, voice.lines, Phrase Bricks in audio.json (auto-enables audio.voice: true)
bun run voice:cues                           # the heard second of every line, word and gap, and the pace
bun run film text fromVoice maxWords=3       # captions of the heard words into text.json ("default" preset, no punctuation, active-word highlight)
```

Never generate voice (any provider, free ones included) until the creator explicitly allows it for this film; until then only write takes and run previews. Without `--yes` every run is a preview, and its `next:` line is the command that spends. Takes of one voice are generated in story order so neighbours share prosody. Which voice suits which film: the `gohans-3js-videos-skills` skill.

A Phrase Brick changed by hand in the studio (moved, cut, muted, faded, filtered, any other field) is kept by `voice:assemble`, a brick follows its take when the take changes length (one moved by hand keeps its distance from its words, in `voice:assemble` and in Studio's "use this take" alike), and a take under a new id gets a brick of its own at the old gain (cuts of takes gone from `edit.json` are printed); Studio's "use this take" lays clips nobody has changed over the whole new take (a mute of every clip carries over) and lists the words it leaves unheard; `--clips` rewrites it, `--gap <sec>` (or `edit.voice.gap`) tightens pauses between multiple takes, and `voice:assemble` auto-enables `audio.voice: true`.

To split an already aligned narration, run `voice:assemble --clips` once. Use `bun run collab read sound` and `bun run collab write sound <file>` to lay several Phrase Bricks over the same `full_voice.wav`: `start` is the source second, `at` the audio-lane second, `length` the played duration, and `rate` the playback rate. `voice:cues --json` reports the words after the clip trims, rates and timeline changes, so the bricks need no new audio files or ASR pass.

To align audio that is not a take of `edit.json` (audition WAVs, a file the creator handed over), run `bun run voice:align <path> [more paths] [--lang en]` in the film. Each finished candidate has a `.words.json` sidecar and can be scored before promoting a take.

For assembled narration, `bun run film text fromVoice` writes `"default"` subtitle preset caption items (punctuation stripped) with per-word `highlight` (`[[sec, wordIndex], ...]`, default active color `#ffe475`, customizable via `highlightColor`; `highlight=false` omits it) on the text layer's clock, after Phrase Bricks, Speed, Freeze and Cuts. It replaces that track (`track=1` keeps titles on track 0); `maxWords` (4), `maxCharsPerLine`, `gapThreshold`, `minDur`, `maxDur` and `gapFrames` set the rows. `bun run voice:cues --text` prints the same rows without writing. For imported voice clips, align a voice-only mix from heard second 0 with the same worker (`mix.wav.words.json` with `words[].{w,s,e}`), then run `bun run voice:cues --text-from-heard <mix.wav.words.json>` for the same highlighted caption output. Merge the desired items with `bun run collab read text` and `bun run collab write text <file>`, then run `bun run render stills --check text`.

## Removing a phrase or its pauses

Use the film engine, not a hand splice of `audio.json`:

```bash
bun run film voice search query="by a car" kind=phrase   # its word indices (voice inspect lists every word)
bun run film voice cut fromWord=10 toWord=12 --dry-run   # the phrase and its picture go: a timing.json cut that text, beds, sfx and voice follow
bun run film voice removePauses minPause=0.45 --dry-run  # the same for every long pause
```

The words are the ones heard on the film, after the narration bricks and `layerKinds.voice`; `--dry-run` prints the ones that would go (`removedText`). Word picks (`wordIndices`, `fromWord` `toWord`) that a timing cut or a brick trim cannot remove exactly write nothing; `from` `to` removes that time, whatever is said there. A brick placed twice takes both copies of a word: cut one with `from` `to` set to that search match's `scene` seconds.

`voice lift` leaves the picture running: it trims the narration bricks to silence that span and deletes the keys, captions, beds and sounds in it. Where the voice is not on narration bricks, lift and lane cuts leave it playing and `warnings` says so. A speech cut takes the beds with it and lists each join in `joins` (bed, heard second): listen there, a music bed jumps. Caption rows keep their old text, so after a cut run `bun run film text fromVoice` (it replaces that caption track; `track=` picks it). None of these moves seconds written as constants in `src/*.ts`, so then run `bun run voice:cues` and `bun run check`.

## Reading pace

| `voice:cues` shows        | Meaning                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `pace` about 120-160 wpm  | A narrated documentary's pace                                                                                            |
| An `x` after a line's wpm | The narration follows the picture's Speed or Freeze there (`timing.json` `layerKinds.voice`); over about 1.1x words blur |
| A word's seconds          | Heard seconds: where to put a cut, a sound or a title on that word; `bun run at` converts to scene seconds (`--scene` back)               |

## Production and sync notes

- **AI Studio TTS (`gemini-3.8-flash-tts`)**: For audited voices, `style`/pace levers, `<...>` vocal tags, `/IPA/` pronunciation, and audition traps, read `.claude/skills/aistudio-tts/references/voice-casting-and-direction.md`.
- **Contiguous vs multi-take**: For short films (`<= 60s`), generate the full script in one contiguous pass to keep timbre and pitch floor uniform, then slice into scene-anchored Phrase Bricks at true silent troughs (`<= -70 dBFS`) with `10–15ms` fades. For long-form (`> 60s`), use beat-anchored takes with one frozen `style` and `temperature`.
- **Shorts pace by cutting pauses, never by speeding up**: The creator's hand-cut Shorts (doghouse-offset-door, cant-sleep-at-night) keep the reading speed and leave pauses of only 0.05 to 0.09 s. For a take the creator hands over, align it (`bun run voice:align <path>`), run `bun run voice:tighten <take> voice/takes/<id>.wav` (defaults: `--keep 0.05`, `--lead 0.08`, `--tail 0.25`; pass `<= 0` to disable edge trims; original file untouched), then `voice:assemble`, whose `next:` line says how this film follows the take: `bun run beats voice <words.json>` for cue rows (accepts both `voice/takes/<id>.wav.words.json` and `voice:cues --json` / `voice_map.json` directly, and emits active-word `highlight` on generated captions), or `beats fit` for a built picture. Do not raise `rate` to make narration faster: the creator hears it as a chipmunk voice. The film ends with the voice: 0.15 to 0.25 s after the last word and no silent outro (`beats` writes that `end` itself; for a hand-timed film set `end` in `src/edit.json`, and `bun run check` warns when the picture runs on).
- **Best parts of several takes**: Do not splice by hand. `bun run voice:tighten voice/raw/c.mp3:0-12 voice/raw/a.mp3:13-107 voice/takes/<id>.wav` stitches inclusive word-number ranges (from each take's words.json, first word 0) at the quietest point of the pauses, keeps the untightened join as `<id>.joined.wav`, and writes the tightened take with its words.json.
- **New take for a picture that is already built** (no `src/beats.json`): `bun run voice:assemble`, then `bun run beats fit renders/live/voice_map.json [--pin scene=heard]` writes `timing.json` speeds so each phrase lands on the new words; fit before assemble gives the same film, and a newer take runs the same way. What the picture was timed to is kept in `src/built.words.json` in scene seconds (taken from the voice on the film before it first changes, by `voice:assemble`, Studio or the fit; delete it only after re-timing the scene code to another take). The voice keeps its own clock; sfx, captions, overlays and grades follow the picture; beds keep their speed while their `from`/`to` move with it. Picture cuts stay and `edit.json` `end` is left alone. Narration clips cut by hand for the old take need `voice:assemble --clips`. `voice:assemble` and `beats fit` end with a `WARN` naming the words of the take the film will not play: cut from the narration clips, muted, or (fit) after the picture's end, with the `end` that keeps them. A cut made on purpose stays a warning.
- **Keep Phrase Bricks natural**: Run `bun run voice:align` and `bun run voice:assemble --clips` once before splitting Phrase Bricks manually in `audio.json` (`--clips` resets manual brick splits and clip filters). Aim for `rate: 1.0`; keep formant-preserving Rubber Band R3 adjustments within `<= ±5%`, otherwise tighten the script and regenerate.
- **Listen directly and protect tails**: Always listen directly to generated takes and `sound/mix.wav` (`read_file` on WAV)—metrics and ASR word timings alone miss subtle slurs and truncated final syllables. Avoid aggressive tail silence-cropping (`trimTail`) without checking the last ~300ms RMS.
- **Word timing model**: `voice:align` (and `voice:gen` alignment) runs Cohere Transcribe 2 Nano under `gpu.lock` (`minFreeVramMb = 2000`), checks WDDM free VRAM via `nvidia-smi` before touching CUDA (falling back to `torch.cuda.mem_get_info()` only when `nvidia-smi` is unavailable), and automatically falls back to CPU when free VRAM is below `1500 MiB` or on CUDA OOM (cleaning up via `gc.collect()` + `torch.cuda.empty_cache()` after exiting the `except` block; set `ASR_DEVICE=cpu` to run on CPU and bypass `gpu.lock`). Its word edges land within 50 ms of hand labels for 9 in 10 words, it writes no words over music or silence, and it hears only ar de el en es fr it ja ko nl pl pt vi zh (a take in another language fails with that list).
- **Mix headroom**: Avoid stacking high `voiceGain` with high `drive` (which crushes master `PLR`); pull down and duck beds (`duck: 3–5`) to keep voice separation cleanly above 15 LU with healthy dynamics.
