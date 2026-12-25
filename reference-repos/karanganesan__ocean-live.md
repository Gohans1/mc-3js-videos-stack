# karanganesan/ocean-live

**Verdict: skip.** It runs only on Apple computers. Two of its ideas are worth knowing when our underwater view is built.

## What it is

An ocean for macOS, drawn by the processor in hand-written machine code for Apple chips. It has day and night, diving, whales' eye views and live sound.

## What we take

No code. Two ideas, both for the `underwater` category:

| Upstream | Idea |
| --- | --- |
| `src/plume.hex` | Replaces the stepped bubbles of swash. A bubble plume is not remembered. Each bubble is worked out again from a fixed seed and the time since the splash, so any moment can be drawn directly. Films need exactly this |
| `src/earline.hex`, `src/waterline.hex` | Each ear crosses the surface at its own moment, so the sound becomes dull on one side first. A good rule for mixing recorded sound when a camera dips under |

## What we leave out

- All code: ARM64 machine code written as hex. It cannot run on Windows or in a browser.
- The sound synthesis (bubble tones from 271 to 3860 Hz). We use real recordings.
- Whitecap memory, lens film, waves: swash has them in WGSL.

## Weight

Clone 39 MB. Nothing added to a film.

## Fit

- **Licence:** code MIT, pictures in `docs/` CC BY 4.0, moon map NASA, `zerolang` Apache-2.0.
- **WebGPU:** no, processor only.
- **Picture depends only on time:** partly; plumes do, whitecaps keep about two seconds of history.
- **Seeds:** fixed. **Windows:** no; macOS 27 on Apple chips.
- **Alive:** 4 commits, 8 stars.

## Evidence

Read commit `8b25939f`: the readme, `docs/ideas.md`, `docs/dive.md` and the source notes. Nothing was run, because it cannot run here. The author's still `docs/crest.png` looks good; motion was not judged.

## Following upstream

- Repository: https://github.com/karanganesan/ocean-live, branch `main`
- Judged: `8b25939f3894a9476b4d7e9b4b8006c21fc2059b`, 2026-12-18. No release.
- Nothing copied. If the plume idea is built, its entry points to `src/plume.hex` as "only the idea". No update check is needed.
