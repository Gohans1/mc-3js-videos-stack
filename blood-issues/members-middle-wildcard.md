# [compiler] `members: ["packages/*/blood"]` says "is not a directory" and not that `*` works only at the end

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** not run yet. Seen with 0.0.22 in a larger workspace, with the message quoted below
- **On dev:** still there at `v0.0.23` and `f028655c` (read, not run): only `**`, `/**` and `/*` at the end are patterns (`compiler/drive_core/workspace/manifest.blood:1360-1362` at `v0.0.23`), and anything else is looked up as a folder (`:1469`)
- **Existing issues checked:** #4052 (symbolic links, another message of the same function); searches: `is not a directory inside`, `workspace member`, `members:`, `wildcard`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

`workspace.blood`:

```blood
Workspace { members: ["packages/*/blood"] }
```

`packages/shapes/blood/package.blood`:

```blood
Package { name: "shapes", version: "0.1.0" }
```

`packages/shapes/blood/shapes.blood`:

```blood
namespace shapes

pub fn area(w: u64, h: u64) -> u64 { w * h }
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: the pattern works, or the message says that `*` is only a pattern at the end of a member, as `packages/*` or `packages/**`.
- Actual: `error: packages/*/blood: is not a directory inside the checkout`.

```text
$ blood check
(not run yet)
```

**Why it matters**
In a repository that also holds JavaScript packages, the Blood code of each can sit in a folder of its own, and `packages/*/blood` is the pattern I tried first. `docs/guide/packages.md` gives the two forms that work, but not that they are the only ones.

**Workaround**
One line for each package, such as `packages/shapes/blood/**`.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#4052

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
