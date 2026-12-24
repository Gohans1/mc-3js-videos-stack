# [compiler] The `ffi` hint for `std.os.Libc` asks for a list of symbols, but `ffi: Ffi {}` is enough

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still there in `compiler/ir/diag.blood:945,947`; line 943, for `.Unsafe`, already says `ffi: Ffi {}` at `efa5782b` (read, not run)
- **Existing issues checked:** #2493 (fixed, about an example that needed `Ffi {}`), #2923 (fixed, another part of this hint), #2927 (`tui.run` needing `ffi`); searches: `does not declare capability`, `ffi: Ffi`, `symbols: \[`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

`pid.blood`, alone in an empty folder:

```blood
namespace pid

pub fn main() needs { std.sys.Stdio, std.os.Libc } fails { std.sys.IoError } {
    std.sys.Stdio.write_out("hi\n")?
}
```

**Command**

```sh
blood run pid.blood
```

**Expected vs actual**

- Expected: "declare `ffi: Ffi {}` in `package.blood`" when only `std.os.Libc` is needed. `blood guide ffi` says that: "`std.os.Libc` alone: `Ffi {}`".
- Actual: the hint asks for `.Some { value: Ffi { symbols: ["..."] } }`, and this program has no symbols to list.

```text
$ blood run pid.blood
[check] rejected service_wiring: cannot provide `std.os.Libc`: package does not declare capability `.Ffi` (pid.main) at pid.blood:4:5 (expr 0)
 --> pid.blood:4:5
  |
4 |     std.sys.Stdio.write_out("hi\n")?
  hint: declare `ffi: .Some { value: Ffi { symbols: ["..."] } }` in `package.blood`, listing its `extern service`, `@export` and `@c_fn` symbols (never `caps: [.Ffi]`), with `allow_ffi: true` on every `Dep` that leads to this package. Without `ffi`, only the body of `main` or a test can provide a C service or a layer that needs one, and it has to come from a package in `deps` with `allow_ffi: true`; a helper asks for the service with `needs { .. }`
error: 1 definition(s) refused
[exit 1]
```

With the guide's form it works:

```text
$ cat package.blood
Package { name: "pid", version: "0.1.0", ffi: Ffi {} }
$ blood run pid.main
hi
[exit 0]
```

**Why it matters**
The hint sends the reader looking for symbol names that do not exist. It also uses the long `.Some { value: … }` form, where plain `Ffi { … }` is accepted. For a single file it could add that a `package.blood` is needed, because there is none to edit.

**Workaround**
`ffi: Ffi {}`.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#2493, #2923, #2927

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
