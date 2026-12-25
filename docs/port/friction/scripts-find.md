# Friction: scripts-find

Problems met while moving `find`, `asset`, `at`, OpenFilm and semantic search to Blood. Numbered as in `blood-core.md`.

## 1. `bsqlite` cannot share a WAL database on Windows

Read in `pkg/bsqlite/README.md`, not tried yet: a WAL writer holds an exclusive lock on the main file until it closes, and a live `-shm` of another program is refused. `VACUUM INTO` is not supported.

The original's index, quota ledger and catalog all use `PRAGMA journal_mode=WAL`, so that `find` can read while an index run writes, and `backup` is `VACUUM INTO`.

## 2. Blood's TLS says it is not for production

`pkg/http/tls/README.md`: "early pre-alpha and unaudited. Do not use it in production". `fetch:openfilm` therefore keeps the original's `curl.exe`, with the same limits and retries.
