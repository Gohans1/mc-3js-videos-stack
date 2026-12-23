import * as THREE from "three";

import { dice } from "./kit";
import { asset } from "./assets";
import { loadRealSurface } from "./lookdev";

const M = THREE.MeshStandardMaterial;
const T = asset("textures");

const plain = (name: string, color: string, roughness: number, metalness = 0, extra: object = {}) => {
  const m = new M({ color, roughness, metalness, ...extra });
  m.name = name;
  return m;
};

function tiles(name: string, opts: { w: number; h: number; across: number; down: number; tone: string; grout: string; gap: number; rough: number; vary: number; stagger?: boolean }) {
  const S = 1024;
  const [cw, ch] = [S / opts.across, S / opts.down];
  const colour = document.createElement("canvas");
  const relief = document.createElement("canvas");
  for (const c of [colour, relief]) c.width = c.height = S;
  const a = colour.getContext("2d")!;
  const b = relief.getContext("2d")!;
  a.fillStyle = opts.grout;
  a.fillRect(0, 0, S, S);
  b.fillStyle = "#000";
  b.fillRect(0, 0, S, S);
  const tone = new THREE.Color(opts.tone);
  const hsl = { h: 0, s: 0, l: 0 };
  tone.getHSL(hsl, THREE.SRGBColorSpace);
  const gap = (opts.gap / (opts.w * opts.across)) * S;
  for (let y = 0; y < opts.down; y++)
    for (let x = -1; x < opts.across; x++) {
      const id = ((x + opts.across) % opts.across) + y * 31;
      const n = Math.abs(Math.sin(id * 127.1) * 43758.5) % 1;
      const left = (x + (opts.stagger && y % 2 ? 0.5 : 0)) * cw + gap / 2;
      a.fillStyle = `#${new THREE.Color().setHSL(hsl.h, hsl.s, hsl.l + (n - 0.5) * opts.vary, THREE.SRGBColorSpace).getHexString()}`;
      a.fillRect(left, y * ch + gap / 2, cw - gap, ch - gap);
      for (let i = 0; i < 5; i++) {
        b.fillStyle = `rgba(255,255,255,${0.35 + i * 0.1})`;
        b.fillRect(left + i, y * ch + gap / 2 + i, cw - gap - 2 * i, ch - gap - 2 * i);
      }
    }
  const asTexture = (c: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / (opts.w * opts.across), 1 / (opts.h * opts.down));
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const m = new M({ map: asTexture(colour, true), bumpMap: asTexture(relief, false), bumpScale: 1.2, roughness: opts.rough });
  m.name = name;
  return m;
}

function regrade(m: THREE.MeshStandardMaterial, filter: string) {
  if (!m.map) return;
  const from = m.map!;
  const image = from.image as HTMLImageElement;
  const c = document.createElement("canvas");
  [c.width, c.height] = [image.width, image.height];
  const ctx = c.getContext("2d")!;
  ctx.filter = filter;
  ctx.drawImage(image, 0, 0);
  const to = from.clone();
  to.source = new THREE.TextureSource(c);
  to.needsUpdate = true;
  m.map = to;
}

function brushTone() {
  const c = document.createElement("canvas");
  c.width = c.height = 1024;
  const ctx = c.getContext("2d")!;
  const roll = dice(57);
  ctx.fillStyle = "rgb(238,238,237)";
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 5200; i++) {
    const tone = roll() < 0.5 ? 255 : 196;
    ctx.fillStyle = `rgba(${tone},${tone},${tone},${roll.span(0.04, 0.22)})`;
    const [x, w] = [roll() * 1024, roll.span(200, 1024)];
    for (const wrap of [0, -1024]) ctx.fillRect(x + wrap, roll() * 1024, w, roll.span(0.6, 1.8));
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(0.8, 1.6);
  t.anisotropy = 8;
  return t;
}

function brushLines() {
  const c = document.createElement("canvas");
  c.width = c.height = 1024;
  const ctx = c.getContext("2d")!;
  const roll = dice(23);
  ctx.fillStyle = "rgb(150,150,150)";
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 9000; i++) {
    const tone = Math.round(roll.span(85, 235));
    ctx.fillStyle = `rgba(${tone},${tone},${tone},${roll.span(0.05, 0.19)})`;
    const [x, w] = [roll() * 1024, roll.span(120, 1024)];
    for (const wrap of [0, -1024]) ctx.fillRect(x + wrap, roll.at(i) * 1024, w, roll.span(0.5, 1.3));
  }
  for (let i = 0; i < 46; i++) {
    const [x, y, r, tone] = [roll() * 1024, roll() * 1024, roll.span(40, 170), roll() < 0.5 ? 60 : 245];
    for (const dx of [-1024, 0, 1024])
      for (const dy of [-1024, 0, 1024]) {
        const patch = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        patch.addColorStop(0, `rgba(${tone},${tone},${tone},0.16)`);
        patch.addColorStop(1, `rgba(${tone},${tone},${tone},0)`);
        ctx.fillStyle = patch;
        ctx.fillRect(x + dx - r, y + dy - r, 2 * r, 2 * r);
      }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(0.8, 1.6);
  t.anisotropy = 8;
  return t;
}

function weave() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d")!;
  const roll = dice(41);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const tone = Math.round((x + y) % 2 ? roll.span(150, 215) : roll.span(90, 140));
      ctx.fillStyle = `rgb(${tone},${tone},${tone})`;
      ctx.fillRect(x * 4, y * 4, 4, 4);
    }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function clearGlass(name: string, opacity: number, side: THREE.Side = THREE.FrontSide, drinking?: { rim: number }) {
  const m = plain(name, "#000000", 0.04, 0, { transparent: true, opacity, depthWrite: false, side, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  const body = drinking
    ? `reflectedLight.directDiffuse = reflectedLight.indirectDiffuse = vec3(0.0);\ndiffuseColor.a = mix(diffuseColor.a, ${drinking.rim.toFixed(3)}, pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 2.5));`
    : "reflectedLight.directDiffuse = reflectedLight.indirectDiffuse = reflectedLight.directSpecular = vec3(0.0);";
  m.customProgramCacheKey = () => `clear-glass ${body}`;
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_end>", `#include <lights_fragment_end>\n${body}`);
  };
  return m;
}

interface Finish {
  polish?: number;
  grain?: "u" | "v";
}

const drawnInThisOrder = <T extends THREE.Material[]>(...materials: T) => materials.map((m) => m.clone()) as T;

export async function loadMaterials(only?: ReadonlySet<string>) {
  const s = async (key: string, name: string, folder: string, opts: Parameters<typeof loadRealSurface>[1] = {}, finish: Finish = {}) => {
    const wanted = !only || only.has(key) || (key === "brushed" && [...only].some((k) => /steel/i.test(k)));
    const m = wanted ? await loadRealSurface(`${T}/${folder}`, { breakTiling: false, ...opts }) : new THREE.MeshStandardMaterial();
    m.name = name;
    Object.assign(m, { metalness: 0, metalnessMap: null });
    if (finish.polish !== undefined) Object.assign(m, { roughness: finish.polish, roughnessMap: null });
    if (finish.grain) {
      m.userData.grain = true;
      if (finish.grain === "u") for (const map of [m.map, m.normalMap, m.roughnessMap, m.aoMap]) if (map) map.rotation = Math.PI / 2;
    }
    if (opts.breakTiling) m.userData.hexTiling = true;
    return m;
  };
  const slabStone = { repeat: [0.5, 0.5] as [number, number], normalScale: 0.1 };
  let [terrazzo, parquet, travertine, oak, walnut, marble, cream, granite, plaster, green, terracotta, tan, brushed, asphalt, paving, brickDark, concrete, kerb, roofFelt] = await Promise.all([
    s("terrazzo", "terrazzo", "Terrazzo013", { repeat: [1.8, 1.8], normalScale: 0.12 }, { polish: 0.17 }),
    s("parquet", "parquet", "herringbone_parquet", { normalScale: 0.5 }, { polish: 0.4 }),
    s("travertine", "travertine", "travertine", { color: "#f3ece0", normalScale: 0.7 }),
    s("oak", "oak", "oak_veneer_01", {}, { grain: "v" }),
    s("walnut", "walnut", "walnut_veneer_02", { color: "#8e7763" }, { grain: "u" }),
    s("marble", "white marble", "Marble021", { ...slabStone, color: "#f1efea" }, { polish: 0.26 }),
    s("cream", "cream marble", "Marble014", { ...slabStone, color: "#f4eee2" }, { polish: 0.26 }),
    s("granite", "dark marble", "Marble016", { repeat: [0.8, 0.8], normalScale: 0.1 }, { polish: 0.2 }),
    s("plaster", "plaster", "white_plaster_02", { normalScale: 0.06, color: "#ebe6dc" }, { polish: 0.92 }),
    s("green", "green leather", "leather_white", { color: "#3f5a45", normalScale: 1.6 }),
    s("terracotta", "terracotta leather", "leather_white", { color: "#a9573a", normalScale: 1.6 }),
    s("tan", "tan leather", "leather_white", { color: "#b98a5c", normalScale: 1.6 }),
    s("brushed", "steel", "Metal048A", { normalScale: 0.2, color: "#cfcfcd" }, { polish: 0.3 }),
    s("asphalt", "asphalt", "asphalt_04", { breakTiling: true, color: "#8d8b88" }),
    s("paving", "paving", "concrete_pavement"),
    s("brickDark", "dark brick", "factory_brick", { color: "#b9a79a" }),
    s("concrete", "concrete", "grey_plaster", { breakTiling: true }),
    s("kerb", "kerb", "grey_plaster", { color: "#d2d1cd" }),
    s("roofFelt", "roof felt", "asphalt_04", { breakTiling: true, color: "#b3aea6" }),
  ]);
  [marble, cream, walnut, oak, plaster, granite, green, terracotta, tan, travertine, terrazzo, parquet, brushed] = drawnInThisOrder(marble, cream, walnut, oak, plaster, granite, green, terracotta, tan, travertine, terrazzo, parquet, brushed);
  regrade(terrazzo, "saturate(0.34) brightness(0.78) sepia(0.1)");
  regrade(granite, "saturate(0.3)");
  regrade(oak, "saturate(0.72) brightness(1.12)");
  regrade(walnut, "saturate(0.62) brightness(1.05)");
  regrade(parquet, "saturate(0.8) brightness(1.08)");
  for (const m of [plaster, brushed]) m.map = null;
  brushed.metalness = 1;
  const steel = new THREE.MeshPhysicalMaterial({ color: brushed.color, map: brushTone(), normalMap: brushed.normalMap, normalScale: brushed.normalScale, roughness: 0.46, roughnessMap: brushLines(), metalness: 0.8, anisotropy: 0.7 });
  steel.name = "brushed steel";
  steel.userData.sheet = true;
  const sheetOf = (name: string, extra: object = {}) => Object.assign(steel.clone(), { name, ...extra });
  const all = {
    terrazzo,
    parquet,
    travertine,
    oak,
    walnut,
    marble,
    cream,
    granite,
    plaster,
    green,
    terracotta,
    tan,
    steel,
    backSteel: sheetOf("back kitchen steel"),
    applianceSteel: sheetOf("appliance steel", { roughness: 0.46 }),
    hoodSteel: sheetOf("hood steel", { roughness: 0.46 }),
    rim: plain("satin steel", "#c6c7c6", 0.36, 1),
    asphalt,
    paving,
    brickDark,
    concrete,
    kerb,
    roofFelt,
    whiteTile: tiles("white tile", { w: 0.2, h: 0.1, across: 6, down: 12, tone: "#e6e4de", grout: "#a8a49c", gap: 0.004, rough: 0.22, vary: 0.03, stagger: true }),
    beigeTile: tiles("beige tile", { w: 0.06, h: 0.24, across: 20, down: 5, tone: "#c9b294", grout: "#8f7f6a", gap: 0.003, rough: 0.3, vary: 0.11 }),
    greenTile: tiles("green tile", { w: 0.06, h: 0.24, across: 20, down: 5, tone: "#4e6a57", grout: "#2f3d34", gap: 0.003, rough: 0.2, vary: 0.1 }),
    quarry: tiles("quarry tile", { w: 0.15, h: 0.15, across: 8, down: 8, tone: "#66534b", grout: "#57504a", gap: 0.007, rough: 0.5, vary: 0.07 }),
    brass: plain("brass", "#dcbf85", 0.22, 1),
    copper: plain("copper", "#d68f66", 0.24, 1),
    black: plain("black steel", "#1c1d1f", 0.42, 0.6),
    blackMatte: plain("black matte", "#191a1b", 0.8),
    chrome: plain("polished steel", "#dcdcda", 0.16, 1),
    china: plain("china", "#e9e6df", 0.2),
    blackChina: plain("black china", "#26262a", 0.35),
    linen: plain("linen", "#e6e0d4", 0.9),
    cotton: plain("starched cotton", "#ececea", 0.95, 0, { bumpMap: weave(), bumpScale: 0.5, side: THREE.DoubleSide }),
    ceiling: plain("ceiling", "#e2dfd8", 0.95),
    ceilingDark: plain("ceiling void", "#35302b", 0.95),
    rubber: plain("rubber", "#242424", 0.95),
    white: plain("white plastic", "#e2e2de", 0.4),
    red: plain("red", "#a8231c", 0.45),
    rope: plain("velvet rope", "#7c1d22", 0.85),
    roofUnit: plain("painted roof unit", "#8f9497", 0.6, 0.2),
    glass: clearGlass("glass", 0.05, THREE.DoubleSide),
    guard: clearGlass("guard glass", 0.04),
    tumblerEdge: clearGlass("thick glass", 0.16, THREE.FrontSide, { rim: 0.65 }),
    tumblerGlass: clearGlass("tumbler glass", 0.045, THREE.DoubleSide, { rim: 0.62 }),
    water: clearGlass("water", 0.045, THREE.FrontSide, { rim: 0.3 }),
    meniscus: plain("meniscus", "#f4f8fa", 0.1, 0, { transparent: true, opacity: 0.4, depthWrite: false }),
    glassEdge: plain("glass edge", "#7fae9c", 0.2),
    windowGlass: clearGlass("window glass", 0.06),
    streetGlass: clearGlass("window glass from the street", 0.34),
    led: plain("led line", "#fff1dc", 0.6, 0, { emissive: new THREE.Color("#fff0dc"), emissiveIntensity: 4.2 }),
    warmGlow: plain("warm glow", "#ffe2b8", 0.6, 0, { emissive: new THREE.Color("#ffc98a"), emissiveIntensity: 5 }),
    lampshade: plain("lit lampshade", "#efe2c8", 0.9, 0, { emissive: new THREE.Color("#ffca8e"), emissiveIntensity: 0.9, side: THREE.DoubleSide }),
    bulb: plain("bulb", "#ffe9c8", 0.5, 0, { emissive: new THREE.Color("#ffc988"), emissiveIntensity: 10 }),
    heat: plain("heat lamp", "#ffd9a8", 0.5, 0, { emissive: new THREE.Color("#ff9a48"), emissiveIntensity: 10 }),
    panel: plain("light panel", "#f4f7fa", 0.6, 0, { emissive: new THREE.Color("#f2f6ff"), emissiveIntensity: 3.6 }),
  };
  for (const [key, m] of Object.entries(all)) m.userData.material = key;
  return all;
}
export type Materials = Awaited<ReturnType<typeof loadMaterials>>;
