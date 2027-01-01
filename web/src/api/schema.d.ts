// Gerado por npm run api. Não edite.
export interface paths {
  "/api/auth/v1/login": {
    /** Entrar */
    post: {
      requestBody: {
        content: {
          "application/json": {
            email: string;
            senha: string;
            /** @description Código do aplicativo ou de recuperação */
            codigo?: string;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** @enum {string} */
              status: "autenticado";
              access_token: string;
              /**
               * Format: date-time
               * @description Fim da sessão. O access_token vale 15 minutos
               */
              expira_em: string;
            } | {
              /** @enum {string} */
              status: "configurar_segundo_fator";
              token_configuracao: string;
            };
          };
        };
      };
    };
  };
  "/api/auth/v1/refresh": {
    /** Renovar a sessão. Exige o cabeçalho X-CSRF */
    post: {
      responses: {
        200: {
          content: {
            "application/json": {
              access_token: string;
              /**
               * Format: date-time
               * @description Fim da sessão. O access_token vale 15 minutos
               */
              expira_em: string;
            };
          };
        };
      };
    };
  };
  "/api/auth/v1/logout": {
    /** Sair. Exige o cabeçalho X-CSRF */
    post: {
      responses: {
        /** @description Sem conteúdo */
        204: {
        };
      };
    };
  };
  "/api/auth/v1/convites/aceitar": {
    /** Aceitar o convite e criar a senha */
    post: {
      requestBody: {
        content: {
          "application/json": {
            convite: string;
            nome: string;
            senha: string;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              email: string;
            };
          };
        };
      };
    };
  };
  "/api/auth/v1/2fa/setup": {
    /** Começar a configurar o segundo fator */
    post: {
      requestBody: {
        content: {
          "application/json": {
            /** @description Sem ele, vale a sessão aberta */
            token_configuracao?: string;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              segredo: string;
              uri: string;
            };
          };
        };
      };
    };
  };
  "/api/auth/v1/2fa/confirm": {
    /** Ativar o segundo fator e entrar */
    post: {
      requestBody: {
        content: {
          "application/json": {
            /** @description Sem ele, vale a sessão aberta */
            token_configuracao?: string;
            codigo: string;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              codigos_recuperacao: string[];
              access_token: string;
              /**
               * Format: date-time
               * @description Fim da sessão. O access_token vale 15 minutos
               */
              expira_em: string;
            };
          };
        };
      };
    };
  };
  "/api/auth/v1/me": {
    /** Pessoa, empresa e permissões da sessão */
    get: {
      responses: {
        200: {
          content: {
            "application/json": {
              usuario: {
                /** Format: uuid */
                id: string;
                nome: string;
                email: string;
                /** @enum {string} */
                status: "CONVIDADO" | "ATIVO" | "BLOQUEADO";
                segundo_fator_ativo: boolean;
                ultimo_acesso_em: string | null;
                perfis: {
                  /** Format: uuid */
                  perfil_id: string;
                  nome: string;
                  /** @enum {string} */
                  escopo_tipo: "EMPRESA" | "CENTRO_CUSTO" | "CONTRATO" | "PROPRIO";
                  escopo_ids: string[];
                }[];
              };
              empresa: {
                /** Format: uuid */
                id: string;
                razao_social: string;
              };
              permissoes: {
                /** @enum {string} */
                permissao: "identity:usuario:read" | "identity:usuario:create" | "identity:usuario:update" | "identity:perfil:read" | "identity:perfil:admin" | "identity:sessao:admin" | "identity:auditoria:read" | "parties:parceiro:create" | "parties:cliente:read" | "parties:cliente:create" | "parties:cliente:update" | "parties:fornecedor:read" | "parties:fornecedor:create" | "parties:fornecedor:update" | "parties:banco:read" | "parties:banco:update" | "parties:banco:approve" | "catalog:plano:read" | "catalog:plano:admin" | "catalog:taxonomia:read" | "catalog:taxonomia:admin" | "catalog:fiscal:read" | "catalog:fiscal:admin" | "approvals:alcada:read" | "approvals:alcada:admin" | "approvals:solicitacao:read" | "approvals:solicitacao:decide" | "contracts:contrato:read" | "contracts:contrato:create" | "contracts:contrato:update" | "contracts:contrato:admin" | "contracts:aditivo:create" | "contracts:custo:update" | "contracts:margem:read" | "contracts:margem:recalcular" | "documents:arquivo:read" | "documents:arquivo:create";
                /** @enum {string} */
                escopo_tipo: "EMPRESA" | "CENTRO_CUSTO" | "CONTRATO" | "PROPRIO";
                escopo_ids: string[];
              }[];
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/clientes": {
    /** Listar os clientes */
    get: {
      parameters: {
        query?: {
          limit?: number;
          cursor?: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              items: {
                /** Format: uuid */
                id: string;
                papeis: ("CLIENTE" | "FORNECEDOR" | "PJ")[];
                cnpj: string;
                razao_social: string;
                nome_fantasia: string | null;
                inscricao_municipal: string | null;
                regime_tributario: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
                email_cobranca: string | null;
                condicao_pgto_dias: number | null;
                forma_pagamento: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
                /** @enum {string} */
                status: "ATIVO" | "INATIVO" | "BLOQUEADO";
                version: number;
              }[];
              next_cursor: string | null;
            };
          };
        };
      };
    };
    /** Cadastrar um cliente */
    post: {
      requestBody: {
        content: {
          "application/json": {
            /** @description Só com números ou com letras. A pontuação é opcional */
            cnpj: string;
            razao_social: string;
            nome_fantasia?: string | null;
            inscricao_municipal?: string | null;
            regime_tributario?: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
            email_cobranca?: string | null;
            condicao_pgto_dias?: number | null;
            forma_pagamento?: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
          };
        };
      };
      responses: {
        201: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              papeis: ("CLIENTE" | "FORNECEDOR" | "PJ")[];
              cnpj: string;
              razao_social: string;
              nome_fantasia: string | null;
              inscricao_municipal: string | null;
              regime_tributario: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
              email_cobranca: string | null;
              condicao_pgto_dias: number | null;
              forma_pagamento: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
              /** @enum {string} */
              status: "ATIVO" | "INATIVO" | "BLOQUEADO";
              version: number;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/clientes/{id}": {
    /** Ver um cliente */
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              papeis: ("CLIENTE" | "FORNECEDOR" | "PJ")[];
              cnpj: string;
              razao_social: string;
              nome_fantasia: string | null;
              inscricao_municipal: string | null;
              regime_tributario: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
              email_cobranca: string | null;
              condicao_pgto_dias: number | null;
              forma_pagamento: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
              /** @enum {string} */
              status: "ATIVO" | "INATIVO" | "BLOQUEADO";
              version: number;
            };
          };
        };
      };
    };
    /** Alterar um cliente */
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            /** @description A versão que a pessoa estava vendo */
            version: number;
            razao_social?: string;
            nome_fantasia?: string | null;
            inscricao_municipal?: string | null;
            regime_tributario?: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
            email_cobranca?: string | null;
            condicao_pgto_dias?: number | null;
            forma_pagamento?: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
            /** @enum {string} */
            status?: "ATIVO" | "INATIVO" | "BLOQUEADO";
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              papeis: ("CLIENTE" | "FORNECEDOR" | "PJ")[];
              cnpj: string;
              razao_social: string;
              nome_fantasia: string | null;
              inscricao_municipal: string | null;
              regime_tributario: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
              email_cobranca: string | null;
              condicao_pgto_dias: number | null;
              forma_pagamento: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
              /** @enum {string} */
              status: "ATIVO" | "INATIVO" | "BLOQUEADO";
              version: number;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/fornecedores": {
    /** Listar os fornecedores e PJs */
    get: {
      parameters: {
        query?: {
          limit?: number;
          cursor?: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              items: {
                /** Format: uuid */
                id: string;
                papeis: ("CLIENTE" | "FORNECEDOR" | "PJ")[];
                cnpj: string;
                razao_social: string;
                nome_fantasia: string | null;
                inscricao_municipal: string | null;
                regime_tributario: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
                email_cobranca: string | null;
                condicao_pgto_dias: number | null;
                forma_pagamento: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
                /** @enum {string} */
                status: "ATIVO" | "INATIVO" | "BLOQUEADO";
                version: number;
              }[];
              next_cursor: string | null;
            };
          };
        };
      };
    };
    /** Cadastrar um fornecedor ou PJ */
    post: {
      requestBody: {
        content: {
          "application/json": {
            /** @description Só com números ou com letras. A pontuação é opcional */
            cnpj: string;
            razao_social: string;
            nome_fantasia?: string | null;
            inscricao_municipal?: string | null;
            regime_tributario?: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
            email_cobranca?: string | null;
            condicao_pgto_dias?: number | null;
            forma_pagamento?: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
            /** @enum {string} */
            papel: "FORNECEDOR" | "PJ";
          };
        };
      };
      responses: {
        201: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              papeis: ("CLIENTE" | "FORNECEDOR" | "PJ")[];
              cnpj: string;
              razao_social: string;
              nome_fantasia: string | null;
              inscricao_municipal: string | null;
              regime_tributario: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
              email_cobranca: string | null;
              condicao_pgto_dias: number | null;
              forma_pagamento: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
              /** @enum {string} */
              status: "ATIVO" | "INATIVO" | "BLOQUEADO";
              version: number;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/fornecedores/{id}": {
    /** Ver um fornecedor ou PJ */
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              papeis: ("CLIENTE" | "FORNECEDOR" | "PJ")[];
              cnpj: string;
              razao_social: string;
              nome_fantasia: string | null;
              inscricao_municipal: string | null;
              regime_tributario: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
              email_cobranca: string | null;
              condicao_pgto_dias: number | null;
              forma_pagamento: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
              /** @enum {string} */
              status: "ATIVO" | "INATIVO" | "BLOQUEADO";
              version: number;
            };
          };
        };
      };
    };
    /** Alterar um fornecedor ou PJ */
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            /** @description A versão que a pessoa estava vendo */
            version: number;
            razao_social?: string;
            nome_fantasia?: string | null;
            inscricao_municipal?: string | null;
            regime_tributario?: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
            email_cobranca?: string | null;
            condicao_pgto_dias?: number | null;
            forma_pagamento?: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
            /** @enum {string} */
            status?: "ATIVO" | "INATIVO" | "BLOQUEADO";
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              papeis: ("CLIENTE" | "FORNECEDOR" | "PJ")[];
              cnpj: string;
              razao_social: string;
              nome_fantasia: string | null;
              inscricao_municipal: string | null;
              regime_tributario: ("SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "MEI" | "NAO_SE_APLICA") | null;
              email_cobranca: string | null;
              condicao_pgto_dias: number | null;
              forma_pagamento: ("BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO") | null;
              /** @enum {string} */
              status: "ATIVO" | "INATIVO" | "BLOQUEADO";
              version: number;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/cnpj/{cnpj}": {
    /** Consultar um CNPJ para preencher o cadastro */
    get: {
      parameters: {
        path: {
          /** @description Só com números ou com letras. A pontuação é opcional */
          cnpj: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              cnpj: string;
              razao_social: string;
              /** @description Diferente de ATIVA pede atenção de quem cadastra */
              situacao: string;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/fornecedores/{id}/dados-bancarios": {
    /** Ver os dados bancários de um fornecedor ou PJ */
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /**
               * @description Só CONFIRMADO permite pagar
               * @enum {string}
               */
              situacao: "SEM_DADOS" | "AGUARDANDO_CONFIRMACAO" | "CONFIRMADO";
              conta: {
                /** @description Código do banco, com três algarismos */
                banco: string;
                agencia: string;
                /** @description Com o dígito verificador */
                numero: string;
                /** @enum {string} */
                tipo: "CORRENTE" | "POUPANCA" | "PAGAMENTO";
              } | null;
              chave_pix: {
                /** @enum {string} */
                tipo: "CNPJ" | "EMAIL" | "TELEFONE" | "ALEATORIA";
                chave: string;
              } | null;
              alterado_por: string | null;
              alterado_em: string | null;
              confirmado_por: string | null;
              confirmado_em: string | null;
              version: number;
            };
          };
        };
      };
    };
    /** Trocar os dados bancários e bloquear os pagamentos até outra pessoa confirmar */
    put: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            /** @description A versão do cadastro que a pessoa estava vendo */
            version: number;
            conta?: {
              /** @description Código do banco, com três algarismos */
              banco: string;
              agencia: string;
              /** @description Com o dígito verificador */
              numero: string;
              /** @enum {string} */
              tipo: "CORRENTE" | "POUPANCA" | "PAGAMENTO";
            } | null;
            chave_pix?: {
              /** @enum {string} */
              tipo: "CNPJ" | "EMAIL" | "TELEFONE" | "ALEATORIA";
              chave: string;
            } | null;
            /** @description Código do aplicativo autenticador, pedido na hora */
            codigo?: string;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /**
               * @description Só CONFIRMADO permite pagar
               * @enum {string}
               */
              situacao: "SEM_DADOS" | "AGUARDANDO_CONFIRMACAO" | "CONFIRMADO";
              conta: {
                /** @description Código do banco, com três algarismos */
                banco: string;
                agencia: string;
                /** @description Com o dígito verificador */
                numero: string;
                /** @enum {string} */
                tipo: "CORRENTE" | "POUPANCA" | "PAGAMENTO";
              } | null;
              chave_pix: {
                /** @enum {string} */
                tipo: "CNPJ" | "EMAIL" | "TELEFONE" | "ALEATORIA";
                chave: string;
              } | null;
              alterado_por: string | null;
              alterado_em: string | null;
              confirmado_por: string | null;
              confirmado_em: string | null;
              version: number;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/fornecedores/{id}/dados-bancarios/confirmar": {
    /** Confirmar os dados bancários que outra pessoa alterou */
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            /** @description A versão do cadastro que a pessoa estava vendo */
            version: number;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /**
               * @description Só CONFIRMADO permite pagar
               * @enum {string}
               */
              situacao: "SEM_DADOS" | "AGUARDANDO_CONFIRMACAO" | "CONFIRMADO";
              conta: {
                /** @description Código do banco, com três algarismos */
                banco: string;
                agencia: string;
                /** @description Com o dígito verificador */
                numero: string;
                /** @enum {string} */
                tipo: "CORRENTE" | "POUPANCA" | "PAGAMENTO";
              } | null;
              chave_pix: {
                /** @enum {string} */
                tipo: "CNPJ" | "EMAIL" | "TELEFONE" | "ALEATORIA";
                chave: string;
              } | null;
              alterado_por: string | null;
              alterado_em: string | null;
              confirmado_por: string | null;
              confirmado_em: string | null;
              version: number;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/plano-contas": {
    /** Listar as contas, na ordem do código */
    get: {
      parameters: {
        query?: {
          limit?: number;
          cursor?: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              items: {
                /** Format: uuid */
                id: string;
                codigo: string;
                nome: string;
                pai_id: string | null;
                /** @enum {string} */
                tipo: "SINTETICA" | "ANALITICA";
                /** @enum {string} */
                linha_dre: "RECEITA_BRUTA" | "DEDUCOES" | "CUSTO_DIRETO" | "DESPESA_GA" | "DESPESA_COMERCIAL" | "PESSOAL_NAO_ALOCADO" | "DEPRECIACAO" | "RESULTADO_FINANCEIRO" | "IRPJ_CSLL" | "NAO_DRE";
                exige_contrato: boolean;
                ativa: boolean;
              }[];
              next_cursor: string | null;
            };
          };
        };
      };
    };
    /** Criar uma conta */
    post: {
      requestBody: {
        content: {
          "application/json": {
            codigo: string;
            nome: string;
            /** @description Conta sintética que fica acima desta */
            pai_id?: string | null;
            /** @enum {string} */
            tipo: "SINTETICA" | "ANALITICA";
            /** @enum {string} */
            linha_dre: "RECEITA_BRUTA" | "DEDUCOES" | "CUSTO_DIRETO" | "DESPESA_GA" | "DESPESA_COMERCIAL" | "PESSOAL_NAO_ALOCADO" | "DEPRECIACAO" | "RESULTADO_FINANCEIRO" | "IRPJ_CSLL" | "NAO_DRE";
            exige_contrato?: boolean;
          };
        };
      };
      responses: {
        201: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              codigo: string;
              nome: string;
              pai_id: string | null;
              /** @enum {string} */
              tipo: "SINTETICA" | "ANALITICA";
              /** @enum {string} */
              linha_dre: "RECEITA_BRUTA" | "DEDUCOES" | "CUSTO_DIRETO" | "DESPESA_GA" | "DESPESA_COMERCIAL" | "PESSOAL_NAO_ALOCADO" | "DEPRECIACAO" | "RESULTADO_FINANCEIRO" | "IRPJ_CSLL" | "NAO_DRE";
              exige_contrato: boolean;
              ativa: boolean;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/plano-contas/{id}": {
    /** Excluir uma conta que nunca foi usada */
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        /** @description Sem conteúdo */
        204: {
        };
      };
    };
    /** Alterar ou inativar uma conta */
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            nome?: string;
            exige_contrato?: boolean;
            ativa?: boolean;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              codigo: string;
              nome: string;
              pai_id: string | null;
              /** @enum {string} */
              tipo: "SINTETICA" | "ANALITICA";
              /** @enum {string} */
              linha_dre: "RECEITA_BRUTA" | "DEDUCOES" | "CUSTO_DIRETO" | "DESPESA_GA" | "DESPESA_COMERCIAL" | "PESSOAL_NAO_ALOCADO" | "DEPRECIACAO" | "RESULTADO_FINANCEIRO" | "IRPJ_CSLL" | "NAO_DRE";
              exige_contrato: boolean;
              ativa: boolean;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/centros-custo": {
    /** Listar os centros de custo, na ordem do código */
    get: {
      parameters: {
        query?: {
          limit?: number;
          cursor?: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              items: {
                /** Format: uuid */
                id: string;
                codigo: string;
                nome: string;
                ativo: boolean;
              }[];
              next_cursor: string | null;
            };
          };
        };
      };
    };
    /** Criar um centro de custo */
    post: {
      requestBody: {
        content: {
          "application/json": {
            codigo: string;
            nome: string;
          };
        };
      };
      responses: {
        201: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              codigo: string;
              nome: string;
              ativo: boolean;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/centros-custo/{id}": {
    /** Alterar ou inativar um centro de custo */
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            nome?: string;
            ativo?: boolean;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              codigo: string;
              nome: string;
              ativo: boolean;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/parametros-fiscais": {
    /** Listar as alíquotas, da mais nova para a mais antiga em cada imposto */
    get: {
      parameters: {
        query?: {
          limit?: number;
          cursor?: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              items: {
                /** Format: uuid */
                id: string;
                /** @enum {string} */
                tributo: "ISS" | "PIS" | "COFINS" | "CSLL" | "IRPJ" | "CBS" | "IBS" | "IRRF_RETIDO" | "PCC_RETIDO" | "INSS_RETIDO" | "DAS";
                aliquota: string;
                /** Format: date */
                vigencia_inicio: string;
                vigencia_fim: string | null;
                municipio_ibge: string | null;
                servico_codigo: string | null;
              }[];
              next_cursor: string | null;
            };
          };
        };
      };
    };
    /** Criar uma alíquota */
    post: {
      requestBody: {
        content: {
          "application/json": {
            /** @enum {string} */
            tributo: "ISS" | "PIS" | "COFINS" | "CSLL" | "IRPJ" | "CBS" | "IBS" | "IRRF_RETIDO" | "PCC_RETIDO" | "INSS_RETIDO" | "DAS";
            /** @description Fração em texto: 5% é 0.05 */
            aliquota: string;
            /** Format: date */
            vigencia_inicio: string;
            /** @description Último dia em que vale. Sem ele, não tem fim */
            vigencia_fim?: string | null;
            municipio_ibge?: string | null;
            servico_codigo?: string | null;
          };
        };
      };
      responses: {
        201: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              /** @enum {string} */
              tributo: "ISS" | "PIS" | "COFINS" | "CSLL" | "IRPJ" | "CBS" | "IBS" | "IRRF_RETIDO" | "PCC_RETIDO" | "INSS_RETIDO" | "DAS";
              aliquota: string;
              /** Format: date */
              vigencia_inicio: string;
              vigencia_fim: string | null;
              municipio_ibge: string | null;
              servico_codigo: string | null;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/parametros-fiscais/{id}": {
    /** Ver uma alíquota */
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              /** @enum {string} */
              tributo: "ISS" | "PIS" | "COFINS" | "CSLL" | "IRPJ" | "CBS" | "IBS" | "IRRF_RETIDO" | "PCC_RETIDO" | "INSS_RETIDO" | "DAS";
              aliquota: string;
              /** Format: date */
              vigencia_inicio: string;
              vigencia_fim: string | null;
              municipio_ibge: string | null;
              servico_codigo: string | null;
            };
          };
        };
      };
    };
    /** Corrigir ou encerrar uma alíquota */
    put: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            /** @enum {string} */
            tributo: "ISS" | "PIS" | "COFINS" | "CSLL" | "IRPJ" | "CBS" | "IBS" | "IRRF_RETIDO" | "PCC_RETIDO" | "INSS_RETIDO" | "DAS";
            /** @description Fração em texto: 5% é 0.05 */
            aliquota: string;
            /** Format: date */
            vigencia_inicio: string;
            /** @description Último dia em que vale. Sem ele, não tem fim */
            vigencia_fim?: string | null;
            municipio_ibge?: string | null;
            servico_codigo?: string | null;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              /** @enum {string} */
              tributo: "ISS" | "PIS" | "COFINS" | "CSLL" | "IRPJ" | "CBS" | "IBS" | "IRRF_RETIDO" | "PCC_RETIDO" | "INSS_RETIDO" | "DAS";
              aliquota: string;
              /** Format: date */
              vigencia_inicio: string;
              vigencia_fim: string | null;
              municipio_ibge: string | null;
              servico_codigo: string | null;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/alcadas": {
    /** Listar as alçadas, por documento e valor */
    get: {
      responses: {
        200: {
          content: {
            "application/json": {
              items: {
                /** Format: uuid */
                id: string;
                /** @enum {string} */
                tipo_documento: "CONTRATO" | "ADITIVO" | "PREVISAO" | "TITULO" | "LOTE_PAGAMENTO" | "COMPRA";
                faixa_min: string;
                faixa_max: string | null;
                niveis: {
                  /** @description Perfis que podem decidir neste nível. Basta uma pessoa */
                  aprovadores: ("ADMINISTRADOR" | "FINANCEIRO" | "AUDITOR" | "GESTOR_CONTRATO" | "COMERCIAL" | "COMPRAS" | "PRESTADOR_PJ")[];
                }[];
                prazo_horas: number;
              }[];
            };
          };
        };
      };
    };
    /** Criar uma alçada */
    post: {
      requestBody: {
        content: {
          "application/json": {
            /** @enum {string} */
            tipo_documento: "CONTRATO" | "ADITIVO" | "PREVISAO" | "TITULO" | "LOTE_PAGAMENTO" | "COMPRA";
            faixa_min: string;
            /** @description Último valor da faixa. Sem ele, não há limite */
            faixa_max?: string | null;
            niveis: {
              /** @description Perfis que podem decidir neste nível. Basta uma pessoa */
              aprovadores: ("ADMINISTRADOR" | "FINANCEIRO" | "AUDITOR" | "GESTOR_CONTRATO" | "COMERCIAL" | "COMPRAS" | "PRESTADOR_PJ")[];
            }[];
            /** @description Prazo de cada nível. Padrão: 48 */
            prazo_horas?: number;
          };
        };
      };
      responses: {
        201: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              /** @enum {string} */
              tipo_documento: "CONTRATO" | "ADITIVO" | "PREVISAO" | "TITULO" | "LOTE_PAGAMENTO" | "COMPRA";
              faixa_min: string;
              faixa_max: string | null;
              niveis: {
                /** @description Perfis que podem decidir neste nível. Basta uma pessoa */
                aprovadores: ("ADMINISTRADOR" | "FINANCEIRO" | "AUDITOR" | "GESTOR_CONTRATO" | "COMERCIAL" | "COMPRAS" | "PRESTADOR_PJ")[];
              }[];
              prazo_horas: number;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/alcadas/{id}": {
    /** Ver uma alçada */
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              /** @enum {string} */
              tipo_documento: "CONTRATO" | "ADITIVO" | "PREVISAO" | "TITULO" | "LOTE_PAGAMENTO" | "COMPRA";
              faixa_min: string;
              faixa_max: string | null;
              niveis: {
                /** @description Perfis que podem decidir neste nível. Basta uma pessoa */
                aprovadores: ("ADMINISTRADOR" | "FINANCEIRO" | "AUDITOR" | "GESTOR_CONTRATO" | "COMERCIAL" | "COMPRAS" | "PRESTADOR_PJ")[];
              }[];
              prazo_horas: number;
            };
          };
        };
      };
    };
    /** Alterar uma alçada. Pedidos já abertos seguem a anterior */
    put: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            /** @enum {string} */
            tipo_documento: "CONTRATO" | "ADITIVO" | "PREVISAO" | "TITULO" | "LOTE_PAGAMENTO" | "COMPRA";
            faixa_min: string;
            /** @description Último valor da faixa. Sem ele, não há limite */
            faixa_max?: string | null;
            niveis: {
              /** @description Perfis que podem decidir neste nível. Basta uma pessoa */
              aprovadores: ("ADMINISTRADOR" | "FINANCEIRO" | "AUDITOR" | "GESTOR_CONTRATO" | "COMERCIAL" | "COMPRAS" | "PRESTADOR_PJ")[];
            }[];
            /** @description Prazo de cada nível. Padrão: 48 */
            prazo_horas?: number;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              /** @enum {string} */
              tipo_documento: "CONTRATO" | "ADITIVO" | "PREVISAO" | "TITULO" | "LOTE_PAGAMENTO" | "COMPRA";
              faixa_min: string;
              faixa_max: string | null;
              niveis: {
                /** @description Perfis que podem decidir neste nível. Basta uma pessoa */
                aprovadores: ("ADMINISTRADOR" | "FINANCEIRO" | "AUDITOR" | "GESTOR_CONTRATO" | "COMERCIAL" | "COMPRAS" | "PRESTADOR_PJ")[];
              }[];
              prazo_horas: number;
            };
          };
        };
      };
    };
  };
  "/api/app/v1/aprovacoes/pendentes": {
    /** Listar os pedidos que a pessoa pode decidir agora, do mais antigo ao mais novo */
    get: {
      parameters: {
        query?: {
          limit?: number;
          cursor?: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              items: {
                /** Format: uuid */
                id: string;
                /** @enum {string} */
                tipo_documento: "CONTRATO" | "ADITIVO" | "PREVISAO" | "TITULO" | "LOTE_PAGAMENTO" | "COMPRA";
                /** Format: uuid */
                documento_id: string;
                contrato_id: string | null;
                valor: string;
                /** Format: uuid */
                autor_id: string;
                /** Format: uuid */
                solicitante_id: string;
                nivel_atual: number;
                total_niveis: number;
                /** @enum {string} */
                status: "PENDENTE" | "APROVADA" | "RECUSADA" | "DEVOLVIDA" | "ANULADA";
                /** Format: date-time */
                expira_em: string;
                version: number;
              }[];
              next_cursor: string | null;
            };
          };
        };
      };
    };
  };
  "/api/app/v1/aprovacoes/{id}/decidir": {
    /** Aprovar, recusar ou devolver um pedido */
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            /** @enum {string} */
            decisao: "APROVAR" | "RECUSAR" | "DEVOLVER";
            /** @description Obrigatório para recusar ou devolver */
            motivo?: string | null;
            /** @description A versão do pedido que a pessoa conferiu */
            version: number;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              /** @enum {string} */
              tipo_documento: "CONTRATO" | "ADITIVO" | "PREVISAO" | "TITULO" | "LOTE_PAGAMENTO" | "COMPRA";
              /** Format: uuid */
              documento_id: string;
              contrato_id: string | null;
              valor: string;
              /** Format: uuid */
              autor_id: string;
              /** Format: uuid */
              solicitante_id: string;
              nivel_atual: number;
              total_niveis: number;
              /** @enum {string} */
              status: "PENDENTE" | "APROVADA" | "RECUSADA" | "DEVOLVIDA" | "ANULADA";
              /** Format: date-time */
              expira_em: string;
              version: number;
            };
          };
        };
      };
    };
  };
  "/api/app/v1/contratos/{id}": {
    /** Ver um contrato */
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              numero: string;
              /** Format: uuid */
              cliente_id: string;
              nome: string;
              /** @enum {string} */
              tipo: "PROJETO" | "ALOCACAO" | "SAAS";
              /** Format: uuid */
              centro_custo_id: string;
              /** Format: uuid */
              gestor_id: string;
              assinatura: string;
              inicio_vigencia: string;
              inicio_faturamento: string;
              fim_vigencia: string;
              valor_total: string;
              condicao_pgto_dias: number;
              /** @enum {string} */
              forma_pagamento: "BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO";
              margem_minima: string | null;
              /** @enum {string} */
              status: "RASCUNHO" | "EM_APROVACAO" | "ATIVO" | "SUSPENSO" | "ENCERRADO" | "CANCELADO";
              version: number;
              condicoes: {
                /** @enum {string} */
                tipo: "ENTRADA" | "MENSALIDADE" | "ESCALONAMENTO" | "MARCO" | "ACEITE_FINAL" | "USO" | "MEDICAO_HORAS" | "DESCONTO" | "CARENCIA" | "REAJUSTE";
                valor: string | null;
                percentual: string | null;
                competencia_inicio: string;
                competencia_fim: string;
                observacao: string | null;
              }[];
            };
          };
        };
      };
    };
    /** Alterar o rascunho de um contrato */
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            /** Format: uuid */
            cliente_id?: string;
            nome?: string;
            /** @enum {string} */
            tipo?: "PROJETO" | "ALOCACAO" | "SAAS";
            /** Format: uuid */
            centro_custo_id?: string;
            /** Format: uuid */
            gestor_id?: string;
            /** Format: date */
            assinatura?: string;
            /** Format: date */
            inicio_vigencia?: string;
            /** Format: date */
            inicio_faturamento?: string;
            /** Format: date */
            fim_vigencia?: string;
            valor_total?: string;
            condicao_pgto_dias?: number;
            /** @enum {string} */
            forma_pagamento?: "BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO";
            /** @description Parte da receita líquida. Abaixo dela, a margem gera alerta. Sem ela, só a margem negativa */
            margem_minima?: string | null;
            condicoes?: {
              /** @enum {string} */
              tipo: "ENTRADA" | "MENSALIDADE" | "ESCALONAMENTO" | "MARCO" | "ACEITE_FINAL" | "USO" | "MEDICAO_HORAS" | "DESCONTO" | "CARENCIA" | "REAJUSTE";
              /** @description Valor de cada mês */
              valor?: string | null;
              /** @description Parte do valor total, dividida pelos meses. No reajuste, o índice sobre as mensalidades */
              percentual?: string | null;
              competencia_inicio: string;
              competencia_fim: string;
              observacao?: string | null;
            }[];
            /** @description A versão que a pessoa estava vendo */
            version: number;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** Format: uuid */
              id: string;
              numero: string;
              /** Format: uuid */
              cliente_id: string;
              nome: string;
              /** @enum {string} */
              tipo: "PROJETO" | "ALOCACAO" | "SAAS";
              /** Format: uuid */
              centro_custo_id: string;
              /** Format: uuid */
              gestor_id: string;
              assinatura: string;
              inicio_vigencia: string;
              inicio_faturamento: string;
              fim_vigencia: string;
              valor_total: string;
              condicao_pgto_dias: number;
              /** @enum {string} */
              forma_pagamento: "BOLETO" | "PIX" | "TRANSFERENCIA" | "CARTAO";
              margem_minima: string | null;
              /** @enum {string} */
              status: "RASCUNHO" | "EM_APROVACAO" | "ATIVO" | "SUSPENSO" | "ENCERRADO" | "CANCELADO";
              version: number;
              condicoes: {
                /** @enum {string} */
                tipo: "ENTRADA" | "MENSALIDADE" | "ESCALONAMENTO" | "MARCO" | "ACEITE_FINAL" | "USO" | "MEDICAO_HORAS" | "DESCONTO" | "CARENCIA" | "REAJUSTE";
                valor: string | null;
                percentual: string | null;
                competencia_inicio: string;
                competencia_fim: string;
                observacao: string | null;
              }[];
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/auditoria": {
    /** Consultar a auditoria, da ação mais nova para a mais antiga */
    get: {
      parameters: {
        query?: {
          limit?: number;
          cursor?: string;
          entidade?: string;
          entidade_id?: string;
          usuario_id?: string;
          acao?: string;
          de?: string;
          /** @description Não inclui este instante */
          ate?: string;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              items: {
                /** Format: uuid */
                id: string;
                /** Format: date-time */
                ocorrido_em: string;
                /** @description Vazio quando a ação foi do próprio sistema */
                usuario: {
                  /** Format: uuid */
                  id: string;
                  nome: string | null;
                } | null;
                ip: string | null;
                acao: string;
                entidade: string;
                entidade_id: string | null;
                antes: {
                  [key: string]: unknown;
                } | null;
                depois: {
                  [key: string]: unknown;
                } | null;
              }[];
              next_cursor: string | null;
            };
          };
        };
      };
    };
  };
  "/api/admin/v1/auditoria/verificar-cadeia": {
    /** Conferir se algum registro da auditoria foi alterado */
    get: {
      parameters: {
        query?: {
          /** @description Confere só até esta posição, para comparar com um hash publicado antes */
          ate_registro?: number;
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              integra: boolean;
              registros_conferidos: number;
              /** @description Posição do primeiro registro que não confere */
              quebrada_em: number | null;
              /** @description Hash do último registro certo, para comparar com o guardado fora do banco */
              ultimo_hash: string;
            };
          };
        };
      };
    };
  };
}
