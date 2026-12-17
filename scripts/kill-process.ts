type KillProcessMod = {
  attachChildToKillOnExit: (pid: number) => boolean;
  killProcessTree: (pid: number, fallbackKill: () => void) => void;
};

let modPromise: Promise<KillProcessMod> | undefined;

export function loadKillProcess(): Promise<KillProcessMod> {
  return (modPromise ??= import(
    new URL("../packages/live-studio/src/kill-process.mjs", import.meta.url).href
  ) as Promise<KillProcessMod>);
}

export function killChildTree(
  killProcessTree: KillProcessMod["killProcessTree"],
  child: { pid?: number; kill: (signal?: NodeJS.Signals) => boolean },
): void {
  const fallback = () => {
    try {
      child.kill("SIGKILL");
    } catch {}
  };
  if (child.pid) killProcessTree(child.pid, fallback);
  else fallback();
}
