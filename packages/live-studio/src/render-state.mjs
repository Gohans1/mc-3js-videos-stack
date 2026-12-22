export const checkWorkKey = (name, args = []) => JSON.stringify([name, args ?? []]);

export const buildPageConfig = (
  cfg,
  {
    encoder,
    renderedNow = new Set(),
    unchanged = [],
    finalPopsDone = false,
    draftLensDone = false,
    draftLensEnded = false,
    checksDone = new Set(),
    stillsDone = new Set(),
  } = {},
) => {
  const remainingChecks = (cfg.checks ?? []).filter(
    ([name, args]) => !checksDone.has(checkWorkKey(name, args)) && !checksDone.has(name),
  );
  const remainingStills = (cfg.stills ?? []).filter((s) => !stillsDone.has(s.name));
  const remainingFinalPops = Boolean(cfg.finalPops && !finalPopsDone);
  return {
    ...cfg,
    encoder,
    stills: remainingStills,
    checks: remainingChecks,
    finalPops: remainingFinalPops,
    draftLens: Boolean(cfg.draftLens && !draftLensDone),
    draftLensCut: Boolean(cfg.draftLens && draftLensDone && !draftLensEnded),
    ...(cfg.clip
      ? {
          clip: {
            ...cfg.clip,
            only: cfg.clip.only?.filter((i) => !renderedNow.has(i)) ?? null,
            unchanged: cfg.clip.only ? [] : unchanged,
          },
        }
      : {}),
  };
};

export const pendingWorkFlags = (nextCfg) => ({
  orderPending: (nextCfg.checks ?? []).some(([name]) => name === "order"),
  finalPopsPending: Boolean(nextCfg.finalPops),
});
