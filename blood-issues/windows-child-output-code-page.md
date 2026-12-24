# [std] Windows: `Process.run_status` turns the `é` in `cmd` output into `�`, and the docs do not say that output is read as UTF-8

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** still decoded with `decode_utf8_lossy` (`std/sys/win_process/run.blood:517-518`), and the docs of `Output` do not mention it (`std/sys.blood:400-405`), at `6ac2b7e6` (read, not run)
- **Existing issues checked:** #3470 (writing to a code page 437 console), #2293 (non-UTF-8 environment values changed without notice, on macOS), #2297 (a child handle with exact bytes); searches: `code page`, `U\+FFFD`, `lossy`, `run_bytes`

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

pub fn main() needs { std.sys.Stdio, std.sys.Process } fails { std.sys.IoError } {
    let echo = std.sys.Command { args: ["/c", "echo", "café"], ..std.sys.command("cmd") }
    let text = std.sys.Process.run_status(echo)?
    std.sys.Stdio.write_out("run_status: ${text.stdout.trim()}\n")?
    let bytes = std.sys.run_bytes(echo, 100)?
    std.sys.Stdio.write_out("run_bytes: ${bytes.stdout}\n")?
}
```

**Command**

```sh
chcp.com 437
blood run
```

**Expected vs actual**

- Expected: the docs of `Output.stdout` say that bytes which are not UTF-8 become `�`, and point to `std.sys.run_bytes` for the exact bytes. A way to see that something was lost would be better still.
- Actual: the letter is lost and nothing reports it. `130` is `é` in code page 437, the usual one on a US English Windows.

```text
$ chcp.com 437
Active code page: 437
[exit 0]
$ blood run
run_status: caf�
run_bytes: [99, 97, 102, 130, 13, 10]
[exit 0]
```

**Why it matters**
`cmd` and some other Windows programs write to a pipe in the console's old code page. A file name read this way is silently wrong, and opening it later fails.

**Workaround**
`std.sys.run_bytes`, and decode the bytes yourself.

**Kind**

- `std/` or `pkg/` bug

**Related**
#3470, #2293, #2297

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
