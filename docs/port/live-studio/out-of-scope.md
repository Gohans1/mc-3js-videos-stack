# What Live Studio leaves out: Minecraft

The owner decided on 2026-12-25 not to port Minecraft (charter, "Out of scope"), except its sounds: they stay exactly as they are. What goes, file by file, is decided in `docs/port/minecraft-removal.json` on branch `t3/plan-minecraft-removal`, here as of `e4197641`. This page says what that means for someone who uses Live Studio or Live Studio lite, and how the specification checks it.

## What a user no longer sees

| Left out | Where it was |
| --- | --- |
| "Expressions" and the "Objects view" switch | Objects panel |
| "Blocks", "Mobs", "Custom", "In this film", the object inspector, dragging a block or mob onto the picture | Objects panel |
| The keys W, E and R, and Delete for a placed object, with their shortcut lines. In the original the three keys do nothing while no placed object is picked | Picture, Settings |
| The snap switch of the camera path handles: they always snap to 1/16 m and 15 degrees | Camera |
| "Face preset or family" with Intensity and Blend; the face menu of a key | Key panel, timeline |
| The "objects" group | Speed panel |
| A sound that follows a placed block, item or mob by its name (`spatial.target`). It can still follow an actor, a prop, a scene anchor or a fixed point. An old cue whose object is gone still loads, but without `spatial.at` the mix and the export stop with an error that names it | Sound inspector, mix |
| `asset pick`, `unpick`, `preview`, `use block:` and `use mob:`; `--lane placed` and `--lane picks` | Commands |
| `mc:*`, `mc-actor:test`, `link`, `film-kit:demo`, `film-kit-demo:demo`, `catalog:batch`, `sweep-report`, `check` and the `-sh` ones | Commands and the CLI panel |
| `setup --profile`, `new-film --template`, `find --variants`, `--broken`, and the block, item, mob, face, particle, biome and recipe kinds of `find` | Commands and the CLI panel |
| The checks of `placed.json`, `pack/picks.json` and `picked.zip` | `check` |

## Looks like Minecraft, stays

- "Global" and "Film" props with their model previews (`/api/props`), and `asset use prop:global:<id>`.
- Targets a film declares itself (`tools.targets`): picking, highlighting, and moving, turning and scaling them with the buttons.
- Key files with any role, with their lanes, panels and routes.
- `render --check touch`, with and without a target.
- The free camera and night vision.

## The Minecraft sounds stay

Recorded from the original like everything else, and part of "no change":

- Sound library: the Minecraft tab, the edition filter, mod-pack music, "Include Minecraft (.ogg)", search, suggestions, similar sounds, Jev search and the swap picker.
- Core Kit and favourites with a Minecraft sound in them, with its licence line.
- A cue that uses one: name, waveform, playing, mixing, "show in library".
- `find` for sounds, with `--edition`, `--source <pack>` and `--license minecraft`; `setup:mc-sound` and `sound:mc-peaks`.

Two texts around them do change: `check` names `setup:vault` first when the sounds are missing, and the command panel takes the pack names for `find --source` from `scripts/mc-sound-packs.json`.

The scenarios are `full-mc-sound`, `ui-full-mc-sound` and `cli-mc-sound`. Their sounds are made by `fixture/make-mc-sounds.sh`; no file of the game is in the repository. Neither `full-*` nor `ui-full-*` sound scenario may appear in `golden-without-minecraft/`: the run step `sounds-same` fails if one does.

## How it is checked

- The plan's patch was applied to a copy of the original outside the repository, and the same scenarios were recorded there. `spec/golden-without-minecraft/` holds the answers that differ. The port is compared with those first, and with `spec/golden/` for the rest. The difference between the two folders is the exact list of what changes.
- `spec/inventory/left-out.txt` holds the items the extractor finds in the original but not in that copy. They count as Minecraft, not as gaps.
- State on 2026-12-25: the scenarios and scripts are written; the recordings with the sounds, and those of the changed copy, are not made yet. `left-out.txt` was corrected by hand until the step `inventory` writes it.
- If the plan's patch changes, take the new one into `E:/mc-webgpu/scratch/live-studio-spec/run/` (steps `copy` to `inventory`) and run those steps again.
