# Sheet

**Recommendation: skip for this repository.** Consider it only if you want to design web pages.

**What it does:** a desktop design program, like a small Figma, for web layouts. **Who uses it:** you and an AI together.

**Why it does not help here:** it exports HTML and React. Films do not need that, and Blood Studio is written in Blood, so a sketch would have to be built again.

| | |
| --- | --- |
| Size | 87 MB download |
| Running cost | Free, no account |
| Licence | MIT |

None of the steps below were run on Jeff's computer.

## Install (Windows)

Download `Sheet-windows-x64.zip` from https://github.com/DeepanshuMishraa/sheet/releases/latest, extract it into its own folder and open `Sheet.exe`.

## Check

The program opens and **New design** works.

## Remove

Delete the extracted folder and `%APPDATA%\Sheet`. The second one holds your designs. Undo any AI settings it wrote.

## What it changes

Its own folder and `%APPDATA%\Sheet`. **Settings → Agents** changes the user-level settings of AI tools, and **Install skill** copies a skill into their global folders.

## Risks

Its privacy policy says no analytics. It asks GitHub for updates. Pairing with a browser, or making a design public, sends designs through its server at Cloudflare.
