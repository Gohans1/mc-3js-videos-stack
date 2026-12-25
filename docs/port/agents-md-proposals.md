# Proposed AGENTS.md changes

The owner edits `AGENTS.md`. Each block is ready to paste.

## Minecraft removal (after stage 2)

Section "Phong cách": replace both bullets with

```md
- Mọi phim làm chân thực bằng templates/real-film, mốc tối thiểu là kênh Pastifact (nhìn như đời thật, không hoạt hình, không voxel).
```

Section "Bản đồ": delete the rows `packages/mc-actor`, `packages/mc-assets` and `templates/film`, and replace these rows:

```md
| .claude/skills/mc-films                 | Skill CLI cốt lõi (`bun run`) làm phim real-film. |
| .claude/skills/zack-d-films             | Playbook sản xuất Shorts theo DNA thực nghiệm của Zack D. Films. |
| packages/clip-catalog                   | Tìm mocap trong danh mục đã đo sẵn. |
| templates/real-film                     | Phim mẫu chân thực (HDRI, model GLB, PBR); bun run new-film <tên>. |
```

Section "Skills for AI making vids": in the first bullet, drop `mc-actor` and `mc-assets` from the package list and the words "phim real-film" before "đọc thêm".

`HUMAN.md` also names Minecraft in its lines 5, 8 and 9 (vanilla blocks, mods, Steve).
