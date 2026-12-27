# Friction: scripts-find

Problems met while moving `find`, `asset`, `at`, OpenFilm and semantic search to Blood. Numbered as in `blood-core.md`.

## 1. `bsqlite` cannot share a WAL database on Windows

Read in `pkg/bsqlite/README.md`, not tried yet: a WAL writer holds an exclusive lock on the main file until it closes, and a live `-shm` of another program is refused. `VACUUM INTO` is not supported.

The original's index, quota ledger and catalog all use `PRAGMA journal_mode=WAL`, so that `find` can read while an index run writes, and `backup` is `VACUUM INTO`.

Issue (27 December 2026): anomalyco/blood#1423, open.

## 2. Blood's TLS says it is not for production

`pkg/http/tls/README.md`: "early pre-alpha and unaudited. Do not use it in production". `fetch:openfilm` therefore keeps the original's `curl.exe`, with the same limits and retries.

## 3. A second open of a locked SQLite file waits forever under a fixed clock

`bsqlite` waits for the lock with the clock of the caller. In a test with `std.sys.Clock.Fixed` the timeout never passes, so a database that was not closed shows up as a test that hangs for its full 30 s, without a word about a lock. Work around: close each handle with `defer` in a `{ }` block before the file is opened again.

## 4. A full disk looks like a compiler fault

With `C:` full, `blood build` ended with `rejected emit: cc exit 1: unable to open output file`. The reason, `no space on device`, is the last words of a 300 character line. A store that is a junction to another drive is refused (`pass the target store path with --db DIR`), and `mc blood` has no way to pass `--db`.

Issue (27 December 2026): none. #1866 fixed the same for `blood check`; the message of the C compiler was not reproduced.

## 5. Large lists of records are costly to filter

Blood has no shared pointer, so `[x.clone() for x in xs if ..]` copies every string and the whole JSON tree of an entry. Nine thousand entries took 20 ms a pass and `find` made nine passes: it was slower than the original with a full vault. Work around: `retain` in place, move with `std.mem.take`, and work out what only a message needs when it is written. Search time fell from 450 to 200 ms.

## 6. A new .Blood dep leaves mc.cmd stuck before pkg lock

After adding `bsqlite` (a `.Blood` dep) to the packages, `mc.cmd` runs `blood pkg fetch` before anything else and fails on the old `package.lock` (`bsqlite exceeds its package.blood edge: the dep has no locked entry`), so `mc blood pkg lock` cannot run either. Work around: run `blood pkg lock` from the toolchain directly once; it adds `bsqlite`, `regex` and `zip`.
