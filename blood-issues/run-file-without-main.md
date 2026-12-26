# The same message when a single file has no `main`

- **Comment:** `comment-on: #2412`
- **Template:** none (a comment)
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** still there in `compiler/drive/qv2/artifacts.blood:445` at `v0.0.23` and `:464` on `f97bd0e1`; `compiler/drive/query_v2_tests.blood:6191` (`:6236` on `f97bd0e1`) asserts "expected exactly one build entry" (read, not run)
- **Existing issues checked:** #2412 (the message for a manifest entry that matches nothing), #4509 (another hint for a package without `entry:`), #6986 (open; `./path.blood` and absolute paths give the same message); searches: `expected exactly one build entry`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

The same message appears without any manifest, when a single file has no `main`. Still in 0.0.23.

`sum.blood`:

```blood
namespace sum

pub fn add(a: u64, b: u64) -> u64 { a + b }
```

**Command**

```sh
blood run sum.blood
```

```text
$ blood run sum.blood
error: expected exactly one build entry: sum.main
[exit 1]
```

The zero-match text suggested above would fix this case too, if it also fits a file: for example "`sum.blood` has no `fn main`". "Exactly one" reads as if there were too many.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
