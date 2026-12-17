import * as THREE from "three";

import { floatValveAt } from "../src/float-valve-motion";
import { floor, type LabSize, makeStage } from "./stage";

export async function instrument(size: LabSize) {
  const stage = makeStage(size, "#a5c9ec");
  let texture: THREE.CanvasTexture | null = null;
  try {
    const { scene, camera, renderer } = stage;
    floor(scene, "#607850");
    const caseMaterial = new THREE.MeshStandardMaterial({ color: "#456170", roughness: 0.46 });
    const meter = new THREE.Group();
    meter.position.set(0, 1.2, 0);
    meter.add(new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.96, 0.2), caseMaterial));
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.75, 0.24), caseMaterial);
    stand.position.y = 0.375;
    scene.add(meter, stand);

    const pixels = document.createElement("canvas");
    pixels.width = 512;
    pixels.height = 288;
    const ink = pixels.getContext("2d");
    if (!ink) throw new Error("The instrument needs a Canvas 2D context");
    texture = new THREE.CanvasTexture(pixels);
    texture.colorSpace = THREE.SRGBColorSpace;
    const display = new THREE.Mesh(
      new THREE.PlaneGeometry(1.4, 0.7875),
      new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }),
    );
    display.position.z = 0.102;
    meter.add(display);

    const post = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 1.9, 0.22),
      new THREE.MeshStandardMaterial({ color: "#a97b4c" }),
    );
    post.position.set(-0.26, 0.95, 0.92);
    scene.add(post);
    const bar = { x: 32, y: 184, width: 448, height: 18 };
    const probePoint = new THREE.Vector3();
    const pixel = new Uint8Array(4);
    const gl = renderer.getContext();

    function renderedBarRed() {
      const u = (bar.x + bar.width * 0.6) / pixels.width;
      const v = (bar.y + bar.height / 2) / pixels.height;
      const { width, height } = display.geometry.parameters;
      probePoint.set((u - 0.5) * width, (0.5 - v) * height, 0);
      display.localToWorld(probePoint).project(camera);
      const x = Math.floor((probePoint.x * 0.5 + 0.5) * gl.drawingBufferWidth);
      const y = Math.floor((probePoint.y * 0.5 + 0.5) * gl.drawingBufferHeight);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return pixel[0];
    }

    const activeTexture = texture;
    const draw = (t: number, occluded = false) => {
      const { level, flow } = floatValveAt(t);
      const accent = flow ? "#82e1e8" : "#ffc75f";
      ink.fillStyle = "#0b252f";
      ink.fillRect(0, 0, pixels.width, pixels.height);
      ink.fillStyle = "#d8f7f5";
      ink.font = "700 30px system-ui";
      ink.fillText("WATER LEVEL", 32, 57);
      ink.font = "700 85px system-ui";
      ink.fillText(`${Math.round(level * 100)} cm`, 32, 151);
      ink.fillStyle = "#28515e";
      ink.fillRect(bar.x, bar.y, bar.width, bar.height);
      ink.fillStyle = accent;
      ink.fillRect(bar.x, bar.y, (bar.width * level) / 1.65, bar.height);
      ink.font = "700 28px system-ui";
      ink.fillText(flow ? "FILLING" : "VALVE CLOSED", 32, 251);
      activeTexture.needsUpdate = true;

      meter.rotation.y = THREE.MathUtils.lerp(-0.22, 0.18, THREE.MathUtils.clamp((t - 3) / 8, 0, 1));
      camera.position.set(0.62 - 0.08 * (t - 3), 1.9, 4.45);
      camera.lookAt(0, 1.13, 0);
      post.visible = occluded;
      stage.picture();
    };

    draw(4.8);
    const initial = pixels.toDataURL();
    const initialRed = renderedBarRed();
    await stage.still("instrument-filling.png");
    draw(8.4);
    await stage.still("instrument-rising.png");
    draw(8.4, true);
    await stage.still("instrument-occluded.png");
    draw(11.2);
    if (renderedBarRed() < initialRed + 40) throw new Error("The rendered level bar did not update");
    await stage.still("instrument-closed.png");
    draw(4.8);
    if (pixels.toDataURL() !== initial) throw new Error("The instrument changed after seeking");
  } finally {
    texture?.dispose();
    stage.dispose();
  }
}
