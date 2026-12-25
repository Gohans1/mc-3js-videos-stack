import type { createPostPipeline } from "film-stage/post";

type Pipeline = ReturnType<typeof createPostPipeline>;

/** Shows the pipeline's picture as numbers in colour in place of the film. The types here still see the original. */
export function showDebug(pipeline: Pipeline, mode: Parameters<Pipeline["setDebugMode"]>[0]): void {
  if (!("debugMode" in pipeline)) throw new Error("film-stage/post createPostPipeline in this checkout has no debugMode");
  Object.assign(pipeline, { debugMode: mode });
}
