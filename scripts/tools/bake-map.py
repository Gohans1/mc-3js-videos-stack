"""Shared AWS Terrarium elevation tile to 3D terrain mesh and heightmap baker.

Downloads or reads cached Mapzen/AWS Terrarium PNG tiles (R*256 + G + B/256 - 32768),
samples elevation across a geographic bounding box, and writes either a normalized
heightmap PNG + metadata JSON or a ready-to-load binary GLB terrain mesh.
"""

import argparse
import json
import math
import struct
import sys
import urllib.request
from pathlib import Path

TERRARIUM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
TILE_SIZE = 256
EARTH_CIRCUMFERENCE_M = 40075016.686


def lonlat_to_tile_px(lon, lat, zoom):
    """Convert WGS84 lon/lat to fractional Web Mercator pixel coordinates at zoom."""
    scale = TILE_SIZE * (2 ** zoom)
    lat_rad = math.radians(max(-85.05112878, min(85.05112878, lat)))
    px = (lon + 180.0) / 360.0 * scale
    py = (1.0 - math.log(math.tan(lat_rad) + 1.0 / math.cos(lat_rad)) / math.pi) * 0.5 * scale
    return px, py


def terrarium_rgb_to_meters(r, g, b):
    """Decode Mapzen Terrarium RGB pixel into elevation in meters."""
    return (float(r) * 256.0 + float(g) + float(b) / 256.0) - 32768.0


def meters_per_pixel(lat, zoom):
    """Approximate ground resolution in meters per Web Mercator tile pixel."""
    return math.cos(math.radians(lat)) * EARTH_CIRCUMFERENCE_M / (TILE_SIZE * (2 ** zoom))


def load_tile_image(z, x, y, *, tile_dir=None, cache_dir=None):
    """Load a 256x256 Terrarium PNG from local tile_dir, cache_dir, or AWS."""
    from PIL import Image

    rel = Path(str(z)) / str(x) / f"{y}.png"
    flat = f"{z}_{x}_{y}.png"
    candidates = []
    if tile_dir is not None:
        base = Path(tile_dir)
        candidates.extend([base / rel, base / flat])
    if cache_dir is not None:
        cbase = Path(cache_dir)
        candidates.extend([cbase / rel, cbase / flat])

    for path in candidates:
        if path.is_file():
            with Image.open(path) as im:
                return im.convert("RGB")

    if cache_dir is None and tile_dir is not None:
        raise FileNotFoundError(f"Terrarium tile {z}/{x}/{y} missing in {tile_dir}")

    url = TERRARIUM_URL.format(z=z, x=x, y=y)
    dest = (Path(cache_dir) / rel) if cache_dir is not None else None
    if dest is not None:
        dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "gohans-bake-map/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
    if dest is not None:
        dest.write_bytes(raw)
        with Image.open(dest) as im:
            return im.convert("RGB")
    from io import BytesIO
    with Image.open(BytesIO(raw)) as im:
        return im.convert("RGB")


def sample_elevation_grid(bbox, *, zoom=12, cols=128, rows=128, tile_dir=None, cache_dir=None):
    """Sample a cols x rows meter-elevation grid over (min_lon, min_lat, max_lon, max_lat)."""
    min_lon, min_lat, max_lon, max_lat = bbox
    if min_lon >= max_lon or min_lat >= max_lat:
        raise ValueError(f"invalid bbox {bbox}")
    cols = max(2, int(cols))
    rows = max(2, int(rows))
    px0, py1 = lonlat_to_tile_px(min_lon, min_lat, zoom)
    px1, py0 = lonlat_to_tile_px(max_lon, max_lat, zoom)

    tiles = {}
    grid = []
    min_elev = float("inf")
    max_elev = float("-inf")

    for r in range(rows):
        v = r / (rows - 1)
        py = py0 + (py1 - py0) * v
        ty = int(math.floor(py / TILE_SIZE))
        iy = int(math.floor(py)) - ty * TILE_SIZE
        iy = max(0, min(TILE_SIZE - 1, iy))
        row_vals = []
        for c in range(cols):
            u = c / (cols - 1)
            px = px0 + (px1 - px0) * u
            tx = int(math.floor(px / TILE_SIZE))
            ix = int(math.floor(px)) - tx * TILE_SIZE
            ix = max(0, min(TILE_SIZE - 1, ix))
            key = (zoom, tx, ty)
            im = tiles.get(key)
            if im is None:
                im = load_tile_image(zoom, tx, ty, tile_dir=tile_dir, cache_dir=cache_dir)
                tiles[key] = im
            rv, gv, bv = im.getpixel((ix, iy))
            elev = terrarium_rgb_to_meters(rv, gv, bv)
            min_elev = min(min_elev, elev)
            max_elev = max(max_elev, elev)
            row_vals.append(elev)
        grid.append(row_vals)

    mid_lat = 0.5 * (min_lat + max_lat)
    span_x_m = abs(px1 - px0) * meters_per_pixel(mid_lat, zoom)
    span_z_m = abs(py1 - py0) * meters_per_pixel(mid_lat, zoom)
    return {
        "cols": cols,
        "rows": rows,
        "zoom": int(zoom),
        "bbox": [float(min_lon), float(min_lat), float(max_lon), float(max_lat)],
        "minElevationM": round(min_elev, 3),
        "maxElevationM": round(max_elev, 3),
        "spanMeters": [round(span_x_m, 2), round(span_z_m, 2)],
        "grid": grid,
    }


def build_terrain_glb(sampled, out_path, *, width_m=100.0, vertical_exaggeration=1.5):
    """Write a binary glTF (.glb) terrain mesh from a sampled elevation grid."""
    cols = sampled["cols"]
    rows = sampled["rows"]
    grid = sampled["grid"]
    span_x, span_z = sampled["spanMeters"]
    aspect_z = (span_z / span_x) if span_x > 1e-6 else 1.0
    depth_m = width_m * aspect_z
    unit_per_meter = (width_m / span_x) * vertical_exaggeration if span_x > 1e-6 else 0.01 * vertical_exaggeration
    base_elev = sampled["minElevationM"]

    positions = []
    uvs = []
    normals = [[0.0, 0.0, 0.0] for _ in range(cols * rows)]
    for r in range(rows):
        v = r / (rows - 1)
        z = (v - 0.5) * depth_m
        for c in range(cols):
            u = c / (cols - 1)
            x = (u - 0.5) * width_m
            y = (grid[r][c] - base_elev) * unit_per_meter
            positions.append((x, y, z))
            uvs.append((u, 1.0 - v))

    indices = []
    for r in range(rows - 1):
        for c in range(cols - 1):
            i0 = r * cols + c
            i1 = i0 + 1
            i2 = i0 + cols
            i3 = i2 + 1
            indices.extend((i0, i2, i1, i1, i2, i3))

    for t in range(0, len(indices), 3):
        ia, ib, ic = indices[t], indices[t + 1], indices[t + 2]
        ax, ay, az = positions[ia]
        bx, by, bz = positions[ib]
        cx, cy, cz = positions[ic]
        ux, uy, uz = bx - ax, by - ay, bz - az
        vx, vy, vz = cx - ax, cy - ay, cz - az
        nx = uy * vz - uz * vy
        ny = uz * vx - ux * vz
        nz = ux * vy - uy * vx
        for idx in (ia, ib, ic):
            normals[idx][0] += nx
            normals[idx][1] += ny
            normals[idx][2] += nz

    pos_buf = bytearray()
    norm_buf = bytearray()
    uv_buf = bytearray()
    min_p = [float("inf"), float("inf"), float("inf")]
    max_p = [float("-inf"), float("-inf"), float("-inf")]
    for i, (x, y, z) in enumerate(positions):
        min_p[0], min_p[1], min_p[2] = min(min_p[0], x), min(min_p[1], y), min(min_p[2], z)
        max_p[0], max_p[1], max_p[2] = max(max_p[0], x), max(max_p[1], y), max(max_p[2], z)
        pos_buf.extend(struct.pack("<3f", x, y, z))
        nx, ny, nz = normals[i]
        mag = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
        norm_buf.extend(struct.pack("<3f", nx / mag, ny / mag, nz / mag))
        uv_buf.extend(struct.pack("<2f", uvs[i][0], uvs[i][1]))

    idx_buf = bytearray()
    for idx in indices:
        idx_buf.extend(struct.pack("<I", idx))

    while len(pos_buf) % 4:
        pos_buf.append(0)
    while len(norm_buf) % 4:
        norm_buf.append(0)
    while len(uv_buf) % 4:
        uv_buf.append(0)
    while len(idx_buf) % 4:
        idx_buf.append(0)

    off_norm = len(pos_buf)
    off_uv = off_norm + len(norm_buf)
    off_idx = off_uv + len(uv_buf)
    bin_blob = bytes(pos_buf + norm_buf + uv_buf + idx_buf)

    gltf = {
        "asset": {"version": "2.0", "generator": "scripts/tools/bake-map.py"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "terrain", "mesh": 0}],
        "meshes": [{
            "name": "terrain",
            "primitives": [{
                "attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2},
                "indices": 3,
                "material": 0,
            }],
        }],
        "materials": [{
            "name": "terrain_mat",
            "pbrMetallicRoughness": {"baseColorFactor": [0.42, 0.44, 0.39, 1.0], "metallicFactor": 0.0, "roughnessFactor": 0.92},
        }],
        "buffers": [{"byteLength": len(bin_blob)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(pos_buf), "target": 34962},
            {"buffer": 0, "byteOffset": off_norm, "byteLength": len(norm_buf), "target": 34962},
            {"buffer": 0, "byteOffset": off_uv, "byteLength": len(uv_buf), "target": 34962},
            {"buffer": 0, "byteOffset": off_idx, "byteLength": len(idx_buf), "target": 34963},
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": len(positions), "type": "VEC3", "min": min_p, "max": max_p},
            {"bufferView": 1, "componentType": 5126, "count": len(positions), "type": "VEC3"},
            {"bufferView": 2, "componentType": 5126, "count": len(positions), "type": "VEC2"},
            {"bufferView": 3, "componentType": 5125, "count": len(indices), "type": "SCALAR"},
        ],
    }
    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf8")
    pad_len = (4 - len(json_bytes) % 4) % 4
    json_chunk = json_bytes + b" " * pad_len

    total_len = 12 + 8 + len(json_chunk) + 8 + len(bin_blob)
    header = struct.pack("<3I", 0x46546C67, 2, total_len)
    chunk0 = struct.pack("<2I", len(json_chunk), 0x4E4F534A)
    chunk1 = struct.pack("<2I", len(bin_blob), 0x004E4942)
    dest = Path(out_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(header + chunk0 + json_chunk + chunk1 + bin_blob)
    return dest


def write_heightmap_png(sampled, out_path):
    """Write an 8-bit grayscale normalized heightmap PNG."""
    from PIL import Image

    cols = sampled["cols"]
    rows = sampled["rows"]
    grid = sampled["grid"]
    lo = sampled["minElevationM"]
    hi = sampled["maxElevationM"]
    span = max(1e-6, hi - lo)
    im = Image.new("L", (cols, rows))
    pixels = [max(0, min(255, round((grid[r][c] - lo) / span * 255.0))) for r in range(rows) for c in range(cols)]
    im.putdata(pixels)
    dest = Path(out_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    im.save(dest, format="PNG")
    return dest


def main(argv=None):
    """CLI entry point for bake-map.py."""
    parser = argparse.ArgumentParser(
        prog="bake-map.py",
        description="Bake AWS Terrarium elevation tiles into heightmap PNG, metadata JSON, and terrain GLB.",
    )
    parser.add_argument("--bbox", required=True, help="minLon,minLat,maxLon,maxLat in WGS84 degrees.")
    parser.add_argument("--zoom", type=int, default=12, help="Web Mercator tile zoom level (default: 12).")
    parser.add_argument("--cols", type=int, default=128, help="Output grid columns (default: 128).")
    parser.add_argument("--rows", type=int, default=128, help="Output grid rows (default: 128).")
    parser.add_argument("--width-m", type=float, default=100.0, help="Scene width in world units/meters (default: 100).")
    parser.add_argument("--exaggeration", type=float, default=1.5, help="Vertical elevation scale factor (default: 1.5).")
    parser.add_argument("--tile-dir", help="Offline local directory of Terrarium PNG tiles ({z}/{x}/{y}.png or {z}_{x}_{y}.png).")
    parser.add_argument("--cache-dir", help="Directory to cache downloaded Terrarium tiles.")
    parser.add_argument("--out-glb", help="Output path for terrain GLB mesh.")
    parser.add_argument("--out-heightmap", help="Output path for grayscale heightmap PNG.")
    parser.add_argument("--out-meta", help="Output path for JSON metadata summary.")
    args = parser.parse_args(argv)

    parts = [float(p.strip()) for p in args.bbox.split(",")]
    if len(parts) != 4:
        parser.error("--bbox must have 4 comma-separated floats: minLon,minLat,maxLon,maxLat")

    sampled = sample_elevation_grid(
        tuple(parts),
        zoom=args.zoom,
        cols=args.cols,
        rows=args.rows,
        tile_dir=args.tile_dir,
        cache_dir=args.cache_dir,
    )
    summary = {k: v for k, v in sampled.items() if k != "grid"}
    if args.out_glb:
        build_terrain_glb(sampled, args.out_glb, width_m=args.width_m, vertical_exaggeration=args.exaggeration)
        summary["glb"] = str(args.out_glb)
    if args.out_heightmap:
        write_heightmap_png(sampled, args.out_heightmap)
        summary["heightmap"] = str(args.out_heightmap)
    if args.out_meta:
        meta_path = Path(args.out_meta)
        meta_path.parent.mkdir(parents=True, exist_ok=True)
        meta_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf8")
        summary["meta"] = str(meta_path)
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
