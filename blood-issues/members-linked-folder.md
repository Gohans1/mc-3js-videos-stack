# The same for a workspace member pattern

- **Comment:** `comment-on: #4052`
- **Template:** none (a comment)
- **Reproduced:** not run yet. Seen with 0.0.22 in a repository after `bun install`; the smaller case below is new
- **On dev:** still there at `v0.0.23` and `f028655c` (read, not run): `**` skips only names that start with a dot, and refuses the first link (`compiler/drive_core/workspace/manifest.blood:1395-1455` at `v0.0.23`)
- **Existing issues checked:** #4052 (open; it has the message for a link inside a package, from another function); searches: `node_modules`, `symbolic link`, `workspace member`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

The same happens one step earlier, when `members` has a `**` pattern, and with another message. No package needs to contain the link:

`workspace.blood`:

```blood
Workspace { members: ["packages/**"] }
```

`packages/shapes/package.blood`:

```blood
Package { name: "shapes", version: "0.1.0" }
```

`packages/shapes/shapes.blood`:

```blood
namespace shapes

pub fn area(w: u64, h: u64) -> u64 { w * h }
```

```sh
mkdir -p packages/web/node_modules
cmd //c "mklink /J packages\web\node_modules\shapes packages\shapes"
```

**Command**

```sh
blood check
```

```text
$ blood check
(not run yet)
```

In the real repository the message was `error: packages/camera/node_modules/bezier-easing: is a symbolic link, and a workspace member is a real directory inside the checkout`. `packages/camera` has no Blood code; `bun install` made the link. Every command stopped until the pattern was replaced by one line for each package.

A fix that skips links during a load would need to cover this walk too (`pkg_expand_with_wildcards` in `compiler/drive_core/workspace/manifest.blood`). Leaving out `node_modules` would also save walking through it.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
