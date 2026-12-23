# Lighting QC Gates, Scopes & Debugging

Use these three layers together before delivering any draft or final. All thresholds are calibrated so approved channel benchmarks (`speed-cushions-real`, `bee-attack`, `escape-thief`) pass with 0 warnings and broken glare/wash/crush/overflow frames fail immediately.

## 1. Three-Layer Verification Stack

| Layer | Command | What It Checks | Outputs |
| --- | --- | --- | --- |
| Static Hygiene | `bun run check` | `lights.json` + `src/` + GLB material poison, WebGL2 sampler budget, flat frontal key, ceiling `PointLight`, HDRI leaks, tilted `area`, `area` nits > 25, missing shadow caster, double-sun, bloom < 2.0, `#ffffff`/`#000000` albedos, `transmission+transparent`, oversized `shadowExtent > 50`, `shadow.bias < -0.002`, unmotivated neon key/sky (`S > 0.75`), intra-shot light cuts | `⚠` warnings with exact key, file:line, and fix |
| 3D Runtime + Pixel Check | `bun run render stills --check lighting` (`lighting:from,to`, `--false-color`) | Raycasts active `PointLight` clearance `< 0.45 m` (`I/d² > 50`), audits live `gl.MAX_TEXTURE_IMAGE_UNITS` sampler budget, runs pixel QC, writes EL Zone false-color stills if `--false-color` or fail | `renders/lighting.json`, annotated `renders/lighting_<t>s.jpg`, optional `renders/lighting_fc_<t>s.jpg` |
| Video / Still Pixel QC | `bun run qc lighting <file...>` (or `bun run qc --checks lighting [--strict] [--json]`) | AgX high-tail glare, crushed shadows, flat/milky contrast, lifted dark floor, background blowout, Salt & Pepper separation, washed blacks, intra-shot exposure teleports | Exit `0` (pass/warn) or `1` (fail / `--strict` warn) + cell hotspot rects |

Useful scope & false-color commands:
- `bun run film scopes read <file> [--at T] [--crop x,y,w,h] [--compare REF] --json` — exact `p05..p99`, `meanIre`, `spreadIre`, 3x3 clipping grid, waveform/vectorscope.
- `bun run film scopes consistency <file> --json` — multi-frame exposure and white-balance drift check.
- `bun run render stills --at 4.775,16.1 --false-color` — renders Ed Lachman EL Zone IRE stop map (`<2.5` purple, `2.5–15` blue, `42–55` green 18% gray, `55–70` pink skin, `82–94` yellow, `>=94` red clip).
- In `src/lookdev.ts` / `post.setFalseColor(true)` — toggle live in code or Studio LightPanel.

## 2. Calibrated Pixel Thresholds (`LIGHTING_QC` — AgX-Safe)

Under AgX, blown glare rolls into `235–251` (`92–98.5 IRE`) instead of clipping at `>= 252`. Never rely solely on `aboveWhitePct` (`>= 252`).

| Finding Kind | Severity | Threshold (Video / Still) | Root Cause & Fix |
| --- | --- | --- | --- |
| `blown-highlights` | `fail` | `above245Pct > 1.5%` OR `above235Pct > 2.5%` OR `cell235 > 15%` OR (`p95 > 85 && p99 > 95`) for `>= 0.4s` (or any still) | Ceiling `PointLight` hotspot (`< 0.45 m`), low bloom threshold (`< 2.5`), double sun, or `exposure` too high -> switch ceiling to `area`, use `photoreal` bloom `2.8`, run `lights.stops` down |
| `blown-highlights` | `warn` | (`above245Pct > 0.8% && above220Pct > 2.0%`) OR `above220Pct > 3.0%` OR `cell220 > 15%` OR `p95 > 86` (`>= 0.5s` / still) | Milky wall/paper/skin wash -> clamp albedo `<= #d8d8d8`, drop `exposure`, sanitize GLB emissives |
| `crushed-blacks` | `fail` | `belowBlackPct > 18%` (`>= 0.4s`) OR (`p10 <= 0.5 && p50 < 10`) (`>= 0.5s`), excluding fades & `t < 0.4s` | Dark interior missing bounce/room tone or `exposure` too low -> run `setupIndoorGI` / `bakeBounceLight`, add motivated practical, raise `exposure` |
| `crushed-blacks` | `warn` | `belowBlackPct > 10%` (`>= 0.4s`) | Deep cavity crush -> add bounce or raise `environmentIntensity` within `0.08–0.18` |
| `flat-contrast` | `fail`/`warn` | Still fail `spreadIre < 15` or (`p05 > 25 && spreadIre < 22`); video fail median `spreadIre < 18` or `< 10` for `>= 4.0s` (`warn < 14` for `>= 3.0s`) | Outdoor HDRI leaking indoors or `AmbientLight > 0` -> drop indoor `environmentIntensity`, enable `negativeFill`, switch to upstage `4:1`/`8:1` |
| `lifted-blacks` | `warn` | Dark frame (`p50 < 32`) with `p05 > 12 && p10 > 15` (`>= 1.2s` / still) | Muddy gray night (unmotivated ambient/sky wash) -> drop `world.environmentIntensity` (`0.20–0.35`), switch to `photoreal-night-street` + practical pools |
| `background-blowout` | `warn` | Dark center (`centerMeanIre < 35`) + outer `outerMax235Pct > 18%` (`>= 0.5s`) | Point of Control violated -> lower `exposure` for bright BG/window, then light foreground subject with motivated fill/carrier |
| `low-separation` | `warn` | `|centerMeanIre - outerMeanIre| < 3.5 && spreadIre < 18` (`>= 1.5s`) | Subject merges into wall -> apply Salt & Pepper (rim/kicker, dark/bright background gobo or pool) |
| `washed-blacks` | `warn` | `p50 > 68 && p05 > 22` (`>= 1.5s`) | Washed pastel frame with no dark anchor -> add `agxLook: "punchy"` / `adjust.json` blacks `-15..-24` or lower `environmentIntensity` |
| `lighting-jump` | `fail`/`warn` | Step `> 22 IRE` (`fail`) or `> 15 IRE` (`warn`) away from `shots`/`cam`/`cuts.json` (`> 0.15s`) | Key `cut: true` or discontinuous timelapse -> align light cut to shot cut or generate keys via `sunStateAt` / `lights.sun-arc` |

## 3. Historical Failure-Mode Diagnostic Table

| Symptom (User Complaint) | Root Cause in Code | Permanent Fix |
| --- | --- | --- |
| White cloud / lóa on ceiling or wall | `PointLight` `< 0.45 m` from surface (`I/d²`) + bloom threshold `1.2` | `kind: "area"` ceiling panel pointing down + `profile: "photoreal"` (`2.8` ADD) |
| Milky office / glowing papers / plastic faces | Stacked practicals + HDRI leak `1.0` + `#ffffff` walls + `roughness: 0.5` skin | `photoreal-office`, `environmentIntensity: 0.14`, `setupIndoorGI`, albedo `<= #d8d8d8`, `sanitize: true`, `dressPerson` |
| Muddy gray night alley | High `ambient/env` (`0.85`), no practicals, bright flat key | `photoreal-night-street`, `env: 0.25`, sodium street `spot` pools (`2500K`), wet asphalt `roughness: 0.2–0.3` |
| Vanished walls/floors in WebGL2 | `> 16` active samplers (`spotShadowMap[4]` + `area` + `LightProbeGrid` + PBR maps) | Max `1–2` active shadow-casting practicals when `area` + `LightProbeGrid` are active; check `bun run check` & `--check lighting` |
| Mid-shot lighting teleport / broken timelapse | Unaligned `cut: true` or hand-guessed day/night keys | Align cuts within `±0.35s` of `shots.json`/`cam.json`; use `lights.sun-arc` / `sunStateAt` |
| Flat ugly walls / dead robot eyes | Uniform wall lighting + matte eye roughness `0.5` | Add `SpotLight` `gobo` (`window`/`blinds`/`ies-wallwash`), upstage key, and `dressPerson` wet cornea catchlights |
| Shimmering roof / detached shadows | Oversized `shadowExtent > 50` or hardcoded `bias < -0.002` | `templates/real-film` follows the view by itself (`followSunShadow`), so drop a fixed `shadowExtent`; a film that sets one keeps it `<= 36` tracking `lookAt`; let `computeDirectionalShadowBias` set texel-scaled `normalBias` |
