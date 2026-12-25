# Baku

**Recommendation: install version 0.7.5.** Do not take a newer version until this repository's recipes have been rewritten for it.

**What it does:** the command `ba` runs Blender 5.3 without a window. **Who uses it:** the AI. You see the models, maps and pictures it makes.

**Why it helps:** it cleans downloaded models, bakes bounced light into textures for sets that do not move, removes light from scanned textures, and simulates. `scripts/baku.ts` has four ready recipes. The one for light bakes a single object at a time.

**What it is not for:** a reference picture to compare our lighting with. That comes from a path tracer inside Chrome, which draws our own scene without an export (category `path-trace` in `docs/port/refs/refs-engines.md`).

**What it can simulate:** smoke and fire; liquids such as water, blood, honey, slime and milk, with foam and spray; cloth; soft things such as flesh, foam and jelly; things that break.

- **None of the smoke or liquid can be used in a film yet.** The category `baku-sims` of the survey builds that: smoke first, then one liquid. Installing Baku before that is still useful for models and light.
- That work needs your help once: a short simulation on your computer, because Baku is not on the one where the code is written.
- Its makers do not promise that simulation works with every graphics driver on Windows. Try a small one first.
- Liquids are large. A detailed one can take several hundred megabytes for a few seconds; this is calculated, not measured.

| | |
| --- | --- |
| Size | 317 MB download; size on disk not measured |
| Running cost | Free. Uses the graphics card and memory while it works, so it must not run beside a render |
| Licence | GPL-3.0-or-later. Films made with it are yours |

None of these steps were run on Jeff's computer. They were checked by reading Baku's installer and our `scripts/baku.ts`.

## Before you start

**Install Baku yourself, before you run this repository's setup.** `bun run setup --profile real-film` (the command in `README.md` and `INSTALL.md`) and `bun run setup:baku` install the *newest* Baku if they find none. They also copy its skill into `~/.claude` and `~/.gemini`, set a user variable and write a settings file. If Baku is already there they do not install it again, but they still do the rest. Until the category `baku-ready` of the survey is done, there is no switch to stop that.

You need Windows 10 (1809) or newer on a 64-bit computer, and Git for Windows, which holds the program that checks the download.

## Install (Windows, PowerShell)

1. Install exactly 0.7.5:

   ```powershell
   & ([scriptblock]::Create((irm https://anoma.ly/release/baku/cli/stable/install-ps1))) -Version 0.7.5
   ```

   Do not add `-NoPath`: `bun run baku` also finds Baku without `Path`, but the AI types `ba` directly.

2. Give Baku a short working folder. Windows cuts off one kind of path that is too long:

   ```powershell
   [Environment]::SetEnvironmentVariable('BAKU_RUNTIME_DIR', 'C:\baku', 'User')
   ```

3. **Close PowerShell and open a new one**, so that it sees both changes.

4. In this repository, after `bun install`, write Baku's settings:

   ```powershell
   bun run baku init-config
   ```

   This creates `%APPDATA%\baku\config.json`. Without it the check below says Baku is not ready.

At the end the installer suggests copying its skill to a global folder. **Do not.** This repository already has it in `.claude/skills/baku`.

## Check

```powershell
ba --version
bun run baku doctor
```

The first should name 0.7.5. The second should call the settings `safe`. It will also warn that the Claude and the Antigravity skill are missing. **Ignore those two warnings**: they mean the global copies we do not want.

## Remove

1. Run the uninstaller:

   ```powershell
   & ([scriptblock]::Create((irm https://anoma.ly/release/baku/cli/stable/install-ps1))) -Uninstall
   ```

2. It leaves some things. Delete these folders if they exist: `%LOCALAPPDATA%\baku`, `%APPDATA%\baku`, `%USERPROFILE%\.baku` and `C:\baku`.
3. In Windows, open **Edit environment variables for your account**. Remove `BAKU_RUNTIME_DIR`, and remove `%LOCALAPPDATA%\baku\bin` from `Path`. The uninstaller does not do this.
4. If this repository's setup was ever run, also delete `%USERPROFILE%\.claude\skills\baku` and `%USERPROFILE%\.gemini\config\skills\baku`.

## What it changes

| Place | By |
| --- | --- |
| `%LOCALAPPDATA%\baku`: program and working state | installer |
| `%LOCALAPPDATA%\baku\bin` in your `Path` | installer |
| `BAKU_RUNTIME_DIR` | step 2 |
| `%APPDATA%\baku\config.json` | step 4 |
| `C:\baku`, with its cache in `C:\baku\shader-cache` | Baku while it runs; `%USERPROFILE%\.baku` instead if step 2 is skipped |

## Risks

- A coming release removes the script language our recipes use, and an update would break them. **Do not run `ba update`.** I found no update that starts by itself.
- Its makers certify only processor rendering on Windows, not graphics drivers.
- Our settings are written for a card with 6 GB. They are safe on a larger one, only cautious.
- Telemetry: its README and docs do not mention any. In the source the word appears mainly in the code for its cloud render service, which we do not use. I did not trace that code.
