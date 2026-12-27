import { mulberry32 } from "film-stage/random";
import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

import { bevelledBox, type Kit, polygon, type V3 } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";
import { boat, flagpole, guardTower, reeds, signPost } from "./shared";

export const YALU = {
  waterY: -3,
  bankX: 330,
  chinaEdge: 40,
  promenadeBack: 60,
  roadBack: 72,
  nkEdge: -80,
  friendshipX: -20,
  brokenX: 20,
  friendshipDeck: 8,
  brokenDeck: 2.2,
} as const;

// ---------------------------------------------------------------- prints

const OFFICE_KEYS = [0, 1, 2].map((v) =>
  drawnKey("yalu_office_" + v, {
    w: 12,
    h: 3.4,
    pxPerM: 44,
    roughness: 0.35,
    draw(c, w, h) {
      const r = mulberry32(101 + v * 17);
      c.fillStyle = "#1b2830";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#3d4448";
      c.fillRect(0, h * 0.78, w, h * 0.22);
      c.fillStyle = "#565d60";
      c.fillRect(0, h * 0.78, w, h * 0.04);
      const bays = 8;
      for (let i = 0; i < bays; i++) {
        const x = (i / bays) * w;
        const bw = w / bays;
        const tone = 0.72 + r() * 0.55;
        const g = c.createLinearGradient(0, 0, 0, h * 0.78);
        g.addColorStop(0, "rgb(" + Math.round(54 * tone) + "," + Math.round(80 * tone) + "," + Math.round(96 * tone) + ")");
        g.addColorStop(1, "rgb(" + Math.round(22 * tone) + "," + Math.round(38 * tone) + "," + Math.round(48 * tone) + ")");
        c.fillStyle = g;
        c.fillRect(x + 2, 0, bw - 4, h * 0.78);
        if (r() < 0.3) {
          c.fillStyle = "rgba(238, 205, 140, " + (0.3 + r() * 0.45).toFixed(2) + ")";
          c.fillRect(x + bw * 0.12, h * 0.16, bw * 0.76, h * 0.5);
          c.fillStyle = "rgba(30,36,40,0.55)";
          for (let b = 0; b < 4; b++) c.fillRect(x + bw * 0.12, h * (0.2 + b * 0.11), bw * 0.76, h * 0.03);
        }
        c.fillStyle = "#2a3236";
        c.fillRect(x - 1.5, 0, 3, h * 0.78);
      }
      c.fillStyle = "#222a2e";
      c.fillRect(0, 0, w, h * 0.05);
    },
  }),
);

const RES_KEYS = [0, 1, 2].map((v) =>
  drawnKey("yalu_res_" + v, {
    w: 12,
    h: 3.2,
    pxPerM: 44,
    roughness: 0.8,
    draw(c, w, h) {
      const r = mulberry32(211 + v * 29);
      c.fillStyle = ["#b3ada0", "#a9a59c", "#9fa3a6"][v]!;
      c.fillRect(0, 0, w, h);
      c.fillStyle = "rgba(0,0,0,0.08)";
      c.fillRect(0, h * 0.94, w, h * 0.06);
      const bays = 6;
      for (let i = 0; i < bays; i++) {
        const x = (i + 0.5) * (w / bays);
        const ww = w * 0.085;
        const wh = h * 0.5;
        c.fillStyle = "#e6e2d8";
        c.fillRect(x - ww - 2, h * 0.2 - 2, ww * 2 + 4, wh + 4);
        const g = c.createLinearGradient(0, h * 0.2, 0, h * 0.2 + wh);
        g.addColorStop(0, "#3a4c58");
        g.addColorStop(1, "#1a242b");
        c.fillStyle = g;
        c.fillRect(x - ww, h * 0.2, ww * 2, wh);
        c.fillStyle = "#d8d4ca";
        c.fillRect(x - 1, h * 0.2, 2, wh);
        if (r() < 0.25) {
          c.fillStyle = "rgba(240, 205, 140, 0.55)";
          c.fillRect(x - ww, h * 0.2, ww * 2, wh);
        }
        if (i % 2 === 0) {
          c.fillStyle = "rgba(40,44,48,0.85)";
          for (let b = 0; b <= 10; b++) c.fillRect(x - ww * 1.5 + (b / 10) * ww * 3, h * 0.62, 2, h * 0.3);
          c.fillRect(x - ww * 1.5, h * 0.6, ww * 3, 3);
          c.fillStyle = "rgba(0,0,0,0.18)";
          c.fillRect(x - ww * 1.5, h * 0.9, ww * 3, h * 0.06);
        }
        if (r() < 0.4) {
          c.fillStyle = "#c9c9c4";
          c.fillRect(x + ww + 4, h * 0.55, w * 0.03, h * 0.16);
        }
        c.fillStyle = "rgba(40,40,38,0.10)";
        c.fillRect(x - ww * 0.6, h * 0.72, ww * 0.5, h * 0.28);
      }
    },
  }),
);

const SINUIJU_KEYS = [0, 1, 2].map((v) =>
  drawnKey("yalu_sinuiju_" + v, {
    w: 10,
    h: 3.0,
    pxPerM: 40,
    roughness: 0.9,
    draw(c, w, h) {
      const r = mulberry32(307 + v * 31);
      c.fillStyle = ["#8e897e", "#9a9488", "#7f7c74"][v]!;
      c.fillRect(0, 0, w, h);
      for (let i = 0; i < 26; i++) {
        const x = r() * w;
        const y = r() * h;
        const rad = 8 + r() * 40;
        const g = c.createRadialGradient(x, y, 0, x, y, rad);
        g.addColorStop(0, r() < 0.65 ? "rgba(50,48,42,0.22)" : "rgba(230,225,210,0.16)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        c.fillStyle = g;
        c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      c.fillStyle = "rgba(40,38,34,0.25)";
      c.fillRect(0, h * 0.95, w, h * 0.05);
      const bays = 5;
      for (let i = 0; i < bays; i++) {
        const x = (i + 0.5) * (w / bays);
        const ww = w * 0.075;
        const wh = h * 0.42;
        c.fillStyle = "#a39d8f";
        c.fillRect(x - ww - 3, h * 0.24 - 3, ww * 2 + 6, wh + 6);
        c.fillStyle = r() < 0.22 ? "#4a3f33" : "#131a1d";
        c.fillRect(x - ww, h * 0.24, ww * 2, wh);
        c.fillStyle = "#9a9486";
        c.fillRect(x - 1.5, h * 0.24, 3, wh);
        c.fillRect(x - ww, h * 0.24 + wh * 0.48, ww * 2, 2.5);
        const g = c.createLinearGradient(0, h * 0.66, 0, h);
        g.addColorStop(0, "rgba(35,32,28,0.35)");
        g.addColorStop(1, "rgba(35,32,28,0)");
        c.fillStyle = g;
        c.fillRect(x - ww, h * 0.66, ww * 2, h * 0.34);
        if (r() < 0.1) {
          c.fillStyle = "rgba(210,200,180,0.16)";
          c.fillRect(x - ww, h * 0.24, ww * 2, wh);
        }
      }
      c.strokeStyle = "rgba(30,28,24,0.4)";
      c.lineWidth = 1.2;
      for (let i = 0; i < 3; i++) {
        let x = r() * w;
        let y = r() * h * 0.4;
        c.beginPath();
        c.moveTo(x, y);
        for (let k = 0; k < 5; k++) {
          x += (r() - 0.5) * 30;
          y += 8 + r() * 16;
          c.lineTo(x, y);
        }
        c.stroke();
      }
    },
  }),
);

const SHOP_NAMES: readonly (readonly [string, string])[] = [
  ["朝鲜特产", "纪念品 · 冷饮"],
  ["鸭绿江旅行社", "边境游 · 船票"],
  ["丹东海鲜", "海鲜烧烤"],
  ["江畔咖啡", "COFFEE · TEA"],
];
const SHOP_KEYS = SHOP_NAMES.map(([a, b], v) =>
  drawnKey("yalu_shop_" + v, {
    w: 12,
    h: 4.6,
    pxPerM: 44,
    roughness: 0.5,
    draw(c, w, h) {
      const r = mulberry32(401 + v * 13);
      c.fillStyle = "#2a2d30";
      c.fillRect(0, 0, w, h);
      c.fillStyle = ["#b3201c", "#1f4f9a", "#b3201c", "#2d4a3a"][v]!;
      c.fillRect(0, 0, w, h * 0.26);
      text(c, a!, w * 0.5, h * 0.105, h * 0.13, { align: "center", colour: "#f6e7b0", weight: 800, max: w * 0.9 });
      text(c, b!, w * 0.5, h * 0.205, h * 0.055, { align: "center", colour: "#f2efe6", weight: 600, max: w * 0.9 });
      const bays = 4;
      for (let i = 0; i < bays; i++) {
        const x = (i + 0.08) * (w / bays);
        const bw = (w / bays) * 0.84;
        const g = c.createLinearGradient(0, h * 0.3, 0, h * 0.92);
        g.addColorStop(0, "#d9b877");
        g.addColorStop(0.55, "#a8854f");
        g.addColorStop(1, "#3a3328");
        c.fillStyle = g;
        c.fillRect(x, h * 0.3, bw, h * 0.62);
        c.fillStyle = "rgba(40,30,20,0.45)";
        for (let s = 0; s < 3; s++) c.fillRect(x, h * (0.42 + s * 0.14), bw, h * 0.02);
        for (let k = 0; k < 10; k++) c.fillRect(x + r() * bw * 0.9, h * (0.34 + Math.floor(r() * 3) * 0.14), bw * 0.06, h * 0.08);
        c.fillStyle = "rgba(160,190,205,0.16)";
        c.beginPath();
        c.moveTo(x, h * 0.3);
        c.lineTo(x + bw * 0.5, h * 0.3);
        c.lineTo(x + bw * 0.15, h * 0.92);
        c.lineTo(x, h * 0.92);
        c.fill();
        c.fillStyle = "#1c1f22";
        c.fillRect(x + bw, h * 0.3, (w / bays) * 0.08, h * 0.62);
      }
      c.fillStyle = "#3a3d40";
      c.fillRect(0, h * 0.92, w, h * 0.08);
    },
  }),
);

const SINUIJU_SHOP_NAMES: readonly (readonly [string, string])[] = [
  ["인민상점", "식료품 · 일용품"],
  ["국경려관", "려관 · 식당"],
];
const SINUIJU_SHOP_KEYS = SINUIJU_SHOP_NAMES.map(([a, b], v) =>
  drawnKey("yalu_sinuiju_shop_" + v, {
    w: 10,
    h: 3.2,
    pxPerM: 40,
    roughness: 0.9,
    draw(c, w, h) {
      const r = mulberry32(503 + v * 7);
      c.fillStyle = v ? "#8a857a" : "#938d80";
      c.fillRect(0, 0, w, h);
      for (let i = 0; i < 16; i++) {
        const x = r() * w;
        const y = r() * h;
        const rad = 10 + r() * 36;
        const g = c.createRadialGradient(x, y, 0, x, y, rad);
        g.addColorStop(0, "rgba(40,38,32,0.22)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        c.fillStyle = g;
        c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      c.fillStyle = v ? "#6a2a24" : "#2a3f5e";
      c.fillRect(w * 0.06, h * 0.06, w * 0.88, h * 0.2);
      text(c, a!, w * 0.5, h * 0.16, h * 0.13, { align: "center", colour: "#d8cfb8", weight: 800, max: w * 0.84 });
      c.fillStyle = "#1a1d1f";
      c.fillRect(w * 0.42, h * 0.34, w * 0.16, h * 0.62);
      c.fillStyle = "#5a4a3a";
      c.fillRect(w * 0.42, h * 0.34, w * 0.16, h * 0.04);
      for (const x of [0.1, 0.66]) {
        c.fillStyle = "#c9c3b4";
        c.fillRect(w * x - 3, h * 0.36 - 3, w * 0.24 + 6, h * 0.34 + 6);
        c.fillStyle = "#1b2226";
        c.fillRect(w * x, h * 0.36, w * 0.24, h * 0.34);
        c.fillStyle = "#c9c3b4";
        c.fillRect(w * (x + 0.12) - 1.5, h * 0.36, 3, h * 0.34);
      }
      c.fillStyle = "rgba(30,28,24,0.3)";
      c.fillRect(0, h * 0.94, w, h * 0.06);
    },
  }),
);

const TICKET_KEY = drawnKey("yalu_ticket", {
  w: 2.8,
  h: 0.72,
  pxPerM: 700,
  draw(c, w, h) {
    c.fillStyle = "#b3201c";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#f6e7b0";
    c.lineWidth = w * 0.012;
    c.strokeRect(w * 0.015, h * 0.06, w * 0.97, h * 0.88);
    text(c, "断桥售票处", w * 0.5, h * 0.36, h * 0.34, { align: "center", colour: "#fff", weight: 800 });
    text(c, "BROKEN BRIDGE TICKETS · ¥30", w * 0.5, h * 0.72, h * 0.13, { align: "center", colour: "#f6e7b0", weight: 700 });
  },
});

const FRIENDSHIP_KEY = drawnKey("yalu_friendship", {
  w: 4.8,
  h: 0.95,
  pxPerM: 420,
  draw(c, w, h) {
    c.fillStyle = "#1f4f9a";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#f2f2ee";
    c.lineWidth = w * 0.008;
    c.strokeRect(w * 0.012, h * 0.07, w * 0.976, h * 0.86);
    text(c, "中朝友谊桥", w * 0.5, h * 0.38, h * 0.42, { align: "center", colour: "#fff", weight: 800 });
    text(c, "SINO-KOREAN FRIENDSHIP BRIDGE", w * 0.5, h * 0.76, h * 0.15, { align: "center", colour: "#f2f2ee", weight: 700 });
  },
});

const PLATFORM_KEY = drawnKey("yalu_platform", {
  w: 3.2,
  h: 0.7,
  pxPerM: 600,
  draw(c, w, h) {
    c.fillStyle = "#2d6b3f";
    c.fillRect(0, 0, w, h);
    text(c, "断桥观景台", w * 0.5, h * 0.36, h * 0.34, { align: "center", colour: "#fff", weight: 800 });
    text(c, "VIEWING PLATFORM", w * 0.5, h * 0.72, h * 0.15, { align: "center", colour: "#e6f0e2", weight: 700 });
  },
});

const BOAT_NAME_KEY = drawnKey("yalu_boat_name", {
  w: 3.4,
  h: 0.55,
  pxPerM: 500,
  draw(c, w, h) {
    c.fillStyle = "#f0ede6";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#b3201c";
    c.fillRect(0, 0, w, h * 0.08);
    c.fillRect(0, h * 0.92, w, h * 0.08);
    text(c, "鸭绿江号", w * 0.5, h * 0.42, h * 0.42, { align: "center", colour: "#b3201c", weight: 800 });
    text(c, "YALU RIVER TOUR", w * 0.5, h * 0.76, h * 0.16, { align: "center", colour: "#1f4f9a", weight: 700 });
  },
});

const SKYLINE_SIGN_KEY = drawnKey("yalu_skyline_sign", {
  w: 10,
  h: 2.4,
  pxPerM: 96,
  draw(c, w, h) {
    c.fillStyle = "#b3201c";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#f6e7b0";
    c.lineWidth = w * 0.006;
    c.strokeRect(w * 0.01, h * 0.06, w * 0.98, h * 0.88);
    text(c, "中国 · 丹东", w * 0.5, h * 0.4, h * 0.46, { align: "center", colour: "#fff", weight: 800 });
    text(c, "DANDONG · YALU RIVER", w * 0.5, h * 0.78, h * 0.16, { align: "center", colour: "#f6e7b0", weight: 700 });
  },
});

const SHOP_SIGN_KEY = drawnKey("yalu_shop_sign", {
  w: 2.8,
  h: 0.7,
  pxPerM: 600,
  draw(c, w, h) {
    c.fillStyle = "#b3201c";
    c.fillRect(0, 0, w, h);
    text(c, "朝鲜特产 · 纪念品 · 冷饮", w * 0.5, h * 0.5, h * 0.34, { align: "center", colour: "#f6e7b0", weight: 800, max: w * 0.94 });
  },
});

// ---------------------------------------------------------------- river

const RIVER_SHADER = {
  name: "YaluRiver",
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uTime: { value: 0 },
    uDeep: { value: new THREE.Color("#16261f") },
    uShallow: { value: new THREE.Color("#3a5544") },
  },
  vertexShader: `
    uniform mat4 textureMatrix;
    varying vec4 vSeen;
    varying vec3 vWorld;
    void main() {
      vSeen = textureMatrix * vec4(position, 1.0);
      vec4 w = modelMatrix * vec4(position, 1.0);
      vWorld = w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec3 uDeep;
    uniform vec3 uShallow;
    varying vec4 vSeen;
    varying vec3 vWorld;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    void main() {
      vec2 p = vWorld.xz;
      vec2 q = vec2(p.x * 0.08 - uTime * 0.06, p.y * 0.36);
      float n1 = noise(q) - 0.5;
      float n2 = noise(q * 2.4 + vec2(3.1, 7.7)) - 0.5;
      float n3 = noise(q * 5.3 + vec2(-1.7, 2.3)) - 0.5;
      vec2 ripple = vec2(n1 * 0.55 + n2 * 0.3 + n3 * 0.15, n2 * 0.5 + n3 * 0.35);
      float dist = length(cameraPosition - vWorld);
      float fade = 1.0 / (1.0 + dist * 0.01);
      vec2 base = vSeen.xy / max(vSeen.w, 0.0001);
      vec2 uv = clamp(base + ripple * vec2(0.03, 0.055) * fade, 0.002, 0.998);
      vec3 refl = texture2D(tDiffuse, uv).rgb;
      vec3 viewDir = normalize(cameraPosition - vWorld);
      float fres = pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 3.0);
      float mixR = mix(0.3, 0.9, fres);
      vec3 deep = mix(uDeep, uShallow, clamp(0.5 + n1 * 1.6 + n2 * 0.9, 0.0, 1.0));
      vec3 col = mix(deep, refl * color, mixR);
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

export function riverMirror(width: number, depth: number) {
  const river = new Reflector(new THREE.PlaneGeometry(width, depth), {
    color: 0xffffff,
    textureWidth: 1024,
    textureHeight: 1024,
    clipBias: 0.003,
    shader: RIVER_SHADER,
  });
  river.name = "Yalu river";
  river.rotation.x = -Math.PI / 2;
  river.userData.noBake = true;
  return river;
}

// ---------------------------------------------------------------- helpers

const UP = new THREE.Vector3(0, 1, 0);

export function beam(k: Kit, mat: string, a: V3, b: V3, w: number, d = w, bevel = 0.008) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const dir = to.clone().sub(from);
  const len = dir.length();
  if (len < 1e-4) return;
  const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize());
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q).setPosition(from.add(to).multiplyScalar(0.5));
  k.geo(mat, bevelledBox(w, len, d, Math.min(bevel, w * 0.3, len * 0.3)), m);
}

export function railAlong(
  k: Kit,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  y: number,
  opts: { height?: number; spacing?: number; post?: string; rail?: string; panel?: string } = {},
) {
  const h = opts.height ?? 1.12;
  const post = opts.post ?? "steel#3a4448";
  const rail = opts.rail ?? "steel#4a555a";
  const len = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.max(1, Math.round(len / (opts.spacing ?? 2.4)));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const px = x0 + (x1 - x0) * t;
    const pz = z0 + (z1 - z0) * t;
    k.box(post, 0.075, h + 0.06, 0.075, px, y, pz, { bevel: 0.008 });
    k.box(post, 0.11, 0.05, 0.11, px, y + h + 0.04, pz, { bevel: 0.01 });
  }
  for (const [yy, th, wd] of [
    [h, 0.06, 0.09],
    [h * 0.62, 0.035, 0.045],
    [h * 0.3, 0.035, 0.045],
  ] as const) {
    beam(k, rail, [x0, y + yy + th / 2, z0], [x1, y + yy + th / 2, z1], wd, th, 0.008);
  }
  if (opts.panel) {
    const ry = -Math.atan2(z1 - z0, x1 - x0);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      k.at(x0 + (x1 - x0) * t, y + h * 0.36, z0 + (z1 - z0) * t, ry, () =>
        k.box(opts.panel!, len / n - 0.16, h * 0.42, 0.025, 0, 0, 0, { bevel: 0.004 }),
      );
    }
  }
}

function tilePrint(k: Kit, key: string, moduleW: number, h: number, width: number, x: number, y: number, z: number, ry: number) {
  const n = Math.max(1, Math.round(width / moduleW));
  const seg = width / n;
  k.at(x, y, z, ry, () => {
    for (let i = 0; i < n; i++) k.print(key, seg, h, -width / 2 + (i + 0.5) * seg, 0, 0.03);
  });
}

// ---------------------------------------------------------------- promenade furniture

function promenadeLamp(k: Kit, x: number, z: number, y = 0, opts: { height?: number; banner?: boolean } = {}) {
  const h = opts.height ?? 4.6;
  k.cyl("paint#26343a", 0.2, 0.55, x, y, z, { r2: 0.14, sides: 12 });
  k.cyl("paint#26343a", 0.075, h, x, y + 0.5, z, { r2: 0.05, sides: 10 });
  k.box("paint#26343a", 1.7, 0.07, 0.07, x, y + h + 0.42, z, { bevel: 0.012 });
  for (const s of [-1, 1]) {
    k.cyl("paint#26343a", 0.03, 0.22, x + s * 0.78, y + h + 0.24, z, { sides: 8 });
    k.cyl("glow4#ffe3b0", 0.15, 0.3, x + s * 0.78, y + h - 0.02, z, { r2: 0.2, sides: 12 });
    k.cyl("paint#26343a", 0.23, 0.06, x + s * 0.78, y + h + 0.28, z, { r2: 0.1, sides: 12 });
  }
  if (opts.banner) {
    for (const s of [-1, 1]) k.box("paint#b3201c", 0.5, 1.25, 0.02, x + s * 0.42, y + 2.5, z + 0.05, { bevel: 0.004 });
  }
}

function tree(k: Kit, x: number, z: number, y: number, s: number, seed: number, opts: { pit?: boolean; dark?: boolean } = {}) {
  const r = mulberry32(seed * 53 + 11);
  if (opts.pit !== false) {
    k.box("dirt#3f362c", 1.7 * s, 0.03, 1.7 * s, x, y, z, { bevel: 0 });
    for (const side of [-1, 1]) {
      k.box("steel#3a3f42", 1.8 * s, 0.05, 0.08, x, y, z + side * 0.86 * s, { bevel: 0.006 });
      k.box("steel#3a3f42", 0.08, 0.05, 1.8 * s, x + side * 0.86 * s, y, z, { bevel: 0.006 });
    }
  }
  const trunkH = 3.1 * s;
  k.cyl("bark#5a4a3a", 0.17 * s, trunkH, x, y, z, { r2: 0.1 * s, sides: 8 });
  for (let i = 0; i < 3; i++) {
    const a = r() * Math.PI * 2;
    beam(k, "bark#5a4a3a", [x, y + trunkH * 0.75, z], [x + Math.cos(a) * 1.1 * s, y + trunkH + 0.9 * s, z + Math.sin(a) * 1.1 * s], 0.09 * s, 0.09 * s, 0.01);
  }
  const blob = new THREE.IcosahedronGeometry(1, 1);
  const mats = opts.dark ? ["grass#35442c", "grass#2e3b27"] : ["grass#3d5232", "grass#34462b", "grass#465c3a"];
  for (let i = 0; i < 9; i++) {
    const a = (i / 8) * Math.PI * 2 + r();
    const rad = (i === 0 ? 0 : 0.85 + r() * 0.55) * s;
    const cx = x + Math.cos(a) * rad;
    const cz = z + Math.sin(a) * rad;
    const cy = y + trunkH + (i === 0 ? 1.45 : 0.45 + r() * 1.0) * s;
    const sc = (i === 0 ? 1.3 : 0.78 + r() * 0.38) * s;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(r(), r() * 6, r())),
      new THREE.Vector3(sc, sc * (0.72 + r() * 0.2), sc),
    );
    k.geo(mats[i % mats.length]!, blob, m);
  }
}

function bench(k: Kit, x: number, z: number, ry = 0, y = 0) {
  k.at(x, y, z, ry, () => {
    for (let i = 0; i < 5; i++) k.box("timber#7a5a3a", 1.85, 0.045, 0.085, 0, 0.42, -0.2 + i * 0.1, { bevel: 0.01 });
    for (let i = 0; i < 4; i++) k.box("timber#7a5a3a", 1.85, 0.085, 0.04, 0, 0.55 + i * 0.11, 0.3 + i * 0.025, { bevel: 0.01, rx: -0.18 });
    for (const s of [-1, 1]) {
      k.box("steel#2c3336", 0.06, 0.42, 0.06, s * 0.78, 0, -0.18, { bevel: 0.008 });
      k.box("steel#2c3336", 0.06, 0.86, 0.06, s * 0.78, 0, 0.28, { bevel: 0.008 });
      k.box("steel#2c3336", 0.06, 0.05, 0.56, s * 0.78, 0.38, 0.04, { bevel: 0.008 });
      k.box("steel#2c3336", 0.06, 0.05, 0.5, s * 0.78, 0.6, 0.02, { bevel: 0.008 });
    }
  });
}

function ticketBooth(k: Kit, x: number, z: number, ry: number) {
  k.at(x, 0, z, ry, () => {
    k.box("concrete#8f8a80", 3.6, 0.12, 3.0, 0, 0, 0, { bevel: 0.02 });
    k.box("paint#d9d3c3", 3.3, 2.5, 2.6, 0, 0.12, 0, { bevel: 0.03 });
    for (const s of [-1, 1]) k.box("roofTile#3d4a52", 3.9, 0.12, 1.75, 0, 2.86, s * 0.72, { bevel: 0.02, rx: s * 0.32 });
    k.box("roofTile#2f3a40", 3.95, 0.14, 0.2, 0, 3.3, 0, { bevel: 0.02 });
    k.box("glassDark#2f3d42", 2.0, 1.05, 0.05, 0, 1.25, -1.32, { bevel: 0.01 });
    k.box("timber#8a6a48", 2.2, 0.07, 0.34, 0, 1.16, -1.44, { bevel: 0.01 });
    for (const s of [-1, 1]) k.box("paint#d9d3c3", 0.12, 1.25, 0.1, s * 1.05, 1.2, -1.34, { bevel: 0.01 });
    k.box("paint#b3201c", 2.9, 0.78, 0.06, 0, 2.06, -1.31, { bevel: 0.01 });
    k.print(TICKET_KEY, 2.8, 0.72, 0, 2.45, -1.35, { ry: Math.PI });
    k.print(SHOP_SIGN_KEY, 2.4, 0.6, 1.68, 1.9, 0, { ry: Math.PI / 2 });
  });
}

export function tourBoat(k: Kit, opts: { length?: number; hull?: string; stripe?: string; name?: boolean } = {}) {
  const L = opts.length ?? 18;
  const B = 4.4;
  const hull = opts.hull ?? "paint#e9e6df";
  const stripe = opts.stripe ?? "paint#245a94";
  const shape = new THREE.Shape();
  shape.moveTo(-L / 2, -B / 2);
  shape.lineTo(L * 0.22, -B / 2);
  shape.quadraticCurveTo(L * 0.42, -B * 0.42, L / 2, 0);
  shape.quadraticCurveTo(L * 0.42, B * 0.42, L * 0.22, B / 2);
  shape.lineTo(-L / 2, B / 2);
  shape.closePath();
  k.extrude(hull, shape, 1.7, { bevel: 0.05, matrix: new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 0.85, 0) });
  for (const s of [-1, 1]) {
    k.box(stripe, L * 0.7, 0.24, 0.06, -L * 0.13, 1.02, s * (B / 2 + 0.02), { bevel: 0.02 });
    k.box("paint#8a2a22", L * 0.7, 0.12, 0.06, -L * 0.13, 0.3, s * (B / 2 + 0.02), { bevel: 0.02 });
  }
  k.box("timber#9a7a52", L * 0.86, 0.08, B - 0.5, -L * 0.05, 1.62, 0, { bevel: 0.01 });
  // main cabin
  k.box("paint#f0ede6", L * 0.56, 2.0, B - 1.0, -L * 0.1, 1.7, 0, { bevel: 0.03 });
  for (const s of [-1, 1]) {
    k.box("glassDark#2f3d42", L * 0.5, 0.85, 0.05, -L * 0.1, 2.25, s * ((B - 1.0) / 2 + 0.02), { bevel: 0.01 });
    for (let i = 0; i <= 6; i++) k.box("paint#d8d4cb", 0.07, 0.9, 0.07, -L * 0.1 - L * 0.25 + (i / 6) * L * 0.5, 2.22, s * ((B - 1.0) / 2 + 0.03), { bevel: 0.006 });
  }
  k.box("glassDark#2f3d42", 0.05, 0.85, B - 1.6, -L * 0.1 + L * 0.28 + 0.02, 2.25, 0, { bevel: 0.01 });
  // upper deck
  k.box("paint#dcd8cf", L * 0.6, 0.14, B - 0.8, -L * 0.1, 3.7, 0, { bevel: 0.02 });
  const uy = 3.84;
  railAlong(k, -L * 0.4, -(B - 0.8) / 2 + 0.08, L * 0.2, -(B - 0.8) / 2 + 0.08, uy, { height: 0.95, spacing: 1.6, post: "paint#e8e5dd", rail: "paint#e8e5dd" });
  railAlong(k, -L * 0.4, (B - 0.8) / 2 - 0.08, L * 0.2, (B - 0.8) / 2 - 0.08, uy, { height: 0.95, spacing: 1.6, post: "paint#e8e5dd", rail: "paint#e8e5dd" });
  railAlong(k, -L * 0.4, -(B - 0.8) / 2 + 0.08, -L * 0.4, (B - 0.8) / 2 - 0.08, uy, { height: 0.95, spacing: 1.6, post: "paint#e8e5dd", rail: "paint#e8e5dd" });
  // canopy
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.cyl("paint#e8e5dd", 0.045, 1.75, -L * 0.16 + sx * L * 0.15, uy, sz * (B / 2 - 0.75), { sides: 8 });
  k.box("paint#2f5f9a", L * 0.36, 0.1, B - 1.1, -L * 0.16, uy + 1.75, 0, { bevel: 0.02 });
  // wheelhouse
  k.box("paint#f0ede6", 2.2, 1.5, 2.2, L * 0.16, uy, 0, { bevel: 0.03 });
  k.box("glassDark#2f3d42", 0.05, 0.7, 1.8, L * 0.16 + 1.12, uy + 0.55, 0, { bevel: 0.01 });
  for (const s of [-1, 1]) k.box("glassDark#2f3d42", 1.6, 0.7, 0.05, L * 0.16, uy + 0.55, s * 1.12, { bevel: 0.01 });
  k.box("paint#2f5f9a", 2.5, 0.1, 2.5, L * 0.16, uy + 1.5, 0, { bevel: 0.02 });
  k.cyl("steel#8a9094", 0.05, 2.6, L * 0.16, uy + 1.6, 0, { sides: 8 });
  k.box("steel#8a9094", 0.12, 0.1, 1.4, L * 0.16, uy + 3.2, 0, { bevel: 0.02 });
  // stern flag
  k.cyl("steel#8a9094", 0.035, 3.2, -L * 0.43, 1.7, 0, { sides: 8 });
  k.print("print_china_flag", 1.25, 0.83, -L * 0.43 + 0.66, 4.3, 0.02);
  k.print("print_china_flag", 1.25, 0.83, -L * 0.43 + 0.66, 4.3, -0.02, { ry: Math.PI });
  // life rings + fenders
  for (const s of [-1, 1]) {
    for (const fx of [-L * 0.3, -L * 0.1, L * 0.1]) {
      k.cyl("paint#e05a20", 0.3, 0.09, fx, 2.55, s * ((B - 1.0) / 2 + 0.09), { axis: "z", sides: 14 });
      k.cyl("rubber#1f2022", 0.15, 0.55, fx + 0.9, 0.95, s * (B / 2 + 0.12), { sides: 10 });
    }
  }
  if (opts.name !== false) {
    for (const s of [-1, 1]) k.print(BOAT_NAME_KEY, 3.4, 0.55, -L * 0.28, 1.38, s * (B / 2 + 0.06), { ry: s > 0 ? 0 : Math.PI });
  }
}

// ---------------------------------------------------------------- Chinese bank

export function promenade(k: Kit) {
  const X = YALU.bankX;
  k.floor("slab#a39c8f", -X, 40, X, 60, 0);
  for (let x = -X + 6; x < X; x += 12) k.box("concrete#7d786e", 0.35, 0.012, 19.6, x, 0, 50, { bevel: 0 });
  k.box("concrete#8a8478", 2 * X, 0.02, 0.5, 0, 0, 40.95, { bevel: 0 });
  // river wall + coping + waterline stain + pilasters
  k.box("concrete#8a857b", 2 * X, 3.9, 1.5, 0, -3.85, 40.25, { bevel: 0.03 });
  k.box("concrete#a8a296", 2 * X, 0.16, 1.9, 0, 0, 40.2, { bevel: 0.03 });
  k.box("concrete#55524a", 2 * X, 0.7, 0.06, 0, -3.0, 39.48, { bevel: 0 });
  for (let x = -X + 4; x < X; x += 8) k.box("concrete#7d786e", 0.6, 3.6, 0.25, x, -3.6, 39.42, { bevel: 0.02 });
  // railing (gap at the Broken Bridge stairs)
  railAlong(k, -X, 40.75, -42.6, 40.75, 0.16, { panel: "paint#3f4c4a", spacing: 2.4 });
  railAlong(k, -33.4, 40.75, 17.2, 40.75, 0.16, { panel: "paint#3f4c4a", spacing: 2.4 });
  railAlong(k, 22.8, 40.75, X, 40.75, 0.16, { panel: "paint#3f4c4a", spacing: 2.4 });
  // lamps, benches, trees, planters, bins, bollards
  for (let i = 0; i < 40; i++) {
    const x = -292 + i * 15;
    if (Math.abs(x + 20) < 6 || Math.abs(x - 20) < 5) continue;
    promenadeLamp(k, x, 42.1, 0, { banner: i % 3 === 0 });
  }
  for (let i = 0; i < 34; i++) {
    const x = -284 + i * 18;
    if (Math.abs(x + 20) < 7 || Math.abs(x - 20) < 8) continue;
    bench(k, x, 43.4, 0);
  }
  for (let i = 0; i < 38; i++) {
    const x = -286 + i * 16;
    if (Math.abs(x + 20) < 8 || Math.abs(x - 20) < 9 || Math.abs(x) < 9) continue;
    tree(k, x, 47.6, 0, 0.95 + ((i * 7) % 5) * 0.04, 40 + i);
  }
  for (let i = 0; i < 19; i++) {
    const x = -278 + i * 32;
    if (Math.abs(x + 20) < 9 || Math.abs(x - 20) < 10) continue;
    k.box("concrete#8a857a", 3.2, 0.42, 1.1, x, 0, 48.8, { bevel: 0.03 });
    k.box("grass#3f5a30", 2.9, 0.5, 0.85, x, 0.42, 48.8, { bevel: 0.08 });
    k.box("grass#4d6b3c", 2.2, 0.3, 0.6, x, 0.86, 48.8, { bevel: 0.1 });
  }
  for (let i = 0; i < 17; i++) {
    const x = -270 + i * 36;
    if (Math.abs(x + 20) < 8 || Math.abs(x - 20) < 9) continue;
    k.box("steel#3a4448", 0.55, 0.85, 0.45, x, 0, 43.0, { bevel: 0.03 });
    k.box("steel#2a3236", 0.62, 0.06, 0.52, x, 0.85, 43.0, { bevel: 0.02 });
  }
  for (let x = -X + 3; x < X; x += 6) {
    if (Math.abs(x + 20) < 6 || (x > 16.5 && x < 23.5) || (x > -43 && x < -33)) continue;
    k.cyl("concrete#9a958a", 0.17, 0.55, x, 0.16, 41.5, { r2: 0.13, sides: 10 });
    k.cyl("steel#3a4448", 0.15, 0.06, x, 0.71, 41.5, { r2: 0.1, sides: 10 });
  }
  // signs
  signPost(k, -6, 43.6, 0, "print_yalu_scenic", 2.4, 0.6, { height: 2.3 });
  signPost(k, 11.5, 43.4, 0, "print_china_warning", 1.8, 0.9, { height: 2.2 });
  // scenic stone monument
  k.box("concrete#8f8a80", 4.2, 0.35, 1.2, 13.5, 0, 44.4, { bevel: 0.04 });
  k.box("concrete#a39d90", 3.8, 1.9, 0.8, 13.5, 0.35, 44.4, { bevel: 0.05 });
  k.print("print_dandong_sign", 3.2, 0.8, 13.5, 1.55, 44.82);
  // dock + stairs
  dock(k);
}

function dock(k: Kit) {
  // stairs down to the pontoon: top at x=-34, bottom at x=-42
  const steps = 12;
  const run = 8 / steps;
  const rise = 2.3 / steps;
  for (let i = 0; i < steps; i++) {
    const top = -(i + 1) * rise;
    k.box("concrete#9a958a", (i + 1) * run, top + 2.5, 2.3, -34 - ((i + 1) * run) / 2, -2.5, 39.4, { bevel: 0.015 });
  }
  for (const z of [38.2, 40.6]) {
    beam(k, "steel#3a4448", [-34, 1.0, z], [-42, -1.3, z], 0.07, 0.07, 0.01);
    for (const [px, py] of [[-34, 0], [-36.7, -0.78], [-39.3, -1.55], [-42, -2.3]] as const) k.box("steel#3a4448", 0.07, 1.05, 0.07, px, py, z, { bevel: 0.008 });
  }
  // pontoon
  k.box("timber#8a6f4d", 28, 0.3, 3.4, -56, -2.6, 36.7, { bevel: 0.03 });
  for (let x = -68; x <= -44; x += 6) k.cyl("plastic#2a2d30", 0.45, 3.2, x, -2.95, 36.7, { axis: "x", sides: 12 });
  for (let x = -68; x <= -44; x += 4) {
    k.cyl("steel#4a555a", 0.09, 0.42, x, -2.3, 35.15, { sides: 10 });
    k.cyl("steel#4a555a", 0.09, 0.42, x, -2.3, 38.25, { sides: 10 });
  }
  railAlong(k, -70, 35.05, -42, 35.05, -2.3, { height: 1.0, spacing: 2.3, post: "steel#4a555a", rail: "steel#4a555a" });
  // gangplank from the pontoon up to the moored boat deck
  k.box("timber#9a7a52", 1.5, 0.07, 2.2, -52, -1.82, 34.4, { rx: 0.485, bevel: 0.01 });
  // moored tour boats
  k.at(-56, YALU.waterY, 31.6, 0, () => tourBoat(k, { length: 18 }));
  k.at(-73, YALU.waterY, 31.9, 0.04, () => tourBoat(k, { length: 12, hull: "paint#e6e2d8", stripe: "paint#b3201c", name: false }));
  // small boats
  k.at(-38, YALU.waterY, 33.2, 0.25, () => boat(k, 0, 0, 0, { length: 5.6, colour: "paint#3d5a6b" }));
  k.at(-30, YALU.waterY, 35.0, -0.15, () => boat(k, 0, 0, 0, { length: 4.8, colour: "paint#7a5a3a" }));
}

export function road(k: Kit) {
  const X = YALU.bankX;
  k.floor("asphalt#3f4144", -X, 60, X, 72, -0.12);
  for (const z of [60, 72]) k.box("concrete#9a958a", 2 * X, 0.2, 0.32, 0, -0.16, z, { bevel: 0.03 });
  k.floor("slab#9a9488", -X, 72, X, 80, 0.02);
  for (let x = -X + 3; x < X; x += 9) k.box("paint#d8d8d0", 3.2, 0.012, 0.14, x, -0.12, 66, { bevel: 0 });
  for (const z of [65.82, 66.18]) k.box("paint#d8b21c", 2 * X, 0.012, 0.1, 0, -0.12, z, { bevel: 0 });
  for (const z of [60.5, 71.5]) k.box("paint#d8d8d0", 2 * X, 0.012, 0.1, 0, -0.12, z, { bevel: 0 });
  // street lamps over the road
  for (let i = 0; i < 21; i++) {
    const x = -290 + i * 29;
    if (Math.abs(x + 20) < 5) continue;
    k.cyl("paint#2c383e", 0.16, 0.6, x, -0.12, 60.7, { r2: 0.11, sides: 10 });
    k.cyl("paint#2c383e", 0.09, 8.6, x, 0.38, 60.7, { r2: 0.055, sides: 10 });
    beam(k, "paint#2c383e", [x, 8.88, 60.7], [x, 9.23, 63.4], 0.08, 0.08, 0.012);
    k.box("paint#2c383e", 0.36, 0.14, 0.85, x, 9.1, 63.5, { bevel: 0.04 });
    k.box("glow4#ffe0a8", 0.3, 0.05, 0.7, x, 9.06, 63.5, { bevel: 0.02 });
  }
  // street trees on the sidewalk
  for (let i = 0; i < 19; i++) {
    const x = -280 + i * 31;
    if (Math.abs(x + 20) < 8) continue;
    tree(k, x, 74.6, 0.02, 0.72, 200 + i);
  }
  signPost(k, 36, 60.6, Math.PI, "print_bus_stop", 0.8, 0.5, { height: 2.3 });
  signPost(k, -64, 60.6, Math.PI, "print_bus_stop", 0.8, 0.5, { height: 2.3 });
}

// ---------------------------------------------------------------- bridges

export function friendshipBridge(k: Kit) {
  const x = YALU.friendshipX;
  const z0 = 40;
  const z1 = -80;
  const len = z0 - z1;
  const zc = (z0 + z1) / 2;
  const deck = YALU.friendshipDeck;
  const steel = "paint#55636a";
  const steelDark = "paint#3f4b52";
  // deck slab, road, rail bed
  k.box("concrete#8a8882", 7.8, 0.36, len + 0.6, x, deck - 0.46, zc, { bevel: 0.02 });
  k.box("asphalt#3d3f42", 3.5, 0.1, len, x + 1.95, deck - 0.1, zc, { bevel: 0 });
  k.box("gravel#6b675f", 2.7, 0.1, len, x - 1.8, deck - 0.1, zc, { bevel: 0 });
  for (let z = z0 - 1; z > z1; z -= 6) k.box("paint#d8d8d0", 0.12, 0.012, 2.6, x + 1.95, deck, z, { bevel: 0 });
  k.box("paint#d8b21c", 0.1, 0.012, len, x + 0.35, deck, zc, { bevel: 0 });
  k.box("paint#d8d8d0", 0.1, 0.012, len, x + 3.55, deck, zc, { bevel: 0 });
  for (let z = z0 - 0.4; z > z1; z -= 0.8) k.box("concrete#77736b", 2.3, 0.09, 0.26, x - 1.8, deck, z, { bevel: 0.01 });
  for (const s of [-1, 1]) k.box("steel#8d9092", 0.09, 0.15, len, x - 1.8 + s * 0.72, deck + 0.09, zc, { bevel: 0.01 });
  // under-deck girders + cross beams
  for (const s of [-1, 1]) k.box(steelDark, 0.5, 1.15, len, x + s * 2.7, deck - 1.6, zc, { bevel: 0.02 });
  for (let z = z0 - 2.5; z > z1; z -= 5) k.box(steelDark, 7.4, 0.55, 0.22, x, deck - 1.25, z, { bevel: 0.01 });
  // trusses: 6 spans of 20 m, 3.0 m deep (span/depth 6.7), 5 m panels
  const top = deck + 3.0;
  for (const s of [-1, 1]) {
    const tx = x + s * 3.85;
    k.box(steel, 0.5, 0.5, len, tx, deck, zc, { bevel: 0.02 });
    k.box(steel, 0.5, 0.5, len, tx, top, zc, { bevel: 0.02 });
    const panels = 24;
    for (let i = 0; i <= panels; i++) {
      const z = z0 - (i / panels) * len;
      k.box(steel, 0.26, top - deck - 0.5, 0.26, tx, deck + 0.5, z, { bevel: 0.012 });
      if (i < panels) {
        const zn = z0 - ((i + 1) / panels) * len;
        const up = i % 2 === 0;
        beam(k, steel, [tx, up ? deck + 0.5 : top, z], [tx, up ? top : deck + 0.5, zn], 0.2, 0.2, 0.012);
      }
    }
  }
  for (let i = 0; i <= 24; i++) {
    const z = z0 - (i / 24) * len;
    k.box(steel, 7.7, 0.24, 0.24, x, top + 0.5, z, { bevel: 0.012 });
    if (i < 24) {
      const zn = z0 - ((i + 1) / 24) * len;
      beam(k, steel, [x - 3.85, top + 0.62, z], [x + 3.85, top + 0.62, zn], 0.14, 0.14, 0.008);
      beam(k, steel, [x + 3.85, top + 0.62, z], [x - 3.85, top + 0.62, zn], 0.14, 0.14, 0.008);
    }
  }
  // twin-shaft piers every 20 m (bank ends rest on the approach ramps)
  for (let i = 1; i <= 5; i++) {
    const z = z0 - i * 20;
    for (const s of [-1, 1]) {
      k.box("concrete#8a867c", 1.9, 10.3, 1.35, x + s * 2.55, -3.6, z, { bevel: 0.04 });
      k.cyl("concrete#8a867c", 0.7, 10.3, x + s * 3.5, -3.6, z, { sides: 14 });
      k.box("concrete#4f4c45", 1.95, 0.9, 1.4, x + s * 2.55, -3.0, z, { bevel: 0.02 });
      k.box(steelDark, 0.7, 0.3, 0.7, x + s * 2.7, 7.25, z, { bevel: 0.02 });
    }
    k.box("concrete#9a968c", 9.2, 0.55, 1.9, x, 6.7, z, { bevel: 0.04 });
  }
  // lamps on the east truss
  for (let i = 0; i < 12; i++) {
    const z = z0 - 10 - i * 10;
    k.cyl("paint#2c383e", 0.07, 3.0, x + 3.85, top + 0.5, z, { r2: 0.05, sides: 8 });
    k.box("paint#2c383e", 0.07, 0.07, 1.2, x + 3.85, top + 3.45, z - 0.55, { bevel: 0.01 });
    k.box("glow4#ffe0a8", 0.34, 0.12, 0.5, x + 3.85, top + 3.32, z - 1.0, { bevel: 0.03 });
  }
  friendshipApproach(k);
  friendshipApproachNK(k);
}

function friendshipApproachNK(k: Kit) {
  const x = YALU.friendshipX;
  const slope = 0.4;
  const rx = -Math.atan(slope);
  const len = Math.hypot(20, 8);
  // ramp deck from z=-80 (asphalt top y=8.00, flush with the bridge deck) down to z=-100 (y=0)
  const base = 3.42;
  const surf = base + 0.58;
  k.box("concrete#8a8882", 8.4, 0.5, len, x, base, -90, { rx, bevel: 0.02 });
  k.box("asphalt#3d3f42", 7.4, 0.08, len, x, base + 0.5, -90, { rx, bevel: 0 });
  for (const s of [-1, 1]) {
    k.box("concrete#9a958a", 0.36, 1.0, len, x + s * 4.1, base + 0.5, -90, { rx, bevel: 0.03 });
    k.box("paint#d8d8d0", 0.1, 0.012, len, x + s * 3.4, surf, -90, { rx, bevel: 0 });
  }
  for (let z = -84; z >= -96; z -= 4) {
    const top = base + (z + 90) * slope;
    for (const s of [-1, 1]) k.box("concrete#8a867c", 0.75, top, 0.75, x + s * 2.9, 0, z, { bevel: 0.03 });
    k.box("concrete#8a867c", 6.6, 0.45, 0.7, x, top - 0.45, z, { bevel: 0.03 });
  }
  k.box("asphalt#3d3f42", 7.4, 0.2, 1.6, x, -0.2, -100.4, { bevel: 0 });
}

function friendshipApproach(k: Kit) {
  const x = YALU.friendshipX;
  const slope = 0.3925;
  const rx = Math.atan(slope);
  const len = Math.hypot(20, 7.85);
  // ramp deck from z=60 (y=0.15) up to z=40 (asphalt top y=8.00, flush with the bridge deck)
  const base = 3.495;
  const surf = base + 0.58;
  k.box("concrete#8a8882", 8.4, 0.5, len, x, base, 50, { rx, bevel: 0.02 });
  k.box("asphalt#3d3f42", 7.4, 0.08, len, x, base + 0.5, 50, { rx, bevel: 0 });
  for (const s of [-1, 1]) {
    k.box("concrete#9a958a", 0.36, 1.0, len, x + s * 4.1, base + 0.5, 50, { rx, bevel: 0.03 });
    k.box("paint#d8d8d0", 0.1, 0.012, len, x + s * 3.4, surf, 50, { rx, bevel: 0 });
  }
  k.box("asphalt#3d3f42", 7.4, 0.27, 1.4, x, -0.12, 60.2, { bevel: 0 });
  for (let z = 56; z >= 42; z -= 4) {
    const top = base + (50 - z) * slope;
    for (const s of [-1, 1]) k.box("concrete#8a867c", 0.75, top, 0.75, x + s * 2.9, 0, z, { bevel: 0.03 });
    k.box("concrete#8a867c", 6.6, 0.45, 0.7, x, top - 0.45, z, { bevel: 0.03 });
  }
  // gate on the ramp top (z=41.5)
  const gy = surf + (50 - 41.5) * slope;
  for (const s of [-1, 1]) {
    const px = x + s * 4.2;
    k.box("concrete#9a958a", 1.15, 0.4, 1.15, px, gy, 41.5, { bevel: 0.04 });
    k.box("concrete#a8a296", 0.9, 4.2, 0.9, px, gy + 0.4, 41.5, { bevel: 0.04 });
    k.box("concrete#8a857b", 1.1, 0.22, 1.1, px, gy + 4.6, 41.5, { bevel: 0.04 });
    k.cyl("glow4#ffe3b0", 0.2, 0.34, px, gy + 4.82, 41.5, { r2: 0.26, sides: 12 });
  }
  k.box("paint#1f4f9a", 9.4, 1.15, 0.42, x, gy + 4.1, 41.5, { bevel: 0.03 });
  k.print(FRIENDSHIP_KEY, 4.8, 0.95, x, gy + 4.68, 41.73);
  k.print(FRIENDSHIP_KEY, 4.8, 0.95, x, gy + 4.68, 41.27, { ry: Math.PI });
  // boom barrier on the ramp
  const by = surf + (50 - 43.2) * slope;
  k.box("steel#7a8084", 0.35, 1.05, 0.35, x - 3.0, by, 43.2, { bevel: 0.02 });
  k.box("paint#d8d4c8", 6.0, 0.12, 0.12, x, by + 0.95, 43.2, { bevel: 0.02 });
  for (let i = 0; i < 4; i++) k.box("paint#b3201c", 0.55, 0.13, 0.13, x - 2.2 + i * 1.45, by + 0.95, 43.2, { bevel: 0.02 });
  // guard booth beside the ramp on the promenade
  k.box("paint#e2e0d8", 2.4, 2.7, 2.4, x - 8.4, 0, 44.6, { bevel: 0.03 });
  k.box("paint#1f4f9a", 2.5, 0.35, 2.5, x - 8.4, 0, 44.6, { bevel: 0.02 });
  k.box("paint#1f4f9a", 2.7, 0.22, 2.7, x - 8.4, 2.7, 44.6, { bevel: 0.03 });
  k.box("glassDark#2f3d42", 1.6, 1.0, 0.05, x - 8.4, 1.35, 43.38, { bevel: 0.01 });
  k.box("glassDark#2f3d42", 0.05, 1.0, 1.4, x - 7.18, 1.35, 44.6, { bevel: 0.01 });
  flagpole(k, x - 6.4, 43.2, 8.5, "print_china_flag");
  flagpole(k, x + 6.4, 43.2, 8.5, "print_china_flag");
  signPost(k, x + 5.6, 43.8, 0, "print_china_warning", 1.8, 0.9, { height: 2.2 });
}

export function brokenBridge(k: Kit) {
  const x = YALU.brokenX;
  const z0 = 40;
  const zEnd = -20;
  const len = z0 - zEnd;
  const zc = (z0 + zEnd) / 2;
  const deck = YALU.brokenDeck;
  const steel = "paint#46545e";
  const steelDark = "paint#37434b";
  // deck frame + timber deck
  k.box(steelDark, 6.9, 0.34, len + 0.4, x, deck - 0.44, zc, { bevel: 0.02 });
  k.box("timber#8a6a48", 6.4, 0.14, len, x, deck - 0.14, zc, { bevel: 0.01 });
  for (let z = z0 - 0.3; z > zEnd; z -= 0.62) k.box("timber#6f5438", 6.4, 0.025, 0.05, x, deck - 0.012, z, { bevel: 0 });
  for (const s of [-1, 1]) k.box(steelDark, 0.22, 0.22, len, x + s * 3.15, deck, zc, { bevel: 0.02 });
  // trusses: 4 spans of 15 m, 2.6 m deep (span/depth 5.8), 2.5 m panels
  const top = deck + 2.6;
  for (const s of [-1, 1]) {
    const tx = x + s * 3.3;
    k.box(steel, 0.34, 0.3, len, tx, deck + 0.15, zc, { bevel: 0.015 });
    k.box(steel, 0.34, 0.3, len, tx, top, zc, { bevel: 0.015 });
    const panels = 24;
    for (let i = 0; i <= panels; i++) {
      const z = z0 - (i / panels) * len;
      k.box(steel, 0.2, top - deck - 0.45, 0.2, tx, deck + 0.45, z, { bevel: 0.01 });
      if (i < panels) {
        const zn = z0 - ((i + 1) / panels) * len;
        const up = i % 2 === 0;
        beam(k, steel, [tx, up ? deck + 0.45 : top, z], [tx, up ? top : deck + 0.45, zn], 0.16, 0.16, 0.01);
      }
    }
  }
  for (let i = 0; i <= 12; i++) {
    const z = z0 - (i / 12) * len;
    k.box(steel, 6.6, 0.18, 0.18, x, top + 0.3, z, { bevel: 0.01 });
    if (i < 12) {
      const zn = z0 - ((i + 1) / 12) * len;
      beam(k, steel, [x - 3.3, top + 0.4, z], [x + 3.3, top + 0.4, zn], 0.12, 0.12, 0.008);
      beam(k, steel, [x + 3.3, top + 0.4, z], [x - 3.3, top + 0.4, zn], 0.12, 0.12, 0.008);
    }
  }
  // piers (the bank end rests on the entrance stairs)
  for (let i = 1; i <= 4; i++) {
    const z = z0 - i * 15;
    k.box("concrete#87837a", 7.4, 5.0, 1.25, x, -3.6, z, { bevel: 0.04 });
    for (const s of [-1, 1]) k.cyl("concrete#87837a", 0.62, 5.0, x + s * 3.7, -3.6, z, { sides: 14 });
    k.box("concrete#96928a", 8.2, 0.5, 1.8, x, deck - 0.94, z, { bevel: 0.04 });
    k.box("concrete#4f4c45", 7.5, 0.9, 1.3, x, -3.0, z, { bevel: 0.02 });
  }
  // deck lamps
  for (let i = 0; i < 8; i++) {
    const z = z0 - 4 - i * 7.5;
    for (const s of [-1, 1]) {
      k.cyl("paint#2c383e", 0.055, 3.1, x + s * 2.95, deck, z, { r2: 0.04, sides: 8 });
      k.cyl("glow4#ffe3b0", 0.16, 0.34, x + s * 2.95, deck + 3.05, z, { r2: 0.2, sides: 12 });
      k.cyl("paint#2c383e", 0.22, 0.06, x + s * 2.95, deck + 3.38, z, { r2: 0.08, sides: 12 });
    }
  }
  // viewing platform z -20..-29
  const pz0 = -20;
  const pz1 = -29;
  const pzc = -24.5;
  const pw = 11;
  k.box(steelDark, pw + 0.4, 0.36, 9.4, x, deck - 0.46, pzc, { bevel: 0.02 });
  k.box("timber#8a6a48", pw, 0.14, 9.0, x, deck - 0.14, pzc, { bevel: 0.01 });
  for (let z = pz0 - 0.3; z > pz1; z -= 0.62) k.box("timber#6f5438", pw, 0.025, 0.05, x, deck - 0.012, z, { bevel: 0 });
  k.box("concrete#87837a", 11.6, 5.0, 1.6, x, -3.6, pzc, { bevel: 0.04 });
  for (const s of [-1, 1]) k.cyl("concrete#87837a", 0.8, 5.0, x + s * 5.8, -3.6, pzc, { sides: 14 });
  k.box("concrete#96928a", 12.4, 0.5, 2.2, x, deck - 0.94, pzc, { bevel: 0.04 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(steelDark, 0.34, 0.5, 0.34, x + sx * 4.6, deck - 0.5, pzc + sz * 3.6, { bevel: 0.02 });
  // platform railing
  railAlong(k, x - pw / 2, pz0, x - pw / 2, pz1, deck, { panel: "paint#3f4c4a", spacing: 2.2 });
  railAlong(k, x + pw / 2, pz0, x + pw / 2, pz1, deck, { panel: "paint#3f4c4a", spacing: 2.2 });
  railAlong(k, x - pw / 2, pz1, x + pw / 2, pz1, deck, { panel: "paint#3f4c4a", spacing: 2.2 });
  railAlong(k, x - pw / 2, pz0, x - 3.5, pz0, deck, { panel: "paint#3f4c4a", spacing: 2.2 });
  railAlong(k, x + 3.5, pz0, x + pw / 2, pz0, deck, { panel: "paint#3f4c4a", spacing: 2.2 });
  // shelter on the platform
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("paint#3f4c4a", 0.16, 2.9, 0.16, x + sx * 2.3, deck, pzc + sz * 1.5, { bevel: 0.02 });
  for (const s of [-1, 1]) k.box("roofTile#3d4a52", 5.6, 0.12, 2.0, x, deck + 2.95, pzc + s * 0.92, { bevel: 0.02, rx: s * 0.3 });
  k.box("roofTile#2f3a40", 5.7, 0.14, 0.2, x, deck + 3.42, pzc, { bevel: 0.02 });
  bench(k, x - 1.1, pzc, 0, deck);
  bench(k, x + 1.1, pzc, 0, deck);
  // flags + lamps at the platform corners
  for (const sx of [-1, 1]) {
    k.at(x + sx * 5.1, deck, pz1 + 0.5, 0, () => flagpole(k, 0, 0, 5.6, "print_china_flag"));
    k.cyl("paint#2c383e", 0.06, 3.4, x + sx * 5.1, deck, pz0 - 0.6, { r2: 0.045, sides: 8 });
    k.cyl("glow4#ffe3b0", 0.17, 0.36, x + sx * 5.1, deck + 3.35, pz0 - 0.6, { r2: 0.21, sides: 12 });
    k.cyl("paint#2c383e", 0.23, 0.06, x + sx * 5.1, deck + 3.7, pz0 - 0.6, { r2: 0.08, sides: 12 });
  }
  // sign on the end railing
  k.box("paint#2d6b3f", 3.4, 0.78, 0.06, x, deck + 0.95, pz1 + 0.08, { bevel: 0.01 });
  k.print(PLATFORM_KEY, 3.2, 0.7, x, deck + 1.34, pz1 + 0.12);
  k.print(PLATFORM_KEY, 3.2, 0.7, x, deck + 1.34, pz1 + 0.04, { ry: Math.PI });
  // severed girder stubs beyond the platform
  beam(k, steel, [x - 3.6, deck + 0.3, pz1], [x - 3.1, deck - 0.7, pz1 - 2.8], 0.42, 0.42, 0.02);
  beam(k, steel, [x + 0.2, deck + 0.5, pz1], [x + 0.6, deck - 0.3, pz1 - 3.4], 0.4, 0.4, 0.02);
  beam(k, "rust#6a4a3a", [x + 3.5, deck + 0.2, pz1], [x + 3.9, deck - 1.1, pz1 - 2.4], 0.4, 0.4, 0.02);
  beam(k, steel, [x - 1.6, deck + 0.1, pz1], [x - 1.4, deck - 0.5, pz1 - 1.9], 0.3, 0.3, 0.02);
  // entrance stairs from the promenade (z=43 -> z=40)
  const steps = 11;
  const run = 3 / steps;
  const rise = deck / steps;
  for (let i = 0; i < steps; i++) {
    const top = (i + 1) * rise;
    k.box("concrete#9a958a", 5.2, top + 0.3, run + 0.012, x, -0.3, 43 - (i + 0.5) * run, { bevel: 0.012 });
  }
  for (const s of [-1, 1]) {
    k.box("concrete#8a857b", 0.28, 1.0, 3.4, x + s * 2.74, deck / 2, 41.5, { bevel: 0.03, rx: Math.atan2(deck, 3) });
    beam(k, "steel#3a4448", [x + s * 2.74, 1.05, 43.1], [x + s * 2.74, deck + 1.05, 39.9], 0.07, 0.07, 0.01);
    for (const [pz, py] of [[43.1, 0], [41.5, deck / 2], [39.9, deck]] as const) k.box("steel#3a4448", 0.07, 1.05, 0.07, x + s * 2.74, py, pz, { bevel: 0.008 });
  }
  // gate at the top of the stairs: posts stand on the promenade beside the stair walls
  const postH = deck + 4.2;
  for (const s of [-1, 1]) {
    const px = x + s * 2.95;
    k.box("concrete#9a958a", 1.0, 0.4, 1.0, px, 0, 40.4, { bevel: 0.04 });
    k.box("concrete#a8a296", 0.8, postH - 0.4, 0.8, px, 0.4, 40.4, { bevel: 0.04 });
    k.box("concrete#8a857b", 1.0, 0.22, 1.0, px, postH, 40.4, { bevel: 0.04 });
  }
  k.box("paint#1f4f9a", 6.6, 1.0, 0.36, x, deck + 4.1, 40.4, { bevel: 0.03 });
  k.print("print_dandong_sign", 3.2, 0.8, x, deck + 4.6, 40.61);
  k.print("print_dandong_sign", 3.2, 0.8, x, deck + 4.6, 40.19, { ry: Math.PI });
  ticketBooth(k, x + 5.6, 43.2, Math.PI);
}

// ---------------------------------------------------------------- Dandong skyline

interface TowerSpec {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  style: "office" | "res" | "mixed";
  seed: number;
  sign?: boolean;
}

const TOWERS: readonly TowerSpec[] = [
  { x: -196, z: 96, w: 22, d: 18, h: 62, style: "res", seed: 1 },
  { x: -168, z: 104, w: 24, d: 20, h: 84, style: "office", seed: 2, sign: true },
  { x: -140, z: 92, w: 20, d: 18, h: 54, style: "res", seed: 3 },
  { x: -112, z: 108, w: 26, d: 20, h: 92, style: "office", seed: 4 },
  { x: -84, z: 94, w: 22, d: 18, h: 66, style: "mixed", seed: 5 },
  { x: -58, z: 106, w: 22, d: 20, h: 78, style: "office", seed: 6 },
  { x: -36, z: 92, w: 16, d: 16, h: 46, style: "res", seed: 7 },
  { x: 2, z: 96, w: 24, d: 18, h: 58, style: "mixed", seed: 8 },
  { x: 32, z: 90, w: 18, d: 16, h: 42, style: "res", seed: 9 },
  { x: 58, z: 104, w: 24, d: 20, h: 88, style: "office", seed: 10, sign: true },
  { x: 88, z: 92, w: 22, d: 18, h: 60, style: "res", seed: 11 },
  { x: 116, z: 106, w: 26, d: 20, h: 96, style: "office", seed: 12 },
  { x: 146, z: 94, w: 22, d: 18, h: 64, style: "mixed", seed: 13 },
  { x: 174, z: 108, w: 24, d: 20, h: 82, style: "office", seed: 14 },
  { x: 200, z: 96, w: 20, d: 18, h: 56, style: "res", seed: 15 },
  { x: -182, z: 128, w: 26, d: 22, h: 98, style: "office", seed: 16 },
  { x: -146, z: 132, w: 24, d: 20, h: 76, style: "res", seed: 17 },
  { x: -104, z: 130, w: 28, d: 22, h: 104, style: "office", seed: 18 },
  { x: -66, z: 134, w: 24, d: 20, h: 72, style: "res", seed: 19 },
  { x: -42, z: 128, w: 22, d: 20, h: 86, style: "office", seed: 20 },
  { x: 10, z: 132, w: 26, d: 22, h: 94, style: "office", seed: 21 },
  { x: 50, z: 128, w: 24, d: 20, h: 70, style: "res", seed: 22 },
  { x: 96, z: 134, w: 28, d: 22, h: 100, style: "office", seed: 23 },
  { x: 140, z: 130, w: 24, d: 20, h: 78, style: "mixed", seed: 24 },
  { x: 186, z: 134, w: 26, d: 22, h: 90, style: "office", seed: 25 },
];

function tower(k: Kit, t: TowerSpec) {
  const floorH = 3.4;
  const groundH = 4.6;
  const floors = Math.max(3, Math.floor((t.h - groundH) / floorH));
  const top = groundH + floors * floorH;
  const r = mulberry32(t.seed * 97 + 3);
  const { x, z, w, d } = t;
  k.box("concrete#5d6064", w - 0.12, top, d - 0.12, x, 0, z, { bevel: 0 });
  // ground floor shopfronts
  const shop = SHOP_KEYS[Math.floor(r() * SHOP_KEYS.length)]!;
  tilePrint(k, shop, 12, groundH, w, x, groundH / 2, z - d / 2 - 0.02, Math.PI);
  tilePrint(k, shop, 12, groundH, w, x, groundH / 2, z + d / 2 + 0.02, 0);
  tilePrint(k, shop, 12, groundH, d, x + w / 2 + 0.02, groundH / 2, z, Math.PI / 2);
  tilePrint(k, shop, 12, groundH, d, x - w / 2 - 0.02, groundH / 2, z, -Math.PI / 2);
  // floors
  for (let f = 0; f < floors; f++) {
    const y = groundH + f * floorH + floorH / 2;
    const office = t.style === "office" || (t.style === "mixed" && f < floors * 0.55);
    const key = office ? OFFICE_KEYS[Math.floor(r() * OFFICE_KEYS.length)]! : RES_KEYS[Math.floor(r() * RES_KEYS.length)]!;
    tilePrint(k, key, 12, floorH, w, x, y, z - d / 2 - 0.02, Math.PI);
    tilePrint(k, key, 12, floorH, w, x, y, z + d / 2 + 0.02, 0);
    tilePrint(k, key, 12, floorH, d, x + w / 2 + 0.02, y, z, Math.PI / 2);
    tilePrint(k, key, 12, floorH, d, x - w / 2 - 0.02, y, z, -Math.PI / 2);
    // lit windows at night, mostly on the river-facing side
    const lit = office ? 0.3 : 0.42;
    if (r() < lit) {
      const lx = x + (r() - 0.5) * (w - 3.2);
      k.box(r() < 0.5 ? "glow0.55#ffd9a0" : "glow0.75#ffe6c4", 1.5, 1.15, 0.06, lx, groundH + f * floorH + 1.35, z - d / 2 - 0.08, { bevel: 0 });
    }
    if (r() < lit * 0.6) {
      const lz = z + (r() - 0.5) * (d - 3.2);
      k.box("glow0.5#ffd9a0", 0.06, 1.15, 1.5, x + w / 2 + 0.08, groundH + f * floorH + 1.35, lz, { bevel: 0 });
    }
    if (r() < lit * 0.5) {
      const lz = z + (r() - 0.5) * (d - 3.2);
      k.box("glow0.5#ffd9a0", 0.06, 1.15, 1.5, x - w / 2 - 0.08, groundH + f * floorH + 1.35, lz, { bevel: 0 });
    }
  }
  // roof
  k.box("concrete#7a7c7e", w + 0.3, 0.9, d + 0.3, x, top, z, { bevel: 0.02 });
  k.box("concrete#6a6c6e", w * 0.45, 2.6, d * 0.45, x - w * 0.1, top + 0.9, z + d * 0.1, { bevel: 0.03 });
  k.cyl("steel#8a8e90", 0.09, 6.5, x + w * 0.28, top + 0.9, z - d * 0.2, { r2: 0.04, sides: 8 });
  k.box("glow2.5#ff2a1a", 0.24, 0.24, 0.24, x + w * 0.28, top + 7.4, z - d * 0.2, { bevel: 0.02 });
  if (t.sign) {
    for (const s of [-1, 1]) k.box("steel#5a6064", 0.25, 3.6, 0.25, x + s * 3.6, top + 0.9, z - d / 2 + 0.6, { bevel: 0.02 });
    k.box("paint#8a1c18", 10.4, 2.7, 0.3, x, top + 1.3, z - d / 2 + 0.45, { bevel: 0.03 });
    k.print(SKYLINE_SIGN_KEY, 10, 2.4, x, top + 2.65, z - d / 2 + 0.28, { ry: Math.PI });
  }
}

export function dandongSkyline(k: Kit) {
  k.floor("asphalt#3f4144", -YALU.bankX, 80, YALU.bankX, 152, 0);
  for (const t of TOWERS) tower(k, t);
  // bridge approach street between the towers
  k.floor("asphalt#3f4144", -26, 80, -14, 146, 0.03);
  for (let z = 84; z < 146; z += 8) k.box("paint#d8d8d0", 0.14, 0.012, 3, -20, 0.03, z, { bevel: 0 });
  for (let i = 0; i < 4; i++) {
    const z = 86 + i * 16;
    for (const s of [-1, 1]) {
      k.cyl("paint#2c383e", 0.09, 8.2, -20 + s * 5.2, 0.03, z, { r2: 0.055, sides: 8 });
      k.box("glow4#ffe0a8", 0.3, 0.12, 0.7, -20 + s * 4.6, 8.0, z, { bevel: 0.03 });
    }
  }
}

// ---------------------------------------------------------------- Sinuiju

interface BlockSpec {
  x: number;
  z: number;
  w: number;
  d: number;
  floors: number;
  seed: number;
  roof: "gable" | "tin" | "flat";
}

const BLOCKS: readonly BlockSpec[] = [
  // row A, facing the river: low 2-4 storey houses with pitched tin roofs, wide gaps
  { x: -194, z: -100, w: 32, d: 13, floors: 3, seed: 31, roof: "gable" },
  { x: -148, z: -100, w: 34, d: 13, floors: 2, seed: 32, roof: "tin" },
  { x: -100, z: -100, w: 36, d: 13, floors: 4, seed: 33, roof: "gable" },
  { x: -56, z: -100, w: 30, d: 13, floors: 3, seed: 34, roof: "gable" },
  { x: 4, z: -100, w: 26, d: 13, floors: 3, seed: 35, roof: "tin" },
  { x: 44, z: -100, w: 32, d: 13, floors: 2, seed: 36, roof: "gable" },
  { x: 92, z: -100, w: 34, d: 13, floors: 4, seed: 37, roof: "gable" },
  { x: 142, z: -100, w: 32, d: 13, floors: 3, seed: 38, roof: "tin" },
  { x: 190, z: -100, w: 32, d: 13, floors: 2, seed: 39, roof: "gable" },
  // row B, set back: a few taller 5-9 storey blocks
  { x: -186, z: -128, w: 34, d: 15, floors: 7, seed: 41, roof: "flat" },
  { x: -138, z: -128, w: 36, d: 15, floors: 9, seed: 42, roof: "flat" },
  { x: -88, z: -128, w: 34, d: 15, floors: 5, seed: 43, roof: "flat" },
  { x: -44, z: -128, w: 30, d: 15, floors: 8, seed: 44, roof: "flat" },
  { x: 2, z: -128, w: 32, d: 15, floors: 6, seed: 45, roof: "flat" },
  { x: 50, z: -128, w: 36, d: 15, floors: 9, seed: 46, roof: "flat" },
  { x: 100, z: -128, w: 34, d: 15, floors: 7, seed: 47, roof: "flat" },
  { x: 148, z: -128, w: 32, d: 15, floors: 5, seed: 48, roof: "flat" },
  { x: 192, z: -128, w: 30, d: 15, floors: 8, seed: 49, roof: "flat" },
  // row C
  { x: -190, z: -158, w: 36, d: 16, floors: 5, seed: 51, roof: "flat" },
  { x: -142, z: -158, w: 34, d: 16, floors: 4, seed: 52, roof: "tin" },
  { x: -94, z: -158, w: 36, d: 16, floors: 6, seed: 53, roof: "flat" },
  { x: -46, z: -158, w: 34, d: 16, floors: 5, seed: 54, roof: "flat" },
  { x: 2, z: -158, w: 34, d: 16, floors: 4, seed: 55, roof: "tin" },
  { x: 52, z: -158, w: 38, d: 16, floors: 7, seed: 56, roof: "flat" },
  { x: 104, z: -158, w: 36, d: 16, floors: 5, seed: 57, roof: "flat" },
  { x: 154, z: -158, w: 34, d: 16, floors: 4, seed: 58, roof: "tin" },
  { x: 196, z: -158, w: 28, d: 16, floors: 6, seed: 59, roof: "flat" },
  // small infill houses between rows A and B
  { x: -124, z: -114, w: 12, d: 9, floors: 2, seed: 61, roof: "gable" },
  { x: 118, z: -114, w: 14, d: 9, floors: 2, seed: 62, roof: "tin" },
  { x: 168, z: -114, w: 12, d: 9, floors: 2, seed: 63, roof: "gable" },
  { x: -76, z: -114, w: 10, d: 9, floors: 2, seed: 64, roof: "tin" },
];

function sinuijuBlock(k: Kit, b: BlockSpec) {
  const floorH = 3.0;
  const groundH = 3.2;
  const top = groundH + b.floors * floorH;
  const r = mulberry32(b.seed * 71 + 5);
  const { x, z, w, d } = b;
  k.box("plaster#8a857b", w - 0.1, top, d - 0.1, x, 0, z, { bevel: 0 });
  const shop = SINUIJU_SHOP_KEYS[Math.floor(r() * SINUIJU_SHOP_KEYS.length)]!;
  tilePrint(k, shop, 10, groundH, w, x, groundH / 2, z + d / 2 + 0.02, 0);
  tilePrint(k, shop, 10, groundH, w, x, groundH / 2, z - d / 2 - 0.02, Math.PI);
  tilePrint(k, shop, 10, groundH, d, x + w / 2 + 0.02, groundH / 2, z, Math.PI / 2);
  tilePrint(k, shop, 10, groundH, d, x - w / 2 - 0.02, groundH / 2, z, -Math.PI / 2);
  // one window pattern per block
  const key = SINUIJU_KEYS[Math.floor(r() * SINUIJU_KEYS.length)]!;
  for (let f = 0; f < b.floors; f++) {
    const y = groundH + f * floorH + floorH / 2;
    tilePrint(k, key, 10, floorH, w, x, y, z + d / 2 + 0.02, 0);
    tilePrint(k, key, 10, floorH, w, x, y, z - d / 2 - 0.02, Math.PI);
    tilePrint(k, key, 10, floorH, d, x + w / 2 + 0.02, y, z, Math.PI / 2);
    tilePrint(k, key, 10, floorH, d, x - w / 2 - 0.02, y, z, -Math.PI / 2);
    // very few lights at night
    if (r() < 0.06) {
      const lx = x + (r() - 0.5) * (w - 3);
      k.box("glow0.45#ffcf8a", 1.1, 1.0, 0.06, lx, groundH + f * floorH + 1.3, z + d / 2 + 0.08, { bevel: 0 });
    }
  }
  if (b.roof === "flat") {
    // flat roof with parapet, bulkhead, water tank
    k.box("concrete#6f6b62", w + 0.25, 0.55, d + 0.25, x, top, z, { bevel: 0.02 });
    k.box("concrete#7a766c", w * 0.3, 1.9, d * 0.4, x + w * 0.2, top + 0.55, z + d * 0.1, { bevel: 0.03 });
    if (r() < 0.55) {
      const tx = x - w * 0.25;
      const tz = z - d * 0.1;
      k.cyl("rust#6a5a4a", 1.1, 2.0, tx, top + 1.4, tz, { sides: 14 });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("steel#5a5f62", 0.1, 1.4, 0.1, tx + sx * 0.8, top + 0.55, tz + sz * 0.8, { bevel: 0.01 });
    }
    if (r() < 0.35) k.cyl("brick#7a5a4a", 0.35, 3.2, x + w * 0.36, top + 0.55, z - d * 0.28, { sides: 10 });
  } else if (b.roof === "gable") {
    // pitched tin roof with plastered gable ends
    const pitch = 0.34;
    const half = d / 2 + 0.35;
    const rise = (d / 2) * Math.tan(pitch);
    const panel = half / Math.cos(pitch);
    const mat = r() < 0.5 ? "roof#5a5c5e" : "corrugated#7a7c78";
    for (const s of [-1, 1]) k.box(mat, w + 0.7, 0.14, panel, x, top + rise / 2 - 0.02, z + s * (half / 2 - 0.1), { rx: s * pitch, bevel: 0.02 });
    k.box("roof#44474a", w + 0.8, 0.16, 0.26, x, top + rise - 0.02, z, { bevel: 0.02 });
    for (const sx of [-1, 1])
      k.extrude("plaster#8a857b", polygon([[-d / 2, 0], [d / 2, 0], [0, rise]]), 0.26, {
        bevel: 0.02,
        matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(x + sx * (w / 2 - 0.13), top, z),
      });
  } else {
    // single-pitch corrugated tin roof
    k.box("corrugated#7d7f7c", w + 0.6, 0.12, d + 0.9, x, top + 0.28, z, { rx: 0.14, bevel: 0.02 });
    k.box("corrugated#6a6c69", w + 0.6, 0.1, 1.4, x, top + 0.02, z - d / 2 - 0.1, { bevel: 0.02 });
  }
}

function shed(k: Kit, x: number, z: number, w: number, d: number, h: number) {
  k.box("corrugated#7d7f7c", w, h, d, x, 0, z, { bevel: 0.03 });
  for (const s of [-1, 1]) k.box("roof#55585a", w + 0.8, 0.18, d * 0.56, x, h + (d * 0.56 * 0.22) / 2, z + s * (d * 0.26), { bevel: 0.02, rx: s * 0.22 });
  k.box("roof#4a4d4f", w + 0.9, 0.2, 0.3, x, h + d * 0.12, z, { bevel: 0.02 });
  for (let i = 0; i < 5; i++) k.box("glassDark#2c363a", w * 0.1, 1.2, 0.06, x - w * 0.34 + i * w * 0.17, h * 0.62, z + d / 2 + 0.03, { bevel: 0.01 });
  k.box("rust#5a4a3c", w * 0.22, h * 0.72, 0.08, x + w * 0.2, 0, z + d / 2 + 0.04, { bevel: 0.01 });
}

export function sinuiju(k: Kit) {
  const X = YALU.bankX;
  const edge = YALU.nkEdge;
  // ground + embankment
  k.floor("dirt#5a564c", -X, -220, X, edge, 0);
  k.box("concrete#7d786e", 2 * X, 3.9, 1.5, 0, -3.85, edge - 0.25, { bevel: 0.03 });
  k.box("concrete#8f8a80", 2 * X, 0.16, 1.9, 0, 0, edge - 0.2, { bevel: 0.03 });
  k.box("concrete#4a4740", 2 * X, 0.8, 0.06, 0, -3.0, edge + 0.52, { bevel: 0 });
  for (let x = -X + 5; x < X; x += 11) k.box("concrete#6f6b62", 0.7, 3.6, 0.25, x, -3.6, edge + 0.58, { bevel: 0.02 });
  // riverside road
  k.floor("asphalt#4a4a46", -X, edge - 12, X, edge - 2, 0.02);
  for (let x = -X + 4; x < X; x += 10) k.box("paint#b8b4a4", 2.4, 0.012, 0.12, x, 0.02, edge - 7, { bevel: 0 });
  // bridge approach road into Sinuiju
  k.floor("asphalt#4a4a46", -26, -112, -14, edge, 0.03);
  // buildings
  for (const b of BLOCKS) sinuijuBlock(k, b);
  // sheds + industry
  shed(k, -150, -178, 60, 22, 9);
  shed(k, 60, -180, 70, 24, 10);
  shed(k, 160, -178, 50, 20, 8);
  // chimney
  k.cyl("concrete#8a857b", 2.4, 44, 100, 0, -170, { r2: 1.5, sides: 16 });
  for (const y of [38, 41]) k.cyl("paint#b3201c", 1.72 - (y - 38) * 0.04, 1.4, 100, y, -170, { r2: 1.68 - (y - 38) * 0.04, sides: 16 });
  // water tower
  k.cyl("concrete#8a857b", 1.0, 18, -70, 0, -172, { r2: 0.8, sides: 12 });
  k.cyl("concrete#9a958a", 4.2, 4.5, -70, 18, -172, { r2: 4.6, sides: 18 });
  k.cyl("roof#4a4d4f", 4.8, 1.2, -70, 22.5, -172, { r2: 0.4, sides: 18 });
  // compound walls along the riverside road
  for (const [a, b] of [[-178, -165], [-131, -118], [-82, -71], [17, 28], [60, 75], [109, 126], [158, 174]] as const) {
    k.box("plaster#8a857a", b - a, 1.9, 0.26, (a + b) / 2, 0, -91.6, { bevel: 0.02 });
    k.box("concrete#6f6b62", b - a + 0.1, 0.12, 0.36, (a + b) / 2, 1.9, -91.6, { bevel: 0.02 });
  }
  // propaganda boards on roofs: posts stand on the roof inside the parapet, board sits on the parapet
  for (const [px, pz, key, w, h, top] of [[44, -93.4, "print_propaganda", 6, 0.9, 9.75], [-100, -93.4, "print_propaganda2", 5, 0.8, 15.75]] as const) {
    const roofY = top - 0.55;
    for (const s of [-1, 1]) k.box("steel#5a6064", 0.14, h + 1.05, 0.14, px + s * (w / 2 - 0.4), roofY, pz - 0.2, { bevel: 0.01 });
    k.box("paint#8a1c18", w + 0.2, h + 0.2, 0.16, px, top + 0.3, pz - 0.05, { bevel: 0.02 });
    k.print(key, w, h, px, top + 0.3 + h / 2, pz + 0.04);
  }
  // guard towers + bridgehead post
  guardTower(k, -12.5, -94.2, 0, { height: 8.5 });
  guardTower(k, 72, -93.8, 0, { height: 7.5 });
  // NK bridgehead gate + booth at the foot of the ramp (z=-101)
  for (const s of [-1, 1]) {
    const px = -20 + s * 5.6;
    k.box("concrete#8a857b", 1.1, 4.4, 1.1, px, 0, -101.2, { bevel: 0.04 });
    k.box("concrete#6f6b62", 1.3, 0.25, 1.3, px, 4.4, -101.2, { bevel: 0.04 });
  }
  k.box("concrete#7d786e", 12.4, 0.9, 0.5, -20, 4.65, -101.2, { bevel: 0.03 });
  k.print("print_dprk_sign", 2.4, 0.7, -20, 5.1, -100.93);
  k.print("print_dprk_sign", 2.4, 0.7, -20, 5.1, -101.47, { ry: Math.PI });
  k.box("plaster#9a958a", 2.4, 2.7, 2.4, -11.2, 0, -102.6, { bevel: 0.03 });
  k.box("roof#4a4d4f", 2.8, 0.2, 2.8, -11.2, 2.7, -102.6, { bevel: 0.03 });
  k.box("glassDark#2c363a", 1.5, 0.95, 0.05, -11.2, 1.35, -101.38, { bevel: 0.01 });
  k.box("steel#7a8084", 0.3, 1.0, 0.3, -15.2, 0, -102.2, { bevel: 0.02 });
  k.box("paint#d8d4c8", 5.4, 0.12, 0.12, -17.9, 0.95, -102.2, { bevel: 0.02 });
  for (let i = 0; i < 3; i++) k.box("paint#b3201c", 0.5, 0.13, 0.13, -19.6 + i * 1.6, 0.95, -102.2, { bevel: 0.02 });
  // sparse sodium lamps
  for (const lx of [-140, -60, 10, 80, 150]) {
    k.cyl("concrete#7a766c", 0.11, 6.4, lx, 0, -86.5, { r2: 0.07, sides: 8 });
    k.box("steel#5a6064", 0.07, 0.07, 1.3, lx, 6.35, -85.9, { bevel: 0.01 });
    k.box("glow1.8#ffb060", 0.3, 0.1, 0.5, lx, 6.24, -85.3, { bevel: 0.03 });
  }
  // small pier + moored boats
  k.box("timber#6a5a48", 14, 0.25, 2.4, 34, -2.75, -76.8, { bevel: 0.03 });
  for (let x = 28; x <= 40; x += 4) for (const z of [-75.8, -77.8]) k.cyl("timber#5a4a3a", 0.13, 3.4, x, -3.6, z, { sides: 8 });
  k.at(27, YALU.waterY, -74.2, 0.2, () => boat(k, 0, 0, 0, { length: 6.4, colour: "paint#4a5a5e" }));
  k.at(38, YALU.waterY, -74.6, -0.15, () => boat(k, 0, 0, 0, { length: 5.4, colour: "paint#6a5a4a", motor: false }));
  // reeds along the bank
  for (let i = 0; i < 8; i++) reeds(k, 100 + i * 14, edge + 0.4, 0, 9, 1.6, 26, 300 + i);
  // a few dark trees between the blocks (skipping the infill houses)
  for (let i = 0; i < 12; i++) {
    const tx = -200 + i * 36 + ((i * 13) % 11);
    if (Math.abs(tx + 124) < 8 || Math.abs(tx - 118) < 9 || Math.abs(tx - 168) < 8 || Math.abs(tx + 76) < 7) continue;
    tree(k, tx, -113.5, 0, 0.8 + ((i * 5) % 4) * 0.06, 500 + i, { pit: false, dark: true });
  }
  // dark tree line at the foot of the hills
  for (let i = 0; i < 26; i++) {
    const tx = -300 + i * 24 + ((i * 7) % 9);
    if (Math.abs(tx + 20) < 10) continue;
    tree(k, tx, -197 - ((i * 5) % 7), 0, 1.25 + ((i * 3) % 5) * 0.08, 700 + i, { pit: false, dark: true });
  }
}

// ---------------------------------------------------------------- hills

function ridge(k: Kit, mat: string, x0: number, x1: number, zNear: number, zFar: number, base: number, amp: number, seed: number, nx = 48, nz = 5) {
  const r = mulberry32(seed);
  const ph = [r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28];
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nz; j++) {
    const v = j / nz;
    const z = zNear + (zFar - zNear) * v;
    for (let i = 0; i <= nx; i++) {
      const u = i / nx;
      const x = x0 + (x1 - x0) * u;
      const env = Math.sin(Math.PI * Math.min(1, Math.max(0, v))) ** 0.62;
      const h = base + amp * env * (0.46 + 0.28 * Math.sin(u * 7 + ph[0]) + 0.2 * Math.sin(u * 17 + ph[1]) + 0.12 * Math.sin(u * 37 + ph[2]) + 0.06 * Math.sin(u * 71 + ph[3]));
      pos.push(x, h, z);
      uv.push(x, z);
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  k.geo(mat, g);
}

export function hills(k: Kit) {
  // main ridge starts at z=-200 with its foot below the town ground; side ridges start at the bank edge x=+-330 with their foot under the water
  ridge(k, "grass#36423a", -480, 480, -200, -320, -1, 46, 71, 64, 6);
  ridge(k, "grass#3f4c45", -580, 580, -300, -440, -2, 92, 72, 56, 5);
  k.at(330, 0, -30, -Math.PI / 2, () => ridge(k, "grass#38443c", -330, 330, 0, -200, -4, 62, 73, 52, 5));
  k.at(-330, 0, -30, Math.PI / 2, () => ridge(k, "grass#38443c", -330, 330, 0, -200, -4, 58, 74, 52, 5));
}
