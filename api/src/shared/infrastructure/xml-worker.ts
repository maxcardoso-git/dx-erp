// Roda em uma thread própria, aberta por xml-reader.ts.
import { parentPort, workerData } from 'node:worker_threads';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

const text = workerData as string;
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  // Dinheiro e documento continuam texto: virar número perderia centavo e zero à esquerda.
  parseTagValue: false,
  parseAttributeValue: false,
});

parentPort?.postMessage(XMLValidator.validate(text) === true ? parser.parse(text) : null);
