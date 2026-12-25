# maxliebscher (GitHub profile)

The owner gave the profile https://github.com/maxliebscher and the post https://x.com/maxliebscher/status/2133410461118787588.

**The post could not be read.** x.com answered 403 without a login, its embed service answered "Forbidden", and a web search found no copy. If the post names something not listed here, the owner has to paste its text.

All 46 public repositories on 2026-12-25 are listed below. Everything by this author in JavaScript is a few weeks old or younger, MIT, and changes daily. So we adapt parts and pin commits; we do not add the packages as dependencies.

## With their own file

| Repository | Verdict |
| --- | --- |
| [FireyJS](maxliebscher__FireyJS.md) | `take parts`: flames, embers, lava, hot metal, exhaust |
| [GeoloJS](maxliebscher__GeoloJS.md) | `take parts`: cliffs, basalt, cobbles and their material |
| [WeedsJS](maxliebscher__WeedsJS.md) | `take parts`: moss, meadow flowers, grain, wall climbers |
| [FoodsJS](maxliebscher__FoodsJS.md) | `take parts`: food material that cooks and spoils, about 30 dishes |
| [animaJS](maxliebscher__animaJS.md) | `take parts`: measured gaits, a few insects |
| [KonstruktJS](maxliebscher__KonstruktJS.md) | `take parts`: bridges, stone and castle walls, assembly rig |
| [AlltagJS](maxliebscher__AlltagJS.md) | `take parts`: single tools when a film needs them |
| ProcThreeTree (fork) | See [SamG-Coder__ProcThreeTree.md](SamG-Coder__ProcThreeTree.md). The fork's own addition, a playable forest walk, is a game: `skip` |
| fake-3d-surface-relief-apate (fork) | See [owenyuwono__apate.md](owenyuwono__apate.md) |
| WateryJS, AllWeatherJS, gelatin-ultra-water-native (fork) | Surveyed by refs-water-sky and refs-engines. See their files. |

## Read in depth, nothing taken

### optimize-three: `already have`

A skill and small kit for keeping live web pages smooth: adaptive quality, frame cap, shader warm-up, shadow cache, GPU timer, and a project scanner.

- Useful for a public web page, but our films render offline and must never lower quality by themselves. Its rule "WebGL 2 is the default" contradicts this port.
- Its good rules are already here: `prewarmShaders` in `film-stage`, cached shadows in the camera lab, measurements in `packages/live-studio/perf/NOTES.md`.
- One sentence is worth keeping for whoever ports Live Studio: warm up every material with every light state **and every render target**, not only the canvas.
- 2 MB, MIT, commit `58d87e7f330bd6be99c17ae641c2628914ceee8d`, 2026-12-18, version 0.1.0. Read `SKILL.md`, the references and the kit. The scripts were not run.

### CameraClipsThreejs: `already have`

A storyboard page: save camera views as thumbnails, order them, play them, export WebM. The camera lab and Live Studio already do this and more. Its one nice touch is thumbnails with a plus sign between them to insert a view; an idea for the full UI, not a category. 3 MB, MIT, commit `88dee433b2a81208bb31b1613ed442a8d89dca92`, 2026-09-23, version 0.1.0. Opened live.

### threejs-procedural-rocks-cliffs: `skip`

GeoloJS contains its generator and is newer. Its live rocks look plain next to GeoloJS. 8 MB, MIT, commit `94629eade34721599755b22243a5b3766f59fa98`, 2026-10-23, version 0.1.0. Opened live.

### SplitRailFenceThreejs: `skip`

Five rail fences drawn along a path. KonstruktJS contains the newer code, and `film-props/src/farm/fence.ts` covers farm fences. The wood looks flat in the live view. 7 MB, MIT, commit `0fd666125d0df3cda9d12a32f2c0e942031ca032`, 2026-09-23, version 1.0.0.

### BlitzText: `skip`

An anime lightning strike on a word, drawn in canvas and WebGL as a function of time. A logo effect in neon style; our films use restrained titles, and realistic lightning comes from AllWeatherJS (refs-water-sky). 14 MB, code MIT, fonts SIL OFL, commit `15cc4c433666e21688c3eeb123b01824b7a2a3c6`, 2026-10-06, no release. Opened live.

### Fachwerk3D: `skip`

Seven half-timbered houses from one plan, with real joints. The only source of such houses we saw, but in the live view they look like model railway houses: flat plaster, one colour per beam, painted patterns. Useful only for a German old town at a distance, and no film asks for one. If one does, start here and use scanned plaster and oak. 7 MB, MIT with ISC parts noted in `LICENSES.md`, WebGL hooks in three files, commit `38fd0718dc45e3c006f2b3c30577a5647322b253`, 2026-12-24, version 0.1.0-preview.1.

### FachwerkGenerator: `skip`

A flat 2D drawing tool for half-timbered fronts, for its German website. 4 MB, MIT, commit `7e5b919923c9b304c35c856d603c3f08e79ef526`, 2026-12-18, package version 0.8.0, 3 commits after v0.8.0. Source and README read; the live site was not opened.

## Forks, judged by their originals

### wrong-nebula/afntc: `skip` for now

- **What it is:** a neural texture format. A small network in the shader rebuilds five material maps from two small textures.
- **Claims, not measured here:** 1.5 MB per 1K material against 6.8 MB for BC7, and slightly better quality at flat angles.
- **Seen:** its WebGPU viewer ran on the RTX 3060 at 56 fps, and at a glance both halves of the split screen looked alike.
- **Why not:** each material must be trained with PyTorch on a rented GPU; only 1K maps; only plain tiling surfaces, no colour variants or alpha; about 7,600 multiplications per pixel for each material. Our memory limit is met with KTX2, which works for every texture. Look again when an encoder runs locally in seconds.
- 16 MB, MIT, test materials CC0. Commit `b5b3e2cd9fd3c6d35b8935ad74318cdbdba06703`, 2026-11-27, version 1.0.0.

### milos-agathon/forge3d: `install later`, optional

Path traced maps and terrain from real elevation data, in Python. See [../install-later/forge3d.md](../install-later/forge3d.md). 165 MB of tracked files, MIT or Apache-2.0, commit `a311f6b3829118cdc524340988ea673266c81447`, 2026-12-17, 18 commits after v1.53.1. It also has a small gas simulation on the processor (`src/smoke/`); `baku-sims` covers that. README, `pyproject.toml` and the licence check in the Python source were read; nothing was run.

### dcc-mcp/dcc-mcp-speedtree: `skip`

Lets an AI drive SpeedTree, a paid program. See [../install-later/speedtree.md](../install-later/speedtree.md). 6.4 MB, MIT, commit `42a01f7ffde8c6179aaaefe9ca1408e418d4a727`, 2026-12-21, release v0.1.8.

### 3merillon/Solar-System: `skip`

A solar system in Rust and WGSL with streamed Earth imagery. Well made, but it is one application: its shaders depend on its own Rust engine, and its Earth imagery (EOX Sentinel-2) is **non-commercial**, so it cannot appear in a monetised video. For space shots use NASA maps, which are free of that limit. Its notice file is a good list of data sources. 16 MB, MIT code, commit `d5ffa2275d54a811ac577faf2ad2ce32b4e31548`, 2026-11-30, 13 commits after v2.0.0. The hosted app did not give a screenshot in time; judged from source, notices and its own pictures.

### StarKnightt/night-street: `skip`

A Japanese street at night without any asset files. Good mood, but surfaces look like a game, and it is WebGL with React. Our street and urban props with scans are ahead. 24 MB, MIT, commit `15685fe5011d4645e27b68e68547912ae7f0f327`, 2026-11-03, version 0.1.0. The hosted page did not give a screenshot in time; judged from source and its own pictures.

### lewodro/fieldwork: `skip`

Painted-looking grass hills and a toy island. Pretty, not realistic; our grass is better. 12 MB, MIT, commit `8d753f2d07f41b7d5a18dac96402703b2be7bcef`, 2026-12-22, version 2.1.0. Both pages opened live.

## Not about films

**These 21 were judged by name, description, licence and README alone;** not cloned, no code opened. Two more were cloned but judged mostly by their README: dcc-mcp-speedtree, and forge3d (also `pyproject.toml`, the licence check and the start of `src/smoke/`). For the others above, source was opened. The commit is the default branch on 2026-12-25. Licence and size are what GitHub reports; the size includes history.

| Repository | What it is | Licence | Size | Verdict | Commit, date |
| --- | --- | --- | --- | --- | --- |
| AnyPS5 (fork) | Runs PS5 programs on a PC | GPL-2.0 | 2.3 MB | `skip` | `2021fa6c025a5546895a15fc425c4f841b07718f`, 2026-09-29 |
| AppZuegel | Android app against phone overuse | MIT | 0.1 MB | `skip` | `ddc1c6ee18444e259bf0997d20c2fcc0bfd81fca`, 2025-08-17 |
| blender-auto-select-parent | Blender add-on: a click selects the whole object. We use Blender without its window | MIT | 0.2 MB | `skip` | `48146f785997e8dd10908272ba059522cca4df10`, 2026-12-03 |
| blender-readable-n-panel | Experimental Blender build with readable side tabs; warns of data loss | GPL-2.0 | 3.9 MB | `skip` | `7604c0caa6b8a045f6196a61e5354c59a844742c`, 2026-08-18 |
| ConceptsAppiOSFileViewer | Opens drawings of an iPad sketch app | MIT | 10 MB | `skip` | `4f5fa43e5169fbc23ceeaaf7470b991d06bf86c5`, 2026-12-18 |
| DocumentContextExtractor | Finds text passages in local documents | MIT | under 0.1 MB | `skip` | `903c5b33b9361de5dd50c29db1f9bd4a44090882`, 2026-05-14 |
| FassadenSchmied-PromtMaster | Writes prompts for pictures of house fronts | MIT | 1.0 MB | `skip` | `183d8bd78aee1e56aedb5133367746e05c202f21`, 2026-05-01 |
| lilygo-tdongle-s3-remote-wake | Firmware that wakes a PC | MIT | 0.1 MB | `skip` | `cf9275635cea97c64053fc4a43de37b972571b8c`, 2026-12-18 |
| lilygo-tdongle-s3-stats-display | Firmware for a small status screen | MIT | 0.1 MB | `skip` | `4cde986dbb51ee076e7ad6be25472934ab83b0d4`, 2026-12-18 |
| msi-fan-boost-controller | Fan control for MSI laptops | MIT | 0.1 MB | `skip` | `b8b5e7ea7c86ba9fdf129538c3db93faa2f37df0`, 2026-12-18 |
| OpenMMO (fork) | Online game with AI players; assets partly "sourced from the internet", so rights are unclear | own terms | 1,250 MB | `skip` | `8314b2dc64f1f1b9afbe0a01df3541caba580a29`, 2026-08-19 |
| pdf-autoplayer | Shows PDF pages as a slide show | MIT | 0.1 MB | `skip` | `92c93b71f2cdc3cd5f9967808cee6d381ac10fd2`, 2026-03-04 |
| pilgrimage (fork) | Medieval building game | own terms, no commercial use | 790 MB | `skip` | `d83ef4a0feb6026cd41c7e187c96552ee90b3c7e`, 2026-09-24 |
| PlotMapperTool | Draws story plots as a map. Script Desk covers writing | own terms | 37 MB | `skip` | `a6c961c3ead357c12c5cc0f60e5d697fbf9a50fd`, 2026-11-22 |
| scroll-review-tooling | Review forms for the Vesuvius scroll project | MIT | 1.5 MB | `skip` | `c80739f3f1665dceb59a5f3d0f5ea52ae942190e`, 2026-12-18 |
| SimpleWebShare | Small file sharing server | MIT | under 0.1 MB | `skip` | `a2fdfe5d210d7c493748d333322fe825ca785dca`, 2026-12-18 |
| SnipSaverWin10 | Saves screenshots | none | 0.3 MB | `skip` | `40357d334227679cadf3472549fbfdfc4899e1a9`, 2026-12-18 |
| TraySymbolsWin | Inserts special characters | MIT | 1.2 MB | `skip` | `d36eaf2e04dec12b1c747cbcc10fbf9a23e51b98`, 2026-05-14 |
| villa (fork) | Tools for reading the Vesuvius scrolls | MIT | 753 MB | `skip` | `97cbfe22e70a591bd1f51fb680be702d1e100603`, 2026-04-28 |
| Windows-GPU-UNLOCK (fork) | Changes graphics card firmware; can damage hardware | GPL-2.0 | 3.0 MB | `skip` | `c6bc2b31eedeedd6c36e8dbaed50359a757335d3`, 2026-11-10 |
| WinSaveOpenFolders | Reopens Explorer windows | MIT | under 0.1 MB | `skip` | `b21646e25f8a03c377764ea7bf86fab99dbabaf6`, 2026-12-18 |

## Following upstream

Everything here is on branch `main` except scroll-review-tooling, msi-fan-boost-controller, OpenMMO, and StarKnightt/night-street, which use `master`. New repositories appear almost daily, so list the profile again before the next survey: `gh api "users/maxliebscher/repos?per_page=100" --jq ".[].full_name"`.
