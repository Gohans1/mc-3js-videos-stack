# What Live Studio leaves out: Minecraft

The owner decided on 2026-12-25 not to port Minecraft (charter, "Out of scope"). What goes, file by file, is decided in `docs/port/minecraft-removal.json` on branch `t3/plan-minecraft-removal`. This page says what that means for someone who uses Live Studio or Live Studio lite, and how the specification checks it.

## What a user no longer sees

| Left out | Where it was |
| --- | --- |
| "Expressions" and the "Objects view" switch | Objects panel |
| "Blocks", "Mobs", "Custom", "In this film", the object inspector, dragging a block or mob onto the picture | Objects panel |
| The keys W, E and R, and Delete for a placed object, with their shortcut lines. In the original the three keys do nothing while no placed object is picked | Picture, Settings |
| The snap switch of the camera path handles: they always snap to 1/16 m and 15 degrees | Camera |
| "Face preset or family" with Intensity and Blend; the face menu of a key | Key panel, timeline |
| The "objects" group | Speed panel |
| The Minecraft tab ("MC"), the edition filter, mod-pack music, "Include Minecraft (.ogg)", and Minecraft sounds in every search, count, suggestion, JEV search and swap list | Sound library, Core Kit |
| `asset pick`, `unpick`, `preview`, `use block:` and `use mob:`; `--lane placed` and `--lane picks` | Commands |
| `mc:*`, `mc-actor:test`, `setup:mc-sound`, `sound:mc-peaks`, `link`, `film-kit:demo`, `film-kit-demo:demo`, `catalog:batch`, `sweep-report`, `check` and the `-sh` ones | Commands and the CLI panel |
| `setup --profile`, `new-film --template`, `find --edition`, `--variants`, `--broken`, `--license minecraft`, and the block, item, mob, face, particle, biome and recipe kinds of `find` | Commands and the CLI panel |
| The checks of `placed.json`, `pack/picks.json` and `picked.zip` | `check` |

## Looks like Minecraft, stays

- "Global" and "Film" props with their model previews (`/api/props`), and `asset use prop:global:<id>`.
- Targets a film declares itself (`tools.targets`): picking, highlighting, and moving, turning and scaling them with the buttons.
- Key files with any role, with their lanes, panels and routes.
- `render --check touch`, with and without a target.
- The free camera and night vision.
- A clip that already uses a Minecraft sound: it keeps its name, file and waveform, plays, and "show in library" opens it under "On timeline". Favourites and Core Kit keep what the owner picked.

## How it is checked

- The plan's patch was applied to a copy of the original outside the repository, and the same scenarios were recorded there. `spec/golden-without-minecraft/` holds the answers that differ. The port is compared with those first, and with `spec/golden/` for the rest. The difference between the two folders is the exact list of what changes.
- `spec/inventory/left-out.txt` holds the items the extractor finds in the original but not in that copy. They count as Minecraft, not as gaps.
- If the plan's patch changes, record again: `bash play.sh record -- --subject subjects/without-minecraft.json`.
