# [std] Windows: `Process.run_status` turns the `é` in `cmd` output into `�`, and the docs do not say that output is read as UTF-8

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still decoded with `decode_utf8_lossy` (`std/sys/process/capture.blood:169-170`), and the docs of `Output` do not mention it (`std/sys.blood:400-416`), at `efa5782b` (read, not run)
- **Existing issues checked:** #3470 (writing to a code page 437 console), #2293 (non-UTF-8 environment values), #2297 (`spawn_io` and exact bytes); searches: `code page`, `U\+FFFD`, `lossy`, `run_bytes`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7; code page 437

**Minimal reproduction**

```blood
namespace repro

pub fn main() needs { std.sys.Stdio, std.sys.Process } fails { std.sys.IoError } {
    let echo = std.sys.Command { args: ["/c", "echo", "café"], ..std.sys.command("cmd") }
    let out = std.sys.Process.run_status(echo)?
    std.sys.Stdio.write_out("captured: ${out.stdout.trim()}\n")?
    std.sys.Stdio.write_out("equal: ${out.stdout.trim() == "café"}\n")?
}
```

**Command**

```sh
blood run
```

**Expected vs actual**

- Expected: the docs of `Output.stdout` say that bytes which are not UTF-8 become `�`, and point to `std.sys.run_bytes` for the exact bytes. A way to see that something was lost would be better still.
- Actual: the letter is lost and nothing reports it.

```text
$ blood run
captured: caf�
equal: false
[exit 0]
```

`cmd` wrote the bytes `63 61 66 82 0d 0a`. `82` is `é` in code page 437, the one in use here.

**Why it matters**
`cmd` and some other Windows programs write to a pipe in the system's old code page. A file name read this way is silently wrong, and opening it later fails.

**Workaround**
`std.sys.run_bytes` returns the bytes 99, 97, 102, 130, 13, 10, which you can decode yourself.

**Kind**

- `std/` or `pkg/` bug

**Related**
#3470, #2293, #2297

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
