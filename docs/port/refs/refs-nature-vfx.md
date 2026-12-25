# Nature and effects: what to build

Survey of ProcThreeTree, 00GameDevs VFX, vfx-forge, sdf-worlds and the maxliebscher profile, 2026-12-25. Details and licences are in `reference-repos/`, one entry for each part in `reference-repos/upstream.json`. Every folder has a verdict in [refs-nature-vfx-coverage.md](refs-nature-vfx-coverage.md). Pictures are in `E:\mc-webgpu\scratch\refs\refs-nature-vfx`. No product code was changed.

## Rules for all categories

**1. A frame may not depend on the frames drawn before it.** Each category has a line "One frame alone" that says how. The test is always the same: draw a shot in order, then shuffled, and compare the pixels.

**2. Old code leaves only when the new one has won.** Our present code is what the port must match, until a side-by-side picture shows that the new part is better: same scene, same light, one close and one medium shot, old, new and upstream. Then the old code is removed in the same change, not kept beside the new. "Replaces" below always means "after that picture".

**3. Copy or adapt named parts.** Add none of these packages as a dependency; most are weeks old and change daily. WGSL or TSL only. Keep each MIT notice in `third-party/`.

**4. Scans stay the first choice for a single object in close-up.** These parts are for things that must burn, grow, break, move or fill a landscape.

No GPU time was measured for any part here on our card, except where a line says so.

## Categories

| # | Category | Main source | Size of work |
| --- | --- | --- | --- |
| 1 | Fire, embers, lava, hot metal | FireyJS | medium |
| 2 | Trees | ProcThreeTree, used as a tool | medium |
| 3 | Rock formations | GeoloJS | medium |
| 4 | Moss, meadow, grain, climbers | WeedsJS | medium |
| 5 | Food that cooks and spoils | FoodsJS | medium |
| 6 | What surrounds a blast | ideas from vfx-forge | small |
| 7 | Water column of an underwater blast | idea from vfx-forge | small |
| 8 | Animal gaits and close-up insects | animaJS | medium |
| 9 | Bridges, castle walls, assembly shots | KonstruktJS | small |

## One owner for each subject

Three surveys touch the same subjects. Each has one owner, and the others only hand over notes. `refs-water-sky` and `refs-engines` are on their own branches until they are merged.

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
| Light inside a forest | refs-engines, "Forests lit like real forests" | This survey supplies the tree models only |
| Breaking walls | refs-engines, bonds and debris in `film-physics` | 3 and 9 supply stones that are already separate parts |
| Rivers, moving water | refs-water-sky, `river` | Nothing |
| Frost | refs-tools, `effects-lessons` | Nothing |

## Ours today, and what happens to it

I opened and read each function named here.

| Subject | Ours today | Do |
| --- | --- | --- |
| Flame | `createFlame` in `surfaces.ts`: crossed cards, a function of time | replace |
| Big flame | `createVolumetricFire` in `volumetric-fx.ts`: noise in a box, with heat colours, soot and blue root | replace for torch to campfire; keep until `baku-sims` gives a better large fire |
| Campfire | `createCampfire` in `outdoor-kit.ts`: ray-marched flames, charred logs, glowing coals, sparks, flicker | extend: compare flames, logs and coals one by one |
| Candles | `createFlickeringCandles`: one solid flame shape | replace the flame, keep the candle |
| Lava, cooling metal, engine plume | none | new |
| Trees, general | `createProceduralTree` in `grass.ts`: the ez-tree package, cones if it fails. Used by `createForest` and `growTreeVariants` | replace |
| Spruce | `growSpruceSpecies` in `nature.ts`: our own, 3 detail levels, scanned bark and branches. Used by `forest-clearing` | keep apart until it loses its comparison; scanned bark may win |
| Savanna trees | `growAcaciaSpecies` in `nature.ts`. Used by both savanna sets | keep apart |
| Garden tree | `growGardenTreeSpecies`: an acacia skeleton with a round crown. Used by `living-room-home` and `savanna-highway` | replace |
| Dome tree | `createAcaciaTree`. Used by `home.ts` | replace together with the garden tree |
| Palms, mangroves | `coastal-kit.ts` | keep; not compared |
| Scanned trees | keyaki, ginkgo and birch in `sets/park.ts`, farm models | keep, first choice near the camera |
| Leaves in light and wind | `createFoliageMaterial` in `nature.ts`: shade, light through leaves, snow | extend with wind for each leaf |
| Distant trees | `forest.ts`, `impostor-octahedral.ts`, `foliage-mips.ts` | keep |
| Cut log | `createFelledLog`, `createEndGrainMaterial` in `outdoor-kit.ts`: rings, splits, bark | extend: a cut that follows the shape of the grown trunk |
| Boulder | scanned Namaqualand boulders; `makeProceduralBoulder` as a fallback in two sets | keep the scans, replace the fallback |
| Small stones | private `createProceduralStone` in `outdoor-kit.ts`: a dented ball | replace |
| Stone material | `createProceduralStone` in `procedural-pbr.ts`, for walls and slabs | keep apart |
| Moss | the `mossy` tint of the ground; one scanned log | extend: real tufts on top |
| Grass | `createGrassField`, `createGrassFieldLOD`, `sowGrassField`, `createTroddenGrass` | keep |
| Crops | `createCropRows` in `farm/crops.ts`: maize only | extend |
| Climbers, meadow flowers | none | new |
| Sandwich, steak | `createEggSandwich`, `createEatenSandwich` with bite states, `createRawSteak`, which also takes a scan | replace the shapes, keep the bite states and the scan option |
| Buffet food | scanned pieces and the morsel catalogue in `food.ts` | keep |
| Steam | `steamOver` in `grand-buffet/world.ts` and the `steam-jet` particles | keep |
| Fireball | `createVolumetricExplosion` in `volumetric-fx.ts`: noise ball, shock ring, embers, a function of time; no light on the ground, no debris | extend the surroundings (6); the ball itself waits for `baku-sims` |
| Smoke from files | `createVdbVolume` in `vdb.ts` | keep; owned by `baku-sims` |
| Water hits | `createWaterSplashes` in `particles.ts`: 300 drops and a solid column, a function of age | extend |
| Dog | `DOG_GAITS` in `real-actor/src/travel/bodies.ts`: walk, trot, run and sneak, chosen by speed in `motion.ts` | extend, only where a table looks better |
| Lion, kudu, deer | recorded clips | keep |
| Birds | `createProceduralBird` in `wildlife.ts`, crows and egrets in `birds.ts` | extend with folding wings |
| Insects | `createInsectSwarm` in `swarm.ts`: distant bees | keep apart; add close ones |
| Bridge, castle, loose-stone wall | none. `createWoodenPier`, `createRope` and fences exist | new |

## 1. Fire, embers, lava, hot metal

- **Gain:** a match, candle, campfire or gas ring that survives a close-up; embers better than our coal bed; lava, cooling metal and engine plumes, which we do not have.
- **Source:** maxliebscher/FireyJS `96dcbcbe48241fcd2c877cfee1449dab2148247b`: `src/fire.js`, `flame-field.js`, `volume.js`, `combustion.js`, `presets.js`, `field.js`, `wicks.js`, `hearths.js`, `charcoal.js`, `lava.js`, `lava-field.js`, `channel.js`, `thermal.js`, `hot-metal.js`, `exhaust.js`, `particles.js`, and the helpers they import: `math.js`, `shader.js`, `batch.js`. `workshop.js`, plain CG props, is replaced by ours.
- **Target:** new `packages/film-stage/src/fire/`; `packages/film-props/src/outdoor-kit.ts`.
- **One frame alone:**
  - *Flames and sparks:* yes, except for wind. The fuel field gave the same numbers in any order (tested), 0.92 ms of processor time a frame. Each spark is worked out from the moment it was born. When a fire is lit or put out must be a time given by the shot; upstream stores the moment somebody pressed the button.
  - *Wind:* not as shipped. `windHistory` in `math.js` remembers the last 256 changes and forgets them when time jumps. Test: with wind rising from 0.2 to 0.6 at 2 s, the drift 1.5 s back, seen from t = 3, is 0.467 after playing and 0.6 when frame 3 is opened directly. Use "distance travelled at time t" from the shared `wind` instead. No extra pass.
  - *Embers and logs:* yes; their state follows from time and the fuel left.
  - *Hot metal and burning wood:* `thermal.js` steps forward. Bake its numbers (heat, glow, char, fuel, crust, temper) once for a shot into a table with one row per film frame. A track of 20 s takes 0.15 ms (measured). Called 24, 30 or 60 times a second it gave the same values within 0.0001.
  - *Lava:* `lava.js` `update` steps heat and flow forward, with steps that depend on how often it is called, and gives up after 1,200 steps. Bake the same kind of table with a fixed step of 1/60 s from the start of the shot. The surface is then a function of that row. Cost not measured.
  - *Large smoke:* not from here; see `baku-sims`.
- **Weight:** no dependency; about 35 kB gzip for flames, 55 kB more with lava; one 406 kB charcoal picture, or a CC0 scan in its place.
- **Licence:** MIT notice of FireyJS.
- **Compare:** `createCampfire` and `createFlickeringCandles` against ours and upstream's `?scene=embers&t=16&gpu`, `?scene=candle&gpu`. Check the list of fire faults in `refs-tools-mengto.md`.
- **Needs from the port:** gpu-core, scene depth for soft contact, bloom, and `wind` first.
- **Replaces:** `createFlame`, `FLAME_PRESETS`, the flame meshes in campfire and candles, and `createVolumetricFire` for small fires.

## 2. Trees

- **Gain:** oak, beech, birch, maple, willow and pine with real branching, bark, root flare and seasons; stumps and logs cut from the same tree; hanging vines.
- **Change of plan:** do **not** port the generator. `src/grow.js` imports 284 files with 89,530 lines, because the data of every plant hangs on it. An earlier version of this survey said "about 20 entries, 400 kB"; that was wrong. Run the pinned generator once, when an asset is prepared, and keep the finished tree on the asset shelf like a scan. It needs no browser and no graphics card, and gave the same tree twice.
- **Source:** SamG-Coder/ProcThreeTree `88284c2655d9c1bbea7af0dd06e4b0f7d23d9922`, one commit after v2.24.0:
  - run as a tool: `grow`, `rules`, `generateMaps`, `saw` and the detail levels of `src/lod.js`
  - ported: the wind data for each leaf in `src/leaf-wind.js`; `createTreeWindNode` and `createWebGPUTreeMaterial` in `src/webgpu.js`, only where they beat `createFoliageMaterial`; `src/hanging/` (6 files, 1,400 lines)
- **Target:** new `scripts/grow-tree.ts`, which writes one model with maps for a species, seed and season; `nature.ts`, `grass.ts`; `packages/film-props/src/farm/trees.ts`, `outdoor-kit.ts`, new `hanging-plants.ts`.
- **One frame alone:** yes. The tree is a file. Wind is a function of place and time from the shared `wind`, in the same pass, for colour and shadow alike. A season is chosen when the tree is prepared; leaves that turn during a shot need two files or our own tint.
- **Weight:** measured before any packing:

  | Tree, 1 seed | Shape | After gzip | Nine maps at 512 px |
  | --- | --- | --- | --- |
  | English oak | 15.1 MB | 8.2 MB | 9.4 MB raw |
  | Silver birch | 11.9 MB | 6.3 MB | 9.4 MB raw |
  | Norway spruce | 9.1 MB | 4.9 MB | 9.4 MB raw |

  The usual mesh and KTX2 packing should shrink this; not measured. One tree takes 0.1 to 0.2 s to grow and 0.8 to 2 s for its maps.
- **Removes:** `@dgreenheck/ez-tree`.
- **Licence:** MIT notice of ProcThreeTree. The CC BY tables in `src/studies/` stay out.
- **Compare:** `createProceduralTree("Oak Medium")` against English oak; `growSpruceSpecies` against Norway spruce; one trunk close-up; a forest at 60 m; wind shadow on the ground.
- **Needs from the port:** `wind`, then the port of `createFoliageMaterial` and the impostors.
- **Replaces:** ez-tree with `createProceduralTree` and its cones, `growTreeVariants`, `growGardenTreeSpecies`, `createAcaciaTree`. Spruce and savanna acacia only if they lose their own comparison.
- **First step:** the script and one oak. If the oak wins, ez-tree need not be ported at all.
- **Doubt:** crowns are slightly too even, and leaves are flat cards. A new seed means a new file.

## 3. Rock formations

- **Gain:** cliffs with layers and overhangs, basalt columns, cobbles seated in the soil, blocks that match the scar they broke from.
- **Source:** maxliebscher/GeoloJS `89d491bcf6de8132fab78803b053ee27c8c75a93`: all of `src/` except `client.js`, `worker.js`, `refinement-worker.js` and `three.js`; 33 files, 7,100 lines hang on `compile`. The exact list is in `upstream.json`.
- **Target:** new `packages/film-props/src/rocks/`, `packages/film-stage/src/rock-material.ts`.
- **One frame alone:** yes. A rock is built once from its seed and stands still. A rockfall is a bake of `film-physics`. No extra pass.
- **Weight:** no dependency; 80 kB gzip; about 2 MB for each CC0 scan set. A formation builds in 0.1 to 0.4 s (measured), a full scene in up to 2.4 s (demo counter).
- **Licence:** MIT notice of GeoloJS. Do not take its AI-made maps; use Poly Haven CC0 scans.
- **Compare:** upstream's red sandstone wall, seed 42, beside ours; a hand-high close-up of basalt; our dented ball beside a cobble.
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
- **Compare:** the same scanned rock bare, with today's coloured moss, and with ours; the farm set with grain.
- **Needs from the port:** gpu-core, `wind`, the ported grass, which keeps its own code.
- **Replaces:** nothing. Moss lies on top of the ground tint.
- **Order inside:** moss first. It is the clear winner; stop after it if time is short.

## 5. Food that cooks and spoils

- **Gain:** bread, pastry, sushi, cheese with a proper inside, and any of them browning, burning or moulding during a shot.
- **Source:** maxliebscher/FoodsJS `2deacca0172c927bef855d106f38a1cf7d832b15`, 3 commits after v0.3.0: `src/grain.js`, `skins.js`, `pantry.js`, `kitchen.js`, `math.js`, `mesher.js`, `parts.js`, `ware.js`, `plan.js`, `index.js`, about 30 entries of `dishes.js`, and `world/{bakery,larder,kit}.js`. `tables.js`, `steam.js` and the rest of `world/` stay out.
- **Target:** `packages/film-stage/src/food-material.ts`, `packages/film-props/src/food/`.
- **One frame alone:** yes. `cook` takes minutes and `age` takes days; both answer for any moment without the one before. No extra pass.
- **Weight:** no dependency, no picture files; an estimated 80 kB gzip for 30 dishes. A loaf builds in 0.3 to 0.5 s (measured).
- **Licence:** MIT notice of FoodsJS.
- **Compare:** `createEggSandwich` and `createRawSteak` against ours; sourdough cut face in close-up; `cook` at 0, 30, 120 minutes in any order.
- **Needs from the port:** gpu-core with 3D noise textures.
- **Replaces:** the shapes of `createEggSandwich`, `createEatenSandwich` and the made-up steak of `createRawSteak`.

## 6. What surrounds a blast

- **Gain:** a fireball that lights the ground and the smoke, throws sparks, grit and fragments, and pushes a ring of dust. Today ours floats in the air by itself.
- **The fireball itself is not here.** `baku-sims` in refs-tools owns simulated smoke and fire. Two solvers would be one too many, and Baku runs outside our code.
- **Source:** ideas from kevintngo/vfx-forge `52b2b79fe2ae3464f216405b782e8b49acbca236`: `effects/explosion.js` (`SPARK_UPDATE`, `EMBER_UPDATE`, `GRIT_UPDATE`), `effects/meteor.js`, `engine/07_geometry.js`.
- **Target:** `createVolumetricExplosion` in `packages/film-stage/src/volumetric-fx.ts`, used with its own ball or with a `vdb.ts` take.
- **One frame alone:** not as shipped. Upstream moves every spark forward from the last step and lets the gas carry it. Ours works out each particle from its birth, start speed and drag, as `createWaterSplashes` does. Light on the ground follows the brightness of the take at that moment: one number for each frame, worked out when the take is prepared. No extra pass; cost not measured.
- **Weight:** a few hundred lines. **Licence:** ideas only; credit vfx-forge.
- **Compare:** today's explosion, ours, and upstream's still `renders/stills/explosion.jpg`.
- **Needs from the port:** `vdb.ts`; dust and chips agreed with the debris category of refs-engines.
- **Replaces:** nothing. The noise ball leaves when a Baku fireball beats it beside each other.
- **Reserve:** vfx-forge's gas solver (`engine/05_fluid.js`, `06_volume.js`). It steps at 60 Hz, so it would need a bake: up to 1.5 GB raw for 9 s at 128 × 128 × 112 (calculated), less when empty blocks are skipped. Decide after the owner's first Baku fireball. Its page never became ready here in seven tries, so its look in motion and its speed are unproven.

## 7. Water column of an underwater blast

- **Gain:** a white column of many thin jets with falling spray, instead of our solid shape.
- **Source:** ideas from vfx-forge, same commit: `effects/water.js` `WATER_UPDATE` (jets, start speeds, drag by drop size) and `SPRAY_UPDATE`.
- **Target:** `createWaterSplashes` in `packages/film-stage/src/particles.ts`.
- **One frame alone:** not as shipped; both step forward, and the mist is carried by the gas solver. Ours stays a function of age: every drop has a birth time and a path under gravity and drag. Mist is soft puffs that fade with age. No extra pass; cost not measured.
- **Weight:** a few hundred lines. **Licence:** ideas only; credit vfx-forge.
- **Compare:** our splash today, ours, and upstream's still `renders/stills/water.jpg`.
- **Needs from the port:** the sea of refs-water-sky, which must rise and foam around the foot.
- **Replaces:** the solid column inside `createWaterSplashes`.
- **Doubt:** judged from one still picture. If a film needs a slow close shot, a Baku liquid is the better way.

## 8. Animal gaits and close-up insects

- **Gain:** measured timing for a horse, bear, bison or cow model; perhaps a better trot and gallop for the dog; folding bird wings; a bumblebee for a macro shot.
- **Correction:** this survey said our dog knows only one walk. It has four gaits, `DOG_GAITS`, and changes between them by speed. The tables must beat those.
- **Source:** maxliebscher/animaJS `c388cbdb905eb77638b597828aee85b4e121a425`, 13 commits after v0.7.1: `src/stride-tracks.js`, `hoof-tracks.js`, `equine-strides.js`, `canine-strides.js`, `bear-strides.js`, `bison-strides.js`, `stock-strides.js`, `footfall.js`, `frame.js`; `bird-flight-tracks.js`, `bird-wings.js`, `skin.js`; `insect-{stride,flight,leap,swim}-tracks.js`, `field-walk.js`, `field-flight.js`, `motion.js`; single models from `assets/insects*.glb`.
- **Target:** `packages/real-actor/src/travel/bodies.ts` with a new `gait-tables.ts`; `packages/film-props/src/wildlife.ts`, new `insects.ts`; `packages/film-stage/src/birds.ts`.
- **One frame alone:** the tables, `fieldWalk` and the dragonfly are functions of time and phase. `makeBumblebee` too while it keeps one flower (same pose at 10 s opened directly, and played at 30 and 60 steps a second; tested). When a flower disappears it remembers the moment, so that moment must come from the shot. Our own travel code already works out the phase from the distance along the path. Processor time not measured.
- **Weight:** 5 to 20 kB for each table; insect packs of 0.5 to 4.2 MB on the shelf, loaded only when used.
- **Licence:** MIT notices of animaJS and xr843/insect-world, plus the CC BY credits of each table used.
- **Compare:** our dog at walk, trot and gallop with `DOG_GAITS` and with the tables, side view, feet marked.
- **Needs from the port:** real-actor.
- **Replaces:** the numbers of `DOG_GAITS`, only where a table wins.
- **Doubt:** tables fitted to CC BY-SA clips need a decision about rights. Leave them out. The sculpted cat and horse come from an AI model service with unclear rights: leave them out too.

## 9. Bridges, castle walls, assembly shots

- **Gain:** rope, stone and timber bridges; walls made of single stones that can fall; castle towers, walls and ruins; "how it was built" shots where parts lock together.
- **Source:** maxliebscher/KonstruktJS `5565a78c26722b911d1abf47e116142ef3563b24`:
  - bridges: `src/crossings/` with `stone/path.js`, `paths/strip.js`, `terrain/site.js`, `outlet.js`
  - walls: `src/stonecraft/`, `src/stone/` with `apertures.js`, `terrain/mesh.js`, `rigid.js`
  - castle: `src/castle/stonework.js`, `parts.js`, `facing.js`; its materials are replaced by ours
  - assembly: `src/assemblyRig.js`, `assemblyOrder.js`, `rigGroup.js`
  - Not `src/structure.js`: it imports 130 files, the whole library. Call the builders directly.
- **Target:** new `packages/film-props/src/structures/`.
- **One frame alone:** yes. Buildings stand still, and the assembly rig takes one progress value from 0 to 1. A falling wall is a bake of `film-physics`. No extra pass.
- **Weight:** no dependency; about 11,700 lines. A bridge builds in under 25 ms with 10,000 to 45,000 triangles (measured); two towers with a wall and rubble in under 40 ms with 10,900.
- **Licence:** MIT notice of KonstruktJS.
- **Compare:** rope bridge with our scanned wood against upstream's gorge page; one castle tower against upstream's `castle.html`, run from the clone.
- **Needs from the port:** film-props materials, film-physics.
- **Replaces:** nothing.
- **Doubt:** with upstream's own materials it looks like a catalogue. It earns its place only with scanned wood and stone.

## Doubtful, or too small for a category

| Idea | Source | Doubt |
| --- | --- | --- |
| True outline for parallax walls | owenyuwono/apate `src/shell.glsl` | An option for `applyParallaxOcclusion`, which today moves the picture and shades itself but keeps a straight edge. One frame alone: yes, camera and light only. Offline we can also afford real geometry. |
| Wheelbarrow, watering can, secateurs | AlltagJS `src/garden/` | Good close-up wheel, but only when a film needs the object. |
| "Where does the hand go" description for props | AlltagJS `src/plan.js`, `src/use.js` | Useful for AI-made scenes. Belongs to whoever ports film-props; not from this survey alone. |
| Neural texture compression | wrong-nebula/afntc | Training on a rented GPU for each material; KTX2 already meets our limit. Not now. |
| Half-timbered houses | Fachwerk3D | Looks like a model railway. Only if a film needs an old German town. |
| Warm up every material, light state and render target | optimize-three | One line for whoever ports `prewarmShaders` in `bounce.ts`. |
| Planet from orbit | sdf-worlds, Solar-System | Decent, but one is abandoned and the other carries non-commercial imagery. Use NASA maps. |

## Not proposed

Anime slashes and spells (00GameDevs, BlitzText), portals and shields (vfx-forge), toy animals, painted grass (fieldwork), camera storyboard (CameraClipsThreejs; the camera lab has it), synthesised fire sound (FireyJS; we use recordings), adaptive quality for live pages (optimize-three; it must never change a film).
