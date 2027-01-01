import { AppError } from '../../../shared/domain/errors.js';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Cada envio fica na memória até ser gravado: 10 de 20 MB são 200 MB. */
export const MAX_UPLOADS = 10;

export const FILE_TYPES = ['PDF', 'XML', 'PNG', 'JPEG', 'OFX'] as const;
export type FileType = (typeof FILE_TYPES)[number];

export const SCAN_STATUSES = ['PENDENTE', 'LIMPO', 'INFECTADO'] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

/** Quem envia é dono: com alcance PROPRIO, a pessoa só vê os seus. */
export interface StoredFile {
  id: string;
  nome: string;
  tipo: FileType;
  tamanho: number;
  sha256: string;
  antivirus: ScanStatus;
  enviadoPor: string;
  enviadoEm: Date;
}

const EXTENSIONS: Record<FileType, string[]> = {
  PDF: ['pdf'],
  XML: ['xml'],
  PNG: ['png'],
  JPEG: ['jpg', 'jpeg'],
  OFX: ['ofx'],
};

const MIME: Record<FileType, string> = {
  PDF: 'application/pdf',
  XML: 'application/xml',
  PNG: 'image/png',
  JPEG: 'image/jpeg',
  OFX: 'application/x-ofx',
};

export const mimeOf = (type: FileType): string => MIME[type];

const startsWith = (content: Uint8Array, ...bytes: number[]): boolean =>
  bytes.every((byte, index) => content[index] === byte);

/** Um caractere por byte, para procurar texto ASCII em qualquer arquivo. */
function asciiOf(content: Uint8Array): string {
  return new TextDecoder('latin1').decode(content);
}

/** O que o arquivo é, pelos primeiros bytes. O nome e o tipo informados por quem envia não contam. */
function typeOf(content: Uint8Array): FileType | null {
  if (startsWith(content, 0x25, 0x50, 0x44, 0x46, 0x2d)) return 'PDF';
  if (startsWith(content, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'PNG';
  if (startsWith(content, 0xff, 0xd8, 0xff)) return 'JPEG';
  // A marca de UTF-8, se houver, vira estes três caracteres.
  const start = asciiOf(content.subarray(0, 1024)).replace(/^ï»¿/, '').trimStart();
  if (/^OFXHEADER:|^<OFX>/i.test(start) || /^<\?xml[^>]*>\s*<\?OFX\s/i.test(start)) return 'OFX';
  // UTF-16 não passa: esconderia o DOCTYPE da busca abaixo.
  if (/^<[?!A-Za-z_]/.test(start)) return 'XML';
  return null;
}

/** Devolve o tipo do arquivo, ou recusa com o motivo que a pessoa vai ler. */
export function checkFile(name: string, content: Uint8Array): FileType {
  if (content.length === 0) throw new AppError('invalid', 'ARQUIVO_VAZIO', 'O arquivo está vazio');
  const type = typeOf(content);
  if (!type) {
    throw new AppError('invalid', 'TIPO_NAO_ACEITO', 'Envie um arquivo PDF, XML, PNG, JPEG ou OFX');
  }
  const extension = name.split('.').at(-1)?.toLowerCase() ?? '';
  if (!EXTENSIONS[type].includes(extension)) {
    throw new AppError(
      'invalid',
      'EXTENSAO_FALSA',
      `O conteúdo é ${type}, mas o nome do arquivo não termina com .${EXTENSIONS[type].join(' ou .')}`,
    );
  }
  if ((type === 'XML' || type === 'OFX') && /<!(DOCTYPE|ENTITY)/i.test(asciiOf(content))) {
    throw new AppError('invalid', 'DOCTYPE_PROIBIDO', 'O arquivo tem uma declaração DOCTYPE, que não é aceita');
  }
  return type;
}

/** Só o nome, sem pasta nem caractere de controle, para mostrar e para baixar. */
export function cleanName(name: string): string {
  const base = name.split(/[\\/]/).at(-1) ?? '';
  return base.replace(/\p{C}/gu, '').trim().slice(-150) || 'arquivo';
}

export function tooLarge(): AppError {
  return new AppError('invalid', 'ARQUIVO_GRANDE', 'O arquivo passa de 20 MB');
}
