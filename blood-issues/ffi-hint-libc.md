# [compiler] The `ffi` hint for `std.os.Libc` asks for a list of symbols, but `ffi: Ffi {}` is enough

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** still there in `compiler/ir/diag.blood:945,947` at `v0.0.23`, and at `:1002,1004` on `f97bd0e1`; two lines above, the text for `.Unsafe` already says `ffi: Ffi {}` (read, not run)
- **Existing issues checked:** #2927 (about `tui.run`; its last line notes in passing that the hint prints `.Some { value: .. }`), #2493 (fixed; it calls this message clear, and asks for `Ffi {}` in the docs of an example), #2923 (fixed, another part of the hint), #1612 and #2623 (quote the hint for other problems); searches: `does not declare capability`, `ffi: Ffi`, `symbols: \[`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

`pid.blood`:

```blood
namespace pid

pub fn main() needs { std.sys.Stdio, std.os.Libc } fails { std.sys.IoError } {
    std.sys.Stdio.write_out("hi\n")?
}
```

This is the smallest case. A real program can need `std.os.Libc` through a library, as with `tui.run` in #2927.

**Command**

```sh
blood run pid.blood
echo 'Package { name: "pid", version: "0.1.0", ffi: Ffi {} }' > package.blood
blood run pid.main
```

**Expected vs actual**

- Expected: when only `std.os.Libc` is needed, "declare `ffi: Ffi {}` in `package.blood`". `blood guide ffi` says the same.
- Actual: the hint asks for `.Some { value: Ffi { symbols: ["..."] } }`, and this program has no symbols to list. With the guide's form it runs.

```text
$ blood run pid.blood
[check] rejected service_wiring: cannot provide `std.os.Libc`: package does not declare capability `.Ffi` (pid.main) at pid.blood:4:5 (expr 0)
 --> pid.blood:4:5
  |
4 |     std.sys.Stdio.write_out("hi\n")?
  hint: declare `ffi: .Some { value: Ffi { symbols: ["..."] } }` in `package.blood`, listing its `extern service`, `@export` and `@c_fn` symbols (never `caps: [.Ffi]`), with `allow_ffi: true` on every `Dep` that leads to this package. Without `ffi`, only the body of `main` or a test can provide a C service or a layer that needs one, and it has to come from a package in `deps` with `allow_ffi: true`; a helper asks for the service with `needs { .. }`
error: 1 definition(s) refused
[exit 1]
$ echo 'Package { name: "pid", version: "0.1.0", ffi: Ffi {} }' > package.blood
[exit 0]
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
#2927, #2493, #2923

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
