# What Live Studio leaves out: Minecraft

The owner decided on 2026-12-25 not to port Minecraft (charter, "Out of scope"). This is the whole list for Live Studio and Live Studio lite. Each entry was checked against `templates/real-film`, `film-stage`, `film-props` and `real-actor`: if one of them uses a thing, it stays.

Paths are in `packages/live-studio` of the original unless they start elsewhere.

| Left out | Where | What a user no longer sees |
| --- | --- | --- |
| Cartoon expressions | `app/objects/ExpressionLibrary.tsx`, `ExpressionPreview.tsx`, `expression-library.ts` | Objects panel: the "Expressions" view, so the "Objects view" switch goes too |
| Cartoon face keys | `app/keys/KeyPanel.tsx`, `app/keys/keys.ts` (`putFaceKey`, `faceRows`), `FaceTimeline` in `src/contract.ts`, `tools.toonFaces` | Key panel: the "Face preset or family" field with its Intensity and Blend rules. A `face` text in any key file is edited as plain text |
| Placed blocks and mobs | `app/objects/placed-data.ts`, `path.ts`, the carry and drop half of `placed.ts`, `Placed` in `app/film.d.ts`, `PlacedTimeline` in `src/contract.ts`, `src/placed-lane.mjs` except `prop:global:` | Objects panel: "Blocks", "Mobs" and "Custom" kinds, "In this film", the object inspector, dragging from the list onto the picture. Speed panel: the "objects" group. Key lanes with the `placed` role. Sound: a placed block as a spatial sound's target |
| Block and item previews | `src/asset-preview-overlay.mjs`, `asset-preview-pure.mjs`, `asset-preview-spec.mjs`, `render/asset-preview.ts` | `asset preview` |
| Block and item picks | `PicksFile` in `src/contract.ts`; the picks, placed and entity-model parts of `check.mjs` | `asset pick`, `asset unpick`, `asset use block:` or `mob:`, `asset timeline --lane placed` or `--lane picks`, `asset edit placed:`; `check` no longer reads `pack/picks.json` and `placed.json` |
| Minecraft commands | `src/cli-catalog.ts`, `help.mjs` | `mc:pick`, `mc:pick-py`, `mc:mobs`, `mc:slim-jar`, `mc-actor:test`, `setup:mc-sound`; the choices `--profile minecraft`, `--template film`, and the object kinds `block`, `item`, `mob` in `find` |
| Minecraft sounds | the `mc` kind in `src/sound.mjs` (vault folder `mc-sound`), `app/sound/library-view.ts`, `SoundKitWorkbench.tsx` ("Include Minecraft (.ogg)") | Sound library: the "Minecraft" group with "Vanilla" and "Modded" |
| Bundling of Minecraft packages | `src/vite_film.mjs` and `src/page.mjs` rules for `mc-actor`, `mc-assets`, `block-model-renderer` | nothing |

Words only: the "drop a block, prop or mob on the picture" shortcut line, "Flies like Minecraft" and "as Minecraft's night vision" in Settings, and "on their Minecraft film" in the default inspector prompt. The free camera and night vision themselves stay.

## Looks like Minecraft, stays

- Objects panel: "Global" and "Film" props with their model previews (`/api/props`, `PropLibrary.tsx`, `PropModelPreview.tsx`), and `asset use prop:global:<id>`.
- Targets a film declares itself (`tools.targets`, `app/objects/targets.ts`, `TargetTransformTools.tsx`): picking, highlighting, and the W, E, R gizmo. They live beside the placed code in `placed.ts`.
- Key files with any other role (`keyFiles`), including their lanes, panels, `/api/keys/<n>` and `/api/collaboration/keys/<n>`.
- `render --check touch` with and without a target. `real-actor/src/perform.ts` marks its people with `soleNow` too, so the every-actor scan finds them. Its error names `makePlayer from mc-actor`; keep the text.
- `asset plan`, `use`, `edit`, `remove`, `timeline` and `validate` for 2D effects, text, cuts, grades and audio.

## Needs a decision

- A realistic film can hold a clip whose file lies in `vault/mc-sound`. With the source gone, that clip no longer resolves. `check` in the original names a missing sound; keep that message. Nobody has counted such clips.
