# Live-Action Cinematography & DP Rules

Actionable rules distilled from Roger Deakins CBE ASC BSC, David Mullen ASC, Patrick O'Sullivan (Wandering DP), Luke Seerveld (Meet The Gaffer), ARRI Lighting Handbook, Blain Brown, John Alton, Ansel Adams / Ed Lachman ASC (EL Zone), Steve Yedlin ASC, Shane Hurlbut ASC, Neil Oseman, and Eric Kress ASC — translated into `film-stage` math.

## 1. The 6-Step DP Order of Operations

Light every shot in this order. Never start by scattering PointLights around a room.

1. **Point of Control (Exposure Anchor)**: Identify the brightest uncontrollable element (sky, sunlit window, visible neon/practical). Lock `exposure` (`2^stops`) so it sits inside Zone VII–VIII (detail preserved, below bloom `2.8` unless intentional), then light everything else relative to it.
2. **L of the Room (Depth Framing)**: Aim camera diagonally into a corner or along a receding wall (windows on the receding side wall) so foreground, midground, and background sit at distinct distances and fall off naturally (Alton depth planes).
3. **Upstage / Far-Side Key**: Place camera and key on opposite sides of the subject line so the camera shoots into the **shadow side** of the face (**short lighting**). Avoid flat downstage keys (`|deltaAz| < 20°`) unless intentionally shooting Butterfly/glamour.
4. **Lighting Triad + 1**:
   - **Key**: One dominant motivated source. Any secondary fill/bounce stays `<= 0.35x` key and shadowless — never create competing double shadows.
   - **Negative Fill (Camera Side)**: Subtract bounce on the shadow cheek (`fill.negativeFill = true`, lower indoor `environmentIntensity` to `0.06–0.18`). *"Lighting is in the gripping."*
   - **Edge / Kicker (Optional, Motivated)**: Narrow rim grazing the shadow cheek (`135°–165°` opposite key) only when justified by a window, streetlamp, or practical.
   - **+1 Room Tone**: Ultra-soft ambient/bounce floor (`bakeBounceLight` + interior PMREM) that keeps Zone II–III shadow detail readable without flattening the core shadow.
5. **Carrying the Lamp (Motivated Practicals)**: Keep visible lamp bulbs/shades/fixtures at `emissiveIntensity: 0.9–1.8` (below bloom `2.8`) and pair an off-fixture `spot` or `area` carrier (`createMotivatedPractical`) matching the fixture's direction, Kelvin, and softness.
6. **Salt & Pepper (Separation Polish)**: Alternate light-over-dark and dark-over-light across edges — lit cheek against dark wall; dark hair/shoulder against brighter wall wash, window spill, or subtle atmospheric haze.

## 2. Camera-Relative Key Geometry (`placeDirectional` Math)

`film-stage` positions directional lights by `pos = target + [cos(el)*sin(az), sin(el), cos(el)*cos(az)] * dist`:

```text
camAz   = atan2(camPos.x - target.x, camPos.z - target.z) * 180 / PI
deltaAz = wrap180(keyAzimuth - camAz)     // + camera-right, - camera-left
```

| Pattern | `|deltaAz|` | Elevation | Look & Use Case |
| --- | --- | --- | --- |
| Flat Frontal / Downstage | `< 20°` | `15°–40°` | Flattens 3D form (`bun run check` warns on dominant keys) |
| Butterfly / Paramount | `0°` | `45°–55°` | Glamour / explainer symmetry (never primary on dramatic dialogue) |
| Loop / 3/4 Broad | `30°–45°` | `25°–35°` | Clean commercial/daylight; small nose shadow clear of cheek |
| Rembrandt | `45°–65°` | `35°–48°` | Prestige drama; nose & cheek shadows touch leaving lit eye triangle |
| Split | `85°–95°` | `10°–25°` | Noir / thriller duality; vertical shadow split down nose |
| Upstage / Far-Side 3/4 (Default) | `105°–135°` | `25°–42°` | Cinema sweet spot: camera shoots into shadow cheek, max 3D sculpture |
| 3/4 Backlight / Silhouette | `145°–175°` | `15°–35°` | Dramatic edge separation or silhouette against bright background/haze |

Complementary Triad Angles (`side = ±1`, `+1` = key on camera-right):
- `keyAz = wrap180(camAz + side * offsetDeg)` (default `115°` via `computeUpstageRig`)
- `fillAz = wrap180(camAz - side * 50°)` (`el = 18°–28°`, camera-side negative fill or soft wrap)
- `rimAz = wrap180(camAz - side * 145°)` (`el = 22°–32°`, shadow-cheek kicker)

## 3. Contrast Ratios → Linear Key-to-Environment Math

Incident ratio `R:1 = (Key + Ambient) : Ambient = 2^(Δstops) : 1`, so `Ambient ≈ Key / (R - 1)`:

| Ratio | Stops | Mood / Genre | `environmentIntensity` Guidance |
| --- | --- | --- | --- |
| `2:1` | `1.0` | High-key comedy, overcast, bright clinical | `~1.0 × key` (overcast outdoors) or bright office bounce |
| `3:1` | `1.5` | Natural bright corporate, luxury office | `~0.5 × key` outdoors, `0.12–0.18` indoors + bounce |
| `4:1` | `2.0` | Natural cinema drama default (`speed-cushions-real`, `bee-attack`) | `~0.33 × key` outdoors (`key ~3.0, env 1.0`), `0.10–0.14` indoors |
| `8:1` | `3.0` | Thriller, moody drama, night street (`escape-thief`, `photoreal-thriller-interior`) | `0.08–0.12` indoors + `negativeFill: true`; `0.20–0.35` night outdoors |
| `16:1` | `4.0` | Alton chiaroscuro, horror, stark silhouette | `<= 0.08` + `negativeFill: true` |

## 4. Ansel Adams / Ed Lachman EL Zone System → AgX IRE

Anchor **Zone V = 18% middle gray** (`0.18` linear ≈ `42–48 IRE` under AgX at `exposure = 1.0`). Each Zone is 1 stop (`×2` linear). Inspect live with `post.setFalseColor(true)` or `bun run render stills --false-color`:

| Zone | Stop vs Gray | Linear | AgX IRE | FalseColor | Target Subject / Surface |
| --- | --- | --- | --- | --- | --- |
| 0–I | `<= -4 EV` | `< 0.011` | `< 2.5` | Purple | Crushed blacks (keep `< 10%` of frame outside fades) |
| II | `-3 EV` | `0.022` | `2.5–15` | Blue | Night shadow floor with texture (`escape-thief` `p05=2.75`) |
| III | `-2 EV` | `0.045` | `15–28` | Cyan | Dark coats, hair, shadow cheek in `4:1` drama |
| IV | `-1 EV` | `0.09` | `28–42` | Gray | Dark skin key (`-0.5` to `-1 EV`), shaded asphalt |
| V | `0 EV` | `0.18` | `42–55` | Green | 18% gray card, foliage, mid-tone stone/wood |
| VI | `+1 EV` | `0.36` | `55–70` | Pink | Lit lighter skin key (`+0.5` to `+1 EV`) |
| VII | `+2 EV` | `0.72` | `70–82` | Gray | Sunlit paper, plaster walls with full texture (cap `<= 80 IRE`) |
| VIII | `+3 EV` | `1.44` | `82–94` | Yellow | Bright sky/window highlight retaining detail |
| IX–X | `>= +4 EV` | `>= 2.88` | `>= 94` | Red | Specular glints, sun disk, bare filaments (crosses bloom `2.8`) |

**Steve Yedlin ASC Display Prep Rule**: Never crank light intensities into clipping to get contrast. Keep scene energy anchored to Zones II–VIII and shape rolloff/contrast in display prep (`agxLook: "punchy"` or `adjust.json`, as proven by `speed-cushions-real`).

## 5. Kelvin Temperatures & Night Exteriors Without Cyan Wash

Separate key and fill/background by **1500K–3000K** using natural blackbody colors — never unmotivated RGB neon washes on `key` or `world.skyColor` (`bun run check` warns on HSV `S > 0.75`):

| Source | Kelvin | Hex (`kelvinToHex`) | `KELVIN_PAIRS` ID |
| --- | --- | --- | --- |
| Candle / Match | `1900–2000K` | `#ff832b`–`#ff9044` | `candle-twilight` (vs `8500K` dusk) |
| Sodium Streetlamp | `2200–2500K` | `#ffb468` | `sodium-moon-urban` (vs `6400K` moon) |
| Household Tungsten | `2700–2800K` | `#ffb165`–`#ffb974` | `tungsten-moon` (vs `6500K` moon) |
| Golden Hour / Halogen | `3200–3400K` | `#ffc88e` | `amber-teal` (vs `7200K` cool slate) |
| Commercial Fluorescent / Office | `4300–4800K` | `#f4f6fa` | `office-cool-warm` (vs `3400K` warm accent) |
| Direct Noon Sun | `5400–5600K` | `#fff2df`–`#fff6eb` | `sun-sky` (vs `7500K` sky shadow) |
| Overcast / Silver Moonlight | `6200–7200K` | `#d8e6ff`–`#dce8ff` | `clinical-neutral` / `sodium-moon-urban` |
| Deep Blue Hour / Twilight | `8500–9500K` | `#9ec2ff`–`#b8d4ff` | `candle-twilight` |

Night Exterior Rules (Deakins / Hurlbut / `escape-thief` benchmark):
- **No cyan moonlight wash**: Keep moon key silvery-cool (`6000–6800K`), low raking `elevation: 15°–25°`, `intensity: 0.9–1.5`, `environmentIntensity: 0.20–0.45`, readable floor (`p05 = 2–8 IRE`).
- **Practical pool hopping**: Space downward sodium `SpotLight`s (`angle: 50–65°`, `penumbra: 0.7`, `2400–2700K`) so bright warm pools alternate with dark shadow troughs (`Salt & Pepper`).
- **Wetdown speculars**: Lower wet asphalt/stone roughness (`0.15–0.35`) so dark alleys catch vertical specular ribbons from streetlamps and neon signs.

## 6. Continuity, Turnarounds & Close-Up Discipline

- **Cross-Backlight Master Setup**: Place two primary sources around `10:30` and `1:30` relative to the master wide — gives 3/4 backlight in the wide AND automatic upstage 3/4 key in both reverse singles (Oseman).
- **Close-Up Cheating**: Softening or shifting the key `15°–30°` on close-ups is encouraged, **but never** change shadow side, color temperature, or fill ratio across intercut singles (Eric Kress ASC), and always preserve an iris catchlight at 10–11 or 1–2 o'clock.
- **Cut Discipline**: Abrupt `lights.json` changes (`cut: true`, `|Δexposure| >= 0.4`, `|Δenv| >= 0.35`, `|Δkey| >= 1.5`) MUST align within `±0.35s` of a `shots.json`/`cam.json` cut unless motivated by an on-screen light switch (e.g. `escape-thief` `t=18.788s` 0.15s ramp).
