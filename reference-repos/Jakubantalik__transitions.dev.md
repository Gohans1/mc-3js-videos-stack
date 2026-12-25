# Jakubantalik/transitions.dev

**Verdict: take parts, as numbers only.** Blood already has the animation system. A few timing rules are useful for Blood Studio. The library itself is CSS and may not be passed on.

## What it is

66 ready-made interface animations for web pages, 51 of them free, with skills that let an AI apply them.

## What carries over to Blood Studio

Blood's `ui.motion` has named springs with separate entering and leaving speeds: `SWIFT` is 0.20 s in and 0.15 s out, `GLIDE` 0.28 and 0.23, and there are `SETTLE`, `MORPH`, `POP` and others. That already does the job of the CSS timing values. Do not add a second set of durations.

What the springs do not say, in our own words:

| Rule | Value |
| --- | --- |
| Closing is faster than opening, never waits and never bounces | menu or dialog about 250 ms in, 150 ms out |
| Things grow from almost full size | dialog 0.96, menu 0.97, tooltip 0.98 |
| Things travel a short way | 4 to 12 pixels |
| Items that appear one after another | 40 ms apart, under 300 ms in all |
| A tooltip waits before it shows | about 80 ms |
| Someone who asked for less motion gets none of the travel | always |

These belong in the polish running on `t3/blood-studio-visual-overhaul`, as a list to check against. They must not touch Live Studio, which has to behave exactly as before.

## What we leave out

- All CSS, React and TypeScript code: Blood draws natively.
- The skills `transitions-dev`, `transitions-polish`, `transitions-ds` and `transitions-ui-generation`, and the refine tools. They write CSS. The licence also forbids passing on the library, so copying them into a shared repository is a risk.
- Blur before an element appears. I did not find out whether Blood can do it.
- The paid tier, account and command line.

## Weight

A few numbers. No dependency, nothing in a film. The source is 44 MB.

## Fit

Its own licence: free to use and change inside your own product, not to be redistributed as a library. Tooling is MIT. General rules written in our own words are not a copy of it. It has nothing to do with film transitions, which are in `film-stage`. Active, 8,000 stars.

## Evidence

Read commit `fbd2aee2`: licence, skill texts and timing references. Read Blood's `pkg/motion/motion_tokens.blood` at `efa5782b`, and where `packages/blood-studio/app/view.blood` uses it. The hosted demos were not opened.

## Following upstream

- Repository: https://github.com/Jakubantalik/transitions.dev, branch `main`
- Judged: `fbd2aee22cc504cd8e33a604e1d05efa34719b1b`, 2026-12-24, no version release found

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `skills/transitions-dev/`, `skills/transitions-polish/` | `packages/blood-studio/app/view.blood` | idea only, proposed |

**Update:** no need to follow it; the rules are general. To look anyway: `git diff fbd2aee2..HEAD -- skills`. Check in the running Blood Studio.
