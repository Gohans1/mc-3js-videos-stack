
import * as THREE from "three";

import { disposeTexture, disposeTree } from "../dispose";
import { type Opener, type ViewCommand, ViewerError } from "../session";
import { angleDirection } from "../stage";
import { angleChoices, applyAngle, requireStage } from "./common";
import { download, range, still, unknownControl } from "./plain";

const SHAPES: Record<string, { label: string; build(): THREE.BufferGeometry }> = {
  sphere: { label: "Sphere", build: () => new THREE.SphereGeometry(0.5, 96, 64) },
  cube: { label: "Cube", build: () => new THREE.BoxGeometry(0.8, 0.8, 0.8) },
  flat: { label: "Flat", build: () => new THREE.PlaneGeometry(1, 1) },
};

export const open: Opener = async (context) => {
  const stage = requireStage(context);
  const data = await download(context, "file");
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(new Blob([data]), { imageOrientation: "flipY" });
  } catch (error) {
    throw new ViewerError("This picture could not be read: the file may be damaged.", { cause: error });
  }
  if (context.signal.aborted) {
    image.close();
    context.signal.throwIfAborted();
  }
  const map = new THREE.Texture(image);
  map.flipY = false;
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  map.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.7, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(SHAPES.sphere!.build(), material);
  mesh.position.y = 0.5;
  mesh.castShadow = mesh.receiveShadow = true;

  const box = new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
  let shape = "sphere";
  let angle = "front";
  stage.content.add(mesh);
  stage.frameBox(box, angleDirection(angle));
  stage.setView({});
  const facts = [
    { key: "pixels", value: `${image.width} × ${image.height}` },
    { key: "maps", value: "colour only" },
  ];

  return {
    snapshot: () => ({
      ...still,
      angle,
      angles: angleChoices(),
      controls: [
        {
          type: "choice",
          id: "shape",
          label: "Shape",
          value: shape,
          options: Object.entries(SHAPES).map(([id, s]) => ({ id, label: s.label })),
        },
        range("repeat", "Repeat", map.repeat.x, 1, 6, 1),
        range("roughness", "Roughness", material.roughness, 0, 1, 0.05),
      ],
      facts,
    }),
    command(command: ViewCommand) {
      const applied = applyAngle(command, stage, box);
      if (applied) angle = applied;
      else if (command.type === "reset") stage.frameBox(box, angleDirection(angle));
      else if (command.type === "set") {
        const next = SHAPES[String(command.value)];
        if (command.id === "shape" && next) {
          shape = String(command.value);
          mesh.geometry.dispose();
          mesh.geometry = next.build();
        } else if (command.id === "repeat") map.repeat.setScalar(Number(command.value));
        else if (command.id === "roughness") material.roughness = Number(command.value);
        else unknownControl(command.id);
        stage.invalidateShadow();
      }
      stage.invalidate();
    },
    setTheme: () => {},
    setActive: (active) => active && stage.invalidate(),
    capture: () => stage.capture(),
    dispose() {
      disposeTree(mesh);
      disposeTexture(map);
    },
  };
};
