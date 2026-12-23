let replaced: Record<string, string> = {};
export const setWords = (words: Record<string, string> = {}) => {
  replaced = words;
};
export const say = (text: string) => replaced[text] ?? text;
