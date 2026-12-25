# Cloud Atlas sky maker

**Recommendation: optional.** Useful until the port has its own sky with clouds and HDR export (category `sky` in `docs/port/refs/refs-water-sky.md`). After that it is not needed.

| | |
| --- | --- |
| What it does | Makes a sky with clouds from words and a seed, and saves it as an HDR picture that can light a film |
| Who uses it | The AI, from the command line. The owner can use the web page https://michalogene.github.io/cloud-atlas/ with nothing installed |
| Why | Our HDR skies are photographs: real, but only the skies somebody photographed. This gives the exact sun height and cloud a shot needs |
| Licence | Code MIT; the skies it makes are CC0, free for monetised videos |
| Size | About 30 MB as fetched below, 83 MB with full history, plus its packages (React, three, Vite, TypeScript; size not measured) |
| Running cost | None. Uses the graphics card while drawing |
| Version read | `e0efbc899cf996c4cdf45708d9039d5cec9cf498`, 2026-12-23 |

## Install

Not run. Needs Node.js 22 or newer and Chrome or Edge.

```
git init cloud-atlas
cd cloud-atlas
git remote add origin https://github.com/Michalogene/cloud-atlas
git fetch --depth 1 origin e0efbc899cf996c4cdf45708d9039d5cec9cf498
git checkout FETCH_HEAD
npm install
npm run build
```

It also has an MCP server, `mcp/server.mjs`. Do not add it: the command line does the same.

## Check

```
npm run sky -- export "golden hour cumulus" --seed 42017 --out ./skies --name golden --hdr 4096x2048
```

A file `golden` ending in `.hdr` should appear in `skies`. Put it in a film with `createDualHdriSky` and compare the brightness with a Poly Haven sky: its brightness is not in physical units, so set the exposure once. The lower half of the picture is a sea, not your ground.

## Remove

Delete the folder. Nothing else changes on the computer.

## Risks

Small and young project (18 stars). `npm install` runs install steps of its packages. The files read contain no telemetry, account or key.
