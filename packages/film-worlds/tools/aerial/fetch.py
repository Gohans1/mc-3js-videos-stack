"""Fetch US government aerial photographs (USGS/USDA NAIP) and laser heights (USGS 3DEP) of a square of land.
Both are public domain. Everything already on disk is kept, so a stopped run goes on where it was.

python fetch.py <folder> --lon -82.625 --lat 27.777 --km 4.8 --px 0.6 --lidar <ept root url> --depth 9
"""
import argparse, json, math, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

NAIP = "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage"
AGENT = {"User-Agent": "film-worlds-aerial/1.0"}


def mercator(lon, lat):
    return lon * 6378137 * math.pi / 180, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * 6378137


def load(url, tries=5):
    for n in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=180) as r:
                return r.read()
        except Exception as e:
            if n == tries - 1:
                raise
            print("retry", type(e).__name__, url[-70:], flush=True)
            time.sleep(3 * (n + 1))


def save(path, url, picture=False):
    if path.exists():
        return
    data = load(url)
    if picture and data[:2] != b"\xff\xd8":
        raise SystemExit(f"{path.name}: not a picture: {data[:200]!r}")
    part = path.with_suffix(".part")
    part.write_bytes(data)
    part.replace(path)


def photo(folder, box, metres, stretch, bands, tag):
    px = 1600
    step = px * metres * stretch
    n = math.ceil((box[2] - box[0]) / step)
    folder.mkdir(parents=True, exist_ok=True)
    jobs = []
    for j in range(n):
        for i in range(n):
            x, y = box[0] + i * step, box[3] - (j + 1) * step
            q = dict(bbox=f"{x},{y},{x + step},{y + step}", bboxSR=3857, imageSR=3857, size=f"{px},{px}", format="jpg", compressionQuality=92, interpolation="RSP_BilinearInterpolation", bandIds=bands, f="image")
            jobs.append((folder / f"{tag}_{j:02}_{i:02}.jpg", f"{NAIP}?{urllib.parse.urlencode(q)}"))
    with ThreadPoolExecutor(2) as pool:
        for k, _ in enumerate(pool.map(lambda a: save(a[0], a[1], True), jobs)):
            print(tag, k + 1, "/", len(jobs), flush=True)
    return dict(tiles=n, px=px, step=step)


def lidar(folder, root, box, depth):
    folder.mkdir(parents=True, exist_ok=True)
    ept = json.loads(load(f"{root}/ept.json"))
    lo, size = ept["bounds"][:3], ept["bounds"][3] - ept["bounds"][0]
    nodes, pages = {}, ["0-0-0-0"]
    while pages:
        page = pages.pop()
        d0 = page
        table = json.loads(load(f"{root}/ept-hierarchy/{d0}.json"))
        for key, count in table.items():
            d, x, y, _ = map(int, key.split("-"))
            s = size / 2**d
            if d > depth or lo[0] + x * s > box[2] or lo[0] + (x + 1) * s < box[0] or lo[1] + y * s > box[3] or lo[1] + (y + 1) * s < box[1]:
                continue
            if count == -1:
                pages.append(key)
            elif count > 0:
                nodes[key] = count
    print("lidar", len(nodes), "nodes", sum(nodes.values()), "points", flush=True)
    done = 0
    with ThreadPoolExecutor(4) as pool:
        for _ in pool.map(lambda key: save(folder / f"{key}.laz", f"{root}/ept-data/{key}.laz"), nodes):
            done += 1
            if done % 50 == 0:
                print("lidar", done, "/", len(nodes), flush=True)
    (folder / f"nodes-{depth}.json").write_text(json.dumps(nodes))


a = argparse.ArgumentParser()
a.add_argument("folder", type=Path)
a.add_argument("--lon", type=float, required=True)
a.add_argument("--lat", type=float, required=True)
a.add_argument("--km", type=float, required=True)
a.add_argument("--px", type=float, required=True)
a.add_argument("--lidar")
a.add_argument("--depth", type=int, default=9)
o = a.parse_args()
x, y = mercator(o.lon, o.lat)
stretch = 1 / math.cos(math.radians(o.lat))
half = o.km * 500 * stretch
box = [x - half, y - half, x + half, y + half]
o.folder.mkdir(parents=True, exist_ok=True)
about = dict(lon=o.lon, lat=o.lat, km=o.km, box=box, stretch=stretch)
about["photo"] = photo(o.folder / "photo", box, o.px, stretch, "0,1,2", "rgb")
about["near"] = photo(o.folder / "photo", box, max(o.px, o.km * 1000 / 3200), stretch, "3,3,3", "nir")
(o.folder / "about.json").write_text(json.dumps(about, indent=1))
if o.lidar:
    lidar(o.folder / "lidar", o.lidar, box, o.depth)
print("done")
