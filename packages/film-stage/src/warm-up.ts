import { CommandTape } from "./command-tape.ts";
import type { FilmRenderer } from "./renderer.ts";

export type WarmUpProgress = (ready: number, total: number, seconds: number) => void;

interface PipelineData {
  pipeline?: object;
  error?: boolean;
}

interface Pipelines {
  updateForRender(object: object): void;
  getForRender(object: object, promises: Promise<unknown>[]): object;
  getForCompute(node: object, bindings: object[], promises?: Promise<unknown>[]): object;
}

interface Insides {
  _pipelines: Pipelines;
  backend: { get(owner: object): PipelineData };
}

export async function warmUp(
  renderer: FilmRenderer,
  draw: () => void,
  onProgress?: WarmUpProgress,
): Promise<number> {
  const { _pipelines: pipelines, backend } = renderer as unknown as Insides;
  const started = performance.now();
  const tape = new CommandTape(renderer.device);
  const pending: Promise<unknown>[] = [];
  const waiting = new Map<PipelineData, object>();
  const held = (pipeline: object) => {
    const data = backend.get(pipeline);
    if (!data.pipeline && !data.error) {
      data.pipeline = tape.standIn();
      waiting.set(data, data.pipeline);
    }
    return pipeline;
  };
  const compute = pipelines.getForCompute;
  pipelines.updateForRender = (object) => void held(pipelines.getForRender(object, pending));
  pipelines.getForCompute = (node, bindings) =>
    held(compute.call(pipelines, node, bindings, pending));
  try {
    tape.record(draw);
  } finally {
    delete (pipelines as Partial<Pipelines>).updateForRender;
    delete (pipelines as Partial<Pipelines>).getForCompute;
    let ready = 0;
    await renderer.hold("warmUp is still compiling: await it before the next draw", () =>
      Promise.all(
        pending.map(async (pipeline) => {
          await pipeline;
          onProgress?.(++ready, pending.length, (performance.now() - started) / 1000);
        }),
      ),
    );
    for (const [data, stand] of waiting) {
      if (data.pipeline === stand) data.pipeline = undefined;
      tape.settle(stand, data.pipeline);
    }
    tape.play();
  }
  await renderer.settled();
  return pending.length;
}
