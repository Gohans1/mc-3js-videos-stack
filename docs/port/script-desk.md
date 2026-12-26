# Script Desk: behaviour to keep

What the TypeScript version did, taken from its source and its running page. The port is checked against this file. Vietnamese texts are part of the behaviour. The code is in `packages/script-desk/blood/`: `script_text` (words and marks), `script_store` (SQLite), `script_server`, `script_desk` (the program), `script_page` (the page in WebAssembly).

## Where the port differs, on purpose

- The commands are words of `bun run script-desk`; there is no second program. Without a word it starts the server, so the help needs `--help`. `Dùng với AI` shows `bun run script-desk read <id>`.
- The page is built before (`mc blood build script_desk script_page`), not at each start; a build older than its source is refused.
- The command line names the wrong field (`Missing, empty, too long or wrong: reason. See --help.`) where it printed the validator's JSON, and says `Not valid JSON at byte 1.` where it printed the parser's text. A draft file that is not there is `Cannot read nofile.json: No such file or directory`, exit 1, without Bun's `ENOENT`.
- When the page itself fails, its text stays and an alert over it says so; React left an empty page.
- `start-hidden` says so when the program or the page is not built; it built the page itself before.
- Browser agents also get `snapshot`, `query` and `act`, see the end.

## Data on disk

- One SQLite file: `SCRIPT_DESK_DB`, else `packages/script-desk/.data/scripts.sqlite`; the folder is created. `:memory:` works. A relative path starts at `packages/script-desk` for the server and at the caller's folder for a command. `busy_timeout = 5000`, `journal_mode = WAL`, so the server and the command line use one file at once.
- `scripts(id TEXT PRIMARY KEY, title, updatedAt, content)`, all text and `NOT NULL`. Listed by `updatedAt DESC, id`.
- `content` is `JSON.stringify(script)`: `id, title, updatedAt, revision, beats, drafts, notes, proposals, snapshots`. A field keeps its place when it changes and goes to the end when it is new, so `editedBy`, `sourceId` and `highlights` stand in the order they were first set. Unknown fields survive a save.
- Times are ISO with milliseconds. Ids are lower-case UUID v4.
- `beats[]`: `id, text, originalText?, sourceId?, editedBy? (human|agent), highlights? [{start, end, color: green|yellow|red}]`. Offsets are UTF-16 units; marks are sorted and never overlap.
- `drafts[]`: `id, name, segments {beatId: text}`. `notes[]`: `id, beatId, text, excerpt?, resolved`. `proposals[]`: `id, beatId, baseText, text, reason?, status (pending|accepted|rejected)`. `snapshots[]`, newest first: `id, name, createdAt, beats, drafts, notes`.
- A beat without `originalText` gets one when read (not written until the next save): its text in the draft named `Bản gốc`; else from the last snapshot in the list that has the beat: its `originalText`, its text in that snapshot's `Bản gốc`, its text; else its own text.

## Changes

A change runs in one immediate transaction, adds 1 to `revision` and sets `updatedAt`. With a `revision` that is not the current one: 409 `Kịch bản vừa thay đổi. Tải lại trước khi lưu.`

| Change | Does | Errors |
| --- | --- | --- |
| create `title, text` | Splits on blank lines, trims each part; every beat gets `originalText` and the `Bản gốc` draft as `sourceId` | |
| `add text, highlights?` | Beat at the end | 400 `Phần tô màu không khớp với nội dung đoạn.` when marks overlap, are empty or pass the end |
| `edit beatId, text, highlights?` | Given marks replace the old ones, `[]` removes them; without marks the old ones follow unchanged words. New text sets `editedBy: human`. Same text and no marks: nothing is written | as above |
| `highlight beatId, start, end, color` | Paints over what it covers, joins neighbours of one colour | 400 `Phần tô màu không nằm trong nội dung đoạn.` past the end, empty or blank |
| `clearHighlights beatId` | Nothing is written when there are none | |
| `draft name, segments [{beatId, text}]` | | 409 `Tên bản nháp này đã được dùng.`; 400 `Mỗi đoạn chỉ nhận một phương án trong cùng bản nháp.` |
| `use beatId, draftId` | Draft text into the beat, marks follow, `sourceId` set, `editedBy` removed | 404 `Bản nháp chưa có phương án cho đoạn này.` |
| `note beatId, text, excerpt?` | | 409 `Phần bôi đen đã thay đổi. Chọn lại trước khi ghi chú.` |
| `resolve noteId`, `snapshot name` | | |
| `propose beatId, baseText, text, reason?` | Waits for review | 409 `Đoạn đã thay đổi. Đọc lại trước khi đề xuất.` |
| `review proposalId, accept` | Accepting writes the text and `editedBy: agent` | 409 `Đề xuất đã được duyệt.`, `Đoạn đã thay đổi kể từ lúc AI đề xuất.` |
| `remove target {kind, id}` | `beat` (also its segments, notes and proposals), `draft` (also `sourceId` naming it), `note`, `proposal`, `snapshot`, or `{kind: variant, beatId, draftId}`. Snapshots keep everything | 404 `Không tìm thấy phương án.` |
| restore `snapshotId` | A new script `title · snapshot name` with its beats, drafts and notes; revision 0 | 404 `Không tìm thấy mốc.` |

404 otherwise: `Không tìm thấy kịch bản.`, `đoạn`, `bản nháp`, `ghi chú`, `đề xuất`.

Input: names 1-120 and texts 1-100 000 UTF-16 units after trimming; `excerpt` up to 100 000, not trimmed; ids are UUIDs; at least one segment; unknown fields are dropped. Marks follow an edit by a word diff (jsdiff `diffWordsWithSpace`): a mark keeps the parts whose words stay. An edit too large to compare loses its marks.

## Server

`bun run script-desk` prints `Script Desk · http://127.0.0.1:4360/` and answers on 127.0.0.1 only. `SCRIPT_DESK_PORT` sets the port. `SCRIPT_DESK_TAILNET_ORIGIN` must be `https://<name>.ts.net` without a path, else `SCRIPT_DESK_TAILNET_ORIGIN must be an HTTPS Tailscale origin.` Ctrl-C ends it with exit 0.

- Every request: host `127.0.0.1`, `localhost` or `[::1]` with no `Origin`, its own, or the tailnet one; or the tailnet host with no `Origin` or its own. Else 403 `Forbidden`.
- `GET /`, `GET /assets/<file>`; 404 empty; other methods outside `/api/` 405 empty.

| Request | Body | Answer |
| --- | --- | --- |
| `GET /api/scripts` | | `[{id, title, updatedAt}]` |
| `GET /api/scripts/<id>` | | script |
| `POST /api/scripts` | `{title, text}` | 201 script |
| `POST /api/scripts/<id>/change` | `{revision, change: {type, ..}}` | script |
| `POST /api/scripts/<id>/restore` | `{snapshotId}` | 201 script |
| `POST /api/scripts/<id>/delete` | `{revision}` | the scripts left |

Errors are `{"error": text}`: those above; 415 `Cần gửi JSON.` when `Content-Type` is not `application/json`; 400 `Nội dung trống, quá dài hoặc sai định dạng.`; 404 `Không tìm thấy đường dẫn.`; 500 `Không lưu được dữ liệu.` (details on stderr). A body is at most 2 MiB (413).

`start-hidden [origin]` starts the server without a window, output appended to `.data/server.log`.

## Command line

`list`, `read <id>`, `draft <id> <json|->`, `propose <id> <json|->` print JSON with two spaces; `export <id>` prints the beats with a blank line between. `--help` prints the help. Errors go to stderr with exit 1: `Missing script ID. See --help.`, `Provide a JSON file or - for stdin.`, `Unknown command. See --help.`, or the store's message.

## Page

Three columns: library 228 px, editor, details 300-360 px. At 1180 px or less narrower; at 840 px or less one column, with the library in a popover (`Đổi kịch bản · <title>` / `Chọn kịch bản`); at 540 px or less icon buttons. Flexoki dark.

**State.** One operation at a time: while one runs, buttons are disabled and a second start is ignored, also in the same event turn. Its message shows in `role=status`, its error in a `role=alert`: in the open dialog, else in the open beat form, else as a banner. The open script's id is kept in `localStorage["script-desk.active"]`. An answer with an older revision than the shown one is dropped. Opening a script selects its first beat and scrolls to the top.

**Library.** `Kịch bản mới`; one button per script (`aria-current=page` on the open one); `Dùng với AI`. Locked while busy or while a beat form has unsaved changes.

**Top bar.** Title; `Tải lại dữ liệu`; `Sao chép lời đọc`; `Lưu mốc`; `Xóa kịch bản`; `Ẩn/Hiện chi tiết kịch bản` (`aria-expanded`). Reload says `Đã tải lại`; when the open script is gone it opens the first one, or with unsaved changes fails with `Kịch bản đã bị xóa. Sao chép phần đang sửa, hủy rồi tải lại.`

**Editor.** `<n> đoạn · <n> từ`; `So bản nháp`; `Thêm bản nháp`. Per beat: `Đoạn n` selects it; the source draft; `AI chỉnh` / `Đã sửa`; `Xóa hết màu của đoạn n` when it has marks; `Sửa đoạn n`; `Sao chép đoạn n`; `Xóa đoạn n`. Then `Thêm đoạn`. Without a script: `Đang tải kịch bản`, or `Bắt đầu một kịch bản` with `Tạo kịch bản đầu tiên`.

- Click on a beat's text selects the beat. Selecting text in it (pointer, or Shift+arrows) opens the palette: `Đã duyệt`, `Phân vân`, `Chưa đạt / chưa kiểm`, `Ghi chú phần bôi đen`. The first three paint, the last opens the notes with that excerpt. Used from the keyboard, focus returns to the text.
- The palette stands 8 px above the first line of the selection, below when there is no room. A press outside, Escape, a scroll or a resize closes it.
- `Sửa` turns the text into a field with the caret at the end. Enter saves, Shift+Enter breaks the line, Escape closes the palette first and then cancels. On a touch device Enter breaks the line. Keys of an input method are left alone. Selecting (pointer, Shift+keys, Ctrl+A) opens the palette with the three colours and `Viết hoa`. Marks show under the text while typing and move with it. Buttons: `Hủy`, `Lưu nội dung` / `Lưu đoạn mới` (off when blank). After saving or cancelling, focus returns to the button that opened the form.
- With unsaved changes no other form opens, and neither the beat nor the script can be deleted: `Lưu hoặc hủy đoạn đang sửa trước khi xóa.` Restoring says `Lưu hoặc hủy đoạn đang sửa trước khi mở bản mới.`
- Saving a beat that changed meanwhile fails: `Nội dung đoạn đã thay đổi. Sao chép phần đang sửa trước khi hủy.` The form of a beat that is gone moves to the end as `Đoạn đã xóa`, still copyable, without saving: `Đoạn này đã bị xóa. Sao chép phần đang sửa rồi hủy.`
- Notes not yet sent for a beat or script that is gone show below the beats with `Sao chép ghi chú chưa gửi` and `Bỏ ghi chú`.

**Details.** The selected beat's original with `Sao chép bản gốc` and, when it differs, `Dùng bản gốc`. Tabs (arrow keys, Home, End; moving activates):

- `Phương án`: the beat's text in each draft; `Đang dùng` or `Dùng đoạn này`; copy; delete.
- `Ghi chú · <pending proposals>`: the excerpt with `Bỏ trích đoạn`; `Ghi chú cho AI` with `Lưu ghi chú` (kept per beat until sent); notes with `Đánh dấu đã xử lý`; proposals with `Dùng đề xuất` (off with `Đoạn đã thay đổi` when the beat changed) and `Bỏ qua`; reviewed ones folded under `Đề xuất đã duyệt · n`.
- `Mốc đã lưu`: snapshots with their date (`vi`, short); pressing one shows its beats and `Mở thành bản mới`.

**Dialogs.** `Kịch bản mới`, `Thêm bản nháp` (one field per beat, blank ones left out), `Lưu mốc`, `So bản nháp` (a table of drafts by beats with sticky first row and column), `Dùng với AI`, `Xóa …?`. Focus moves in and stays in, Escape, a press outside and `Đóng cửa sổ` close it unless an operation runs, and focus returns. Deleting from the table goes back to the table. A delete dialog whose script changed fails with `Kịch bản vừa thay đổi. Hủy rồi mở lại mục cần xóa.` Messages after a change: `Đã lưu`, `Đã xóa`, `Đã xóa kịch bản`, `Đã tạo kịch bản`, `Đã tạo bản từ mốc`; after copying `Đã sao chép …`.

**Browser agents.** With `document.modelContext` the page registers `read_active_script`, `propose_script_edit {beatId, baseText, text, reason?}`, and three for its own controls: `snapshot`, `query`, `act`. `act` refuses buttons with `data-agent-confirm`: those change the script, so a person presses them.
