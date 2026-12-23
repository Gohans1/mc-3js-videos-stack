import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import {
  hdriSun,
  keyOffSun,
  metreBox,
  metreUv,
  scatterModel,
  splitSun,
  standModel,
} from "../src/assets";

const equirect = (
  width: number,
  height: number,
  sun?: { az: number; el: number; power: number },
) => {
  const data = new Float32Array(width * height * 4).fill(0.2);
  if (sun) {
    const az = THREE.MathUtils.degToRad(sun.az);
    const el = THREE.MathUtils.degToRad(sun.el);
    const dir = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)] as const;
    const u = Math.atan2(dir[2], dir[0]) / (2 * Math.PI) + 0.5;
    const v = 0.5 - Math.asin(dir[1]) / Math.PI;
    const col = Math.floor(u * width);
    const row = Math.floor(v * height);
    for (let c = 0; c < 3; c++) data[(row * width + col) * 4 + c] = sun.power;
  }
  return { data, width, height };
};

describe("hdriSun finds the sun of an equirect HDRI in lights.json azimuth and elevation", () => {
  test("a bright spot comes back where it was put", () => {
    const sun = hdriSun(equirect(720, 360, { az: 54, el: 48, power: 50_000 }));
    expect(sun.azimuth).toBeCloseTo(54, 0);
    expect(sun.elevation).toBeCloseTo(48, 0);
    expect(sun.hard).toBe(true);
  });

  test("an even overcast sky has no hard sun", () => {
    expect(hdriSun(equirect(720, 360)).hard).toBe(false);
  });
});

describe("splitSun takes a hard sun out of the sky light so a key light can carry it", () => {
  const W = 720;
  const H = 360;
  const sky = equirect(W, H, { az: 54, el: 48, power: 50_000 });
  const pixelSolidAngle = (el: number) =>
    ((2 * Math.PI) / W) * (Math.PI / H) * Math.cos(THREE.MathUtils.degToRad(el));

  test("the sky left behind is no brighter than the rest of the sky, the backdrop image untouched", () => {
    const before = sky.data.slice();
    const split = splitSun(sky);
    expect(split.sky.reduce((a, b) => Math.max(a, b))).toBeCloseTo(0.2, 5);
    expect(sky.data).toEqual(before);
  });

  test("the key light gets the light taken out, from the sun's direction, in the sun's colour", () => {
    const { sun } = splitSun(sky);
    expect(sun.azimuth).toBeCloseTo(54, 0);
    expect(sun.elevation).toBeCloseTo(48, 0);
    expect(sun.intensity).toBeCloseTo((50_000 - 0.2) * pixelSolidAngle(48), 0);
    expect(sun.color).toBe("#ffffff");
  });

  test("groundShadow is the sun's share of the light on flat ground", () => {
    const { sun } = splitSun(sky);
    const sunOnGround = sun.intensity * Math.sin(THREE.MathUtils.degToRad(48));
    const skyOnGround = 0.2 * Math.PI;
    expect(sun.groundShadow).toBeCloseTo(sunOnGround / (sunOnGround + skyOnGround), 2);
  });

  test("an even overcast sky keeps all its light", () => {
    const split = splitSun(equirect(W, H));
    expect(split.sun.hard).toBe(false);
    expect(split.sun.intensity).toBe(0);
  });
});

describe("standModel sizes a model to a real height and stands it on the ground", () => {
  test("a ball whose mesh sits turned inside the file still comes out as tall as asked, touching y=0", () => {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16));
    ball.rotation.z = Math.PI / 4;
    const stood = standModel(new THREE.Group().add(ball), 0.6);
    stood.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(stood, true);
    expect(box.max.y - box.min.y).toBeCloseTo(0.6, 3);
    expect(box.min.y).toBeCloseTo(0, 3);
  });

  test("rejects an empty model instead of producing non-finite scale", () => {
    const empty = new THREE.Group();
    empty.name = "EmptyProp";
    expect(() => standModel(empty, 1)).toThrow(/EmptyProp.*no geometry/i);
  });

  test("rejects a flat horizontal model with zero height instead of dividing by zero", () => {
    const flat = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2));
    flat.name = "FlatSheet";
    expect(() => standModel(flat, 1)).toThrow(/FlatSheet.*flat|height/i);
  });

  test("rejects zero, negative, and non-finite target heights", () => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    box.name = "Crate";
    for (const bad of [0, -1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => standModel(box, bad)).toThrow(/Crate.*height|positive/i);
    }
  });

  test("preserves model.animations on the stood wrapper so THREE.AnimationMixer plays clips", () => {
    const model = new THREE.Group();
    model.name = "AnimatedDoor";
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.1));
    panel.name = "DoorPanel";
    model.add(panel);
    const clip = new THREE.AnimationClip("Open", 1, [
      new THREE.NumberKeyframeTrack("DoorPanel.rotation[y]", [0, 1], [0, Math.PI / 2]),
    ]);
    model.animations = [clip];

    const stood = standModel(model, 2.2);

    expect(stood.animations).toEqual([clip]);
    const mixer = new THREE.AnimationMixer(stood);
    mixer.clipAction(stood.animations[0]!).play();
    mixer.update(0.5);
    expect(panel.rotation.y).toBeCloseTo(Math.PI / 4, 5);
  });

  test("preserves orientation and scale of a child extracted from a rotated cm-scaled offset parent", () => {
    const sketchfabRoot = new THREE.Group();
    sketchfabRoot.rotation.x = -Math.PI / 2;
    sketchfabRoot.scale.setScalar(0.01);
    sketchfabRoot.position.set(12, 4, -7);

    const car = new THREE.Group();
    car.name = "Sedan";
    car.position.set(50, -30, 25);
    car.rotation.z = Math.PI / 6;
    const body = new THREE.Mesh(new THREE.BoxGeometry(100, 200, 50));
    car.add(body);
    const clip = new THREE.AnimationClip("Drive", 1, []);
    car.animations = [clip];
    sketchfabRoot.add(car);

    sketchfabRoot.updateMatrixWorld(true);
    const beforeSize = new THREE.Box3().setFromObject(car, true).getSize(new THREE.Vector3());

    const stood = standModel(car, 1.5);
    stood.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(stood, true);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    expect(size.y).toBeCloseTo(1.5, 4);
    expect(size.x / size.y).toBeCloseTo(beforeSize.x / beforeSize.y, 4);
    expect(size.z / size.y).toBeCloseTo(beforeSize.z / beforeSize.y, 4);
    expect(box.min.y).toBeCloseTo(0, 4);
    expect(center.x).toBeCloseTo(0, 4);
    expect(center.z).toBeCloseTo(0, 4);
    expect(stood.animations).toEqual([clip]);
  });
});

describe("metreBox gives every face UVs in metres", () => {
  test("a 2 x 1 x 3 box top spans 2 by 3 and its front 2 by 1", () => {
    const uv = metreBox(2, 1, 3).getAttribute("uv");
    const span = (face: number) => {
      const xs = [0, 1, 2, 3].map((v) => uv.getX(face * 4 + v));
      const ys = [0, 1, 2, 3].map((v) => uv.getY(face * 4 + v));
      return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    };
    expect(span(2)).toEqual([2, 3]);
    expect(span(4)).toEqual([2, 1]);
  });
});

describe("metreUv projects vertex positions onto UVs in metres", () => {
  const sampleGeometry = () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([1, 2, 3, -0.5, 4, 2.5], 3));
    return g;
  };

  test("defaults to xy axes, copying x to u and y to v", () => {
    const g = metreUv(sampleGeometry());
    expect(Array.from(g.getAttribute("uv").array)).toEqual([1, 2, -0.5, 4]);
  });

  test("projects x and z onto u and v for xz horizontal surfaces", () => {
    const g = metreUv(sampleGeometry(), "xz");
    expect(Array.from(g.getAttribute("uv").array)).toEqual([1, 3, -0.5, 2.5]);
  });

  test("box projects each face of a solid along its own normal, in metres", () => {
    const g = metreUv(new THREE.BoxGeometry(4, 2, 6), "box");
    const normal = g.getAttribute("normal"), uv = g.getAttribute("uv");
    const span = (axis: "x" | "y" | "z", read: (i: number) => number) => {
      const values = Array.from({ length: uv.count }, (_, i) => i)
        .filter((i) => Math.abs(axis === "x" ? normal.getX(i) : axis === "y" ? normal.getY(i) : normal.getZ(i)) > 0.5)
        .map(read);
      return Math.max(...values) - Math.min(...values);
    };
    const u = (i: number) => uv.getX(i), v = (i: number) => uv.getY(i);
    expect([span("x", u), span("x", v)]).toEqual([6, 2]);
    expect([span("y", u), span("y", v)]).toEqual([4, 6]);
    expect([span("z", u), span("z", v)]).toEqual([4, 2]);
  });

  test("projects z and y onto u and v for zy side walls", () => {
    const g = metreUv(sampleGeometry(), "zy");
    expect(Array.from(g.getAttribute("uv").array)).toEqual([3, 2, 2.5, 4]);
  });
});

describe("scatterModel spreads copies of a model as one instanced mesh per part", () => {
  const tuft = () => {
    const model = new THREE.Group();
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.4, 0.1),
      new THREE.MeshStandardMaterial(),
    );
    blade.position.y = 0.2;
    model.add(blade);
    return model;
  };
  const spots = (field: THREE.Object3D) => {
    const mesh = field.children[0] as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    return Array.from({ length: mesh.count }, (_, i) => {
      mesh.getMatrixAt(i, m);
      return new THREE.Vector3().setFromMatrixPosition(m);
    });
  };

  test("the count asked, inside the circle, standing on the ground it is given", () => {
    const field = scatterModel(tuft(), {
      count: 200,
      at: [5, 0],
      radius: 3,
      scale: [1, 1],
      groundAt: (x) => x * 0.1,
    });
    const at = spots(field);
    expect(at).toHaveLength(200);
    for (const p of at) {
      expect(Math.hypot(p.x - 5, p.z)).toBeLessThanOrEqual(3);
      expect(p.y).toBeCloseTo(p.x * 0.1 + 0.2, 5);
    }
  });

  test("the same seed lays the same field, another seed another", () => {
    const a = spots(scatterModel(tuft(), { count: 20, radius: 2, seed: 1 }));
    const b = spots(scatterModel(tuft(), { count: 20, radius: 2, seed: 1 }));
    const c = spots(scatterModel(tuft(), { count: 20, radius: 2, seed: 2 }));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  test("a model shrunk before scattering keeps its size in every copy", () => {
    const small = tuft();
    small.scale.setScalar(0.25);
    const mesh = scatterModel(small, { count: 3, radius: 1, scale: [1, 1] })
      .children[0] as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    mesh.getMatrixAt(0, m);
    expect(new THREE.Vector3().setFromMatrixScale(m).y).toBeCloseTo(0.25, 5);
  });

  test("with variants each spot grows one of the model's pieces, not all of them stacked", () => {
    const pack = new THREE.Group();
    for (const name of ["SM_fern_VarA", "SM_fern_VarB", "SM_fern_VarC"]) {
      const piece = tuft();
      piece.name = name;
      pack.add(piece);
    }
    const field = scatterModel(pack, { count: 30, radius: 2, variants: true });
    const counts = field.children.map((c) => (c as THREE.InstancedMesh).count);
    expect(counts.reduce((a, b) => a + b)).toBe(30);
    expect(counts.every((n) => n > 0)).toBe(true);
  });

  test("with variants strips each piece's local XZ offset so grid-laid kits stay inside radius and follow sloped ground", () => {
    const pack = new THREE.Group();
    const offsets: [number, number][] = [
      [-3, -2],
      [3, -2],
      [-3, 2],
      [3, 2],
    ];
    for (const [ox, oz] of offsets) {
      const piece = new THREE.Group();
      piece.position.set(ox, 0, oz);
      const base = new THREE.Mesh(
        new THREE.BoxGeometry(0.4, 0.4, 0.4),
        new THREE.MeshStandardMaterial(),
      );
      base.position.y = 0.2;
      piece.add(base);
      pack.add(piece);
    }
    const groundAt = (x: number, z: number) => x * 0.2 - z * 0.1;
    const field = scatterModel(pack, {
      count: 40,
      at: [5, -2],
      radius: 1,
      scale: [1, 1],
      groundAt,
      variants: true,
      seed: 7,
    });
    const m = new THREE.Matrix4();
    let total = 0;
    for (const child of field.children) {
      const mesh = child as THREE.InstancedMesh;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        const p = new THREE.Vector3().setFromMatrixPosition(m);
        expect(Math.hypot(p.x - 5, p.z + 2)).toBeLessThanOrEqual(1 + 1e-6);
        expect(p.y).toBeCloseTo(groundAt(p.x, p.z) + 0.2, 5);
        total++;
      }
    }
    expect(total).toBe(40);
  });

  test("with variants keeps multi-mesh pieces aligned to each other when centering XZ", () => {
    const pack = new THREE.Group();
    const piece = new THREE.Group();
    piece.position.set(4, 0, -3);
    const trunk = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 1, 0.2),
      new THREE.MeshStandardMaterial(),
    );
    trunk.name = "trunk";
    trunk.position.set(0, 0.5, 0);
    const branch = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 0.2, 0.2),
      new THREE.MeshStandardMaterial(),
    );
    branch.name = "branch";
    branch.position.set(0.3, 0.9, 0);
    piece.add(trunk, branch);
    pack.add(piece);

    const field = scatterModel(pack, {
      count: 1,
      at: [0, 0],
      radius: 0,
      scale: [1, 1],
      variants: true,
      seed: 3,
    });
    const [trunkInst, branchInst] = field.children as [THREE.InstancedMesh, THREE.InstancedMesh];
    const mTrunk = new THREE.Matrix4();
    const mBranch = new THREE.Matrix4();
    trunkInst.getMatrixAt(0, mTrunk);
    branchInst.getMatrixAt(0, mBranch);
    const pTrunk = new THREE.Vector3().setFromMatrixPosition(mTrunk);
    const pBranch = new THREE.Vector3().setFromMatrixPosition(mBranch);
    expect(pTrunk.distanceTo(pBranch)).toBeCloseTo(Math.hypot(0.3, 0.4), 5);
    expect(Math.hypot(pTrunk.x, pTrunk.z)).toBeLessThan(0.5);
  });

  test("with variants ignores non-mesh root nodes so all requested instances are placed", () => {
    const pack = new THREE.Group();
    pack.name = "MixedPack";
    pack.add(tuft(), new THREE.Group());

    const field = scatterModel(pack, { count: 10, radius: 2, variants: true });
    const counts = field.children.map((c) => (c as THREE.InstancedMesh).count);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(10);
    expect(counts.every((n) => n > 0)).toBe(true);
  });

  test("with variants omits zero-count InstancedMesh children when count is smaller than variants", () => {
    const pack = new THREE.Group();
    pack.name = "NinePiecePack";
    for (let i = 0; i < 9; i++) {
      const piece = tuft();
      piece.name = `Var_${i}`;
      pack.add(piece);
    }

    const field = scatterModel(pack, { count: 4, radius: 2, variants: true });
    const counts = field.children.map((c) => (c as THREE.InstancedMesh).count);
    expect(field.children.length).toBeLessThanOrEqual(4);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(4);
    expect(counts.every((n) => n > 0)).toBe(true);
  });
});

describe("keyOffSun says when the lights.json key no longer matches the HDRI's sun", () => {
  const sun = { azimuth: 54, elevation: 48, intensity: 4.6, color: "#fefff5", hard: true };
  const key = { enabled: true, azimuth: 54, elevation: 48, intensity: 4.58, color: "#fefff5" };

  test("a key on the sun says nothing", () => {
    expect(keyOffSun(sun, key, "field-sun")).toBeUndefined();
  });

  const fix =
    "bun run film lights.edit id=field-sun key.enabled=true key.azimuth=174 key.elevation=48 key.intensity=4.6 key.color=#fefff5";

  test("a key left behind after the sky turned names the sun and a command any shell takes", () => {
    expect(keyOffSun({ ...sun, azimuth: 174 }, key, "field-sun")).toBe(
      `lights.json key (azimuth 54, elevation 48, intensity 4.58) is off the HDRI's sun (azimuth 174, elevation 48, intensity 4.60), so the shadows fall the wrong way: ${fix}`,
    );
  });

  test("a key that only shines too weakly is told so, not that its shadows are wrong", () => {
    const warning = keyOffSun(
      { ...sun, azimuth: 174 },
      { ...key, azimuth: 174, intensity: 2 },
      "field-sun",
    );
    expect(warning).toContain("so the sunlight is too weak against the sky light");
    expect(warning).not.toContain("wrong way");
  });

  test("a key switched off leaves the set without the sun loadSky took out of the sky", () => {
    expect(keyOffSun({ ...sun, azimuth: 174 }, { ...key, enabled: false }, "field-sun")).toBe(
      `lights.json key (off) is off the HDRI's sun (azimuth 174, elevation 48, intensity 4.60), so the set has lost its sunlight: ${fix}`,
    );
  });

  test("a key shining under a sky with no hard sun casts shadows that sky does not have", () => {
    expect(keyOffSun({ ...sun, hard: false }, key, "field-sun")).toBe(
      `this HDRI has no hard sun for the lights.json key to carry, yet the key is on and casts hard shadows the soft sky does not have: give loadSky sun: "sky" and run bun run film lights.edit id=field-sun key.enabled=false (keep the key only as a lamp of your own)`,
    );
  });

  test("a soft sky with the key off has nothing to match", () => {
    expect(
      keyOffSun({ ...sun, hard: false }, { ...key, enabled: false }, "field-sun"),
    ).toBeUndefined();
  });

  test("warns on double-sun when sun stays in a hard-sun sky and the lights.json key is also enabled", () => {
    const warning = keyOffSun(sun, key, "field-sun", "sky");
    expect(warning).toBeDefined();
    expect(warning).toContain(`sun: "key"`);
    expect(warning).toContain("bun run film lights.edit id=field-sun key.enabled=false");
  });

  test("says nothing when sun stays in a hard-sun sky and the lights.json key is off", () => {
    expect(keyOffSun(sun, { ...key, enabled: false }, "field-sun", "sky")).toBeUndefined();
  });

  test("says nothing when sun stays in a soft sky even if the key is on as a custom lamp", () => {
    expect(keyOffSun({ ...sun, hard: false }, key, "field-sun", "sky")).toBeUndefined();
  });
});
