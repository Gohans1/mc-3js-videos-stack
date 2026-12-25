# The value of the error is still missing in 0.0.22

- **Comment:** `comment-on: #2192`
- **Template:** none (a comment)
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** still there in `compiler/llvm/llvm_rt_prelude.blood:57` (`CHK_PROP_ERR_FMT` has a place for the type name and the tag only), printed by `compiler/llvm/llvm_unit_entry.blood:560,562`, at `f5d52e8a` (read, not run)
- **Existing issues checked:** #2192 (open; it asks for the type's name "or renders it through `Show`". A comment there shows that 0.0.22 prints the name, so the value is the part left, and a new issue would repeat it), #1921 (the VM prints only `assertion_failed`), #2652 (`main` prints fields where `Show` exists); searches: `returned error`, `propagated by`, `tag 1`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

As the comment above says, 0.0.22 names the error type. The value is still missing, so two different failures of one enum look the same. `blood run` does print it, without a `std.Show` on the type:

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

A test could print the same line as `main`: `Empty` for one, and `Odd { 0: 7 }` for the other. It matters for errors that carry their reason, such as `audio.Error { detail: str }`, where the sentence is in `detail`.

To see the value today, run the same code from `main`, or add `@derive(std.Show)` to the type, then catch the error in the test and print it.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
