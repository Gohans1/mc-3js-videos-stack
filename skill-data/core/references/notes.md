# The creator's notes

The creator pins repair feedback or reference cues to a video frame. For repairs, the AI submits proof and a self-score, then the creator scores the result.

## The note loop

Inside a film:

```bash
bun run notes                                # full note text and replies, oldest first, 15 per page, all states
bun run notes --purpose feedback --state open --page 2   # to-fix notes, page 2
bun run notes --state fixing                 # active repairs and elapsed time
bun run notes --type sfx --near 0:12 --within 1.5 --json  # SFX within 1.5 seconds of the recorded time
bun run notes --type transition --rating 8 --ref-direction more  # combined feedback filters
bun run notes --type transition --review-rating 7 --state open  # fixes sent back with a score of 7
bun run notes --type transition --type motion-blur --key-action yes  # require both topics and a key action
bun run notes --purpose reference --ref-template match-transition --rating 10 --video "references/original.mp4"
bun run notes --state check --ai-rating 9     # fixes the AI scored 9
bun run notes --from 0:10 --to 0:20 --sort film-reverse   # latest recorded second first; film for earliest
bun run notes --since 2026-11-01 --until 2026-11-07 --sort newest  # creation dates in UTC
bun run notes 3                              # one in full: where they tapped, the words, actions, version, pictures
bun run notes --shot 3                       # detailed view for one shot, still paginated
bun run notes --shot 3 --json                # selected notes, total and page metadata, without Jev
bun run notes --deleted                     # recoverable deleted notes; --json works here too
bun run note restore mw6hr1fm                # restore by the stable ID from the deleted list
bun run note claim 3                          # claim before editing and start the timer
bun run at '#3'                              # where note 3 is heard now, and every row there
                                             # fix it, then look at the new frames (references/review.md)
bun run render clip --span 40,44              # just the stretch you changed: done takes its After picture from it
bun run note done 3 --rating <score>                # open the printed picture to check the fix
bun run note done 3 --rating <score> --after img.png --cam 2,3,8,0,1.5,0,50 --t 4.2   # custom camera/time if moved
bun run note done 3 --rating <score> --no-after "Audio-only level change"  # reason when a picture says nothing
bun run note ask 3 "your question"           # unsure what they want: the question waits the same way
bun run note release 3                        # return unfinished work to open
bun run note learned 3 "the rule, where kept"   # for a note they asked you to remember, once the rule is kept
```

Everything a note does not name stays as it was. For a note that changes the picture: before editing, `bun run render stills --at` the note's second and one on each side, and copy renders/still_*.jpg into renders/before-3/ (the note's number), emptied first; after the fix, render the same seconds and run `bun run sheet blind renders/before-3`: a neighbour not listed as same changed. Notes already done on those seconds must still hold.

For `bun run note done`, assess your fix on a 0–10 scale and pass `--rating`. Without `--after` or `--no-after`, `done` stores the frame of `renders/draft_video.mp4`, or else of the newest current `renders/span_*.mp4`, at the note's heard second (the one `bun run at '#N'` uses) and prints its path: open it. It refuses, naming the `--span` to render, when neither covers that second with the current code, timelines and assets; spans drawn with `--hide`, `--isolate`, `--list`, `--inspect`, `--entry` or `--lab` never count. When only sound changed since the claim (audio files, or an `audio.json` without narration), it asks for `--no-after`. Give your own `--after` for a free-camera note or a target that moved, and `--no-after "<reason>"` when the fix is non-visual. Running `done` again while the fix still waits for the check replaces it and keeps the earlier one in the history. `note edit` does the same and carries over what you do not name. If the saved angle no longer frames the fix well, use `bun run render stills --inspect px,py,pz,lx,ly,lz,fov --at <s>`, then pass `--cam px,py,pz,lx,ly,lz[,fov] --t <s>` with the After image. The After button applies that view in Studio.

Click the video in Studio Compare or Studio Lite to pin feedback at that frame. Lite opens the feedback form beside the pin. Select any number of topics, one rating (1–10), one reference direction (More like ref or Less like ref), and optionally Key action. Select an active field again to clear it. A note can contain text, selected fields, or both. Use Key action to mark the moment the voice script should emphasize and name the action when it needs context.

In desktop Studio, “Not sent. Kept locally.” marks a rejected note still in this browser. Other notes can sync, and correcting a rejected creation sends it again.

Studio and Lite reuse each queued note update's idempotency key until acknowledged. Lite keeps pending writes across tabs and reloads. A repeated creation request keeps the original note and its media, including when the note has since been deleted.

Choose an original reference video in the video selector to start in Reference focus, or press G in the composer to switch modes. Work on higher priorities first and match a 10/10 cue as faithfully as possible. The topic and template identify the detail to match. Use reference cues as production guidance.

Lite shows notes in a resizable left panel at 896px and wider. Drag the divider or use Left/Right while it is focused. Narrow views hide the list and keep feedback available by tapping the picture or using Add note on the video toolbar.

Lite's Sort menu offers Newest first by creation date and two timeline orders. Oldest first is the default and groups notes by status, with fixes awaiting a score at the top.

In Lite, click a note thumbnail to jump to its original timestamp or click its magnifier for Before/After. The toolbar pin toggle hides saved overlays on the video while keeping note cards and timeline markers visible. The video picker puts secondary renders and references under Other versions and test clips. Lite remembers volume and mute in the current browser.

Lite defaults to a lower-bitrate preview when available. Original switches to the source for closer inspection. Data saver switches back at the same timecode. Lite remembers your choice in the current browser across videos, retries, and page reloads.

Topic keys after tapping the frame: Q Acting, W Camera movement, E Focus / blur, R Emotion, T Transition, A Camera angle, S SFX, D Motion blur, F Assets & sets, C Clipping, L Lighting. Digits 1–9 set the rating and 0 sets 10. G switches Reference focus. Use the Note button or click the text field to type those keys as text.

Text output labels the saved feedback fields. JSON returns all topics in `types`, with `type` retained for older consumers as the first topic or `normal`. Combine filters before pagination; repeated `--type` requires every listed topic and `--type normal` matches notes with no topics.

Work through `bun run notes --purpose feedback --state open` oldest first, one note at a time. Run `bun run note claim ID` before editing and re-read page 1 for the next unclaimed repair. `note done` stops the clock and records that attempt's elapsed time. Use `note release ID` if you stop without a fix. A question returns the note to the creator and stops any active timer.

In Studio and Lite, fixes awaiting a score appear first with the creator's original score and the AI self-score. Only the creator's review score determines approval. A score of 9–10 approves and 1–8 reopens the note with its feedback. AI questions wait for a direct answer.

AI self-scores are display-only. They appear in red through 4, amber from 5 to 8, and green from 9 to 10.

The static track below a note's time shows its position within the full video or recorded clip. The time button still jumps to the note.

`--rating` filters the original rating or reference priority, `--ai-rating` the latest AI self-score, and `--review-rating` the latest creator score. `bun run notes ID` shows the history. JSON includes `claimedAt` and `elapsedMs` while fixing, `fixes[].work` for finished attempts, `fixes[].rating` for AI scores, and `fixes[].review` for creator scores.

The Notes filters combine topics, scores, purpose, template, state, and time ranges. They also control the colored markers on the timeline. Review dots on video are off by default. Enable them in Studio Settings → View → Overlays & Scopes or Lite's Note overlays menu to show pending scores. Hover a dot to pause its fade and see a compact Before/After preview, or click it to reveal its note card. Hover the card's proof for a larger preview. Click Before or After to open its source and time, then press Ctrl+Z to return to the previous view.

## States

| State    | Meaning                                                                                                         |
| -------- | --------------------------------------------------------------------------------------------------------------- |
| `open`   | Repair ready to claim                                                                                          |
| `fixing` | Repair claimed and timer running                                                                              |
| `check`  | A fix awaits a score or an AI question awaits an answer                                                        |
| `done`   | The creator scored the fix 9–10 or approved it before ratings were introduced                                   |
| Reopened | A score of 1–8 or the creator's follow-up returns the note to `open` and adds its feedback to the thread        |

A reopened note tags its index line (`[back to you]` or `[back to you: reworded]`, brought to the top with `--sort back`) and heads its detail with why it is back (`BACK TO YOU: the creator answered` or `reworded it after your answer`); its thread reads in the order things happened. Filters apply before paging. Use the next-page command in text output or `nextPage` in JSON with the same filters.

`#N` counts every note ever written, the ones the creator deleted too: a number never moves to another note, and answering a deleted one says so. The answer prints `#N id "words"`: check it is the note you meant.

In JSON, recordedTime is the saved playback second. Use bun run at ID for the current position after timing edits.

When Studio is closed, run note writes one at a time. With Studio running, the commands send writes through Studio.

Use Jump to frame on a single-note toast and Back to previous frame in the player. Review can copy a link to that note in the same Studio.

Notes pinned or drawn with Studio's Compare button active (watching `renders/reference/*_vs_*.mp4` / `*_sbs.mp4`, renders, or reference videos) save the video's frame, crop, and strip plus `compareVideo` metadata and panel side (`REF` / `OURS`), surfaced in `bun run notes` and `bun run notes ID`.
For a partial clip, use Jump to enter the recorded span before adding feedback.
The note's video badge opens its original file at the recorded time. Notes on a standalone reference use that video's clock and have no film shot; REF/OURS comparisons can still carry film-shot context. `bun run at ID --json` returns the standalone note's file and file-relative second in `note.reference`. Review Room can compare against another selected video of the same category and layout.

Studio shows a toast when a note is answered or approved elsewhere. With AI activity on, the note or its tab lights up, and desktop notices have their own row at the bottom of Studio.

Timeline edits light their tab and the affected track or clip where Studio can identify it. Open AI activity history for the file or command. Resolution toasts and activity sound chime default to ON and can be toggled in Settings.

## Lessons: what a note teaches

In Lessons > AI Inspector, Note for AI shows the note payload sent to the AI, Extracted lessons shows snippets pulled from the deck, and More views opens the Jev payload. Preview is free, and re-selecting a file restores an excluded lesson file.

Enable Jev calls and click Run Jev to send the request (paid routes may incur charges). Save CLI settings writes the configuration to notes/lessons-config.json; turn off Allow Jev from the notes CLI so the CLI uses only cached picks.

`bun run notes ID` names the files in both this film's `lessons/` and the repo root's `../../lessons/` (every film's, including nested `.md` subfolders) that Jev picks for the note's words and the creator's answers, each with its headings by line: open the lines you need. When the creator asks to remember a note (Remember: this film, or every film), keep the rule where it lasts: in code if it can be (a default, or a check that fails), else in the film's `src` or `lessons/<topic>.md` for this film, and `../../lessons/<topic>.md` for every film (nested `folder/file.md` names using letters, digits, `-` and `_` appear in the studio too). Jev reads paths, frontmatter and headings by default; Inspector controls which content is included. Then `bun run note learned ID "the rule, where"`; the creator sees it on the note.

Never edit `notes/notes.jsonl` by hand. A note keeps the second it was written at; a later Speed or Freeze edit moves where it is heard, and `bun run at '#N'` works that out.
