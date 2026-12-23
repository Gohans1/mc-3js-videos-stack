Không mù quáng bắt chước các project đã có sẵn, phải tự biết chọn lọc

Transition & Camera angle/movement & Motion & Motion Blur & Blur & etc... Và những chi tiết/category/field/scene/cảnh/bước/biểu cảm/etc... nào mà bạn nghĩ là fps thấp sẽ bỏ lỡ/thiếu/hỏng/sai/etc... thì hãy soi kĩ bằng fps cao để không bị bỏ lỡ chi tiết, yêu cầu cần giống đến 93-97%

## field

- Transition
- Camera angle/movement/motion
- Optics

* Motion Blur
* Blur

- màu sắc
- lightning/shader
- Assets & set
- Acting

* Nhân vật, biểu cảm, hành động, tư thế

## Assets & set

- đồ vật, môi trường, bối cảnh, bố cục, địa hình,quang cảnh, thời tiết, thời điểm, thời gian, sự vật, công trình, kiến trúc, hiệu ứng, dụng cụ, phương tiện, âm thanh, tiếng động, sfx, etc... Tất tần tật những gì mà khán giả có thể thấy và cảm nhận trên màn hình
- Phim mới (templates/real-film) phải trông như đời thật (mốc tối thiểu: kênh Pastifact / GTA 5), không hoạt hình, không voxel, không bề mặt nhựa "trơn tuột", không phòng trống rỗng kiểu "nhà tù". Ưu tiên asset thật có sẵn miễn phí (bun run real-asset) rồi mới tự làm; mọi cảnh đều phải dựng đủ 3 lớp tiền cảnh, trung cảnh và hậu cảnh.
- Với cảnh cận / đạo cụ nhỏ (< 2 cm) trên bàn hoặc mặt đất: thu gọn `shadowExtent <= 2` để `computeDirectionalShadowBias` hạ `normalBias` xuống tới `0.0002` (kèm override `shadowMapSize`/`shadowBias`/`shadowNormalBias` trên đèn practical nếu cần), tránh mất bóng tiếp xúc.
- Khi cần thêm texture cho bề mặt vật liệu thật (tường, sàn, đường, cỏ, vải, gỗ, gạch, đá, tatami, thảm, decal): ưu tiên tải PBR scan đủ map (color/normal/roughness/AO) qua `bun run real-asset shelf|search|get ... --type texture` rồi nạp bằng `loadSurface` (với `metreBox`/`metreUv`) để ánh sáng phản ứng có chiều sâu thật.
- Khi kho tải về không có đúng thứ đặc thù cần dùng (mặt tiền nhà/phố chụp thẳng, poster, tranh, bản đồ, logo, quốc huy, skyline nền, texture riêng hoặc ảnh mẫu ref): tạo ảnh bằng `agy` CLI (`image-generator`), lưu vào `assets/public/textures/agy/` (hoặc `references/agy/`) và ghi `SOURCES.json`; không dùng `codex` CLI để tạo ảnh. Khi gen texture bề mặt, **bắt buộc nhắc flat-diffuse, không shine/highlight, không vẽ sẵn mạch vữa/grout** — rồi đắp micro-detail, vát cạnh, độ nhám, vết mẻ và mạch vữa bằng code (`applyJointedGrout` với `projection: "triplanar" | "uv"`, `film-stage/procedural-pbr`). Xem chi tiết lệnh tại `bun run skills get core --ref film`.
- Với mỗi phim `templates/real-film` mới, chạy vòng lặp **Screenshot-to-Photoreal-Target**: chụp still lookdev (`bun run render stills --entry lab/photoreal-loop.ts --lab t=<s>`) -> tạo ảnh photoreal mẫu từ still -> đối chiếu khác biệt vật liệu/ánh sáng/nước/phong hóa -> sửa scene -> chụp lại (chấm A/B mù bằng `scripts/tools/blind-judge.py`).
- Với giấy tờ, biển hiệu, màn hình, bảng biểu hoặc chi tiết có chữ quay cận cần sắc nét: vẽ trực tiếp bằng `CanvasTexture` trong code.
- Phim Minecraft cũ chỉ bảo trì, giữ nguyên phong cách Minecraft của chính phim đó.
- Người lớn xem phải thấy thật, không nghĩ đây là phim cho trẻ con.
- Bối cảnh phải có sức sống như nơi thật (người, xe, đồ đạc, cây cối, chi tiết), không để khu phố hay mặt đất trống trải.
- Xe cộ đang chạy phải có người lái nhìn thấy trong cabin (không để kính đen xì rỗng ruột), máy móc hay vòi phun đang hoạt động phải có người cầm vận hành.
- Xe cộ qua gờ hoặc va chạm phải giữ quán tính thật, không khựng đứng đột ngột vô lý.

## Acting nhân vật

- BIỂU CẢM và HÀNH ĐỘNG(tư thế) của nhân vật cực kì quan trọng, phải sống động, chân thực, thực tế giống y hệt ref
- biểu cảm và hành động phải đạt yêu cầu:

* Giống thực tế ngoài đời thực
* Ease phù hợp
* Không giật cục teleport
* Vật lý phù hợp
* Disney 12 principles of animation

- Nhân vật và các bộ phận có thể chiếm nhiều khoảng trống trong khung hình -> điều chỉnh camera/angle/zoom/tỉ lệ/position/etc... cho phù hợp với khung hình giống ref
- Tay rất hay bị lỗi cong rồi kì quặc rồi bị xuyên đồ vật/công trình/cơ thể/etc...
- Người phải là người thật trung bình (assets/public/cast, thêm bằng bun run real-cast), cử động bằng mocap thật (UAL, Mixamo qua real-actor) chứ không tự xoay khớp bằng tay. Cảnh đông người thì trộn nam nữ, tuổi, dáng, sắc tộc.
-

## Text & Voice

- Subtitle preset `default` (có sẵn trong `film-stage/titles-catalog`: đặt `"preset": "default"` ở đầu `src/timeline/text.json`, gen bằng `bun run voice:cues --text` hoặc `bun run beats`; tự bỏ hết dấu câu chấm phẩy; tuyệt đối không lên mạng tra hay tự chế style subtitle).
- Không gắn thêm dải chữ nhãn trang trí trên đỉnh khung hình Shorts (trừ khi người dùng đòi), giữ đúng kiểu phụ đề chính.
- Cố gắng căn chữ trùng với hành động, và nên áp dụng nhiều nhất có thể
- Khoảng nghỉ không được quá dài, phải tìm mọi cách để đọc liền mạch và không có cảm giác hụt hẫng ngắt quãng cho người xem. Cắt khoảng nghỉ bằng `bun run voice:tighten`, tuyệt đối cấm tăng tốc (speed up) file voice ElevenLabs; nếu cần nhịp nhanh hơn thì đẩy tốc độ hình ảnh hoặc dùng progressive timelapse cho khớp lời.
- Với chữ đếm số hoặc chữ đồ họa chạy nhanh trong bối cảnh (`0.06–0.08 s` như bộ đếm diegetic): gắn `"read": false` (hoặc `"kind": "counter" | "graphic"`) trong `text.json` để không bị báo lỗi tốc độ đọc phụ đề.
- Dev thường tự gen voice: mỗi lần giao bản nháp chưa có voice hoặc vừa sửa script, cuối báo cáo dán sẵn toàn bộ script thô thành một đoạn liền (`bun run beats script`), kèm audio tag của phim ở đầu.
- Lời thoại ngắn, từ đơn giản. Không kể lại thứ người xem đã thấy trên hình, không nhồi trivia lạ, không đẻ thêm chữ.
- Mở đầu vào thẳng hành động. Phim kết thúc ngay khi câu cuối nói xong.
- Nói đến cái gì thì hình chiếu đúng cái đó, đúng hành động đó, đúng lúc đó. Không lộ trước kết quả khi lời chưa nói tới.
- Không để cảnh đứng chờ: hành động phải tới ngay sau lời, chờ quá khoảng 0.7 giây là lâu.
- Giọng đọc là chuẩn thời gian gốc: tuyệt đối không ngắt nghỉ hay kéo dài khoảng trống lời thoại để đợi camera di chuyển chậm; nếu cảnh chuyển bị trễ thì tăng tốc độ camera hoặc rút ngắn nhịp chuyển cho khớp lời.

## Âm thanh

- Hành động nào thấy trên hình thì phải có tiếng thật của nó, nghe rõ, dày, không mỏng không bé (bước chân, va chạm, đào, xe, cửa).
- Giữ `drive <= 6` dB trong `audio.json` (`DRIVE_MAX = 6`, vượt mức sẽ bóp tiếng va đập mạnh thành tiếng snare mỏng); đặt tiếng bước chân khóa đúng `perform(...).footfalls(from, to)` hoặc đỉnh sóng âm va chạm, và dùng `bun run listen --allow-abrupt-end` cho Shorts kết thúc gọn ngay câu cuối.
- Trước mỗi bản draft và final: tự rà lại toàn bộ âm lượng, sfx và dải nghe trên loa điện thoại (`300 Hz–8 kHz` so với `< 300 Hz`, cảnh báo `PHONE-BAND`) qua `bun run listen`, sửa xong mới báo dev. Với phim cũ copy từ template trước đây, kiểm tra `audio.json` để đảm bảo không bị rò nền `demo-meadow`.

## Camera

- Camera phải cố định khi nói đến keyword cụ thể, lúc cần đứng im thì phải đứng im để người xem có thể nhìn thấy cảnh đó, không rung rung lắc lắc zoom ra zoom vào vô ý linh tinh khi mắt người xem cần tập trung cụ thể; chỉ rung camera khi có va chạm thật.
- Di chuyển camera mượt trên 1 trục với ease-in/out rõ ràng, cấm lùi/giật qua lại gây chóng mặt (rubber-banding).
- Cùng một địa điểm hoặc hành động còn đang diễn ra thì không cut: giữ nguyên khung hoặc cho camera di chuyển mượt (hoặc lướt qua vật tiền cảnh) tới chỗ mới.
- Chỉ cut khi sang địa điểm hoặc đối tượng không liên quan, và đã cut thì cut thẳng, không quay vào tường hay whip để giấu.
- Không cắt ngang khi vật còn đang đi dở: để nó ra khỏi khung hình hoặc xong hành động rồi mới chuyển.
- Khung rộng, nhìn thấy trọn thứ đang được nói tới (chiếu nghiêng hoặc chéo nếu cần), không zoom sát vào tường, và dừng khung 1–2 giây ở chi tiết/đạo cụ chính để kịp đọc.
- Đặt chủ thể lệch tâm theo quy tắc 1/3 bằng `film-stage/orbit` (`see`, `framePoint`, `screen: [u, v]`) thay vì kẹp cứng vào giữa khung hình.

## Ánh sáng

- Trước khi dựng đèn cho phim mới, đọc hướng dẫn ánh sáng chuẩn qua bun run skills get lighting để chọn đúng preset và quy trình 6 bước.
- Luôn khóa exposure theo điểm sáng mạnh nhất không đổi được (bầu trời, cửa sổ, đèn lộ thiên) trước khi thêm đèn, tránh nền lóa trắng phía sau nhân vật tối.
- Đặt đèn chính (key) ở phía đối diện trục camera (upstage 95-125 độ) để mặt và khối vật thể có chiều sâu sáng-tối rõ, tránh chiếu thẳng mặt từ hướng camera.
- Không đặt PointLight sát trần hoặc tường dưới 0.45 m gây đốm lóa trắng; dùng đèn area (RectAreaLight) chiếu thẳng xuống cho đèn trần/tuýp, kèm 1 nguồn key hoặc spot đổ bóng thật và N8AO để đồ vật không bị lơ lửng.
- Trong phòng kín phải tắt AmbientLight (= 0), hạ environmentIntensity xuống 0.05-0.18 hoặc đổi sang PMREM nội thất qua setupIndoorGI / bakeSceneProbe để bầu trời ngoài trời không lọt qua tường và không phản chiếu xanh lên mặt bàn, da, kính.
- Bake ánh sáng phản xạ trong nhà bằng `setupIndoorGI` / `bakeBounceLight` sau khi đã áp đèn và bầu trời của đúng set đó, ẩn diễn viên và cửa động khi bake, và giữ `inset: 0` (hoặc nới nhẹ ra ngoài tường — tuyệt đối không lùi biên `inset > 0` vào trong phòng vì Three.js r187 `isInsideLightProbeGrid()` trả về 0 ánh sáng phản xạ ngoài hộp probe, tạo vệt tối sắc lẹm dọc tường và sàn).
- Dùng profile photoreal (bloom chế độ ADD, ngưỡng cao >= 2.8, cường độ <= 0.25) và giữ mắt nhân vật ẩm bóng để bắt catchlight, giữ giấy tờ, tường và da mặt rõ khối không bị lóa mờ đục.
- Giữ màu bề mặt PBR thực tế (trong khoảng #282828 đến #d8d8d8 cho vật liệu không tự phát sáng), làm sạch vật liệu phát sáng/nhựa bóng trên GLB bằng sanitize khi nạp model, và không gộp transmission với transparent trên kính.
- Trời nắng phải để loadSky tự tách mặt trời (sun: auto hoặc key) để không bị hai mặt trời chồng nhau, và giữ shadowExtent gọn theo lookAt (<= 36 m) để tránh răng cưa hay nhấp nháy bóng.
- Cảnh đêm và hẻm phải có ánh sáng có động cơ rõ nguồn (đèn đường, đèn bàn, cửa sổ, biển hiệu, đèn pin), giữ vỏ đèn emissive <= 1.8 kèm đèn spot/area dẫn hướng cùng nhiệt độ màu, giữ vùng tối đọc được chi tiết chứ không kéo ambient phẳng lì cũng không đen bệt.
- Tách lớp tiền cảnh, trung cảnh, hậu cảnh bằng tương phản sáng-tối (Salt and Pepper), tách cặp nhiệt độ màu ấm-lạnh (2500-3400K đối 5800-7200K), gobo phá tường phẳng và sương mù exp2 nhẹ cho cảnh rộng.
- Cấm đổi ánh sáng đột ngột giữa cảnh khi không trùng điểm cut trong shots.json/cam.json; cảnh timelapse ngày-đêm phải dùng quỹ đạo mặt trời liên tục (sunStateAt / lights.sun-arc) và cân sáng tối giữa các cảnh bằng exposure từng key.
- Kiểm soát ngân sách texture WebGL2 (tối đa 16 sampler trên Windows): khi phòng đang dùng đèn area và bounce grid thì chỉ bật tối đa 1-2 đèn practical có castShadow/gobo cùng lúc kẻo shader lỗi làm mất tường.
- Trước mỗi bản draft và final: chạy bun run check, bun run render stills --check lighting và bun run qc lighting, sửa hết cảnh báo lóa, cháy sáng, tối bệt, nhảy sáng, tràn sampler rồi mới báo dev.

## Kiến trúc code, VRAM 6 GB, An toàn tiến trình & Review đa chuyên gia

- Giữ `src/world.ts` gọn nhẹ bằng cách tách module (`src/{cast,sets,nature,story,props}/`) và dùng chung `film-stage/lookdev` (không copy-paste boilerplate lookdev/post quá 25 dòng, `bun run check` sẽ cảnh báo); `templates/real-film/src/scene.ts` tự chạy `prewarmShaders(..., { flushReadback: !draft })` và `loadRealModel` tự bật quartic Toksvig `applySpecularAA` (kèm ổn định pháp tuyến góc trượt) chống rụng Frame 1 và chớp specular; tận dụng sẵn starter labs (`lab/{photoreal-loop,relight,scout,vram}.ts`) và bộ baker dùng chung `scripts/tools/*`; nhớ rằng `films/` nằm trong `.gitignore` nên tuyệt đối không ghi đè mù quáng lên các file hay script `tools/` tùy chỉnh.
- Giữ ngân sách VRAM 6 GB (RTX 2060): nén model và `surface.json` bằng `bun run real-asset compress --ktx2` / `pack-surface --ktx2` (đã có sẵn `ktx2-encoder`, `live-studio` và `real-asset check` tự phục vụ `/__basis/*`, giới hạn `REAL_ASSET_CHECK_TIMEOUT_MS` mặc định 120s, và `setupLookdev` tự gắn singleton `KTX2Loader`), nạp texture lẻ bằng `loadTexture` (`film-stage/assets`) thay cho `new THREE.TextureLoader()` thô, dùng `LeanEffectComposer` (giữ MSAA riêng trên `inputBuffer` với `storeMultisampledDepthBuffer: false`, ping-pong pass fullscreen trên `outputBuffer`/`postScratchBuffer` 0× MSAA, `withSharedShadows` + `addPreRender`/`beforeRender` gộp 1 shadow pass mỗi frame cho probe/bounce/`createRiverWater.prepare()`) + `LeanN8AOPostPass` bỏ depth buffer halfRes thừa + `DetailEffect` / `PhysicalHalationEffect` / `LensFlareEffect` / `AnamorphicStreakEffect` / `createGodraysPass` tự giải phóng RT khi rảnh (`createDualHdriSky` không giữ scratch RT rảnh), dùng `bakeToStaticTexture` + `prewarmShaders` + `practicalShadowMapSize` + `gpuResidency(...).empty()`, `CampfireHandle.dispose()` + `disposeLight()` trong `disposeObject3D()`, và `lab/vram.ts` (theo `cfg.draft` + `--lab draft=0|1`, dùng `bun run render poster --entry lab/vram.ts` để đo đủ MSAA + N8AO bản final) kiểm tra RT/shadow/morph/trùng texture; `dressPerson`/`castPerson` tự bật `leanFace` + runtime `splitStaticMorphMesh` (tách mesh có morph thành tĩnh + `__morph` giảm ~76% VRAM morph) + lazy morph (`roundOffGeometry`/`subdividePhong` cũng tách morph lười; `wearToonFace` cấp phát `halo` lười) + `dedupTextures` + bỏ `specularIntensityMap` đục (`applyRealisticEyes` dùng WeakMap `getRealisticEyesHandle` không phình `userData` + nháy mắt độc lập từng clone, `disposePersonClone` tách VBO dùng chung trước khi `geo.dispose()`, `releasePeople()` / `clearSharedPersonTextures()` + `releaseMotionLibraries()` dọn sạch GPU/`ImageBitmap`), còn đám đông dùng `real-actor/crowd` (`buildCrowd` hoặc `createVatCrowd` 1 draw call cho 5.000+ người).
- An toàn tiến trình (BẮT BUỘC): tuyệt đối không chạy `taskkill /IM node.exe` và không kill các dịch vụ người dùng đang chạy (`Script Desk`, `md-phone`, Tailscale). Trông cậy vào hàng đợi FIFO + chờ VRAM trống + async non-blocking VRAM sampler của `gpu-lock.mjs` (chỉ lấy khóa của một render còn sống khi nó không gửi heartbeat suốt 30 phút; hàng đợi bỏ cuộc sau 6 giờ (`LIVE_GPU_LOCK_TIMEOUT_MS`) hoặc sau 30 phút không đủ VRAM, `--minutes` chỉ tính giờ render), Windows Job Object tự dọn tiến trình con khi thoát (`attachChildToKillOnExit`), watchdog heartbeat theo tiến trình thực (`createProgressHeartbeat`), cache profile Chrome dùng chung có giới hạn (`LIVE_CHROME_CACHE_DIR`), hash transitive render-cache (`computeRenderBuildInputs`), `--check seen` tái dùng `tools.renderer`, `asset preview` mặc định SwiftShader, Studio `disposeFinal()` đổi canvas + `finalBuildEpoch` chống kẹt/rò VRAM khi bật-tắt Final, `voice:align`/`voice:gen` giữ `gpu.lock`, đo `nvidia-smi` trước khi chạm CUDA và tự dọn/fallback CPU ngoài `except` khi thiếu VRAM/OOM (`ASR_DEVICE=cpu` bỏ qua lock), `mix` lấy mẫu spatial bằng SwiftShader (0 VRAM), `qc` tua nhanh keyframe pre-roll + audit ánh sáng RGBA streaming, cơ chế fail-fast + `--retries` (tự chuyển `--encoder sw` khi `CONTEXT_LOST`, hỗ trợ `--encoder sw` / `--fresh-chrome-per-chunk`, recycle Chrome giữa chunk / retry bỏ qua `finalPops`/`checks`/`stills` đã xong), và đọc dòng telemetry `vram:` / `[VRAM WARNING]` sau `render`.
- **Ranh giới Baku (`ba`) vs Stock Blender (`real-cast`)**: `bun run real-cast` (MPFB2/Rocketbox) bắt buộc chạy trên stock Blender 4.2+ vì Baku không có Python runtime; chỉ dùng `bun run baku` (`--ref baku`) cho điêu khắc hero prop, bộ kiến trúc, texture delighting, và bake Cycles GPU UV2 indirect lightmap.
- **LightMap EXR vô hướng vs Dual-Half**: Cycles indirect EXR là bản đồ vô hướng (`use_pass_indirect: true`, `use_pass_direct: false`), nạp bằng `loadBakedLightmap` + `attachBakedLightmap` (tự chuẩn hóa `EXRLoader` `flipY = true` và guard mipmap Float/HalfFloat) — tuyệt đối không đưa qua `applyDirectionalLightMap` (chỉ dành cho dual-half slope).
- **Kỷ luật VRAM 6 GB với Baku (RTX 2060)**: giữ config 17 key qua `bun run baku init-config` + `BAKU_RUNTIME_DIR=C:\baku`, và luôn chạy `bun run baku shutdown` để nhả GPU trước khi chạy `bun run render`.
- **Lệnh Baku Psychoscript trên Windows**: luôn truyền đường dẫn tuyệt đối tường minh cho `ba.image.save` và `ba.asset.export` (không dùng `strict_warnings` hay `max_texture_edge` chung `meshopt`), và ép `C.scene.cycles.device = "GPU"` (mặc định scene mới là `"CPU"` chậm ~20x).
- Cổng duyệt bắt buộc (không tự duyệt dừng sớm): trước khi giao draft/final, thực hiện rà soát nhiều góc độ độc lập (Ánh sáng / Vật liệu & Texture / Bối cảnh & Đạo cụ) — tự kiểm tra nhiều lượt hoặc gọi 2+ reviewer mù song song khi dev yêu cầu dùng subagent — với `sheet --compare`, `--crop x,y,w,h`, `--exact-frames`, `--check threshold-seam` (soi khe hở ranh giới cửa/phòng `±10 µm`), và `--pops-out`/`--ignore-bones`/`--ignore-actors`, sửa hết lỗi rồi chạy lại cho tới khi TẤT CẢ đều PASS.

## Bẫy Three.js r187 / WebGL2 / Asset đã kiểm chứng

- Ngân sách 16 texture-unit sampler WebGL2 mỗi vật liệu (Windows ANGLE): `auditWebGLSamplerBudget` đếm mọi `uniform sampler*` đang bật (kể cả hook `addMaterialHook` và `ShaderMaterial.uniforms`) mà KHÔNG gộp trùng `THREE.Texture` dùng chung; vượt 16 sampler làm hỏng liên kết shader và tàng hình tường/sàn/nhân vật (`engine <= 10`, tối đa 1–2 đèn practical có `castShadow`/gobo khi bật `area` + `LightProbeGrid`).
- `Material.clone()` xóa sạch `.onBeforeCompile` gán tay: luôn dùng `addMaterialHook` (`film-stage/material-hooks`) hoặc `attachMaterialShaderHook` (`real-actor/skin`) để hook không bị rơi khi clone hoặc xếp chồng.
- `Texture.clone()` dùng chung `.source`: trước khi sửa pixel/canvas phải tạo `new THREE.TextureSource(canvas)` (kèm `{ willReadFrequently: true }`) để không ghi đè chéo texture gốc.
- Texture nén KTX2 làm sập CPU `drawImage`/readback: phải đọc/sample pixel Canvas2D **trước** khi nén KTX2, hoặc giữ bản gốc qua `real-asset compress --keep-raw-manifest` / `--keep-raw` cho texture cần đọc pixel trên CPU.
- `KHR_mesh_quantization` kẹp tọa độ đỉnh kiểu int16 phá hỏng biến dạng nhỏ (mặt nạ, áo, nếp gấp): phải dequantize trước khi chỉnh sửa đỉnh.
- Va chạm morph target trên `BufferGeometry` dùng chung: luôn kiểm tra guard qua `geometry.userData` (như `addGrin`) hoặc clone geometry trước khi thêm morph.
- Thứ tự `lookAt` và `learnGaze()` trên xương vai/cổ: gọi `lookAt` với thứ tự an toàn trước/cùng IK tay (`keepNeck`), và chụp tư thế nghỉ `learnGaze()` từ bind pose (`boneInverses`) thay vì chụp lười sau `perform()` kẻo đầu bị vẹo.
- Lỗi tích lũy quaternion track tĩnh của `AnimationMixer` và track vị trí ngoài Hips của Mixamo `Running_Fast` kéo dãn ngón tay / trôi gốc: lọc bằng `stripNonHipsPositions` (`real-actor/clips`).
- Cạm bẫy dùng chung mảng `Float32Array` `times` trong `retargetClip`: không sửa trực tiếp mảng `times` chia sẻ giữa các track/clip.
- Bản đồ ARM của Poly Haven có kênh xanh lá (roughness) gần bằng 0 (ví dụ `gravel_road_arm_2k.jpg` gây bóng nhựa ướt) và thiếu ảnh cắt alpha tách rời `*_alpha_*.png` (làm tán lá đen đặc): `real-asset get` tự tải/nối alpha và `real-asset check` tự cảnh báo ARM gần 0.
- Kênh Y bản đồ normal DirectX ngược chiều OpenGL (`_nor_dx` / `NormalDX`): Three.js dùng OpenGL +Y, phải đảo kênh G (`255 - G`, `real-asset check` tự phát hiện).
- Hàm screen-space `fwidth`/`dFdx` gây vỡ khối ô 2×2 pixel hoặc giác tam giác trên má mịn: dùng `curvatureMode: "vertex"` / `"auto"` (`bakeSkinCurvature` trong `real-actor/skin`) cho bề mặt cong mịn.
- Rò âm thanh nền `demo-meadow` và rửa sáng `ambientIntensity: 1` từ template `real-film` cũ: đã sửa sạch trong `templates/real-film` (`ambientIntensity: 0`, `beds: []` trong `audio.json`, đã xóa `sound/sfx/demo-meadow.ogg`), nhưng phải kiểm tra kỹ các phim cũ đã tạo trước đó.
- Hai mốc thời gian `t` trùng nhau liên tiếp trong `cam.json` sinh span dài 0 và ma trận camera `NaN`: `bun run check` chặn lỗi ngay (dịch `t` đi `0.001 s` hoặc đặt `"cut": true` hợp lệ).
- `ImageBitmap` bỏ qua `UNPACK_FLIP_Y_WEBGL`: phải truyền `imageOrientation: "flipY"` kèm `tex.flipY = false` và `bitmap.close()` (`loadImageBitmap`); `Reflector` làm rơi `glslVersion` và tắt mipmap nên phải gán `glslVersion = THREE.GLSL3` sau constructor + `multisample = 0`; `sheen`/`anisotropy` phải `>= 0.0001` lúc compile đầu tiên.
- Injection shader & bóng r187: `dFdx(normal)` phải chèn trước `#include <lights_physical_fragment>` (sau `normal_fragment_maps`, không phải `roughnessmap_fragment`), `geometryViewDir` chỉ có từ `lights_fragment_begin`, `cross(dFdx(vViewPosition), dFdy(vViewPosition))` đã hướng về camera (cấm nhân `faceDirection`/đảo dấu), `MeshBasicMaterial` không có `objectNormal` nếu thiếu `USE_ENVMAP || USE_SKINNING`, `WebGLShadowMap.js` lật `FrontSide` thành `BackSide` nếu thiếu `shadowSide = THREE.DoubleSide`, `SkinnedMesh` chỉ cập nhật `bindMatrixInverse` trong `updateMatrixWorld(true)` (cần ma trận đồng dạng `M_k` cho Rocketbox `Bip01` `0.01`), và tuyệt đối tránh GLSL ES 3.00 UB `pow(số âm, y)` hay `smoothstep(hi, lo, x)`.

## Bẫy Windows Shell, Python & FFmpeg

- **FFmpeg `libx264` dải TV**: `-x264-params` bắt buộc dùng `fullrange=off` kèm `-color_range tv` (tuyệt đối không dùng `range=tv`).

- **PowerShell 5.1 syntax**: Không dùng `&&` hay `||` (dùng `;` và kiểm tra `$LASTEXITCODE` hoặc `$?`), không giả định có `head`/`tail`/`grep`/`rm -rf` — dùng cmdlet PowerShell (`Select-Object -Last`, `Remove-Item`). Cẩn thận dấu nháy đơn/kép và `$var` nội suy khi truyền JSON/filter.
- **Python UTF-8 & CRLF**: Trên Windows console mặc định dễ dính `cp1252`, luôn đặt `PYTHONUTF8=1` (hoặc `python -X utf8`) và truyền `encoding="utf-8"` cho `open()`, đồng thời `.strip()` / bỏ `\r` khi đọc text/line CRLF.
- **PIL ảnh RGBA/L trước khi diff**: Luôn gọi `.convert("RGB")` trước khi chuyển sang mảng RGB hoặc tính sai khác điểm ảnh để tránh lệch kênh alpha/grayscale.
- **Đường dẫn FFmpeg filter trên Windows**: Ký tự `:` trong ổ đĩa (`C:/...`) làm gãy parser `-vf`/`-filter_complex` (`subtitles=`, `movie=`, `lut3d=`) — phải escape thành `C\\:/...` hoặc dùng đường dẫn tương đối bằng `/`.
- **Module resolution của `bun -e` vs `lab/`**: Chạy `bun -e` ở root repo không tự resolve package nội bộ của film (`three`, `@gltf-transform/...`); với probe TypeScript theo film, viết script nhỏ trong `lab/` hoặc `tools/` của film rồi chạy bằng `bun`.
