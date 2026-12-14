import ts from "typescript";

// Use the same lazy shapes as handwritten contracts. Only rewrite workspace
// package output or server source, never third-party modules.
export const workspacePackageJs = /[\\/]packages[\\/][^\\/]+[\\/]dist[\\/].*\.js$/;

export function deferSchemaShapes(path: string, source: string, helper: string, marker?: string): string | undefined {
  if (!marker && !source.includes(".object(")) return;
  if (!source.includes("zod") && !(marker && source.includes("deferred"))) return;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const bindings = new Set<string>();
  const factories = new Set<string>();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const imports = statement.importClause?.namedBindings;
    if (!imports || !ts.isNamedImports(imports)) continue;
    for (const spec of imports.elements) {
      const name = (spec.propertyName ?? spec.name).text;
      if (statement.moduleSpecifier.text === "zod" && name === "z") bindings.add(spec.name.text);
      if (marker && (name === "deferredObject" || name === "deferredStrictObject")) factories.add(spec.name.text);
    }
  }
  if ((!bindings.size && !factories.size) || source.includes("__opObject") || source.includes("__opStrictObject")) return;

  // SDK chunks also reuse short names for schema fields, such as id.optional().
  const schemas = new Set(bindings);
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (!ts.isIdentifier(name) || !initializer) continue;
      if (ts.isCallExpression(initializer) && schemaBuilder(initializer, schemas)) schemas.add(name.text);
      // Some SDK modules bind short local aliases to imported schemas.
      if (marker && ts.isIdentifier(initializer) && initializer.text.endsWith("Schema")) schemas.add(name.text);
    }
  }

  const edits: { start: number; end: number; text: string }[] = [];
  function visit(node: ts.Node) {
    // Only module-level declarations. Leave local bindings, user-supplied
    // shapes, custom options and schema factories alone.
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    if (ts.isCallExpression(node) && node.arguments.length === 1
      && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "object"
      && ts.isIdentifier(node.expression.expression) && bindings.has(node.expression.expression.text)) {
      const shape = node.arguments[0]!;
      if (ts.isObjectLiteralExpression(shape) && staticShape(shape, schemas)) {
        const access = node.parent;
        const strict = ts.isPropertyAccessExpression(access) && access.name.text === "strict"
          && ts.isCallExpression(access.parent) && access.parent.arguments.length === 0;
        const helperName = strict ? "__opStrictObject" : "__opObject";
        edits.push({ start: node.getStart(), end: shape.getStart(), text: "/* @__PURE__ */ " + helperName + "(() => (" });
        edits.push({ start: shape.end, end: strict ? access.parent.end : node.end, text: "))" });
      }
    }
    ts.forEachChild(node, visit);
  }
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    // Mark immutable server declarations before the bundler renames imports.
    // SDK output uses var for module constants. The binding pass checks writes.
    const flags = statement.declarationList.flags;
    if (marker && (flags & ts.NodeFlags.Const || (path.endsWith(".js") && !(flags & ts.NodeFlags.Let)))) {
      for (const { name, initializer } of statement.declarationList.declarations) {
        if (!ts.isIdentifier(name) || !initializer || !ts.isCallExpression(initializer)
          || !schemaInitializer(initializer, bindings, schemas, factories)) continue;
        edits.push({ start: initializer.getStart(), end: initializer.getStart(), text: "/* @__PURE__ */ " + marker + "(" });
        edits.push({ start: initializer.end, end: initializer.end, text: ")" });
      }
    }
    visit(statement);
  }
  if (!edits.length) return;
  let contents = "";
  let cursor = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    contents += source.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  contents += source.slice(cursor);
  contents += '\nimport { deferredObject as __opObject, deferredStrictObject as __opStrictObject } from '
    + JSON.stringify(helper) + ';\n';
  return contents;
}

// Only constructors and side-effect-free combinators. Exclude registration,
// parsing, dynamic defaults, and calls outside the validation library.
const constructors = new Set([
  "array", "boolean", "discriminatedUnion", "email", "enum", "json", "lazy", "literal", "looseObject",
  "never", "null", "number", "object",
  "record", "strictObject", "string", "templateLiteral", "tuple", "union", "unknown", "url", "uuid",
]);
const combinators = new Set([
  "array", "catchall", "datetime", "default", "finite", "int", "length", "max", "min",
  "nonempty", "nonnegative", "nullish", "pipe",
  "omit", "pick", "extend", "merge", "partial", "nullable", "optional", "passthrough", "positive",
  "refine", "regex", "safe", "strict", "superRefine", "transform", "trim", "unwrap",
]);

// Named fields of local Zod objects are also schemas. Do not generalize
// this to computed keys, arbitrary property accesses or object spreads.
function schemaShape(node: ts.Node, schemas: Set<string>): boolean {
  return ts.isPropertyAccessExpression(node) && node.name.text === "shape"
    && ts.isIdentifier(node.expression) && schemas.has(node.expression.text);
}

function schemaField(node: ts.Node, schemas: Set<string>): boolean {
  return ts.isPropertyAccessExpression(node) && schemaShape(node.expression, schemas);
}

function schemaInitializer(node: ts.CallExpression, zod: Set<string>, schemas: Set<string>, factories: Set<string>): boolean {
  const callee = node.expression;
  // The SDK wraps some pure constructors in (() => z.object(...))().
  // Inspect the entire expression, including defaults, before deferring it.
  if (ts.isParenthesizedExpression(callee) && ts.isArrowFunction(callee.expression)) {
    const fn = callee.expression;
    return !fn.modifiers?.length && !fn.parameters.length && !node.arguments.length
      && ts.isCallExpression(fn.body) && schemaInitializer(fn.body, zod, schemas, factories);
  }
  if (ts.isIdentifier(callee)) {
    return factories.has(callee.text) && node.arguments.length === 1 && ts.isArrowFunction(node.arguments[0]!);
  }
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const base = callee.expression;
  if (ts.isIdentifier(base) && zod.has(base.text)) {
    if (!constructors.has(callee.name.text)) return false;
  } else {
    if (!combinators.has(callee.name.text)) return false;
    if (ts.isIdentifier(base)) {
      if (!schemas.has(base.text) && !base.text.endsWith("Schema")) return false;
    } else if (!schemaField(base, schemas)
      && (!ts.isCallExpression(base) || !schemaInitializer(base, zod, schemas, factories))) return false;
  }

  function safe(n: ts.Node): boolean {
    if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) return true;
    if (ts.isCallExpression(n)) return schemaInitializer(n, zod, schemas, factories);
    if (schemaField(n, schemas)) return true;
    if (ts.isPrefixUnaryExpression(n)) return n.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(n.operand);
    if (ts.isIdentifier(n) || ts.isLiteralExpression(n) || ts.isRegularExpressionLiteral(n)
        || n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword
        || n.kind === ts.SyntaxKind.NullKeyword) return true;
    if (ts.isArrayLiteralExpression(n)) return n.elements.every(safe);
    return ts.isObjectLiteralExpression(n) && n.properties.every(prop => ts.isShorthandPropertyAssignment(prop)
      || ts.isSpreadAssignment(prop) && schemaShape(prop.expression, schemas)
      || ts.isPropertyAssignment(prop) && !ts.isComputedPropertyName(prop.name) && safe(prop.initializer));
  }
  return node.arguments.every(safe);
}

function schemaBuilder(node: ts.CallExpression, bindings: Set<string>) {
  if (!ts.isPropertyAccessExpression(node.expression)) return false;
  let root: ts.Expression = node.expression.expression;
  while (ts.isPropertyAccessExpression(root) || ts.isCallExpression(root)) root = root.expression;
  return ts.isIdentifier(root) && (bindings.has(root.text) || root.text.endsWith("Schema"));
}

// Do not move side effects or dynamic property creation to parse time.
function staticShape(node: ts.Node, bindings: Set<string>): boolean {
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return true;
  if (ts.isCallExpression(node)) {
    // Only defer builder chains rooted in a Zod import or a named schema.
    // In particular, defaults such as Date.now() must still run eagerly.
    if (!schemaBuilder(node, bindings)) return false;
  }
  if (ts.isComputedPropertyName(node) || ts.isSpreadAssignment(node) || ts.isNewExpression(node)
    || ts.isAwaitExpression(node) || ts.isBinaryExpression(node) || ts.isConditionalExpression(node)
    || ts.isPostfixUnaryExpression(node) || ts.isDeleteExpression(node) || ts.isTaggedTemplateExpression(node)
    || (ts.isPrefixUnaryExpression(node) && node.operator !== ts.SyntaxKind.MinusToken)) return false;
  return !ts.forEachChild(node, child => !staticShape(child, bindings) || undefined);
}
