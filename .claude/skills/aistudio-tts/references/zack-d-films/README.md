# Zack D. Films Voice System (Google AI Studio / Gemini API 3.8 Flash TTS)

Empirically benchmarked playbook, drop-in templates, and broadcast post-processing chain for recreating the **Zack D. Films** YouTube Shorts narration sound using **pure `gemini-3.8-flash-tts` only** (`gemini-3.8-flash-lite-tts` is **banned** and rejected by `cli.ts`; prefer `--backend auto` to try rotating `~/.config/gmn` API keys first with automatic fallback to AI Studio web, or use `--backend api` / `--backend web` directly — STOP/report only if both API keys and web are exhausted).

> **Scope & Honest Ceiling (`N = 50` Corpus, Pure `gemini-3.8-flash-tts`):** Every number below comes from isolating and measuring **50 verified narrated mega-viral Zack D. Films Shorts** (`47` YouTube Shorts `31.6M–72.2M` views, median `39.1M`, plus `3` local clean stems; `N=20 → N=50` drift `<0.15 st`), screening **34/37 English (US) Masculine voices**, running **22 pure `gemini-3.8-flash-tts` ablation/multi-genre takes** via `--backend api`, and running **multiple rounds of independent 2-judge blind ear-tests**.
> - **Overall Style, Cadence & Broadcast Polish Match (Pure `flash-tts` + Post-Chain):** **`~84–85%`** (`Zeno S3` `84.5/100`, `Rasalgethi R1` `84.0/100`, `Puck R1` `80.5/100` — up from `46.0` on the older `Koda` default, a **`+38` point jump**).
> - **Honest Remaining Gap (`~14–16` pts to exact real Zack):** Prebuilt stock voices match Zack's pitch pocket, bright-dry close-mic presence, melodic arches, and jump-cut polish closely, but cannot replicate Zack's exact personal vocal-tract formants or hand-edited visual beat micro-timing. Reaching `95–99%` exact human identity requires licensed voice cloning/replication (paid-key gated and subject to consent/rights).

---

## 1. Drop-In Production Recipes (Start Here)

Run all commands from the repo root. For **`--backend auto`** (recommended for `speak`/`batch`: tries Gemini API with `~/.config/gmn` key-pool rotation + capped exponential backoff on `503`/identical-payload `429`, and falls back automatically to AI Studio Chrome `--backend web` on `--tab` if API exhausts retries), pass `--backend auto --tab tts-zdf`. For pure headless **`--backend api`** (no Chrome, ~6s/take), pass `--backend api`. For **`--backend web`**, run **one TTS tab at a time** (keep `<= 2` active Chrome tabs total across sessions).

### Recipe A — Locked Channel Primary Default (`Rasalgethi` Multi-Block Normal Spoken + Vowel Linger, `t=0.65`)
**Human producer's locked #1 pick (`r4_01_Ras_6blk_normal_spoken` — Round 4 sign-off).** Solves every failure mode discovered across 4 rounds of iterative ear-testing: eliminates 1-block AI announcer flatness, eliminates the `217 WPM` rushed "fast-talk" feel of punchy cues, eliminates fake chuckles/hype/horror-whisper theatrics, and unlocks Zack D. Films' signature **calm, everyday normal-guy delivery (`r4_01`: `117w`, `40.15s`, `174.8 WPM`, and `163–175 WPM` across Round 4 — squarely inside Zack's `157.7–175.9 WPM` `N=84` IQR; `F0 = 146.3 Hz`, `0.34 st` from Zack's `149.2 Hz` `N=50` median; `13.82 st` wave)** that **lands on and gently draws out stressed key words**.

- **Template:** [templates/rasalgethi-multiblock.json](templates/rasalgethi-multiblock.json) *(single take, 4–7 beat-matched calm-normal blocks — **start here**)* | Multi-take multi-block batch: [templates/rasalgethi-batch-multiblock.json](templates/rasalgethi-batch-multiblock.json) *(3 full multi-block takes in 1 `batch` call for F0 selection/comping)* | Legacy 1-block fallback: [templates/rasalgethi-balanced.json](templates/rasalgethi-balanced.json) & [templates/rasalgethi-batch-manifest.json](templates/rasalgethi-batch-manifest.json)
- **Voice:** `"voices": ["Rasalgethi", "Rasalgethi"]` *(repeated in both slots so all blocks stay 1 speaker in ONE request)* | **Model:** `gemini-3.8-flash-tts` *(required; `flash-lite-tts` banned)* | **Temperature:** `0.65`
- **Measured Pace:** **`~163–175 WPM`** post-chain (`--trim-over-ms 320 --target-gap-ms 220`) — budget **`~95–112` spoken words** for a `35–40s` Short (`~82–95` words for `30–34s`).
- **The 4-Pillar Formula Behind `r4_01` (Keep ALL 4 Together):**
  1. **4–7 Calm-Normal Story-Beat Blocks in ONE Contiguous Request (`blocks[]`):** Split the script along its natural story/scene beats (**4–7 blocks**, e.g. 6 blocks for `dreaming-test`, 4 complete-sentence blocks for `skydiver-unconscious` — never force a fixed count mid-sentence) inside a single `scene.json`. Each block gets a short **everyday factual** `style` cue anchored with **`"clear, light bright tone"` on Beat 1** (`clear, normal everyday storytelling, light bright tone, unhurried pace, gently drawing out emphasized words`, `clear conversational explainer`, `calm grounded closing, clear normal voice, downward ending`) so `Rasalgethi` stays in Zack's bright-normal `138–152 Hz` pocket instead of sinking into flat `< 133 Hz` reads — **ZERO emotional hype words** (`no surprised`, `no skeptical`, `no chilling`, `no fast/brisk/tight/urgency/punchy`, `no <chuckle>`).
  2. **Pre-Pausal Vowel Lengthening (`CAPITALIZED` + `...`):** Place `...` immediately after (or right before) 1–2 `CAPITALIZED` key words per sentence (`0–3` per block: `"That NEVER... actually tells"`, `"hold STILL."`, `"start to BLUR..."`, `"single WORD..."`, `"is... BLANK."`, `"might be... FAKE too."`). Neural TTS naturally elongates the stressed vowel before the micro-pause without shouting or over-acting.
  3. **Spoken-Word Rhythm & Natural Pivots:** Use everyday spoken cadence (`"Pinching your arm? That NEVER..."`, `"Instead --"`, `"See, ..."`, `"Wait -- ..."`) and contractions (`isn't`, `can't`, `you're`) rather than uniform 10-word textbook sentences.
  4. **Breath-Preserving Post-Chain (`--trim-over-ms 320 --target-gap-ms 220`):** Standard `260/185 ms` gap trimming shaves off the lingering human feel; raising thresholds to `320/220 ms` (or `300/205 ms` for tighter 36s slots) strips bloated 1s+ raw pauses while preserving the drawn-out emphasis.

```powershell
# Recommended primary take (Rasalgethi multi-block normal spoken via --backend auto):
bun .claude/skills/aistudio-tts/scripts/cli.ts --backend auto --tab tts-zdf speak .claude/skills/aistudio-tts/references/zack-d-films/templates/rasalgethi-multiblock.json --out voice/raw/zdf_raw.wav --timeout 180 --force

# Broadcast post-chain tuned for lingering Zack 163-175 WPM cadence (do NOT squeeze down to 185 ms unless slot is super tight):
python .claude/skills/aistudio-tts/references/zack-d-films/post-process.py voice/raw/zdf_raw.wav voice/takes/narr.wav --preset rasalgethi --trim-over-ms 320 --target-gap-ms 220

# Headless Gemini API only (zero Chrome; rotates ~/.config/gmn keys on gemini-3.8-flash-tts):
bun .claude/skills/aistudio-tts/scripts/cli.ts --backend api speak .claude/skills/aistudio-tts/references/zack-d-films/templates/rasalgethi-multiblock.json --out voice/raw/zdf_raw.wav --force
```

*(Note: If you ever need a super-simple 1-block read, [templates/rasalgethi-balanced.json](templates/rasalgethi-balanced.json) holds the older `m1_steady_story` baseline; expect noticeably flatter cadence than the multi-block primary above.)*

### Recipe B — High-Punch Urgent Shorts Alternative (`Zeno` @ `gemini-3.8-flash-tts`, `S3_Urgent`, `t=0.70`)
**Virtual #1 blind tie (`84.5/100` avg; Judge 1's #1 at `84/100`, unanimous #1 Shorts energy: `Prosody 84.5`, `Polish 87.0`).** Best when you want maximum high-retention viral urgency and sharp forward attack (`F0 = 152.6 Hz` post, `0.40 st` from Zack's `149.2 Hz` `N=50` median). Note: unlike `Rasalgethi`, `Zeno` **needs `S3_Urgent`** — putting `Zeno` on concise `R1_Natural` dropped its blind score by `-8.5` points (`76.0`).

- **Template:** [templates/zeno-primary.json](templates/zeno-primary.json)
- **Voice:** `Zeno` | **Model:** `gemini-3.8-flash-tts` | **Temperature:** `0.70`
- **Measured Pace (`5` genres):** `172–218 WPM` raw -> `181–230 WPM` post-chain — budget **`~95–115` spoken words** for a `30–36s` Short, or swap `"Fast, crisp"` for `"Steady brisk"` if you want `~170–185 WPM`.
- **Style:**
  `Fast, crisp, close-mic American male storyteller, dry fascinated urgency, sharp vocal pops on key nouns, tight jump-cut pacing, zero breathiness, firm falling sentence ends`

```powershell
# Auto (API first with web fallback) or pure --backend api / --backend web:
bun .claude/skills/aistudio-tts/scripts/cli.ts --backend auto --tab tts-zdf speak .claude/skills/aistudio-tts/references/zack-d-films/templates/zeno-primary.json --out voice/raw/zdf_raw.wav --force
```

### Recipe C — Alternative Expressive Multi-Block & Optional Studio Comping (`Zeno` / `Puck` / `comp-takes.py`)
For higher-energy Shorts (`Zeno` [templates/zeno-multiblock.json](templates/zeno-multiblock.json), `t=0.70`, or bright `Puck` `t=0.68`) or when combining the strongest beats from 2–3 `Rasalgethi` takes, run [comp-takes.py](comp-takes.py) to enforce `F0` pitch compatibility (`<= 0.9 st` pairwise span) and splice cleanly at silent troughs before or together with `post-process.py` (see [§1.5 E](#e-mandatory-4-step-post-gen-qa-loop--comp_specjson-format) for `comp_spec.json` format):

```powershell
# Optional Step D (Studio Comping): inspect 3 takes for F0 compatibility (<= 0.9 st pairwise span) and silent beat troughs, then splice + post-process cleanly:
python .claude/skills/aistudio-tts/references/zack-d-films/comp-takes.py inspect voice/raw/take1.wav voice/raw/take2.wav voice/raw/take3.wav --json
python .claude/skills/aistudio-tts/references/zack-d-films/comp-takes.py comp voice/raw/comp_spec.json --out voice/takes/narr.wav --gap-ms 180 --post-preset rasalgethi --trim-over-ms 320 --target-gap-ms 220
```

### Step 2 — Mandatory Broadcast Post-Chain (`+27.0` Blind Polish Gain)
Raw `gemini-3.8-flash-tts` audio arrives quieter (`-17` to `-22 LUFS`, `PLR 15.5–20.0 dB`) with audible `300–1500 ms` breath intakes between blocks/sentences. Run [post-process.py](post-process.py) (requires `python` with `numpy`, `soundfile`, and `ffmpeg` on `PATH`) to tighten oversized breath valleys with `95 ms` sibilant-safe word tails and `20 ms` cosine tapers, then apply 2-pass linear broadcast EQ/compression (`I = -14.1 to -14.8 LUFS`, `TP = -1.5 to -1.3 dBTP`, `LRA = 1.0–2.3 LU`, `PLR = 12.6–13.3 dB`, `+27.0` blind Polish points with zero clipped word tails):

```powershell
# Recipe A (Locked Primary 4-7 Block Lingering Cadence — 163-175 WPM, preserves vowel linger):
python .claude/skills/aistudio-tts/references/zack-d-films/post-process.py voice/raw/zdf_raw.wav voice/takes/narr.wav --preset rasalgethi --trim-over-ms 320 --target-gap-ms 220

# Recipe B / High-Speed Urgent Shorts (tighter jump-cut spacing — 260 -> 185 ms default):
python .claude/skills/aistudio-tts/references/zack-d-films/post-process.py voice/raw/zdf_raw.wav voice/takes/narr.wav --preset zeno
```
*(Default `--preset` is `rasalgethi`; use `--preset rasalgethi` for `Rasalgethi`/`Puck`/`Achird`, `--preset zeno` for `Zeno`, or `--preset koda` if ever using `Koda`. Use `--trim-over-ms 300 --target-gap-ms 205` if a 4–7 block `Rasalgethi` take needs to tuck slightly tighter into a `36–37s` slot. Pass `--no-gap-trim` ONLY when slicing raw silent troughs manually — never ship `--no-gap-trim` directly as final VO because raw `1.2–1.7s` pauses drag pace down to `~134 WPM`.)*

---

## 1.5 Step-by-Step Script-to-Multi-Block Directing Guide (Any Topic)

Use this workflow to adapt **any** Short (skydiving, medicine, physics, dark history, everyday objects) to the locked `r4_01` Zack D. Films delivery without hardcoding phrasing or block counts.

### A. How to Split Any Script into `4–7` Story-Beat Blocks
- **Match natural story/scene beats, NOT a rigid number:** For a standard `75–140` word Short (`~28–50s`), use **4 to 7 blocks** (`1–3` sentences, roughly `10–30` words per block) inside **ONE** `scene.json`. Scale naturally for outlier lengths (`<75w` mini-Shorts: `3–4` blocks; `>140w` 50–60s Shorts: `7–9` blocks). Split ONLY at clean idea or visual-scene transitions — never cut mid-sentence or split a short 2-sentence thought just to hit 6 blocks.
- **Required JSON wiring for 1-speaker multi-block:** Always repeat the voice in both slots (`"voices": ["Rasalgethi", "Rasalgethi"]`), alternate `"speaker": 1, 2, 1, 2, ...` on consecutive blocks (required by AI Studio's alternating speaker UI), keep `temperature: 0.65`, and submit everything in **one single request** (`--backend auto`).
- **Canonical beat-to-`style` map (pick the 4–7 roles your script actually has):**

| Story Beat Role | Typical Size | Locked Calm-Normal `style` Cue (Copy & Adapt Lightly) |
| --- | --- | --- |
| **1. Hook / Claim** | `10–16w` | `"clear, normal everyday storytelling, light bright tone, unhurried pace, gently drawing out emphasized words"` |
| **2. Practical Turn / Setup** | `8–15w` | `"clear conversational explainer, relaxed unhurried pace, clear emphasis"` |
| **3. Cause / Physical Action** | `18–26w` | `"calm factual storytelling, unhurried pace, leaning slightly into and holding key words"` |
| **4. Contrast / Paradox** | `14–22w` | `"clear conversational narrator, measured unhurried pace, subtle lingering weight on contrast words"` |
| **5. Mechanism / Why It Happens** | `22–32w` | `"plain clear explanation, unhurried pace, gently drawing out key stressed words"` |
| **6. Grounded Payoff / Twist** *(final block)* | `20–32w` | `"calm grounded closing, clear normal voice, unhurried, lingering slightly on the final stressed words, clean downward ending"` |

*(If a script has 4–5 beats, drop whichever middle role does not exist—e.g. merge Setup into Hook or omit Contrast. If a script has 7 beats, reuse Role 3 or Role 5's calm style before Role 6's downward closing. Keeping `"clear"` + `"light bright tone"` on Beat 1 prevents `Rasalgethi` from sinking into its flat `< 133 Hz` low-baritone pocket on longer compound sentences — verified in Round 5 `skydiver-unconscious` where plain `"normal"` trapped 4/4 takes at `126–132 Hz` while `"clear, light bright tone"` lifted takes to `137.9–150.9 Hz`. **Never** inject hype/theatrical adjectives like `excited`, `surprised`, `skeptical`, `chilling`, `dramatic`, `urgent`, `fast`, `brisk`, `tight`, `punchy`, or `<chuckle>`.)*

### B. Exact Rules for `CAPITALIZATION`, `...` (Vowel Linger) & `--` (Spoken Pivot)
1. **Which words to `CAPITALIZE` (`1–2` words per sentence — typically `0–3` per block depending on block length; `~8–12` total per 35–40s Short):**
   - **Negators & expectation breakers:** `NEVER`, `NOT`, `ZERO`, `NOBODY`
   - **Core physical / visual action or state words:** `BLUR`, `STILL`, `SNAPS`, `DROPS`, `SLOWED`, `MELTS`
   - **Direct contrast pairs:** `NORMAL` vs `JUNK`, `ALIVE` vs `DEAD`, `FULL` vs `EMPTY`
   - **Final reveal / payoff word:** `BLANK`, `FAKE`, `SURVIVED`, `BROKE`
2. **What NEVER to capitalize:**
   - Function words (`THE`, `OF`, `IN`, `AND`).
   - **3+ consecutive ALL-CAPS words** (`THE WHOLE PAGE TURNS BLANK` triggers shouting/hype instead of calm lingering weight).
   - Every noun in a sentence (if everything is stressed, nothing stands out).
3. **Exact punctuation mechanics (`WORD...` vs `... WORD` vs `--`):**
   - **`WORD...` (`...` right AFTER a CAPS word):** Triggers **pre-pausal vowel lengthening** — the narrator naturally holds/draws out that stressed vowel before a brief beat (`"That NEVER... actually tells"`, `"start to BLUR..."`, `"single WORD..."`, `"actually SLOWS... the body"`). Best for mid-sentence actions, negators, and conditions.
   - **`... WORD` (`...` right BEFORE a final CAPS word):** Creates a calm half-beat suspension right before the payoff (`"and the whole page is... BLANK."`, `"That might be... FAKE too."`). Use sparingly (`1–2` times max near the ending).
   - **Light lowercase clause-pivot `...` (optional):** You can also place `...` lightly after a short lowercase setup phrase before a turn (`"wall sign... or a book"`, `"look back down... and"`, `"breaks bones... but"`), as shown in Examples 1 & 2.
   - **`--` (double dash after a spoken pivot):** Creates a clean conversational turn without sounding scripted (`"Instead -- try reading..."`, `"Wait -- a diner menu..."`).
   - **Avoid `!` exclamation-mark spam:** Exclamation points trigger hyped ad-read pitch spikes that break Zack's calm normal voice; use `?` on rhetorical hooks/twists and `.` + `CAPS + ...` on reveals.
   - **Ellipsis density budget:** Aim for **`5–8` total `...` across a 35–40s Short** (`~1` per block). Cut down to `3–4` dots (like `r4_04`) when you need a tighter `36–37s` runtime; exceeding `12` dots makes delivery sound choppy/halting.
   - **Language scope note:** `CAPS + ...` vowel lengthening and `"clear, light bright tone"` on `Rasalgethi` are empirically verified on **English (US)** Shorts. For **Vietnamese or other languages**, keep `<...>` vocal tags in English (verified), but audition `CAPS + ...` and pitch-lift cues on 1 short test take by ear before scaling to a full batch rather than assuming identical behavior.

### C. Spoken-Word Prep, Verbatim Ref Tests & TTS-vs-Caption Text Separation
- **Production Shorts (clean-room script via `rewrite-script`):** Write for the ear before building `scene.json` — use natural contractions (`isn't`, `can't`, `you're`, `doesn't`), mix short hooks/clauses with medium sentences, and start beat turns with everyday pivots (`"Instead --"`, `"See,"`, `"Wait --"`, `"Still,"`, `"Turns out,"`). Target **`~95–102` words for a `35s` Short** or **`~105–112` words for a `38–40s` Short** at Zack's `~163–175 WPM` pace.
- **Verbatim reference-script audition (user asks to keep exact ref wording):** Do **not** rewrite, paraphrase, or add/remove spoken words; apply ONLY natural `4–7` beat block splitting + `CAPS` + `...` / `--` punctuation + the calm-normal `style` map above. *(Normalizing written numerals, years, and acronyms into their spoken equivalents in TTS `text` — e.g. `"14,000"` → `"fourteen thousand"`, `"3D"` → `"three-D"` — still applies so TTS pronounces the exact spoken words cleanly.)*
- **Keep TTS directing text separate from Caption / `text.json` / `voice:align` text:** Always treat `scene.json` / `manifest.json` `text` as the **TTS directing script** (`CAPS`, `...`, `--`, `"fourteen thousand"`, `"three-D"`). Keep subtitles (`src/timeline/text.json`) and alignment transcripts clean — strip directing `CAPS`, `...`, and `--` dashes and preserve normal display formatting (`"14,000"`, `"3D"`, `"GTA 6"`) so captions never inherit raw TTS markup.

### D. Concrete Before → After Examples (Verified `r4_01`, Cross-Topic & Verbatim Ref)

**Example 1 — Verified Producer Winner (`r4_01_Ras_6blk_normal_spoken`, `117w`, `40.15s`, `174.8 WPM`, `146.3 Hz`):**
- *Before (flat 1-block textbook script, sounded monotone/robotic):*
  `Pinching your own arm never tells if you're awake. Instead, check a wall sign or book. Lines in a dream never hold still for long. The second those shapes blur, you jump straight up in bed. Still, a diner menu can seem fine at first, even when the ink is pure junk. Your mind never reads a single line. It just tricks you into thinking you did. Little hints inside the diner paint a big plate of pasta. Look back down, and the whole page turns blank. If your head can fake a full hot meal, waking up in your own bed might be fake too.`
- *After (6 calm-normal blocks in ONE `scene.json`, `voices: ["Rasalgethi", "Rasalgethi"]`, `t: 0.65`):*
  - Block 1 (`speaker: 1`, Beat 1 style): `"Pinching your arm? That NEVER... actually tells if you're awake."`
  - Block 2 (`speaker: 2`, Beat 2 style): `"Instead -- try reading a wall sign... or a book."`
  - Block 3 (`speaker: 1`, Beat 3 style): `"See, letters in a dream just can't hold STILL. And the second those shapes start to BLUR... you jolt STRAIGHT up in bed."`
  - Block 4 (`speaker: 2`, Beat 4 style): `"Wait -- a diner menu can look totally NORMAL at first, even when the ink is pure JUNK."`
  - Block 5 (`speaker: 1`, Beat 5 style): `"Your brain isn't reading a single WORD... it just TRICKS you into thinking it did. Little clues around the diner paint a whole plate of pasta."`
  - Block 6 (`speaker: 2`, Beat 6 style): `"Then you look back down... and the whole page is... BLANK. So if your mind can fake a FULL, hot meal -- waking up in your own bed? That might be... FAKE too."`

**Example 2 — Adapting to a Brand-New Topic (5-Block Rewritten Skydiving Survival — shows flexible block count, NOT hardcoded 6):**
- Block 1 (`speaker: 1`, Beat 1 Hook style): `"When a skydiver pulls the cord, the main chute doesn't ALWAYS... open."`
- Block 2 (`speaker: 2`, Beat 3 Action style): `"Instead -- tangled lines lock the canopy shut, and the backup chute can twist RIGHT... into it."`
- Block 3 (`speaker: 1`, Beat 4 Contrast style): `"At that speed, hitting open ground should be INSTANT... game over."`
- Block 4 (`speaker: 2`, Beat 5 Mechanism style): `"See, crashing through thick pine branches actually SLOWS... the body down piece by piece. Each snapping limb absorbs part of the impact before the ground ever hits."`
- Block 5 (`speaker: 1`, Beat 6 Closing style): `"It still breaks bones... but that cushion is the only reason some skydivers walk away... ALIVE."`

**Example 3 — Verified Round 5 Verbatim Reference-Script Winner (`films/skydiver-unconscious`, 94w exact ref transcript, 4 complete-sentence blocks, `take 5` `35.15s` / `160.5 WPM` / `137.9 Hz` — ZERO added pivots, ZERO rewritten words):**
- *Original ref transcript (`ref.mp4`, `34.25s`, `164.7 WPM`):* `"She jumped from a plane with a group of skydivers, but as they fell, one accidentally drifted towards her, and before she could get away, his leg slammed into her helmet, knocking her unconscious. She began spinning toward the ground while a third skydiver raced down after her, but he couldn't catch her because he had to open his own chute, leaving her falling alone. But then, she suddenly woke up, and with only seconds to react, she managed to pull her parachute. It was still a pretty rough landing, but she did survive."`
- *Directing blocks (`voices: ["Rasalgethi", "Rasalgethi"]`, `t: 0.65`, `"clear, light bright tone"` on Beat 1 to prevent `< 133 Hz` flatness; exact 94 words preserved — if a ref has numerals/acronyms like `"14,000"` or `"3D"`, normalize those to `"fourteen thousand"` / `"three-D"` in TTS `text`):*
  - Block 1 (`speaker: 1`, Beat 1 `"clear, normal everyday storytelling, light bright tone, unhurried pace, gently drawing out emphasized words"`): `"She jumped from a plane with a group of skydivers, but as they fell, one accidentally drifted towards her, and before she could get away, his leg SLAMMED... into her helmet, knocking her... UNCONSCIOUS."`
  - Block 2 (`speaker: 2`, Beat 4 `"clear conversational narrator, measured unhurried pace, subtle lingering weight on contrast words"`): `"She began SPINNING... toward the ground while a third skydiver raced down after her, but he COULDN'T... catch her because he had to open his own chute, leaving her falling... ALONE."`
  - Block 3 (`speaker: 1`, Beat 5 `"plain clear explanation, unhurried pace, gently drawing out key stressed words"`): `"But then... she suddenly woke up, and with only SECONDS... to react, she managed to pull her PARACHUTE."`
  - Block 4 (`speaker: 2`, Beat 6 `"calm grounded closing, clear normal voice, unhurried, lingering slightly on the final stressed words, clean downward ending"`): `"It was still a pretty ROUGH landing... but she DID survive."`
- *Why this exact setup won Round 5:* Plain `"normal, calm"` trapped 4/4 takes at `125.7–131.9 Hz` (`take 1` matched ref duration to `0.05s` at `34.30s` yet sounded flat/monotone — rejected by producer). Switching Beat 1 to `"clear, light bright tone"` immediately lifted takes to `137.9 Hz` (`take 5`, `35.15s`, `320/220 ms` — **producer #1**, seamless flow) and `150.9 Hz` (`take 6 tight`, `36.90s`, `260/185 ms` — **producer #2**, bright pitch, slightly more paused).

### E. Mandatory 4-Step Post-Gen QA Loop & comp_spec.json Format
1. **Generate `2–3` takes via `--backend auto`** (~6s/take, zero Chrome unless web fallback triggers).
2. **Inspect `F0` & troughs (`comp-takes.py inspect`):** Pick a smooth, continuous take inside Zack's bright-normal **`138–152 Hz`** pocket (`~160–175 WPM` after post-chain). **Reject flat `< 133 Hz` takes even if duration matches the ref** (Round 5 `skydiver-unconscious` proved `126.3 Hz` / `34.30s` sounded too even and lacked Zack's crisp stress; smooth `137.9 Hz` / `35.15s` beat both `126.3 Hz` and a slightly more paused `150.9 Hz` / `36.90s` take). If takes roll `< 135 Hz`, make sure Beat 1 includes `"clear, light bright tone"`. If one beat slurs or drags, comp ONLY takes within **`<= 0.9 st` pairwise `F0` span** (enforced identically by both `inspect` and `comp`) at `>= 160 ms` silent troughs (`troughs[].mid_sec` from `inspect --json`).
3. **Run breath-preserving post-chain:** `post-process.py --preset rasalgethi --trim-over-ms 320 --target-gap-ms 220` (or `300/205` to trim ~1s for strict `36–37s` timelines; when comping, you can pass `--post-preset rasalgethi --trim-over-ms 320 --target-gap-ms 220` directly to `comp-takes.py comp`).
4. **Listen directly (`read_file` on WAV):** Confirm zero consonant slurs, zero unwanted chuckles/hype, natural vowel draw on stressed words, and intact sibilant word tails before running `voice:align` / `voice:assemble`.

Example `comp_spec.json` for `comp-takes.py comp` *(relative `path` entries resolve relative to `comp_spec.json`'s parent directory; omit `end_sec` or set `null` to splice through end of file)*:

```json
{
  "segments": [
    { "path": "take1.wav", "start_sec": 0.0, "end_sec": 14.25 },
    { "path": "take2.wav", "start_sec": 14.40, "end_sec": null }
  ]
}
```

### F. Multiple Requests (Each Containing Multiple Blocks): Audition Pools vs Long-Form (`> 60s`)
Never confuse **multi-block inside 1 request** with **multiple separate requests** — follow these 3 strict rules:
1. **Shorts (`<= 60s`) — NEVER split one Short into sequential per-sentence/per-scene requests:** Proven failure (`03` vs `09` in [eval-report.md §6](eval-report.md)) — splitting beats into separate HTTP calls breaks cross-sentence prosody, jumps pitch/energy, inflates runtime (`31.89s -> 37.02s`), and drifts late beats into slow ASMR whispers. Every single take of a Short must contain ALL `4–7` blocks inside ONE request.
2. **Shorts (`<= 60s`) — Multi-take audition pool (2–3 full multi-block requests of the SAME Short):** Use [templates/rasalgethi-batch-multiblock.json](templates/rasalgethi-batch-multiblock.json) (`"voices": ["Rasalgethi", "Rasalgethi"]`, replacing take-level `text`/`style` with `blocks[]` on each `takes[]` entry) and run:
   ```powershell
   bun .claude/skills/aistudio-tts/scripts/cli.ts --backend auto --tab tts-zdf batch .claude/skills/aistudio-tts/references/zack-d-films/templates/rasalgethi-batch-multiblock.json --timeout 180 --force
   ```
   *(If looping separate `speak` commands on identical JSON instead of `batch`, pause `~2–3s` between calls — `--backend auto` also applies automatic exponential backoff + web fallback if Google's identical-payload QPS `429` triggers.)* Then run `comp-takes.py inspect` to reject `< 133 Hz` flat reads, pick the smoothest `138–152 Hz` take, or comp beats within `<= 0.9 st` pairwise span.
3. **Long-form videos (`> 60s`, e.g. 2–5 min explainers/docs) — Chaptered multi-block requests (`30–45s` per request):** Split the script at major chapter/section boundaries into contiguous **`30–45s` chapters (`~75–120` words each)**, and structure **each chapter as its own `3–6` block `takes[].blocks[]` entry** inside a single `batch` manifest with identical frozen `"voices": ["Voice", "Voice"]`, `temperature`, and Beat 1 tone anchor (`"clear, light bright tone"` for `Rasalgethi` or frozen `Cruz` style for deep documentaries). After generating all chapters, run `comp-takes.py inspect chapter_01.wav chapter_02.wav ...` across every chapter — verify all chapters sit inside **`<= 0.9 st` pairwise `F0` span**, and regenerate ONLY any outlier chapter that drifts in pitch/timbre instead of re-recording the whole video.

---

## 2. Empirical Zack D. Films Vocal DNA (`N = 50` Verified Narrated Viral Shorts)

Measured across **47 isolated top-viral Shorts** (`31.6M–72.2M` views, median `39.1M`, separated with `UVR-MDX-NET-Inst_HQ_3.onnx`) plus **3 local clean stems** (`50/50` verified narrated; `N=20 → N=50` drift `<0.15 st` — see full 50-video table in [eval-report.md](eval-report.md)).

| Acoustic / Prosodic Dimension | `N = 50` Viral Median | IQR (`p25–p75`) / Full Range | Production Implication |
| --- | --- | --- | --- |
| **Pitch Center (`F0` median)** | **`149.2 Hz`** | IQR `143.1–155.4 Hz` (`134.2–163.5 Hz`) | High-baritone / low-tenor US male; never deep bass (`<120 Hz`). |
| **Melodic Excursion (`p10–p90`)** | **`16.64 st`** | IQR `16.19–17.17 st` (`14.0–18.0 st`) | Strongly undulating pitch wave—NOT flat monotone! |
| **Sentence-Ending Pitch Slope** | **`-3.96 st`** | IQR `-5.62 to -2.87 st` (**`48/50` = 96% negative**) | Decisive downward declarative closes; almost zero uptalk. |
| **Spectral Centroid (24 kHz)** | **`2,826 Hz`** | IQR `2,533–2,976 Hz` (`2,316–3,284 Hz`) | Dry close-mic condenser cut with clean upper-mid bite. |
| **Band Balance (`80–250` / `2–5 kHz`)** | **`44.5%` / `1.79%`** | Low IQR `39.0–49.3%` · Pres IQR `1.46–2.03%` | Warm chest foundation + crisp nasal-mask presence, scooped `300–400 Hz` mud. |
| **Inter-Clause Pause Median** | **`145 ms`** | IQR `130–174 ms` (`105–210 ms`) | Hyper-edited jump-cut tightness; virtually zero audible inhales. |
| **Loudness Range (`LRA`)** | **`2.15 LU`** | IQR `1.80–2.50 LU` (`1.2–3.9 LU`) | Tight `3:1` broadcast vocal leveling so quiet tails survive phone speakers. |
| **Peak-to-Loudness (`PLR`)** | **`11.4 dB`** | IQR `10.8–12.1 dB` (`8.1–12.9 dB`) | Punchy transients with healthy headroom—never brickwall-crushed. |
| **Spoken Pace (`WPM`, catalog)** | **`168.1 WPM`** (`N=84`) / **`165.0 WPM`** (`N=12` in-corpus) | IQR `157.7–175.9 WPM` | Brisk & crisp without rushing/blurring (`>=215 WPM` risks consonant slurs). |

---

## 3. Pure `gemini-3.8-flash-tts` Rules, Traps & Pro Tips (Verified by Ablation)

### Critical `style` & `temperature` Traps to Avoid
1. **NEVER use `"deadpan"` in `style`:** Re-verified on pure `gemini-3.8-flash-tts` via API (`Ras_Deadpan_t70` dropped `F0` to **`121.8 Hz`**, **`3.51 st` below Zack**, dead last acoustically at `23.5%`; earlier Round 2 dropped `Zeno` `-4.4 st` too). Use **`"dry, fascinated"`** or **`"clear, curious"`** instead.
2. **Don't over-stuff `style` on `Rasalgethi` (17 words beats 35 words by `+19.0` blind pts!):** On pure `gemini-3.8-flash-tts`, the 35-word `Goldilocks` directive stack (`B2`, `65.0`) caused halting, overly theatrical mid-clause pauses (`"fiber ... from a vegetable"`, `"break down ... in acid"`), whereas concise 17-word `R1_Natural` (`B6`, `84.0`) flowed effortlessly. Match style density to the voice: **`Rasalgethi` & `Puck` shine on concise `R1_Natural`**, while **`Zeno` shines on `S3_Urgent`** (`84.5` vs `76.0` on `R1_Natural`).
3. **Never omit `style` completely (`style: ""`) for Zack Shorts:** Empty `style: ""` on `Rasalgethi` dropped `F0` to `132.0 Hz` (`-2.1 st`), accelerated raw pace to `210 WPM` (`223 WPM` post), and widened raw `LRA` to `3.7 LU` (vs `1.6–2.3 LU` directed).
4. **Watch `"Shorts"` in `style` on `Rasalgethi`:** Adding `"Shorts"` to `Goldilocks` shaved `2.15s` raw (`+13 WPM` faster) and thinned `80–250 Hz` chest warmth from `15.5%` down to `11.3%`. Use `"unhurried pace"` on the locked multi-block `r4_01` recipe (or `"steady conversational pace"` on the faster 1-block `R1_Natural` recipe).
5. **Lock `temperature` at `0.65` (`Rasalgethi`/`Puck`) or `0.70` (`Zeno`) — avoid `>= 0.75` for fast Shorts:**
   - **`0.65` (Locked Recipe A):** Sweet spot for `Rasalgethi`/`Puck` — `84.0/100` blind, `88.5` articulation, zero slurs.
   - **`0.70` (Locked Recipe B):** Sweet spot for `Zeno` (`84.5/100`).
   - **`0.50`:** Ultra-safe articulation (`147.4 Hz` on `Rasalgethi`), slightly less expressive (`13.9 st`). Use only if a technical tongue-twister keeps slurring.
   - **`0.75–0.85`:** Directly triggered an L→R consonant slur on `Rasalgethi` (`"steadily"` → `"stedery"`, caught by both blind judges, `-17.0` blind pts!). Avoid `>= 0.75` for fast factual Shorts.

6. **On Recipe A (`Rasalgethi` calm-normal Shorts), avoid speed-trigger words & over-acting cues (`fast`, `brisk`, `tight`, `urgency`, `punchy`, `surprised`, `chilling`, `<chuckle>`):**
   - Speed cues pushed `Rasalgethi` up to **`216.9 WPM`** (`iter13`), sounding rushed ("liến thoắng") compared to Zack's measured **`157.7–175.9 WPM` IQR** (`168.1` median). *(Note: Recipe B/C `Zeno` intentionally uses energy cues only when opting into faster `181–230 WPM` urgent Shorts.)*
   - Emotional/gimmick cues (`<chuckle>`, `surprised`, `chilling`, `amused`) felt performative and broke Zack's signature **normal, calm, everyday factual** tone (see `PL-005`). Keep Recipe A `style` strictly plain-human (`normal, calm everyday storytelling, unhurried pace, gently drawing out emphasized words`).
7. **Don't over-squeeze `post-process.py` pauses when using lingering vowel stress:** Aggressive `260 -> 185 ms` trimming cuts away the breathing space that makes drawn-out stressed words feel natural. Pair 4–7 block lingering scripts with **`--trim-over-ms 320 --target-gap-ms 220`** (or `300/205 ms` for tighter 36s timelines); conversely, `--no-gap-trim` leaves raw `1.2–1.7s` TTS pauses untouched (`52.3s` / `134.2 WPM`, way too slow).

### Practical Workflow Tricks & Future Iteration Guide for AIs
- **Use `CAPS + ...` (pre-pausal lengthening) for Zack's "stress & hold the vowel" delivery:** Putting `...` immediately after a `CAPITALIZED` content word (`"start to BLUR..."`, `"hold STILL."`, `"single WORD..."`, `"is... BLANK."`) triggers natural vowel elongation before the micro-pause without shouting or SSML. Use 1–2 anchors per sentence (`0–3` per block; too many `...` slows flow — reduce to 3–4 key words if you need a tighter `36–37s` runtime).
- **Never split a Short into separate per-sentence/per-scene API calls:** Always use multi-block `blocks[]` inside **ONE request** (`"voices": ["Voice", "Voice"]`) so the model keeps cross-sentence context; separate requests reset opening energy and cause late blocks to drift into slow ASMR whispers (`03` vs `09` in [eval-report.md §6](eval-report.md)).
- **Generate 2–3 quick takes on `--backend auto` to beat stochastic `F0` variance, reject `< 133 Hz` flat takes, and prioritize smooth `138–152 Hz` flow (comp only within `<= 0.9 st` pairwise span):** Even on the locked multi-block `Rasalgethi` `t=0.65` recipe, individual takes drift between `~124 Hz` and `~161 Hz`, and plain `"normal, calm"` can sink `< 133 Hz` on longer 30w compound blocks (`skydiver-unconscious` Round 5: 4/4 plain takes hit `126–132 Hz` and sounded flat even at exact `34.30s` timing). Anchoring Beat 1 with **`"clear, light bright tone"`** lifts takes into **`138–152 Hz`** without hype. When choosing between bright takes, follow this **3-step ear priority**: (1) reject `< 133 Hz` flat reads regardless of WPM; (2) inside `138–152 Hz`, prefer smooth continuous flow at `~160–175 WPM` with `320/220 ms` (`take 5` `137.9 Hz` / `35.15s`) over slightly higher `F0` with extra internal pauses (`take 6 tight` `150.9 Hz` / `36.90s`); (3) if one beat still needs rescue, comp matching takes (`<= 0.9 st` pairwise span) at `>= 160 ms` silent troughs via `comp-takes.py`.
- **How to iterate further from `r4_01` (future AI roadmap):**
  1. *Fine-tune ellipsis density per script length:* `r4_01` (117w spoken, `40.15s`, `174.8 WPM`) vs `r4_04` (107w lighter dots, `38.32s`, `167.5 WPM`) vs `r4_06` comp (107w, `36.98s`, `173.6 WPM`) — trim script to `~95–102` words when targeting a strict `35s` Short at `~168–174 WPM`.
  2. *Test custom Voice Design (`voice-create design`, paid key) or ElevenLabs v4 / Speech-to-Speech:* If pushing past pure stock `Rasalgethi`'s ~85–90% ceiling toward 95%+ bespoke channel identity, keep this exact multi-block spoken + `CAPS + ...` script blueprint and test `voice-create design` ([templates/voice-design-paid-optional.md](templates/voice-design-paid-optional.md)) or ElevenLabs v4 (`scripts/voice/genvoice.ts`).
  3. *Expand cross-genre validation beyond `dreaming-test` & `skydiver-unconscious`:* Round 5 validated the 4-block verbatim workflow on `skydiver-unconscious` (`94w`, `take 5` `137.9 Hz` / `35.15s` & `take 6` `150.9 Hz` approved); test anatomy, physics, dark history, and wholesome Shorts next to confirm `138–152 Hz` + `160–175 WPM` stability with `"clear, light bright tone"`.
- **Never trust acoustic stats without listening (`read_file` on WAV):** In Round 2, `Achird_S3_t70` (`#1` acoustically at `39.5%`, `F0 149.2 Hz`) and `Ras_Gold_NoShorts_t70` (`#2` acoustically at `38.9%`, `F0 149.3 Hz`) ranked `#5` (`71.0`) and `#7` (`65.0`) in blind ear-tests because acoustic summaries miss fast `<260 ms` audible inhales (`Achird`) and halting theatrical phrasing (`Goldilocks`).
- **Skip `<short pause>` tags & anchor causal pivots cleanly:** Use commas (`,`), periods (`.`), `--` after spoken pivots (`"Instead --"`, `"Wait --"`), and `CAPS + ...` vowel-linger markers (see [§1.5 Directing Guide](#15-step-by-step-script-to-multi-block-directing-guide-any-topic)) — `<short pause>` bloats gaps against Zack's `145 ms` jump-cut DNA.
- **Spell spoken numbers, years & acronyms:** Write `"nineteen oh four"`, `"forty-five"`, `"three-D"`, `"GTA six"` in TTS `text` while keeping numerals in captions. Use phonetics or `/IPA/` for tricky proper nouns, and always check fast cluster endings (`tract`, `fact`, `steadily`, `your gut`) by ear.

---

## 4. When to Choose Each Voice (Quick Picker — Pure `gemini-3.8-flash-tts`)

| Situation | Recommended Voice & Recipe | Why |
| --- | --- | --- |
| **Default Channel Short (Locked Primary — Producer Sign-Off `r4_01`)** — calm, normal everyday Zack delivery (`~163–175 WPM`), subtle vowel-lingering stress, zero hype/chuckles | **`Rasalgethi`** @ `gemini-3.8-flash-tts` (`rasalgethi-multiblock.json`, 4–7 beat-matched calm-normal blocks — 6 in `r4_01` — + `CAPS + ...`, `t=0.65`, + `post-process.py --trim-over-ms 320 --target-gap-ms 220`) | Producer-locked #1 pick (`r4_01_Ras_6blk_normal_spoken`: `117w`, `40.15s`, `174.8 WPM` — `163–175 WPM` across Round 4, inside Zack's `157.7–175.9 WPM` IQR; `146.3 Hz`, `13.82 st`); beats 1-block announcer flatness, beats `217 WPM` rushed takes, and matches Zack's normal-guy factual weight with zero theatrical gimmicks. |
| **High-punch urgent viral Short** (shock, physics, survival, fast hook) | **`Zeno`** @ `gemini-3.8-flash-tts` (`zeno-primary.json`, `S3_Urgent`, `t=0.70`, + `post-process.py`) | Virtual #1 blind tie (**`84.5/100`**, Judge 1 #1 at `84`), unanimous #1 Shorts energy (`Prosody 84.5`, `Polish 87.0`). Must pair with `S3_Urgent`, not `R1_Natural`. |
| **Bright, slightly reedy Backup #3** | **`Puck`** @ `gemini-3.8-flash-tts` (`R1_Natural`, `t=0.65`, + `post-process.py --preset rasalgethi`) | Unanimous blind #3 (**`80.5/100`**); closest bright-reedy upper-mid color (`86` J2) and strong human feel (`88` J1). Check final clause for micro-hitches. |
| **AI Studio web quota / API transient 503 or QPS limit** | Use **`--backend auto`** (`~/.config/gmn` key pool first with capped exponential backoff, automatic fallback to AI Studio web) or switch explicitly between `--backend api` and `--backend web`; if both are exhausted, **STOP & report** (**NEVER** use `flash-lite-tts`) | `--backend auto` runs the exact same JSON templates over `/v1beta/interactions` without poisoning key cooldowns on identical-payload QPS 429s and falls back seamlessly to web if retries exhaust. `gemini-3.8-flash-lite-tts` is banned and rejected by `cli.ts`. |
| **Watch-out / Demoted (#4)** | **`Achird`** (`71.0/100` blind on `S3_Urgent`) | Strong acoustic match (`149.2 Hz`), but takes loud fast `<260 ms` inhales that bypass `post-process.py` gap-trim (`Polish 56.5`). Prefer `Rasalgethi`, `Zeno`, or `Puck`. |
| **Avoid for Zack D. Films** | `Koda`, `Varo`, `Fenrir`, `Cruz`, `Ludo` | `Koda` (`46.0`) & `Varo` (`46.0`) are too soft/audiobook-breathy; `Cruz`/`Ludo` (`96–105 Hz`) are too deep/documentary-heavy for Zack's `149 Hz` register. |

---

## 5. Files in This Pack

- [eval-report.md](eval-report.md) — Full `N = 50` corpus table, `N=20 → N=50` stability check, 34-voice screening, 22 pure `gemini-3.8-flash-tts` ablations & 5-genre matrix, and 2-judge blind ear-test tables.
- [post-process.py](post-process.py) — Production Python/FFmpeg post-TTS script (sibilant-safe gap tightening + 2-pass linear broadcast EQ/compression).
- [comp-takes.py](comp-takes.py) — Multi-take F0/trough inspector and F0-guarded studio comping splicer (`inspect` / `comp`, unified `<= 0.9 st` pairwise F0 guard, optional `--post-preset` with `--trim-over-ms` / `--target-gap-ms` passthrough).
- [test_post_process.py](test_post_process.py) & [test_comp_takes.py](test_comp_takes.py) — Behavioral regression tests (`python -m unittest discover -s .claude/skills/aistudio-tts/references/zack-d-films -p "test_*.py"`).
- [templates/rasalgethi-multiblock.json](templates/rasalgethi-multiblock.json) — **Locked Channel Primary** single-take multi-block calm-normal spoken `speak` template (`Rasalgethi`, Recipe A, 4–7 beat-matched blocks — 6 in template, `t=0.65`, `"clear, light bright tone"`, `CAPS + ...`).
- [templates/rasalgethi-batch-multiblock.json](templates/rasalgethi-batch-multiblock.json) — **Locked Channel Primary** 3-take multi-block `batch` manifest template (`Rasalgethi`, `"voices": ["Rasalgethi", "Rasalgethi"]` + `blocks[]` per take for 1-command F0 pool audition & comping).
- [templates/rasalgethi-balanced.json](templates/rasalgethi-balanced.json) — Legacy 1-block `speak` fallback template (`Rasalgethi` `m1_steady_story`; flatter than Recipe A).
- [templates/rasalgethi-batch-manifest.json](templates/rasalgethi-batch-manifest.json) — Legacy 1-block multi-take `batch` manifest template (`Rasalgethi`; prefer `rasalgethi-batch-multiblock.json` for multi-block Shorts/chapters).
- [templates/zeno-primary.json](templates/zeno-primary.json) — Ready-to-run 1-block high-punch urgent `speak` template (`Zeno`, Recipe B, `S3_Urgent`, `t=0.70`).
- [templates/zeno-multiblock.json](templates/zeno-multiblock.json) — Ready-to-run 4-block expressive human arc `speak` template (`Zeno`, Recipe C, `t=0.70`).
- [templates/voice-design-paid-optional.md](templates/voice-design-paid-optional.md) — Optional paid-key `voice-create design` prompt derived from the `N = 50` acoustic DNA.
