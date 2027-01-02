import { describe, expect, it } from 'vitest';
import { parseNfse } from '../../../src/modules/billing/adapters/outbound/xml-nfse-parser.js';
import type { InvoiceData } from '../../../src/modules/billing/domain/invoice.js';
import { readXml } from '../../../src/shared/infrastructure/xml-reader.js';

// Notas fictícias, com os CNPJ de exemplo usados nos outros testes.
const NATIONAL = `<?xml version="1.0" encoding="UTF-8"?>
<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00"><infNFSe Id="NFS1">
  <nNFSe>42</nNFSe>
  <emit><CNPJ>11222333000181</CNPJ></emit>
  <valores><vISSQN>500.00</vISSQN><vLiq>9385.00</vLiq></valores>
  <DPS><infDPS Id="DPS1">
    <dhEmi>2026-03-31T10:00:00-03:00</dhEmi><dCompet>2026-03-01</dCompet>
    <toma><CNPJ>11444777000161</CNPJ></toma>
    <valores><vServPrest><vServ>10000.00</vServ></vServPrest></valores>
  </infDPS></DPS>
</infNFSe></NFSe>`;

const note2 = (extra = '') => `<CompNfse xmlns="http://www.abrasf.org.br/nfse.xsd"><Nfse versao="2.04"><InfNfse Id="n">
  <Numero>0042</Numero><DataEmissao>2026-03-31T10:00:00</DataEmissao>
  <ValoresNfse><ValorIss>500.00</ValorIss><ValorLiquidoNfse>9385.00</ValorLiquidoNfse></ValoresNfse>
  <DeclaracaoPrestacaoServico><InfDeclaracaoPrestacaoServico>
    <Competencia>2026-03-01</Competencia>
    <Servico><Valores><ValorServicos>10000.00</ValorServicos></Valores></Servico>
    <Prestador><CpfCnpj><Cnpj>11222333000181</Cnpj></CpfCnpj></Prestador>
    <TomadorServico><IdentificacaoTomador><CpfCnpj><Cnpj>11444777000161</Cnpj></CpfCnpj></IdentificacaoTomador></TomadorServico>
  </InfDeclaracaoPrestacaoServico></DeclaracaoPrestacaoServico>
</InfNfse></Nfse>${extra}</CompNfse>`;

const ABRASF_1 = `<CompNfse><Nfse><InfNfse>
  <Numero>42</Numero><DataEmissao>2026-03-31T10:00:00</DataEmissao><Competencia>2026-03-01T00:00:00</Competencia>
  <Servico><Valores>
    <ValorServicos>10000.00</ValorServicos><ValorIss>500.00</ValorIss><ValorLiquidoNfse>9385.00</ValorLiquidoNfse>
  </Valores></Servico>
  <PrestadorServico><IdentificacaoPrestador><Cnpj>11222333000181</Cnpj></IdentificacaoPrestador></PrestadorServico>
  <TomadorServico><IdentificacaoTomador><CpfCnpj><Cnpj>11444777000161</Cnpj></CpfCnpj></IdentificacaoTomador></TomadorServico>
</InfNfse></Nfse></CompNfse>`;

const EXPECTED: InvoiceData = {
  numero: '42',
  emissao: '2026-03-31',
  competencia: '2026-03',
  emitente: '11222333000181',
  tomador: '11444777000161',
  valorBruto: '10000.00',
  iss: '500.00',
  retencoes: '615.00',
  valorLiquido: '9385.00',
};

const read = async (xml: string): Promise<InvoiceData> => parseNfse(await readXml(Buffer.from(xml)));

describe('leitura da nota de serviço em XML', () => {
  it.each([
    ['padrão nacional', NATIONAL],
    ['ABRASF 2', note2()],
    ['ABRASF 1', ABRASF_1],
  ])('lê os mesmos dados no formato %s', async (_name, xml) => {
    expect(await read(xml)).toEqual(EXPECTED);
  });

  it('tira do valor o desconto incondicionado, sem o contar como retenção', async () => {
    const xml = ABRASF_1.replace(
      '<ValorIss>',
      '<DescontoIncondicionado>100.00</DescontoIncondicionado><ValorIss>',
    );
    expect(await read(xml)).toMatchObject({ valorBruto: '9900.00', retencoes: '515.00' });
  });

  it.each([
    ['outro documento', '<pedido><numero>1</numero></pedido>', 'NOTA_NAO_RECONHECIDA'],
    ['duas notas', `<Lista>${note2()}${note2()}</Lista>`, 'ARQUIVO_COM_VARIAS_NOTAS'],
    ['nota cancelada', note2('<NfseCancelamento><Confirmacao>x</Confirmacao></NfseCancelamento>'), 'NOTA_CANCELADA'],
    ['sem tomador', NATIONAL.replace(/<toma>.*<\/toma>/, ''), 'NOTA_INCOMPLETA'],
    ['valor em outro formato', NATIONAL.replace('10000.00', '10.000,00'), 'NOTA_INCOMPLETA'],
    ['data que não existe', NATIONAL.replace('2026-03-31T', '2026-02-30T'), 'NOTA_INCOMPLETA'],
    ['líquido maior que o bruto', NATIONAL.replace('9385.00', '10000.01'), 'NOTA_COM_VALOR_INCOERENTE'],
  ])('recusa %s', async (_name, xml, code) => {
    await expect(read(xml)).rejects.toMatchObject({ code });
  });
});
