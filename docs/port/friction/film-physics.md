# Blood friction: film-physics

Blood 0.0.22, Windows 11, `BLOOD_JOBS=4`. Newest last.

## 1. A number that starts as a literal and is only changed by literals has no type

- Code: `let scale = 1.0; for _ in 0..places { scale *= 10.0 }`, then `x * scale` with `x: f64`.
- Output: `rejected untyped_literal: the literal has no type from its slot`, pointing at `10.0`.
- Expected: `f64`, from the later use or by default.
- Did instead: `let scale: f64 = 1.0`.

## 2. `for` does not walk a `buf<T>`

- `std.json.Value.List` holds `buf<std.json.Value>`; `for item in items` is refused: `a for walks an array, a slice, a Vec or an Iter`.
- Expected: it walks a `buf` too, or the hint names the loop to write.
- Did instead: `for i in 0..items.len() { items.get(i) }`.
