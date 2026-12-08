import { positiveLocationValue, splitFileLocation, type FileLocationRange } from "./file-locations";

export type CodexFileCitation = { path: string; label: string; end: number; range?: FileLocationRange };

/** Parse only the file directive; quoted code is handled before this by Markdown. */
export function codexFileCitationAt(content: string, start: number): CodexFileCitation | null {
  const prefix = /^::?codex-file-citation\{/.exec(content.slice(start))?.[0];
  if (!prefix) return null;
  let index = start + prefix.length;
  const attributes: Record<string, string> = {};
  while (index < content.length) {
    const whitespace = /^\s*/.exec(content.slice(index))![0];
    index += whitespace.length;
    if (content[index] === "}") {
      const path = attributes.path;
      if (!path || /[\0\r\n]/.test(path) || /^[a-z][a-z\d+.-]*:\/\//i.test(path)) return null;
      const location = splitFileLocation(path);
      const line = positiveLocationValue(attributes.start_line ?? attributes.line);
      const endLine = positiveLocationValue(attributes.end_line);
      return { path: location.path, label: attributes.title || location.path.replaceAll("\\", "/").split("/").at(-1) || path, end: index + 1,
        range: line ? { line, endLine: endLine && endLine >= line ? endLine : undefined } : location.range };
    }
    const attribute = /^([a-zA-Z][\w-]*)\s*=\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\d+(?=[\s}]))/.exec(content.slice(index));
    if (!attribute) return null;
    try {
      attributes[attribute[1]!] = attribute[2]!.startsWith('"')
        ? JSON.parse(attribute[2]!) as string
        : attribute[2]!.startsWith("'") ? attribute[2]!.slice(1, -1).replace(/\\(['\\])/g, "$1") : attribute[2]!;
    } catch { return null; }
    index += attribute[0].length;
  }
  return null;
}
