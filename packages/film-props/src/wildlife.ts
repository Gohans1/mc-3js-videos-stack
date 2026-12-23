import * as THREE from "three";

import { shadowed } from "./shared";

export interface ProceduralBirdColors {
  charcoal?: THREE.ColorRepresentation;
  ivory?: THREE.ColorRepresentation;
  slate?: THREE.ColorRepresentation;
  horn?: THREE.ColorRepresentation;
}

export interface ProceduralBirdOptions {
  species?: "wagtail";
  scale?: number;
  colors?: ProceduralBirdColors;
}

export interface ProceduralBirdHandle {
  bird: THREE.Group;
  group: THREE.Group;
  eyes: readonly THREE.Mesh[];
  pose: (seconds: number, flightWeight?: number) => void;
  dispose: () => void;
}

function addLobe(
  parent: THREE.Object3D,
  material: THREE.Material,
  geometries: THREE.BufferGeometry[],
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
): THREE.Mesh {
  const geo = new THREE.SphereGeometry(1, 24, 16);
  geometries.push(geo);
  const part = new THREE.Mesh(geo, material);
  part.scale.set(sx, sy, sz);
  part.position.set(x, y, z);
  part.castShadow = true;
  part.receiveShadow = true;
  parent.add(part);
  return part;
}

function addShaft(
  parent: THREE.Object3D,
  a: THREE.Vector3,
  b: THREE.Vector3,
  r: number,
  material: THREE.Material,
  geometries: THREE.BufferGeometry[],
): THREE.Mesh {
  const delta = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(1e-5, delta.length());
  const geo = new THREE.CylinderGeometry(r * 0.65, r, len, 8);
  geometries.push(geo);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(a).lerp(b, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.divideScalar(len));
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function addFeather(
  parent: THREE.Object3D,
  root: THREE.Vector3,
  tip: THREE.Vector3,
  width: number,
  material: THREE.MeshStandardMaterial,
  geometries: THREE.BufferGeometry[],
  lift = 0,
): THREE.Mesh {
  const axis = tip.clone().sub(root);
  const side = new THREE.Vector3(axis.z, 0, -axis.x);
  if (side.lengthSq() < 1e-10) side.set(1, 0, 0);
  else side.normalize();

  const positions: number[] = [];
  const indices: number[] = [];
  const p = new THREE.Vector3();
  const centre = new THREE.Vector3();

  for (let i = 0; i <= 10; i++) {
    const u = i / 10;
    const breath = Math.pow(Math.sin(Math.PI * u), 0.68) * width;
    centre.copy(root).addScaledVector(axis, u);
    centre.y += Math.sin(Math.PI * u) * lift;
    for (const k of [-1, 0, 1]) {
      p.copy(centre).addScaledVector(side, k * breath * (k < 0 ? 0.65 : 1));
      p.y -= Math.abs(k) * breath * 0.21;
      positions.push(p.x, p.y, p.z);
    }
    if (i > 0) {
      for (let j = 0; j < 2; j++) {
        const a = (i - 1) * 3 + j;
        indices.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geometries.push(geo);

  material.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

export const ANIMALS = { createProceduralBird: "Procedural bird" };

export function createProceduralBird(opts: ProceduralBirdOptions = {}): ProceduralBirdHandle {
  const scale = opts.scale ?? 1;
  const bird = new THREE.Group();
  bird.name = opts.species === "wagtail" || !opts.species ? "Wagtail" : opts.species;
  bird.scale.setScalar(scale);

  const body = new THREE.Group();
  body.name = "WagtailBody";
  body.position.y = 0.059;
  const head = new THREE.Group();
  head.name = "WagtailHead";
  head.position.set(0, 0.036, 0.038);
  const tail = new THREE.Group();
  tail.name = "WagtailTail";
  tail.position.set(0, 0, -0.043);
  bird.add(body);
  body.add(head, tail);

  const geometries: THREE.BufferGeometry[] = [];
  const makeMat = (color: THREE.ColorRepresentation, roughness = 0.78, side: THREE.Side = THREE.FrontSide) =>
    new THREE.MeshStandardMaterial({ color, roughness, side });

  const charcoal = makeMat(opts.colors?.charcoal ?? 0x2a2e38);
  const ivory = makeMat(opts.colors?.ivory ?? 0xd4d0c2);
  const slate = makeMat(opts.colors?.slate ?? 0x626674);
  const horn = makeMat(opts.colors?.horn ?? 0x34302c);
  const eyeMat = makeMat(opts.colors?.horn ?? 0x34302c, 0.24);
  const featherCharcoal = makeMat(opts.colors?.charcoal ?? 0x2a2e38, 0.78, THREE.DoubleSide);
  const featherIvory = makeMat(opts.colors?.ivory ?? 0xd4d0c2, 0.78, THREE.DoubleSide);
  const featherSlate = makeMat(opts.colors?.slate ?? 0x626674, 0.78, THREE.DoubleSide);
  const materials: THREE.Material[] = [
    charcoal,
    ivory,
    slate,
    horn,
    eyeMat,
    featherCharcoal,
    featherIvory,
    featherSlate,
  ];

  addLobe(body, ivory, geometries, 0, 0, 0, 0.027, 0.03, 0.055);
  addLobe(body, slate, geometries, 0, 0.012, -0.01, 0.025, 0.023, 0.049);
  addLobe(head, ivory, geometries, 0, 0, 0, 0.021, 0.022, 0.024);
  addLobe(head, charcoal, geometries, 0, 0.01, -0.002, 0.021, 0.014, 0.023);
  addLobe(body, charcoal, geometries, 0, 0.014, 0.037, 0.021, 0.023, 0.017);

  const eyes: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    addLobe(head, charcoal, geometries, side * 0.017, 0.002, 0.003, 0.005, 0.005, 0.02);
    addLobe(head, ivory, geometries, side * 0.018, 0.007, 0.008, 0.0036, 0.0029, 0.016);
    const eye = addLobe(head, eyeMat, geometries, side * 0.02, 0.004, 0.01, 0.0033, 0.0035, 0.0035);
    eye.name = side < 0 ? "EyeLeft" : "EyeRight";
    eyes.push(eye);
  }

  const billGeo = new THREE.ConeGeometry(0.0055, 0.023, 10);
  geometries.push(billGeo);
  const bill = new THREE.Mesh(billGeo, horn);
  bill.rotation.x = Math.PI * 0.5;
  bill.position.set(0, 0.001, 0.032);
  bill.castShadow = true;
  head.add(bill);

  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  for (let i = -3; i <= 3; i++) {
    addFeather(
      tail,
      v(0.0015 * i, 0, 0),
      v(i * 0.004, -0.006, -0.08 + Math.abs(i) * 0.005),
      0.0039,
      Math.abs(i) === 3 ? featherIvory : featherCharcoal,
      geometries,
      0.002,
    );
  }

  const wings: THREE.Group[] = [];
  const legs = new THREE.Group();
  legs.name = "WagtailLegs";
  bird.add(legs);

  for (const sign of [-1, 1]) {
    const wing = new THREE.Group();
    wing.name = sign < 0 ? "WingLeft" : "WingRight";
    wing.position.set(sign * 0.014, 0.01, 0.012);
    body.add(wing);
    wings.push(wing);

    for (let i = 0; i < 9; i++) {
      const u = i / 8;
      addFeather(
        wing,
        v(sign * 0.006 * u, 0.006 * u, 0),
        v(sign * (0.109 - 0.052 * u), -0.005 + 0.004 * u, -0.031 - 0.028 * u),
        0.0075,
        featherCharcoal,
        geometries,
        0.006,
      );
    }

    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < 7; i++) {
        const u = i / 6;
        addFeather(
          wing,
          v(sign * 0.001, 0.003 + row * 0.0008, 0.004),
          v(
            sign * (0.077 - 0.051 * u) * (1 - row * 0.24),
            0.008,
            -0.021 - 0.015 * u + 0.003 * row,
          ),
          0.0068,
          row ? featherSlate : featherIvory,
          geometries,
          0.006,
        );
      }
    }

    const ankle = v(sign * 0.014, 0.005, 0);
    addShaft(legs, v(sign * 0.014, 0.042, 0.003), v(sign * 0.014, 0.021, -0.004), 0.0014, horn, geometries);
    addShaft(legs, v(sign * 0.014, 0.021, -0.004), ankle, 0.001, horn, geometries);
    for (const spread of [-1, 0, 1]) {
      addShaft(
        legs,
        ankle,
        v(sign * 0.014 + spread * 0.005, 0, 0.014 - Math.abs(spread) * 0.004),
        0.00065,
        horn,
        geometries,
      );
    }
    addShaft(legs, ankle, v(sign * 0.014, 0, -0.009), 0.0007, horn, geometries);
  }

  shadowed(bird);

  const pose = (seconds: number, flightWeight = 0): void => {
    const t = Number.isFinite(seconds) ? seconds : 0;
    const flight = THREE.MathUtils.clamp(Number.isFinite(flightWeight) ? flightWeight : 0, 0, 1);
    const wingBeat = Math.sin(t * 2 * Math.PI * 7.4);
    const breathe = Math.sin(t * 3.8);
    body.position.y = 0.059 + 0.00085 * breathe;
    head.rotation.y = 0.2 * Math.sin(t * 1.4) + 0.12 * Math.sin(t * 0.74);
    head.rotation.x = 0.045 * Math.sin(t * 2.1);
    tail.rotation.x = 0.07 + 0.1 * Math.sin(2.65 * t);
    for (let i = 0; i < wings.length; i++) {
      const sign = i ? 1 : -1;
      const wing = wings[i]!;
      wing.rotation.order = "YXZ";
      wing.rotation.y = sign * (1.2 - 0.99 * flight);
      wing.rotation.z = sign * (-0.42 * (1 - flight) + flight * (0.14 + 0.77 * wingBeat));
    }
    legs.scale.y = 1 - 0.67 * flight;
    legs.position.y = 0.045 * flight;
  };

  pose(0, 0);

  return {
    bird,
    group: bird,
    eyes,
    pose,
    dispose: () => {
      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();
    },
  };
}
