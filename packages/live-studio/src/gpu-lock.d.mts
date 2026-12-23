export declare const defaultGpuLockPath: () => string;
export declare const isPidAlive: (pid: number) => boolean;
export declare const queryFreeVramMb: () => Promise<number | null>;
