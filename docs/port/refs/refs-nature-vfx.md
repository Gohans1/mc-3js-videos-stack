# Nature and effects: what to build

Survey of ProcThreeTree, 00GameDevs VFX, vfx-forge, sdf-worlds and the maxliebscher profile, 2026-12-25. Details and licences are in `reference-repos/`, one entry for each part in `reference-repos/upstream.json`. Every folder has a verdict in [refs-nature-vfx-coverage.md](refs-nature-vfx-coverage.md). Pictures are in `E:\mc-webgpu\scratch\refs\refs-nature-vfx`. No product code was changed.

## Rules for all categories

**1. A frame may not depend on the frames drawn before it.** Each category has a line "One frame alone" that says how. The test is always the same: draw a shot in order, then shuffled, and compare the pixels.

**2. Old code leaves only when the new one has won.** Our present code is what the port must match, until a side-by-side picture shows that the new part is better: same scene, same light, one close and one medium shot, old, new and upstream. Then the old code is removed in the same change, not kept beside the new. "Replaces" below always means "after that picture".

**3. Copy or adapt named parts.** Add none of these packages as a dependency; most are weeks old and change daily. WGSL or TSL only. Keep each MIT notice in `third-party/`.

**4. Scans stay the first choice for a single object in close-up.** These parts are for things that must burn, grow, break, move or fill a landscape.

No GPU time was measured for any part here on our card, except where a line says so.

## Categories

In order of value for our films.

| # | Category | Main source | Size of work |
| --- | --- | --- | --- |
| 1 | Fire, embers, lava, hot metal | FireyJS | medium |
| 2 | Trees | ProcThreeTree, used as a tool | large: script, then bark and leaf light written again in TSL |
| 3 | Rock formations | GeoloJS | medium |
| 4 | Moss, meadow, grain, climbers | WeedsJS | medium |
| 5 | Food that cooks and spoils | FoodsJS | medium |
| 6 | What surrounds a blast | ideas from vfx-forge | small |
| 7 | Water column of an underwater blast | idea from vfx-forge | small |
| 8 | Bridges, castle walls, assembly shots | KonstruktJS | small |
| 9 | Steps for dog and hoofed animals, close-up insects | animaJS, only tables with a clean licence | medium |

## One owner for each subject

Four surveys touch the same subjects. Each has one owner, and the others only hand over notes. All of them are merged.

| Subject | Owner | What this survey does |
| --- | --- | --- |
| Lightning strike | refs-water-sky, `storm` | Nothing. vfx-forge's `buildBolt` and `buildDendrite` are a second look at the path only |
| Short electric arc | our `createElectricalArc`, checked by refs-tools, `effects-lessons` | Nothing |
| Small fire, embers, lava, hot metal | **this survey, 1** | The fire list in `effects-lessons` is its check list |
| Simulated smoke, big fire, fireball | refs-tools, `baku-sims`, played by `vdb.ts` | vfx-forge's gas solver is a reserve, built only if Baku's files cannot be used |
| Light, sparks and debris round a blast | **this survey, 6** | Works with either kind of fireball |
| Simulated liquid | refs-tools, `baku-sims` | Nothing |
| Water column | **this survey, 7** | Extends `createWaterSplashes` |
| Wind | refs-water-sky, `wind` | Trees, moss, meadow, grain and flames read it. None brings its own |
| Light and shadow inside a forest | refs-engines, `forest-light` | This survey supplies the tree models and says which kind of distant tree picture stays, see "Distant trees" in category 2 |
| Breaking walls | refs-engines, bonds and debris in `film-physics` | 3 and 8 supply stones that are already separate parts |
| Rivers, moving water | refs-water-sky, `river` | Nothing |
| Frost | refs-tools, `effects-lessons` | Nothing |

## Ours today, and what happens to it

I opened and read each function named here. Every "none" was checked by searching `packages/`, `templates/` and `scripts/` for the subject, in several words, and the list of scans in `scripts/real-asset/stock/shelf.json`.

| Subject | Ours today | Do |
| --- | --- | --- |
| Flame | `createFlame` in `surfaces.ts`: crossed cards, a function of time, with six presets | replace; the preset `wildfire` stays with the large flame below |
| Big flame | `createVolumetricFire` in `volumetric-fx.ts`: noise in a box, with heat colours, soot and blue root | replace for torch to campfire; keep until `baku-sims` gives a better large fire |
| Campfire | `createCampfire` in `outdoor-kit.ts`: ray-marched flames, charred logs, glowing coals, sparks, flicker | extend: compare flames, logs and coals one by one |
| Candles | `createFlickeringCandles`: one solid flame shape | replace the flame, keep the candle |
| Lava | `WATER_PRESETS.lava` in `surfaces.ts`: `createWaterSurface` with an orange glow and slow flow. No crust, no cooling | replace, and remove the preset |
| Engine plume | `FLAME_PRESETS.thruster` in `surfaces.ts`: crossed cards. The heat shimmer is a separate pass, `post-optics.ts` | replace the flame, keep the shimmer |
| Hot metal | a blackbody colour helper, plain glowing colours on the buffet heaters. Nothing heats up or cools down over time | new |
| Trees, general | `createProceduralTree` in `grass.ts`: the ez-tree package, cones if it fails. Used by `createForest` and the farm | replace |
| Spruce | `growSpruceSpecies` in `nature.ts`: our own, 3 detail levels, scanned bark and branches. Used by `forest-clearing` | keep apart until it loses its comparison; scanned bark may win |
| Savanna trees | `growAcaciaSpecies` in `nature.ts`. Used by both savanna sets | keep apart |
| Garden tree | `growGardenTreeSpecies`: an acacia skeleton with a round crown. Used by `living-room-home` and `savanna-highway` | replace |
| Dome tree | `createAcaciaTree`. Used by `home.ts` | replace together with the garden tree |
| Palms, mangroves | `coastal-kit.ts` | keep; not compared |
| Scanned trees | keyaki, ginkgo and birch in `sets/park.ts`, farm models | keep, first choice near the camera |
| Leaves in light and wind | `createFoliageMaterial` in `nature.ts`: shade, light through leaves, snow | extend: `windBend` already flutters by position; each leaf should turn about its own stalk |
| Distant trees | **three** kinds of tree pictures: `createTreeImpostorAtlas` in `grass.ts`, `buildImpostorForest` in `forest.ts`, `buildOctahedralImpostorForest` in `impostor-octahedral.ts`; also `foliage-mips.ts` | keep the octahedral kind and `foliage-mips.ts`, replace the other two, see category 2 |
| Cut log | `createFelledLog`, `createEndGrainMaterial` in `outdoor-kit.ts`: rings, splits, bark | extend: a cut that follows the shape of the grown trunk |
| Boulder, cliff | scanned boulders and three scanned cliffs on the shelf (`namaqualand_cliff_01`, `_02`, `coastal_cliff_01`); `makeProceduralBoulder` as a fallback in `forest-clearing` and `savanna-enclosure` | keep the scans, replace the fallback |
| Small stones | private `createProceduralStone` in `outdoor-kit.ts`: a dented ball | replace |
| Stone material | `createProceduralStone` in `procedural-pbr.ts`, for walls and slabs | keep apart |
| Moss | colour only: the `mossy` tint of the ground, green cracks in `createKageStoneTextures`. Scans: `rock_moss_set_01`, `_02`, one log | extend: real tufts on top |
| Grass | `createGrassField`, `createGrassFieldLOD`, `sowGrassField`, `createTroddenGrass` | keep |
| Crops | `createCropRows` in `farm/crops.ts`: maize only | extend |
| Meadow flowers | none in code; seven scanned plants on the shelf, such as dandelion, celandine and gazania. `savanna-highway` has dry meadow grass | extend: compare with the scans first |
| Climbers, hanging vines | none | new |
| Ferns, bushes | `fern_02` and four shrubs as scans; `ProceduralFern` in `tropical-beach`, `buildProceduralShrub` in `park.ts` | keep; one test, see category 2 |
| Sandwich, steak | `createEggSandwich`, `createEatenSandwich` with bite states, `createRawSteak`, which also takes a scan | replace the shapes, keep the bite states and the scan option |
| Buffet food | scanned pieces and the morsel catalogue in `food.ts`. No food of ours changes with time | keep |
| Steam | `steamOver` in `grand-buffet/world.ts` and the `steam-jet` particles | keep |
| Fireball | `createVolumetricExplosion` in `volumetric-fx.ts`: noise ball, shock ring, embers, a function of time. It brings no light on the ground and no debris; `createParticleEmitter` has the presets `debris`, `sparks` and `dust-puff`, and `film-physics` has `bakeScatter` | extend the surroundings with those (6); the ball itself waits for `baku-sims` |
| Gunfire | `gunfire.ts` (`createTracers`, `createCasings`) and `createMuzzleFlash` | keep; vfx-forge's autocannon has the same three things, tied to its own scene |
| Smoke from files | `createVdbVolume` in `vdb.ts` | keep; owned by `baku-sims` |
| Water hits | `createWaterSplashes` in `particles.ts`: a stone-in-water splash, start speed 2.8 m/s, drops of 3 to 9 mm, 300 drops and a solid jet, a function of age | keep, and add the blast as its own mode |
| Dog | `DOG_GAITS` in `real-actor/src/travel/bodies.ts`: walk, trot, run and sneak, chosen by speed in `motion.ts` | extend, only where a table looks better |
| Lion, kudu, deer | recorded clips | keep |
| Birds | `createProceduralBird` in `wildlife.ts` folds the whole wing at the shoulder; only its test uses it. `birds.ts`: crows with flat wings of four triangles, egrets with recorded clips | extend with elbow and wrist, for small birds and pigeons |
| Insects | `createInsectSwarm` in `swarm.ts`: small bodies with flapping wing planes, for distant bees | keep apart; add close ones |
| Bridge | a concrete wildlife overpass in `savanna-highway/parts.ts`, with `buildCrossing` in `road.ts`, and an underpass | keep; rope, stone arch and timber bridges are new |
| Castle, ruin, loose-stone wall | none in code; flat scans such as `castle_wall_slates` and `broken_wall` | new; the scans are its materials |
| Assembly shot | none | new |
| Garden tools | scans of a watering can and a spade on the shelf; no wheelbarrow, no secateurs | keep; see "Doubtful" |

### Who uses what would be replaced

All tracked files that name the function, besides its own file. Each has to change in the same commit. Film projects are not tracked and not listed. `CAPABILITIES.md` names every public one except `createProceduralTree` and `DOG_GAITS`; `FLAME_PRESETS` and `WATER_PRESETS` stand there only by their functions.

| Function | Users in sets, props and tools | Tests and documents |
| --- | --- | --- |
| `createFlame`, `FLAME_PRESETS` | `grand-buffet/sets/kitchen.ts` (four grill flames, preset `campfire`), blood-studio `tools/pictures/stage/preset.ts`, `lookdev.ts`, `templates/film/lab/surfaces.ts`, `templates/film/src/lookdev.ts` | tests `surfaces`, `shaders-gpu`, `sky-water-sota`, pages `post-page`, `shaders-page`; `film.md`, `render.md`, two skills |
| `WATER_PRESETS.lava` | picked by name through `createWaterSurface`; no set does. `lookdev.ts` in film-stage and `templates/film/src` pass the whole preset list on | none |
| `createVolumetricFire` | `lookdev.ts` | `sota-contracts`, `mengto-fx-upgrades`, two GPU pages; `film.md`, `skill-data/lighting`, two references of `shader-art-coding` |
| `createCampfire` (extended) | `forest-clearing.ts`, camera-lab (`assets.json`, `assetsLoader.ts`, `catalog.ts`) | `lion-stare-props`, `outdoor-kit-and-fixes`, `vram-wave9-props`, `vram-wave13-props-clones` |
| `createFlickeringCandles` (extended) | camera-lab, same three files | `outdoor-kit-and-fixes` |
| `createProceduralTree`, `FOREST_TREE_PRESETS` | `farm/trees.ts`, `lookdev.ts`, blood-studio `preset.ts` | two references of `shader-art-coding` |
| `createForest` (gets files) | `lookdev.ts`, help text in live-studio `render.mjs` | `sota-contracts`, `samg-foliage-water`, `vram-wave12-stage`, `lens`, one GPU page; `film.md`, `skill-data/lighting`, two references of `shader-art-coding` |
| `growTreeVariants`, `createTreeBelt` | `farm/trees.ts`, `sets/farm.ts`, `part-samples.ts` | `vram-wave10-props` |
| `growGardenTreeSpecies` | `living-room-home.ts`, `savanna-highway/land.ts` | `leaf-atlas`, `nature-savanna`; `film.md` |
| `createAcaciaTree` | `home.ts` | `leaf-atlas`, `nature-savanna`, `s1-lifts`, `s1-world-fx-lifts`, `vram-assets-lights`, `vram-wave19-stage`, `ws1-assets-nature-setkit`; `film.md` |
| package `@dgreenheck/ez-tree` | `grass.ts`, both `package.json` files, `bun.lock` | `film.md`, four references in the skills |
| `createTreeImpostorAtlas` | `createForest` in `grass.ts`, passed on by `lookdev.ts` | `vram-assets-lights` |
| `buildImpostorForest`, `bakeTreeImpostorAtlas` | no set; passed on by `lookdev.ts` | `s1-r2-regressions`, `s1-world-fx-lifts`, `vram-assets-lights`, `vram-wave16-stage` |
| private `createProceduralStone` | inside `outdoor-kit.ts` only | none |
| `makeProceduralBoulder` | private in `forest-clearing.ts` and `savanna-enclosure.ts` | none |
| `createEggSandwich` | camera-lab, same three files | `food-urban` |
| `createEatenSandwich` | none | `food-urban` |
| `createRawSteak` | `savanna-enclosure.ts`, camera-lab, same three files | `lion-stare-props`, `vram-wave11-props`, `vram-wave13-props-clones` |
| `DOG_GAITS` | inside `bodies.ts` only | none |

## 1. Fire, embers, lava, hot metal

- **Gain:** a match, candle, campfire or gas ring that survives a close-up; embers better than our coal bed; lava with a crust that cools, and engine plumes with shock diamonds, instead of our simple presets; metal that heats and cools, which we do not have.
- **Source:** maxliebscher/FireyJS `96dcbcbe48241fcd2c877cfee1449dab2148247b`: `src/fire.js`, `flame-field.js`, `volume.js`, `combustion.js`, `presets.js`, `field.js`, `wicks.js`, `hearths.js`, `charcoal.js`, `lava.js`, `lava-field.js`, `channel.js`, `thermal.js`, `hot-metal.js`, `exhaust.js`, `particles.js`, and the helpers they import: `math.js`, `shader.js`, `batch.js`. `workshop.js`, plain CG props, is replaced by ours.
- **Target:** new `packages/film-stage/src/fire/`; `packages/film-props/src/outdoor-kit.ts`.
- **One frame alone:**
  - *Flames and sparks:* yes, except for wind. The fuel field gave the same numbers in any order (tested), 0.92 ms of processor time a frame. Each spark is worked out from the moment it was born. When a fire is lit or put out must be a time given by the shot; upstream stores the moment somebody pressed the button.
  - *Wind:* not as shipped. `windHistory` in `math.js` remembers the last 256 changes and forgets them when time jumps. Test: with wind rising from 0.2 to 0.6 at 2 s, the drift 1.5 s back, seen from t = 3, is 0.467 after playing and 0.6 when frame 3 is opened directly. Use "distance travelled at time t" from the shared `wind` instead. No extra pass.
  - *Embers and logs:* yes; their state follows from time and the fuel left.
  - *Hot metal and burning wood:* `thermal.js` steps forward. Bake its numbers (heat, glow, char, fuel, crust, temper) once for a shot into a table with one row per film frame. A track of 20 s takes 0.15 ms (measured). Called 24, 30 or 60 times a second it gave the same values within 0.0001.
  - *Lava:* `lava.js` `update` steps heat and flow forward, with steps that depend on how often it is called, and at most 1,200 of them for one call, so a jump of more than 80 s uses coarser steps. Bake the same kind of table with a fixed step of 1/60 s from the start of the shot. The surface is then a function of that row. Cost not measured.
  - *Large smoke:* not from here; see `baku-sims`.
- **Weight:** no dependency; about 35 kB gzip for flames, 55 kB more with lava; one 406 kB charcoal picture, or a CC0 scan in its place.
- **Licence:** MIT notice of FireyJS, copied as it is: "Max Liebscher and FireyJS contributors".
- **Compare:** `createCampfire` and `createFlickeringCandles` against ours and upstream's `?scene=embers&t=16&gpu`, `?scene=candle&gpu`; `WATER_PRESETS.lava` against its lava and `FLAME_PRESETS.thruster` against its exhaust; the buffet grill before and after. Check the list of fire faults in `refs-tools-mengto.md`.
- **Needs from the port:** gpu-core, scene depth for soft contact, bloom, and `wind` first.
- **Replaces:** `createFlame` and `FLAME_PRESETS` with their users above, `WATER_PRESETS.lava`, the flame meshes in campfire and candles, and `createVolumetricFire` for small fires. `wildfire` is a large fire, which this category leaves out: until `baku-sims` has one, its users get `createVolumetricFire`.

## 2. Trees

- **Gain:** oak, beech, birch, maple, willow and pine with real branching, bark, root flare and seasons; stumps and logs cut from the same tree; hanging vines.
- **Change of plan:** do **not** port the generator. `src/grow.js` imports 262 files with 83,400 lines, because the data of every plant hangs on it. Run the pinned generator once, when an asset is prepared, and keep the finished tree on the asset shelf like a scan. It needs no browser and no graphics card, and gave the same tree twice.
- **Source:** SamG-Coder/ProcThreeTree `88284c2655d9c1bbea7af0dd06e4b0f7d23d9922`, one commit after v2.24.0:
  - run as a tool: `rules`, `grow`, then `leafWind`, `createMeshLOD` and `generateMaps` for `"bark"` and `"leaf"`. For a stump or log: `rules({ species, seed, cutHeight: 0.9 })`, then `grow`, and also `generateMaps(recipe, "cut")` for the sawn ends; `saw` is internal and cannot be called on a finished tree. An oak cut this way had 12,240 wood triangles instead of 63,088.
  - ported, wind and base material: `createTreeWindNode`, `createWebGPUTreeMaterial` and `makeDoubleFacedGeometry` in `src/webgpu.js`
  - **written again in TSL, because upstream has it only for WebGL:** all of `src/bark-shader.js` (136 lines), and the leaf light in `src/tree.js` (`applyLeafLighting`, `bothFaces`, and the needle normals). See "The look that was judged"
  - ported: `src/hanging/` with `src/random.js` (6 files, 1,400 lines)
- **Target:** new `scripts/tools/grow-tree.ts`; in film-stage `nature.ts`, `grass.ts`; in film-props `farm/trees.ts`, `sets/farm.ts`, `home.ts`, `sets/living-room-home.ts`, `outdoor-kit.ts`, new `hanging-plants.ts`; in film-worlds `savanna-highway/land.ts` and `parts.ts`; `part-samples.ts`; blood-studio `preset.ts`.
- **One frame alone:** yes. The tree is a file. Wind is a function of place and time from the shared `wind`, in the same pass, for colour and shadow alike. A season is chosen when the tree is prepared; leaves that turn during a shot need two files or our own tint.
- **Removes:** `@dgreenheck/ez-tree`, from `package.json` and `packages/film-stage/package.json`.
- **Licence:** MIT notice of ProcThreeTree. Not MIT, and never to be copied: `src/studies/` and `src/plants/brazil-domains.js` (CC BY 4.0), `src/plants/country-ranges.js` (CC BY 3.0). The tool reads them; the tree file does not contain them.
- **Must pass:**
  1. A close picture of a **fork** and one of **young bark**, ours in WebGPU against upstream's in WebGL: same tree, camera and sun. No seam at the fork, the same depth in the cracks, soft young bark.
  2. A branch against the sun, the same two renderers: the same light through the leaves.
  3. A sawn end shows rings, not bark.
  4. The saved file has its wind and bark fields in every level (check below), and one frame drawn alone equals the same frame in a played shot.
- **Compare:** `createProceduralTree("Oak Medium")` against English oak; `growSpruceSpecies` against Norway spruce; one trunk close-up; a forest at 60 m; wind shadow on the ground.
- **Needs from the port:** `wind`, then the port of `createFoliageMaterial` and the impostors.
- **Replaces:** ez-tree with `createProceduralTree` and its cones, `growTreeVariants`, `growGardenTreeSpecies`, `createAcaciaTree`. Spruce and savanna acacia only if they lose their own comparison.
- **First step:** the script and one oak, then its bark. If the oak wins, ez-tree need not be ported at all.
- **Doubt:** crowns are slightly too even, and leaves are flat cards. A new seed means a new file.

### The look that was judged

**All pictures we judged were drawn with WebGL 2.** Upstream's editor uses `WebGLRenderer` (`editor/app.js`), and `src/tree.js` patches its materials for that renderer. The WebGPU material in `src/webgpu.js` leaves most of those patches out. Ported alone it would show visible seams at forks, flatter bark and duller leaves. Nothing of the judged look is dropped, so these parts are written in TSL:

| Part | Upstream | What it does |
| --- | --- | --- |
| Fork blend | `bark-shader.js`, `joint.z` above 0 | Fades the bark of a branch into the bark of its parent. 2,087 of 45,492 wood points of the test oak |
| Young bark | `bark-shader.js`, `youngSkin` | Smooth, softer bark on young wood. 42,921 of the 45,492 points |
| Relief and its shadow | `bark-shader.js` | 12 steps along the view into the height map, then 5 steps towards the first sun lamp. It fades out by itself when the bark is small in the picture |
| Sawn ends | `bark-shader.js`, `joint.z` below 0; `webgpu.js` has this one | Reads the three "cut" maps |
| Light through leaves | `tree.js`, `applyLeafLighting` | Sun through the leaf, dimmed by shadow; highlights that fade at the edge of the crown. Ours in `createFoliageMaterial` does something similar: compare, keep one |
| Needles and shrub shoots | `tree.js`, `bothFaces` and the lines after it | Lights both sides of a needle card from above, so that a spruce does not take on the colour of the soil |

The underside colour of leaves is in `webgpu.js` already, except that petals must not get it.

**Weight of the bark:** up to 17 extra readings of the height map for each bark pixel in a close-up, none far away. Not measured on the card. Only the direction of view and of the sun matter, so each frame can be drawn alone.

### What the saved file must keep

`grow` alone writes no wind. `leafWind` must run **in the tool, before saving**: it reads working data that a saved file no longer has, and then returns without a message. Tested on an oak: 801,999 of 918,648 wind values were not zero on the fresh tree, and 0 of 918,648 on the same tree after saving and loading.

| Mesh | Must keep for each corner point |
| --- | --- |
| Leaves | `position`, `normal`, `color`, `uv`, `wind` (4 bytes: weight, phase, flex, width) |
| Wood | `position`, `normal`, `color`, `uv`, `joint` (3 numbers), `youngSkin` (1 number). Only `bark-shader.js` reads `youngSkin` and the fork part of `joint`; `webgpu.js` reads only the sawn ends in `joint` |

- With the materials: the depth of the bark relief (`0.022` for the coarse bark types in `src/designer.js`, else `0.011`, times `recipe.ridges`), light through the leaf, underside colour and its share, and whether the cards are needles. Write them into `extras`; the finished file has no recipe to read them from.
- **The bark height is the alpha channel of the map with occlusion and roughness.** Packing to KTX2 must keep four channels, and bark maps must repeat at their edges.
- glTF wants such extra names to start with `_`, so the loader has to give them back their own names.
- Packing may shrink numbers, but may not drop or reorder these fields. Our `scripts/tools/bake-trees.ts` writes only place, normal, uv and colour, so a grown tree must not go through it.
- **Check in the script:** load the finished file again and count the values that are not zero in `wind` and `youngSkin`, and in `joint` at forks, for each detail level. None means failure. About 87 % is normal for the oak, and stays 87 % in each level of `createMeshLOD`. The bark fields survive too: at 0.028 the oak still has 1,740 young points and 155 fork points of 1,936.

### Which detail level at which distance

Triangles measured here; the finest level alone would be about five times our garden tree, which has 45,348, 34,014 and 17,952.

| Factor of `createMeshLOD` | English oak, 10 m | Before packing | Field maple, 10.5 m | Scots pine, 15.5 m |
| --- | --- | --- | --- | --- |
| 1 | 216,196 | 16.0 MB | 146,960 | 144,364 |
| 0.5 | 162,418 | 12.6 MB | 107,286 | 102,034 |
| **0.2** | 51,542 | 4.9 MB | 34,766 | 34,474 |
| 0.08 | 32,362 | 3.0 MB | 21,678 | 22,124 |
| **0.028** | 11,488 | 1.1 MB | 7,740 | 7,220 |

The file keeps three levels, 1, 0.2 and 0.028: 22 MB for the oak before packing. The usual mesh and KTX2 packing should shrink this; not measured. Six maps at 512 px, three for bark and three for leaves, add 6.3 MB raw. An earlier version said nine maps and 9.4 MB: my test had made the leaf maps twice. A tree with sawn ends needs three more, at 1024 px for the oak: 12.6 MB raw. One tree takes 0.1 to 0.2 s to grow; its maps took 0.8 to 2 s with the leaf maps made twice, so less in truth.

A proposal, to be confirmed by a picture. The distances are for a 10 m tree and a lens that sees 40° from top to bottom:

| Tree on screen | Distance | Level |
| --- | --- | --- |
| Taller than 1.5 pictures: a trunk or branch close-up | under 9 m | 1, for one or two trees |
| Down to a third of the picture | 9 to 40 m | 0.2, about the cost of our garden tree |
| Smaller | 40 to 55 m, and all distant trees of a set that has no impostors | 0.028 |
| Smaller still, in `createForest` | from 55 m, as today | tree pictures, see below |

`living-room-home.ts` draws its four near trees and the whole belt at our finest level today. The four take 0.2, the belt 0.028.

### Distant trees

**What the tool produces:** meshes only, one file for each tree, three levels. It makes no tree pictures, because that needs a graphics card. The renderer makes them from level 0.2 when a film loads.

**What we have today is three kinds, not two:**

| Kind | Used by | State |
| --- | --- | --- |
| `createTreeImpostorAtlas`, `grass.ts` | `createForest`, so this is the one that forests really show | 64 views with a lamp from a fixed side baked in. Its material takes no light and no shadow, so distant trees ignore the sun of the scene. What it throws into the shadow map was not checked |
| `buildImpostorForest`, `forest.ts`, the turntable | no set | 24 views, 8 around at 3 heights. Colour, normal and occlusion, no depth. Casts and receives no shadow |
| `buildOctahedralImpostorForest`, `impostor-octahedral.ts` | no set, only a test | 25 views. Colour, normal, depth and roughness. Casts with its own caster and receives |

refs-engines compares two routes for shadows between distant trees. Our tree files work with both. What each needs:

| | Route A: a caster for the turntable | Route B: the octahedral kind for all |
| --- | --- | --- |
| Shadow | New depth material. Without stored depth it is the shadow of a flat card turned to the sun; above 58° it has no fitting view | There already, with depth, so the shadow has the shape of the crown |
| Taking our trees | The capture must change: it reads only the red part of `color` as shade, but our trees store a full tint there. Leaf edge 0.35 instead of 0.43 | Takes them as they are: full tint, normals, occlusion and roughness, leaf edge 0.43 by default |
| Pictures | One atlas holds several trees | One atlas and one draw for each tree file. Eight different trees are eight atlases: measure the memory |
| Also needed | Faults in lines 422, 473 and 474 of `forest.ts` | Its own wind setting gives way to the shared `wind` |
| In both | `createForest` must be switched over to it; picture and shadow pass written in TSL; crown light from refs-engines; no jump in brightness or shadow at 55 m | same |

**Decision: route B, and remove the other two kinds.** refs-engines recommends the same. It counted two kinds; the third, in `createForest`, goes with them. Our trees fit B without a change to the capture. B still needs what refs-engines lists: several kinds of tree in one forest, one mesh for each kind in each 260 m piece of land, and a fade for each tree in the picture and in its shadow. Fork blend and young bark are not in the pictures; at 55 m that should not show, but the change at 55 m must be looked at.

**The crown, for `forest-light`.** The tool measures it from the leaves before saving and writes it into `extras` of the file: middle and size of the egg shape in metres, mean leaf colour, and the leaf area. Leaf area divided by the volume of the egg gives the leaf density, which refs-engines otherwise sets by a rule. The leaf area must be counted with the cut-out edge of the leaf picture, not the whole card. Not tried yet.

`createForest` also has to keep the new materials. Today `upgradeToStandardMaterial` rebuilds them and would drop `wind`, bark and leaf light.

### How a set gets its trees

1. **The generator.** The script fetches the pinned commit as source into `vault/tools/ProcThreeTree-<commit>`, which Git ignores, and checks the hash. It runs no script of the package. It uses our `three`.
2. **The recipe.** Species, seed, height, season and commit stand in a tracked file beside the other packs, `scripts/real-asset/packs/*.json`. `mangrove-trees.json` is the model. Anybody can grow the same tree again.
3. **The output.** One GLB with three levels, and KTX2 maps, on the asset shelf.
4. **The set.** It names the tree in its asset list, as it does for a scan, and waits for it while loading. `createAcaciaTree` and `growGardenTreeSpecies` return at once today, so `home.ts`, `living-room-home.ts` and the two `savanna-highway` files must learn to wait. They choose a tree by species and height instead of `reach` and `trunk`.
5. **Without the file** the set stops with an error that names the command to run, as `loadOakWoods` in `savanna-highway/land.ts` does. There are no cones and no simpler tree in its place. A house exterior that is asked for no trees stands without them.

### Which species replaces what

| Ours today | New |
| --- | --- |
| Ash Small, Medium, Large | White Ash, young, middle, old |
| Aspen, three sizes | Quaking Aspen |
| Oak, three sizes | English Oak |
| Pine, three sizes | Scots Pine |
| Bush 1, 2, 3 | Common Hazel, Guelder Rose, Common Hawthorn |
| Garden tree in `living-room-home`, dome tree in `home` | Field Maple, 9 m |
| `growValleyOak` in `savanna-highway` | Valley Oak |
| `growChaparral` in `savanna-highway` | Chamise |
| `growToyon` in `savanna-highway` | **not in the catalogue.** Try Strawberry Tree; if it does not look right, this bush needs a scan before `growGardenTreeSpecies` can go |

### Undergrowth

We have the scans `fern_02` and four shrubs, and WeedsJS's own ferns look drawn. ProcThreeTree has ferns too: by default three crossed cards of 6 triangles, with `detail: "closeup"` real fronds (Bracken 43,536 triangles, Ostrich Fern 39,176, measured). Before closing this, put one Bracken and one Ostrich Fern beside `fern_02`. No picture was made: no graphics card work was allowed this round.

## 3. Rock formations

- **Gain:** cliffs of a chosen shape and size with layers and overhangs (the shelf has three fixed scans), basalt columns, cobbles seated in the soil, blocks that match the scar they broke from.
- **Source:** maxliebscher/GeoloJS `89d491bcf6de8132fab78803b053ee27c8c75a93`: all of `src/` except the browser workers, `three.js` and five `landscaping-*` files that only those use. `compile` needs 31 files; with the material `webgpu.js` and `weather.js` it is 33 files, 7,100 lines. The exact list is in `upstream.json`.
- **Target:** new `packages/film-props/src/rocks/`, `packages/film-stage/src/rock-material.ts`.
- **One frame alone:** yes. A rock is built once from its seed and stands still. A rockfall is a bake of `film-physics`. No extra pass.
- **Weight:** no dependency; 80 kB gzip; about 2 MB for each CC0 scan set. A formation builds in 0.1 to 0.4 s (measured), a full scene in up to 2.4 s (demo counter).
- **Licence:** MIT notice of GeoloJS. Do not take its AI-made maps; use Poly Haven CC0 scans.
- **Compare:** upstream's red sandstone wall, seed 42, beside the scan `namaqualand_cliff_01`; a hand-high close-up of basalt; our dented ball beside a cobble.
- **Needs from the port:** gpu-core; the asset script for scans.
- **Replaces:** the private stone in `outdoor-kit.ts` and the fallback `makeProceduralBoulder`.
- **Works with:** category 4 for moss, `film-physics` for rockfalls.

## 4. Moss, meadow, grain, climbers

- **Gain:** moss with real height on any rock, root or wall; flowering meadows; wheat and barley; ivy that follows a wall.
- **Source:** maxliebscher/WeedsJS `777118108a958c673ee527118291cecff04b4624`:
  - moss: `src/surface-{cover,net,proxy,field,geometry,tuft,map}.js`, `taxonomy.js`, `seed.js`; 9 files, 1,700 lines, complete
  - flowers: `src/meadow-flowers.js`, `botany.js`; grain: `src/heritage-grains.js`
  - climbers: `src/climber-plan.js`, `climber-support.js`, `climbing.js`, `climber-detail.js`, `climbing-rose.js`, `wall.js`, `species.js`
  - Of `src/plants.js` only `plantBuilder` and `helpers`. The file imports about 50 plant files; do not follow it.
  - Replaced by ours: `biome.js`, `community.js`, `arable.js`, `crops.js` (sowing and drawing), `foliage.js`, `tissue.js` (leaf material).
- **Target:** `packages/film-stage/src/surface-cover.ts`; `packages/film-props/src/meadow.ts`, `climbers.ts`, `farm/crops.ts`.
- **One frame alone:** yes. Plants are built once from a seed, growth is a value from 0 to 1, wind comes from the shared `wind`. The bending of plants behind a walker is **not**: `contacts.js` steps forward and remembers the last position. Take the walker's path at t and a moment before t instead. No extra pass.
- **Weight:** no dependency; code size of this selection not measured. The moss stone has 231,000 triangles; the maize field ran at 56 fps at 1600 × 900 on the RTX 3060 (demo counter).
- **Licence:** MIT notice of WeedsJS.
- **Compare:** flowers against the scanned dandelion and celandine; the same scanned rock bare, with today's coloured moss, and with ours; the farm set with grain.
- **Needs from the port:** gpu-core, `wind`, the ported grass, which keeps its own code.
- **Replaces:** nothing. Moss lies on top of the ground tint.
- **Order inside:** moss first. It is the clear winner; stop after it if time is short.

## 5. Food that cooks and spoils

- **Gain:** bread, pastry, sushi, cheese with a proper inside, and any of them browning, burning or moulding during a shot. Croissant, bread basket, cheese and sushi exist as scans in the buffet, but they cannot change.
- **Source:** maxliebscher/FoodsJS `2deacca0172c927bef855d106f38a1cf7d832b15`, 3 commits after v0.3.0: `src/grain.js`, `skins.js`, `pantry.js`, `kitchen.js`, `math.js`, `mesher.js`, `parts.js`, `ware.js`, `plan.js`, `index.js`, about 30 entries of `dishes.js`, and `world/{bakery,larder,kit}.js`. `tables.js`, `steam.js` and the rest of `world/` stay out.
- **Target:** `packages/film-stage/src/food-material.ts`, `packages/film-props/src/food/`.
- **One frame alone:** yes. `cook` takes minutes and `age` takes days; both answer for any moment without the one before. No extra pass.
- **Weight:** no dependency, no picture files; an estimated 80 kB gzip for 30 dishes. A loaf builds in 0.3 to 0.5 s (measured).
- **Licence:** MIT notice of FoodsJS: "Max Liebscher and FoodsJS contributors".
- **Compare:** `createEggSandwich` and `createRawSteak` against ours; sourdough cut face in close-up; `cook` at 0, 30, 120 minutes in any order.
- **Needs from the port:** gpu-core with 3D noise textures.
- **Replaces:** the shapes of `createEggSandwich`, `createEatenSandwich` and the made-up steak of `createRawSteak`.

## 6. What surrounds a blast

- **Gain:** a fireball that lights the ground and the smoke, throws sparks, grit and fragments, and pushes a ring of dust. Today ours floats in the air by itself, and debris, sparks and dust have to be added by hand.
- **The fireball itself is not here.** `baku-sims` in refs-tools owns simulated smoke and fire. Two solvers would be one too many, and Baku runs outside our code.
- **Source:** ideas from kevintngo/vfx-forge `52b2b79fe2ae3464f216405b782e8b49acbca236`: `effects/explosion.js` (`SPARK_UPDATE`, `EMBER_UPDATE`, `GRIT_UPDATE`), `effects/meteor.js`, `engine/07_geometry.js`.
- **Target:** `createVolumetricExplosion` in `packages/film-stage/src/volumetric-fx.ts`, used with its own ball or with a `vdb.ts` take.
- **One frame alone:** not as shipped. Upstream moves every spark forward from the last step and lets the gas carry it. Use the presets `debris`, `sparks` and `dust-puff` of `createParticleEmitter` and `bakeScatter` of `film-physics` first, and write new code only for what they cannot do. Each particle is worked out from its birth, start speed and drag. Light on the ground follows the brightness of the take at that moment: one number for each frame, worked out when the take is prepared. No extra pass; cost not measured.
- **Weight:** a few hundred lines. **Licence:** ideas only; credit vfx-forge.
- **Compare:** today's explosion, ours, and upstream's still `renders/stills/explosion.jpg`.
- **Needs from the port:** `vdb.ts`; dust and chips agreed with the debris category of refs-engines.
- **Replaces:** nothing. The noise ball leaves when a Baku fireball beats it beside each other.
- **Reserve:** vfx-forge's gas solver (`engine/05_fluid.js`, `06_volume.js`). It steps at 60 Hz, so it would need a bake: up to 1.5 GB raw for 9 s at 128 × 128 × 112 (calculated), less when empty blocks are skipped. Decide after the owner's first Baku fireball. Its page never became ready here in seven tries, so its look in motion and its speed are unproven.

## 7. Water column of an underwater blast

- **Gain:** a white column of many thin jets with falling spray, metres high. Ours today is the splash of a stone dropped in water.
- **Source:** ideas from vfx-forge, same commit: `effects/water.js` `WATER_UPDATE` (jets, start speeds, drag by drop size) and `SPRAY_UPDATE`.
- **Target:** a blast mode of its own beside the small splash in `createWaterSplashes`, `packages/film-stage/src/particles.ts`. refs-water-sky says "keep" for that function, and this keeps it.
- **One frame alone:** not as shipped; both step forward, and the mist is carried by the gas solver. Ours stays a function of age: every drop has a birth time and a path under gravity and drag. Mist is soft puffs that fade with age. No extra pass; cost not measured.
- **Weight:** a few hundred lines. **Licence:** ideas only; credit vfx-forge.
- **Compare:** the blast: our splash made large, ours, and upstream's still `renders/stills/water.jpg`.
- **Needs from the port:** the sea of refs-water-sky, which must rise and foam around the foot.
- **Replaces:** nothing at first. The solid jet may be right for a dropped stone: compare one small splash with thin jets, and remove it only if they win there too.
- **Doubt:** judged from one still picture. If a film needs a slow close shot, a Baku liquid is the better way.

## 8. Bridges, castle walls, assembly shots

- **Gain:** rope, stone arch and timber bridges, beside the concrete overpass we have; walls made of single stones that can fall; castle towers, walls and ruins; "how it was built" shots where parts lock together.
- **Source:** maxliebscher/KonstruktJS `5565a78c26722b911d1abf47e116142ef3563b24`:
  - bridges: `src/crossings/` with `stone/path.js`, `paths/strip.js`, `terrain/site.js`, `outlet.js`
  - walls: `src/stonecraft/`, `src/stone/` with `apertures.js`, `terrain/mesh.js`, `rigid.js`
  - castle: `src/castle/stonework.js`, `parts.js`, `facing.js`; its materials are replaced by ours
  - assembly: `src/assemblyRig.js`, `assemblyOrder.js`, `rigGroup.js`
  - Not `src/structure.js`: it imports 121 files, nearly the whole library. Call the builders directly.
- **Target:** new `packages/film-props/src/structures/`. The overpass stays in `savanna-highway`: it is part of that road.
- **One frame alone:** yes. Buildings stand still, and the assembly rig takes one progress value from 0 to 1. A falling wall is a bake of `film-physics`. No extra pass.
- **Weight:** no dependency; about 11,700 lines. A bridge builds in under 25 ms with 10,000 to 45,000 triangles (measured); two towers with a wall and rubble in under 40 ms with 10,900.
- **Licence:** MIT notice of KonstruktJS.
- **Compare:** rope bridge with our scanned wood against upstream's gorge page; one castle tower against upstream's `castle.html`, run from the clone.
- **Needs from the port:** film-props materials, film-physics.
- **Replaces:** nothing.
- **Doubt:** with upstream's own materials it looks like a catalogue. It earns its place only with scanned wood and stone.

## 9. Steps for dog and hoofed animals, close-up insects

- **Gain:** measured step timing for a horse, cow, bear, goat or deer model. The deer has a clean walk (`fallowWalk`) and a clean gallop with two flights in each stride of about 0.47 s (`roeBack`, `roeFore`, `roeHind`). Also perhaps a better trot and run for the dog; elbow and wrist folding for small birds and pigeons; a bumblebee for a macro shot.
- **Why it is last now:** only tables from CC0, CC BY, MIT, Apache-2.0, published papers or public domain plates may be taken. The table of every export, with source and licence, is in [maxliebscher__animaJS.md](../../../reference-repos/maxliebscher__animaJS.md#every-movement-table). It removes:
  - the bison altogether; the gallop of cattle, pig and sheep; the canter of the horse; the jump, the trot and the slower gathered gallop of deer; the clock of the sheep's trot, whose source is unknown (use the goat's)
  - the wings of birds of prey, heron, stork, owl, duck, swan and gull; take-off and landing of the pigeon
  - the wing beat of butterfly and dragonfly, the steps of the garden ant, the take-off of bees
- **What is left of folding wings:** pigeon in level flight and climbing, small songbirds, chukar, swallow, swift and martin. None of the large birds a film usually shows.
- **Correction:** the first version said our dog knows only one walk. It has four gaits, `DOG_GAITS`, and changes between them by speed. The tables must beat those.
- **Source:** maxliebscher/animaJS `c388cbdb905eb77638b597828aee85b4e121a425`, 13 commits after v0.7.1. **Named exports only, never a whole file.** Tables from `src/stride-tracks.js`, `hoof-tracks.js`, `equine-strides.js`, `canine-strides.js`, `bear-strides.js`, `stock-strides.js`, `bird-flight-tracks.js`, `insect-{stride,flight,leap,swim}-tracks.js`; code from `footfall.js`, `frame.js`, `bird-wings.js`, `skin.js`, `field-walk.js`, `field-flight.js`, `motion.js`; single models from `assets/insects*.glb`. Not `bison-strides.js`.
- **Target:** `packages/real-actor/src/travel/bodies.ts` with a new `gait-tables.ts`; `packages/film-props/src/wildlife.ts`, new `insects.ts`; `packages/film-stage/src/birds.ts`.
- **One frame alone:** the tables, `fieldWalk` and the dragonfly's path are functions of time and phase. `makeBumblebee` too while it keeps one flower (same pose at 10 s opened directly, and played at 30 and 60 steps a second; tested). When a flower disappears it remembers the moment, so that moment must come from the shot. Our own travel code already works out the phase from the distance along the path. Processor time not measured.
- **Written by us instead:** the lift and tilt of a bee at take-off (`makeBumblebee` calls `beePitch`, `localFlight` calls `beeLift`), and a plain wing beat for butterfly and dragonfly.
- **Weight:** 5 to 20 kB for each table; insect packs of 0.5 to 4.2 MB on the shelf, loaded only when used.
- **Licence:** MIT notices of animaJS and xr843/insect-world, the Apache-2.0 notice of DogJumpingData for `hurdle`, the MIT notice of the pigeon data, and a CC BY credit for each table used.
- **Possible later, owner decides:** ten tables measured on Pexels clips stay out for now, among them the horse canter and duck, swan and gull. List, clip pages and licence points are in the same file.
- **Compare:** our dog at walk, trot and gallop with `DOG_GAITS` and with the tables, side view, feet marked.
- **Needs from the port:** real-actor.
- **Replaces:** the numbers of `DOG_GAITS`, only where a table wins.
- **Order inside:** the bumblebee first; hoofed animals only when a film has such a model; birds last.
- **Doubt:** the sculpted cat and horse come from an AI model service with unclear rights: leave them out.

## Build order

| Order | Category | Waits for |
| --- | --- | --- |
| 1 | Fire, embers, lava, hot metal | `gpu-core`; `wind`; scene depth and bloom of film-stage |
| 2a | Trees: the script and one oak file | the scripts port (asset shelf). No graphics card |
| 2b | Trees: bark, leaves, wind, then the sets | 2a; `gpu-core`; `wind`; `createFoliageMaterial` and shadows of film-stage |
| 2c | Trees: distant pictures | 2b; built together with `forest-light` of refs-engines, which waits for it |
| 3 | Rock formations | `gpu-core`; the asset script for scans |
| 4 | Moss first; then meadow, grain, climbers | `gpu-core`. All but moss also `wind` and the ported grass |
| 5 | Food that cooks and spoils | `gpu-core` with 3D noise textures; film-props |
| 6 | What surrounds a blast | film-stage volumetrics and particles; dust and chips agreed with the breaking category of refs-engines. A Baku fireball helps but is not needed |
| 7 | Water column | `sea` of refs-water-sky; film-stage particles |
| 8 | Bridges, castle walls, assembly shots | film-props materials; `film-physics` only for walls that fall |
| 9 | Close-up insects, then steps, then birds | film-props for insects; real-actor for steps |

1, 2a, 3, moss, 5 and 8 do not need each other and can run side by side.

## Doubtful, or too small for a category

| Idea | Source | Doubt |
| --- | --- | --- |
| True outline for parallax walls | owenyuwono/apate `src/shell.glsl` | An option for `applyParallaxOcclusion`, which today moves the picture and shades itself but keeps a straight edge. One frame alone: yes, camera and light only. Offline we can also afford real geometry. |
| Wheelbarrow, watering can, secateurs | AlltagJS `src/garden/` | Good close-up wheel, but only when a film needs the object. The shelf already has a scanned watering can. |
| "Where does the hand go" description for props | AlltagJS `src/plan.js`, `src/use.js` | Useful for AI-made scenes. Belongs to whoever ports film-props; not from this survey alone. |
| Neural texture compression | wrong-nebula/afntc | Training on a rented GPU for each material; KTX2 already meets our limit. Not now. |
| Half-timbered houses | Fachwerk3D | Looks like a model railway. Only if a film needs an old German town. |
| Warm up every material, light state and render target | optimize-three | One line for whoever ports `prewarmShaders` in `bounce.ts`. |
| Planet from orbit | sdf-worlds, Solar-System | Decent, but one is abandoned and the other carries non-commercial imagery. Use NASA maps. |

## Not proposed

Anime slashes and spells (00GameDevs, BlitzText), portals and shields (vfx-forge), its autocannon (`gunfire.ts` and `createMuzzleFlash` have flash, tracers and brass), toy animals, painted grass (fieldwork), camera storyboard (CameraClipsThreejs; the camera lab has it), synthesised fire sound (FireyJS; we use recordings), adaptive quality for live pages (optimize-three; it must never change a film).
