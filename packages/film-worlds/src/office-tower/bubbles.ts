import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

import { asWritten, type Say } from "./kit";
import { type Avatars, paintThought } from "./screens";
import { DREAM, MAIL_BEATS } from "./story-plan";

interface Bubble {
  from: number;
  to: number;
  mesh: THREE.Mesh;
  over: THREE.Object3D;
  lift: readonly [number, number];
}

const BUBBLE_WHITE = 1.5;

const pop = (u: number) => (u >= 1 ? 1 : 1 + 2.4 * (u - 1) ** 3 + 1.4 * (u - 1) ** 2);

export function buildBubbles(people: Record<"atDesk" | "dreamer", THREE.Object3D>, faces: Avatars, say: Say = asWritten) {
  const group = new THREE.Group();
  group.name = "Bubbles";
  const card = (w: number, h: number, paint: Parameters<typeof createCanvasTexture>[2]) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(BUBBLE_WHITE), map: createCanvasTexture(w, h, paint, { pxPerM: 2200 }), transparent: true, alphaTest: 0.4, depthFunc: THREE.AlwaysDepth }),
    );
    mesh.renderOrder = 20;
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  };
  const head = (p: THREE.Object3D) => p.getObjectByName("mixamorigHead")!;
  const bubbles: Bubble[] = [
    { from: MAIL_BEATS.rejected[0], to: MAIL_BEATS.rejected[1], over: head(people.atDesk), lift: [0.0, 0.25], mesh: card(0.62, 0.62, paintThought("REJECTED", faces, say)) },
    { from: DREAM.bubble[0], to: DREAM.bubble[1], over: head(people.dreamer), lift: [-0.14, 0.2], mesh: card(0.24, 0.24, paintThought("HIRED", faces, say)) },
  ];

  bubbles[0]!.mesh.userData.part = "thought-bubble-rejected";
  bubbles[1]!.mesh.userData.part = "thought-bubble-hired";

  const at = new THREE.Vector3();
  const right = new THREE.Vector3();
  const face = (camera: THREE.Camera, t: number) => {
    for (const b of bubbles) {
      const grow = pop(THREE.MathUtils.clamp((t - b.from) / 0.22, 0, 1));
      const size = grow * (1 - THREE.MathUtils.smoothstep(t, b.to - 0.12, b.to));
      b.mesh.visible = t >= b.from && t < b.to && size > 0.02;
      if (!b.mesh.visible) continue;
      b.over.getWorldPosition(at);
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      b.mesh.position.copy(at).addScaledVector(right, b.lift[0]);
      b.mesh.position.y += b.lift[1];
      b.mesh.quaternion.copy(camera.quaternion);
      b.mesh.scale.setScalar(size);
      b.mesh.updateMatrixWorld(true);
    }
  };
  return { group, face };
}
