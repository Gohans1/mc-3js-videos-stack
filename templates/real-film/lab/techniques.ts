import { disposeObject3D } from "film-props/shared";
import { createOutlineHighlight } from "film-stage/highlight";
import { makeOpenFilmLayers } from "film-stage/openfilm";
import {
  createCausticsPlane,
  createFlame,
  createPhysicalMaterial,
  createWaterSurface,
  createXRayMaterial,
} from "film-stage/surfaces";
import { makeTitles } from "film-stage/titles";
import { canvas, config, done, log, still } from "live-studio/lab";
import * as THREE from "three";

import { loadRealModel, setupLookdev } from "../src/lookdev";

const { W, H, lab = {} } = (await config()) as {
  W: number;
  H: number;
  lab?: Record<string, string>;
};
const element = canvas();
if (!(element instanceof HTMLCanvasElement)) throw new Error("The lab has no render canvas");
type Triple = [number, number, number];

function makeStage() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#243849");
  const camera = new THREE.PerspectiveCamera(42, W / H, 0.05, 300);
  scene.add(camera);
  const look = setupLookdev({
    canvas: element as HTMLCanvasElement,
    width: W,
    height: H,
    scene,
    camera,
    draft: true,
    profile: "explainer-clean",
    environment: { preset: "studio" },
  });
  const fill = new THREE.HemisphereLight(0xe4f4ff, 0x9e8274, 1.7);
  const key = new THREE.DirectionalLight(0xffe8d1, 2.6);
  key.position.set(-3, 5, 4);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24).rotateX(-Math.PI / 2),
    createPhysicalMaterial("concrete", { color: "#5b737f" }),
  );
  scene.add(fill, key, floor);
  return {
    scene,
    camera,
    key,
    fill,
    post: look.post,
    renderer: look.renderer,
    picture: () => look.post.render(camera),
    box(size: Triple, at: Triple, material: THREE.Material) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
      mesh.position.set(...at);
      scene.add(mesh);
      return mesh;
    },
    dispose() {
      disposeObject3D(scene);
      look.dispose();
    },
  };
}
type Stage = ReturnType<typeof makeStage>;

async function hiddenCut({ scene, camera, box, picture }: Stage) {
  const frame = createPhysicalMaterial("brushed-metal", { color: "#526170" });
  const inner = new THREE.MeshStandardMaterial({ color: "#375c65", roughness: 0.63 });
  const mechanism = createPhysicalMaterial("brass", { color: "#f2b24a" });
  const housing = box([1.3, 1.25, 0.24], [0, 0.77, 0.46], frame);
  box([1.3, 0.16, 1.15], [0, 0.08, 0], frame);
  box([1.3, 0.16, 1.15], [0, 1.45, 0], frame);
  box([1.3, 1.25, 0.14], [0, 0.77, -0.51], inner);
  box([0.24, 0.94, 0.32], [0, 0.77, 0], mechanism).rotation.z = -0.65;
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.092, 0.66, 32), frame);
  axle.rotation.x = Math.PI / 2;
  axle.position.set(0, 0.77, -0.15);
  scene.add(axle);
  box([0.52, 2.8, 0.08], [0, 1.15, 2.79], new THREE.MeshBasicMaterial({ color: "#25394d" }));
  const cut = 0.5;

  const draw = (t: number, closed = t < cut) => {
    camera.position.set(2.2 * (t - cut), 1.32, 3.18 - 0.16 * t);
    camera.lookAt(0, 0.85, 0);
    housing.visible = closed;
    picture();
  };
  for (const t of [cut - 1 / 60, cut, cut + 1 / 60]) {
    draw(t, true);
    const before = element.toDataURL();
    draw(t, false);
    if (before !== element.toDataURL()) throw new Error("The cut is visible at the pillar's edge");
  }
  for (const [name, t] of [
    ["closed", 0.1],
    ["covered", cut],
    ["open", 0.9],
  ] as const) {
    draw(t);
    await still(`hidden-cut-${name}.png`, element);
  }
}

async function readout({ scene, camera, renderer, box, picture }: Stage) {
  const shell = createPhysicalMaterial("brushed-metal", { color: "#456170" });
  const meter = new THREE.Group();
  meter.position.set(0, 1.2, 0);
  meter.add(new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.96, 0.2), shell));
  scene.add(meter);
  box([0.28, 0.75, 0.24], [0, 0.375, 0], shell);
  const post = box(
    [0.22, 1.9, 0.22],
    [-0.26, 0.95, 0.92],
    createPhysicalMaterial("raw-wood", { color: "#a97b4c" }),
  );

  const pixels = document.createElement("canvas");
  pixels.width = 512;
  pixels.height = 288;
  const ink = pixels.getContext("2d");
  if (!ink) throw new Error("The readout needs a Canvas 2D context");
  const texture = new THREE.CanvasTexture(pixels);
  texture.colorSpace = THREE.SRGBColorSpace;
  const display = new THREE.Mesh(
    new THREE.PlaneGeometry(1.4, 0.7875),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }),
  );
  display.position.z = 0.102;
  meter.add(display);
  const bar = { x: 32, y: 184, width: 448, height: 18 };

  const barRed = () => {
    const gl = renderer.getContext();
    const { width, height } = display.geometry.parameters;
    const at = new THREE.Vector3(
      ((bar.x + bar.width * 0.6) / pixels.width - 0.5) * width,
      (0.5 - (bar.y + bar.height / 2) / pixels.height) * height,
      0,
    );
    display.localToWorld(at).project(camera);
    const pixel = new Uint8Array(4);
    gl.readPixels(
      Math.floor((at.x * 0.5 + 0.5) * gl.drawingBufferWidth),
      Math.floor((at.y * 0.5 + 0.5) * gl.drawingBufferHeight),
      1,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      pixel,
    );
    return pixel[0]!;
  };
  const draw = (t: number, covered = false) => {
    const level = 0.35 + 0.94 * THREE.MathUtils.smoothstep(t, 0, 6);
    const filling = t < 6;
    ink.fillStyle = "#0b252f";
    ink.fillRect(0, 0, pixels.width, pixels.height);
    ink.fillStyle = "#d8f7f5";
    ink.font = "700 30px system-ui";
    ink.fillText("WATER LEVEL", 32, 57);
    ink.font = "700 85px system-ui";
    ink.fillText(`${Math.round(level * 100)} cm`, 32, 151);
    ink.fillStyle = "#28515e";
    ink.fillRect(bar.x, bar.y, bar.width, bar.height);
    ink.fillStyle = filling ? "#82e1e8" : "#ffc75f";
    ink.fillRect(bar.x, bar.y, (bar.width * level) / 1.65, bar.height);
    ink.font = "700 28px system-ui";
    ink.fillText(filling ? "FILLING" : "VALVE CLOSED", 32, 251);
    texture.needsUpdate = true;
    meter.rotation.y = THREE.MathUtils.lerp(-0.22, 0.18, t / 8);
    camera.position.set(0.62 - 0.08 * t, 1.9, 4.45);
    camera.lookAt(0, 1.13, 0);
    post.visible = covered;
    picture();
  };

  draw(1.8);
  const first = pixels.toDataURL();
  const firstRed = barRed();
  await still("readout-filling.png", element);
  draw(4.4, true);
  await still("readout-covered.png", element);
  draw(8);
  if (barRed() < firstRed + 40) throw new Error("The level bar in the picture did not change");
  await still("readout-closed.png", element);
  draw(1.8);
  if (pixels.toDataURL() !== first) throw new Error("The readout changed after seeking back");
}

async function surfaces({ scene, camera, key, fill, post, picture }: Stage) {
  camera.position.set(0.9, 2.85, 6.5);
  camera.lookAt(0, 0.72, 0);
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 10);
  const at: Triple = [0, 0.86, -0.09];
  const shell = new THREE.Mesh(
    new THREE.CylinderGeometry(0.69, 0.69, 1.63, 64),
    createPhysicalMaterial("brushed-metal", {
      color: "#b0c6cb",
      clippingPlanes: [plane],
      side: THREE.DoubleSide,
    }),
  );
  shell.position.set(...at);
  const cap = new THREE.Mesh(
    new THREE.PlaneGeometry(1.38, 1.63),
    new THREE.MeshStandardMaterial({ color: "#237a87", roughness: 0.72 }),
  );
  cap.position.set(...at);
  const xray = createXRayMaterial({ rimColor: "#64dffa", coreColor: "#247a90", doubleSide: true });
  const skin = new THREE.Mesh(shell.geometry, xray);
  skin.position.set(...at);
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 48, 32),
    createPhysicalMaterial("brass", { color: "#efaf40" }),
  );
  core.position.set(0.02, 0.9, 0.04);
  scene.add(shell, skin, cap, core);
  const accent = createOutlineHighlight(core, { mode: "rim", color: "#ffe65b" });
  const water = createWaterSurface({ preset: "pool", size: [1.12, 1.3], y: 0.055 });
  water.mesh.position.set(-0.64, 0.055, 0.95);
  const caustics = createCausticsPlane({ size: 1.12, y: 0.07 });
  caustics.mesh.position.set(-0.64, 0.07, 0.95);
  const fire = createFlame({ width: 0.55, height: 0.81 });
  fire.mesh.position.set(0.85, 0, 0.98);
  const glow = new THREE.PointLight("#ffa45b", 4.8, 2.8, 2);
  glow.position.set(0.84, 0.51, 0.96);
  scene.add(water.mesh, caustics.mesh, fire.mesh, glow);

  try {
    for (const [name, t] of [
      ["whole", 0.25],
      ["section", 1.25],
      ["xray", 2.25],
    ] as const) {
      plane.constant = t < 1 ? 10 : at[2];
      shell.visible = t < 2;
      cap.visible = t >= 1 && t < 2;
      skin.visible = t >= 2;
      core.visible = t >= 1;
      accent.set(t >= 2 ? 0.8 : 0);
      for (const part of [xray, water, caustics, fire]) part.update(t);
      picture();
      await still(`surfaces-${name}.png`, element);
    }
    key.color.set("#ffd0a0");
    key.position.set(2.5, 4, -3);
    fill.intensity = 0.75;
    picture();
    await still("surfaces-warm-rim.png", element);
    const grade = { basic: { saturation: -45, temp: -25 } };
    await post.layerAdjust.prepare([grade]);
    picture();
    post.layerAdjust([{ grade }], 0.5);
    await still("surfaces-cool-grade.png", element);
  } finally {
    for (const part of [accent, xray, water, caustics, fire]) part.dispose();
  }
}

async function overlay({ scene, camera, renderer, picture }: Stage) {
  const barrel = await loadRealModel("demo/barrel.glb", "Barrel");
  scene.add(barrel);
  camera.position.set(1.1, 1.35, 3.4);
  camera.lookAt(0, 0.55, 0);
  const marks = [
    {
      id: "caption",
      kind: "text",
      text: "This lid seals the barrel",
      from: 0,
      to: 3,
      y: 0.64,
      safeArea: { left: 0.06, right: 0.15, bottom: 0.32 },
    },
    {
      id: "pin",
      kind: "arrow",
      at: [0, 0.95, 0],
      size: 102,
      rotate: 90,
      from: 0,
      to: 3,
      color: "#ffdc53",
    },
  ];
  const pages = [{ id: "flow", asset: "/demo/flow-path.html", from: 0, to: 3 }];
  const titles = makeTitles(renderer, W, H, { items: marks });
  const layers = makeOpenFilmLayers(renderer, []);
  try {
    await titles.ready;
    for (const t of [0.4, 1.2, 2.4]) {
      picture();
      titles(marks, t, camera, undefined, undefined);
      await layers.render(pages, t);
      await still(`overlay-${t}.png`, element);
    }
  } finally {
    layers.dispose();
    titles.disposeTitles();
  }
}

const demos: Record<string, { run: (stage: Stage) => Promise<void>; about: string }> = {
  "hidden-cut": {
    run: hiddenCut,
    about: "A passing pillar covers the change from a closed housing to its cross-section.",
  },
  readout: {
    run: readout,
    about: "A screen in the scene repaints from the story's numbers; objects can cover it.",
  },
  surfaces: {
    run: surfaces,
    about: "A clipping plane with a cap, X-ray rim, water with caustics, fire, one-frame grade.",
  },
  overlay: {
    run: overlay,
    about: "A caption in its safe area, an arrow pinned to a 3D point and a local HTML page on top.",
  },
};

const demo = lab.demo ?? "list";
if (demo === "list") {
  for (const [id, { about }] of Object.entries(demos)) await log(`${id} | ${about}`);
} else {
  if (!Object.hasOwn(demos, demo)) throw new Error(`Unknown demo "${demo}". Use --lab demo=list.`);
  const stage = makeStage();
  try {
    await demos[demo]!.run(stage);
  } finally {
    stage.dispose();
  }
}
await done();
