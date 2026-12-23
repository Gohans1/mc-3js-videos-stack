import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

import { roundShade } from "./floor-shade";
import { plain } from "./kit";

export function clearGlass(name: string, opts: { color?: string; face?: number; edge?: number; lamps?: boolean } = {}) {
  const glass = new THREE.MeshPhysicalMaterial({
    name,
    color: opts.color ?? "#6f8a88",
    transparent: true,
    roughness: 0.03,
    envMapIntensity: 1.3,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const face = { value: opts.face ?? 0.03 };
  const edge = { value: opts.edge ?? 0.55 };
  const mirrored = opts.lamps === false ? "reflectedLight.indirectSpecular" : "totalSpecular";
  glass.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { glassFace: face, glassEdge: edge });
    shader.fragmentShader = `uniform float glassFace;\nuniform float glassEdge;\n${shader.fragmentShader}`.replace(
      "#include <opaque_fragment>",
      `float facing = abs(dot(normalize(normal), normalize(vViewPosition)));
      float body = mix(glassFace, glassEdge, pow(1.0 - facing, 3.0));
      float seen = clamp(body + dot(${mirrored}, vec3(0.3, 0.59, 0.11)), 0.001, 1.0);
      outgoingLight = (totalDiffuse * body + ${mirrored}) / seen;
      diffuseColor.a = seen;
      #include <opaque_fragment>`,
    );
  };
  glass.customProgramCacheKey = () => `clear-glass ${mirrored}`;
  return glass;
}

let dots: THREE.MeshStandardMaterial | undefined;
export function safetyDots(width: number) {
  const pitch = 0.026;
  if (!dots) {
    const map = createCanvasTexture(pitch, pitch * 2, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      c.fillStyle = "#ffffff";
      c.beginPath();
      for (const y of [0, h / 2]) {
        c.moveTo(w * 0.71, y + w / 2);
        c.arc(w / 2, y + w / 2, w * 0.21, 0, Math.PI * 2);
      }
      c.fill();
    }, { pxPerM: 3200 });
    map.wrapS = THREE.RepeatWrapping;
    dots = new THREE.MeshStandardMaterial({ name: "Frosted safety dots", color: "#e4eaec", map, transparent: true, opacity: 0.42, roughness: 0.85, side: THREE.DoubleSide, depthWrite: false });
  }
  const count = Math.floor(width / pitch);
  const strip = new THREE.PlaneGeometry(count * pitch, pitch * 2);
  const uv = strip.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * count);
  const m = new THREE.Mesh(strip, dots);
  m.name = "Safety dots";
  m.renderOrder = 3;
  return m;
}

const turned = (profile: [number, number][], material: THREE.Material, segments = 56) => {
  const m = new THREE.Mesh(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), segments), material);
  m.castShadow = false;
  return m;
};

const water = (radius: number, from: number, to: number) => {
  const g = new THREE.Group();
  g.name = "Water";
  g.add(
    turned([[0, from], [radius, from], [radius, to]], clearGlass("Water", { color: "#8fb0b4", face: 0.06, edge: 0.4 })),
    turned([[0, to - 0.0006], [radius, to]], clearGlass("Water surface", { color: "#b9ced0", face: 0.16, edge: 0.5 })),
  );
  return g;
};

const BASE = 0.0012;
export function tumbler({ radius = 0.036, height = 0.1, fill = 0 } = {}) {
  const g = new THREE.Group();
  g.name = "Drinking glass";
  const r = radius;
  const foot = r * 0.84;
  const wall = 0.0016;
  g.add(
    turned(
      [[0, BASE], [foot - 0.003, BASE], [foot, 0.004], [r, height - 0.0008], [r - wall / 2, height], [r - wall, height - 0.0008], [foot - wall, 0.011], [0, 0.009]],
      clearGlass("Tumbler glass"),
    ),
  );
  g.add(roundShade(foot, 0.0006));
  if (fill > 0) g.add(water(foot + (r - foot) * fill * 0.8 - wall, 0.0105, 0.0105 + (height - 0.018) * fill));
  return g;
}

export function carafe() {
  const g = new THREE.Group();
  g.name = "Water bottle";
  const outer: [number, number][] = [[0, BASE], [0.036, BASE], [0.039, 0.006], [0.039, 0.15], [0.036, 0.172], [0.026, 0.195], [0.016, 0.218], [0.0135, 0.24], [0.0135, 0.268], [0.0155, 0.274]];
  const inner = outer.slice(2).reverse().map(([x, y]): [number, number] => [x - 0.0018, y]);
  g.add(turned([...outer, ...inner, [0.034, 0.008], [0, 0.007]], clearGlass("Bottle glass", { color: "#5c7f7a", face: 0.06, edge: 0.85 })), water(0.0368, 0.0085, 0.132));
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.0155, 0.022, 32), plain("#a98748", 0.3, 0.9, "Brushed brass"));
  cap.position.y = 0.284;
  cap.castShadow = true;
  g.add(cap, roundShade(0.038, 0.0006));
  return g;
}
