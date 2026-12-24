# Humanoit

**Recommendation: install, if you accept Epic's licence.** It adds to our people from Rocketbox and MPFB; it does not replace them.

**What it does:** an editor for making a person: face, body, strand hair, sewn clothes, movement. **Who uses it:** you, by hand in the browser, and an AI through its MCP server.

**Why it helps:** a hero character for close shots, with better hair, lashes, eyes and knitwear than our usual people. Bring it into a film as a GLB. Its hair lighting and skin scattering do not travel in the GLB, so a character will look plainer in a film until our own hair light exists.

| | |
| --- | --- |
| Size | 35 MB of source, npm packages (not measured), 83 MB of character data |
| Running cost | Free. Optional features call paid services with your own key |
| Licence | Program MIT. **Characters: Epic's Unreal Engine licence** |

None of the steps below were run on Jeff's computer.

## About Epic's licence

Setup shows the terms and downloads nothing until you agree. If an AI agrees for you, it is still you who is bound, so read them yourself: https://www.unrealengine.com/eula/unrealengine.

I read the copy that comes with Humanoit, last updated **10 December 2026**:

- Finished video files owe no royalty, whatever they earn (section 17a).
- You need no paid seat if you earned under **10 million** US dollars in the last 12 months, or as long as you only make finished videos with it (section 19b).
- The 1 million dollar limit people quote is about royalties on products such as games. It does not concern videos.

Whether a MetaHuman may be used **outside Unreal** is decided on another page: https://www.metahuman.com/license. Humanoit says Epic permits it. I could not read that page, because it asks for an Epic sign-in. **Read it yourself before you use a character in a film.** This is not legal advice.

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

## Privacy

The website humanoit.dev counts visitors with a random number kept in the browser. Its guide says an editor on your own computer is not counted. You can switch it off in **About Humanoit**.

## Risks

- **Never use hair made from a photo.** That part allows only noncommercial research.
- Fabrics marked After Hours and Stockings have unclear rights.
- `npm ci` runs the install scripts of its packages. They were not checked.
- Face matching downloads extra models, and services such as Tripo or Nano Banana receive the pictures you send them.
