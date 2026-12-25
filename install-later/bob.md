# Bob

**Recommendation: optional. Skip it if you have Baku.** Look again when its Windows version is no longer called experimental.

**What it does:** turns a short text script into a solid 3D model and a picture. **Who uses it:** the AI.

**Why it could help:** gears, threads, brackets and other exact hard parts, with a check that nothing is hollow, loose or floating. It also does photo textures, fur, weather and simple moving characters. It cannot sculpt or simulate cloth, and I found no way to bake light. Its built-in wood and marble leave it only as a flat colour, unless Blender bakes them. The full comparison is in `../reference-repos/Bndrwe__bob.md`.

| | |
| --- | --- |
| Size | 1.2 MB; graphics card version 6.1 MB; FBX version 1.3 MB |
| Running cost | Free |
| Licence | MIT |

None of the steps below were run on Jeff's computer.

## Install (Windows)

**By hand, which is what I suggest:** download `bob-windows-x86_64.exe` and `SHA256SUMS` from https://github.com/Bndrwe/bob/releases/tag/v1.3. Compare `Get-FileHash bob-windows-x86_64.exe` with the list, then keep the file in a folder of your choice.

**With its installer:**

```powershell
irm https://raw.githubusercontent.com/bndrwe/bob/main/tools/install.ps1 | iex
```

The installer also adds `%USERPROFILE%\.local\bin` to `Path` and writes a skill into `%USERPROFILE%\.claude\skills\bob`, where every project will see it.

## Check

`bob version`, or `.\bob-windows-x86_64.exe version` when installed by hand.

## Remove

Delete the downloaded file. After the installer: delete the `bob*` files in `%USERPROFILE%\.local\bin` and the folder `%USERPROFILE%\.claude\skills\bob`. Take the `Path` entry out only if nothing else uses that folder.

## Risks

Very new, with five releases from 22 to 24 December (1.1, 1.1.1, 1.2, 1.2.1 and 1.3). A second way to make models can lead an AI to choose the wrong one. Telemetry was not checked.
