# [docs] Neither `blood lint --help` nor the guides show how to write the `allow` list of `blood-lint.json`

- **Labels:** documentation
- **Template:** none (documentation)
- **Reproduced:** not run yet. Met with 0.0.22 while looking for a way to accept a finding; the package below is new
- **On dev:** still there at `v0.0.23` and `f028655c` (read, not run): `docs/style.md:214` shows `{"allow": ["<rule>"]}`. `docs/guide` does not mention `blood-lint.json`, `skills/blood/SKILL.md:124` names only its `lexicon` field, and the help of `lint` lists only flags (`compiler/drive/cli_parse.blood:82`). The findings of five rules end with "or allow `<rule>` in blood-lint.json" (such as `compiler/lint/rules/unused/needs.blood:92`), and `unmarked_copy` names the `"affine"` list (`compiler/lint/rules.blood:709` on `f028655c`)
- **Existing issues checked:** #2257 (open; asks for a narrower `allow` and shows the file), #4703 (open; `blood lint FILE` reads the whole workspace for `unwired_export`); searches: `blood-lint.json`, `allow`, `suppress`, `silence`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

`package.blood`:

```blood
Package { name: "repro", version: "0.1.0" }
```

`main.blood`:

```blood
namespace repro

pub fn one() -> u64 { 1 }
```

`main_tests.blood`:

```blood
namespace repro

test "only has to finish" { let _ = one() }
```

**Command**

```sh
blood lint
blood lint --help
echo '{"allow":["assertless_test"]}' > blood-lint.json
blood lint
```

**Expected vs actual**

- Expected: `blood lint --help`, or a guide topic, says that `{"allow": ["<rule>"]}` in `blood-lint.json` beside the manifest turns a rule off.
- Actual: the help and the guides do not say so. A few findings do name the file, such as "or allow `unused_needs` in blood-lint.json", but not what to write in it. I found that in the style document of this repository, which is about the code of Blood itself.

```text
$ blood lint
(not run yet)
$ blood lint --help
(not run yet)
$ echo '{"allow":["assertless_test"]}' > blood-lint.json
(not run yet)
$ blood lint
(not run yet)
```

**Why it matters**
Sometimes the answer to a finding is "yes, on purpose", and then the format of this file is all that is missing.

**Workaround**
The file above.

**Related**
#2257

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
