# [std] Windows: running `npm` fails with "No such file or directory" and `npm.cmd` with "Invalid argument"; neither mentions batch files

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** the refusal of `.bat` and `.cmd` is deliberate and still there: `std/sys/win_process.blood:13-14`, `std/sys/win_process/argv_env.blood:334`. The docs of `SystemProcess` (`std/sys/process.blood:483-484`) do not mention it, at `v0.0.23` and `f97bd0e1` (read, not run)
- **Existing issues checked:** none about batch files; searches: `npm`, `\.cmd`, `\.bat`, `PATHEXT`, `batch file`, `win_shell`, `WhichMode`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7; npm 11.6.2

**Minimal reproduction**

On Windows with Node.js installed:

`package.blood`:

```blood
Package { name: "repro", version: "0.1.0", entry: "repro.main" }
```

`main.blood`:

```blood
namespace repro

fn version(cmd: std.sys.Command) needs { std.sys.Stdio, std.sys.Process } fails { std.sys.IoError } {
    let program = cmd.program.clone()
    try {
        let out = std.sys.Process.run_status(cmd)?
        std.sys.Stdio.write_out("$program: ${out.stdout.trim()} ${out.status}\n")?
    } catch { e => std.sys.Stdio.write_out("failed: $e\n")? }
}

pub fn main() needs { std.sys.Stdio, std.sys.Process } fails { std.sys.IoError } {
    version(std.sys.Command { args: ["--version"], ..std.sys.command("npm") })?
    version(std.sys.Command { args: ["--version"], ..std.sys.command("npm.cmd") })?
    version(std.sys.Command.win_shell("cmd.exe", "npm --version"))?
}
```

**Command**

```sh
blood run
```

**Expected vs actual**

- Expected: the refusal stays, because it prevents argument injection (CVE-2024-24576). The error or the docs of `std.sys.Process` say that Blood starts only `.exe` and `.com` files itself, and that a batch file goes through a shell: `std.sys.shell_command` or `std.sys.Command.win_shell`.
- Actual: `npm` is on `PATH` as `npm.cmd`.

```text
$ blood run
failed: npm: No such file or directory
failed: npm.cmd: Invalid argument
cmd.exe: 11.6.2 code(0)
[exit 0]
```

**Why it matters**
With Node.js installed, `npm` and `npx` are on `PATH` as `npm.cmd` and `npx.cmd`. "No such file" is confusing when the shell finds the program, and "Invalid argument" does not say why. The rule is public, but in another place: the docs of `std.sys.WhichMode.BinaryOnly` list `.bat` and `.cmd` as rejected, and `std.sys.which_for` says `run_status` follows it. The docs of `Process`, `SystemProcess` and `Command` do not lead there.

**Workaround**
`std.sys.Command.win_shell("cmd.exe", "npm --version")` with a fixed string, as in the third call. `std.sys.shell_command("npm --version")` works too: it finds `cmd.exe` itself and needs `std.sys.Env`.

**Kind**

- `std/` or `pkg/` bug

**Related**
None.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
