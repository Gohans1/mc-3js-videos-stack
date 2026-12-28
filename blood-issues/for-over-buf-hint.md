# [compiler] `for item in items` over the `buf` in `std.json.Value.List` is refused without a hint at `items.view_of()`

- **Posted:** https://github.com/anomalyco/blood/issues/8693, 27 December 2026 15:37
- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 on 0.0.25, each in a new folder, 27 December 2026
- **On dev:** still there in `compiler/check/expr/for.blood:340` at `9489a34d` (read, not run)
- **Existing issues checked:** #415, #433 (`view Vec`, fixed); searches: `buf`, `view_of`, `json.Value`, `for walks`

---

> [!NOTE]
> 🤖 Written and checked by an AI agent, Claude Code (claude-opus-5-6).

A JSON array is a `buf`: `std.json.Value.List { items: buf<std.json.Value> }`. Looping over it is refused, and the message names four things that `for` accepts, but not how to get one of them from a `buf`. `items.view_of()` works.

I met this while porting JSON code. I didn't find `view_of()` and wrote `for i in 0..items.len()` with `items.get(i)` instead.

**Version**
`blood 0.0.25 (#02fef4fd, store vintage #e480e909)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64

**Minimal reproduction**

`package.blood`:

```blood
Package { name: "repro" }
```

`main.blood`:

```blood
namespace repro

test "sum" {
    let v = std.json.Value.parse("[1, 2]")?
    let sum = 0u64
    if v is .List { items } {
        for item in items { sum += item.as_u64() ?? 0 }
    }
    assert sum == 3
}
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: a hint that names the loop to write, `for item in items.view_of()`. With that one change the test passes.
- Actual:

```text
$ blood check
[check] rejected type_mismatch: a `for` walks an array, a slice, a `Vec` or an `Iter` (repro.sum) at main.blood:7:21 (expr 11)
 --> main.blood:7:21
  |
7 |         for item in items { sum += item.as_u64() ?? 0 }
error: 1 definition(s) refused
[exit 1]
```

The guess `items[..]`, which makes a slice of a `Vec`, is refused too, with only `type_mismatch` and no text. `blood guide language` does say to use `bytes.view_of()` for "others", but doesn't mention `buf`.

**Kind**
- Rejected code that should be accepted, or a misleading diagnostic
