import { zValidator } from "@hono/zod-validator";

import { JevRunError } from "../../clip-catalog/jev.ts";
import {
  isSafeJevRunId,
  JevEstimateInputSchema,
  JevPinInputSchema,
  JevRunInputSchema,
  openSoundJevSearch,
} from "./sound-jev-search.mjs";

const formatIssue = (error) => {
  const first = error?.issues?.[0];
  const path = first?.path?.join(".") || "input";
  return `${path}: ${first?.message ?? "Invalid input"}`;
};

const jsonSchema = (schema) =>
  zValidator("json", schema, (result, c) => {
    if (!result.success) return c.json({ error: formatIssue(result.error) }, 400);
  });

export const mountSoundJev = (
  app,
  {
    film,
    soundKit,
    favorites,
    send,
    fresh,
    safeErr,
    soundJev = openSoundJevSearch({ soundKit }),
  },
) => {
  const buildContext = () => ({
    library: film?.sound?.library?.() ?? [],
    narrationName: film?.sound?.read?.()?.data?.narration ?? null,
    soundKitState: soundKit?.shown?.() ?? null,
    favoriteIds: favorites?.shown?.()?.sounds ?? [],
  });

  app.get("/api/sound-jev/history", (c) => fresh(c, soundJev.getHistory()));

  app.post("/api/sound-jev/estimate", jsonSchema(JevEstimateInputSchema), (c) => {
    try {
      return fresh(c, soundJev.estimate(c.req.valid("json"), buildContext()));
    } catch (e) {
      return c.json({ error: safeErr(e, "Could not estimate JEV search") }, 400);
    }
  });

  app.post("/api/sound-jev/run", jsonSchema(JevRunInputSchema), async (c) => {
    try {
      const result = await soundJev.run(c.req.valid("json"), buildContext());
      if (!result.fromCache) send?.("sound-jev");
      return fresh(c, result);
    } catch (e) {
      if (e instanceof JevRunError) {
        const status = e.outcome === "not-started" ? 400 : 502;
        return c.json({ error: safeErr(e, "JEV search could not complete") }, status);
      }
      return c.json({ error: safeErr(e, "JEV search failed") }, 502);
    }
  });

  app.patch("/api/sound-jev/history/:id", jsonSchema(JevPinInputSchema), (c) => {
    const id = c.req.param("id");
    if (!isSafeJevRunId(id)) return c.json({ error: "Invalid JEV run id" }, 400);
    const { pinned } = c.req.valid("json");
    const updated = soundJev.setPinned(id, pinned);
    if (!updated) return c.json({ error: "JEV search run not found" }, 404);
    send?.("sound-jev");
    return fresh(c, updated);
  });

  app.delete("/api/sound-jev/history/:id", (c) => {
    const id = c.req.param("id");
    if (!isSafeJevRunId(id)) return c.json({ error: "Invalid JEV run id" }, 400);
    const removed = soundJev.deleteRun(id);
    if (!removed) return c.json({ error: "JEV search run not found" }, 404);
    send?.("sound-jev");
    return fresh(c, removed);
  });
};
