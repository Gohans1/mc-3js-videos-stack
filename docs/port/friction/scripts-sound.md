# Friction: scripts-sound

## 1. A checkout with an older `mc.exe` loses its turn in the queue

`./mc.cmd blood pkg lock` answered `error: unrecognized subcommand 'pkg'` although `blood/cmd/mc/tool.blood` has the verb: `dist/bin/mc.exe` was a copy of an earlier build. The turn in the heavy queue (35 minutes of waiting) was gone after one second. The missing lock row itself is in `scripts-assets.md`, 4.

Did instead: `dist/bin/mc.exe blood pkg --help` before queueing, and an `mc.exe` that knows the verb.

## 2. A helper closure cannot have a name

```blood
let g = { x: f64 => py.general(x) }
"${g(a)} to ${g(b)}"
```

A closure exists only as an argument of a call (`second_class_closure`; `docs/blood-style.md`: "never store a capturing closure in a local or field"). Found by reading the guide after 97 of them were written, for the first compile was still waiting. A closure without captures and failures may be stored where the type is written: `let g: fn(f64) -> str = { x => .. }`.

Did instead: a `priv fn` that takes what the closure would have captured.
