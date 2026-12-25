# Proposed changes to AGENTS.md

Nobody edits `AGENTS.md` during the port. Each worker adds the exact wording here; the owner decides.

## From craft-notes

A line for "Skills for AI making vids":

- Trước khi bày bối cảnh hay đạo cụ cho phim real-film (phim mới lẫn phim cũ), đọc mục "Why a photoreal frame still looks rendered" trong `bun run skills get core --ref film`; soi lại từng dòng trên still ở 1:1 trước khi báo dev.

## From minecraft-removal (after stage 2)

Section "Phong cách": replace both bullets with

- Mọi phim làm chân thực bằng templates/real-film, mốc tối thiểu là kênh Pastifact (nhìn như đời thật, không hoạt hình, không voxel).

Section "Bản đồ": delete the rows `packages/mc-actor`, `packages/mc-assets` and `templates/film`, and replace these rows:

```md
| .claude/skills/gohans-3js-videos-skills | Skill dựng phim 3js. |
| .claude/skills/mc-films                 | Skill CLI cốt lõi (`bun run`) làm phim real-film. |
| .claude/skills/zack-d-films             | Playbook sản xuất Shorts theo DNA thực nghiệm của Zack D. Films. |
| packages/clip-catalog                   | Tìm mocap trong danh mục đã đo sẵn. |
| templates/real-film                     | Phim mẫu chân thực (HDRI, model GLB, PBR); bun run new-film <tên>. |
```

Section "Skills for AI making vids": in the first bullet, drop `mc-actor` and `mc-assets` from the package list and the words "phim real-film" before "đọc thêm".

`HUMAN.md` is the owner's own file. Line 5 (`Sound: Nhạc, SFX, BGM, MC`) stays: the Minecraft sounds stay. Lines 8 and 9 would read:

```md
- Object: Poly Haven, Sketchfab, Fab, Megascans; .ts custom mà AI viết
- 3D Model: người thật Rocketbox, MakeHuman
```
