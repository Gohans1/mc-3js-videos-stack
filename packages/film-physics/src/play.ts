import * as THREE from "three";

import type {
  BodyPose,
  EventFilter,
  PhysicsEvent,
  PhysicsTrack,
  Vec3Tuple,
} from "./types.ts";

export type BindMode = "full" | "positionOnly" | "rotationOnly";

export interface ApplyOptions {
  offset?: Vec3Tuple;
  visibility?: boolean;
  mode?: BindMode;
}

export interface MeshBindSpec {
  target: THREE.Object3D;
  offset?: Vec3Tuple;
  visibility?: boolean;
  mode?: BindMode;
}

export interface InstancedBindOptions {
  offset?: Vec3Tuple;
  baseScale?: Vec3Tuple;
}

interface ParsedBody {
  name: string;
  poses: Float32Array;
  storedFrames: number;
  startFrame: number;
  endFrame?: number;
  scale?: Vec3Tuple;
  group?: string;
  restAt: number | null;
}

export interface PhysicsPlayer {
  readonly track: PhysicsTrack;
  readonly bodyNames: readonly string[];
  readonly groups: Readonly<Record<string, readonly string[]>>;
  sample(name: string, t: number, out?: BodyPose): BodyPose;
  apply(name: string, t: number, target: THREE.Object3D, opts?: ApplyOptions): boolean;
  eventsIn(from: number, to: number, filter?: EventFilter): PhysicsEvent[];
  firstEvent(filter?: EventFilter): PhysicsEvent | null;
}

function matchesField(value: string | undefined, expected: string | string[] | undefined): boolean {
  if (expected === undefined) return true;
  if (value === undefined) return false;
  if (Array.isArray(expected)) return expected.includes(value);
  return value === expected;
}

export function matchesEventFilter(ev: PhysicsEvent, filter?: EventFilter): boolean {
  if (!filter) return true;
  if (!matchesField(ev.kind, filter.kind)) return false;
  if (!matchesField(ev.body, filter.body)) return false;
  if (!matchesField(ev.other, filter.other)) return false;
  if (!matchesField(ev.tag, filter.tag)) return false;
  if (filter.minSpeed !== undefined && ev.speed < filter.minSpeed) return false;
  if (filter.minImpulse !== undefined && ev.impulse < filter.minImpulse) return false;
  return true;
}

export function createPhysicsTrack(raw: PhysicsTrack): PhysicsPlayer {
  if (!raw || raw.version !== 1) {
    throw new Error(`Invalid PhysicsTrack version: ${String((raw as { version?: unknown })?.version)}`);
  }
  if (!Number.isFinite(raw.hz) || raw.hz <= 0) {
    throw new Error(`Invalid PhysicsTrack hz: ${String(raw.hz)}`);
  }
  if (!Number.isFinite(raw.duration) || raw.duration < 0) {
    throw new Error(`Invalid PhysicsTrack duration: ${String(raw.duration)}`);
  }
  if (!Number.isInteger(raw.frames) || raw.frames < 1) {
    throw new Error(`Invalid PhysicsTrack frames: ${String(raw.frames)}`);
  }
  if (!raw.bodies || typeof raw.bodies !== "object") {
    throw new Error("Invalid PhysicsTrack: missing bodies");
  }
  if (!Array.isArray(raw.events)) {
    throw new Error("Invalid PhysicsTrack: missing events array");
  }

  const parsedBodies = new Map<string, ParsedBody>();
  const groupsMut: Record<string, string[]> = {};
  const bodyNames: string[] = [];

  for (const [name, b] of Object.entries(raw.bodies)) {
    if (!b || !Array.isArray(b.poses) || b.poses.length < 7 || b.poses.length % 7 !== 0) {
      throw new Error(`Invalid poses array for body "${name}"`);
    }
    const poses = new Float32Array(b.poses);
    const parsed: ParsedBody = {
      name,
      poses,
      storedFrames: poses.length / 7,
      startFrame: b.startFrame ?? 0,
      endFrame: b.endFrame,
      scale: b.scale,
      group: b.group,
      restAt: b.restAt,
    };
    parsedBodies.set(name, parsed);
    bodyNames.push(name);
    if (b.group) {
      const list = groupsMut[b.group] ?? (groupsMut[b.group] = []);
      list.push(name);
    }
  }

  const availableList = bodyNames.join(", ");
  const timeOffset = raw.timeOffset ?? 0;
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const qr = new THREE.Quaternion();
  const scratchPose: BodyPose = {
    pos: [0, 0, 0],
    quat: [0, 0, 0, 1],
    visible: true,
  };

  function getBody(name: string): ParsedBody {
    const body = parsedBodies.get(name);
    if (!body) {
      throw new Error(`Unknown physics body "${name}". Available: ${availableList || "(none)"}`);
    }
    return body;
  }

  function sampleInto(body: ParsedBody, t: number, out: BodyPose): BodyPose {
    const simT = t - timeOffset;
    const frameFloat = simT * raw.hz;
    const visibleBefore = body.startFrame <= 0 || frameFloat >= body.startFrame;
    const visibleAfter = body.endFrame === undefined || frameFloat < body.endFrame;
    const localFloat = Math.max(
      0,
      Math.min(body.storedFrames - 1, frameFloat - body.startFrame),
    );
    const i0 = Math.floor(localFloat);
    const i1 = Math.min(body.storedFrames - 1, i0 + 1);
    const alpha = localFloat - i0;
    const o0 = i0 * 7;
    const o1 = i1 * 7;
    const p = body.poses;

    out.pos[0] = p[o0]! + (p[o1]! - p[o0]!) * alpha;
    out.pos[1] = p[o0 + 1]! + (p[o1 + 1]! - p[o0 + 1]!) * alpha;
    out.pos[2] = p[o0 + 2]! + (p[o1 + 2]! - p[o0 + 2]!) * alpha;

    if (i0 === i1 || alpha <= 0) {
      out.quat[0] = p[o0 + 3]!;
      out.quat[1] = p[o0 + 4]!;
      out.quat[2] = p[o0 + 5]!;
      out.quat[3] = p[o0 + 6]!;
    } else {
      qa.set(p[o0 + 3]!, p[o0 + 4]!, p[o0 + 5]!, p[o0 + 6]!);
      qb.set(p[o1 + 3]!, p[o1 + 4]!, p[o1 + 5]!, p[o1 + 6]!);
      qr.slerpQuaternions(qa, qb, alpha);
      out.quat[0] = qr.x;
      out.quat[1] = qr.y;
      out.quat[2] = qr.z;
      out.quat[3] = qr.w;
    }

    out.visible = visibleBefore && visibleAfter;
    return out;
  }

  function sample(name: string, t: number, out?: BodyPose): BodyPose {
    const body = getBody(name);
    if (out) return sampleInto(body, t, out);
    const allocated: BodyPose = { pos: [0, 0, 0], quat: [0, 0, 0, 1], visible: true };
    return sampleInto(body, t, allocated);
  }

  function apply(name: string, t: number, target: THREE.Object3D, opts?: ApplyOptions): boolean {
    const body = getBody(name);
    sampleInto(body, t, scratchPose);
    if (opts?.visibility !== false) {
      target.visible = scratchPose.visible;
    }
    const mode = opts?.mode ?? "full";
    if (mode !== "rotationOnly") {
      const off = opts?.offset;
      target.position.set(
        scratchPose.pos[0] + (off ? off[0] : 0),
        scratchPose.pos[1] + (off ? off[1] : 0),
        scratchPose.pos[2] + (off ? off[2] : 0),
      );
    }
    if (mode !== "positionOnly") {
      target.quaternion.set(
        scratchPose.quat[0],
        scratchPose.quat[1],
        scratchPose.quat[2],
        scratchPose.quat[3],
      );
    }
    return scratchPose.visible;
  }

  function eventsIn(from: number, to: number, filter?: EventFilter): PhysicsEvent[] {
    const out: PhysicsEvent[] = [];
    for (const ev of raw.events) {
      if (ev.t < from || ev.t > to) continue;
      if (matchesEventFilter(ev, filter)) out.push(ev);
    }
    return out;
  }

  function firstEvent(filter?: EventFilter): PhysicsEvent | null {
    for (const ev of raw.events) {
      if (matchesEventFilter(ev, filter)) return ev;
    }
    return null;
  }

  return {
    track: raw,
    bodyNames,
    groups: groupsMut,
    sample,
    apply,
    eventsIn,
    firstEvent,
  };
}

export function bindMeshes(
  player: PhysicsPlayer,
  map: Record<string, THREE.Object3D | MeshBindSpec>,
): (t: number) => void {
  const entries: Array<{ name: string; spec: MeshBindSpec }> = [];
  for (const [name, entry] of Object.entries(map)) {
    player.sample(name, 0);
    const spec: MeshBindSpec =
      "isObject3D" in entry && entry.isObject3D
        ? { target: entry }
        : (entry as MeshBindSpec);
    entries.push({ name, spec });
  }
  return (t: number) => {
    for (let i = 0; i < entries.length; i++) {
      const { name, spec } = entries[i]!;
      player.apply(name, t, spec.target, spec);
    }
  };
}

export function bindInstancedMesh(
  player: PhysicsPlayer,
  groupOrNames: string | readonly string[],
  mesh: THREE.InstancedMesh,
  opts?: InstancedBindOptions,
): (t: number) => void {
  let names: readonly string[];
  if (typeof groupOrNames === "string") {
    const groupList = player.groups[groupOrNames];
    if (!groupList || groupList.length === 0) {
      const validGroups = Object.keys(player.groups).join(", ");
      throw new Error(
        `Unknown or empty physics group "${groupOrNames}". Available groups: ${validGroups || "(none)"}`,
      );
    }
    names = groupList;
  } else {
    for (const n of groupOrNames) {
      player.sample(n, 0);
    }
    names = groupOrNames;
  }

  mesh.frustumCulled = false;
  const count = Math.min(names.length, mesh.count);
  const scales: Vec3Tuple[] = [];
  const baseScale = opts?.baseScale ?? [1, 1, 1];
  for (let i = 0; i < count; i++) {
    const bodyScale = player.track.bodies[names[i]!]?.scale;
    scales.push([
      (bodyScale ? bodyScale[0] : 1) * baseScale[0],
      (bodyScale ? bodyScale[1] : 1) * baseScale[1],
      (bodyScale ? bodyScale[2] : 1) * baseScale[2],
    ]);
  }

  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const mat = new THREE.Matrix4();
  const scratch: BodyPose = { pos: [0, 0, 0], quat: [0, 0, 0, 1], visible: true };
  const off = opts?.offset;
  const ox = off ? off[0] : 0;
  const oy = off ? off[1] : 0;
  const oz = off ? off[2] : 0;

  return (t: number) => {
    for (let i = 0; i < count; i++) {
      player.sample(names[i]!, t, scratch);
      if (!scratch.visible) {
        pos.set(0, 0, 0);
        quat.set(0, 0, 0, 1);
        scale.set(0, 0, 0);
      } else {
        pos.set(scratch.pos[0] + ox, scratch.pos[1] + oy, scratch.pos[2] + oz);
        quat.set(scratch.quat[0], scratch.quat[1], scratch.quat[2], scratch.quat[3]);
        const s = scales[i]!;
        scale.set(s[0], s[1], s[2]);
      }
      mat.compose(pos, quat, scale);
      mesh.setMatrixAt(i, mat);
    }
    for (let i = count; i < mesh.count; i++) {
      pos.set(0, 0, 0);
      quat.set(0, 0, 0, 1);
      scale.set(0, 0, 0);
      mat.compose(pos, quat, scale);
      mesh.setMatrixAt(i, mat);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
}

function snapshotsEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a === "object" &&
    a !== null &&
    typeof b === "object" &&
    b !== null &&
    "length" in a &&
    "length" in b
  ) {
    const arrA = a as ArrayLike<unknown>;
    const arrB = b as ArrayLike<unknown>;
    if (arrA.length !== arrB.length) return false;
    for (let i = 0; i < arrA.length; i++) {
      if (!Object.is(arrA[i], arrB[i])) return false;
    }
    return true;
  }
  return false;
}

export function verifyRewind<T>(
  draw: (t: number) => void,
  snapshot: () => T,
  times: readonly number[],
): void {
  if (times.length === 0) return;
  const forward: T[] = [];
  for (let i = 0; i < times.length; i++) {
    draw(times[i]!);
    forward.push(snapshot());
  }
  for (let i = times.length - 1; i >= 0; i--) {
    const t = times[i]!;
    draw(t);
    const backward = snapshot();
    if (!snapshotsEqual(forward[i]!, backward)) {
      throw new Error(`verifyRewind failed at t=${t}: picture changed after seeking`);
    }
  }
}
