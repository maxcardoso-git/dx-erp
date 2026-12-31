// Barra mudança de API que quebra quem já a usa (contrato "Esquema OpenAPI").
// Compara o documento da versão em uso com o desta versão, os dois escritos por npm run openapi.
// Uso: npm run check:openapi -- em-uso.json novo.json
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

type Json = Record<string, unknown>;

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

const object = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? (value as Json) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const types = (schema: Json): unknown[] => [schema['type']].flat();

/** `input`: o que quem chama envia. `output`: o que ele recebe. */
function compareSchema(before: Json, after: Json, io: 'input' | 'output', at: string): string[] {
  const variant = before['oneOf'] ? 'oneOf' : before['anyOf'] ? 'anyOf' : null;
  if (variant) {
    const next = list(after[variant]);
    const missing = list(before[variant]).filter(
      (option) => !next.some((other) => compareSchema(object(option), object(other), io, at).length === 0),
    );
    return missing.length > 0 ? [`${at}: uma das formas aceitas mudou ou saiu`] : [];
  }

  const problems: string[] = [];
  const [had, has] = [types(before), types(after)];
  // Na entrada pode aceitar mais; na saída pode devolver menos.
  const [mustHave, among] = io === 'input' ? [had, has] : [has, had];
  if (mustHave.some((type) => !among.includes(type)) || before['format'] !== after['format']) {
    return [`${at}: o tipo mudou`];
  }

  const enumBefore = list(before['enum']);
  const enumAfter = list(after['enum']);
  if (io === 'input' && after['enum'] && (!before['enum'] || enumBefore.some((v) => !enumAfter.includes(v)))) {
    problems.push(`${at}: um valor deixou de ser aceito`);
  }

  const next = object(after['properties']);
  const [requiredBefore, requiredAfter] = [list(before['required']), list(after['required'])];
  for (const [name, schema] of Object.entries(object(before['properties']))) {
    const place = `${at}.${name}`;
    if (!next[name]) {
      problems.push(`${place}: o campo saiu`);
      continue;
    }
    if (io === 'output' && requiredBefore.includes(name) && !requiredAfter.includes(name)) {
      problems.push(`${place}: o campo pode faltar`);
    }
    problems.push(...compareSchema(object(schema), object(next[name]), io, place));
  }
  if (io === 'input') {
    for (const name of requiredAfter.filter((item) => !requiredBefore.includes(item))) {
      problems.push(`${at}.${String(name)}: o campo passou a ser obrigatório`);
    }
  }
  if (before['items']) {
    problems.push(...compareSchema(object(before['items']), object(after['items']), io, `${at}[]`));
  }
  return problems;
}

const bodySchema = (holder: unknown): Json =>
  object(object(object(object(holder)['content'])['application/json'])['schema']);

function compareOperation(before: Json, after: Json, at: string): string[] {
  const problems: string[] = [];

  const [bodyBefore, bodyAfter] = [before['requestBody'], after['requestBody']];
  if (bodyBefore && !bodyAfter) problems.push(`${at}: deixou de aceitar corpo`);
  else if (bodyBefore) problems.push(...compareSchema(bodySchema(bodyBefore), bodySchema(bodyAfter), 'input', at));
  else if (object(bodyAfter)['required']) problems.push(`${at}: passou a exigir corpo`);

  const key = (item: Json): string => `${String(item['in'])}:${String(item['name'])}`;
  const known = new Map(list(before['parameters']).map((item) => [key(object(item)), object(item)]));
  const current = new Map(list(after['parameters']).map((item) => [key(object(item)), object(item)]));
  for (const [name, item] of known) {
    const other = current.get(name);
    if (!other) problems.push(`${at} ${name}: o parâmetro saiu`);
    else problems.push(...compareSchema(object(item['schema']), object(other['schema']), 'input', `${at} ${name}`));
  }
  for (const [name, item] of current) {
    if (item['required'] && !known.get(name)?.['required']) {
      problems.push(`${at} ${name}: o parâmetro passou a ser obrigatório`);
    }
  }

  const responses = object(after['responses']);
  for (const [status, response] of Object.entries(object(before['responses']))) {
    if (!responses[status]) problems.push(`${at} ${status}: a resposta saiu`);
    else {
      problems.push(
        ...compareSchema(bodySchema(response), bodySchema(responses[status]), 'output', `${at} ${status}`),
      );
    }
  }
  return problems;
}

/** Rota, campo ou valor novo é compatível. Devolve só o que quebra. */
export function breakingChanges(before: unknown, after: unknown): string[] {
  const next = object(object(after)['paths']);
  return Object.entries(object(object(before)['paths'])).flatMap(([route, operations]) =>
    METHODS.filter((method) => object(operations)[method]).flatMap((method) => {
      const at = `${method.toUpperCase()} ${route}`;
      const other = object(next[route])[method];
      return other
        ? compareOperation(object(object(operations)[method]), object(other), at)
        : [`${at}: a rota saiu`];
    }),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [before, after] = process.argv.slice(2);
  if (!before || !after) throw new Error('Informe os dois arquivos: o da versão em uso e o novo');
  const read = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
  const problems = breakingChanges(read(before), read(after));
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exitCode = 1;
}
