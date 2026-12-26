# [cli] `blood build <package>` says "expected exactly one build entry" although the package has one `entry:`

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** still there at `v0.0.23` and `f97bd0e1` (read, not run; line numbers of the latter): `qv2_name_matches` accepts a namespace (`compiler/drive/qv2/artifacts.blood:247-250`), so every function in it that is not a test is selected, and `:464` refuses any count but one. A folder is turned into its `entry:` first (`compiler/drive/session/checkout/workspace_paths.blood:171`), a package name is not
- **Existing issues checked:** #2412 (the same message when the manifest entry matches nothing; here too much matches, so its proposed text would not fit), #4509 (a package without `entry:`; open PR #7329 changes its hint only), #6986 (open; the same message for the path of a file that is not made relative to the checkout, not for a package name), #7421 (open; `check` and `test` refuse a package name that differs from the folder and the namespace; here they are the same, and `check` accepts it), #1572 (a long friction list, quotes the message); searches: `exactly one build entry`, `blood build`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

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
ok: check
[exit 0]
$ blood build demo
error: expected exactly one build entry: demo
[exit 1]
$ blood build demo.main
ok: built demo.main -> demo.exe
[exit 0]
```

From reading the source: the name also matches the namespace `demo`, so all its functions count as entries. That fits another run: with `main` as the only function in the package, `blood build demo` works. It stops working when someone adds a second function.

**Why it matters**
`blood check demo` accepts the name, so one expects the same here. In a larger workspace, with 0.0.22, the refusal also came late: after 5 min 28 s with a cold store and 6 min 18 s the second time. The full name of the entry then took 10.8 s. It would help to refuse such a name before the long work.

**Workaround**
The full name of the entry, or the package's folder.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#2412 is the opposite case of the same check: there nothing matches, here too much does. Its proposed text ("entry `repro.main` not found") would not fit here. Also near: #4509, #6986, #7421.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
