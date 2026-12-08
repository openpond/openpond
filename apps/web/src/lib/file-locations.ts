export type FileLocationRange = {
  line: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
};

export type OpenFileOptions = {
  source?: boolean;
  sandboxId?: string | null;
  local?: boolean;
  range?: FileLocationRange;
};

export function positiveLocationValue(value: string | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value)) return;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

export function splitFileLocation(target: string): { path: string; range?: FileLocationRange } {
  const match = /(?::(\d+)(?::(\d+))?|#L(\d+)(?:-L?(\d+))?)$/.exec(target);
  if (!match) return { path: target };
  const line = positiveLocationValue(match[1] ?? match[3]);
  const endLine = positiveLocationValue(match[4]);
  return {
    path: target.slice(0, match.index),
    range: line ? { line, column: positiveLocationValue(match[2]), endLine: endLine && endLine >= line ? endLine : undefined } : undefined,
  };
}
