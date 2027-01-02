import { Decimal } from 'decimal.js';
import { AppError } from '../../../../shared/domain/errors.js';
import type { XmlNode } from '../../../../shared/infrastructure/xml-reader.js';
import type { InvoiceData } from '../../domain/invoice.js';

const NATIONAL = 'infNFSe';
const ABRASF = 'InfNfse';
const CANCELLED = ['NfseCancelamento', 'CancelamentoNfse'];

/** Os nomes dos elementos, de fora para dentro. */
type Path = string[];

function refuse(code: string, message: string): never {
  throw new AppError('invalid', code, message);
}

const isElement = (node: XmlNode | undefined): node is { [name: string]: XmlNode } =>
  typeof node === 'object' && !Array.isArray(node);

/** Todos os elementos com um destes nomes. Sem recursão: um XML muito fundo não estoura a pilha. */
function collect(tree: XmlNode, names: string[]): XmlNode[] {
  const found: XmlNode[] = [];
  const pending: XmlNode[] = [tree];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (typeof node === 'string') continue;
    if (Array.isArray(node)) {
      for (const item of node) pending.push(item);
      continue;
    }
    for (const [name, value] of Object.entries(node)) {
      pending.push(value);
      if (!names.includes(name)) continue;
      for (const item of Array.isArray(value) ? value : [value]) found.push(item);
    }
  }
  return found;
}

/** O texto do elemento. Elemento repetido não tem um só valor, e vale como ausente. */
function textAt(root: XmlNode, path: Path): string | null {
  let node: XmlNode | undefined = root;
  for (const name of path) node = isElement(node) ? node[name] : undefined;
  // Elemento com atributo traz o texto à parte.
  const value = isElement(node) ? node['#text'] : node;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function firstOf(root: XmlNode, paths: Path[]): string | null {
  for (const path of paths) {
    const value = textAt(root, path);
    if (value !== null) return value;
  }
  return null;
}

function required(value: string | null, field: string): string {
  return value ?? refuse('NOTA_INCOMPLETA', `A nota não traz este dado: ${field}`);
}

function toMoney(value: string, field: string): Decimal {
  if (!/^\d{1,13}(?:\.\d{1,2}0*)?$/.test(value)) {
    refuse('NOTA_INCOMPLETA', `A nota traz um valor que não dá para ler: ${field}`);
  }
  return new Decimal(value);
}

function toDay(value: string, field: string): string {
  const day = value.slice(0, 10);
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T00:00:00Z` : Number.NaN);
  // 30 de fevereiro viraria março.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
    refuse('NOTA_INCOMPLETA', `A nota traz uma data que não dá para ler: ${field}`);
  }
  return day;
}

function toCnpj(value: string, field: string): string {
  const cnpj = value.replace(/[./-]/g, '').toUpperCase();
  if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj)) {
    refuse('NOTA_INCOMPLETA', `A nota traz um CNPJ que não dá para ler: ${field}`);
  }
  return cnpj;
}

/** Onde cada dado está. Com mais de um caminho, vale o primeiro que existir. */
interface Layout {
  numero: Path[];
  emissao: Path[];
  competencia: Path[];
  emitente: Path[];
  tomador: Path[];
  servicos: Path[];
  desconto: Path[];
  iss: Path[];
  liquido: Path[];
}

const DPS = ['DPS', 'infDPS'];
const NATIONAL_LAYOUT: Layout = {
  numero: [['nNFSe']],
  emissao: [[...DPS, 'dhEmi']],
  competencia: [[...DPS, 'dCompet']],
  emitente: [['emit', 'CNPJ']],
  tomador: [[...DPS, 'toma', 'CNPJ']],
  servicos: [[...DPS, 'valores', 'vServPrest', 'vServ']],
  desconto: [[...DPS, 'valores', 'vDescCondIncond', 'vDescIncond']],
  iss: [['valores', 'vISSQN']],
  liquido: [['valores', 'vLiq']],
};

/** Na ABRASF 2 estes dados ficam na declaração; na 1, direto na nota. */
const inDeclaration = (...path: Path): Path[] => [
  ['DeclaracaoPrestacaoServico', 'InfDeclaracaoPrestacaoServico', ...path],
  path,
];
/** Na ABRASF 2 o CNPJ fica dentro de CpfCnpj; na 1, o do prestador não. */
const cnpjIn = (...path: Path): Path[] => [
  ...inDeclaration(...path, 'CpfCnpj', 'Cnpj'),
  ...inDeclaration(...path, 'Cnpj'),
];
const ABRASF_LAYOUT: Layout = {
  numero: [['Numero']],
  emissao: [['DataEmissao']],
  competencia: inDeclaration('Competencia'),
  emitente: [...cnpjIn('Prestador'), ...cnpjIn('PrestadorServico', 'IdentificacaoPrestador')],
  tomador: [
    ...cnpjIn('Tomador', 'IdentificacaoTomador'),
    ...cnpjIn('TomadorServico', 'IdentificacaoTomador'),
  ],
  servicos: inDeclaration('Servico', 'Valores', 'ValorServicos'),
  desconto: inDeclaration('Servico', 'Valores', 'DescontoIncondicionado'),
  iss: [['ValoresNfse', 'ValorIss'], ...inDeclaration('Servico', 'Valores', 'ValorIss')],
  liquido: [['ValoresNfse', 'ValorLiquidoNfse'], ...inDeclaration('Servico', 'Valores', 'ValorLiquidoNfse')],
};

function readLayout(note: XmlNode, layout: Layout): InvoiceData {
  const numero = required(firstOf(note, layout.numero), 'número');
  if (!/^\d{1,20}$/.test(numero)) refuse('NOTA_INCOMPLETA', 'A nota traz um número que não dá para ler');

  const servicos = toMoney(required(firstOf(note, layout.servicos), 'valor dos serviços'), 'valor dos serviços');
  const desconto = toMoney(firstOf(note, layout.desconto) ?? '0', 'desconto');
  const bruto = servicos.minus(desconto);
  const liquido = toMoney(required(firstOf(note, layout.liquido), 'valor líquido'), 'valor líquido');
  if (bruto.lte(0) || liquido.gt(bruto)) {
    refuse('NOTA_COM_VALOR_INCOERENTE', 'O valor líquido da nota não combina com o valor dos serviços');
  }

  return {
    numero: numero.replace(/^0+(?=\d)/, ''),
    emissao: toDay(required(firstOf(note, layout.emissao), 'data de emissão'), 'data de emissão'),
    competencia: toDay(required(firstOf(note, layout.competencia), 'competência'), 'competência').slice(0, 7),
    emitente: toCnpj(required(firstOf(note, layout.emitente), 'CNPJ de quem emitiu'), 'CNPJ de quem emitiu'),
    tomador: toCnpj(required(firstOf(note, layout.tomador), 'CNPJ do tomador'), 'CNPJ do tomador'),
    valorBruto: bruto.toFixed(2),
    iss: toMoney(firstOf(note, layout.iss) ?? '0', 'ISS').toFixed(2),
    retencoes: bruto.minus(liquido).toFixed(2),
    valorLiquido: liquido.toFixed(2),
  };
}

/** Lê uma nota de serviço do padrão nacional ou da ABRASF, a partir do XML já aberto por `readXml`. */
export function parseNfse(tree: XmlNode): InvoiceData {
  const national = collect(tree, [NATIONAL]);
  const abrasf = collect(tree, [ABRASF]);
  const [note, ...others] = [...national, ...abrasf];
  if (note === undefined) {
    refuse('NOTA_NAO_RECONHECIDA', 'O arquivo não é uma nota de serviço no padrão nacional nem da ABRASF');
  }
  if (others.length > 0) refuse('ARQUIVO_COM_VARIAS_NOTAS', 'Envie um arquivo para cada nota');
  if (collect(tree, CANCELLED).length > 0) refuse('NOTA_CANCELADA', 'Esta nota está cancelada');
  return readLayout(note, national.length > 0 ? NATIONAL_LAYOUT : ABRASF_LAYOUT);
}
