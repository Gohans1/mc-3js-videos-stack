# Live Studio, seen from outside

What Live Studio and Live Studio lite do, recorded from the original, and a player that checks another implementation against it. The player knows ports, folders and command names, never the code behind them.

## Run it

```bash
( cd player && . ./env.sh && blood build -o player.exe )
( cd fixture/bin && . ../../player/env.sh && blood build -o netstat.exe && cp netstat.exe tailscale.exe && cp netstat.exe git.exe )
bash fixture/make-mc-sounds.sh            # the stand-ins for the Minecraft sounds, once
bash play.sh replay                       # every scenario against the subject
bash play.sh replay ui-lite-keys cli-notes
bash play.sh replay -- --subject subjects/port.json
player/player.exe help                    # list, coverage, gaps, time
bash proof/run.sh                         # shows that small changes are noticed
```

`play.sh` plays one scenario at a time and waits for 3 GB of free memory before each, or for the check that `SPEC_MAY_RUN` names. A full replay takes about two hours. Everything it starts runs at Idle priority.

To make every recording, comparison, proof and timing in one go, with pauses while somebody uses the computer: `E:/mc-webgpu/scratch/live-studio-spec/run/run-all.ps1` (`-List` shows what is left).

## Test another implementation

Copy `subjects/original.json`, change `root`, `film`, `ports`, `commands` and `env`, and set `"goldens": ["golden-without-minecraft"]`: the port has no Minecraft except its sounds (`docs/port/live-studio/out-of-scope.md`). Add `"not_compared": ["cli-help/skills-*/stdout"]`: those guides are `skill-data`'s text, which its own category rewrites. One line of `help` differs on purpose too: `baku`, reworded on `blood-port`. Nothing else knows the implementation.

- Both films, home, vault and shared stores are emptied and copied from `fixture/` before every scenario. **Never point a subject at a real film.** `root` is a copy of its own, whose `films/` holds only `spec-film` and `other-film`. Check before the first run, and after every change of the subject: `bun guard.mjs <folder everything must be in> subjects/port.json`. It refuses any folder, link or variable that leads outside, and any other film in `films/`.
- `fixture/bin` stands in for `netstat`, `tailscale` and `git worktree list`, so a run neither lists nor touches this computer's other studios, routes and checkouts. Keep `SPEC_WORKTREE={root}/films`: the ports list shows that folder's name.
- Pictures are drawn in software: no scenario uses the graphics card or its queue.

## Another frame

The full studio and lite become rooms of Blood Studio, so three things may differ and nothing else: the frame around the controls, when something is loaded, and how long it takes. A subject that says so gets them compared apart:

```json
"frame": {
  "full": { "path": "/?film=spec-film", "acts": [{ "click": { "role": "button", "name": "Edit" } }] },
  "lite": { "path": "/?film=spec-film" },
  "left_out": ["button \"Zoom to fit\"*"]
}
```

- `path` and `acts` are the way from the server's address to what the original shows at `/`: open the editor, ask for the live picture. A film's address and the names of those buttons are the implementation's own; the ones above are examples.
- Still compared: every control's role, name, state and value, what comes and goes after each action, every changing request, every file written, every error, every answer of a route or command.
- Not compared: where a control sits, its order and depth, the page's title, and more controls on a whole page. A control that is missing is a difference, unless `left_out` names it: that list says what the old frame had, and a reviewer reads it.
- What the original writes and sends on opening a page may come at any later step, with the same contents. Printed as `not yet` and `only now`.
- Everything set aside is printed as `frame: …`, so it can be read.

A subject without `frame` is compared with all of it. No golden holds a time; those are in `timing/` and `entry/` only.

`entry/` measures what entering costs: files, calls, workers, watchers, programs, sounds, graphics, long blocks and memory, until ready and 30 seconds later (`docs/port/live-studio/entry.md`). `entry/marks.json` says when each server's page is ready, in words of the original's page; another implementation needs its own.

```bash
bun entry/measure.mjs subjects/original.json --out <folder> && bun entry/report.mjs <folder> entry/original.json
```

## The finished video does not change

`video/` holds the proof the charter asks for before a program that takes part in making a video is replaced. It renders and mixes a small film made from `templates/real-film` (sky, person, rocks, a cut to a shallow lens, a dissolve, a title; a voice, a ducked bed, panned, stretched, placed and keyed sounds) with the subject's `render` and `mix`, and holds:

- the hash of every frame's pixels as it is handed to the video encoder, with its time, and the encoder's settings;
- the arguments of every `ffmpeg` and `ffprobe` call, with the filter scripts and lists they point at, and the hash of every WAV they read or write;
- the arguments Chrome starts with;
- the video packets, the decoded pictures and the decoded sound samples of every file in `renders/` and `sound/`.

```bash
bun video/prove.mjs compare subjects/port.json --out <new folder>          # all cases: draft, final, stills, sound, poster, spans
bun video/prove.mjs compare subjects/port.json --out <new folder> draft    # one case
bun video/prove.mjs compare ... --fault sound|picture                      # has to fail: the film is a little wrong on purpose
```

`golden/<case>.json` is the original's record. `same` repeated exactly in two runs and has to be equal; `varies` holds what the original itself did not repeat, with both values: anything else there is a difference too. Drawn in software, the original repeats every frame, packet and sample; only names with a chance or process number changed, and those are replaced by words like `<chance>`. Whether a graphics card repeats as exactly is not shown here. `tools.json` names the FFmpeg and Chrome used; with another version of either, the comparison refuses and the original has to be recorded again (`record subjects/original.json`). Stand-ins on `PATH` and in `CHROME` take the notes, so an implementation has to find its programs there, as the original does. Each run makes its films new under `<root>/proof-films/` and deletes none.

## Files

| Path | What |
| --- | --- |
| `inventory/items.jsonl` | Everything the original shows: commands, flags, messages, routes, events, files, keys, labels. `inventory/extract.mjs <original>` writes it |
| `inventory/not-covered.txt` | Items no recording shows yet. `player coverage` fails on a gap that is not listed here, and on a listed one that is covered |
| `inventory/left-out.txt` | The items that only Minecraft films have: everything the extractor finds in the original and no longer finds after the removal. `inventory/left-out.mjs` writes it |
| `scenarios/`, `golden/` | The steps, and what the original answered |
| `golden-without-minecraft/` | What the original answers after the Minecraft removal, only for the scenarios where that differs. Recorded with `subjects/without-minecraft.json`, the same original with `docs/port/minecraft-removal.patch` of branch `t3/plan-minecraft-removal` (`e4197641`) applied |
| `normalise.json` | Every value that is allowed to vary, where, and why |
| `ui/shots/` | Pictures of the original at the UI steps, for people |
| `entry/`, `entry/original.json` | What entering costs, and the original's numbers |
| `timing.json`, `timing/original.json` | What `player time` measures, and the original's numbers |

## A scenario step

`request`, `listen`, `events`, `run`, `write`, `files`, `page`, `act`, `look`, `shot`: fields and defaults are in `player/scenario.blood` and `player/page.blood`. After `run`, `act`, `write` and every changing request, the recording also holds each file that changed.

A control is found by role and accessible name. `*` in a name matches anything, `nth` counts from 0, `says` asks for words in its line. A click does not scroll: for a control further down a panel, `reach` it first (`inside` names the panel the wheel turns over). A `look` records role, name, state and box of every control: the whole page the first time, then only what is new and gone.

## Not compared

- Pixels: `ui/shots` is for people, and a render's picture is only checked for being written (`video/` compares pictures).
- Notices: when one appears and leaves depends on the computer's speed, so a look records new ones but not that one has gone.
- The contents of SQLite files. What they hold is read through the commands and routes instead.
- Boxes of the same control that differ by 2 px or less.
