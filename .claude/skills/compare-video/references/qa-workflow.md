# Scene and Full-Film QA Workflow

Use this optional preset when the request calls for the existing 15 FPS still-frame QA workflow. The chat request can override its scope, settings, review steps, and stopping criteria.

Use timecoded image batches for every AI-assisted visual comparison, from scene dailies through the final whole-film review. Use local audio checks and native-frame evidence to make fix and pass decisions.

## Review Gate & Iterative QA Loop

Run external AI review when delegated. Review each scene as soon as its render is ready.

In `mc-films`, `bun run reference compare <ref> <draft>` adds local `Look per shot` estimates after `bun run media setup camera`. Use them to locate frames for verification. Use `bun run render stills --check pops:<from>,<to>` to inspect scene movement. `bun run render final` runs that check over the whole film before encoding.

| Step | Action | Evidence |
| --- | --- | --- |
| 1. Render | Use physical motion blur when whips or fast moves matter. In `mc-films`, use `--samples 8` or `--samples 16`. | Versioned scene or film render |
| 2. Package | Run `bun run reference frames <ref> <render> --batch-size 150` from the film directory. Use `--start` for a standalone scene or `--range` for a shared film-time window. Span and chunk exports auto-align. | Synced REF/OURS JPEGs with burned film clock, sampled at 15 fps |
| 3. Review | Follow the [AI Studio recipe](stills-field-audit.md#recipe). Upload one list per fresh chat through `--batch --files-from` with `gemini-4-hydrogen`, `--thinking High`, `--media High`, and `--tool search=off`. State the layout and use [one scope per prompt](stills-field-audit.md#prompt-template) for detailed audits. Use the overview prompt for a quick scan. | Timestamped visual findings with evidence from both panels |
| 4. Check coverage | Save each report beside its list. Recover partial answers from the same chat or retry smaller windows using the same model. For a whole-film review, process all lists and merge verified findings by film time. Mark missing or failed windows and requested fields pending. | Coverage of all requested windows and fields |
| 5. Verify & triage | Check reported defects on the reviewed source frames with `sheet` or engine stills. Use a short `--fps native` export for a cut or pop. Apply creator notes and intentional style choices, then classify each finding as a verified defect, intentional adaptation, intentional override, or false positive. | Prioritized ledger of verified defects |
| 6. Fix & recheck | Re-render and review affected spans, then review the whole film in image batches for final QA. Listen to both soundtracks locally and verify sync against the picture. Use `earshot` and FFmpeg `ebur128`, `silencedetect`, dual-mono and `aphasemeter` checks where relevant. | Verified pass or escalated stall report |

Use the image evidence for visual claims. Record audio findings from the local listening and measurement pass.

## Judge Fairly

For a vote or a score between versions of our own frame, with or without a reference. **Measured** results are NVlabs/nanolize's, with AI judges on its own films; the other rules are practice from there and from MengTo/Skills.

| Rule | How | Why |
| --- | --- | --- |
| Test the judge first | Show it, unnamed and one at a time, at least three photographs and three renders with visible faults. One wrong answer and its verdict on ours counts as "not judged" | A judge that guesses gets all six right once in 20 times; one that calls everything a photograph is found out |
| Do not trust one pair | Render each version two or three times, or from several cameras, and count votes over all of them | **Measured**: identical settings run twice were preferred 85:15, 5:95 and 78:22 |
| Keep the judge blind and new | The judge did not build it and gets the pictures, the question and what to ignore, never the reasons or the round number | Whoever knows the fix sees the fix |
| Hold everything else still | Freeze camera, seconds and size, and keep the first version and the last accepted one | Otherwise the vote is about the framing |
| Score, then pair | Light, grounding, material, form and composition, 0-2 each. When two versions are within a point, stop scoring: name the pictures X and Y, shuffle them per view, keep the key in another folder and ask for a winner per view | Scores drift by about a point between judges |
| Two judges only when asked for | One new reviewer a round is the rule in this repository. If the creator wants two, the lower score counts | The kinder one tends to miss what the other saw |
| One change a round | Change one part, compare, and go back if it is worse, even when a number rose | Three "improvements" in one of MengTo's projects raised the number and spoiled the picture |
| Change the experiment, not the amount | When a flaw survives two similar fixes, write one cause, one change and one observation that would prove the cause wrong, and test that | A third bigger dose of the wrong fix hides the cause |
| Replace what stays stuck | No gain in three rounds: stop tuning and swap the part built in code for a scan or a real model, or report the rebuild it needs | Tuning cannot add what the part does not have |
| Can it pass at all? | Put at most one of ours among four pictures of the same kind of place, all the same size and compression, and ask which is the render, "none" allowed | **Measured**: none of 126 frames passed at first sight, so use it for the distance left, not as a gate |

How to word a finding so that it can be fixed: `bun run skills get core --ref review`, "Name what gives it away".

## Stopping Rules

| Rule | Condition | Action |
| --- | --- | --- |
| Verified PASS | All requested windows covered, 0 verified Blockers and fewer than 2 verified Majors | Pass and stop |
| Progress | Verified defects remain and counts are dropping | Fix and review the affected spans |
| Stall | Two consecutive rounds fail to reduce the verified Blocker count, or a verified defect survives two fix attempts | Report the frame evidence and suspected cause |

## Scope & References

Use paired REF/OURS comparison for a remake with a matching reference. For original work, use the production skill's visual review against its own storyboard and craft targets.

| Path | Purpose |
| --- | --- |
| [references/stills-field-audit.md](stills-field-audit.md) | Current packaging, upload, recovery, and visual prompts |
| [references/prompt-design.md](prompt-design.md) | Historical experiments and measured still-frame results |
| [references/eval-baseline.json](eval-baseline.json) | Historical model and transport baselines |
