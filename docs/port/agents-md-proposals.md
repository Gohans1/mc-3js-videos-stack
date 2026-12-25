# Proposed changes to AGENTS.md

Nobody edits `AGENTS.md` during the port. Each worker adds the exact wording here; the owner decides.

## From craft-notes

A line for "Skills for AI making vids":

- Trước khi bày bối cảnh hay đạo cụ cho phim real-film (phim mới lẫn phim cũ), đọc mục "Why a photoreal frame still looks rendered" trong `bun run skills get core --ref film`; soi lại từng dòng trên still ở 1:1 trước khi báo dev.

## Blender for modelling, asked by the owner on 2026-12-25

A line for "Skills for AI making vids":

- Đạo cụ, máy móc, nội thất, bối cảnh nhiều chi tiết: tìm asset có sẵn trước (`bun run real-asset`), không có thì nặn trong Blender (Baku: `bun run baku`) rồi xuất `.glb`; đừng viết code Three.js để nặn. Three.js lo ánh sáng, camera, hiệu ứng, chuyển động và render. Ngoại lệ: "Model in Blender, stage in Three.js" trong `bun run skills get core --ref film`.
