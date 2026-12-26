# [cli] `blood test A B` is green when `A` picked no test, and does not say so

- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** still there at `v0.0.23` and `410cc3c1` (read, not run; line numbers of the latter): "no matching tests" is added only when the whole plan has no pick, no refusal and no skipped test (`compiler/drive/test_plan_k2.blood:629-631`). For files this is partly deliberate: `compiler/drive/test_run/plan_tests.blood:242-248` asserts that a test file with only helpers is not refused beside another suite, and `:70-75` that an unknown name is
- **Existing issues checked:** #5238 (open; a package name loses to a function name) and its open PR #5335 (fixes which one wins; it does not report a name that picked nothing), #1627 (fixed; namespaces with `--seed`); searches: `no matching tests`, `unknown test target`, `picked=0`, `test target`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Problem**
A name that no test reaches is refused with `no matching tests` when it is alone on the line. Beside a name that has tests, it is dropped without a word and the run is green.

`package.blood`:

```blood
Package { name: "repro", version: "0.1.0" }
```

`repro.blood`:

```blood
namespace repro

pub fn twice(n: u64) -> u64 { n * 2 }
pub fn lonely(n: u64) -> u64 { n + 1 }
```

`repro_tests.blood`:

```blood
namespace repro

test "doubles" { assert twice(2) == 4 }
```

**Command**

```sh
blood test repro.lonely
blood test repro.lonely repro.twice
```

```text
$ blood test repro.lonely
query-v2 test scope=reaching
refused : no matching tests
listed=0 picked=0 executed=0 passed=0 failed=0 skipped=0 refused=1
[exit 2]
$ blood test repro.lonely repro.twice
ok listed=0 picked=1 executed=1 passed=1 failed=0 skipped=0 refused=0
[exit 0]
```

I met this through #5238, with 0.0.22. One package name was refused on its own, and beside a second one the run ended with `ok listed=0 picked=7 executed=7 passed=7 failed=0 skipped=0 refused=0`. The first package alone has nine tests, so some of them had not run, and nothing said so.

**Proposed behavior**
One line for each name that picked no test, such as `repro.lonely: no matching tests`. A misspelled name is already refused beside names that work. This need not be a refusal: a list of changed files may well hold one without tests, and `plan_tests.blood` asserts that a test file with only helpers is accepted beside another suite.

**Alternatives**
Run each name on its own, or compare the number of tests by hand.

**Related**
#5238, #5335

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
