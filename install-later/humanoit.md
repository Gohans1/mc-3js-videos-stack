# Humanoit

**Recommendation: install, if you accept Epic's licence.** It adds to our people from Rocketbox and MPFB; it does not replace them.

**What it does:** an editor for making a person: face, body, strand hair, sewn clothes, movement. **Who uses it:** you, by hand in the browser, and an AI through its MCP server.

**Why it helps:** a hero character for close shots, with better hair, lashes, eyes and knitwear than our usual people. Bring it into a film as a GLB. Its hair lighting and skin scattering do not travel in the GLB, so a character will look plainer in a film until our own hair light exists.

| | |
| --- | --- |
| Size | 61 MB of source, npm packages (not measured), 83 MB of character data |
| Running cost | Free. Optional features call paid services with your own key |
| Licence | Program MIT. **Characters: Epic's Unreal Engine licence** |

None of the steps below were run on Jeff's computer.

## About Epic's licence

Setup shows the terms and downloads nothing until you agree. If an AI agrees for you, it is still you who is bound, so read them yourself: https://www.unrealengine.com/eula/unrealengine. As I read them on 25 December 2026, use is free for people and companies under 1 million US dollars a year, finished videos owe no royalties, and MetaHumans may be used outside Unreal. This is not legal advice.

Keep exported characters out of a public repository.

## Install (Windows)

Needs Git and Node.js 22.12 or newer.

```powershell
git clone https://github.com/azakhary/humanoit.git
cd humanoit
npm ci
npm run setup:local
npm run dev
```

Open http://localhost:5848 and choose **New Project**. To let an AI work in it, use **Settings → Integrations → AI assistant (MCP)**. That adds a server to the AI's own settings.

## Check

A new project shows a person, and **Export** offers **Game-ready GLB**.

## Remove

Stop the server. Delete the cloned folder and `%USERPROFILE%\Humanoit`. **Your projects are in `Humanoit\Projects`, so move them first.** Delete `%LOCALAPPDATA%\Humanoit`, which holds saved keys, remove the MCP entry from the AI's settings, and clear the site data for `localhost:5848`.

## What it changes

Its own folders above. Its guide says nothing is installed globally.

## Risks

- **Never use hair made from a photo.** That part allows only noncommercial research.
- Fabrics marked After Hours and Stockings have unclear rights.
- `npm ci` runs the install scripts of its packages. They were not checked.
- Face matching downloads extra models, and services such as Tripo or Nano Banana receive the pictures you send them.
