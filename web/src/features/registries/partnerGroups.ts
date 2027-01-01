/** O que muda entre a tela de clientes e a de fornecedores e PJs. */
export const PARTNER_GROUPS = {
  clientes: {
    title: 'Clientes',
    create: 'Cadastrar cliente',
    edit: 'Alterar cliente',
    empty: 'Os clientes cadastrados aparecem aqui.',
    paths: {
      list: '/cadastros/clientes',
      create: '/cadastros/clientes/novo',
      one: '/cadastros/clientes/$id',
    },
    permissions: { create: 'parties:cliente:create', update: 'parties:cliente:update' },
  },
  fornecedores: {
    title: 'Fornecedores e PJs',
    create: 'Cadastrar fornecedor ou PJ',
    edit: 'Alterar fornecedor ou PJ',
    empty: 'Os fornecedores e prestadores PJ cadastrados aparecem aqui.',
    paths: {
      list: '/cadastros/fornecedores',
      create: '/cadastros/fornecedores/novo',
      one: '/cadastros/fornecedores/$id',
    },
    permissions: { create: 'parties:fornecedor:create', update: 'parties:fornecedor:update' },
  },
} as const;
