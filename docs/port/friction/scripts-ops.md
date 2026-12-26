# Friction: scripts-ops

Problems met while moving `new-film`, the review commands, setup, the vault's archives and the source checks to Blood. Numbered as in `blood-core.md`.

## 1. A package that becomes a direct dependency breaks the lockfile

`html` was in `package.lock` as a dependency of a dependency. Naming it in a `package.blood` too stops every build with `package.lock: 'html' exceeds its package.blood edge: the ref pin (expected refs/tags/v0.0.23 …)`. Commit and hash are the same; only the line `ref: "refs/tags/v0.0.23"` is missing from the entry. The message does not say that `blood pkg lock` or that one line mends it.

## 2. A lockfile that lost rows cannot be mended from a fresh checkout

Merging 0.0.23 into `t3/scripts-find` dropped the `bsqlite` and `regex` rows of `package.lock`. `mc.cmd` fetches packages before it builds `mc`, and `blood pkg fetch` refuses such a lock, so `mc blood pkg lock`, the cure, cannot be reached without a `mc.exe` from another checkout. `scripts-assets` stood before the same wall. This is ours to mend in `mc.cmd`, not a fault of Blood.
