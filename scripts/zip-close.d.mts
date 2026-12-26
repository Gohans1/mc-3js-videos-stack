export interface CloseableZipFile {
  isOpen: boolean;
  close(): void;
  once(event: "close" | "error", cb: (...args: unknown[]) => void): void;
  off(event: "close" | "error", cb: (...args: unknown[]) => void): void;
}

export function trackZipClose(zipFile: CloseableZipFile): void;
export function awaitZipClose(zipFile: CloseableZipFile, timeoutMs?: number): Promise<void>;
