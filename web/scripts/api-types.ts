// Tipos do cliente, gerados do documento OpenAPI do Backend (contrato "Esquema OpenAPI").
//   npm run api -- openapi.json          grava src/api/schema.d.ts
//   npm run api -- openapi.json --check  falha se o arquivo gravado não bate com o documento
import { readFileSync, writeFileSync } from 'node:fs';
import openapiTS, { astToString, type OpenAPI3 } from 'openapi-typescript';

/** Só as rotas que a Web chama. Tela que usa outra parte da API acrescenta aqui. */
const USED = ['/api/auth/v1/login', '/api/auth/v1/refresh', '/api/auth/v1/logout']
  .concat(['/api/auth/v1/convites/aceitar', '/api/auth/v1/2fa/setup', '/api/auth/v1/2fa/confirm'])
  .concat(['/api/auth/v1/me'])
  .concat(['/api/admin/v1/clientes', '/api/admin/v1/clientes/{id}'])
  .concat(['/api/admin/v1/fornecedores', '/api/admin/v1/fornecedores/{id}'])
  .concat(['/api/admin/v1/cnpj/{cnpj}', '/api/admin/v1/fornecedores/{id}/dados-bancarios'])
  .concat(['/api/admin/v1/fornecedores/{id}/dados-bancarios/confirmar'])
  .concat(['/api/admin/v1/plano-contas', '/api/admin/v1/plano-contas/{id}'])
  .concat(['/api/admin/v1/centros-custo', '/api/admin/v1/centros-custo/{id}'])
  .concat(['/api/admin/v1/parametros-fiscais', '/api/admin/v1/parametros-fiscais/{id}'])
  .concat(['/api/admin/v1/alcadas', '/api/admin/v1/alcadas/{id}'])
  .concat(['/api/app/v1/aprovacoes/pendentes', '/api/app/v1/aprovacoes/{id}/decidir'])
  .concat(['/api/app/v1/contratos/{id}'])
  .concat(['/api/admin/v1/auditoria', '/api/admin/v1/auditoria/verificar-cadeia']);

const TARGET = new URL('../src/api/schema.d.ts', import.meta.url);

const [file, mode] = process.argv.slice(2);
if (!file) throw new Error('Informe o arquivo openapi.json gerado no Backend');

const document = JSON.parse(readFileSync(file, 'utf8')) as OpenAPI3;
const missing = USED.filter((path) => !document.paths?.[path]);
if (missing.length > 0) throw new Error(`Rotas que saíram da API: ${missing.join(', ')}`);

const paths = Object.fromEntries(USED.map((path) => [path, document.paths?.[path] ?? {}]));
const generated = astToString(await openapiTS({ ...document, paths }));
// Tira o que só diz "não existe": sem isso o arquivo tem o dobro do tamanho.
const useful = generated
  .replaceAll(/^ *\w+\?: never;\n/gm, '')
  .replaceAll(/^ *headers: \{\n *\[name: string\]: unknown;\n *\};\n/gm, '')
  .replaceAll(/^ *parameters: \{\n *\};\n/gm, '')
  .replaceAll(/^ *\/\*\* @description Default Response \*\/\n/gm, '')
  .replace(/\nexport type webhooks[^]*$/, '\n')
  .replaceAll('    ', '  ');
const types = `// Gerado por npm run api. Não edite.\n${useful}`;

if (mode !== '--check') writeFileSync(TARGET, types);
else if (readFileSync(TARGET, 'utf8') !== types) {
  console.error('src/api/schema.d.ts não bate com a API. Rode npm run api -- openapi.json');
  process.exitCode = 1;
}
