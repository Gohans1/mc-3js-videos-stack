# MengTo/Skills: every skill

MengTo/Skills at commit `e822e1e038c94172ed35ecf986c81249795bb7a8`, MIT. It holds 310 skills in 12 groups. All 140 in the groups 3D, procedural film, game development, game combat, media and video editing were read in full and have a line here. For the other 170 every description was read, and the reasons are given per group at the end.

**Have** names our file. **Take** says what and where to. **Leave** says why. **Handed to refs-water-sky** means the verdict is in `docs/port/refs/refs-water-sky.md`. "Take" is always an idea or a small part, never a new skill.

## What stands out

1. **Fire, ice and lightning** in the game-combat group carry working code and lessons learned by measuring. We have no frost growth and no ice with light traced through it. These became the category `effects-lessons` in the survey. glsl-studies has a picture of one frost crystal, `materials/animated/09_frost.glsl`; it does not grow.
2. **`3d-kasumidera-ultra-realism`** and **`3d-wood-lighting-scorecard`** say how to find what makes a scene look false, and how a score can mislead.
3. **`character-rig`**, **`animate-human-and-robot-hands`** and **`build-ultra-realistic-game-interiors`** give checks for hands, feet and rooms.

## 3D (51)

| Skill | Verdict | Reason |
| --- | --- | --- |
| `3d-cloth-material` | have | `createProceduralCloth`, `createWovenDrape` |
| `3d-construction-sequence` | have | `applyWireframeScanReveal` |
| `3d-falling-leaves` | have | `createFallingLeavesField` |
| `3d-feature-objects` | leave | Small objects for a web page |
| `3d-floorplan-intro` | leave | Opening animation of a web page |
| `3d-four-seasons` | have | `syncTerrainSnowColor`, snow cover in `nature.ts` |
| `3d-harbour-water` | handed to refs-water-sky | Reflection stretched by depth, a boat lifted by four height probes, a wake along a stored path |
| `3d-high-poly-models` | have | Asset steps in `film.md`, `real-asset compress` |
| `3d-high-resolution-textures` | have | `loadTexture`, `pack-surface` |
| `3d-kasumidera-ultra-realism` | take | A table: if the shot fails here, change this first. Judge the entrance, a walk and a close view, and look at 200 %. Goes to `review.md` |
| `3d-metal-material` | have | `createProceduralMetal`, `createMetalStudioCards` |
| `3d-modular-buildings` | have | `createModularBuilding`, `createTownBlock` |
| `3d-orbit-inspect-demo` | leave | Web viewer |
| `3d-paper-material` | have | `createProceduralPaper` |
| `3d-retina-resolution` | have | Render size and pixel ratio are set by the renderer |
| `3d-sky-background` | have | `sky.ts` |
| `3d-sky-rays` | have | `createGodraysPass` |
| `3d-survey-scan` | have | `applyWireframeScanReveal` |
| `3d-ultra-realistic-water` | handed to refs-water-sky | A creek: current flowing round a stone, each colour absorbed by the length of the path through water, 2 % reflection seen straight down. `assets/creek-optics.mjs` is 23 lines. Likely target: `createRiverWater` in `packages/film-stage/src/nature.ts` |
| `3d-underwater-god-rays` | have | `createUnderwaterGodRays` |
| `3d-virtual-tour` | leave | Web tour. Its rule, check the whole camera path for walls, is already in `camera-path` |
| `3d-wood-lighting-scorecard` | take | Freeze the camera, switch one layer off at a time, and see what each does. Its warning: three improvements raised a number and made the picture worse. Goes to `compare-video` |
| `3d-wood-material` | have | `createProceduralWood` |
| `animate-a-station-sign` | leave | One flip sign for a page |
| `animate-ashwyrm-moves` | have | Its retargeting is in `retarget.ts` |
| `animate-procedural-birds` | have | `createProceduralBird` |
| `build-a-cyberpunk-room` | leave | One rule, one lamp for each pool of light, is in `skill-data/lighting` |
| `build-ashwyrm-character` | leave | One game dragon |
| `build-readable-3d-books` | have | `turnLeaf`, `createOpenBook` |
| `control-camera-lenses` | have | `opticsKeys`, `resolveFocusDistance`, `signedBlurRadius` |
| `endless-riding-parallax` | leave | Flat layers scrolling on a page |
| `forest-floor-specimen` | leave | Web viewer for one plant |
| `hover-particle-dissolve` | have | `createSurfaceDissolve` |
| `inspect-game-cartridges` | leave | Web viewer |
| `interactive-topography` | leave | Web map |
| `light-a-threejs-workspace` | have | `VolumetricFogPass`, `createVenetianBlinds` |
| `light-shallow-focus-groves` | have | Same, and `CinemaBokehEffect` |
| `model-retro-consoles` | leave | Take it up when a film shows an old console |
| `model-threejs-control-icons` | leave | Interface icons |
| `perching-butterfly` | leave | We have no butterfly. Its four states (fly, brake, land, fold) are the place to start when a film needs one |
| `project-depth-mapped-layers` | leave | Moves a camera a little inside a still picture. It needs a picture generator and Blender, and `gohans-3js-videos-skills` already names the technique |
| `relight-layers-in-blender` | leave | Relights a flat picture in Blender |
| `relight-painted-surfaces` | leave | Relights a painting on a page |
| `ride-particles-and-clouds` | leave | A page effect. One trick to remember: fade a particle out at the moment it starts again |
| `rig-modular-characters` | have | `auditArmAnatomy`, `foot-plant.ts`; the rest is a game pipeline |
| `scroll-3d-scene-tour` | leave | Web scrolling |
| `scroll-fisheye-dolly-zoom` | have | `LensEffect`, `dollyZoom` |
| `sculpt-wax-seals` | have | `createWaxSeal` |
| `simulate-character-cloth` | leave | One armoured character, stepped forward in time. `bakeModalWindTrack` moves our clothes from time alone |
| `stage-3d-portraits` | have | `eyes.ts`, `portraits.ts` |
| `woodland-chapter-cameras` | leave | Web scrolling |

## Procedural film (9)

| Skill | Verdict | Reason |
| --- | --- | --- |
| `animate-chrome-wordmarks` | leave | Chrome logo lettering; `titles` covers titles |
| `animate-human-and-robot-hands` | take | Pose the object, then the thumb and one opposing finger. Hand over without a jump. Open empty fingers before they close. `film.md` |
| `block-first-person-camera-motion` | take one line | The eyes turn a few frames before the body. `camera.md` |
| `design-motion-for-shot-transitions` | take one line | Look at the join with the effect switched off: it must already work. `cinetic` covers the rest |
| `design-spatial-ar-readouts` | have | `annotations.ts` |
| `direct-procedural-short-films` | take one line | Write each shot as verb, object, visible change and frame, and watch it without sound. `film.md` |
| `light-photorealistic-threejs-sets` | take one line | Order of work: shape and support, then how the material answers light, then wear. `film.md` |
| `project-surface-dot-grids` | have | `applySurfaceDotGrid` in `film-stage/src/shaders.ts` |
| `render-eyewear-and-lens-distortion` | leave | Take it up when a film looks through someone's glasses |

## Game development (52)

| Skill | Verdict | Reason |
| --- | --- | --- |
| `aaa-realism-persistence` | take | If a flaw survives two similar changes, change the experiment, not the number. State one cause, one change, and what would prove you wrong. `qa-workflow.md` |
| `animate-3d-construction` | have | `applyWireframeScanReveal`. Its rule: a part appears only after what holds it up |
| `animated-pixel-backgrounds` | leave | 2D pixel art |
| `author-game-foley` | have | `earshot`, `real-sound` |
| `author-game-levels` | leave | Game levels |
| `build-3d-character-selector` | leave | Game menu |
| `build-custom-car-garages` | leave | Game screen |
| `build-first-person-spellblade` | have | `seatGripInParentSpace` |
| `build-game-audio-feedback` | leave | Sounds for player actions |
| `build-game-camera-controls` | leave | Player camera |
| `build-game-changelog` | leave | Release notes |
| `build-game-cooking` | leave | Game rules |
| `build-game-farming` | leave | Game rules |
| `build-game-fishing` | leave | Game rules |
| `build-game-inventory` | leave | Game rules |
| `build-game-map-editor` | leave | Game tool |
| `build-game-monster-system` | leave | Game rules |
| `build-hybrid-game-assets` | leave | Paid model services |
| `build-isometric-arpg` | leave | Game |
| `build-japanese-driving-towns` | take | For `createStreetFrontage`: a front needs a recess, a return of the wall, a sill and an eave; the words on a sign match the shop; a sign stands about three seconds before its junction (33 m at 40 km/h) |
| `build-lens-raindrops` | have | `RainGlassEffect` |
| `build-mobile-threejs-games` | leave | Phones |
| `build-point-cloud-scan` | have | `applyWireframeScanReveal` |
| `build-retrofuturistic-3d-worlds` | take one line | Before colours, decide what the place is for, its decade, and one later alteration. `film.md` |
| `build-rigged-game-assets` | leave | Paid model services |
| `build-threejs-enemy-systems` | leave | Game rules |
| `build-ultra-realistic-game-interiors` | take | The walk test: move the camera two steps sideways, and flat backdrops, floating props, sliding reflections and fog painted on the lens show themselves. Order: proportions, one practical lamp, shape, surface, air last. `review.md` |
| `build-vesperfall-review-assets` | leave | One game's review pages |
| `build-wayfinder-hud` | leave | Game interface |
| `character-rig` | take | A table from what you see, to the first test, to the repair; and one order for solving a pose: hips, feet, torso, leading hand, second hand, cloth. `film.md` |
| `character-turnaround-sheet` | leave | Generated pictures for a paid model service |
| `create-game-vfx` | leave | Game effects, covered better by game-combat below |
| `design-action-combat` | leave | Game rules |
| `design-an-environmental-mystery` | leave | Game story |
| `design-game-encounters` | leave | Game rules |
| `design-glass-game-hud` | leave | Game interface |
| `game-bosses` | leave | Game rules |
| `game-dev-character-model` | have | `attachShapedEyeCutout`, `natural-hands.ts`, `fixLoopClip`; the rest needs paid services |
| `game-vfx` | take one line | One event drives the light, the sound and the picture. `film.md` |
| `image-to-3d-character` | leave | Paid model services |
| `image-to-rigged-character` | leave | Paid model services |
| `model-procedural-3d-cars` | leave | A car body from cross-sections (`scripts/body-sections.mjs`). Good, but we use bought or scanned cars with `vehicle-rig.ts`. Take it up if a film needs a car that cannot be found |
| `optimize-threejs-games` | leave | WebGL speed for games; the port measures its own |
| `pixel-game` | leave | 2D |
| `pixel-game-shaders` | leave | 2D |
| `procedural-dungeons` | leave | Game levels |
| `ship-web-games` | leave | Releasing |
| `site-3d-game-structures` | take one line | Check the floor height, that the base meets the ground, and the doorstep. `film.md` |
| `test-playable-web-games` | leave | Play testing |
| `texture-3d-game-landscapes` | have | `createLayeredTerrain`. Its rule, three sizes of detail, is there |
| `tune-enemy-ai` | leave | Game rules |
| `video-to-animations` | take | A movement sheet that separates what was seen from what was guessed, and ties two clocks together at each contact. `analyze-ref-video` |

## Game combat (7)

The code is GLSL for three.js r170, so it would be rewritten in TSL. Our effect is named, so the two can be compared.

| Skill | Verdict | Reason |
| --- | --- | --- |
| `build-elemental-spells` | leave | Game rules |
| `fire-smoke-skill-vfx` | take the lessons | Against `createVolumetricFire`: stretch the noise with height instead of scrolling it; brightest just above the fuel; tongues of very different height; smoke lit only by the fire and never added as light; fade detail smaller than a pixel. `assets/fire-fx.mjs` |
| `game-dev-combat-animation` | take the limits | How far joints may go: elbow 10 to 152°, wrist bend 50° and roll 45°. The author's numbers, to compare with `auditArmAnatomy` |
| `game-dev-combat-skill-polish` | take one line | Two judges who do not know the history score the frame, and the lower score counts. Goes with the judging rules |
| `ice-frost-skill-vfx` | take two parts | **We have neither.** `assets/frost-growth.mjs` (213 lines) grows frost on a surface with an arrival time for every branch, so a frame depends only on time. `assets/frost-energy.mjs` traces light through ice with real absorption |
| `lightning-energy-skill-vfx` | take the lessons | Against `createElectricalArc` and `createStormLightning`: branches fork three deep, a faint leader grows for 30 to 90 ms, the bright stroke follows and only then lights the ground, then an afterglow. Leave the comic-book flashes |
| `water-crystal-skill-vfx` | handed to refs-water-sky | Against `createWaterSplashes`: a lopsided crown full of air, colour only from depth, caustics only under the water line. The crystal (`tide-crystal.mjs`) is the same tracer as ice: doubtful, see the survey |

## Media (7)

| Skill | Verdict | Reason |
| --- | --- | --- |
| `aura-asset-images` | leave | Links to stock pictures with no licence stated |
| `create-ai-avatar` | leave | Paid, and copies a real person's likeness |
| `digital-twin` | leave | Same |
| `html-explainer-video` | have | `beats` and `script-desk` already take time from the spoken words |
| `html-reel` | have | Same. It fits picture to words one after another |
| `unsplash-asset-images` | leave | Stock links |
| `url-to-motion-design` | have | `analyze-ref-video`, `channel-dna` |

## Video editing (14)

| Skill | Verdict | Reason |
| --- | --- | --- |
| `genjutsu-scene` | leave | Paid service and the author's own face |
| `landing-page-to-tutorial` | leave | Tutorials about web pages |
| `long-video-to-short` | take one line | Word times from speech recognition drift at pauses, so check cuts against the sound itself. `sound.md` |
| `making-of-film` | take one line | Check every claim in a script against a list of facts: 9 of 53 were false in the author's film. `rewrite-script` |
| `plan-youtube-tutorial` | leave | The author's routine |
| `project-to-tutorial-film` | leave | Tutorials |
| `review-video-scenes` | take | Keep apart what is confirmed, what is taste and what needs evidence, and list which scenes nobody has looked at. `review.md` |
| `room-short-9x16` | leave | The author's format |
| `short-release` | leave | Posting |
| `short-twin-camera` | leave | The author's format |
| `sponsored-tutorial-film` | have | `detectStrayBlockFlashes`. It adds that coarse picture strips missed flashes |
| `techniques-short` | leave | The author's format |
| `tiktok-post` | leave | Posting |
| `weekly-project-roundup` | leave | The author's routine |

## The other groups

| Group | Count | Reason for leaving it | Exceptions, read in full or in their main part |
| --- | --- | --- | --- |
| web-design | 117 | Page layouts, colour systems, buttons, scrolling and libraries for web pages | See below |
| codex | 20 | Tools and routines for the Codex program, posting, and web audits | `video-to-superprompt`: have, `analyze-ref-video`. `implement-fog-of-war`: a game. `elevenlabs-tts`: have, the voice commands. `web-technique-to-skill` and `article-prompts-to-skills`: they make skills, and we are not adding any |
| illustration | 15 | Flat drawings in 15 styles | `illustration-isometric-v2`: a cutaway drawing in which one value moves the knob, the needle and the number. The rule fits explainers, and `annotations.ts` already works from time |
| ui | 9 | Glass buttons and design audits for pages | `slipstream-captions`: a caption style. `titles` can make it when a film asks |
| workflow | 6 | The author's way of releasing and running threads | `workflow-score-to-target`: write down what each score means before scoring, score the start, stop at a plateau and say what it would take. Taken together with the judging rules |
| mac-development | 3 | Mac programs and devices | `3d-realism-with-dream-loop`: **take**, see below |

**`mac-development/3d-realism-with-dream-loop`** is the best text on judging in the repository. For `compare-video`: the camera never moves between rounds; the first version is kept; two judges who know nothing score light, grounding, material, form and composition from 0 to 2, and the lower score counts; when two versions are within a point, compare them as X and Y with the key kept elsewhere; change one part per round and go back if it is worse; stop when three rounds bring nothing. Its author's whole-house views stayed at 5.5 to 5.9. It also found that some code-built parts stopped improving until a real model replaced them. It relies on another program, Dream Loop, which is not needed for the rules.

**Web-design exceptions:**

| Skill | Verdict | Reason |
| --- | --- | --- |
| `render-depth-snow`, `falling-leaves`, `paper-cinder-transition`, `build-wireframe-scan-reveal` | have | `createDepthSnowField`, `createFallingLeavesField`, `paperBurn`, `applyWireframeScanReveal` |
| `build-threejs-scroll-worlds` | have | Its Kage textures are in `film-props`; the rest is scrolling |
| `rain-on-controls`, `refract-rain-glass` | have | `RainGlassEffect`; the rest is buttons |
| `threejs-weather` | take two lines | Snow in the air and snow on the ground are two separate values, and the second follows slowly. A strike is one leader and two or three flashes, and thunder is later and quieter the further away it is. `createStormLightning` |
| `threejs-towers` | leave | Pagodas and domes from a few functions, and a building that rises behind a cutting plane. Take it up when a film needs that kind of building |
| `threejs-landscape` | have | `createLayeredTerrain`, `createGrassField`, `createStarfield` |
| `relight-windblown-portraits` | leave | A moving light over one photograph, for a page |
| `html-demo` | have | Every frame drawn from one time value, which is how our films work |
