# [compiler] A test that fails with an error names only the error type, not its value

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** still there in `compiler/llvm/llvm_rt_prelude.blood:57` (`CHK_PROP_ERR_FMT`) and `compiler/llvm/llvm_unit_entry.blood:560,562` at `6ac2b7e6` (read, not run)
- **Existing issues checked:** #2192 (the name was "unknown"; a comment there says 0.0.22 prints the name. It also suggests `Show`, which is the part left), #1921 (the VM prints only `assertion_failed`), #2652 (`main` prints fields where `Show` exists); searches: `returned error`, `propagated by`, `tag 1`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

`package.blood`:

```blood
Package { name: "repro", version: "0.1.0", entry: "repro.main" }
```

`main.blood`:

```blood
namespace repro

pub enum Bad { Empty, Odd(u64) }

pub fn half(n: u64) -> u64 fails { Bad } {
    if n == 0 { fail Bad.Empty }
    if n % 2 == 1 { fail Bad.Odd(n) }
    n / 2
}

pub fn main() fails { Bad } {
    let _ = half(7)?
}

test "zero" { let _ = half(0)? }

test "seven" { let _ = half(7)? }
```

**Command**

```sh
blood run
blood test
```

**Expected vs actual**

- Expected: `blood test` shows the value, as `blood run` does: `Empty` for one test and `Odd` with 7 for the other.
- Actual: both tests say `returned error repro.Bad (tag 1)`, without the variant or the 7.

```text
$ blood run
blood failure: Odd { 0: 7 }
[exit 1]
$ blood test
query-v2 test scope=workspace
repro.seven (depth 0, Direct) native
  fail cases=1: blood failure: test repro.seven returned error repro.Bad (tag 1), propagated by '?' or 'fail'

  rerun: blood test repro.seven --engine native
repro.zero (depth 0, Direct) native
  fail cases=1: blood failure: test repro.zero returned error repro.Bad (tag 1), propagated by '?' or 'fail'

  rerun: blood test repro.zero --engine native
listed=0 picked=2 executed=2 passed=0 failed=2 skipped=0 refused=0
[exit 1]
```

**Why it matters**
The reason a test failed is often in the value. In `audio.Error { detail: str }`, for example, the sentence that explains the problem is in `detail`, and the test prints only `audio.Error (tag 1)`.

**Workaround**
Run the same code from `main`, or catch the error in the test and print it.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#2192: its missing type name is fixed in 0.0.22, and this is about the value. Also #1921 and #2652.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
