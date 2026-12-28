import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  modelWorldMatrix,
  positionGeometry,
  referenceAttribute,
  uv,
  vec4,
  vertexStage,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { mulberry32 } from "./random";
import { wgslLibrary } from "./wgsl-library";

const tracer = wgslLibrary(`
fn tracerPlace(corner: vec3f, place: mat4x4f, eye: vec3f) -> vec3f {
  let along = place[0].xyz;
  let toEye = eye - place[3].xyz;
  let side = normalize(cross(toEye, along));
  let wide = max(length(place[1].xyz), 0.0016 * length(toEye));
  return place[3].xyz + along * corner.x + side * corner.y * wide;
}

fn tracerGlow(at: vec2f, color: vec3f) -> vec4f {
  let across = 1.0 - abs(at.y * 2.0 - 1.0);
  let along = smoothstep(0.0, 0.85, at.x) * (1.0 - smoothstep(0.97, 1.0, at.x));
  return vec4f(color * along * smoothstep(0.0, 0.7, across), 1.0);
}
`);

export interface Tracer {
  readonly at: number;
  readonly from: THREE.Vector3;
  readonly to: THREE.Vector3;
  readonly skip?: THREE.Vector3;
  readonly speed?: number;
  readonly length?: number;
  readonly width?: number;
  readonly color?: THREE.ColorRepresentation;
}

export interface TracersHandle {
  readonly mesh: THREE.InstancedMesh;
  readonly set: (t: number) => void;
  readonly flight: (shot: Tracer) => number;
  readonly dispose: () => void;
}

export interface SpentCase {
  readonly at: number;
  readonly port: THREE.Vector3;
  readonly way: THREE.Vector3;
  readonly floor: number;
}

export interface CasingsOptions {
  readonly caliber?: "pistol" | "rifle";
  readonly size?: number;
  readonly linger?: number;
}

export interface CasingsHandle {
  readonly mesh: THREE.InstancedMesh;
  readonly set: (t: number) => void;
  readonly dispose: () => void;
}

const SPEED = 105;
const STREAK = 2.4;
const HDR_TRACER = new THREE.Color(7, 5, 2.5);

export function createTracers(listed: readonly Tracer[]): TracersHandle {
  const shots = listed.map((shot) => ({
    ...shot,
    from: shot.from.clone(),
    to: shot.to.clone(),
    skip: shot.skip?.clone(),
  }));
  const kept = new Map(listed.map((shot, i) => [shot, shots[i]!]));
  const room = Math.max(1, shots.length * 2);
  const geometry = new THREE.PlaneGeometry(1, 1);
  const tint = new THREE.InstancedBufferAttribute(new Float32Array(room * 3), 3);
  geometry.setAttribute("aColor", tint);
  const material = new THREE.NodeMaterial();
  material.name = "Tracers";
  material.fog = false;
  material.transparent = true;
  material.depthWrite = false;
  material.side = THREE.DoubleSide;
  material.blending = THREE.AdditiveBlending;
  const place = modelWorldMatrix.mul(referenceAttribute("instanceMatrix", "mat4") as never);
  const world = tracer.tracerPlace(positionGeometry, place, cameraPosition);
  material.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(world, 1));
  material.fragmentNode = tracer.tracerGlow(uv(), vertexStage(attribute("aColor", "vec3")));
  const mesh = new THREE.InstancedMesh(geometry, material, room);
  mesh.name = "Tracers";
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  mesh.count = 0;
  const colors = shots.map((shot) => new THREE.Color(shot.color ?? HDR_TRACER));
  const way = new THREE.Vector3();
  const along = new THREE.Vector3();
  const wide = new THREE.Vector3();
  const face = new THREE.Vector3(0, 0, 1);
  const middle = new THREE.Vector3();
  const matrix = new THREE.Matrix4();

  const leg = (
    n: number,
    shot: Tracer,
    color: THREE.Color,
    from: THREE.Vector3,
    to: THREE.Vector3,
    speed: number,
    age: number,
  ): number => {
    const far = from.distanceTo(to);
    const head = Math.min(speed * age, far);
    const tail = Math.max(speed * age - (shot.length ?? STREAK), 0);
    if (age <= 0 || far <= 0 || tail >= far) return n;
    way.subVectors(to, from).divideScalar(far);
    middle.copy(from).addScaledVector(way, (head + tail) / 2);
    matrix.makeBasis(
      along.copy(way).multiplyScalar(head - tail),
      wide.set(0, shot.width ?? 0.005, 0),
      face,
    );
    mesh.setMatrixAt(n, matrix.setPosition(middle));
    tint.setXYZ(n, color.r, color.g, color.b);
    return n + 1;
  };
  const flight = (shot: Tracer): number => {
    const { from, to, speed = SPEED } = kept.get(shot) ?? shot;
    return from.distanceTo(to) / speed;
  };

  const set = (t: number): void => {
    let n = 0;
    for (let i = 0; i < shots.length; i++) {
      const shot = shots[i]!;
      const speed = shot.speed ?? SPEED;
      const age = t - shot.at;
      n = leg(n, shot, colors[i]!, shot.from, shot.to, speed, age);
      if (shot.skip)
        n = leg(n, shot, colors[i]!, shot.to, shot.skip, (speed * 2) / 3, age - flight(shot));
    }
    mesh.count = n;
    mesh.visible = n > 0;
    mesh.instanceMatrix.needsUpdate = true;
    tint.needsUpdate = true;
  };

  const dispose = (): void => {
    mesh.removeFromParent();
    mesh.dispose();
    geometry.dispose();
    material.dispose();
  };

  return { mesh, set, flight, dispose };
}

const CASES = {
  pistol: {
    length: 0.019,
    radius: 0.0049,
    bore: 0.0044,
    outline: [
      [0, -0.5],
      [0.0045, -0.5],
      [0.0049, -0.46],
      [0.0049, -0.4],
      [0.0042, -0.37],
      [0.0042, -0.33],
      [0.0049, -0.3],
      [0.0047, 0.5],
      [0.0043, 0.5],
      [0.0043, -0.2],
      [0, -0.22],
    ],
  },
  rifle: {
    length: 0.0633,
    radius: 0.006,
    bore: 0.00395,
    outline: [
      [0, -0.5],
      [0.0021, -0.5],
      [0.0021, -0.496],
      [0.0053, -0.5],
      [0.006, -0.493],
      [0.006, -0.476],
      [0.0052, -0.469],
      [0.0052, -0.452],
      [0.00592, -0.44],
      [0.0057, 0.27],
      [0.0043, 0.37],
      [0.0043, 0.498],
      [0.0041, 0.5],
      [0.0039, 0.498],
      [0.0039, 0.36],
      [0.0035, 0.2],
      [0, 0.18],
    ],
  },
} as const;

const caseGeometry = (caliber: keyof typeof CASES): THREE.BufferGeometry => {
  const { length, bore, outline } = CASES[caliber];
  const geometry = new THREE.LatheGeometry(
    outline.map(([r, y]) => new THREE.Vector2(r, y * length)),
    24,
  );
  const position = geometry.getAttribute("position");
  const shade = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i) / length;
    const inside = y > -0.25 && Math.hypot(position.getX(i), position.getZ(i)) < bore;
    shade.fill(inside ? 0.08 : 1, i * 3, i * 3 + 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(shade, 3));
  return geometry;
};

const GRAVITY = 9.81;
const BOUNCES = 3;

export function createCasings(
  listed: readonly SpentCase[],
  options: CasingsOptions = {},
): CasingsHandle {
  const cases = listed.map((spent) => ({
    ...spent,
    port: spent.port.clone(),
    way: spent.way.clone(),
  }));
  const { caliber = "pistol", size = 1, linger = Number.POSITIVE_INFINITY } = options;
  const geometry = caseGeometry(caliber);
  const material = new THREE.MeshStandardMaterial({
    name: "Cartridge brass",
    color: "#cfa04f",
    metalness: 1,
    roughness: 0.28,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, cases.length));
  mesh.name = "Spent cases";
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.count = 0;
  const lies = CASES[caliber].radius * size;
  const throws = cases.map((_, i) => {
    const random = mulberry32(i + 1);
    return {
      out: 1.2 + random() * 0.8,
      drift: (random() - 0.5) * 0.7,
      up: 1.6 + random() * 0.8,
      spin: 18 + random() * 20,
      axis: new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
      lay: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(Math.PI / 2, random() * Math.PI * 2, 0, "YXZ"),
      ),
    };
  });
  const place = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const tumble = new THREE.Quaternion();
  const scale = new THREE.Vector3().setScalar(size);
  const matrix = new THREE.Matrix4();
  const way = new THREE.Vector3();

  const set = (t: number): void => {
    let n = 0;
    for (let i = 0; i < cases.length; i++) {
      const spent = cases[i]!;
      const age = t - spent.at;
      if (age < 0 || age > linger) continue;
      const thrown = throws[i]!;
      way.copy(spent.way).normalize();
      let vx = way.x * thrown.out - way.z * thrown.drift;
      let vy = way.y * thrown.out + thrown.up;
      let vz = way.z * thrown.out + way.x * thrown.drift;
      const floor = spent.floor + lies;
      place.copy(spent.port);
      let left = age;
      let aloft = 0;
      for (let hop = 0; hop < BOUNCES; hop++) {
        const fall = Math.sqrt(Math.max(0, vy * vy + 2 * GRAVITY * (place.y - floor)));
        const time = Math.max(0, (vy + fall) / GRAVITY);
        const flown = Math.min(left, time);
        place.x += vx * flown;
        place.z += vz * flown;
        place.y = flown < time ? place.y + vy * flown - (GRAVITY / 2) * flown * flown : floor;
        left -= flown;
        aloft += time;
        vy = fall * 0.3;
        vx *= 0.4;
        vz *= 0.4;
        if (flown < time) {
          for (let next = hop + 1; next < BOUNCES; next++, vy *= 0.3) aloft += (2 * vy) / GRAVITY;
          break;
        }
      }
      turn.copy(thrown.lay);
      if (age < aloft)
        turn.premultiply(tumble.setFromAxisAngle(thrown.axis, thrown.spin * (age - aloft)));
      mesh.setMatrixAt(n++, matrix.compose(place, turn, scale));
    }
    mesh.count = n;
    mesh.visible = n > 0;
    mesh.instanceMatrix.needsUpdate = true;
  };

  const dispose = (): void => {
    mesh.removeFromParent();
    mesh.dispose();
    geometry.dispose();
    material.dispose();
  };

  return { mesh, set, dispose };
}
