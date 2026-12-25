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

## 4. No program without a console window

- `ffi: Ffi { windows: Link { ld_flags: ["-Wl,/SUBSYSTEM:WINDOWS"] } }` is refused: `'-Wl,/SUBSYSTEM:WINDOWS' is not allowed in 'ld_flags'`. The compiler source after 0.0.22 allows exactly this flag and picks `mainCRTStartup` itself.
- `std.sys` has no way to start a console program hidden either.
- Did instead: `start-hidden.vbs` stays and starts `dist/bin/script_desk.exe`, until the port moves to a compiler with the flag.
