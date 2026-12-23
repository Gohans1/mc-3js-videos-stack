export const DEFAULT_RETRY_DELAY_MS = 2000;

export const isTransientGpuError = (message) =>
  /CONTEXT_LOST|dropped this page's WebGL context|webglcontextlost|Chrome exited|Chrome could not start|Chrome GPU crash|GPU process exited|GPU process has crashed|useProgram:\s*program not valid|D3D11.*removed|DXGI_ERROR_DEVICE|OUT_OF_MEMORY|Out of memory|no frame from the page/i.test(
    String(message ?? ""),
  );

export async function runWithGpuRetries({
  maxRetries = 1,
  acquireLock,
  runAttempt,
  onRetry = () => {},
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  isStopped = () => false,
  minFreeVramMb = 0,
  getFreeVramMb = null,
  vramSettleTimeoutMs = 5000,
}) {
  let retryCount = 0;
  let lastTransientReason = null;
  const queuedAt = Date.now();
  let lock = null;
  try {
    while (true) {
      if (isStopped()) {
        return {
          transientError: lastTransientReason,
          fatal: true,
          retriesUsed: retryCount,
        };
      }
      const nextTurn = acquireLock({ queuedAt });
      lock?.release?.();
      lock = await nextTurn;
      if (isStopped()) {
        return {
          transientError: lastTransientReason,
          fatal: true,
          retriesUsed: retryCount,
        };
      }
      const result = await runAttempt(lock, retryCount, lastTransientReason);
      if (
        !result?.transientError ||
        result.fatal ||
        isStopped() ||
        retryCount >= maxRetries
      ) {
        return {
          ...result,
          retriesUsed: retryCount,
        };
      }
      lastTransientReason = result.transientError;
      retryCount++;
      onRetry({
        attempt: retryCount,
        maxRetries,
        reason: result.transientError,
      });
      if (retryDelayMs > 0) {
        await sleep(retryDelayMs);
      }
      if (!isStopped() && minFreeVramMb > 0 && typeof getFreeVramMb === "function") {
        const settleDeadline = Date.now() + vramSettleTimeoutMs;
        while (!isStopped() && Date.now() < settleDeadline) {
          const freeMb = await getFreeVramMb();
          if (freeMb === null || freeMb >= minFreeVramMb) break;
          await sleep(250);
        }
      }
      if (isStopped()) {
        return {
          ...result,
          retriesUsed: retryCount,
        };
      }
    }
  } finally {
    lock?.release?.();
  }
}
