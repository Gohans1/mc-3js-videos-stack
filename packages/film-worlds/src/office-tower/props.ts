import { createBraidedCord } from "film-props/hardware";
import { pickPart, standModel } from "film-stage/assets";
import { createCanvasTexture } from "film-stage/canvas";
import { box, shadowed } from "film-stage/set-kit";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import { bleedLeaves } from "./foliage";
import { LAPTOP_BUILT_OPEN, LAPTOP_HINGE as HINGE, PENCILS } from "./hook-plan";
import { liveScreen, type LiveScreen, plain, tag } from "./kit";
import { DESK_TOP, DRIVE_AT } from "./layout";
import { loadRealModel } from "./load";
import { SCREEN } from "./screens";
import { capTextures } from "./texture-budget";

export interface Laptop {
  group: THREE.Group;
  lid: THREE.Group;
  screen: LiveScreen;
  open: (degrees: number) => void;
}

export function createLaptop(model: THREE.Object3D, body = "#74777e"): Laptop {
  const group = new THREE.Group();
  group.name = "Laptop";
  const src = shadowed(model.clone());
  const metal = plain(body, 0.5, 0.8, "Laptop aluminium");
  src.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const name = (o.material as THREE.Material).name;
    if (name === "Base") o.material = metal;
    if (name === "Touchpad") o.material = plain("#6d7278", 0.22, 0.5);
    if (name === "Keyboard") o.material = Object.assign((o.material as THREE.MeshStandardMaterial).clone(), { roughness: 0.8, envMapIntensity: 0.4 });
    if (name === "Screen_Frame") o.material = plain("#17181b", 0.3, 0.2);
  });
  group.add(src);
  group.updateMatrixWorld(true);
  const lid = new THREE.Group();
  lid.name = "Laptop lid";
  lid.position.set(0, HINGE.y, HINGE.z);
  group.add(lid);
  lid.updateMatrixWorld(true);
  for (const name of ["Screen_Frame", "Screen"]) lid.attach(group.getObjectByName(name)!);
  lid.getObjectByName("Screen")!.visible = false;
  const screen = liveScreen(SCREEN.w, SCREEN.h);
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(0.314, 0.2095),
    new THREE.MeshStandardMaterial({
      name: "Laptop screen",
      color: "#0b0c0e",
      emissive: "#ffffff",
      emissiveMap: screen.texture,
      emissiveIntensity: 1.7,
      roughness: 0.28,
    }),
  );
  face.name = "Screen face";
  face.position.set(0, 0.1325 - HINGE.y, -0.15 - HINGE.z + 0.0022);
  face.rotation.x = -Math.atan2(0.044, 0.205);
  lid.add(face);
  return {
    group,
    lid,
    screen,
    open: (degrees) => {
      lid.rotation.x = THREE.MathUtils.degToRad(LAPTOP_BUILT_OPEN - degrees);
    },
  };
}

function roundedSlab(w: number, d: number, r: number, thick: number) {
  const s = new THREE.Shape();
  const [x, y] = [w / 2 - r, d / 2 - r];
  s.absarc(x, y, r, 0, Math.PI / 2);
  s.absarc(-x, y, r, Math.PI / 2, Math.PI);
  s.absarc(-x, -y, r, Math.PI, 1.5 * Math.PI);
  s.absarc(x, -y, r, 1.5 * Math.PI, 2 * Math.PI);
  return new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false, curveSegments: 12 }).rotateX(-Math.PI / 2);
}

export function createHardDrive() {
  const g = new THREE.Group();
  g.name = "Blue hard drive";
  const body = new THREE.Mesh(new RoundedBoxGeometry(0.078, 0.013, 0.112, 4, 0.005), plain("#0f4d9c", 0.32, 0.55, "Anodised blue"));
  body.position.y = 0.0065;
  const band = new THREE.Mesh(roundedSlab(0.0786, 0.1126, 0.0053, 0.0026), plain("#0a2f63", 0.4, 0.6));
  band.position.y = 0.0052;
  const led = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0016, 0.0016, 0.0006, 16),
    new THREE.MeshStandardMaterial({ color: "#dfe9ff", emissive: "#dfe9ff", emissiveIntensity: 1.8 }),
  );
  led.position.set(0.026, 0.0132, -0.044);
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(0.036, 0.009),
    new THREE.MeshStandardMaterial({
      transparent: true,
      depthWrite: false,
      roughness: 0.5,
      map: createCanvasTexture(0.036, 0.009, (c, w, h) => {
        c.clearRect(0, 0, w, h);
        c.fillStyle = "#c9d8ee";
        c.font = `700 ${h * 0.8}px Arial`;
        c.textBaseline = "middle";
        c.textAlign = "center";
        c.fillText("2 TB SSD", w / 2, h * 0.55);
      }, { pxPerM: 8000 }),
    }),
  );
  label.rotation.x = -Math.PI / 2;
  label.position.set(0, 0.01312, 0.036);
  const under = label.clone();
  under.rotation.set(Math.PI / 2, 0, Math.PI);
  under.position.set(0, -0.00012, 0.036);
  const port = new THREE.Mesh(new RoundedBoxGeometry(0.0095, 0.0034, 0.003, 3, 0.0016), plain("#07090c", 0.5, 0.4, "USB-C port"));
  port.position.set(0, 0.0065, -0.0552);
  g.add(shadowed(body), shadowed(band), led, label, under, port);
  return g;
}

export const cable = (points: [number, number, number][], radius = 0.0022) =>
  createBraidedCord(points.map((p) => new THREE.Vector3(...p)), { radius, colorA: "#24262a", colorB: "#33363b" });

export const PLUG_BACK = 0.03;
export function createUsbPlug() {
  const g = new THREE.Group();
  g.name = "USB-C plug";
  const shell = new THREE.Mesh(new RoundedBoxGeometry(0.0084, 0.0026, 0.0066, 3, 0.0012), plain("#c9ccd0", 0.25, 1, "Plug shell"));
  shell.position.z = 0.0033;
  const mould = new THREE.Mesh(new RoundedBoxGeometry(0.0118, 0.0062, 0.0215, 4, 0.0026), plain("#1b1c1f", 0.55, 0, "Plug overmould"));
  mould.position.z = 0.0066 + 0.0105;
  const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.0026, 0.0034, 0.004, 12).rotateX(Math.PI / 2), plain("#1b1c1f", 0.6));
  boot.position.z = PLUG_BACK - 0.002;
  g.add(shadowed(shell), shadowed(mould), shadowed(boot));
  return g;
}

export function liveCable(name: string, radius = 0.0021) {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), plain("#25272b", 0.62, 0, "Braided cable"));
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return {
    mesh,
    set(points: THREE.Vector3[]) {
      mesh.geometry.dispose();
      mesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 48, radius, 8, false);
    },
  };
}

export function createHandcuffs() {
  const group = new THREE.Group();
  group.name = "Handcuffs";
  const steel = plain("#a9adb2", 0.22, 1, "Cuff steel");
  const dark = plain("#5d6166", 0.3, 1, "Cuff steel, worn");
  const ring = () => {
    const r = new THREE.Group();
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.041, 0.0048, 8, 36).scale(1, 0.82, 2.2), steel);
    const lock = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.012, 0.024, 2, 0.003), dark);
    lock.position.set(0, 0.04, 0);
    r.add(shadowed(band), shadowed(lock));
    group.add(r);
    return r;
  };
  const rings = [ring(), ring()] as const;
  const links = Array.from({ length: 3 }, () => {
    const l = new THREE.Mesh(new THREE.TorusGeometry(0.0062, 0.0017, 6, 14), steel);
    l.castShadow = true;
    group.add(l);
    return l;
  });
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const wear = (wrists: readonly { at: THREE.Vector3; along: THREE.Vector3 }[]) => {
    wrists.forEach(({ at, along }, i) => {
      const r = rings[i]!;
      r.position.copy(at);
      r.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), along.clone().normalize());
      r.updateMatrixWorld(true);
    });
    a.set(0, 0.046, 0).applyMatrix4(rings[0].matrixWorld);
    b.set(0, 0.046, 0).applyMatrix4(rings[1].matrixWorld);
    links.forEach((l, i) => {
      l.position.lerpVectors(a, b, (i + 1) / (links.length + 1));
      l.position.y -= 0.006 * Math.sin((Math.PI * (i + 1)) / (links.length + 1));
      l.lookAt(l.position.clone().add(b.clone().sub(a)));
      l.rotateOnAxis(up, (i % 2) * (Math.PI / 2));
    });
  };
  return { group, wear };
}

export function driveOnDesk() {
  const drive = createHardDrive();
  drive.name = "Drive on his desk";
  drive.rotation.y = Math.PI / 2;
  drive.position.set(DRIVE_AT.x, DESK_TOP, DRIVE_AT.z);
  const drivePlug = createUsbPlug();
  drivePlug.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0));
  drivePlug.position.set(DRIVE_AT.x - 0.0552, DESK_TOP + 0.0065, DRIVE_AT.z);
  return { drive: tag(drive, "hard-drive"), drivePlug: tag(drivePlug, "usb-plug") };
}

export function pencilCup(stationery: THREE.Object3D) {
  const g = new THREE.Group();
  g.name = "Pencil cup";
  const cup = pickPart(stationery, "stationery_supplies_pencilcup");
  cup.position.y = 0.074;
  g.add(cup);
  const pencils = PENCILS.map(({ part, at, tilt }) => {
    const p = pickPart(stationery, `stationery_supplies_${part}`);
    const holder = new THREE.Group();
    p.rotation.z = -Math.PI / 2;
    p.position.sub(new THREE.Box3().setFromObject(p).getCenter(new THREE.Vector3()));
    holder.add(p);
    holder.position.set(...at);
    holder.rotation.set(...tilt);
    g.add(holder);
    return holder;
  });
  return { cup: shadowed(g), pencils };
}

export function nameplate(name: string) {
  const g = new THREE.Group();
  g.name = `Nameplate ${name}`;
  const body = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.062, 0.012, 3, 0.003), plain("#1b1d20", 0.5, 0.15));
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(0.23, 0.055),
    new THREE.MeshStandardMaterial({
      transparent: true,
      depthWrite: false,
      roughness: 0.4,
      map: createCanvasTexture(0.23, 0.055, (c, w, h) => {
        c.clearRect(0, 0, w, h);
        c.fillStyle = "#b4b6b8";
        c.font = `700 ${h * 0.6}px Arial`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(name, w / 2, h * 0.54, w * 0.94);
      }, { pxPerM: 4000 }),
    }),
  );
  face.position.z = 0.0064;
  const tilt = new THREE.Group();
  tilt.add(body, face);
  tilt.position.y = 0.032;
  tilt.rotation.x = -0.28;
  g.add(tilt);
  box(0.24, 0.006, 0.05, body.material, [-0.12, 0, -0.03], g);
  return shadowed(g);
}

export const loadProp = async (url: string, name: string) => bleedLeaves(capTextures(await loadRealModel(url, name), 1024));

export const sized = (model: THREE.Object3D, height: number, at: readonly [number, number, number], ry = 0) => {
  const m = standModel(shadowed(model.clone()), height);
  m.position.set(...at);
  m.rotation.y = ry;
  return m;
};
