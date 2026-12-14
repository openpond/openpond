import ts from "typescript";

// The server is one closed bundle. Its internal imports have become ordinary
// references, including live export getters. Bind them before minification so
// that a short SDK variable and a shadowing local can never be confused.
export const schemaMarker = "__openpondSchemaInitializer";
type Edit = { start: number; end: number; text: string };

export function deferServerSchemas(source: string): string {
  if (!source.includes(schemaMarker)) return source;
  if (source.includes("__openpondReadSchema")) throw new Error("Reserved schema helper name already in use");
  const file = ts.createSourceFile("bundle.ts", source, ts.ScriptTarget.Latest, true);
  const options: ts.CompilerOptions = { noLib: true, noResolve: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = name => name === file.fileName ? file : undefined;
  const checker = ts.createProgram([file.fileName], options, host).getTypeChecker();
  const edits: Edit[] = [];
  const targets = new Map<ts.Symbol, { name: ts.Identifier; call: ts.CallExpression; reads: Edit[] }>();
  const names = new Set<string>();

  function collect(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === schemaMarker) {
      const parent = node.parent;
      const name = ts.isVariableDeclaration(parent) ? parent.name
        : ts.isBinaryExpression(parent) && parent.right === node ? parent.left : undefined;
      if (!name || !ts.isIdentifier(name)) throw new Error("Expected a standalone schema declaration");
      const symbol = checker.getSymbolAtLocation(name);
      if (!symbol) throw new Error("Missing schema binding for " + name.text);
      targets.set(symbol, { name, call: node, reads: [] });
      names.add(name.text);
      // Removing the marker leaves an ordinary parenthesized initializer
      // even for a mutable binding or a public entry-point export.
      edits.push({ start: node.expression.getStart(file), end: node.expression.end, text: "" });
    }
    ts.forEachChild(node, collect);
  }
  collect(file);

  function visit(node: ts.Node): void {
    if (!ts.isIdentifier(node)) return ts.forEachChild(node, visit);
    if (!names.has(node.text)) return;
    const p = node.parent;
    if ((ts.isVariableDeclaration(p) || ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p)) && p.name === node) return;
    const shorthand = ts.isShorthandPropertyAssignment(p);
    const symbol = shorthand ? checker.getShorthandAssignmentValueSymbol(p) : checker.getSymbolAtLocation(node);
    if (!symbol) return;
    const target = targets.get(symbol);
    if (!target || target.name === node) return;
    const assignment = ts.isBinaryExpression(p) && p.left === node
      && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
    if (assignment || ts.isExportSpecifier(p) || ts.isPostfixUnaryExpression(p) || ts.isPrefixUnaryExpression(p)) {
      targets.delete(symbol);
      return;
    }
    const text = shorthand ? `${node.text}: ${node.text}()` : `${node.text}()`;
    target.reads.push({ start: node.getStart(file), end: node.end, text });
  }
  visit(file);

  for (const { call, reads } of targets.values()) {
    edits.push({ start: call.expression.end, end: call.expression.end, text: "__openpondReadSchema(() => " },
      { start: call.end, end: call.end, text: ")" }, ...reads);
  }
  let cursor = 0;
  const parts: string[] = [];
  for (const edit of edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (edit.start < cursor) throw new Error("Overlapping schema edits");
    parts.push(source.slice(cursor, edit.start), edit.text);
    cursor = edit.end;
  }
  parts.push(source.slice(cursor), "\nfunction __openpondReadSchema(create) { let schema; return () => schema ??= create(); }\n");
  return parts.join("");
}
