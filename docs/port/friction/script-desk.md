# Blood friction: script-desk

Blood 0.0.22, Windows 11. Newest last.

## 1. `diff.jsdiff_runs` cannot be called from another package

- It takes a `Lines`, which has no public constructor.
- Did instead: the word search is written again in `packages/script-desk/blood/script_text/words.blood`, with jsdiff's choices between equal edits.
- Expected: a public way to make `Lines` from a list of texts.

## 2. `bsqlite` cannot share a file with another program on Windows

- Its WAL mode takes an exclusive lock there, so the server and the command line, or a JavaScript program, cannot open one file at once. The scripts are in such a file.
- Did instead: `blood/lib/sqlite`, about 130 lines over the `winsqlite3.dll` every Windows 10 and 11 has.

## 3. `std.text.upper` maps one character to one

- `straße` becomes `STRAßE`; JavaScript answers `STRASSE`.
- Did instead: `js.text.upper` with the 102 characters that become several.
