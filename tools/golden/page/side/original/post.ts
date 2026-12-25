import type { createPostPipeline } from "film-stage/post";

type Pipeline = ReturnType<typeof createPostPipeline>;

/** Shows the pipeline's picture as numbers in colour in place of the film. */
export const showDebug = (pipeline: Pipeline, mode: Parameters<Pipeline["setDebugMode"]>[0]): void => pipeline.setDebugMode(mode);
