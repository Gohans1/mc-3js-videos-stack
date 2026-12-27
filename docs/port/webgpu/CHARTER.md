# WebGPU: charter

Read `docs/port/CHARTER.md` first: its working rules, heavy-work queue, quiet hours, reviews and report format hold here too. Its section "The finished video does not change" does not: this branch is where the picture may change, and must prove that it did not get worse.

## Goal

WebGPU draws every picture, with three.js r188 and TSL. The owner sees it as the future, and is afraid that it is less stable and less beautiful than today's WebGL. This branch answers that with pictures and numbers. The owner confirmed on 2026-12-26 that the whole repository should end on WebGPU: full effort, no hurry, every category. Blood goes first only where both want the computer or a reviewer. The owner decides when it is merged, so nothing in `blood-port` may depend on it.

## Always the newest three.js, never for Jeff

The owner, 2026-12-26: this branch follows the newest three.js release, now r188 (0.188.0 of 21 December 2026), and takes up what a release brings after studying it. Jeff produces films on this computer, and nothing here may touch or influence his work or his agents.

- Every new release: read the migration guide and release notes, move `three` and `@types/three` together, name each change in the picture, and list what is new and useful for light, shadow and speed in `three-releases.md` beside this file, with "used", "later" or "not for us" and why.
- `postprocessing` 6.39.6 and `three-good-godrays` 0.12.2 allow only versions below 0.188. They belong to the WebGL path and go with it; do not force them.
- r188 lives only in our own checkouts under `E:/mc-webgpu` and `.t3/worktrees`, each with its own `node_modules`. Never install, pull, switch branch or edit in a checkout under `Desktop`, never write to a vault, never push to the remote `jeff`.
- `blood-port` stays on 0.187.0, so its merge changes no film. When this branch is merged, films that exist keep the version they were made with; how Jeff's side stays on 0.187.0 is settled and tested on copies before that merge, and the owner sees it first.

## Light comes first

The owner's own words for a film's light are "extremely real and beautiful". Today that light is made in three.js, not in Blender: HDRI surroundings, soft sun shadows, bounce light in a probe grid, corner shade, fog and light shafts, skin and glass, the film look at the end. All of it must be there afterwards, with the same knobs.

The bar is what he has published: the realistic films of December 2026 on his YouTube channel @gohans3d (six with contact sheets in `E:/mc-webgpu/scratch/owner-channel`). In his words (2026-12-26) a picture need not be mistaken for reality, but viewers must see that it is carefully made and close to real life, as good as those films or better, with light and shadow first and no feature lost. So comparisons use scenes like his: a room with a person and sun through the window, a sunny road with trees, dry grass and traffic, sea by day and at sunset, night with lamps, fur, fire, a crowd, always with motion blur and the final grade.

Two changes happen at once and must be judged apart, because each alone can change the light:

1. **three.js r187 to r188**, which changes WebGL as well. From the official migration guide:
   - ambient and hemisphere light now also reflect on physical materials: metals and grazing angles get brighter, and with an HDRI the fill counts twice;
   - corner shade lets light bounce, so it is clearly weaker on bright and metal surfaces, for `aoMap` too;
   - HDRI light on rough materials is added up differently (`iblIrradiance` is gone);
   - `LightProbe` lights nothing any more. We use `LightProbeGridWebGL`, which stays, and gets the WebGPU grid here;
   - the WebGL passes for ambient occlusion and screen reflections, `Refractor` and `Water2` are gone; their WebGPU nodes stay. We use `n8ao`, not those.
2. **WebGL to WebGPU**, the renderer itself.

Category `light-truth` runs before any other picture category. The same scenes are drawn as today (WebGL r187), WebGL r188 and WebGPU r188:

- scenes: daylight and dusk with an HDRI, a room lit through a window, night with lamps, neon and wet ground, a face in close-up, glass and metal, thick fog with light shafts, bounce light in a corner, a forest edge;
- for each: brightness of lit, shaded and reflecting parts, side-by-side stills at 1:1, a short moving clip for flicker, drawing time;
- every difference is named: from r188, from the renderer, or a fault of ours. A fault is fixed. An r188 change gets one setting in one place that brings today's look back, or is kept because a blind comparison prefers it;
- the result is one page of pictures for the owner, who has the last word on taste.

A picture category passes only when the old picture is not preferred in a comparison where the pictures are shuffled and unlabelled; in solo mode the orchestrator judges the shuffled pairs first and opens the key afterwards.

## Pictures and speed

- Ported pictures match the original by 93 to 98 %, or look better, shown side by side.
- Faster than before, with numbers from the same scene. Slower is a finding, not a footnote.
- `WebGPURenderer` silently falls back to WebGL 2. Code fails loudly instead.
- No reaching into three.js internals where a public way exists; ADR 0016 lists the exceptions, to be checked at every three.js update.
- Do not use Minecraft scenes as comparison pictures.

## Measured on this computer

- Installed Chrome 158 with `--headless` gives the RTX 3060 through WebGPU. The same scene drawn, moved away and drawn again is identical.
- `chrome-headless-shell` 159 returns no WebGPU adapter by default, so the current render path cannot stay on it unchanged.

## Ledger

In this branch the `picture` rows of `blood-port` are the work: they become `webgpu` when a category starts them. `keep` and `ts-host` need a written reason. A finished file uses no WebGL.
