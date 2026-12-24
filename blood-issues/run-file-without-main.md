# Comment for #2412: the same message when a single file has no `main`

- **Comment:** `comment-on: #2412`
- **Template:** none (a comment)
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still there in `compiler/drive/qv2/artifacts.blood:419` at `efa5782b` (read, not run)
- **Existing issues checked:** #2412 (same message, from a manifest entry that does not match; this is the case with no `package.blood`); searches: `expected exactly one build entry`, `no Blood workspace`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

`sum.blood`, alone in an empty folder:

```blood
namespace sum;

pub fn add(a: u64, b: u64) -> u64 { a + b }

test "adds" {
    assert add(1, 2) == 3
}
```

**Command**

```sh
blood run sum.blood
blood test sum.blood
```

**Expected vs actual**

- Expected: the first says that `sum.blood` has no `fn main`. The second runs the test, or says that `blood test` needs a `package.blood` and that `blood new` makes one.
- Actual: neither message says what to add.

```text
$ blood run sum.blood
error: expected exactly one build entry: sum.main
[exit 1]
$ blood test sum.blood
error: no Blood workspace or package found in ... (no workspace.blood or package.blood); pass --db DIR to read a stored branch
[exit 2]
```

**Why it matters**
Running one file is among the first things a new user tries. "Expected exactly one build entry: sum.main" reads as if there were too many, when `main` is missing. The second message suggests `--db DIR`, which does not help here.

**Workaround**
Add a `main` to run the file, or a `package.blood` to test it.

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
