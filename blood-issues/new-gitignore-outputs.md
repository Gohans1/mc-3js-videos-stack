# [cli] `blood new`: the `.gitignore` misses some build output, such as `*.profraw` and `*.wasm`

- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** the list is in `compiler/drive/cli/new.blood:276` at `v0.0.23`, and at `:163` on `f97bd0e1`, and has none of these (read, not run)
- **Existing issues checked:** #264 (merged PR about the executable's name), #3822 (when the profile file is written); searches: `gitignore`, `profraw`, `blood new`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Problem**
The `.gitignore` from `blood new` covers `*.exe`, `*.dll`, `*.pdb`, `*.lib`, `*.exp`, `*.o`, `*.obj` and the default executable. Other build output shows up as new files, for example:

```sh
blood new demo
cd demo
git init
```

**Command**

```sh
blood build --target wasm32-wasi -o demo.wasm
blood build --pgo generate
./demo.exe
git status --short
```

```text
$ blood build --target wasm32-wasi -o demo.wasm
ok: built demo.main -> demo.wasm
[exit 0]
$ blood build --pgo generate
ok: built demo.main -> demo.exe
[exit 0]
$ ./demo.exe
hello from demo
[exit 0]
$ git status --short
?? .gitattributes
?? .gitignore
?? AGENTS.md
?? default_3024854729573165828_0.profraw
?? demo.wasm
?? main.blood
?? package.blood
[exit 0]
```

The `.profraw` file appears by itself in the current folder when a `--pgo generate` program runs. The list also has no `*.so`, `*.dylib` or `*.a` for libraries on Linux and macOS. I read that and did not run it.

**Proposed behavior**
Add `*.profraw`, `*.wasm`, `*.so`, `*.dylib` and `*.a` to `new_gitignore`.

**Alternatives**
Adding them by hand. If some packages keep built files in Git on purpose, `*.profraw` alone would still help.

**Related**
#264, #3822

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
