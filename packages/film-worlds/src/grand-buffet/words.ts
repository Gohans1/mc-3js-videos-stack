let replaced: Record<string, string> = {};
const drawn = new Set<string>();
export const setWords = (words: Record<string, string> = {}) => {
  replaced = words;
  drawn.clear();
};
export const say = (text: string) => {
  drawn.add(text);
  return replaced[text] ?? text;
};
export const drawnWords = () => [...drawn];
