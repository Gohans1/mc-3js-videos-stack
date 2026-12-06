# ADR 0006: Thiết kế fail-open cho các hook CLI của Claude Code

## Bối cảnh

Các lệnh CLI làm phim in ra chẩn đoán lỗi và gợi ý bước tiếp theo. Pipe hoặc chuyển hướng đầu ra có thể làm mất thông tin.

## Quyết định

| Hook | Quy tắc |
| --- | --- |
| cli-guard | Hook PreToolUse tại .claude/hooks/cli-guard.ts xóa chuỗi trong ngoặc và heredoc trước khi phân tích để chặn pipe, chuyển hướng hoặc gán biến trên các lệnh CLI làm phim có hướng dẫn. |
| Xử lý lỗi đọc sự kiện | Hook cho lệnh chạy tiếp nếu không đọc được dữ liệu sự kiện. |

## Hệ quả

Agent đọc phản hồi Studio khi chủ động chạy bun run notes. Người dùng quyết định khi nào cần nhắc agent.
