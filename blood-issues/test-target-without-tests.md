# [cli] `blood test A B` is green when `A` picked no test, and does not say so

- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** not run yet. Met with 0.0.22 through #5238, where one of two package names picked nothing; the case below is new
- **On dev:** still there at `v0.0.23` and `f028655c` (read, not run): "no matching tests" is added only when the whole plan has no pick, no refusal and no skipped test (`compiler/drive/test_plan_k2.blood:612-614`). For files this is partly deliberate: `compiler/drive/test_run/plan_tests.blood:242-251` asserts that a test file with only helpers is not refused beside another suite, and `:70-75` that an unknown name is
- **Existing issues checked:** #5238 (open; a package name loses to a function name) and its open PR #5335 (fixes which one wins; it does not report a name that picked nothing), #1627 (fixed; namespaces with `--seed`); searches: `no matching tests`, `unknown test target`, `picked=0`, `test target`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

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
(not run yet)
$ blood test repro.lonely repro.twice
(not run yet)
```

I met this through #5238. `blood test args` was refused, and `blood test args film` ended with `ok listed=0 picked=7 executed=7 passed=7 failed=0 skipped=0 refused=0`. `args` alone has nine tests, so some of them had not run, and nothing said so.

**Proposed behavior**
One line for each name that picked no test, such as `repro.lonely: no matching tests`. A misspelled name is already refused beside names that work. This need not be a refusal: a list of changed files may well hold one without tests, and `plan_tests.blood` asserts that a test file with only helpers is accepted beside another suite.

**Alternatives**
Run each name on its own, or compare the number of tests by hand.

**Related**
#5238, #5335

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
