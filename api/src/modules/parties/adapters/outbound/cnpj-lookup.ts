import type { CnpjLookup } from '../../application/ports/parties.js';

/** Resposta fictícia, sempre a mesma para o mesmo CNPJ. Nada sai do Backend. */
export const simulatedCnpjLookup: CnpjLookup = {
  find: async (cnpj) => ({
    razaoSocial: `Empresa Fictícia ${cnpj.slice(0, 8)} Ltda`,
    situacao: 'ATIVA',
  }),
};

/** Em produção, dado fictício enganaria: até haver um serviço contratado, a pessoa preenche à mão. */
export const unavailableCnpjLookup: CnpjLookup = {
  find: async () => {
    throw new Error('Nenhum serviço de consulta de CNPJ configurado');
  },
};
