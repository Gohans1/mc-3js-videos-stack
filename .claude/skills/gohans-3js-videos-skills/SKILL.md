---
name: gohans-3js-videos-skills
description: Dùng khi cần biết Stack làm 3js videos của gohans cần những gì. Guide,Workflow làm việc. Curated Three.js and 3D video production tech stack with battle-tested libraries and a Before/After reference guide. Planning, building, rendering, reviewing, debugging, or advising on Three.js scenes, 3D explainer or documentary videos, WebCodecs MP4 export, camera math, glTF optimization, post-processing, ambient occlusion, lip-sync, 3D characters, audio loudness normalization, 2.5D parallax, geospatial maps, physics fracture, or Minecraft 3D films
license: MIT
---

# Using References

> **Precedence:** For reference video breakdown, use `.claude/skills/analyze-ref-video`; for frame-by-frame REF vs OURS QA, use `.claude/skills/compare-video` alongside `skill-data/core/references/review.md`. Since 2026-12-08, all new films default to photoreal `templates/real-film` (Minecraft in `references/gohans-3js-videos-minecraft.md` is legacy maintenance-only).

## Review scene dựng theo REF

Khi đã được giao review, render xong scene nào thì so scene đó ngay. Dùng `bun run reference frames <ref> <render> --batch-size 150` để xuất JPEG ghép REF/OURS ở 15 fps. Gửi từng list tuần tự qua AI Studio `--batch --files-from` với `gemini-4-hydrogen`, `--thinking High`, `--media High`, rồi lưu report cạnh list và kiểm chứng lỗi trên frame gốc.

Đọc [guide review Gemini](./references/gohans-gemini-review-video.md) để chọn đúng luồng cho scene, âm thanh hoặc cả phim. [Recipe Compare](../compare-video/references/stills-field-audit.md#recipe) có lệnh đóng gói, prompt quét nhanh, prompt từng field và cách xử lý lượt lỗi.

## [references/gohans-3js-videos-minecraft](./references/gohans-3js-videos-minecraft.md) (file lớn, đọc từ từ cẩn thận)

Kiến trúc, thư viện & kho tài nguyên(Blocks custom/original; character; sound; articles; gun; structures; vehicles; sci-fi; foods; clothes;physics; animals;natural; items; etc...) tất tần tật liên quan đến lảm video Minecraft

### When Using:

- dev muốn setup minecraft videos project
- dev muốn thêm bất kì điều gì vào scene/project minecraft
- dev muốn bạn research/tìm hiểu/giải thích thêm về mọi thứ trong minecraft
- khi bạn chuẩn bị tự chế custom bất kì món/công thức/code/etc... gì trong minecraft (nếu trong list không có -> thì hãy tự vẽ custom phù hợp với block-model-renderer

## [references/gohans-threejs-stack.md](./references/gohans-threejs-stack.md)

Tất tần tật repo/tools/kiến thức/etc... Phục vụ cho làm videos 3js cho tất cả mọi lĩnh vực

### When Using

- khi dev muốn setup bắt đầu 1 project mới. Hỏi kĩ từng câu một nhu cầu của dev (kiểu grill-me) để chọn ra tech stack tương ứng
- khi bạn chuẩn bị tự chế custom bất kì công nghệ nào mới trong project

# Nguồn trong monorepo

Đọc [AGENTS.md](../../../AGENTS.md), [cài đặt](../../../INSTALL.md), [bản đồ năng lực](../../../CAPABILITIES.md) và [hợp đồng Studio](../../../skill-data/core/references/contract.md) (`bun run skills get core --ref contract`) để dùng đúng đường dẫn, template và đồng hồ hiện hành.

Các reference là danh mục nghiên cứu, không phải danh sách tính năng đã nối hoặc lệnh luôn đúng với phiên bản đang cài.

# Overview

- Phim 3js của dev nằm trong monorepo (https://github.com/Gohans1/mc-3js-videos-stack). Lệnh, đường dẫn, công cụ, cách tự kiểm: AGENTS.md root (và AGENTS.md của từng folder), không chép sang đây; skill này chỉ giữ luật chung và gu.
- Skill này nằm trong monorepo (`.claude/skills/gohans-3js-videos-skills`, `~/.claude/skills` chỉ là link trỏ vào): đổi code làm skill sai thì sửa skill trong cùng commit.

# Edit Videos Rules

- làm video bằng 3js, WebGL

## Live Preview (live-studio)

- Tailscale: chạy bằng Terminal, không chạy bằng preview của harness

## Render

- chỉ khi nào dev bảo làm final thì mới thực sự render ra video chất lượng cao nhất(lâu) để đăng lên kênh, còn lại thì hãy tối ưu để có thể sửa linh hoạt, gọn, nhẹ, nhanh, cache, hiệu quả,etc... (CỰC KÌ QUAN TRỌNG) ví dụ như sửa cảnh nào thì chỉ render lại đúng cảnh đó, sửa âm thanh thì không xuất lại hình, ko tải tất cả mọi thứ từ đầu cồng kềnh overkill,etc... mà liên phải biết làm mọi thứ nhanh/tiện/tối ưu nhất có thể khi CHƯA CẦN phải render final

### Blender

- CẤM render TOÀN BỘ VIDEO bằng Blender (Cycle, Eeve) vì quá nặng, dev làm thuần video bằng 3js với các model .glb tương ứng đã dc tải về.
- Đạo cụ, máy móc, nội thất, bối cảnh nhiều chi tiết mà kho không có sẵn: nặn trong Blender rồi xuất .glb, đừng viết code 3js để nặn. 3js lo ánh sáng, camera, hiệu ứng, chuyển động và render. Chi tiết và ngoại lệ: "Model in Blender, stage in Three.js" trong `bun run skills get core --ref film`
- Các trường hợp cần dùng Blender mà bắt-buộc/đáng để/phải sử dụng (ví dụ: Render cảnh ngắn kịch tính; custom file .blend & .glb; thumbnail videos;etc...) thì cứ thoải mái (nhớ báo trước cho dev)

## Verify/Review

- Làm xong bất kì điều gì, từ nhỏ (1 item/vật dụng nhỏ) hay to (1 scene to) hãy tự mình review lại thật KĨ, chứng kiến tận mắt ở từng góc cạnh, bao quát tất cả,etc...
- Khi chụp các frame để kiểm tra, hãy biết căn chụp thông minh hiệu quả để bắt được những khoảnh khắc dễ lỗi nhất. (0.16s - 0.25s / 1 frame) 4-6 fps với ảnh lưới

### Human

- Khi sửa những chi tiết cụ thể -> nói thẳng thời gian `mm:ss` của những chi tiết đó kèm công cụ/tools/repo/etc... Dc sử dụng trong chỗ đó để dev vào check cho nhanh
- Dev chỉ check và feedback qua `live-studio` của phim, làm đến phần nào thì báo dev vào kiểm tra đến đó (vẫn tiếp tục công việc hiện tại)

## Lookdev, Lighting, Sky, Surfaces & Post (Canonical Stack)

Khi dựng phim trong monorepo này, **KHÔNG copy boilerplate `scene.ts`/lighting/composer cũ từ `films/*`** và không tự viết tay `WebGLRenderer`, `EffectComposer`, `N8AOPostPass`, bầu trời hay mặt nước khi đã có sẵn trong `src/lookdev.ts` và `film-stage/*`:

- **`src/lookdev.ts` (`setupLookdev`)**: Hub duy nhất của mỗi phim mới — nối sẵn renderer (`THREE.PCFShadowMap`, `localClippingEnabled: true`, linear HDR), IBL, `LightingRig`, và `EffectComposer` + re-export toàn bộ builder & preset catalog bên dưới.
- **`film-stage/post` & `film-stage/post-meta`**: `createFilmRenderer`, `createPostPipeline` (13 `LOOKDEV_PROFILES` như `photoreal`, `explainer-clean`, `cinematic`, `outdoor-natural`, `neon-night`, `xray-cutaway`, `horror-dark`...; chuỗi chuẩn linear HDR -> `ToneMappingEffect` -> `HueSaturationEffect` -> gated TPDF dither; persp/ortho N8AO + `opts.afterToneMap`), `createScreenEffect` (6 `SCREEN_EFFECT_PRESETS`: `cctv`, `vhs-crt`, `night-vision`, `thermal`, `badJpeg`, `halftoneCmyk`).
- **`film-stage/lights` & `film-stage/lights-meta`**: 33 `LIGHT_PRESETS`, `key.shadowExtent`, single-set timeline (`lights.json` + `createLightingRig` + `lightsAt`) hoặc multi-set bằng code (`applySetLight` dùng chung 1 `LightingRig`), IBL/probe (`createEnvironment` với 13 `ENVIRONMENT_PRESETS` + `"room"`, `createSkyEnvironment`, `bakeSceneProbe`, `loadHDREnvironment`, `createAreaLight`, `kelvinToHex`, `KELVIN_CHIPS`).
- **`film-stage/sky`, `film-stage/surfaces`, `film-stage/particles`, `film-stage/highlight`**: `createSkyDome` (12 `SKY_PRESETS`), `createStudioBackdrop` (8 `BACKDROP_PRESETS`), `createCloudLayer`, `createStarfield`, `createCelestialDisc`; `createWaterSurface` (8 `WATER_PRESETS`), `createWetGround`, `createHazeLayer`, `createPhysicalMaterial` (29 `MATERIAL_PRESETS`), `createXRayMaterial` (5 `XRAY_PRESETS`), `createVolumetricBeam`, `createCausticsPlane`, `createFlame` (6 `FLAME_PRESETS`); `createParticleField` (8 `PARTICLE_PRESETS`), `createParticleEmitter` (7 `EMITTER_PRESETS`); `createHighlight` & `createOutlineHighlight` (`mode: "outline" | "rim"`, an toàn cho `SkinnedMesh`).
- **`mc-assets/environment`**: Trời, nước, mây Minecraft lấy thẳng từ jar vanilla, cấm tự bịa: `biomeEnvironment` (màu trời, sương, nước, cỏ theo biome; mưa/tuyết mới là cờ dữ liệu), `dayTimeline` (màu và góc mặt trời theo giờ game), `createMinecraftWater` / `createMinecraftLava` (frame theo .mcmeta), `createMinecraftClouds` (mây fancy 12x4x12, trôi về phía tây).
- **Tra cứu vanilla**: `bun run find smoke --kind particle` tìm hạt và event, `bun run find snow --kind biome` tìm biome theo khí hậu. Dùng `--show particle/event/campfire` hoặc `--show biome/snowy_plains` để lấy lệnh gọi và cách nối vào cảnh.
- **`mc-assets/sky`**: Bầu trời và sương mù vanilla cho pipeline của phim, cấm tự vẽ dome: `createMinecraftSky` (đĩa trời, ráng chiều, mặt trời, trăng theo pha, 780 ngôi sao, mưa và bão làm xám, End và Nether), `useVanillaFog` (sương mù như game), `sky.light` và `lightmap` (ánh sáng ngày, đêm, mưa của game cho block; cấm tự đoán cường độ đèn). Lặn nước/lava/tuyết bột: `sky.set({ submerged })`; sét chớp: `sky.set({ flash: true })`.
- **`mc-assets/particles`**: Hạt (particle) vanilla lấy số từ jar 26.3, cấm tự chế khói, bụi, tia lửa: `createMinecraftParticles` với event có sẵn (`blockBreak`, `blockCrack`, `mobDeath`, `explosion` cho TNT/creeper, `firework`, `rocket`, `torch`, `campfire`, `lavaPool`, `hearts`, `villager`, `crit`, `damage`, `totem`, `waterSplash`), `add` cho các loại trong `PARTICLE_TYPES` (giọt nước, lava, mật ong chuyển từ treo sang rơi và chạm đất, bào tử, tro, enchant, mực, sonic boom), `emitter` cho hiệu ứng tự sáng tạo; tua tới tua lui vẫn ra đúng hạt, đêm thì truyền `light: sky.light` để hạt tối theo.
- **`mc-assets/entity-effects`**: `createExperienceOrb` đọc sprite XP từ jar, `createLightning` tạo tia sét theo seed. Xem `bun run skills get core --ref film` để gắn theo thời gian phim và dùng `droppedItem` cho đồ rơi/nhặt.
- **Đạo cụ theo góc nhìn và rig**: `mc-assets/first-person` dành cho cảnh cầm công cụ, vung tay, ăn/uống. `mc-actor/equipment` lắp giáp lên rig phim hoặc lấy tay từ skin đang dùng. `fly` trong `film-kit/mcmotion` nhận `trace` để đặt đúng điểm đạn chạm set.
- **`mc-assets/world`**: `createMinecraftSet` nhập structure hoặc một vùng chọn trong world Java. Giữ blockstate và NBT, rồi gọi `set.draw(t)` để tua hiệu ứng texture theo giây phim.
- **`mc-assets/mining`**: `miningTags` đọc tag từ bộ asset local, `breakPlan` tính lúc vỡ, `createBlockCracks` gắn vết nứt lên mesh. Truyền stage từ `plan.stageAt(tick)` theo thời gian phim, 20 tick/giây.
- **`mc-assets/recipes`**: Tra nguyên liệu và thành phẩm bằng `bun run find --show recipe/wooden_pickaxe` hoặc tìm theo loại, ví dụ `--kind recipe/smelting`. Dùng `createRecipeInsert` để dựng nguyên liệu và thành phẩm từ asset vanilla, rồi đặt camera, đạo cụ và nhãn theo cảnh.
- **`mc-assets/weather`**: Mưa và tuyết vanilla lấy số từ jar 26.3, cấm tự vẽ vệt mưa: `createMinecraftWeather` với `height` của mặt đất và `sky`, mưa to nhỏ theo `sky.set({ rain })`, `splashes` cho giọt nước bắn trên đất quanh camera; biome lạnh hay núi cao tự ra tuyết.
- **`mc-assets/screen-effects`**: Lớp phủ màn hình góc nhìn thứ nhất của game: dưới nước (underwater.png trượt theo hướng nhìn), đang cháy hoặc trong lava (2 ngọn lửa); gắn `group` vào camera, mỗi frame `update(t, camera, { inBlock, underwater, onFire, inLava })`; dùng `await eye.ready(block)` trước khi truyền ID vào `inBlock`. Với block có nhiều trạng thái, truyền `inBlock: { id, properties }` sau khi preload trạng thái đó. Lặn thì nhân fov camera với `FLUID_FOV_SCALE`.
- **Guardrails tự động (`bun run check`)**: Tự cảnh báo `PCFSoftShadowMap` lỗi thời, `shadow.radius > 4`, rò rỉ `PMREMGenerator`, tạo `new THREE.Fog` mỗi frame, `#include <tonemapping_fragment>` / `#include <colorspace_fragment>` trong custom shader nằm trong `EffectComposer`, `lights.json` chưa nối, và composer tự chế.

## Voice

- **CẤM tự ý tạo voice**: Mọi nguồn (ElevenLabs/GenVoice, AI Studio TTS, clone, voice changer, kể cả miễn phí) chỉ dc tạo khi dev đã cho phép rõ ràng cho đúng phim/đợt đó. Chưa dc phép thì chỉ soạn script/takes và chạy preview không gửi đi, rồi hỏi dev.
- **Google AI Studio TTS (`gemini-3.8-flash-tts`)**: Dùng qua skill [aistudio-tts](../aistudio-tts/SKILL.md). Đọc ngay [voice-casting-and-direction.md](../aistudio-tts/references/voice-casting-and-direction.md) để tra list giọng đã test thực tế (`Koda`, `Cruz`, `Enzo`, `Rami`, `Ludo` + bẫy nhãn giới tính `Sami`/`Olin`), cách viết `style`, `<vocal tags>`, `|backchannel|`, `/IPA/` và các bài học sync/QA.
- **ElevenLabs v4 (qua `genvoice.pro`)**: API/tham số/endpoint/etc... research nếu cần (`bun run skills get core --ref voice`).
  - **Audio Tags (`[...]`)**: Không giới hạn danh sách cố định ("There is no definitive ElevenLabs Audio Tags list"): tự chế bằng ngôn ngữ tự nhiên trong ngoặc vuông `[...]`, ví dụ `[out of breath after running up the stairs]`, `[nervous, trying to sound confident]` (English Audio Tags only). Khác với Gemini 3.8 tách riêng `style` + `<...>` vocal tags.
- **Nhịp Shorts**: nói gần như liên tục, cắt khoảng nghỉ giữa các từ bằng `bun run voice:tighten`, cấm tăng tốc cả take. Khóa hình và tiếng theo từ bằng `bun run beats`.

## Audio & SFX & BGM & etc...

- Skill `earshot` và `real-sound`
- Freesound CC0
- Mixkit Free Sound Effects
- Sonniss GDC Game Audio Archive

## Texture & Image

- **Bề mặt vật liệu thật** (tường, sàn, nhựa đường, bê tông, cỏ, đất, gỗ, gạch, đá, tatami, thảm, vải, decal): ưu tiên tải PBR scan đủ map (color/normal/roughness/AO) qua `bun run real-asset shelf|search|get <từ khóa> --type texture` rồi nạp bằng `loadSurface` (`metreBox`/`metreUv`).
- **Ảnh custom & đồ họa đặc thù không có trên kho free** (mặt tiền nhà/phố chụp thẳng, poster, tranh, bản đồ, logo, quốc huy, skyline nền, texture riêng hoặc ảnh ref): dùng **`agy` CLI** (`image-generator`), lưu vào `assets/public/textures/agy/` (hoặc `references/agy/`) và ghi `SOURCES.json`. Chi tiết lệnh & lưu ý PBR: `bun run skills get core --ref film`. **Không dùng `codex` CLI để tạo ảnh.**
- **Chữ quay cận / giấy tờ / biển hiệu / màn hình / bảng biểu**: vẽ bằng `CanvasTexture` trong code để sắc nét và sửa nhanh.

# Inspired:

- Pastifact (mốc chân thực tối thiểu cho phim real-film)
- Fern: https://www.youtube.com/@fern-tv
- Atrium: https://www.youtube.com/@AtriumExplores
- Primal Space: https://www.youtube.com/@primalspace
