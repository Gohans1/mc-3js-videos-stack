# Nature and effects: what to build

Survey of ProcThreeTree, 00GameDevs VFX, vfx-forge, sdf-worlds and the maxliebscher profile, 2026-12-25. Details, licences and upstream commits are in `reference-repos/`. Pictures are in `E:\mc-webgpu\scratch\refs\refs-nature-vfx`.

Rules for all categories:

- Copy or adapt the named parts. Add none of these packages as a dependency; most are days old and change daily.
- WGSL or TSL only. Every frame depends on time and seed alone.
- Delete what a category replaces in the same change.
- Keep the MIT notice of each source in `third-party/`, and fill `reference-repos/upstream.json`.
- "Compare" means one close shot and one medium shot, same light and camera: today's version, ours, upstream.
- Scans stay the first choice for a single object in close-up. These parts are for things that must burn, grow, break, move or fill a landscape.

| # | Category | Main source | Size of work |
| --- | --- | --- | --- |
| 1 | Fire, embers, lava, hot metal | FireyJS | medium |
| 2 | Trees | ProcThreeTree | large |
| 3 | Rock formations | GeoloJS | medium |
| 4 | Moss, meadow, grain, climbers | WeedsJS | medium |
| 5 | Food that cooks and spoils | FoodsJS | medium |
| 6 | Explosions and heavy smoke | vfx-forge | large |
| 7 | Lightning strike and water column | vfx-forge | medium |
| 8 | Animal gaits and close-up insects | animaJS | medium |
| 9 | Bridges, castle walls, assembly shots | KonstruktJS | small |

## 1. Fire, embers, lava, hot metal

- **Gain:** a match, candle, campfire or gas ring that survives a close-up; glowing embers; lava and cooling metal, which we do not have at all.
- **Source:** maxliebscher/FireyJS `96dcbcbe48241fcd2c877cfee1449dab2148247b`: `src/fire.js`, `flame-field.js`, `volume.js`, `combustion.js`, `presets.js`, `field.js`, `wicks.js`, `hearths.js`, `charcoal.js`, `lava.js`, `lava-field.js`, `channel.js`, `thermal.js`, `hot-metal.js`, `exhaust.js`, `particles.js`.
- **Target:** new `packages/film-stage/src/fire/`; `packages/film-props/src/outdoor-kit.ts`.
- **Weight:** no dependency; about 35 kB gzip for flames, 55 kB more with lava; one 406 kB charcoal picture, or a CC0 scan in its place.
- **Licence:** MIT notice of FireyJS.
- **Compare:** `createCampfire` and `createFlickeringCandles` today against ours and upstream's `?scene=embers&t=16&gpu`, `?scene=candle&gpu`. Open t = 5 directly and after playing 0 to 5: identical files.
- **Needs from the port:** gpu-core, the WebGPU render path, scene depth for soft contact, bloom.
- **Replaces:** `createFlame`, `FLAME_PRESETS`, `createVolumetricFire`, the flame meshes in campfire and candles.
- **Watch:** upstream remembers wind changes. Ours must take wind as a function of time. GPU time is unmeasured.

## 2. Trees

- **Gain:** oak, beech, birch, maple, willow, spruce, pine with real branching, bark, root flare, wind and seasons; cut logs and stumps with rings; lianas.
- **Source:** SamG-Coder/ProcThreeTree `88284c2655d9c1bbea7af0dd06e4b0f7d23d9922`: `src/grow.js` and its helpers, `src/bark*.js`, `src/foliage.js`, `src/maps.js`, `src/webgpu.js`, `src/leaf-wind.js`, `src/saw.js`, `src/cut-wood.js`, `src/hanging/`, `src/phenology.js`, about 20 entries of `src/plants/`.
- **Target:** new `packages/film-stage/src/trees/`; `grass.ts`, `nature.ts`; `packages/film-props/src/farm/trees.ts`, `outdoor-kit.ts`.
- **Weight:** removes `@dgreenheck/ez-tree`. Adds an estimated 400 kB of code. An oak builds in 160 ms with 216,000 triangles (measured). Distant trees use our own impostors.
- **Licence:** MIT notice of ProcThreeTree. The CC BY research tables stay out.
- **Compare:** `createProceduralTree("Oak Medium")` today against English Oak; one trunk close-up; a forest at 60 m; wind shadow on the ground.
- **Needs from the port:** gpu-core; the port of `impostor-octahedral.ts` and `foliage-mips.ts`.
- **Replaces:** ez-tree, `createProceduralTree` and its cone fallback, `growTreeVariants`, `growGardenTreeSpecies`, `growSpruceSpecies`. `createAcaciaTree` stays only if it wins its comparison.
- **Do it early:** porting ez-tree and the two hand-written growers to WebGPU first would be wasted work.

## 3. Rock formations

- **Gain:** cliffs with layers and overhangs, basalt columns, cobbles seated in the soil, blocks that match the scar they broke from.
- **Source:** maxliebscher/GeoloJS `89d491bcf6de8132fab78803b053ee27c8c75a93`: `src/index.js` `compile`, `src/formations/`, `src/geology.js`, `src/banks.js`, `src/gohrisch.js`, `src/detach.js`, `src/fragment.js`, `src/gravel.js`, `src/contact.js`, `src/webgpu.js`.
- **Target:** new `packages/film-props/src/rocks/`, `packages/film-stage/src/rock-material.ts`.
- **Weight:** no dependency; 80 kB gzip; about 2 MB for each CC0 scan set. A formation builds in 0.1 to 0.4 s (measured), a full scene in up to 2.4 s (demo counter).
- **Licence:** MIT notice of GeoloJS. Do not take its AI-made maps; use Poly Haven CC0 scans.
- **Compare:** upstream's red sandstone wall, seed 42, beside ours; a hand-high close-up of basalt.
- **Needs from the port:** gpu-core; the asset script for scans.
- **Replaces:** the private stone shape in `outdoor-kit.ts`.
- **Works with:** category 4 for moss, `film-physics` for rockfalls.

## 4. Moss, meadow, grain, climbers

- **Gain:** moss with real height on any rock, root or wall; flowering meadows; wheat and barley; ivy that follows a wall.
- **Source:** maxliebscher/WeedsJS `777118108a958c673ee527118291cecff04b4624`: `src/surface-*.js`, `src/meadow-flowers.js`, `src/plants.js`, `src/biome.js`, `src/heritage-grains.js`, `src/arable.js`, `src/crops.js`, `src/climb*.js`.
- **Target:** `packages/film-stage/src/surface-cover.ts`; `packages/film-props/src/meadow.ts`, `climbers.ts`, `farm/crops.ts`.
- **Weight:** no dependency; an estimated 100 to 150 kB gzip. The moss stone has 231,000 triangles; the maize field ran at 56 fps at 1600 × 900 on the RTX 3060 (demo counter).
- **Licence:** MIT notice of WeedsJS.
- **Compare:** the same scanned rock bare, with today's coloured moss, and with ours; the farm set with grain.
- **Needs from the port:** gpu-core; the ported grass, which keeps its own code.
- **Replaces:** nothing today except the maize in `crops.ts` if ours looks better beside it.
- **Order inside:** moss first. It is the clear winner; stop after it if time is short.

## 5. Food that cooks and spoils

- **Gain:** bread, pastry, sushi, cheese with a proper inside, and any of them browning, burning or moulding during a shot.
- **Source:** maxliebscher/FoodsJS `2deacca0172c927bef855d106f38a1cf7d832b15`: `src/grain.js`, `skins.js`, `pantry.js`, `kitchen.js`, `mesher.js`, `parts.js`, `plan.js`, `index.js`, about 30 entries of `dishes.js`.
- **Target:** `packages/film-stage/src/food-material.ts`, `packages/film-props/src/food/`.
- **Weight:** no dependency, no picture files; an estimated 80 kB gzip for 30 dishes. A loaf builds in 0.3 to 0.5 s (measured).
- **Licence:** MIT notice of FoodsJS.
- **Compare:** `createEggSandwich` and `createRawSteak` today against ours; sourdough cut face in close-up; `cook` at 0, 30, 120 minutes in any order.
- **Needs from the port:** gpu-core with 3D noise textures.
- **Replaces:** `createEggSandwich`, `createEatenSandwich`, `createRawSteak`. The scanned buffet food stays.

## 6. Explosions and heavy smoke

- **Gain:** fireballs that fold into black smoke, dust plumes, coloured smoke, fog pushed by a moving object.
- **Source:** kevintngo/vfx-forge `52b2b79fe2ae3464f216405b782e8b49acbca236`: `engine/05_fluid.js`, `engine/06_volume.js`, `engine/07_geometry.js`, recipes in `effects/explosion.js`, `meteor.js`, `smoke.js`, `fire.js`.
- **Target:** new `packages/film-stage/src/gas/`; a bake command beside the `film-physics` bake; `packages/film-stage/src/vdb.ts` shares the volume renderer.
- **Weight:** no dependency; about 250 MB GPU memory while baking a 128 × 128 × 112 grid (calculated). Baked size is open: up to 1.5 GB raw for 9 seconds, far less when empty blocks are skipped. **First step: bake one blast and measure this. Stop if it cannot get under about 150 MB.**
- **Licence:** MIT notice of vfx-forge.
- **Compare:** `createVolumetricExplosion` today, ours, and upstream's still `renders/stills/explosion.jpg` (its render tool does not work here). Bake twice: identical hashes.
- **Needs from the port:** gpu-core with compute and 3D textures; the port of `vdb.ts`.
- **Replaces:** `createVolumetricExplosion` and the ray march inside `vdb.ts`. Flipbooks stay for small distant puffs.
- **Overlap to settle:** the refs-engines survey looks at physics engines and may propose a gas or fluid solver. Build one, not two.
- **Doubt:** judged only from the still pictures in the upstream repository. Its page never became ready on this PC (RTX 3060, Chrome on Windows): seven tries of 8 to 10 minutes, no picture. So look and speed are unproven here. Seen running, it would rank second. Before porting, get one moving clip from it, on another machine or graphics backend.

## 7. Lightning strike and water column

- **Gain:** a branching strike that lights cloud, rain and ground; the white column of an underwater blast.
- **Source:** kevintngo/vfx-forge, same commit: `effects/lightning.js` `buildBolt`, `buildDendrite`; `effects/water.js` particle and mist recipes.
- **Target:** `createElectricalArc` in `packages/film-stage/src/volumetric-fx.ts`; `createWaterSplashes` in `particles.ts`.
- **Weight:** a few hundred lines; the water mist needs category 6.
- **Licence:** same notice as category 6.
- **Compare:** our arc and splash today against ours and upstream's `renders/stills/lightning.jpg` and `water.jpg`.
- **Needs from the port:** sky and clouds from the water and sky survey, so that the flash lights them.
- **Replaces:** the inside of both functions. It adds no second one.
- **Doubt:** as category 6, judged from upstream's stills only. The bolt itself is plain geometry and carries little risk; the water column carries more.

## 8. Animal gaits and close-up insects

- **Gain:** a dog that walks, trots and gallops with measured timing (ours has one walk), and tables ready for a horse, bear or cow model; folding bird wings; a bumblebee for a macro shot.
- **Source:** maxliebscher/animaJS `c388cbdb905eb77638b597828aee85b4e121a425`: `src/stride-tracks.js`, `hoof-tracks.js`, `equine-strides.js`, `canine-strides.js`, `bear-strides.js`, `bison-strides.js`, `stock-strides.js`, `footfall.js`, `bird-flight-tracks.js`, `bird-wings.js`, `insect-stride-tracks.js`, `insect-flight-tracks.js`, `field-walk.js`; single models from `assets/insects-*.glb`.
- **Target:** `packages/real-actor/src/quadruped.ts`; `packages/film-props/src/wildlife.ts`, new `insects.ts`; `packages/film-stage/src/birds.ts`.
- **Weight:** 5 to 20 kB for each table; insect packs of 0.5 to 4.2 MB on the shelf, loaded only when used.
- **Licence:** MIT notices of animaJS and xr843/insect-world, plus the CC BY credits of each table used.
- **Compare:** our dog or horse walking with and without the table, side view, feet marked.
- **Needs from the port:** real-actor.
- **Replaces:** the four fixed `beat` values of `CANINE_LEGS` in `quadruped.ts`, which know only one walk. Lion and kudu play recorded clips and stay as they are.
- **Doubt:** tables fitted to CC BY-SA clips need a decision about rights. Leave them out. The sculpted cat and horse come from an AI model service with unclear rights: leave them out too.

## 9. Bridges, castle walls, assembly shots

- **Gain:** rope, stone and timber bridges; walls made of single stones that can fall; castle towers, walls and ruins; "how it was built" shots where parts lock together.
- **Source:** maxliebscher/KonstruktJS `5565a78c26722b911d1abf47e116142ef3563b24`: `src/crossings/`, `src/stonecraft/`, `src/stone/`, `src/castle/` without its materials, `src/structure.js`, `src/assemblyRig.js`, `src/assemblyOrder.js`, `src/rigid.js`.
- **Target:** new `packages/film-props/src/structures/`.
- **Weight:** no dependency; an estimated 80 kB gzip. A bridge builds in under 25 ms with 10,000 to 45,000 triangles (measured); two towers with a wall and rubble in under 40 ms with 10,900.
- **Licence:** MIT notice of KonstruktJS.
- **Compare:** rope bridge with our scanned wood against upstream's gorge page; one castle tower against upstream's `castle.html`, run from the clone.
- **Needs from the port:** film-props materials, film-physics.
- **Replaces:** nothing; we have no bridge, castle or loose-stone wall.
- **Doubt:** with upstream's own materials it looks like a catalogue. It earns its place only with scanned wood and stone.

## Doubtful, or too small for a category

| Idea | Source | Doubt |
| --- | --- | --- |
| True outline for parallax walls | owenyuwono/apate `src/shell.glsl` | Worth an option in `applyParallaxOcclusion` while that function is rewritten. Offline we can also afford real geometry. |
| Wheelbarrow, watering can, secateurs | AlltagJS `src/garden/` | Good close-up wheel, but only when a film needs the object. |
| "Where does the hand go" description for props | AlltagJS `src/plan.js`, `src/use.js` | Useful for AI-made scenes. Belongs to whoever ports film-props; not from this survey alone. |
| Neural texture compression | wrong-nebula/afntc | Training on a rented GPU for each material; KTX2 already meets our limit. Not now. |
| Half-timbered houses | Fachwerk3D | Looks like a model railway. Only if a film needs an old German town. |
| Warm up every material, light state and render target | optimize-three | One line for the Live Studio port, not a category. |
| Planet from orbit | sdf-worlds, Solar-System | Decent, but one is abandoned and the other carries non-commercial imagery. Use NASA maps. |

## Not proposed

Anime slashes and spells (00GameDevs, BlitzText), portals and shields (vfx-forge), toy animals, painted grass (fieldwork), camera storyboard (CameraClipsThreejs; the camera lab has it), synthesised fire sound (FireyJS; we use recordings), adaptive quality for live pages (optimize-three; it must never change a film).
