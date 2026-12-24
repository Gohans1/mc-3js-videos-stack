export function killProcessTree(pid: number, fallbackKill: () => void): void;
export function attachChildToKillOnExit(pid: number): boolean;
