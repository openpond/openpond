import type { IBuffer, IBufferCell, IBufferLine, IBufferRange } from "@xterm/xterm";

const MAX_TRACE_ROWS = 512;
const MAX_TRACE_TEXT_LENGTH = 8192;

// Relative paths can change meaning after os.chdir, and synthetic frames have no file owner.
function localTraceFrame(text: string, root: string) {
  const match = /File "([^"]+)", line ([1-9][0-9]*)/.exec(text);
  if (!match) return;
  const windowsPath = /^[A-Za-z]:[\\/]|^\\\\/.test(root);
  const rootPath = windowsPath ? root.replaceAll("\\", "/") : root;
  if (!windowsPath && !rootPath.startsWith("/")) return;
  const prefix = rootPath.replace(/\/+$/, "") + "/";
  const absolute = windowsPath ? match[1]!.replaceAll("\\", "/") : match[1]!;
  if (!absolute.startsWith(prefix) || absolute.includes("\\")) return;
  const path = absolute.slice(prefix.length);
  if (path.split("/").some((part) => !part || part === "." || part === "..")) return;
  const line = Number(match[2]);
  if (!Number.isSafeInteger(line)) return;
  return { path, line, start: match.index, length: match[0].length };
}

function traceCell(line: IBufferLine, cell: IBufferCell, cols: number, offset: number, end: boolean) {
  for (let column = 0; column < cols; ) {
    if (!line.getCell(column, cell)) return;
    const width = cell.getWidth() || 1;
    offset -= cell.getChars().length || 1;
    if (offset < 0) return column + (end ? width : 1);
    column += width;
  }
}

export function terminalTraceLink(buffer: IBuffer, cols: number, y: number, root: string) {
  let firstY = y;
  let row = buffer.getLine(firstY - 1);
  if (!row) return;
  while (row.isWrapped) {
    if (y - firstY >= MAX_TRACE_ROWS - 1) return;
    row = buffer.getLine(--firstY - 1);
    if (!row) return;
  }

  const cell = buffer.getNullCell();
  const rows: { row: IBufferLine; cols: number; endOffset: number }[] = [];
  let text = "";
  for (let rowY = firstY; ; rowY++) {
    if (rows.length === MAX_TRACE_ROWS) return;
    const next = buffer.getLine(rowY);
    const wrapped = next?.isWrapped === true;
    let rowCols = Math.min(row.length, cols);
    // xterm leaves the last cell empty if a wide glyph needs to wrap as a unit.
    if (wrapped && next.getCell(0, cell)?.getWidth() === 2 && row.getCell(rowCols - 1, cell) &&
        cell.getWidth() === 1 && !cell.getChars()) rowCols--;
    text += row.translateToString(!wrapped, 0, rowCols);
    if (text.length > MAX_TRACE_TEXT_LENGTH) return;
    rows.push({ row, cols: rowCols, endOffset: text.length });
    if (!wrapped) break;
    row = next;
  }

  const match = localTraceFrame(text, root);
  if (!match) return;
  const lastOffset = match.start + match.length - 1;
  const startIndex = rows.findIndex(({ endOffset }) => endOffset > match.start);
  const endIndex = rows.findIndex(({ endOffset }) => endOffset > lastOffset);
  if (y < firstY + startIndex || y > firstY + endIndex) return;

  const start = rows[startIndex]!;
  const end = rows[endIndex]!;
  const startX = traceCell(start.row, cell, start.cols, match.start - (rows[startIndex - 1]?.endOffset ?? 0), false);
  const endX = traceCell(end.row, cell, end.cols, lastOffset - (rows[endIndex - 1]?.endOffset ?? 0), true);
  if (startX === undefined || endX === undefined) return;
  const range: IBufferRange = {
    start: { x: startX, y: firstY + startIndex },
    end: { x: endX, y: firstY + endIndex },
  };
  return { frame: { path: match.path, line: match.line }, range, text: text.slice(match.start, lastOffset + 1) };
}
