interface ImportMeta {
  readonly main: boolean;
  readonly dir: string;
}
declare const Bun: {
  which(command: string): string | null;
  resolveSync(specifier: string, from: string): string;
  readonly stdin: { text(): Promise<string> };
  Transpiler: new (options: { loader: "ts" | "tsx" | "js" | "jsx" }) => { scanImports(code: string): { path: string }[] };
  file(path: string): Blob & { exists(): Promise<boolean> };
  write(path: string, data: string): Promise<number>;
  build(options: { entrypoints: string[]; target: "browser" | "bun"; format: "esm" }): Promise<{ success: boolean; logs: Error[]; outputs: Blob[] }>;
  serve(options: { port: number; maxRequestBodySize?: number; fetch(request: Request): Response | Promise<Response> }): { port: number; stop(force?: boolean): void };
  spawn(command: string[], options: { stdout: "ignore"; stderr: "ignore" }): { kill(): void };
};
