import { setFurPixelScale } from "real-actor/fur";
import { Vector2, type WebGLRenderer } from "three";

import type { Stage } from "../stage";

export function matchFurToPixels(stage: Stage): () => void {
  const size = new Vector2();
  const before = stage.scene.onBeforeRender;
  stage.scene.onBeforeRender = (renderer) => {
    const target = renderer.getRenderTarget();
    setFurPixelScale(target ? target.height : (renderer as WebGLRenderer).getDrawingBufferSize(size).y);
  };
  return () => {
    stage.scene.onBeforeRender = before;
  };
}
