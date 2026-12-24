# [std] Windows: running `npm` fails with "No such file or directory" and `npm.cmd` with "Invalid argument"; neither mentions batch files

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** the refusal of `.bat` and `.cmd` is deliberate and still there: `std/sys/win_process.blood:13-14`, `std/sys/win_process/argv_env.blood:334,433`. The public docs of `std.sys.SystemProcess` do not mention it (`std/sys/process.blood:483`), at `efa5782b` (read, not run)
- **Existing issues checked:** none about batch files; searches: `npm`, `\.cmd`, `\.bat`, `PATHEXT`, `batch file`, `win_shell`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7; npm 11.6.2

**Minimal reproduction**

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

- Expected: the refusal stays, because it prevents argument injection (CVE-2024-24576). The error, or the docs of `std.sys.Process`, say that Windows starts only `.exe` and `.com` files directly, and that a batch file goes through `std.sys.Command.win_shell`.
- Actual: `npm` is installed and on `PATH` as `npm.cmd`.

```text
$ blood run
failed: npm: No such file or directory
failed: npm.cmd: Invalid argument
cmd.exe: 11.6.2 code(0)
[exit 0]
```

**Why it matters**
`npm`, `npx` and many other tools are `.cmd` files on Windows. "No such file" is confusing when the shell finds the program, and "Invalid argument" does not say why. The reason is written down, but only in an internal comment.

**Workaround**
`std.sys.Command.win_shell("cmd.exe", "npm --version")` with a fixed string, as in the third call.

**Kind**

- `std/` or `pkg/` bug

**Related**
None.

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
