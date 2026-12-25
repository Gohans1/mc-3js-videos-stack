# Humanoit: every folder

azakhary/humanoit at commit `31ebd492d41543327421d4ff33850549b15a675b`. The licence is MIT unless the row says otherwise; the full licence map is in `../../../reference-repos/azakhary__humanoit.md`.

**How it was read.** "Read" means the code. "Headers" means the file list, the names each file offers and its first comment. Nothing was drawn, and the editor was not run.

## Skin: `src/skin/`, 28 files, read

| Files | What it does | Verdict | Compared with ours |
| --- | --- | --- | --- |
| `relief-tile.js` | Makes a seamless tile, 55 mm wide and 512 pixels, from a seed: a net of fine furrows, 120 to 420 pores of varied size, and slow waves. Nine variants. No download | **take, first** | `raSkinPoreField` in `skin.ts` draws one kind of round pit from the texture coordinates, so its size changes with how the texture is laid out. This tile is applied in metres from three sides |
| `diffusion.js`: `shadowScatterGLSL` | Eight extra looks into the shadow map. Red light bleeds a few tenths of a millimetre to a few millimetres into a shadow edge on skin | **take, second** | We have nothing on shadow edges. Upstream only does it for the first shadow light |
| `motion.js`, `motion-glsl.js` | Creases that come and go with the expression: forehead, frown, beside and under the eyes, cheek fold, nose, mouth. Made from formulas; the weights come from the current pose only | **take, third** | We have none. Our faces move while the skin stays smooth |
| `diffusion.js`: `RE_Direct_Dermal` | Light through ears, nostrils and fingers, using a stored thickness in millimetres | **take, fourth** | `raSkinBackTranslucency` guesses thinness from curvature, so a sharp but thick edge glows too |
| `diffusion.js`: `integrateProfile`, `diffusionMap` | Table of soft skin shading; a second oily highlight | **have** | `bakePreIntegratedSkinLUT` and the oil layer in `skin.ts` |
| `diffusion.js`: `skinFuzzWeight`, `fuzzGLSL` | Pale face hair: a weak bright edge where skin turns away from the viewer, stronger on the lit side. Part of it steps back where real hairs are drawn | **take with the relief tile**, only the bright edge, and weak | We have none on people. One scene, `applyBossHeadSheen`, does something similar with Three.js's own sheen |
| `body-variation.js` | Slow colour differences over the body, from a seed. Not on the face | **doubtful**, try it if bare skin looks flat | Ours has one melanin and one flush value for the whole person |
| `micro.js` | Fades detail smaller than a pixel and makes the surface rougher in exchange. Uses Meta's studio map (Apache-2.0) | **idea only** | Ours fades the pores but does not give the loss back as roughness, so distant skin gets too smooth. Use it with the relief tile |
| `spectrum.js` | Skin tone from measured blood and melanin | **leave** | `melanin` and `flush` do the job |
| `identity.js`, `identity-material.js` | Seeded blotches, freckles and pores for one face, in the fitted face's own coordinates | **leave** | Our people have painted skin |
| `material.js`, `body-detail.js` | Join the parts above to its own material; load Epic's skin maps when they are installed | **leave** | `opticsAttribute` in `material.js` shows how the thickness is stored: one byte per vertex, 0 to 32 mm |
| `library.js`, `texture-layers.js`, `face-map.js`, `file.js`, `tone.js`, `parameters.js`, `focus.js`, `preview.js`, `panel.js`, `motion-panel.js`, `panel.css`, `creator.js`, `creator-presets.json`, `posed-painter.js`, `posed-panel.js`, `posed-panel.css`, `posed-settings.js` | Skin files, map layers and controls of the editor | **leave** | Editor only |

## Face precision: `src/precision/`, 35 files; `scatter.js`, `kernel.js` read, the others headers

| Files | What it does | Verdict |
| --- | --- | --- |
| `scatter.js`, `kernel.js` | Blurs the finished skin light over the picture (Separable SSS). `kernel.js` carries its authors' licence and needs credit | **leave.** Written for a camera without perspective, and draws the person once more. Our table does most of this. Look again only if a close face still looks hard after category `skin` |
| `balance/` (7) | Guides and a solver for face proportions | **leave**, editor |
| `solve/` (18) | Fits its face to a photo or scan | **leave**, tied to its face |
| `anatomy-panel.js`, `document.js`, `features.js`, `preview-body.js`, `region-presets.js`, `studio.js`, `studio.css`, `viewport.js` | The Face Studio window | **leave**, editor |

## Body under load: `src/dynamics/`, 43 files; `contact.js`, `plantar.js`, `body-momentum.js`, `engine.js` read in part, the others headers

It presses, bulges and stretches the body. `engine.js` keeps the history of the movement, so a frame depends on earlier frames unless the result is stored (`bake.js`, `cache.js`). Everything is fitted to its own body.

| Files | What it does | Verdict |
| --- | --- | --- |
| `contact.js`, `finger-roll.js`, `palm.js` | Finger pads and palm flatten against what they touch | **idea only**, for `natural-hands.ts`: a pad flattens, it does not stop at a line |
| `plantar.js`, `sole-samples.js`, `support-plane.js`, `arch-load.js`, `air-toes.js`, `toe-spring.js` | Soles and toes under weight | **idea only**, for bare feet in close view |
| `body-momentum.js`, `support-impulse.js`, `support-wrench.js`, `support-audit.js` | Works out from the movement which forces the feet must carry, also with a load in the hands | **idea only**, for `body-weight.ts`: use it to check a pose, not to move it |
| `calf-*.js` (13), `moving-calf.js`, `ankle-mechanics.js`, `series-fibre.js`, `tissue-*.js` (3), `kneel-contact.js`, `small-system.js` | A calf made of simulated muscle | **leave** |
| `engine.js`, `bake.js`, `cache.js`, `loads.js`, `local-loads.js`, `pressure.js`, `probe-volume.js`, `refine.js`, `traction.js` | The engine, stored results, pressure under clothes | **leave** |

## Clothes: `src/clothing/`, 173 files; the files marked * read, the others headers

| Files | What it does | Verdict |
| --- | --- | --- |
| `shader-wool.js`* | Knitted loops | **take**, already in category `hair-light` |
| `shader-twill.js`*, `shader-textile.js`, `project-textile.js`*, `weave-export.js` | Seamless diagonal, plain and ribbed weaves, with uneven dye | **compare, probably leave.** `bakeFabricWeaveNormalMap` already has plain, twill, denim and knit. Its uneven dye is the only new thing |
| `layer-light.js`* | Soft shadow where one garment lies on another, worked out for the pose | **idea only.** Our contact shadow in screen space covers most of it |
| `night/` (42), of which `moto-leather.js`*, `cargo-denim.js`, `hoodie-fleece.js`, `knitCrew-yarn.js`, `velvetBand.js` draw cloth | Finished garments and jewellery for its body | **leave the garments.** The five cloth files are a place to look when a film shows denim, fleece, leather or velvet very close |
| `pattern*.js` (8), `draft*`, `couture*`, `tailored*`, `jacket-*`, `sweater-*`, `trousers.js`, `pleat*`, `pleated-skirt.js`, `seated-pleats.js`, `shawl*`, `sand-*`, `loose*`, `fitted*`, `shoe-sections.js`, `stretch-*`, `leg-bind.js`, `pose-pattern.js`, `edge-elastic.js` | Cut and fit clothes on its body | **leave** |
| `cloth-*.js`, `contact.js`, `fold-*.js`, `suspended-sheet.js`, `wrap-inertia.js`, `drape.js`, `support-field.js`, `surface-clearance.js`, `toe-envelope.js`, `veil-fit.js`, `rest-fit.js`, `pullover-contact.js` | Cloth that steps forward in time, and clearance from the body | **leave.** Our cloth moves from time alone |
| `nedo.js`, `bake-request.js`, `solve-cache.js`, `project-bake.js` | Send cloth to NeDO, a GPL program for Blender | **leave** |
| `knit-*.js` (4), `night-hosiery.js`, `stocking-material.js`, `ankle-strain.js`, `yarn-worker.js`, `damage-*.js` | Stockings and their damage | **leave** |
| `shader-folds.js`, `shader-tears.js`, `stocking-pack.js`, `tear-*.js` | Use Sakura Rabbit's stocking maps, whose release is not settled | **never** |
| `textile-pack.js` | Loads the After Hours fabrics, which have no clearance | **never** |
| `jewelry*.js`, `accessory-editor.js`, `atelier.js`, `metal.js` | Rings and bands | **leave** |
| `shader.js`, `shader-glsl.js`, `shader-settings.js`, `garment-*.js`, `library*.js`, `preview-*.js`, `wardrobe*.js`, `panel*`, `workspace*`, `definitions.js`, `layers.js`, `outfits.js`, `night.js`, `night-surface.js`, `export.js`, `gestures.js`, `mesh-snapshot.js`, `project-geometry.js`, `properties.js`, `pull-contour.js`, `reset-dialog.js`, `visibility.js` | Its materials, library, windows and files | **leave**, editor |

## Lips: `src/lips/`, 20 files; `fit.js`, `map.js`, `surface.js` read in part, the others headers

A tool that makes a lip map from a photo. `nano.js` sends the picture to a paid Google service. **Leave all of it.** What we want is elsewhere: `src/portrait/lip-relief.js`, below.

## Eyes and lips in `src/portrait/`, read

| Files | What it does | Verdict | Compared with ours |
| --- | --- | --- | --- |
| `lip-relief.js` | Furrows, dry flakes and moisture on lips, from a seed | **take with the creases** | We only set how rough the lips are. It needs to know where the lips are |
| `iris-fibres.js`, `iris-palette.js` | Draws an iris from a seed: nine patterns, colour and height, 512 pixels | **doubtful** | `eyes.ts` bends, shades and widens the pupil of the eye picture that comes with the model. It draws no iris of its own. Worth it only if that picture is soft in an extreme close shot |
| `iris.js` | Puts the iris behind the cornea; how the pupil answers light | **have** | Refraction, pupil size, dark ring and light spot are in `eyes.ts` |
| `sclera.js` | Branching veins and a tear film on the white | **doubtful** | `eyes.ts` has veins (`veinStrength`), made of two waves and strongest at the outer corner. Theirs branch. Compare in the same extreme close shot |
| `cornea.js` | The clear front of the eye | **have** | Tied to the points of its own head |
| `lid-surface.js`, `periocular.js` | Tear line and lid shadow | **have** | `eyes.ts` has both |

The rest of `src/portrait/` (79 files): the hair and beard files judged in `../../../reference-repos/azakhary__humanoit.md`; `anime-*.js`, make-up, painting and mask files, which are editor parts or a drawn style: **leave**.

## Every other folder in `src/`, headers only

| Folder | What it is | Verdict |
| --- | --- | --- |
| `hair-studio` (132) | Strand hair | **take parts**, category `hair-light`. Its growing, cutting, card, game and preview code: leave |
| `extremities` (92) | Hands, nails, veins, feet, lower legs | `hand-veins.js` doubtful. `hand-detail.js` **doubtful** too: pale knuckle tops, warm joints, tendons that rise when the fingers stretch. We have none, but it is tied to points of its own hand. `finger-nail-plate.js` and `finger-nails.js` leave, the rest leave: all drawn on its own hand and foot |
| `head` (63) | Shaping the head, jaw, teeth, tissue under the skin | **leave**, tied to its head |
| `motion` (47) | Playback, retargeting, seated clips, recorded speech | `face-performance.js` doubtful. `voice.js` **leave**: with `scripts/speech` and `services/speech.mjs` it turns a recording into face movement and blinks, which is more than the mouth shapes of our `voice:lips`. But the models are Epic's, and `docs/companion.md` says the file `face.bin` it needs is not supplied. The rest **leave**: `retarget.ts` |
| `studio` (55) | The view: lamps, floor, picture finish, export of maps | **leave.** `key-disk.js` and `softbox.js` soften the shadow of a lamp by its size; the port of the lights decides that for us |
| `app` (276) | The editor's windows. `app/nixie` has its own MIT notice | **leave** |
| `character` (51) | Runs the packed MetaHuman character | **leave**, Epic's data |
| `epic` (39), `dna` (14), `presets` (1), `state` (11) | Read Epic's data and files; undo and saving | **leave** |
| `posing` (20) | Poses and joint corrections | **leave.** `solver-data.js` decodes Epic's tables: keep it out |
| `rig` (31) | Export of skeleton, skin and expressions | **leave.** `face-skin.js` is only the place where its skin meets Three.js |
| `body` (10) | Meta's Momentum Human Rig, Apache-2.0 | **leave**, see the repository file |
| `conform` (50) | Fits its body or face to a scan | **leave** |
| `survey` (16) | Body measurements from Japanese surveys | **leave** |
| `content` (13), `assembly` (1), `math` (2), `skirt` (2), `wardrobe` (7) | Built-in characters, small helpers, a skirt, tailoring | **leave** |
| `automation` (51), `platform` (39), `wizard` (31) | Its MCP commands, file access and start wizard | **leave** |

## What our people would need for the skin

| Part | Needs | Do we have it? |
| --- | --- | --- |
| All skin on Rocketbox bodies | **A bare-skin mask**: a picture that says where hands, neck, arms and legs are bare, because clothes and skin share one material. Also keeps the fabric weave off bare hands | No. New, made from bones and skin colour when a person is prepared, stored with the person. How to check it and what to do where it fails: category `skin` in `refs-tools.md`. MPFB needs none |
| Relief tile | The position of each point in the rest pose, in metres | The mesh has it before bones and expressions move it. It has to be passed on as its own value, and scaled for models whose file is in centimetres |
| Red shadow edge | The shadow map and matrix of the light being shaded | From the port of lights and shadows |
| Creases | **Face coordinates**: for each kind of head, the middle of the face, the eyes, the mouth corners and the chin in the rest pose, so that upstream's drawing in millimetres can be stretched over it. One set for MPFB and one for Rocketbox, checked on a few people | No. New, small table |
| | Names: upstream's `browRaiseIn`, `browDown`, `eyeSquintInner`, `mouthCornerPull`, `noseWrinkle`, `mouthLipsPurse`, `mouthCornerDepress`, `jawOpen` | We use the names `browInnerUp`, `browDown`, `eyeSquint`, `mouthSmile`, `noseSneer`, `mouthPucker`, `mouthFrown`, `jawOpen`, so this is a short list |
| Lips | The same face coordinates, for the lip edge | No |
| Light through ears | **A thickness for each point**, measured once: send a line inwards through the resting mesh and store the distance, up to 32 mm. Upstream ships only the finished file for its own two bodies | No. New bake, made when a person is prepared, stored with the model. Baku's `ba bake.maps` can make a thickness map too, if Baku is installed |

All of these are fixed at rest, or depend only on the pose at the frame's time. No frame needs an earlier one.
