import * as THREE from "three";

import { type AtlasCanvasLike } from "../src/skin";

export function trackDispose(target: {
  addEventListener: (type: "dispose", fn: () => void) => void;
}) {
  const state = { count: 0 };
  target.addEventListener("dispose", () => {
    state.count++;
  });
  return state;
}

export function makeBone(
  name: string,
  pos: [number, number, number],
  parent?: THREE.Object3D,
): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

export function makeSolidTex(
  r = 200,
  g = 150,
  b = 110,
  a = 255,
): THREE.DataTexture {
  const data = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  const tex = new THREE.DataTexture(
    data,
    16,
    16,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

export function makeFakeCanvas(
  w: number,
  h: number,
  fill: [number, number, number, number] = [200, 150, 120, 255],
): AtlasCanvasLike {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = fill[0];
    buf[i + 1] = fill[1];
    buf[i + 2] = fill[2];
    buf[i + 3] = fill[3];
  }
  return {
    width: w,
    height: h,
    getContext: () => ({
      drawImage() {},
      getImageData: (_x: number, _y: number, sw: number, sh: number) => ({
        data: new Uint8ClampedArray(buf.subarray(0, sw * sh * 4)),
      }),
      putImageData(img: { data: Uint8ClampedArray }) {
        buf.set(img.data.subarray(0, buf.length));
      },
      createRadialGradient: () => ({ addColorStop() {} }),
      fillRect() {},
      beginPath() {},
      arc() {},
      fill() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      bezierCurveTo() {},
      stroke() {},
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
    }),
  };
}

export function makeDrawableTex(w = 16, h = 16): THREE.Texture {
  const tex = new THREE.Texture(
    makeFakeCanvas(w, h) as unknown as HTMLCanvasElement,
  );
  tex.needsUpdate = true;
  return tex;
}

export function skinGeo(
  geo: THREE.BufferGeometry,
  boneIdx: number,
): THREE.BufferGeometry {
  const count = geo.getAttribute("position").count;
  const si = new Uint16Array(count * 4);
  const sw = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    si[i * 4] = boneIdx;
    sw[i * 4] = 1;
  }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  return geo;
}

export function collectBones(root: THREE.Object3D): THREE.Bone[] {
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  return bones;
}

export function makeMultiSkinnedAnimal() {
  const root = new THREE.Group();
  const pelvis = makeBone("RigPelvis_02", [0, 1.1, 0], root);
  const neck = makeBone("RigNeck3_021", [0, 0.3, 0.6], pelvis);
  makeBone("RigLEar1_026", [0.1, 0.2, 0.1], neck);
  makeBone("RigREar1_028", [-0.1, 0.2, 0.1], neck);
  makeBone("RigTail1_035", [0, 0.05, -0.5], pelvis);
  root.updateMatrixWorld(true);
  const bones = collectBones(root);
  const s1 = new THREE.Skeleton(bones);
  s1.calculateInverses();
  const s2 = new THREE.Skeleton(bones);
  s2.calculateInverses();
  const tex = makeSolidTex();
  const body = new THREE.SkinnedMesh(
    skinGeo(new THREE.BoxGeometry(0.4, 0.6, 1.0), 0).translate(0, 1.1, 0),
    new THREE.MeshPhysicalMaterial({ name: "Body", map: tex }),
  );
  body.bind(s1);
  const head = new THREE.SkinnedMesh(
    skinGeo(new THREE.BoxGeometry(0.25, 0.25, 0.3), 1).translate(0, 1.5, 0.7),
    new THREE.MeshPhysicalMaterial({ name: "Head", map: tex }),
  );
  head.bind(s2);
  root.add(body, head);
  const sprint = new THREE.AnimationClip("Sprint", 1, [
    new THREE.VectorKeyframeTrack(
      "RigRoot.position",
      [0, 1],
      [0, 0, 0, 0, 0, 5.6],
    ),
    new THREE.QuaternionKeyframeTrack(
      "RigPelvis_02.quaternion",
      [0, 1],
      [0, 0, 0, 1, 0, 0, 0, 1],
    ),
  ]);
  return {
    scene: root,
    animations: [sprint],
    bodyGeo: body.geometry,
    tex,
    sprint,
  };
}

export function makeRocketboxRig(prefix: string, withOpacity = true) {
  const root = new THREE.Group();
  root.name = prefix;
  const hips = makeBone("mixamorigHips", [0, 0.95, 0], root);
  const spine1 = makeBone(
    "mixamorigSpine1",
    [0, 0.14, 0],
    makeBone("mixamorigSpine", [0, 0.12, 0], hips),
  );
  const spine2 = makeBone("mixamorigSpine2", [0, 0.14, 0], spine1);
  const head = makeBone(
    "mixamorigHead",
    [0, 0.12, 0],
    makeBone("mixamorigNeck", [0, 0.16, 0], spine2),
  );
  makeBone("mixamorigLeftEye", [0.032, 0.06, 0.075], head);
  makeBone("mixamorigRightEye", [-0.032, 0.06, 0.075], head);
  for (const [side, sx] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const sh = makeBone(
      `mixamorig${side}Shoulder`,
      [0.06 * sx, 0.1, 0],
      spine2,
    );
    makeBone(
      `mixamorig${side}Hand`,
      [0.22 * sx, 0, 0],
      makeBone(
        `mixamorig${side}ForeArm`,
        [0.26 * sx, 0, 0],
        makeBone(`mixamorig${side}Arm`, [0.16 * sx, 0, 0], sh),
      ),
    );
    const leg = makeBone(
      `mixamorig${side}Leg`,
      [0, -0.44, 0],
      makeBone(`mixamorig${side}UpLeg`, [0.1 * sx, -0.05, 0], hips),
    );
    makeBone(
      `mixamorig${side}ToeBase`,
      [0, -0.04, 0.1],
      makeBone(`mixamorig${side}Foot`, [0, -0.42, 0], leg),
    );
  }
  root.updateMatrixWorld(true);
  const bones = collectBones(root);
  const skel = new THREE.Skeleton(bones);
  skel.calculateInverses();

  const bodyGeo = skinGeo(
    new THREE.BoxGeometry(0.36, 1.3, 0.24, 4, 8, 4),
    bones.indexOf(spine1),
  ).translate(0, 0.72, 0);
  bodyGeo.morphTargetsRelative = true;
  const bDelta = new Float32Array(
    bodyGeo.getAttribute("position").count * 3,
  ).fill(0.004);
  bodyGeo.morphAttributes.position = [new THREE.BufferAttribute(bDelta, 3)];
  const bodyMesh = new THREE.SkinnedMesh(
    bodyGeo,
    new THREE.MeshPhysicalMaterial({
      name: `${prefix}_body`,
      map: makeDrawableTex(),
    }),
  );
  bodyMesh.name = "BodyMesh";
  bodyMesh.morphTargetDictionary = { breath: 0 };
  bodyMesh.morphTargetInfluences = [0];
  bodyMesh.bind(skel);
  root.add(bodyMesh);

  const headGeo = skinGeo(
    new THREE.BoxGeometry(0.18, 0.22, 0.18, 3, 3, 3),
    bones.indexOf(head),
  ).translate(0, 1.62, 0);
  headGeo.morphTargetsRelative = true;
  const hDelta = new Float32Array(
    headGeo.getAttribute("position").count * 3,
  ).fill(0.005);
  headGeo.morphAttributes.position = [new THREE.BufferAttribute(hDelta, 3)];
  const specMap = makeSolidTex(128, 128, 128, 128);
  const headMat = new THREE.MeshPhysicalMaterial({
    name: `${prefix}_head`,
    map: makeDrawableTex(),
    specularIntensityMap: specMap,
  });
  const headMesh = new THREE.SkinnedMesh(headGeo, headMat);
  headMesh.name = "HeadMesh";
  headMesh.morphTargetDictionary = { mouthSmileLeft: 0 };
  headMesh.morphTargetInfluences = [0];
  headMesh.bind(skel);
  root.add(headMesh);

  let opacityMat: THREE.MeshPhysicalMaterial | undefined;
  if (withOpacity) {
    opacityMat = new THREE.MeshPhysicalMaterial({
      name: `${prefix}_opacity`,
      map: makeDrawableTex(),
      specularIntensityMap: specMap,
    });
    const opMesh = new THREE.SkinnedMesh(
      skinGeo(
        new THREE.BoxGeometry(0.19, 0.23, 0.19, 2, 2, 2),
        bones.indexOf(head),
      ).translate(0, 1.63, 0),
      opacityMat,
    );
    opMesh.name = "OpacityMesh";
    opMesh.bind(skel);
    root.add(opMesh);
  }
  return { root, bodyMesh, headMesh, headMat, opacityMat, specMap };
}

export function makeCanineRig(kind: "wolf" | "corgi"): THREE.Group {
  const model = new THREE.Group();
  const s = kind === "corgi" ? 0.25 : 0.78;
  const pelvis = makeBone("pelvis", [0, 0.7 * s, -0.35 * s], model);
  const chest = makeBone(
    "chest",
    [0, 0.06 * s, 0.6 * s],
    makeBone(
      "spine_02",
      [0, 0.02 * s, 0.2 * s],
      makeBone("spine_01", [0, 0.02 * s, 0.2 * s], pelvis),
    ),
  );
  const head = makeBone(
    "head",
    [0, 0.06 * s, 0.12 * s],
    makeBone(
      "neck_02",
      [0, 0.08 * s, 0.12 * s],
      makeBone("neck_01", [0, 0.08 * s, 0.14 * s], chest),
    ),
  );
  makeBone("jaw", [0, -0.04 * s, 0.08 * s], head);
  makeBone("earL", [0.06 * s, 0.06 * s, 0], head);
  makeBone("earR", [-0.06 * s, 0.06 * s, 0], head);
  let tail: THREE.Object3D = pelvis;
  for (let i = 1; i <= 4; i++)
    tail = makeBone(`tail_0${i}`, [0, 0.02 * s, -0.1 * s], tail);
  for (const side of ["L", "R"] as const) {
    const sx = (side === "L" ? 0.12 : -0.12) * s;
    const hand = makeBone(
      `hand${side}`,
      [0, -0.26 * s, 0],
      makeBone(
        `forearm${side}`,
        [0, -0.28 * s, 0],
        makeBone(`upperarm${side}`, [sx, -0.05 * s, 0], chest),
      ),
    );
    makeBone(`fore_toes${side}`, [0, -0.03 * s, 0.05 * s], hand);
    const foot = makeBone(
      `foot${side}`,
      [0, -0.26 * s, 0],
      makeBone(
        `shin${side}`,
        [0, -0.28 * s, 0],
        makeBone(`thigh${side}`, [sx, -0.04 * s, 0], pelvis),
      ),
    );
    makeBone(`hind_toes${side}`, [0, -0.03 * s, 0.05 * s], foot);
  }
  model.updateMatrixWorld(true);
  const skel = new THREE.Skeleton(collectBones(model));
  skel.calculateInverses();
  const body = new THREE.SkinnedMesh(
    skinGeo(
      new THREE.BoxGeometry(0.3 * s, 0.5 * s, 1.1 * s, 2, 2, 2),
      0,
    ).translate(0, 0.7 * s, 0),
    new THREE.MeshStandardMaterial({
      name: `${kind}_body`,
      map: makeSolidTex(180, 120, 80),
    }),
  );
  body.bind(skel);
  model.add(body);
  return model;
}

export function makeMockLion(): THREE.Group {
  const model = new THREE.Group();
  const pelvis = makeBone("pelvis_01", [0, 0.85, -0.45], model);
  const chest = makeBone("chest_02", [0, 0.08, 0.95], pelvis);
  const head = makeBone(
    "head_05",
    [0, 0.04, 0.2],
    makeBone(
      "neck_03",
      [0, 0.06, 0.18],
      makeBone(
        "neck_02",
        [0, 0.08, 0.2],
        makeBone("neck_01", [0, 0.1, 0.25], chest),
      ),
    ),
  );
  makeBone("muzzle_snarl", [0, 0.02, 0.18], head);
  model.updateMatrixWorld(true);
  const skel = new THREE.Skeleton(collectBones(model));
  skel.calculateInverses();
  const mk = (
    name: string,
    w: number,
    h: number,
    d: number,
    off: [number, number, number],
  ) => {
    const m = new THREE.SkinnedMesh(
      skinGeo(new THREE.BoxGeometry(w, h, d, 2, 2, 2), 0).translate(...off),
      new THREE.MeshPhysicalMaterial({ name }),
    );
    m.bind(skel);
    return m;
  };
  const mane = new THREE.SkinnedMesh(
    skinGeo(new THREE.PlaneGeometry(0.15, 0.35, 1, 7), 0).translate(
      0,
      1.05,
      0.7,
    ),
    new THREE.MeshStandardMaterial({ name: "male_lion_mane_cards" }),
  );
  mane.bind(skel);
  model.add(
    mk("male_lion_head", 0.3, 0.3, 0.4, [0, 1.1, 1.1]),
    mk("male_lion_body", 0.5, 0.6, 1.2, [0, 0.7, 0.1]),
    mk("male_lion_eye", 0.05, 0.05, 0.05, [0.06, 1.18, 1.02]),
    mane,
    mk("male_lion_body_fur", 0.2, 0.2, 0.2, [0, 0.6, 0]),
  );
  return model;
}
