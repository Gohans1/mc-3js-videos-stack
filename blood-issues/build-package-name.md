# [cli] `blood build <package>` says "expected exactly one build entry" although the package has one `entry:`

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** not run yet. Seen twice with 0.0.22 in a larger workspace; the package below is new
- **On dev:** still there at `v0.0.23` and `f028655c` (read, not run): `qv2_name_matches` accepts a namespace (`compiler/drive/qv2/artifacts.blood:245-248`), so every function in it that is not a test is selected, and `:445` refuses any count but one. A folder is turned into its `entry:` first (`compiler/drive/session/checkout/workspace_paths.blood:171`), a package name is not
- **Existing issues checked:** #2412 (the same message when the manifest entry matches nothing; here too much matches, so its proposed text would not fit), #4509 (a package without `entry:`), #1572 (a long friction list, quotes the message); searches: `exactly one build entry`, `blood build`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

```sh
blood new demo
cd demo
```

**Command**

```sh
blood check demo
blood build demo
blood build demo.main
```

**Expected vs actual**

- Expected: `blood build demo` builds the package's `entry:`, as `blood build <folder>` does, or says "did you mean `demo.main`?".
- Actual: `error: expected exactly one build entry: demo`. There is exactly one, so the message sends the reader to `package.blood`, where nothing is wrong.

```text
$ blood check demo
(not run yet)
$ blood build demo
(not run yet)
$ blood build demo.main
(not run yet)
```

From reading 0.0.23: the name also matches the namespace `demo`, so all its functions count as entries. A package whose only function is `main` should therefore build, until someone adds a second function. I have not run that case.

**Why it matters**
`blood check demo` accepts the name, so I expected the same here. In a larger workspace the refusal also came late: after 5 min 28 s with a cold store and 6 min 18 s the second time. `blood build cli.main` then took 10.8 s. A name that can never work could be refused before any other work.

**Workaround**
The full name of the entry, or the package's folder.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#2412, #4509

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
