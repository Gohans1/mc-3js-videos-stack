import { config, done, log } from "live-studio/lab";
import * as THREE from "three";

import { DEG, FPS, loadBody, loadClip, SIDES, type Side } from "./stage";

const LIMBS: [what: string, from: string, to: string][] = [
  ["upper arm", "Arm", "ForeArm"],
  ["forearm", "ForeArm", "Hand"],
  ["thigh", "UpLeg", "Leg"],
  ["shin", "Leg", "Foot"],
];
const TURNS: [what: string, bone: string][] = [
  ["hips", "Hips"],
  ["chest", "Spine2"],
  ["head facing", "Head"],
  ...SIDES.flatMap((side) =>
    LIMBS.map(([what, from]): [string, string] => [`${what} ${side}`, `${side}${from}`]),
  ),
];
const SPINE = ["Hips", "Spine", "Spine1", "Spine2", "Neck"];
const TRUNK_RADIUS = 0.11;
const LEG_RADIUS = 0.05;
const PLANTED = 0.03;

const { lab = {} } = (await config()) as { lab?: Record<string, string> };
const lib = lab.lib ?? "mixamo";
if (!lab.clips) throw new Error("name the clips: --lab lib=ual1 --lab clips=Walk_Loop,Idle_Loop");
const body = await loadBody(lab.who);
const restNeck = body.turn("Spine2").invert().multiply(body.turn("Head"));

const segment = (from: string, to: string) => new THREE.Line3(body.at(from), body.at(to));
const distanceTo = (line: THREE.Line3, p: THREE.Vector3) =>
  line.closestPointToPoint(p, true, new THREE.Vector3()).distanceTo(p);
const between = (a: THREE.Line3, b: THREE.Line3) => {
  let near = Infinity;
  for (let i = 0; i <= 10; i++)
    near = Math.min(near, distanceTo(b, a.at(i / 10, new THREE.Vector3())));
  return near;
};

async function sweep(name: string) {
  const clip = await loadClip(body, `${lib}/${name}`);
  const { source } = clip.library;
  const nameInSource = new Map(Object.entries(clip.bones).map(([own, his]) => [his, own]));
  const bone = (his: string) => source.getObjectByName(nameInSource.get(`mixamorig${his}`) ?? "");
  const theirs = (his: string) => {
    const node = bone(his);
    if (!node) throw new Error(`the source of ${name} has no bone for ${his}`);
    return node;
  };
  const at = (his: string) => source.worldToLocal(theirs(his).getWorldPosition(new THREE.Vector3()));
  const quat = (his: string) =>
    theirs(his)
      .getWorldQuaternion(new THREE.Quaternion())
      .premultiply(source.getWorldQuaternion(new THREE.Quaternion()).invert());
  const legOf = (point: (his: string) => THREE.Vector3) =>
    point("LeftUpLeg").distanceTo(point("LeftLeg")) + point("LeftLeg").distanceTo(point("LeftFoot"));

  source.updateMatrixWorld(true);
  const scale = legOf(body.at) / legOf(at);
  const restAngle = new Map(TURNS.map(([, his]) => [his, quat(his).invert()]));
  const feet = SIDES.flatMap((side) => [`${side}Foot`, `${side}ToeBase`]).filter(bone);
  const lowest = () => Math.min(...feet.map((his) => at(his).y)) * scale;
  const restFeet = lowest();
  const original = new THREE.AnimationMixer(source);
  original.clipAction(clip.clip).setLoop(THREE.LoopOnce, 1).play().clampWhenFinished = true;

  const worst: Record<string, [value: number, second: number]> = {};
  const slide: Record<Side, number> = { Left: 0, Right: 0 };
  const moved = new Map<string, [mine: THREE.Vector3, theirs: THREE.Vector3]>();
  const turned = new Map<string, [mine: THREE.Quaternion, theirs: THREE.Quaternion]>();
  const soles = new Map<Side, THREE.Vector3>();
  try {
    for (let i = 0; i < clip.frames; i++) {
      const second = Math.min(clip.duration, i / FPS);
      clip.show(i);
      original.setTime(second);
      source.updateMatrixWorld(true);
      const keep = (what: string, value: number) => {
        const seen = Number.isFinite(value) ? value : 0;
        if (seen !== value) worst["not a number"] ??= [1, second];
        if (!(worst[what] && worst[what][0] >= seen)) worst[what] = [seen, second];
      };

      for (const side of SIDES)
        for (const [what, from, to] of LIMBS) {
          const mine = body.at(side + to).sub(body.at(side + from));
          keep(`direction error ${what} ${side}`, mine.angleTo(at(side + to).sub(at(side + from))) * DEG);
        }
      for (const [what, his] of TURNS) {
        const [mine, own] = [body.quat(his), quat(his)];
        if (his === "Head" || his === "Spine2")
          keep(
            `direction error ${what}`,
            body.turn(his).angleTo(own.clone().multiply(restAngle.get(his)!)) * DEG,
          );
        const before = turned.get(his);
        if (before) keep(`spin ${what}`, (mine.angleTo(before[0]) - own.angleTo(before[1])) * DEG);
        turned.set(his, [mine, own]);
      }
      for (const his of ["Hips", "Head", ...SIDES.flatMap((s) => [`${s}Hand`, `${s}Foot`])]) {
        const [mine, own] = [body.at(his), at(his)];
        const before = moved.get(his);
        if (before)
          keep(`jump ${his}`, (mine.distanceTo(before[0]) - scale * own.distanceTo(before[1])) * 100);
        moved.set(his, [mine, own]);
      }

      const raised = lowest() - restFeet;
      const base = body.low("all");
      const ground = Math.min(0, raised);
      keep("float", (base - Math.max(0, raised)) * 100);
      keep("sink", (ground - base) * 100);
      keep(
        "arm below the floor",
        (ground - Math.min(body.low("LeftHand"), body.low("RightHand"))) * 100,
      );
      keep("head below the floor", (ground - body.low("head")) * 100);
      const neck = body.turn("Spine2").invert().multiply(body.turn("Head"));
      keep("neck turn", neck.angleTo(restNeck) * DEG);

      const spine = SPINE.slice(1).map((his, k) => segment(SPINE[k]!, his));
      const inTrunk = (p: THREE.Vector3) =>
        (TRUNK_RADIUS - Math.min(...spine.map((line) => distanceTo(line, p)))) * 100;
      for (const side of SIDES) {
        keep(`inside hand ${side}`, inTrunk(body.palm(side)));
        keep(`inside elbow ${side}`, inTrunk(body.at(`${side}ForeArm`)));
        const sole = body.at(`${side}ToeBase`);
        const before = soles.get(side);
        if (before && Math.max(before.y, sole.y) < PLANTED)
          slide[side] += Math.hypot(sole.x - before.x, sole.z - before.z) * 100;
        soles.set(side, sole);
      }
      const shins = SIDES.map((side) => segment(`${side}Leg`, `${side}Foot`));
      keep("inside other leg", (2 * LEG_RADIUS - between(shins[0]!, shins[1]!)) * 100);
    }
  } finally {
    original.stopAllAction();
    original.uncacheRoot(source);
    clip.leave();
  }
  for (const side of SIDES) worst[`planted slide ${side}`] = [slide[side], 0];
  return Object.fromEntries(
    Object.entries(worst).map(([what, [value, second]]) => [
      what,
      [+value.toFixed(2), +second.toFixed(2)],
    ]),
  );
}

for (const clip of lab.clips.split(",")) {
  const row = await sweep(clip).then(
    (s) => ({ clip, s }),
    (e: unknown) => ({ clip, error: e instanceof Error ? e.message : String(e) }),
  );
  await log(`ROW ${JSON.stringify(row)}`);
}
await done();
