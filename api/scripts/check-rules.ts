// Regras de 02 arquitetura, seções 1.1, 1.2 e 4.1: quem pode importar quem,
// e nada de ponto flutuante nas regras de negócio. Uso: npm run rules
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export interface Violation {
  file: string;
  line: number;
  message: string;
}

type Layer =
  | 'domain'
  | 'application'
  | 'inbound'
  | 'outbound'
  | 'infrastructure'
  | 'bootstrap'
  | 'generated';

interface Place {
  layer: Layer;
  module: string | null;
}

const ALLOWED: Record<Layer, Layer[]> = {
  domain: ['domain'],
  application: ['domain', 'application'],
  inbound: ['domain', 'application', 'inbound', 'infrastructure'],
  outbound: ['domain', 'application', 'outbound', 'infrastructure', 'generated'],
  infrastructure: ['domain', 'application', 'infrastructure', 'generated'],
  bootstrap: ['domain', 'application', 'inbound', 'outbound', 'infrastructure', 'bootstrap'],
  generated: ['generated'],
};

const CORE_PACKAGES = new Set(['decimal.js', 'node:crypto']);

function locate(file: string): Place | null {
  const top = /^(bootstrap|generated)\//.exec(file)?.[1];
  if (top) return { layer: top as Layer, module: null };
  const shared = /^shared\/(domain|application|infrastructure)\//.exec(file)?.[1];
  if (shared) return { layer: shared as Layer, module: null };
  const inModule =
    /^modules\/([^/]+)\/(?:(domain|application)|adapters\/(inbound|outbound))\//.exec(file);
  if (!inModule) return null;
  return { layer: (inModule[2] ?? inModule[3]) as Layer, module: inModule[1] ?? null };
}

function isCore(place: Place): boolean {
  return place.layer === 'domain' || place.layer === 'application';
}

function importProblem(file: string, from: Place, specifier: string): string | null {
  if (!specifier.startsWith('.')) {
    return isCore(from) && !CORE_PACKAGES.has(specifier)
      ? `${from.layer} não pode depender de ${specifier}`
      : null;
  }
  const target = path.posix.join(path.posix.dirname(file), specifier);
  const to = locate(target);
  if (!to) return `importação fora das camadas conhecidas: ${specifier}`;

  if (to.module !== null && to.module !== from.module && from.layer !== 'bootstrap') {
    const usesPublishedPort =
      from.layer === 'outbound' && target.startsWith(`modules/${to.module}/application/ports/`);
    if (!usesPublishedPort) {
      return `${from.module ?? 'shared'} não pode importar o módulo ${to.module}`;
    }
  }
  return ALLOWED[from.layer].includes(to.layer)
    ? null
    : `${from.layer} não pode importar ${to.layer}`;
}

function floatProblem(node: ts.Node): string | null {
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    const isNumberCall = ts.isIdentifier(callee) && callee.text === 'Number';
    const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
    if (isNumberCall || name === 'parseFloat' || name === 'toNumber') {
      return `${name}() gera ponto flutuante; use decimal`;
    }
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.PlusToken) {
    return 'conversão com + gera ponto flutuante; use decimal';
  }
  if (ts.isNumericLiteral(node) && !Number.isInteger(Number(node.text))) {
    return `número com casas decimais (${node.text}); use decimal a partir de texto`;
  }
  return null;
}

function importedModule(node: ts.Node): string | null {
  let specifier: ts.Node | undefined;
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    specifier = node.moduleSpecifier;
  } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    specifier = node.arguments[0];
  } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    specifier = node.argument.literal;
  }
  return specifier && ts.isStringLiteral(specifier) ? specifier.text : null;
}

/** `file` é relativo a src/, com barras normais. */
export function checkSource(file: string, source: string): Violation[] {
  const place = locate(file);
  if (!place) return [{ file, line: 1, message: 'arquivo fora das camadas conhecidas' }];
  if (place.layer === 'generated') return [];

  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const violations: Violation[] = [];

  const visit = (node: ts.Node): void => {
    const specifier = importedModule(node);
    const messages = [
      specifier === null ? null : importProblem(file, place, specifier),
      isCore(place) ? floatProblem(node) : null,
    ];
    for (const message of messages) {
      if (message === null) continue;
      const { line } = tree.getLineAndCharacterOfPosition(node.getStart(tree));
      violations.push({ file, line: line + 1, message });
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return violations;
}

export function checkDirectory(root: string): Violation[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) => checkSource(file, readFileSync(path.join(root, file), 'utf8')));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const violations = checkDirectory(fileURLToPath(new URL('../src', import.meta.url)));
  for (const { file, line, message } of violations) console.error(`src/${file}:${line} ${message}`);
  if (violations.length > 0) process.exitCode = 1;
}
