# The same message when a single file has no `main`

- **Posted:** https://github.com/anomalyco/blood/issues/2412#issuecomment-8094157244, 26 December 2026 20:27
- **Comment:** `comment-on: #2412`
- **Template:** none (a comment)
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** still there in `compiler/drive/qv2/artifacts.blood:419`; `compiler/drive/query_v2_tests.blood:6108` asserts "expected exactly one build entry", at `f5d52e8a` (read, not run)
- **Existing issues checked:** #2412 (the message for a manifest entry that matches nothing), #4509 (another hint for a package without `entry:`); searches: `expected exactly one build entry`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

The same message appears without any manifest, when a single file has no `main`. Still in 0.0.22.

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
