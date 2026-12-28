interface ImportMeta {
  readonly main: boolean;
}
declare const Bun: {
  which(command: string): string | null;
  resolveSync(specifier: string, from: string): string;
  readonly stdin: { text(): Promise<string> };
  Transpiler: new (options: { loader: "ts" | "tsx" | "js" | "jsx" }) => { scanImports(code: string): { path: string }[] };
};
