import { createHighlight } from "film-stage/highlight";
import { makeTitles } from "film-stage/titles";
import * as THREE from "three";

import track from "./physics-track.json";
import { floor, type LabSize, makeStage } from "./stage";

export async function physics(size: LabSize) {
  const stage = makeStage(size);
  let cue: ReturnType<typeof createHighlight> | null = null;
  let titles: ReturnType<typeof makeTitles> | null = null;
  try {
    const { scene, camera, renderer } = stage;
    floor(scene, "#426470");
    camera.position.set(1.9, 2.45, 5.5);
    camera.lookAt(0.36, 0.85, 0);
    const cube = new THREE.Mesh(
      new THREE.BoxGeometry(0.58, 0.58, 0.58),
      new THREE.MeshStandardMaterial({ color: "#ffad41", roughness: 0.32 }),
    );
    cue = createHighlight(cube);
    scene.add(cube);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const contact = track.contact / track.hz;
    const span = [{ start: contact, end: contact + 0.18, rampOut: 0.12 }];
    const labels = [
      { kind: "text", text: "BAKED RIGID BODY", x: 0.5, y: 0.1, from: 0, to: 3, size: 54 },
      {
        kind: "text",
        text: `FLOOR CONTACT  ${contact.toFixed(3)} s`,
        x: 0.5,
        y: 0.79,
        from: contact,
        to: 3,
        size: 37,
      },
    ];
    titles = makeTitles(renderer, size.W, size.H, { items: labels });
    await titles.ready;
    const activeCue = cue;
    const activeTitles = titles;
    function draw(t: number) {
      const frame = Math.min(track.frames.length - 1, Math.max(0, t * track.hz));
      const i = Math.floor(frame);
      const a = track.frames[i]!;
      const b = track.frames[Math.min(i + 1, track.frames.length - 1)]!;
      cube.position.set(a[0]!, a[1]!, a[2]!).lerp(p.set(b[0]!, b[1]!, b[2]!), frame - i);
      cube.quaternion
        .set(a[3]!, a[4]!, a[5]!, a[6]!)
        .slerp(q.set(b[3]!, b[4]!, b[5]!, b[6]!), frame - i);
      activeCue.apply(t, span);
      stage.picture();
      activeTitles(labels, t, camera, undefined, undefined);
    }
    const canvas = renderer.domElement;
    draw(0.16);
    const before = canvas.toDataURL();
    for (const [name, t] of [
      ["fall", 0.16],
      ["contact", contact + 0.03],
      ["rest", 2.25],
    ] as const) {
      draw(t);
      await stage.still(`physics-${name}.png`);
    }
    draw(0.16);
    if (before !== canvas.toDataURL()) throw new Error("Physics picture changed after seeking");
  } finally {
    titles?.disposeTitles();
    cue?.dispose();
    stage.dispose();
  }
}
