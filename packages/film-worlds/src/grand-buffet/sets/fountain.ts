import * as THREE from "three";

import { lathe, mesh } from "../kit";
import type { Materials } from "../materials";

const TIERS = [
  { y: 0.245, r: 0.138, lands: 0.108 },
  { y: 0.37, r: 0.104, lands: 0.262 },
  { y: 0.48, r: 0.072, lands: 0.384 },
  { y: 0.565, r: 0.042, lands: 0.492 },
];
const AROUND = 200;
const POOL = { y: 0.104, r: 0.172 };

function curtain({ y, r, lands }: (typeof TIERS)[number], seed: number) {
  const dome: [number, number][] = [[0.026, y + 0.03], [r * 0.45, y + 0.024], [r * 0.75, y + 0.014], [r * 0.93, y + 0.005], [r, y - 0.003]];
  const drop = y - 0.003 - lands;
  const fall = Array.from({ length: 13 }, (_, i): [number, number] => {
    const k = (i + 1) / 13;
    return [r * (1 + 0.035 * Math.sin(Math.min(1, k * 4) * Math.PI * 0.5) - 0.11 * k), y - 0.003 - drop * k];
  });
  const rings = [...dome, ...fall];
  const at: number[] = [];
  const index: number[] = [];
  rings.forEach(([radius, height], j) => {
    const k = Math.max(0, (j - dome.length + 1) / fall.length);
    for (let i = 0; i < AROUND; i++) {
      const a = (i / AROUND) * Math.PI * 2;
      const folds = 0.5 * Math.sin(a * 9 + seed) + 0.32 * Math.sin(a * 14 + seed * 2.3 + k * 0.8) + 0.18 * Math.sin(a * 23 + seed * 3.7 - k);
      const out = radius + (0.0006 + 0.006 * k ** 0.8) * folds;
      at.push(Math.cos(a) * out, height, Math.sin(a) * out);
      if (j) {
        const [p, q] = [(j - 1) * AROUND + i, (j - 1) * AROUND + ((i + 1) % AROUND)];
        index.push(p, q, p + AROUND, q, q + AROUND, p + AROUND);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
function pool() {
  const g = new THREE.RingGeometry(0.02, POOL.r, 160, 46).rotateX(-Math.PI / 2);
  const p = g.getAttribute("position");
  const landing = TIERS[0]!.r * 0.92;
  for (let i = 0; i < p.count; i++) {
    const [x, z] = [p.getX(i), p.getZ(i)];
    const [r, a] = [Math.hypot(x, z), Math.atan2(z, x)];
    const off = r - landing - 0.004 * Math.sin(a * 9);
    p.setY(i, 0.0035 * Math.exp(-((off / 0.007) ** 2)) + 0.0016 * Math.cos(off * 420) * Math.exp(-Math.abs(off) * 45));
  }
  g.computeVertexNormals();
  return g;
}

export function chocolateFountain(m: Materials) {
  const g = new THREE.Group();
  g.name = "Chocolate fountain";
  const chocolate = new THREE.MeshStandardMaterial({ color: "#3d1a0a", roughness: 0.17, side: THREE.DoubleSide });
  chocolate.name = "melted chocolate";
  g.add(
    lathe([[0, 0], [0.135, 0], [0.138, 0.006], [0.132, 0.012], [0.12, 0.05], [0.118, 0.062], [0.15, 0.068], [0.188, 0.088], [0.196, 0.122], [0.199, 0.125], [0.196, 0.128], [0.191, 0.125], [0.183, 0.095], [0.15, 0.078], [0, 0.076]], m.chrome, 72),
    lathe([[0.024, 0.09], [0.024, 0.6], [0.03, 0.606], [0.03, 0.62], [0.018, 0.632], [0, 0.636]], m.chrome, 32),
  );
  mesh(new THREE.TorusGeometry(0.121, 0.004, 8, 60).rotateX(Math.PI / 2), m.blackMatte, [0, 0.052, 0], g);
  mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.012, 24).rotateX(Math.PI / 2), m.blackMatte, [0, 0.03, 0.128], g);
  for (const [i, tier] of TIERS.entries()) mesh(curtain(tier, i * 1.9 + 0.4), chocolate, [0, 0, 0], g);
  mesh(new THREE.SphereGeometry(0.03, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.7, 1), chocolate, [0, 0.592, 0], g);
  mesh(pool(), chocolate, [0, POOL.y, 0], g);
  return g;
}
