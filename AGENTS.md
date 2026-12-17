# Human's Reminder (Above All Rules)

- Thỏa sức sáng tạo, vọc vạch, bay nhảy, làm bất kì điều gì m thích để làm ra 3js videos đẳng cấp nhất
- Khi làm video nào, nhớ đọc AGENTS.md của root project film của nó (nếu có) và tuân thủ

## SYSTEM RULES for AI Agent đang BUILD project

- ưu tiên linh hoạt, ko mất data, thêm sửa xóa các kiểu dễ bảo trì dễ mở rộng dễ tùy biến, best practice, ko trick lỏ ko hack bẩn ko lách luật,
- Tiêu chí là AI first, AI phải dc tự do sáng tạo làm mọi thứ ko gò bó, con người và UI theo sau. Nhưng vẫn phải cực sướng cho người và AI nhé.
- ưu tiên PC(dev dùng màn 1920x1080), tạm thời kệ mobile nhé
- Nếu task có liên quan, thì hãy nhớ để ý là có cần sửa CLI hay docs hay skill hay .md hay help ,etc... nói chung là liên quan đến ghi chú,gợi nhớ, guide, cho AI các kiểu ko nhé, nhớ tuân thủ theo format cấu trúc và cách viết văn của file đó đừng tự ý viết thả rác bừa bãi theo cách viết riêng hay tự chế gì riêng nhé. tự biết là loại tài liệu nào viết cho AI hay viết cho người mà viết cho phù hợp văn phong nhé (tham khảo cách `agent-browser` làm CLI và hệ thống docs trong CLI của nó)
- you own codebase, t giao cho m toàn quyền tự do lựa chọn và quyết định và triển khai bất kì điều gì m muốn/thích, miễn là làm xong việc, và điều đó là tốt nhất cho t và AI trong hiện tại và tương lai.
- t giao cho m toàn quyền repo
- Research nếu cần và nhớ verify kĩ.

# Phong cách

- Từ 2026-12-08 phim mới làm chân thực bằng templates/real-film, mốc tối thiểu là kênh Pastifact (nhìn như đời thật, không hoạt hình, không voxel).
- Minecraft chỉ còn để bảo trì phim cũ.

# Bản đồ

| Đường dẫn                               | Nội dung                                                                                                                                                                                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| .claude/skills/gohans-3js-videos-skills | Skill dựng phim 3js và MC.                                                                                                                                                                                                                                  |
| .claude/skills/aistudio                 | CLI điều khiển Google AI Studio Playground (/prompts) và History (/library) qua Chrome ẩn (tầng transport).                                                                                                                                                 |
| .claude/skills/aistudio-tts             | CLI/AI Studio Generate Speech (Gemini 3.8 Flash TTS) đọc thoại, đa giọng, chỉnh sắc thái.                                                                                                                                                                   |
| .claude/skills/analyze-ref-video        | Phân tích & bóc tách video mẫu (ref) theo khung hình thành blueprint để copy/dựng lại (backend-agnostic).                                                                                                                                                   |
| .claude/skills/cinetic                  | Chuẩn đạo diễn & dựng phim 3D điện ảnh (camera, optical seams, master -14 LUFS, QA pixel).                                                                                                                                                                  |
| .claude/skills/compare-video            | So sánh REF vs OURS theo khung hình, lọc lỗi ưu tiên & lặp QA đến khi pass (backend-agnostic).                                                                                                                                                              |
| .claude/skills/channel-dna              | Nhà máy reverse-engineer bất kỳ kênh YouTube Shorts nào thành skill sản xuất riêng (backend-agnostic).                                                                                                                                                      |
| .claude/skills/delete-comment           | Rà soát, phân loại và xoá comment văn xuôi thừa theo ratchet `oxlint` (`bun run comments strip`).                                                                                                                                                           |
| .claude/skills/earshot                  | Tạo và nghe kiểm tra âm thanh (SFX, foley, ambience, mix, loudness) bằng CLI `earshot`.                                                                                                                                                                     |
| .claude/skills/mc-films                 | Skill CLI cốt lõi (`bun run`) làm phim real-film và bảo trì phim Minecraft cũ.                                                                                                                                                                              |
| .claude/skills/real-sound               | Thiết kế, tìm bản quyền, mix và master soundtrack từ bản thu thật (không synth).                                                                                                                                                                            |
| .claude/skills/rewrite-script           | Viết lại lời thoại Shorts khớp cảnh dựng sẵn, né bản quyền và giữ nhịp ngắn gọn.                                                                                                                                                                            |
| .claude/skills/shader-art-coding        | Viết, debug và tối ưu GLSL fragment shader (WebGL2 / Shadertoy).                                                                                                                                                                                            |
| .claude/skills/threejs-cinematic-scenes | Ý tưởng mỹ thuật, bố cục, ánh sáng điện ảnh Three.js (chạy qua `templates/real-film` & `film-stage/lookdev`).                                                                                                                                               |
| .claude/skills/zack-d-films             | Playbook sản xuất Shorts 3D Minecraft theo DNA thực nghiệm của Zack D. Films.                                                                                                                                                                               |
| skill-data/core                         | Guide CLI và quy trình; chạy bun run help và bun run skills get core trước khi tự viết lệnh thủ công.                                                                                                                                                       |
| skill-data/lighting                     | Quy trình ánh sáng DP/CG photoreal, cây quyết định 60s, bảng Kelvin/Zone/WebGL2 và QC gates.                                                                                                                                                                |
| skill-data/pbr-tables                   | Bảng dữ liệu PBR chuẩn vật lý (`physically-based-materials.json`, `jerlov-water.json`).                                                                                                                                                                     |
| lessons/                                | Bài học & quy tắc chung rút ra khi làm phim (đọc trước khi bắt đầu dự án mới).                                                                                                                                                                              |
| packages/live-studio                    | Studio, timeline, ghi chú, render; cách dùng: bun run skills get core --ref contract.                                                                                                                                                                       |
| packages/live-studio/perf               | Đo tốc độ studio và studio:lite; đọc NOTES.md (số đo, đã làm, việc tiếp theo) trước khi tối ưu.                                                                                                                                                             |
| packages/film-stage                     | Camera, fade, animate, transitions, titles, grade, velocity.                                                                                                                                                                                                |
| packages/film-kit                       | Thở, chớp mắt, liếc, giật mình, run tay.                                                                                                                                                                                                                    |
| packages/film-physics                   | Bake vật lý cứng Rapier 3D offline, phát zero-alloc, xuất cue SFX và công thức giải tích.                                                                                                                                                                   |
| packages/film-props                     | Kho prop metric photoreal theo chủ đề (`film-props/<theme>`) và bối cảnh (`film-props/sets/<place>`).                                                                                                                                                       |
| packages/camera-lab                     | Lab WebGL2 xem trước 50 preset camera, 17 điệu nhảy và toàn bộ `film-props` (`bun run camera-lab`).                                                                                                                                                         |
| packages/script-desk                    | UI và CLI soạn thảo kịch bản, beat, draft, đề xuất sửa và xuất lời thoại TTS (`bun run script-desk`).                                                                                                                                                       |
| packages/mc-actor                       | Player, feet, mob, carry.                                                                                                                                                                                                                                   |
| packages/mc-assets                      | Pack, placed, screen, ink, variants.                                                                                                                                                                                                                        |
| packages/clip-catalog                   | Kho mocap.                                                                                                                                                                                                                                                  |
| packages/real-actor                     | Người thật cho real-film: nạp nhân vật, `perform`, `face`, `dance-outro`, `clip-facts`, đổi anim UAL/Mixamo sang khung xương, bản ma nơ canh.                                                                                                               |
| templates/film                          | Phim mẫu Minecraft (chỉ bảo trì phim cũ); bun run new-film <tên> --template film.                                                                                                                                                                           |
| CAPABILITIES.md                         | Bản đồ đầy đủ package exports, acting, VFX, CLI và skills (từ trong film: ../../CAPABILITIES.md).                                                                                                                                                           |
| templates/real-film                     | Phim mẫu chân thực (HDRI, model GLB, PBR), không dùng vault Minecraft; bun run new-film <tên> (mặc định).                                                                                                                                                   |
| films/                                  | Phim thật (đã gitignore nên `codegraph` bỏ qua — tìm kiếm bằng `rg` trực tiếp).                                                                                                                                                                             |
| scripts/                                | Voice (`voice:tighten`), `beats`, sound, find, asset, `setup:real`, `real-asset` (Poly Haven/Sketchfab/ambientCG/Fab/Mixamo, `shelf`/`parts`/`sun` kèm sổ license), `real-cast` (Rocketbox & MakeHuman/MPFB kèm `--look`/`--assets`), review, media, vault. |
| INSTALL.md                              | Cài đặt, kho, giấy phép.                                                                                                                                                                                                                                    |

## Live-studio:lite

- Luôn luôn mở live-studio:lite tailscale (`bun run studio:lite --detach`)
- chỉ là live-preview cho con người, mục đích của nó chỉ là để dev có công cụ feedback hiệu quả hơn cho bạn, sinh ra là để match/đuổi-kịp sự sáng tạo của bạn, đừng vì quá gò bó mình vào bất kì format/luật-lệ nào của nó mà mất đi sự tự do và sáng tạo. Nó (KHÔNG phải rào chắn) mà là BÀN ĐẠP(hãy coi nó như thể là starter pack) để bạn dựa vào đó mà vươn đến tiềm năng cao nhất để làm ra VIDEOS đẳng cấp nhất có thể, chứ không phải để gò bó bạn bằng những luật lệ quan liêu cồng kềnh. Bạn là chúa của sự sáng tạo và đẳng cấp, không có gì có thể ngăn cản.

## Tổ chức & linh hoạt

- Nếu có thể, các assets tự làm phải tách riêng gọn gàng sẵn ngay trong project film đó. Để sau này dev dễ dàng đẩy vào assets chung
- Trong trường hợp các guide/skills/kiến-thức/kĩ-năng/thông-tin/etc... hướng dẫn làm videos chuẩn chỉ thì dev thường lấy trên mạng về nên có khả năng sẽ conflict với hệ thống cấu trúc hiện tại của project -> Hãy tự biết chọn lọc và áp dụng một cách flexible và hiệu quả nhất
- Tính năng/tools/kĩ thuật/etc... gì CLI không có -> thoải mái tự do sáng tạo custom

# Skills for AI making vids

- Đọc `CAPABILITIES.md` ở gốc repo (từ trong film: `../../CAPABILITIES.md`; phim real-film đọc thêm `bun run skills get core --ref film`) để nắm đủ toàn bộ package exports (`film-stage`, `film-kit`, `film-props`, `film-physics`, `real-actor`, `mc-actor`, `mc-assets`, `live-studio`), shader, Rapier physics, CLI và repo skills trước khi tự code lại từ đầu
- LUÔN LUÔN dùng SKILL(và CLI): `mc-films` (từ trong film: `../../.claude/skills/mc-films`, từ gốc repo: `.claude/skills/mc-films`; chạy `bun run skills get core` và `bun run help`)
- LUÔN LUÔN đọc lessons/ global
- Sound/âm-thanh/SFX/BGM/Voice/Audio/etc...: `earshot`; `real-sound`
