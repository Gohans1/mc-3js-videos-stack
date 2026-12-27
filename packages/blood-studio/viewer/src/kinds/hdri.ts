
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import { disposeTree } from "../dispose";
import { type Opener, type ViewCommand, ViewerError } from "../session";
import { requireStage } from "./common";
import { download, range, still, unknownControl } from "./plain";

const BALLS = [
  { color: 0xffffff, metalness: 1, roughness: 0.02 },
  { color: 0x757575, metalness: 0, roughness: 0.75 },
  { color: 0xe4e4e4, metalness: 0, roughness: 0.45 },
];

export const open: Opener = async (context) => {
  const stage = requireStage(context);
  const data = await download(context, "model");
  context.progress("prepare", 0, 0);
  let parsed: ReturnType<HDRLoader["parse"]>;
  try {
    parsed = new HDRLoader().parse(data);
  } catch (error) {
    throw new ViewerError("This sky could not be read: the file may be damaged.", { cause: error });
  }
  const sky = new THREE.DataTexture(parsed.data, parsed.width, parsed.height, THREE.RGBAFormat, parsed.type);
  sky.mapping = THREE.EquirectangularReflectionMapping;
  sky.colorSpace = THREE.LinearSRGBColorSpace;
  sky.minFilter = sky.magFilter = THREE.LinearFilter;
  sky.flipY = true;
  sky.needsUpdate = true;

  const balls = new THREE.Group();
  const geometry = new THREE.SphereGeometry(0.45, 64, 48);
  BALLS.forEach((look, i) => {
    const ball = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial(look));
    ball.position.set((i - 1) * 1.1, 0.45, 0);
    balls.add(ball);
  });
  const box = new THREE.Box3(new THREE.Vector3(-1.55, 0, -0.45), new THREE.Vector3(1.55, 0.9, 0.45));
  const home = new THREE.Vector3(0, 0.05, 1).normalize();
  let rotation = 0;
  stage.content.add(balls);
  stage.setEnvironment(sky);
  stage.scene.environmentIntensity = 1;
  stage.setFloor(false);
  stage.setLights(false);
  stage.frameBox(box, home);
  stage.setView({});

  const facts = [{ key: "pixels", value: `${parsed.width} × ${parsed.height}` }];
  return {
    snapshot: () => ({
      ...still,
      angle: "",
      angles: [],
      controls: [
        range("rotation", "Rotation", rotation, 0, 360, 1),
        range("exposure", "Exposure", stage.renderer.toneMappingExposure, 0.1, 3, 0.05),
        range("blur", "Background blur", stage.scene.backgroundBlurriness, 0, 1, 0.01),
      ],
      facts,
    }),
    command(command: ViewCommand) {
      if (command.type === "reset") stage.frameBox(box, home);
      else if (command.type === "set") {
        const value = Number(command.value);
        if (command.id === "rotation") {
          rotation = value;
          stage.scene.environmentRotation.y = stage.scene.backgroundRotation.y = THREE.MathUtils.degToRad(value);
        } else if (command.id === "exposure") stage.renderer.toneMappingExposure = value;
        else if (command.id === "blur") stage.scene.backgroundBlurriness = value;
        else unknownControl(command.id);
      }
      stage.invalidate();
    },
    setTheme: () => {},
    setActive: (active) => active && stage.invalidate(),
    capture: () => stage.capture(),
    dispose() {
      stage.setEnvironment(null);
      disposeTree(balls);
      sky.dispose();
    },
  };
};
