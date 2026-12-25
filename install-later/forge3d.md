# forge3d

**Recommendation: optional.** Install it only when a film needs a photoreal still or a slow fly-over of a real mountain range or a data map. Everyday terrain in films stays in our own renderer.

- **What it is:** a Python package with a Rust and WebGPU engine. It path traces real elevation data (GeoTIFF) into terrain pictures with sun shadows, bounce light, water and map labels, and can save PNG, 16-bit PNG and EXR. An AI writes the script; the owner looks at the pictures.
- **Why it could help:** a map shot rendered from true elevation, usable as a backdrop plate or as the opening of a documentary Short. Our `film-stage` terrain is made for walking height, not for a 60 km view.
- **Why it is only optional:** it renders outside our timeline, so camera moves have to be matched by hand. It makes no films by itself.
- **Judged version:** 1.53.1, repository [milos-agathon/forge3d](https://github.com/milos-agathon/forge3d), branch `main`, commit `a311f6b3829118cdc524340988ea673266c81447`, 2026-12-17.
- **Size:** the Windows wheel on PyPI is 19.2 MB (read from PyPI on 2026-12-25) and needs `numpy`. The `datasets` and `raster` extras pull in more. Elevation files are downloaded per region and can be hundreds of MB.
- **Running cost:** none. It uses the GPU only while rendering. Speed on an RTX 3060 was not measured.
- **Licence:** Apache-2.0 or MIT for the open core. `MapPlate`, vector export and building import need a paid key. Elevation and satellite data keep their own licences; check them before a monetised video.

## Install (steps not run)

Needs Python 3.10 or newer. Use a separate environment so nothing global changes:

```powershell
python -m venv C:\tools\forge3d
C:\tools\forge3d\Scripts\python -m pip install "forge3d[datasets]"
```

## Check (not run)

```powershell
C:\tools\forge3d\Scripts\python -c "import forge3d; print(forge3d.__version__)"
```

Then run the "Render Mount Rainier" example from its README and open `rainier.png`.

## Remove

Delete `C:\tools\forge3d`, and the downloaded elevation data in `%USERPROFILE%\.forge3d` (the folder is set in `python/forge3d/datasets.py`).

## Changes and risks

- With a virtual environment it changes no `Path`, driver or service.
- The dataset helpers download files from the internet.
- No telemetry was found by searching the Python sources for network calls; the Rust part was not audited.
- To update: read `CHANGELOG.md` from 1.53.1 on, then `pip install -U forge3d` in the same environment.
