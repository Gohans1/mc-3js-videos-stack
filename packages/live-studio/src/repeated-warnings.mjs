export const isWarnLine = (m) => /^(?:WARN\b|warning:|⚠|\[VRAM WARNING\])/i.test(String(m).trim());

const DRIVER_INFO = "THREE.WebGLProgram: Program Info Log:";

export function warningCollapser(print) {
  const said = new Map();
  return {
    say(m) {
      if (!isWarnLine(m)) return print(m);
      const key = m.includes(DRIVER_INFO) ? DRIVER_INFO : m;
      const count = said.get(key) ?? 0;
      said.set(key, count + 1);
      if (!count) print(m);
    },
    flush() {
      for (const [key, count] of said) {
        if (count < 2) continue;
        print(
          key === DRIVER_INFO
            ? `WARN ${count} shader driver info logs (those programs still linked), only the first printed above`
            : `WARN said ${count} times, printed once above: ${key.replace(/^WARN\s+/, "")}`,
        );
      }
      said.clear();
    },
  };
}
