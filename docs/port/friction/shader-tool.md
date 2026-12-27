# Blood friction: shader-tool

Blood 0.0.23 on Windows 11. Met while the shader skill's Python and JavaScript became one Blood program; told as it happened, not reproduced alone yet.

## The checker names one fault per definition

A branch with 57 refused definitions took eight rounds of `blood check` (41 s each): a function with four faults shows the first, and the next one only after that is fixed. Wanted: every independent fault of a definition in one run.

## `blood test <package>` fails for a package without tests

```
refused : no matching tests
listed=0 picked=0 executed=0 passed=0 failed=0 skipped=0 refused=1
```

The exit code is 2, the same as for a name typed wrong. A script that tests each changed package has to know which have tests. Wanted: "the package holds no tests" with exit code 0, or a message of its own.

## `len()` and `0..6` are `u64`, sizes from a struct often `i32`

Most casts of the numeric code (`marsh`, `bake_leaf`, `bake_sdf`) turn `i32` sizes into `u64` indexes. They hide the arithmetic: two wrong axis strides (`(k * nz + i) * nx + j` for `(j * nz + k) * nx + i`) passed a reading of the code and only a run beside the original showed them.
