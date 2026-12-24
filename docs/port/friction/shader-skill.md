# Blood friction: shader-skill

Toolchain 0.0.22, Windows 11, Git Bash. Command for every entry unless it says otherwise: `blood check` in `.claude/skills/shader-art-coding/tool`. Most first errors were clear and named the fix; those are not here.

## Missing features

### 1. `pkg/shader` reads only a subset of WGSL, and `pkg/gpu` has no backend

Wanted: check and draw the library's WGSL without a browser. Read in `ref/blood`: the compiler in `pkg/shader` does not take the pointers, texture functions and module-level arrays this library uses, and `pkg/gpu` describes a device but ships nothing that opens one on Windows.

Instead: `tool/src/browser.blood` starts the installed Chrome with plain `--headless`, serves it one page over `std.sys.Net`, and reads the answers.

### 2. No total order for `f64`

```blood
part.sort_by(|a: (f64, u64), b: (f64, u64)| -> std.Ordering { a.0.total_cmp(b.0) })
```

```
[check] rejected dot_call: no method `.total_cmp` on `f64` (mesh_sdf.split) at src/mesh_sdf.blood:272:67 (expr 148)
```

`std.f64.total_cmp` is not bound either. Instead: `if a.0 < b.0 { .Less } else if a.0 > b.0 { .Greater } else { .Equal }`, which is wrong for NaN.

### 3. A fixed-size array has no `.contains`

```blood
const RESERVED: [str; 173] = [ ... ]
pub fn is_reserved(word: str) -> bool { RESERVED.contains(word) }
```

```
[check] rejected dot_call: no method `.contains` on `[str; 173]` (port.is_reserved) at src/types.blood:119:41 (expr 0)
```

The message does not say that a slice or `Vec` has it. Instead: a `for` loop, or a `Vec`.

### 4. An array constant needs its length counted by hand

```
[check] rejected type_mismatch: expected `[str; 173]`, found `[str; 172]` (port.RESERVED) at src/types.blood:99:30 (expr 0)
```

`const RESERVED: [str; _]` or an inferred length would do. Instead: read the right number from the error.

### 5. A function value cannot be bound with `let`, and the message does not name the closure form

```blood
let place = fn(w: f64) -> u32 { ... }
```

```
[load] rejected syntax_error: unsupported word in this position: fn (src/terrain.blood) at src/terrain.blood:245:17
```

The same message appears for `sort_by(fn(a, b) { ... })`. Closures are `|a: T| -> U { ... }`; the message could say so. Instead: found the form in `std/draw.blood`.

### 6. A capturing closure cannot be a function argument, and the message asks for what was written

```blood
priv fn each(n: u64, f: fn(u64) -> u64) -> u64 {
    let s = 0u64
    for i in 0..n { s += f(i) }
    s
}
pub fn main() -> u8 {
    let k = 3u64
    if each(4, |i: u64| -> u64 { i * k }) > 100 { 1 } else { 0 }
}
```

```
[check] unsupported closure: a closure is second-class: pass a closure literal directly as a call argument (such as `{ x => my_fn(x) }` or `{ (a) -> u64 => a + 1 }`) rather than storing a closure or passing a generic/effectful/fallible named `fn` directly; ...
```

It is a closure literal, passed directly as a call argument. The message never says "it captures `k`". Instead: a struct with the state, and one loop per use.

### 7. No `Env.args()` and no current folder

```
[check] rejected dot_call: no method `args` on `std.sys.Env` (available: `var`, `var_bytes`, `vars_bytes`, `arg`, `arg0_bytes`, `arg_bytes`, ...
```

The current folder has no call at all. Instead: `arg0_bytes()` for the program's place and `Fs.resolve(".")` for the current folder.

### 8. No destructuring of arrays

```blood
let [nx, ny, nz] = f.cells
```

```
[load] rejected syntax_error: Blood has no slice patterns (`[a, ..rest]`): use an if check with len()/indexing
```

The length is known here, so nothing can fail. Instead: three `let`s.

### 9. `is` cannot match a tuple

```blood
if (position(line, "= "), position(line, ";")) is (.Some(at), .Some(end)) {
```

```
[check] rejected invalid_operator: found `(std.Option<u64>, std.Option<u64>)`; `is` tests an enum variant, scalar or `str` literal, or `const` pattern
```

Instead: two tests joined with `&&`.

## Confusing messages

### 10. A trait refusal that does not name the trait

```blood
for (_, all) in shared_points(t) { ... }     // Map<(i64, i64, i64), Vec<Shared>>
```

```
[check] rejected trait_impl: no impl of the required trait for `std.Map<(i64, i64, i64), std.Vec<terrain.Shared>>` (terrain.seams) at src/terrain.blood:598:5 (expr 7)
```

Which trait, and what to write? The same happened with `out.extend(vec)` on a `Vec<Finding>`. Instead: `for all in map.values()` and `append_move`.

### 11. The wrong suggestion for a missing scalar name

```
[load] rejected unbound_name: f64 is not bound; did you mean std.json.Writer.f64?       // f64.parse(s)
[load] rejected unbound_name: std.bytes.new is not bound; did you mean marsh.Random.new or marsh.Rules.new or port.Port.new?
[load] rejected unbound_name: std.time.ms is not bound; did you mean std.os.Os or std.sys.Fs?
```

The wanted names were `std.num.parse_f64(s)`, `let b: Vec<u8> = []` and `std.sys.Clock` with a `Duration`. A match on the last word alone leads away from them.

### 12. `.to_owned()` is suggested, then refused

`type_mismatch` says "call `.to_owned()` if cloneable" for a view of a `str`. On a loop variable that already is a `str`, `.to_owned()` is refused:

```
[check] rejected dot_call: no method `.to_owned` on `str` (port.item) at src/items.blood:77:24 (expr 213)
```

Instead: `.clone()` everywhere.

### 13. A view that ends inside the statement is still refused

```blood
let rest = text[i..].replace("\\\n", " ")
for part in signature[open + 1..close].split(", ") { args.push(part.split(":")[0].clone()) }
```

```
[access] rejected view_escapes: borrowed view (borrowed at expr 17) (shaderkit:guide.node) at src/guide.blood:153:17 (expr 16)
```

`replace` returns a new `str`, and every kept part is cloned, so nothing outlives the lender. This was the most frequent refusal of the whole port. Instead: `.clone()` the slice first, which copies text for nothing.

### 14. `.None` and `.Ok(...)` need a type even when the other branch gives it

```blood
let normal = if codes.is_empty() { .None } else { const_value(codes[0], "QUALITY") }
let result = try { .Ok(serve(job, program)?) } catch { Error { message } => .Err(message) }
```

```
[check] rejected unsupported_type: .None has no expected type here to name its enum: write the full name, as Enum.None
```

The `else` branch is an `Option<i64>`. Instead: a type on the `let`.

### 15. A number literal does not take its type from later use

```blood
let number = 0
for line in text.split("\n") { number += 1 }
```

```
[check] rejected untyped_literal: the literal has no type from its slot
[check] rejected type_mismatch: found `?1`; this expression's type is still open (mesh_sdf.Tree.distance) at src/mesh_sdf.blood:331:17
```

The second message is for `let side = 1.0`, assigned again in a loop; `?1` means nothing to a reader. Instead: `0u64`, `let side: f64 = 1.0`.

### 16. A `priv` method looks missing from another namespace

```blood
// b.blood: priv fn T.twice(t: T) -> u64 { t.x * 2 }
if t.twice() > 100 { 1 } else { 0 }        // in a.blood
```

```
[check] rejected dot_call: no method `.twice` on `b.T` (a.main) at src/a.blood:11:8 (expr 15)
```

A plain function gets the right message: "`b.hidden` is `priv` in `src/b.blood`: ... make it `pub`". Methods should too. Instead: `pub`.

### 17. `test` is a keyword

`let test = ...` fails with a clear message, but `test` is a common name for a condition. No context needs it reserved inside a function body.

### 18. Writing a file over `/dev/null` says "File exists"

`shader port a.glsl -o /dev/null` (`Fs.write_atomic`) fails with `File exists`: a temporary file cannot be renamed over the device. Instead: a real file.

### 19. Mixed paths in Git Bash

With `C:\Users\...` in a Git Bash `PATH`, the build does not find `clang`. Instead: `cygpath -u` for every folder added to `PATH`.

## What worked well

- One source for the command and for WebAssembly: the marsh, forest and terrain geometry has native tests and runs in the page.
- `@derive(cli.Command)` made the whole command line, help and errors.
- The mesh baker is 7 to 16 times as fast as the NumPy version it replaces, with the same result to 1.2e-7.
