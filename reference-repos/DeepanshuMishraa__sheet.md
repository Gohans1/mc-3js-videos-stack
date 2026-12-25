# DeepanshuMishraa/sheet

**Verdict: skip.** A good design app, but it draws web pages. We make films and a Blood interface.

## What it is

A desktop design program, like a small Figma, that a person and an AI can edit together. Files stay on the computer.

## What we take

Nothing. The nearest use would be sketching a Studio screen before building it. Its output is HTML or React, so the sketch would still have to be rebuilt in Blood. Changing the real Blood Studio and looking at it is more direct.

## What we leave out

- The program and its AI tools. There are 56 in `sheet-server/src/tools.json`; its README still says 72.
- `skills/sheet-design-guide`: only works with the program.
- Its 30 image shaders (Paper): design backgrounds, not realistic film. Not studied closely.

## Weight

87 MB Windows download. The source is 52 MB.

## Fit

MIT, with a separate notice for the Paper shaders. Windows is supported. Its privacy policy says no analytics and no account. It asks GitHub for updates, and the optional web pairing uses a relay on Cloudflare. One click can write into the user-level settings of eight AI tools, which this repository's rules forbid on this computer. Very active: version 1.0.5 on 24 December, 501 stars.

## Evidence

Read commit `545069a8`: README, installation guide and privacy policy. The program was not run.

## Following upstream

- Repository: https://github.com/DeepanshuMishraa/sheet, branch `main`
- Judged: `545069a89f76be70c16f50e02365e579f9be86bb`, 2026-12-24. This is five commits after release v1.0.5 (`bd53f56fb00b8b04a93bb1560bfab1a4251b825a`); they change the macOS install window and the website's list of contributors.
- Nothing taken. Look again only if it can export Blood: `git diff 545069a8..HEAD -- README.md`.
