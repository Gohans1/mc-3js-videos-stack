import { box } from "film-stage/set-kit";
import * as THREE from "three";

import { plain } from "./kit";
import { CEILING } from "./layout";
import { CURTAIN, PANIC, SCENE } from "./story-plan";

const FULLNESS = 1.9;
const PLEATS = 46;
const COLS = PLEATS * 6;
const ROWS = 18;
const TOP = CEILING - 0.045;
const HEM = 0.025;

export function restingLead(t: number) {
  const shut = t >= PANIC.release && t < SCENE.monday;
  return { lead: shut ? CURTAIN.closed : CURTAIN.open, swing: 0 };
}

export function createCurtain(fabric: THREE.MeshStandardMaterial) {
  const group = new THREE.Group();
  group.name = "Curtain";
  const track = box(CURTAIN.end - CURTAIN.closed + 0.06, 0.022, 0.05, plain("#cfd2d4", 0.35, 0.85, "Curtain track"), [CURTAIN.closed - 0.03, CEILING - 0.022, CURTAIN.z - 0.025], group);
  track.castShadow = false;

  const geo = new THREE.PlaneGeometry(1, 1, COLS, ROWS);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  const fabricLength = (CURTAIN.end - CURTAIN.closed) * FULLNESS;
  const drop = TOP - HEM;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, uv.getX(i) * fabricLength, uv.getY(i) * drop);
  const material = fabric.clone();
  material.side = THREE.DoubleSide;
  material.name = "Curtain linen";
  const cloth = new THREE.Mesh(geo, material);
  cloth.name = "Curtain cloth";
  cloth.castShadow = true;
  cloth.receiveShadow = true;
  cloth.frustumCulled = false;
  group.add(cloth);

  const half = fabricLength / (2 * PLEATS);
  const draw = (lead: number, swing = 0) => {
    const width = CURTAIN.end - lead;
    const depth = Math.min(0.11, Math.sqrt(Math.max(0, half * half - (width / (2 * PLEATS)) ** 2)));
    for (let row = 0; row <= ROWS; row++) {
      const v = row / ROWS;
      const y = TOP - v * drop;
      const hang = v ** 1.6;
      for (let col = 0; col <= COLS; col++) {
        const s = col / COLS;
        const i = row * (COLS + 1) + col;
        const loose = (1 - s) ** 0.6;
        const x = lead + s * width + swing * hang * loose;
        const z = CURTAIN.z + 0.5 * depth * Math.sin(s * PLEATS * Math.PI * 2) * (0.85 + 0.15 * v);
        pos.setXYZ(i, x, y, z);
        uv.setX(i, s * fabricLength);
      }
    }
    pos.needsUpdate = true;
    uv.needsUpdate = true;
    geo.computeVertexNormals();
  };
  const show = (t: number) => {
    const { lead, swing } = restingLead(t);
    draw(lead, swing);
  };
  return { group, draw, show };
}
export type Curtain = ReturnType<typeof createCurtain>;
