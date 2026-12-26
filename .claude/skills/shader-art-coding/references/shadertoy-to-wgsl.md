# Bringing in a Shadertoy or GLSL shader

`shader port` rewrites GLSL as WGSL for this library. It reads one file at a time and needs no edits first for an ordinary Shadertoy.

## Contents

- [Before the port](#before-the-port)
- [One pass](#one-pass)
- [Several passes](#several-passes)
- [What the tool changes](#what-the-tool-changes)
- [What you must decide](#what-you-must-decide)
- [Check the picture](#check-the-picture)

## Before the port

Read the licence. A Shadertoy without a notice is CC BY-NC-SA 3.0: study it, but do not ship its code. Write the source link, author and licence at the top of the ported file. `shader port` refuses a file with no licence notice; pass `--licence "author, source link, licence"` and it writes that line at the top of the port.

## One pass

```sh
shader port image.glsl -o scene.wgsl     # GLSL in, WGSL out (needs a licence notice or --licence)
shader check scene.wgsl                  # static rules, then Chrome's WebGPU
shader shoot scene.wgsl --time 4 -o out  # a picture to compare with the original
shader bundle scene.wgsl -o final.wgsl   # add the library code it uses
```

A Common tab goes in with `--with common.glsl`: the tool reads its names without printing them, so port the Common tab by itself too. Repeat `--with` in the order the files depend on each other.

A standalone WebGL fragment shader has its own uniforms and `main`. Turn `main` into `void mainImage(out vec4 fragColor, in vec2 fragCoord)`, delete the uniform declarations, and rename them to `iResolution`, `iTime` and `iMouse` first.

GLSL overloads need one name each. The tool makes them (`hash` and `hash_vec2`). To choose them yourself, write a file of lines such as `fbm(vec2,int) = fbm2d` and pass it with `--names`.

## Several passes

Make a folder in `multipass/` with one WGSL file per pass and a `scene.json`. Copy `multipass/reaction-diffusion/scene.json` for one feedback buffer, `multipass/tidal-inlet/scene.json` for several.

| Shadertoy | `scene.json` |
|---|---|
| Buffer A reads itself | a target with `"pair": true`; the step's `reads` names it |
| the image reads Buffer A in iChannel0 | `"reads": ["name"]`, in channel order |
| filter: nearest or mipmap | `rgba32float` is always loaded by whole texels; use `rgba16float` to filter |
| `iFrame == 0` fills the buffer | `frame.index == 0`; reset always starts there |
| buffers run once per displayed frame | `clock` sets a fixed step, so speed does not follow the display |

## What the tool changes

| GLSL | WGSL here |
|---|---|
| `iResolution.xy`, `iTime`, `iTimeDelta`, `iFrame`, `iMouse`, `iDate` | `frame.resolution`, `frame.time`, `frame.delta`, `frame.index`, `frame.mouse`, `frame.date` |
| `void mainImage(out vec4 O, in vec2 U)` | `fn mainImage(U: vec2f) -> vec4f`; y still points up |
| `texture(iChannel0, uv)` | `textureSampleLevel(iChannel0, iChannel0Sampler, uv, 0.0)` |
| `texelFetch(iChannel0, p, 0)` | `textureLoad(iChannel0, p, 0)` |
| `out` and `inout` parameters | `ptr<function, T>`, and `&name` at the call |
| `mod`, `atan(y, x)`, `inversesqrt`, `dFdx` | `floorMod`, `atan2`, `inverseSqrt`, `dpdx` |
| `c ? a : b` | `select(b, a, c)`, or an `if` when a side is costly |
| `p.xz *= m` | the whole vector is written again |
| `#define` constants and functions | `const` and `fn` where possible, else expanded in place |

`#version`, `precision` and `uniform` lines go away.

## What you must decide

- **Sine hashes.** `check` refuses `fract(sin(x) * 43758.5453)`: each GPU gives another pattern. Use `hash12`, `hash22` or `hash33` from `wgsl/hash.wgsl` on whole-number input. The features move, so compare density and contrast, not single specks.
- **Reversed smoothstep.** `smoothstep(1.4, 0.2, x)` is undefined. Write `1.0 - smoothstep(0.2, 1.4, x)`.
- **Mipmaps.** The port samples level 0. Where the original relied on mipmaps to stop shimmer, use `textureSampleGrad`, or `textureSample` where every pixel arrives.
- **Derivatives behind a branch.** `fwidth` after a pixel-dependent `if` or in a loop does not compile. Take it before the branch, or pass a pixel size.
- **Colour.** Many Shadertoys work in display values and finish with `pow(c, 0.4545)`. Inside three.js, drop that line and any tone mapping, and decode picked colours with `srgbToLinear`.
- **Copies of library code.** Replace the shader's own noise, SDFs and lighting with library calls where they match, and look at the result again.

## Check the picture

Open the original and the port at the same size and time, still and moving. Look for a picture that is upside down (y), a mirrored rotation (`rot2` and matrix order), banding (missing dither) and shapes that swim (time or hash changes).
