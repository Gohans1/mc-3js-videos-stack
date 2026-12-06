export const stripFileBom = (text: string) => text.replace(/^\uFEFF/, "");
export const parseFileJson = (text: string) => JSON.parse(stripFileBom(text));
