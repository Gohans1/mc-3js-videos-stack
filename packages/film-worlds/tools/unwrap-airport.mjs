
const PAD = 1;
const THIN = 2;

function read(bytes) {
  const view = new DataView(bytes);
  const length = view.getUint32(0, true);
  const { meshes } = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, length)));
  let at = 4 + length;
  for (const m of meshes) {
    m.position = new Float32Array(bytes, at, m.vertices * 3);
    m.normal = new Float32Array(bytes, at + m.vertices * 12, m.vertices * 3);
    at += m.vertices * 24;
    m.colour = new Float32Array(bytes, at, m.vertices * 3);
    at += m.vertices * 12;
    m.index = new Uint32Array(bytes, at, m.triangles * 3);
    at += m.triangles * 12;
  }
  return meshes;
}

function chartsOf(mesh) {
  const { position: p, index, triangles } = mesh;
  const weld = new Map();
  const id = new Uint32Array(mesh.vertices);
  for (let i = 0; i < mesh.vertices; i++) {
    const key = `${Math.round(p[i * 3] * 2e4)},${Math.round(p[i * 3 + 1] * 2e4)},${Math.round(p[i * 3 + 2] * 2e4)}`;
    let v = weld.get(key);
    if (v === undefined) weld.set(key, (v = weld.size));
    id[i] = v;
  }
  const normal = new Float32Array(triangles * 3);
  const area = new Float32Array(triangles);
  const edges = new Map();
  for (let t = 0; t < triangles; t++) {
    const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
    const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(...n);
    area[t] = l / 2;
    for (let k = 0; k < 3; k++) normal[t * 3 + k] = l > 0 ? n[k] / l : 0;
    for (let k = 0; k < 3; k++) {
      const [e, f] = [id[index[t * 3 + k]], id[index[t * 3 + ((k + 1) % 3)]]];
      if (e === f) continue;
      const key = e < f ? e * 67108864 + f : f * 67108864 + e;
      const list = edges.get(key);
      if (list) list.push(t);
      else edges.set(key, [t]);
    }
  }
  const order = Uint32Array.from({ length: triangles }, (_, t) => t).sort((a, b) => area[b] - area[a] || a - b);
  const chart = new Int32Array(triangles).fill(-1);
  const charts = [];
  for (const seed of order) {
    if (chart[seed] >= 0) continue;
    const c = charts.length;
    const n = [normal[seed * 3], normal[seed * 3 + 1], normal[seed * 3 + 2]];
    const tris = [seed];
    chart[seed] = c;
    for (let q = 0; q < tris.length; q++) {
      const t = tris[q];
      for (let k = 0; k < 3; k++) {
        const [e, f] = [id[index[t * 3 + k]], id[index[t * 3 + ((k + 1) % 3)]]];
        for (const o of edges.get(e < f ? e * 67108864 + f : f * 67108864 + e) ?? []) {
          if (chart[o] >= 0 || (area[o] > 0 && normal[o * 3] * n[0] + normal[o * 3 + 1] * n[1] + normal[o * 3 + 2] * n[2] < 0.55)) continue;
          chart[o] = c;
          tris.push(o);
        }
      }
    }
    const whole = tris.reduce((sum, t) => sum + area[t], 0) || 1;
    const bend = tris.reduce((sum, t) => sum + area[t] * (1 - normal[t * 3] * n[0] - normal[t * 3 + 1] * n[1] - normal[t * 3 + 2] * n[2]), 0) / whole;
    charts.push({ mesh, tris, n, bend });
  }
  for (const c of charts) lay(c);
  mesh.seams = [];
  for (const list of edges.values())
    for (let i = 0; i + 1 < list.length; i++) {
      const [s, t] = [list[i], list[i + 1]];
      if (chart[s] === chart[t]) continue;
      const shared = [0, 1, 2].flatMap((a) => [0, 1, 2].filter((b) => id[index[s * 3 + a]] === id[index[t * 3 + b]]).map((b) => [s * 3 + a, t * 3 + b]));
      const smooth = ([a, b]) => [0, 1, 2].reduce((d, k) => d + mesh.normal[index[a] * 3 + k] * mesh.normal[index[b] * 3 + k], 0) > 0.95;
      if (shared.length === 2 && shared.every(smooth)) mesh.seams.push(shared.flat());
    }
  return charts;
}

function lay(chart) {
  const { mesh, tris, n } = chart;
  const { position: p, index } = mesh;
  const flat = Math.hypot(...n) || 1;
  const w = n.map((v) => v / flat);
  const helper = Math.abs(w[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => {
    const l = Math.hypot(...a) || 1;
    return a.map((v) => v / l);
  };
  const u0 = unit(cross(helper, w));
  const v0 = cross(w, u0);
  const pts = new Float32Array(tris.length * 6);
  for (const [i, t] of tris.entries())
    for (let k = 0; k < 3; k++) {
      const a = index[t * 3 + k] * 3;
      pts[i * 6 + k * 2] = p[a] * u0[0] + p[a + 1] * u0[1] + p[a + 2] * u0[2];
      pts[i * 6 + k * 2 + 1] = p[a] * v0[0] + p[a + 1] * v0[1] + p[a + 2] * v0[2];
    }
  let best;
  for (let k = -1; k < 3; k++) {
    let [cx, cy] = [1, 0];
    if (k >= 0) {
      const j = ((k + 1) % 3) * 2;
      cx = pts[j] - pts[k * 2];
      cy = pts[j + 1] - pts[k * 2 + 1];
      const l = Math.hypot(cx, cy);
      if (l < 1e-6) continue;
      cx /= l;
      cy /= l;
    }
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i] * cx + pts[i + 1] * cy;
      const y = -pts[i] * cy + pts[i + 1] * cx;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const size = (x1 - x0) * (y1 - y0);
    if (!best || size < best.size * 0.999) best = { size, cx, cy, x0, y0, w: x1 - x0, h: y1 - y0 };
  }
  const out = new Float32Array(pts.length);
  const tall = best.h > best.w;
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i] * best.cx + pts[i + 1] * best.cy - best.x0;
    const y = -pts[i] * best.cy + pts[i + 1] * best.cx - best.y0;
    out[i] = tall ? y : x;
    out[i + 1] = tall ? best.w - x : y;
  }
  chart.pts = out;
  chart.w = tall ? best.h : best.w;
  chart.h = tall ? best.w : best.h;
}

function shareOf(chart, { min, max }) {
  const { position: p, index } = chart.mesh;
  let near = Infinity;
  for (const t of chart.tris)
    for (let k = 0; k < 3; k++) {
      const a = index[t * 3 + k] * 3;
      let d = 0;
      for (let i = 0; i < 3; i++) d += Math.max(min[i] - p[a + i], 0, p[a + i] - max[i]) ** 2;
      near = Math.min(near, d);
    }
  chart.inside = near < 0.16;
  // A pleat of cloth is a long strip a few texels wide: at the common density its light comes out as specks.
  const strip = chart.h < 0.06 && chart.h * chart.w > 0.015 ? 2.5 : 1;
  return (strip * (1 + Math.min(1, chart.bend * 8))) / (1 + Math.max(0, Math.sqrt(near) - 0.4) / 5);
}

const densityOf = (c, size, density) => Math.min(density * c.share, (size - 6) / Math.max(c.w, 1e-6));

const cells = (length) => (length < 1 ? THIN : Math.ceil(length) + PAD * 2);

function pack(charts, size, density) {
  const order = charts
    .map((c) => {
      const own = densityOf(c, size, density);
      return { c, w: cells(c.w * own), h: cells(c.h * own) };
    })
    .sort((a, b) => b.h - a.h || b.w - a.w);
  let [x, y, shelf] = [0, 0, 0];
  let column = { x: 0, w: 0, used: 0 };
  for (const { c, w, h } of order) {
    if (w <= column.w && column.used + h <= shelf) {
      c.x = column.x;
      c.y = y + column.used;
      column.used += h;
      continue;
    }
    if (x + w > size) {
      x = 0;
      y += shelf;
      shelf = 0;
    }
    if (y + h > size) return false;
    shelf ||= h;
    column = { x, w, used: h };
    c.x = x;
    c.y = y;
    x += w;
  }
  return true;
}

const place = (at, length) => (length < 1 ? [(at / Math.max(length, 1e-9)) * THIN, THIN / 2] : [at + PAD, at + PAD]);

export function unwrap(bytes, size, room) {
  const meshes = read(bytes);
  const targets = meshes.filter((m) => m.role === "target");
  const charts = targets.flatMap(chartsOf);
  for (const c of charts) c.share = shareOf(c, room);
  let [low, high] = [0.5, 1000];
  for (let i = 0; i < 24; i++) {
    const mid = Math.sqrt(low * high);
    if (pack(charts, size, mid)) low = mid;
    else high = mid;
  }
  if (!pack(charts, size, low)) throw new Error(`light map of ${size} px cannot hold ${charts.length} charts`);
  const sheets = new Map(targets.map((m) => [m, { bake: new Float32Array(m.triangles * 6), read: new Float32Array(m.triangles * 6) }]));
  for (const c of charts) {
    const { bake, read } = sheets.get(c.mesh);
    const own = densityOf(c, size, low);
    for (const [i, t] of c.tris.entries())
      for (let k = 0; k < 3; k++) {
        const u = place(c.pts[i * 6 + k * 2] * own, c.w * own);
        const v = place(c.pts[i * 6 + k * 2 + 1] * own, c.h * own);
        for (const [j, sheet] of [bake, read].entries()) {
          sheet[t * 6 + k * 2] = (c.x + u[j]) / size;
          sheet[t * 6 + k * 2 + 1] = (c.y + v[j]) / size;
        }
      }
  }
  const records = [];
  const parts = [];
  for (const m of targets) {
    const uv = sheets.get(m).read;
    const seen = new Map();
    const remap = [];
    const uv1 = [];
    const index = new Uint32Array(m.triangles * 3);
    for (let i = 0; i < index.length; i++) {
      const v = m.index[i];
      const [a, b] = [Math.round(uv[i * 2] * 65535), Math.round(uv[i * 2 + 1] * 65535)];
      const key = `${v},${a},${b}`;
      let j = seen.get(key);
      if (j === undefined) {
        j = remap.length;
        seen.set(key, j);
        remap.push(v);
        uv1.push(a, b);
      }
      index[i] = j;
    }
    records.push({ name: m.name, source: m.vertices, checksum: m.checksum, vertices: remap.length, triangles: m.triangles });
    parts.push(Uint32Array.from(remap), Uint16Array.from(uv1), index);
  }
  const corners = new Float32Array(targets.reduce((n, m) => n + m.triangles * 6, 0));
  const owner = new Uint32Array(corners.length / 6);
  let at = 0;
  for (const m of targets) {
    corners.set(sheets.get(m).bake, at);
    m.first = at / 6;
    at += m.triangles * 6;
  }
  for (const [i, c] of charts.entries()) for (const t of c.tris) owner[c.mesh.first + t] = i;
  const seams = Float32Array.from(targets.flatMap((m) => m.seams.flatMap((corner) => corner.flatMap((c) => [...sheets.get(m).read.subarray(c * 2, c * 2 + 2)]))));
  return { records, parts, corners, owner, seams, inside: Uint8Array.from(charts, (c) => Number(c.inside)), density: low, charts: charts.length };
}
