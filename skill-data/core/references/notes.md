# The creator's notes

The creator pins repair feedback or reference cues to a video frame. For repairs, the AI checks its own work, hands in a Before and After picture, and the note is done. When a note wants options, the AI sends pictures first and the creator picks.

## The note loop

Inside a film:

```bash
bun run notes                                # open notes: those given back first, then fresh ones, each as written; full text and replies, 15 per page
bun run notes --state all                    # every note, done ones too
bun run notes --purpose feedback --page 2     # to-fix notes, page 2
bun run notes --state fixing                 # active repairs and elapsed time
bun run notes --type sfx --near 0:12 --within 1.5 --json  # SFX within 1.5 seconds of the recorded time
bun run notes --type transition --rating 8 --ref-direction more  # combined feedback filters
bun run notes --type transition --type motion-blur --key-action yes  # require both topics and a key action
bun run notes --purpose reference --ref-template match-transition --rating 10 --video "references/original.mp4"
bun run notes --state check                  # what waits for the creator: a question, or pictures to choose from
bun run notes --from 0:10 --to 0:20 --sort film-reverse   # latest recorded second first; film for earliest
bun run notes --since 2026-11-01 --until 2026-11-07 --sort newest  # creation dates in UTC
bun run notes 3                              # one in full: where they tapped, the words, actions, version, pictures
bun run notes --shot 3                       # detailed view for one shot, still paginated
bun run notes --shot 3 --json                # selected notes, total and page metadata, without Jev
bun run notes --deleted                     # recoverable deleted notes; --json works here too
bun run note restore mw6hr1fm                # restore by the stable ID from the deleted list; takes several IDs
bun run note claim 3                          # claim before editing and start the timer
bun run at '#3'                              # where note 3 is heard now, and every row there
                                             # fix it, then look at the new frames (references/review.md)
bun run render clip --span 40,44              # just the stretch you changed: done takes its After picture from it
bun run options 3 renders/options/list.json   # the note "wants 5 pictures": send those first (see Options)
bun run note done 3                           # open the printed picture to check the fix
bun run note done 3 --after img.png --cam 2,3,8,0,1.5,0,50 --t 4.2   # custom camera/time if moved
bun run note done 3 --no-after "Audio-only level change"  # reason when a picture says nothing
bun run note ask 3 "your question"           # unsure what they want: the question waits the same way
bun run note release 3                        # return unfinished work to open
bun run note learned 3 "the rule, where kept"   # for a note they asked you to remember, once the rule is kept
```

Everything a note does not name stays as it was. For a note that changes the picture: before editing, `bun run render stills --at` the note's second and one on each side, and copy renders/still_*.jpg into renders/before-3/ (the note's number), emptied first; after the fix, render the same seconds and run `bun run sheet blind renders/before-3`: a neighbour not listed as same changed. Notes already done on those seconds must still hold.

`bun run note done` closes the note: nobody scores the fix, so the After picture is the proof that you looked. Without `--after` or `--no-after`, `done` stores the frame of `renders/draft_video.mp4`, or else of the newest current `renders/span_*.mp4`, at the note's heard second (the one `bun run at '#N'` uses) and prints its path: open it. It refuses, naming the `--span` to render, when neither covers that second with the current code, timelines and assets; spans drawn with `--hide`, `--isolate`, `--list`, `--inspect`, `--entry` or `--lab` never count. When only sound changed since the claim (audio files, or an `audio.json` without narration), it asks for `--no-after`. Give your own `--after` for a free-camera note or a target that moved, and `--no-after "<reason>"` when the fix is non-visual. On a done note, `note edit` changes the fix you handed in, carries over what you do not name and keeps the earlier one in the history. The creator reopens a fix they do not like. If the saved angle no longer frames the fix well, use `bun run render stills --inspect px,py,pz,lx,ly,lz,fov --at <s>`, then pass `--cam px,py,pz,lx,ly,lz[,fov] --t <s>` with the After image. The After button applies that view in Studio.

## Options

A note tagged `[wants 5 pictures to choose from]` (or `[wants pictures …]`: as many as make sense) asks for pictures or short videos before the fix; `note done` refuses it until the creator picked. "Give me 10 options" in chat is the same wish: send them on the note it is about, or with `--ask` when there is none, so that each keeps its number, picture and values; pictures in chat do not. Send options unasked too when pictures ask better than words: camera angles, colours, characters, sets, light. Use a video for what only motion shows (a move, a cut, timing, an effect); one list may hold both.

1. Claim the note, then make each option its own answer to it, at the note's second and framing unless those are the question. How many: as many as the creator says. Where they say none or are away, 4 pictures or 3 videos are where you start, and you decide: fewer or more, as the question needs. Not sure? Take those. Nothing refuses another number, so never pad. Make drafts only: `bun run render stills --at` that second (`--no-bake` when the light is not the question), never `poster` or `final`. For a video render only the seconds in question, at most 10: `bun run render clip --span 40,43`, then copy `renders/span_40-43.mp4` under a name of its own. Write every option's values in its `make`: whoever builds the pick, perhaps another session, knows only that. The film as it was is never an option: it is the Before that stands beside them. Option 1 is the one you would take. When it is little work, or you go on with it, build it into the film first, finished as a fix would be: a creator who likes it only keeps it. When drafts are enough to choose from, leave the film alone and build what they pick.
2. Open every picture and video, and drop the ones you would not defend.
3. Write the list, then run `bun run options ID <list.json>` (`--help` shows a list; 1 to 20, each with `name`, `why` and, unless there is nothing to see, `picture` or `video`; `make` on every one that is not in the film). Its order is your ranking, in every round and also after their answer: 1 the one you would take, 2 what they would most likely take if not 1, the last the weakest; `why` says what puts one before the next. An option 1 that is in the film has `did`, what you changed for it, and its picture is a frame of the film as it is now. Without `did` it is a draft like the others, and a pick of it comes back to you to build. Pictures are copied to notes/img, at most 1280 px long, so the originals may go; a video is stored small, silent and at 30 fps.
4. Give the creator the printed link: it opens these options, on the phone too. `bun run notes --wait 60` in the background ends when they chose.
5. An option 1 with `did` kept: the note is done, with `did` as its fix and the option's picture as After. Anything else comes back to you: `bun run notes ID` shows the pick, their words and the `make` of each option. Several picked: put together what goes together, else send the next round from those. When they pick one and want more of it ("6, but 10 camera angles of it", with or without `/image 10`), send the next round on the same note, made from the `make` of the pick and changing only what they ask; picks of earlier rounds stay listed. Otherwise put what they picked in the film, in place of option 1 if that was there, and close the note with `note done` as any fix. "None of these" comes with words that say what they want instead: fix it that way. "No option picked" comes with drawings or pictures alone: they say it. The creator may also add pictures of their own and draw on your options: open every path under their answer, the marked copies first. What belongs to a video names its second (0 is where the clip starts) and has the frame of that second with the marks on it.

Sending again before they choose replaces what they see. Every round stays on the note, and there may be as many as it takes: when what they sent back still collides or leaves something to decide, send options or ask again.

The creator can take back what they pressed, also after you claimed the note. A command then refuses with "the creator took back what you work from": stop, put the film back as it was before your claim, and read `bun run notes ID` again.

`--heavy "every shot of the house again"` marks a choice that costs much to turn back, and says what it costs. The creator sees it in the list and where they choose, before they do. Leave it out of ordinary ones, so that it keeps its meaning.

`--text "one short sentence"` puts your words over the options. The pictures are the proof of the work, so write only what they cannot show, and mostly nothing.

### Asking without a note

`bun run options <list.json> --ask "Which house does he live in?"` asks something nobody wrote a note about: at any time, and also before there is anything to play. It is a note of yours with the same list, ranking and answers as above. `--t 12.5` only when it is about one moment; then `--before <picture>` shows the film as it is now beside the options, and it is needed while none of them is in the film. `--heavy`, `--text` and `--against` work as on a note. Go on after sending: with option 1 when you built it, else with other work. Every answer but keeping a built option 1 comes back as an open note: claim it, build their pick, and hand it in with `note done`.

## What needs the creator

A fix goes straight to done. Only what you send reaches the creator, all in one place, "Needs you" in Blood Studio, in the order of the film: options they asked for, a doubt, a collision, and what you ask of your own, which comes first when it is about no moment. There they keep an option 1 that is in the film, which closes the note, or send it back with picks, words, pictures and drawings, which makes it yours again.

A doubt needs your best guess, not only a question: build it, then send it with the other readings as options, or alone. `note ask` is for what you cannot build before you know.

A collision is a note and something that must always be so that no fix can meet together; when one can, do that and hand it in. Else, on the very note you are fixing: build the way you would take, make the others worth seeing, then `bun run options ID <list.json> --against 31` (numbers or ids, several with commas). Mark every option that gives the Always or rule up with `"breaks": true`. One option is enough when there is only one good way. If they choose a breaking one, Studio offers them to edit or delete the Always; it is theirs, so leave it alone.

What waits is yours to keep right, whether the creator or you wrote the note: `bun run notes --state check` lists it, `bun run options ID` sends again in place of what they see (`bun run note ask ID` only in place of an earlier question), `bun run note edit ID "new words"` rewords the note, and `bun run note delete ID [ID ...]` takes it away when nobody has to answer it any more (`bun run note restore ID [ID ...]` brings it back). Say so when you deleted a note of theirs. Open and done notes of theirs stay theirs.

## What must always be so

Besides notes to fix there are two that stay: `always`, what must be so at one moment (the scene starts on the word "so"), and `rule`, what holds in the whole film. Nothing is claimed or done on them. `bun run note claim` tells what bears on the note you take: what is always so within 3 s with its picture, those within 6 s by number and distance, nearest first, and every rule. Read the ones a little further away when your change could reach them. Weigh them as a person would: a newer note that asks for something else wins, and say so when you change what an `always` holds.

Working on the film without a note, read them first: `bun run notes --purpose always` and `bun run notes --purpose rule`. `--state` leaves them out.

An `always` can come out of a note to fix: they press Always on a done note, choose an option with it, or write a note with both Fix and Always on. The last two take effect when you hand in the fix: nothing else to do. It is a note of its own that names the one it came from (`from note`); `bun run notes ID` of that one tells what was done. When the creator has that one fixed again, the same `always` takes the new state; until then claims and lists say not to protect the old one.

Both are the creator's. Write, change or delete them only when they ask you to: `bun run note always`, `rule`, `edit` and `delete` (`bun run note --help`). A rule has words only.

## Where the creator writes

`bun run studio --detach` opens Blood Studio, one server for every film, on the computer and through Tailscale on the phone. It prints the links of this film; its list of films has both links for each, films that wait for the creator first. Give the creator the link of the film you work on.

There they tap the picture or press Note, write, draw and add pictures. `/` in the words offers commands and their values, and the Options button does it without typing: `/image 5` asks for five pictures to choose from, `/video 3` for three short videos, `/image` or `/video` alone leaves the number to you (a note may be nothing else: its moment, frame and drawing are the subject), `/quality draft|high|final|max` says how fine to render the pictures (720p, the default, to 2160p); a video is always a draft. `/lesson` offers the files of the repo’s `lessons/` (subfolders too) by title, and any words of the title or path narrow them; the note then holds `/lesson hook/first.md`, and may hold several or nothing else. In the note they stand in backticks; they are wishes to you, never text for the film, and claim says what each asks of you. A chosen lesson is the creator’s request, not a hint: `note claim` and `notes ID` print the whole file as it is now between BEGIN and END (`requestedLessons` in `--json`), and say MISSING when it was renamed or deleted; then find it or ask, never go on without it. Fix, Always and Rule over the words say what the note is for; Fix and Always can both be on (fixed first, then it stays so), Always needs no words, and Rule stands alone and has words only. A done card has Always too. Choosing shows the options beside the film before, as a grid and one at a time; a click shows an option large and makes it the choice. A right click (Space, or a long press on the phone) selects several instead, which nothing but another one changes: a click then only shows (on the phone a tap selects and the eye shows), and Esc, Stop selecting or taking the last one away ends it. A drag on the large picture draws. The large one of a video plays over and over without sound; a click stops it, and a drag on its time line goes to a second. The blue button names what it sends: option 1 untouched keeps it, words and drawings go along with the choice, and "None of these + comments" sends them without one. Every press that sends or deletes can be taken back from the message in the bottom left corner.

In the full Studio, click the video in Compare to pin feedback at that frame. Its form also has topics, a rating (1–10), a reference direction (More like ref or Less like ref) and Key action; a note can contain text, selected fields, or both. Use Key action to mark the moment the voice script should emphasize and name the action when it needs context. It shows that a note has options, and they are chosen in Blood Studio.

In desktop Studio, “Not sent. Kept locally.” marks a rejected note still in this browser. Other notes can sync, and correcting a rejected creation sends it again.

Both studios reuse each queued note update's idempotency key until acknowledged. A repeated creation request keeps the original note and its media, including when the note has since been deleted.

In the full Studio, choose an original reference video in the video selector to start in Reference focus, or press G in the composer to switch modes. Work on higher priorities first and match a 10/10 cue as faithfully as possible. The topic and template identify the detail to match. Use reference cues as production guidance.

Topic keys of the full Studio after tapping the frame: Q Acting, W Camera movement, E Focus / blur, R Emotion, T Transition, A Camera angle, S SFX, D Motion blur, F Assets & sets, C Clipping, L Lighting. Digits 1–9 set the rating and 0 sets 10. G switches Reference focus. Use the Note button or click the text field to type those keys as text.

Text output labels the saved feedback fields. JSON returns all topics in `types`, with `type` retained for older consumers as the first topic or `normal`. Combine filters before pagination; repeated `--type` requires every listed topic and `--type normal` matches notes with no topics.

Work through `bun run notes --purpose feedback --state open` from the top, one note at a time: what the creator gave back comes first, since the film may still hold what they did not take. Where two notes disagree, their latest words win, by the times shown, not by the note numbers; still unclear, `bun run note ask`. Run `bun run note claim ID` before editing and re-read page 1 for the next unclaimed repair. `note done` stops the clock and records that attempt's elapsed time. Use `note release ID` if you stop without a fix. A question returns the note to the creator and stops any active timer.

The static track below a note's time shows its position within the full video or recorded clip. The time button still jumps to the note.

`--rating` filters the original rating or reference priority. `bun run notes ID` shows the history. JSON includes `claimedAt` and `elapsedMs` while fixing, `fixes[].work` for finished attempts, `wantsOptions` (0: the number is yours) and `rounds` with the options and picks. Fixes scored before options took over keep `fixes[].rating` (AI) and `fixes[].review` (creator); `--ai-rating` and `--review-rating` still find them.

The Notes filters of the full Studio combine topics, scores, purpose, template, state, and time ranges. They also control the colored markers on the timeline. Hover a card's proof for a larger preview. Click Before or After to open its source and time, then press Ctrl+Z to return to the previous view.

The microphone button in a note's field writes down what they say. Every recording is kept with its sound, also when its text never came or the note was closed: at the repository root `bun run speech` lists them, `bun run speech text|again|path <id>` prints the text, has Google listen once more, or prints the sound files. Words that make no sense in a spoken note: listen to the sound before you ask.

## States

| State    | Meaning                                                                                                         |
| -------- | --------------------------------------------------------------------------------------------------------------- |
| `open`   | Repair ready to claim                                                                                          |
| `fixing` | Repair claimed and timer running                                                                              |
| `check`  | Waits for the creator: an answer to an AI question, or a choice among options                                  |
| `done`   | The fix is handed in with its After picture, or the creator marked the note done                                |
| Reopened | The creator's pick, answer or follow-up returns the note to `open` and adds it to the thread                   |

A reopened note tags its index line (`[back to you]` or `[back to you: reworded]`, at the top of the list unless another `--sort` is asked for) and heads its detail with why it is back (`BACK TO YOU: the creator answered` or `reworded it after your answer`); its thread reads in the order things happened. Without `--state`, every filter looks at open notes only and a `Not listed` line (`notListed` in JSON) counts the matches in other states; to search old notes add `--state all`. Filters apply before paging. Use the next-page command in text output or `nextPage` in JSON with the same filters.

`#N` counts every note ever written, the ones the creator deleted too: a number never moves to another note, and answering a deleted one says so. The answer prints `#N id "words"`: check it is the note you meant.

In JSON, recordedTime is the saved playback second. Use bun run at ID for the current position after timing edits.

When Studio is closed, run note writes one at a time. With Studio running, the commands send writes through Studio.

Use Jump to frame on a single-note toast and Back to previous frame in the player. Review can copy a link to that note in the same Studio.

Notes pinned or drawn with Studio's Compare button active (watching `renders/reference/*_vs_*.mp4` / `*_sbs.mp4`, renders, or reference videos) save the video's frame, crop, and strip plus `compareVideo` metadata and panel side (`REF` / `OURS`), surfaced in `bun run notes` and `bun run notes ID`.
For a partial clip, use Jump to enter the recorded span before adding feedback.
The note's video badge opens its original file at the recorded time. Notes on a standalone reference use that video's clock and have no film shot; REF/OURS comparisons can still carry film-shot context. `bun run at ID --json` returns the standalone note's file and file-relative second in `note.reference`. Review Room can compare against another selected video of the same category and layout.

Studio shows a toast when a note is done, has a question or has pictures to choose from. With AI activity on, the note or its tab lights up, and desktop notices have their own row at the bottom of Studio.

Timeline edits light their tab and the affected track or clip where Studio can identify it. Open AI activity history for the file or command. Resolution toasts and activity sound chime default to ON and can be toggled in Settings.

## Lessons: what a note teaches

In Lessons > AI Inspector, Note for AI shows the note payload sent to the AI, Extracted lessons shows snippets pulled from the deck, and More views opens the Jev payload. Preview is free, and re-selecting a file restores an excluded lesson file.

Enable Jev calls and click Run Jev to send the request (paid routes may incur charges). Save CLI settings writes the configuration to notes/lessons-config.json; turn off Allow Jev from the notes CLI so the CLI uses only cached picks.

`bun run notes ID` names the files in both this film's `lessons/` and the repo root's `../../lessons/` (every film's, including nested `.md` subfolders) that Jev picks for the note's words and the creator's answers, each with its headings by line: open the lines you need. Those the creator chose with `/lesson` are printed whole instead. When the creator asks to remember a note (Remember: this film, or every film), keep the rule where it lasts: in code if it can be (a default, or a check that fails), else in the film's `src` or `lessons/<topic>.md` for this film, and `../../lessons/<topic>.md` for every film (nested `folder/file.md` names using letters, digits, `-` and `_` appear in the studio too). Jev reads paths, frontmatter and headings by default; Inspector controls which content is included. Then `bun run note learned ID "the rule, where"`; the creator sees it on the note.

Never edit `notes/notes.jsonl` by hand. A note keeps the second it was written at; a later Speed or Freeze edit moves where it is heard, and `bun run at '#N'` works that out.
