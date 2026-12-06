import * as THREE from "three";

interface HandModel {
  model: THREE.Object3D;
  arm?: boolean;
  swing?: number;
  lowered?: number;
  consume?: { elapsed: number; duration: number };
}

type Hands = Partial<Record<"right" | "left", HandModel>>;
const RAD = Math.PI / 180;
const clamp = (value = 0) => THREE.MathUtils.clamp(value, 0, 1);

export function createFirstPersonHands({ fov = 70 }: { fov?: number } = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.05, 16);
  const left = new THREE.Group();
  const right = new THREE.Group();
  left.matrixAutoUpdate = right.matrixAutoUpdate = false;
  left.visible = right.visible = false;
  scene.add(left, right);
  const step = new THREE.Matrix4();

  const pose = (group: THREE.Group, state: HandModel | undefined, side: number) => {
    group.visible = state !== undefined;
    if (!state) return;
    if (group.children[0] !== state.model) group.clear().add(state.model);

    const matrix = group.matrix.identity();
    const move = (x: number, y: number, z: number) =>
      matrix.multiply(step.makeTranslation(x, y, z));
    const yaw = (deg: number) => matrix.multiply(step.makeRotationY(deg * RAD));
    const pitch = (deg: number) => matrix.multiply(step.makeRotationX(deg * RAD));
    const roll = (deg: number) => matrix.multiply(step.makeRotationZ(deg * RAD));
    const s = clamp(state.swing);
    const lowered = clamp(state.lowered);
    const sweep = Math.sin(Math.PI * Math.sqrt(s));
    const bob = Math.sin(2 * Math.PI * Math.sqrt(s));
    const forward = Math.sin(Math.PI * s);
    const twist = Math.sin(Math.PI * s * s);

    if (state.arm) {
      move(side * (0.64 - 0.3 * sweep), -0.6 * (1 + lowered) + 0.4 * bob, -0.72 - 0.4 * forward);
      yaw(side * (45 + 70 * sweep));
      roll(side * -20 * twist);
      move(-side, 3.6, 3.5);
      roll(side * 120);
      pitch(200);
      yaw(side * -135);
      move(side * 5.6, 0, 0);
    } else if (state.consume && state.consume.duration > 0) {
      const { elapsed, duration } = state.consume;
      const remaining = 1 - clamp(elapsed / duration);
      if (remaining < 0.8)
        move(0, Math.abs(Math.cos((remaining * duration * 20 * Math.PI) / 4) * 0.1), 0);
      const eat = 1 - remaining ** 27;
      move(side * 0.6 * eat, -0.5 * eat, 0);
      yaw(side * 90 * eat);
      pitch(10 * eat);
      roll(side * 30 * eat);
      move(side * 0.56, -0.52 - 0.6 * lowered, -0.72);
    } else {
      move(side * (0.56 - 0.4 * sweep), -0.52 - 0.6 * lowered + 0.2 * bob, -0.72 - 0.2 * forward);
      yaw(side * (45 - 20 * twist));
      roll(side * -20 * sweep);
      pitch(-80 * sweep);
      yaw(side * -45);
    }
    group.matrixWorldNeedsUpdate = true;
  };

  return {
    scene,
    camera,
    right,
    left,
    update(hands: Hands) {
      pose(right, hands.right, 1);
      pose(left, hands.left, -1);
    },
    render(renderer: THREE.WebGLRenderer, aspect: number) {
      if (!right.visible && !left.visible) return;
      if (camera.aspect !== aspect) {
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
      }
      const autoClear = renderer.autoClear;
      try {
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(scene, camera);
      } finally {
        renderer.autoClear = autoClear;
      }
    },
  };
}
