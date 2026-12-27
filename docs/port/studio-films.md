# Films in Blood Studio: how Live Studio Lite is rebuilt

Requirements: charter, "Live Studio Lite becomes a part of Blood Studio". This page is the plan and the record; it goes away with `docs/port`.

## Parts

| Part | Where | What |
| --- | --- | --- |
| Rules of a note | `blood/lib/notes` | note format, states, changes, review, feedback, thread, numbers, filters and order. Pure, no I/O. The full Live Studio and the `notes` commands keep their TypeScript; both read and write the same `notes.json` |
| Marks and shapes | `blood/lib/ink` | pen, arrow, box, path: gesture, which shape a stroke is, simplifying, fading, where labels go. It answers with a list of lines, circles and words to draw |
| Films on disk | `packages/blood-studio/films` | finds films, reads name, ratio, length and shots, lists videos, writes notes under the same lock as Live Studio, stores pictures, prepares the light preview |
| Routes | `packages/blood-studio/server` | `/api/films`, `/api/films/{film}/…`; `film` is an id from the server's list, never a path |
| Room | `packages/blood-studio/app` (`films_*.blood`) | list of films, video bar, notes, composer, scrub bar, dialogs, shortcuts, unsent notes |
| Stage | `packages/blood-studio/viewer/src/stage.ts` | the only borrowed part: a `<video>`, a canvas that draws the list it is given, and pictures of a frame. Blood UI has no video |

## The border to the stage

To the stage: `load {src, at}`, `play`, `pause`, `seek`, `rate`, `volume`, `draw {items}`, `capture {times, pin, items}`, `clear`.
From the stage: `meta {width, height, duration}`, `time {t, playing}`, `waiting`, `failed {code}`, `pointer {phase, id, button, kind, x, y}`, `captured {pictures}`, `key`.
The stage decides nothing. Everything Lite decides in the page (playback clock, gestures, what is hit, what fades, retry after an error) is Blood, so the native window and the web page use the same code and Blood can replace the stage alone.

## Order

1. `notes` and `ink` with the cases of Lite's own tests.
2. `films` and the routes, compared answer by answer with Lite on a copy of a film.
3. The room on the web, then the phone, then the native window.
4. `alive` for notes: blocked writing, unsent notes, both versions on a clash.
5. `bun run studio:lite` opens Blood Studio on the film; `--status`, `--stop`, `--lan`, Tailscale.
6. Speed against Lite: opening a film, first frame, a note saved; then Lite's page, API and preview are deleted. What the full Live Studio imports from them stays.
