# [docs] The guides recommend `std.path.join` and `relative` without saying that they are POSIX on Windows too

- **Labels:** documentation
- **Template:** none (documentation)
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** still there at `v0.0.23` and `f97bd0e1` (read, not run): `skills/blood/references/language.md:100` and `skills/blood/SKILL.md:94` list the plain functions only, and no file in `docs/guide` or `skills` names `host_flavor` or the `_in` functions. That the plain ones are POSIX on every system is deliberate (`std/path/posix.blood:1`)
- **Existing issues checked:** #2782 (Windows paths misread by some commands of `blood`), #5477 (a bug in `is_under_in`, fixed by PR #5497), #2983 (open PR that adds `eq_in` and changes how `relative_in` treats case; I found no guide text in it); searches: `host_flavor`, `std.path.join`, `std.path.relative`, `file_name`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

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

pub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {
    let file = "C:\\a\\b.txt"
    let name = std.path.file_name(file) ?? "none"
    let name_in = std.path.file_name_in(.Windows, file) ?? "none"
    let parent = std.path.parent("C:\\a") ?? "none"
    let parent_in = std.path.parent_in(.Windows, "C:\\a") ?? "none"
    let rel = std.path.relative("C:\\a", "C:\\a\\b")
    let rel_in = std.path.relative_in(std.path.host_flavor(), "C:\\a", "C:\\a\\b")
    let joined = std.path.join("C:/a", "D:/b")
    let joined_in = std.path.join_in(.Windows, "C:/a", "D:/b")
    std.sys.Stdio.write_out("file_name: [$name] [$name_in]\n")?
    std.sys.Stdio.write_out("parent: [$parent] [$parent_in]\n")?
    std.sys.Stdio.write_out("relative: [$rel] [$rel_in]\n")?
    std.sys.Stdio.write_out("join: [$joined] [$joined_in]\n")?
}
```

**Command**

```sh
blood run
```

**Expected vs actual**

- Expected: the guides say that these functions read every path as POSIX, and that a program for Windows calls `std.path.join_in(std.path.host_flavor(), dir, name)` and its neighbours.
- Actual: `language.md` recommends `std.path.join(dir, name)`, `normalize` and `relative` in place of `"$dir/$name"`, with no word about Windows. There, `file_name` gives the whole path back, `parent` gives an empty text, `relative` gives `../C:\a\b`, and `join` gives `C:/a/D:/b`.

```text
$ blood run
file_name: [C:\a\b.txt] [b.txt]
parent: [] [C:\]
relative: [../C:\a\b] [b]
join: [C:/a/D:/b] [D:/b]
[exit 0]
```

**Why it matters**
The functions compile and run on Windows, and `join("a", "b")` gives a path that works there. They go wrong with a path that has `\`, and `join` also with a second path that starts with a drive letter. The docs in the source do say it, at `relative` and at the top of `std/path/posix.blood`, but the guides are what one reads first.

**Workaround**
The `_in` functions with `std.path.host_flavor()`, or `OsPath`: `p.join_str(seg)`, in the same row of `language.md`, follows the host system.

**Related**
#2782

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
