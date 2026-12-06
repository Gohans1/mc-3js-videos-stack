export const NOTE_OPERATION_HEADER = "Idempotency-Key";

export const identifyNoteOperation = <const T extends object>(
  change: T & { operationId?: string },
) => ({
  ...change,
  operationId:
    change.operationId ??
    Array.from(crypto.getRandomValues(new Uint32Array(4)), (word) =>
      word.toString(16).padStart(8, "0"),
    ).join(""),
});

export const parseNoteOperationId = (header?: string) => header?.match(/^"([\da-f]{32})"$/i)?.[1];
