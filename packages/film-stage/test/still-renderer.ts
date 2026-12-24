import type { Vector2 } from "three/webgpu";

import type { FilmRenderer } from "../src/renderer";

export const stillRenderer = (width = 320, height = 180): FilmRenderer =>
  ({
    toneMappingExposure: 1,
    getDrawingBufferSize: (into: Vector2) => into.set(width, height),
  }) as unknown as FilmRenderer;
