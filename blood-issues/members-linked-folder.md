# The same for a workspace member pattern

- **Comment:** `comment-on: #4052`
- **Template:** none (a comment)
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** still there at `v0.0.23` and `f97bd0e1` (read, not run): `**` skips only names that start with a dot, and refuses the first link (`compiler/drive_core/workspace/manifest.blood:1410-1470`, line numbers of the latter)
- **Existing issues checked:** #4052 (open; it has the message for a link inside a package, from another function); searches: `node_modules`, `symbolic link`, `workspace member`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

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
error: packages/web/node_modules/shapes: is a symbolic link, and a workspace member is a real directory inside the checkout
[exit 1]
```

In the real repository, with 0.0.22, the message was `error: packages/camera/node_modules/bezier-easing: is a symbolic link, and a workspace member is a real directory inside the checkout`. `packages/camera` has no Blood code; `bun install` made the link. Every command stopped until the pattern was replaced by one line for each package.

A fix that skips links during a load would need to cover this walk too (`pkg_expand_with_wildcards` in `compiler/drive_core/workspace/manifest.blood`). Leaving out `node_modules` would also save walking through it.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
