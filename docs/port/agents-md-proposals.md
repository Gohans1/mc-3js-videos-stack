# Proposed changes to AGENTS.md

Nobody edits `AGENTS.md` during the port. Each worker adds the exact wording here; the owner decides.

## From blood-core

Rows for the table in "Bản đồ":

| Đường dẫn | Nội dung |
| --- | --- |
| blood/cmd/ | Chương trình Blood, mỗi thư mục một file `dist/bin/<tên>.exe`; gọi qua `mc <lệnh>` hoặc `bun run <lệnh>`. |
| blood/lib/ | Thư viện Blood dùng chung (từ hai package trở lên): `args`, `film`, `files`, `gpu_lock`, `js`, `proc`, `repo`. |
| mc.cmd | Chạy lần đầu trên máy mới: `.\mc.cmd blood setup` rồi `.\mc.cmd blood build`. |

A line for "SYSTEM RULES for AI Agent đang BUILD project":

- Tool, CLI, server mới viết bằng Blood: đọc `docs/port/blood-guide.md` trước, code dùng riêng cho một package thì để trong `packages/<package>/blood/`. Phim và phần vẽ three.js vẫn là TypeScript.

A line for "Skills for AI making vids":

- Worktree hoặc checkout mới: chạy `.\mc.cmd blood setup` rồi `.\mc.cmd blood build` trước; chưa build thì `bun run skills`, `bun run ci` và các lệnh Blood khác báo thiếu `dist\bin\mc.exe`.

## Script Desk removed

Delete the row `packages/script-desk` from the table in "Bản đồ": the owner dropped the app on 2026-12-26.
