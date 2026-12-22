export const filmConsole = (budget = 20_000, lineChars = 2000) => {
  const printed = new Set();
  let used = 0;
  let dropped = 0;
  return {
    line(m) {
      const line =
        m.length > lineChars ? `${m.slice(0, lineChars)}... (${m.length} characters)` : m;
      if (printed.has(line)) return "";
      if (dropped || used + line.length > budget) {
        dropped++;
        return "";
      }
      printed.add(line);
      used += line.length;
      return line;
    },
    note: () =>
      dropped
        ? `${dropped} more console.log lines from the film were dropped (${budget} characters printed at most)`
        : "",
  };
};
