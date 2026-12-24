# Baku

**Recommendation: install version 0.7.5.** Do not take a newer version until this repository's recipes have been rewritten for it.

**What it does:** the command `ba` runs Blender 5.3 without a window. **Who uses it:** the AI. You see the models, maps and pictures it makes.

**Why it helps:** it cleans downloaded models, bakes light into textures, removes light from scanned textures, simulates cloth and breakage, and draws a reference picture to compare lighting with. `scripts/baku.ts` has four ready recipes.

| | |
| --- | --- |
| Size | 317 MB download; size on disk not measured |
| Running cost | Free. Uses the graphics card and memory while it works, so it must not run beside a render |
| Licence | GPL-3.0-or-later. Films made with it are yours |

None of the steps below were run on Jeff's computer.

## Install (Windows, PowerShell)

Baku's own command installs the newest stable version:

```powershell
irm https://anoma.ly/release/baku/cli/stable/install-ps1 | iex
```

To stay on 0.7.5, the same script has a `-Version` option:

```powershell
& ([scriptblock]::Create((irm https://anoma.ly/release/baku/cli/stable/install-ps1))) -Version 0.7.5
```

The script checks the download's signature, for which it needs OpenSSH or OpenSSL 3. Git for Windows has both. Add `-NoPath` if `Path` should stay as it is.

**Do not copy its skill into a global skill folder.** This repository already has it in `.claude/skills/baku`. For the same reason do not run `bun run setup:baku` yet: today it copies skills into `~/.claude` and `~/.gemini`.

Windows limits the length of one kind of path that Baku uses. If it reports a problem there, set the user variable `BAKU_RUNTIME_DIR` to `C:\baku`.

## Check

`ba --version`, then `bun run baku doctor` in this repository.

## Remove

```powershell
& ([scriptblock]::Create((irm https://anoma.ly/release/baku/cli/stable/install-ps1))) -Uninstall
```

Then delete what it leaves in `%LOCALAPPDATA%\baku`, `%APPDATA%\baku` and `C:\baku`, and the variable `BAKU_RUNTIME_DIR` if you set it.

## What it changes

Files in `%LOCALAPPDATA%\baku`, and the user `Path` unless `-NoPath` is given.

## Risks

- The next release removes the script language our recipes use.
- Its makers certify only processor rendering on Windows, not graphics drivers.
- I found no mention of telemetry in its README or docs folder. The source was not searched for it.
