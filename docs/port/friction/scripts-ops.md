# Friction: scripts-ops

Problems met while moving `new-film`, the review commands, setup, the vault's archives and the source checks to Blood. Numbered as in `blood-core.md`.

## 1. A package that becomes a direct dependency breaks the lockfile

`html` was in `package.lock` as a dependency of a dependency. Naming it in a `package.blood` too stops every build with `package.lock: 'html' exceeds its package.blood edge: the ref pin (expected refs/tags/v0.0.23 …)`. Commit and hash are the same; only the line `ref: "refs/tags/v0.0.23"` is missing from the entry. The message does not say that `blood pkg lock` or that one line mends it.
