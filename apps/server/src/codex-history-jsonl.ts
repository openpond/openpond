import { createReadStream } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { createInterface } from "node:readline";
import { parseJson, type CodexRecord } from "./codex-history-utils.js";

export async function readJsonlRecords(
  filePath: string,
  onRecord: (record: CodexRecord) => void,
): Promise<void> {
  const stream = createReadStream(filePath, { encoding: "utf8" });
  const reader = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of reader) {
    if (!line.trim()) continue;
    const record = parseJson(line);
    if (record) onRecord(record);
  }
}

export async function readCodexJsonlTail(file: FileHandle, maxBytes: number): Promise<string> {
  const { size } = await file.stat();
  const length = Math.min(maxBytes, size);
  const offset = size - length;
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, offset);
  const value = buffer.subarray(0, bytesRead).toString("utf8");
  if (offset === 0) return value;
  const firstNewline = value.indexOf("\n");
  return firstNewline === -1 ? value : value.slice(firstNewline + 1);
}
