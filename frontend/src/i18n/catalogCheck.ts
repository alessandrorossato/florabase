/**
 * Static check that code and English catalogs agree (used by `catalogs.test.ts`).
 *
 * A translate function is any `const x = getT(<area>Catalog)` whose catalog is imported from
 * `i18n/catalogs/<area>`. Every `x("key")`, `x("key", values)` and `x.rich("key", values)` must pass
 * a string literal key that exists in `locales/en/<area>.json`, and every catalog key must be used.
 */
import ts from "typescript";

export interface CatalogUsage {
  /** area → keys used */
  used: Map<string, Set<string>>;
  /** `file:line` of calls whose key is not a string literal */
  dynamic: string[];
}

/** A key is a string literal, or a conditional choosing between literal keys. */
function literalKeys(node: ts.Expression | undefined): string[] | undefined {
  if (!node) return undefined;
  if (ts.isParenthesizedExpression(node)) return literalKeys(node.expression);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return [node.text];
  if (ts.isConditionalExpression(node)) {
    const whenTrue = literalKeys(node.whenTrue);
    const whenFalse = literalKeys(node.whenFalse);
    return whenTrue && whenFalse ? [...whenTrue, ...whenFalse] : undefined;
  }
  return undefined;
}

export function collectUsage(
  files: readonly { fileName: string; text: string }[],
): CatalogUsage {
  const used = new Map<string, Set<string>>();
  const dynamic: string[] = [];
  for (const { fileName, text } of files) {
    const source = ts.createSourceFile(
      fileName,
      text,
      ts.ScriptTarget.Latest,
      true,
      fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const catalogImports = new Map<string, string>();
    for (const statement of source.statements) {
      if (
        !ts.isImportDeclaration(statement) ||
        !ts.isStringLiteral(statement.moduleSpecifier)
      )
        continue;
      const match = /i18n\/catalogs\/([A-Za-z0-9]+)$/.exec(
        statement.moduleSpecifier.text,
      );
      const bindings = statement.importClause?.namedBindings;
      if (!match?.[1] || !bindings || !ts.isNamedImports(bindings)) continue;
      for (const element of bindings.elements)
        catalogImports.set(element.name.text, match[1]);
    }
    if (catalogImports.size === 0) continue;
    const translators = new Map<string, string>();
    const findTranslators = (node: ts.Node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        ts.isCallExpression(node.initializer) &&
        ts.isIdentifier(node.initializer.expression) &&
        node.initializer.expression.text === "getT"
      ) {
        const argument = node.initializer.arguments.at(0);
        const area =
          argument && ts.isIdentifier(argument)
            ? catalogImports.get(argument.text)
            : undefined;
        if (area) translators.set(node.name.text, area);
      }
      ts.forEachChild(node, findTranslators);
    };
    findTranslators(source);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        let callee: ts.Expression = node.expression;
        if (
          ts.isPropertyAccessExpression(callee) &&
          callee.name.text === "rich"
        )
          callee = callee.expression;
        const area = ts.isIdentifier(callee)
          ? translators.get(callee.text)
          : undefined;
        if (area) {
          const literals = literalKeys(node.arguments.at(0));
          if (literals) {
            let keys = used.get(area);
            if (!keys) used.set(area, (keys = new Set()));
            for (const key of literals) keys.add(key);
          } else {
            const { line } = source.getLineAndCharacterOfPosition(
              node.getStart(source),
            );
            dynamic.push(`${fileName}:${String(line + 1)}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { used, dynamic };
}

export interface CatalogProblems {
  missing: string[];
  unused: string[];
  dynamic: string[];
}

export function compareCatalogs(
  usage: CatalogUsage,
  catalogs: ReadonlyMap<string, Readonly<Record<string, string>>>,
): CatalogProblems {
  const missing: string[] = [];
  const unused: string[] = [];
  for (const [area, keys] of usage.used) {
    const catalog = catalogs.get(area);
    for (const key of keys)
      if (!catalog || !Object.hasOwn(catalog, key))
        missing.push(`${area}.${key}`);
  }
  for (const [area, catalog] of catalogs) {
    const keys = usage.used.get(area);
    for (const key of Object.keys(catalog))
      if (!keys?.has(key)) unused.push(`${area}.${key}`);
  }
  return {
    missing: missing.sort(),
    unused: unused.sort(),
    dynamic: [...usage.dynamic].sort(),
  };
}
