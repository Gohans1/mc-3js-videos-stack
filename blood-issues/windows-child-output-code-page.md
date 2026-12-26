# [docs] `std.sys.Output` does not say that a child's output is read as UTF-8; on Windows, `é` from `cmd` becomes `�`

- **Labels:** documentation
- **Template:** none (documentation)
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** at `v0.0.23` and `f97bd0e1` (read, not run; line numbers of the first) the output is decoded with `decode_utf8_lossy` (`std/sys/win_process/run.blood:517-518`), the docs of `Output` do not mention it (`std/sys.blood:400-405`), and a child whose streams are all captured starts with `CREATE_NO_WINDOW` (`std/sys/win_process/spawn.blood:111-141`)
- **Existing issues checked:** #3470 (fixed; writing to a code page 437 console), #2293 (non-UTF-8 environment values changed without notice, on macOS), #2297 (a child handle with exact bytes), #2755 (child processes that outlive `blood`; it notes that such a child has a console of its own); searches: `code page`, `U\+FFFD`, `lossy`, `run_bytes`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

On a Windows whose system (OEM) code page is 437:

`package.blood`:

```blood
Package { name: "repro", version: "0.1.0", entry: "repro.main" }
```

`main.blood`:

```blood
namespace repro

fn cmd(args: Vec<str>) -> std.sys.Command {
    std.sys.Command { args: args.clone(), ..std.sys.command("cmd") }
}

pub fn main() needs { std.sys.Stdio, std.sys.Process } fails { std.sys.IoError } {
    let echo = cmd(["/c", "echo", "café"])
    std.sys.Stdio.write_out("run_status: ${std.sys.Process.run_status(echo)?.stdout.trim()}\n")?
    std.sys.Stdio.write_out("run_bytes: ${std.sys.run_bytes(echo, 100)?.stdout}\n")?
    let page = cmd(["/c", "chcp"])
    std.sys.Stdio.write_out("all captured: ${std.sys.Process.run_status(page)?.stdout.trim()}\n")?
    page.stderr = .Inherit
    std.sys.Stdio.write_out("stderr inherited: ${std.sys.Process.run_status(page)?.stdout.trim()}\n")?
}
```

**Command**

```sh
chcp.com 65001
blood run
```

**Expected vs actual**

- Expected: the docs of `Output.stdout` and `stderr` say that bytes which are not UTF-8 become `�`, and point to `std.sys.run_bytes` for the exact bytes.
- Actual: the letter is lost, nothing reports it, and the docs do not mention it. `130` is `é` in code page 437.

```text
$ chcp.com 65001
Active code page: 65001
[exit 0]
$ blood run
run_status: caf�
run_bytes: [99, 97, 102, 130, 13, 10]
all captured: Active code page: 437
stderr inherited: Active code page: 65001
[exit 0]
```

**Why `chcp 65001` does not help**
The last two lines were measured: with all streams captured, the child's code page is 437, although the terminal has 65001. With `stderr` inherited, the child has the terminal's 65001. From reading `win_creation_flags` in `std/sys/win_process/spawn.blood`: when every stream is captured, the child starts with `CREATE_NO_WINDOW`. That fits a hidden console of its own with the system's code page. A sentence about this in the docs would save the next person the search.

**Workaround**
`std.sys.run_bytes`, and decode the bytes yourself.

**Related**
#3470, #2293, #2297, #2755

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
