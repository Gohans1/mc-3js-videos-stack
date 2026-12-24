# [cli] `blood new`: ignore `*.wasm` and `*.profraw` too

- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** the list is in `compiler/drive/cli/new.blood:276` at `efa5782b` and has neither (read, not run)
- **Existing issues checked:** #3822 (when the profile file is written), #264 (merged PR about the executable's name); searches: `gitignore`, `profraw`, `blood new`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Problem**
The `.gitignore` from `blood new` covers build output (`*.exe`, `*.dll`, `*.pdb`, `*.lib`, `*.exp`, `*.o`, `*.obj`), but not two other kinds:

```sh
blood new demo
cd demo
git init
blood build --target wasm32-wasi -o demo.wasm
blood build --pgo generate
./demo.exe
git status --short
```

```text
?? .gitattributes
?? .gitignore
?? AGENTS.md
?? default_3024566338622219012_0.profraw
?? demo.wasm
?? main.blood
?? package.blood
```

The `.profraw` file appears by itself in the current folder when a `--pgo generate` program runs.

**Proposed behavior**
Add `*.wasm` and `*.profraw` to `new_gitignore`.

**Alternatives**
Adding them by hand. If some packages keep `.wasm` files in Git on purpose, `*.profraw` alone would still help.

**Related**
#3822, #264

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
