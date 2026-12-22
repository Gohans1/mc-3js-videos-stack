export function withFileLockSync<T>(targetPath: string, fn: () => T): T;
export function atomicWriteSync(filePath: string, content: string): void;
