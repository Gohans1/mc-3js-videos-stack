# Films in Blood Studio: how Live Studio Lite is rebuilt

Requirements: charter, "Live Studio Lite becomes a part of Blood Studio". This page is the plan and the record; it goes away with `docs/port`.

## Parts

| Part | Where | What |
| --- | --- | --- |
| Rules of a note | `blood/lib/notes` | note format, states, changes, review, feedback, thread, numbers, filters and order. Pure, no I/O. The full Live Studio and the `notes` commands keep their TypeScript; both read and write the same `notes/notes.jsonl` |
| Marks and shapes | `blood/lib/ink` | pen, arrow, box, path: gesture, which shape a stroke is, simplifying, fading, where labels go. It answers with a list of lines, circles and words to draw |
| Films on disk | `packages/blood-studio/films` | finds films, reads name, ratio, length and shots, lists videos, writes notes under the same lock as Live Studio, stores pictures, prepares the light preview |
| Routes | `packages/blood-studio/server/film_routes.blood` | `/api/films`, `/api/folders`, `/api/films/{film}/…`; `film` is an id from the server's list, never a path |
| Room | `packages/blood-studio/room` | everything a film's page decides, without a screen: playback, the note being written, drafts, what waits to be sent, undo. Orders go out (`order.blood`), news comes in |
| View | `packages/blood-studio/app` (`film_*`, `note_*`, `composer`) | list of films, video bar, notes, scrub bar, dialogs, shortcuts |
| Hosts | `web/room.js`; `desktop/rooms.blood`, `desktop/native/field.c` | carry out the orders: requests, drafts, the place for words, pictures |
| Stage | `web/video-stage.js` | the only borrowed part: a `<video>` and pictures of its frames. Blood UI has no video. The native window shows the same file through `web/stage.html` |
| Command | `blood/cmd/studio_lite` | `bun run studio:lite`: starts, finds and stops the one Blood Studio, and says where the film opens |

## The border to the stage

To the stage: `Load`, `Unload`, `Play`, `Pause`, `Seek`, `Rate`, `Volume`, `Capture`. From the stage: `Shows`, `Time`, `Waiting`, `Failed`, `Captured`. The shapes are in `room/order.blood`.
The stage decides nothing: gestures, what is hit, what fades and retrying after an error are Blood, so the native window and the web page use the same code and Blood can replace the stage alone.

## What is never lost

- Words are kept on the device at every change, in a file or in the browser's store, and come back after a crash.
- A note goes to the server with an id of its own, so sending it twice writes it once. It stays on the device until the server says it is written. A film whose disk is away waits and holds up no other film.
- The server writes a new file and swaps it in, under the lock Live Studio uses. A notes file that cannot be read is an error, never "no notes". A line that cannot be read is kept in `renders/notes_backup`.
- While the server is away nothing can be written, and the page says so.
- Two people who change the words of one note: the later one shows, the earlier one stays in the history of the note.

## Order

1. `notes` and `ink` with the cases of Lite's own tests.
2. `films` and the routes, compared answer by answer with Lite on a copy of a film.
3. The room on the web, then the phone, then the native window.
4. `alive` for notes: blocked writing, unsent notes, both versions on a clash.
5. `bun run studio:lite` opens Blood Studio on the film; `--status`, `--stop`, `--lan`, Tailscale.
6. Speed against Lite: opening a film, first frame, a note saved; then Lite's page, API and preview are deleted. What the full Live Studio imports from them stays.
